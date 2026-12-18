import asyncio
import json
import sys
from pathlib import Path

import httpx
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import app as backend_app  # noqa: E402
from services.businessmap_client import (  # noqa: E402
    BusinessmapClient,
    BusinessmapError,
    build_logged_time_entry,
)


def run(coro):
    return asyncio.run(coro)


async def no_sleep(_seconds):
    return None


def make_client(handler, **kwargs):
    return BusinessmapClient(
        "chave-teste",
        base_url="https://exemplo.businessmap.io/api/v2",
        transport=httpx.MockTransport(handler),
        sleep=no_sleep,
        **kwargs,
    )


# ---------- conversão de unidade ----------

def test_minutos_viram_segundos_exatos():
    assert build_logged_time_entry({"card_id": 1, "date": "2025-10-01", "minutes": 17}, 9)["time"] == 1020
    assert build_logged_time_entry({"card_id": 1, "date": "2025-10-01", "minutes": 497}, 9)["time"] == 29820


def test_divisao_do_dia_soma_igual_ao_total():
    parts = [165, 166, 166]  # 497 min divididos em 3
    total = sum(build_logged_time_entry({"card_id": i, "date": "2025-10-01", "minutes": m}, 9)["time"]
                for i, m in enumerate(parts, 1))
    assert total == 497 * 60


def test_campos_opcionais_e_validacoes():
    e = build_logged_time_entry(
        {"card_id": "10", "subtask_id": 5, "category_id": 3, "date": "2025-10-01", "minutes": 60, "comment": "  x  "}, 7
    )
    assert e == {"card_id": 10, "time": 3600, "date": "2025-10-01", "user_id": 7,
                 "subtask_id": 5, "category_id": 3, "comment": "x"}
    for bad in ({"minutes": 0}, {"minutes": 24 * 60 + 1}, {"date": "01/10/2025"}, {"card_id": None}):
        item = {"card_id": 1, "date": "2025-10-01", "minutes": 30, **bad}
        with pytest.raises(ValueError):
            build_logged_time_entry(item, 7)


# ---------- cliente ----------

def test_header_apikey_e_me():
    seen = {}

    def handler(request: httpx.Request):
        seen["apikey"] = request.headers.get("apikey")
        seen["path"] = request.url.path
        return httpx.Response(200, json={"data": {"user_id": 42, "username": "ws", "realname": "W S"}})

    async def go():
        async with make_client(handler) as c:
            return await c.me()

    me = run(go())
    assert me["user_id"] == 42 and me["realname"] == "W S"
    assert seen == {"apikey": "chave-teste", "path": "/api/v2/me"}


def test_perfil_permite_consultar_dados_e_foto_mas_nao_editar(monkeypatch):
    seen = []
    user = {
        "user_id": 42, "username": "ws", "realname": "W S", "email": "ws@example.test",
        "avatar": "/avatars/abc/80x80",
    }

    def handler(request: httpx.Request):
        seen.append((request.method, request.url.path, request.headers.get("apikey")))
        if request.url.path == user["avatar"]:
            return httpx.Response(200, content=b"\xff\xd8jpeg", headers={"Content-Type": "image/jpeg"})
        return httpx.Response(200, json={"data": user})

    def fake_client(api_key):
        assert api_key == "chave-teste"
        return make_client(handler)

    monkeypatch.setattr(backend_app, "bm_client", fake_client)

    async def go():
        transport = httpx.ASGITransport(app=backend_app.app)
        async with httpx.AsyncClient(
            transport=transport, base_url="http://test",
            headers={"X-Businessmap-Key": "chave-teste"},
        ) as client:
            profile = await client.get("/api/bm/me")
            photo = await client.get("/api/bm/me/avatar")
            update = await client.patch("/api/bm/me", json={"realname": "Nome alterado"})
            return profile, photo, update

    profile, photo, update = run(go())
    assert update.status_code == 405
    assert profile.status_code == 200 and profile.json() == {
        **user, "avatar_url": "https://exemplo.businessmap.io/avatars/abc/80x80", "avatar_proxied": True,
    }
    assert photo.status_code == 200 and photo.headers["content-type"] == "image/jpeg"
    assert photo.content == b"\xff\xd8jpeg"
    assert seen == [
        ("GET", "/api/v2/me", "chave-teste"),
        ("GET", "/api/v2/me", "chave-teste"),
        ("GET", "/avatars/abc/80x80", "chave-teste"),
    ]


def test_foto_do_businessmap_e_baixada_sem_vazar_chave_no_redirecionamento():
    seen = []

    def handler(request: httpx.Request):
        seen.append((request.url.host, request.url.path, request.headers.get("apikey")))
        if request.url.path == "/api/v2/me":
            return httpx.Response(200, json={"data": {"user_id": 7, "avatar": "/avatars/abc/80x80"}})
        if request.url.path == "/avatars/abc/80x80":
            return httpx.Response(302, headers={"Location": "https://cdn.exemplo.com/v1.token"})
        return httpx.Response(200, content=b"\xff\xd8jpeg", headers={"Content-Type": "image/jpeg"})

    async def go():
        async with make_client(handler) as c:
            return await c.avatar_image()

    assert run(go()) == (b"\xff\xd8jpeg", "image/jpeg")
    assert seen[1] == ("exemplo.businessmap.io", "/avatars/abc/80x80", "chave-teste")
    assert seen[2] == ("cdn.exemplo.com", "/v1.token", None)


def test_foto_externa_nao_e_baixada_pelo_servidor():
    def handler(request: httpx.Request):
        assert request.url.path == "/api/v2/me"
        return httpx.Response(200, json={"data": {"user_id": 7, "avatar": "https://outro.com/eu.png"}})

    async def go():
        async with make_client(handler) as c:
            return await c.me(), await c.avatar_image()

    me, image = run(go())
    assert me["avatar_proxied"] is False and image is None


def test_create_many_envia_segundos_em_uma_requisicao():
    bodies = []

    def handler(request: httpx.Request):
        body = json.loads(request.content)
        bodies.append((request.url.path, body))
        return httpx.Response(200, json={"data": [
            {"logged_time_id": i + 1, **e} for i, e in enumerate(body["logged_times"])
        ]})

    async def go():
        async with make_client(handler) as c:
            return await c.create_logged_times([
                {"card_id": 1, "date": "2025-10-01", "minutes": 300},
                {"card_id": 2, "date": "2025-10-01", "minutes": 197, "comment": "[Suporte]"},
            ], user_id=42)

    created = run(go())
    assert len(bodies) == 1
    path, body = bodies[0]
    assert path.endswith("/loggedTime/createMany")
    assert [e["time"] for e in body["logged_times"]] == [18000, 11820]
    assert [c["minutes"] for c in created] == [300, 197]


def test_item_invalido_nao_envia_nada():
    calls = []

    def handler(request):
        calls.append(request)
        return httpx.Response(200, json={"data": []})

    async def go():
        async with make_client(handler) as c:
            await c.create_logged_times([
                {"card_id": 1, "date": "2025-10-01", "minutes": 60},
                {"card_id": 2, "date": "2025-10-01", "minutes": 0},
            ], user_id=1)

    with pytest.raises(ValueError, match="Lançamento 2"):
        run(go())
    assert calls == []


def test_erro_401_vira_mensagem_amigavel():
    def handler(request):
        return httpx.Response(401, json={"error": {"code": "A001", "message": "Invalid"}})

    async def go():
        async with make_client(handler) as c:
            await c.me()

    with pytest.raises(BusinessmapError) as exc:
        run(go())
    assert exc.value.status == 401
    assert "API Key" in exc.value.message


def test_429_com_retry_after_curto_tenta_de_novo():
    responses = [
        httpx.Response(429, json={"error": {"code": "RL02", "details": {"retry_after": 2}}}),
        httpx.Response(200, json={"data": {"user_id": 1}}),
    ]
    waits = []

    async def record_sleep(s):
        waits.append(s)

    def handler(request):
        return responses.pop(0)

    async def go():
        client = BusinessmapClient("k", base_url="https://x/api/v2",
                                   transport=httpx.MockTransport(handler), sleep=record_sleep)
        async with client as c:
            return await c.me()

    assert run(go())["user_id"] == 1
    assert waits == [2.0]


def test_429_com_espera_longa_devolve_erro():
    def handler(request):
        return httpx.Response(429, json={"error": {"code": "RL01", "details": {"retry_after": 1800}}})

    async def go():
        async with make_client(handler) as c:
            await c.me()

    with pytest.raises(BusinessmapError) as exc:
        run(go())
    assert exc.value.status == 429


def test_paginacao_de_cards_e_filtros():
    seen = []

    def handler(request: httpx.Request):
        params = dict(request.url.params)
        seen.append(params)
        page = int(params["page"])
        return httpx.Response(200, json={"data": {
            "pagination": {"all_pages": 2, "current_page": page},
            "data": [{"card_id": page, "title": f"Card {page}", "board_id": 7}],
        }})

    async def go():
        async with make_client(handler) as c:
            return await c.cards(owner_user_id=42)

    cards = run(go())
    assert [c["card_id"] for c in cards] == [1, 2]
    assert seen[0]["owner_user_ids"] == "42"
    assert seen[0]["state"] == "active"


def test_subtarefas_sem_html():
    def handler(request):
        return httpx.Response(200, json={"data": [
            {"subtask_id": 1, "description": "<p>Reuniões Internas - Time direto &amp; Gerência</p>", "finished_at": None},
            {"subtask_id": 2, "description": "<p>Linha 1</p><p>Linha&nbsp;2</p>", "finished_at": "2025-01-01T00:00:00Z"},
            {"subtask_id": 3, "description": "", "finished_at": None},
        ]})

    async def go():
        async with make_client(handler) as c:
            return await c.subtasks(714)

    subs = run(go())
    assert subs[0]["description"] == "Reuniões Internas - Time direto & Gerência"
    assert subs[1]["description"] == "Linha 1 Linha 2" and subs[1]["finished"] is True
    assert subs[2]["description"] == "Subtarefa 3"


def test_conferencia_resolve_card_quadro_subtarefa_e_categoria():
    def handler(request: httpx.Request):
        p = request.url.path
        params = dict(request.url.params)
        if p.endswith("/loggedTime"):
            return httpx.Response(200, json={"pagination": {"all_pages": 1}, "data": [
                {"logged_time_id": 11, "card_id": 714, "subtask_id": 715, "category_id": 1,
                 "date": "2026-11-17", "time": 25260, "comment": "x", "logged_at": "2026-11-19 11:06:14"},
                {"logged_time_id": 12, "card_id": 469, "subtask_id": None, "category_id": None,
                 "date": "2026-11-16", "time": 1800, "comment": "", "logged_at": "2026-11-16 18:00:00"},
            ]})
        if p.endswith("/cards"):
            assert params["expand"] == "subtasks"
            if params.get("state"):
                return httpx.Response(200, json={"data": {"pagination": {"all_pages": 1}, "data": []}})
            return httpx.Response(200, json={"data": {"pagination": {"all_pages": 1}, "data": [
                {"card_id": 714, "title": "Itens não entregáveis", "board_id": 7,
                 "subtasks": [{"subtask_id": 715, "description": "<p>Suporte Interno</p>"}]},
                {"card_id": 469, "title": "Worker manager", "board_id": 7, "subtasks": []},
            ]}})
        if p.endswith("/boards"):
            return httpx.Response(200, json={"data": [{"board_id": 7, "name": "Auto Atendimento & Mobile"}]})
        if p.endswith("/loggedTimeCategories"):
            assert params["category_ids"] == "1"
            return httpx.Response(200, json={"data": [{"category_id": 1, "label": "Desenvolvimento"}]})
        raise AssertionError(f"chamada inesperada {p}")

    async def go():
        async with make_client(handler) as c:
            return await c.conference(42, "2026-11-01", "2026-11-30")

    entries = run(go())["entries"]
    assert [e["logged_time_id"] for e in entries] == [12, 11]  # ordenado por data
    sub = entries[1]
    assert sub["minutes"] == 421 and sub["card_title"] == "Itens não entregáveis"
    assert sub["board_name"] == "Auto Atendimento & Mobile"
    assert sub["subtask_description"] == "Suporte Interno"
    assert sub["category_label"] == "Desenvolvimento"
    assert entries[0]["subtask_description"] is None and entries[0]["category_label"] is None


def test_editar_envia_apenas_tempo_e_comentario_em_segundos():
    seen = []

    def handler(request):
        seen.append((request.method, request.url.path, json.loads(request.content)))
        return httpx.Response(200, json={"data": {"logged_time_id": 11, "time": 5400, "comment": "novo"}})

    async def go():
        async with make_client(handler) as c:
            return await c.update_logged_time(11, minutes=90, comment=" novo ")

    r = run(go())
    assert seen == [("PATCH", "/api/v2/loggedTime/11", {"time": 5400, "comment": "novo"})]
    assert r["minutes"] == 90
    with pytest.raises(ValueError):
        run(make_client(handler).update_logged_time(11))


def test_editar_data_e_categoria_via_patch():
    seen = []

    def handler(request):
        body = json.loads(request.content)
        seen.append((request.method, body))
        return httpx.Response(200, json={"data": {"logged_time_id": 11, **body}})

    async def go():
        async with make_client(handler) as c:
            return await c.update_logged_time(11, date="2026-11-18", category_id=3)

    r = run(go())
    assert seen == [("PATCH", {"date": "2026-11-18", "category_id": 3})]
    assert r["date"] == "2026-11-18" and r["category_id"] == 3
    for bad in ({"date": "18/11/2026"}, {"category_id": 0}):
        with pytest.raises(ValueError):
            run(make_client(handler).update_logged_time(11, **bad))


def test_recriar_cria_antes_de_excluir():
    order = []

    def handler(request):
        order.append(request.method)
        if request.method == "POST":
            body = json.loads(request.content)
            assert body["date"] == "2026-11-18" and body["time"] == 1800 and body["subtask_id"] == 715
            return httpx.Response(200, json={"data": {"logged_time_id": 99, **body}})
        return httpx.Response(200, json={})

    async def go():
        async with make_client(handler) as c:
            return await c.recreate_logged_time(11, {"card_id": 714, "subtask_id": 715, "category_id": 3,
                                                     "date": "2026-11-18", "minutes": 30, "comment": "c"}, 42)

    r = run(go())
    assert order == ["POST", "DELETE"]
    assert r["deleted"] is True and r["created"]["logged_time_id"] == 99


def test_recriar_avisa_quando_exclusao_falha():
    def handler(request):
        if request.method == "POST":
            return httpx.Response(200, json={"data": {"logged_time_id": 99}})
        return httpx.Response(403, json={"error": {"code": "X"}})

    async def go():
        async with make_client(handler) as c:
            return await c.recreate_logged_time(11, {"card_id": 1, "date": "2026-11-18", "minutes": 30}, 42)

    r = run(go())
    assert r["deleted"] is False and "antigo não pôde ser excluído" in r["warning"]


def test_chave_vazia_e_rejeitada():
    with pytest.raises(BusinessmapError) as exc:
        BusinessmapClient("   ")
    assert exc.value.status == 401


# ---------- busca de cards em qualquer quadro ----------

def test_busca_por_numero_usa_card_ids_e_nao_chama_opensearch():
    calls = []

    def handler(request: httpx.Request):
        calls.append((request.method, request.url.path, dict(request.url.params)))
        if request.url.params.get("card_ids") == "1234":
            return httpx.Response(200, json={"data": {"pagination": {"all_pages": 1}, "data": [
                {"card_id": 1234, "title": "Card de outro time", "board_id": 9}]}})
        return httpx.Response(200, json={"data": {"pagination": {"all_pages": 1}, "data": []}})

    async def go():
        async with make_client(handler) as c:
            return await c.search_cards("#1234")

    cards = run(go())
    assert [c["card_id"] for c in cards] == [1234]
    assert cards[0]["board_id"] == 9
    assert not any(path.endswith("/openSearch/cards") for _, path, _ in calls)
    # Sem filtro de dono: a busca não se limita aos cards do usuário.
    assert all("owner_user_ids" not in params for _, _, params in calls)


def test_busca_por_titulo_usa_opensearch_e_ignora_arquivados():
    seen = {}

    def handler(request: httpx.Request):
        if request.url.path.endswith("/openSearch/cards"):
            seen["body"] = json.loads(request.content)
            return httpx.Response(200, json={"hits": {"hits": [
                {"_source": {"card_id": 1, "custom_id": "PRJ-1", "title": "Tela de login", "board_id": 3}},
                {"_source": {"card_id": 2, "title": "Login antigo", "board_id": 3, "is_archived": True}},
            ]}})
        return httpx.Response(200, json={"data": {"pagination": {"all_pages": 1}, "data": []}})

    async def go():
        async with make_client(handler) as c:
            return await c.search_cards("login")

    cards = run(go())
    assert [c["card_id"] for c in cards] == [1]
    assert seen["body"]["query"]["multi_match"]["query"] == "login"


def test_busca_sem_opensearch_devolve_mensagem_amigavel():
    def handler(request: httpx.Request):
        if request.url.path.endswith("/openSearch/cards"):
            return httpx.Response(403, json={"error": {"code": "X", "message": "forbidden"}})
        return httpx.Response(200, json={"data": {"pagination": {"all_pages": 1}, "data": []}})

    async def go():
        async with make_client(handler) as c:
            return await c.search_cards("relatorio mensal")

    with pytest.raises(BusinessmapError) as err:
        run(go())
    assert "número do card" in err.value.message


def test_busca_exige_termo_minimo():
    async def go():
        async with make_client(lambda r: httpx.Response(200, json={})) as c:
            return await c.search_cards(" a ")

    with pytest.raises(ValueError):
        run(go())
