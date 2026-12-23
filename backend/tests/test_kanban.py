import asyncio
import json
import sys
from pathlib import Path

import httpx
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from services.businessmap_client import BusinessmapClient, BusinessmapError, plain_lines  # noqa: E402
from services.kanban_board import build_board, build_card, build_workflows  # noqa: E402


def call(handler, fn):
    async def no_sleep(_seconds):
        return None

    async def go():
        async with BusinessmapClient(
            "chave-teste", base_url="https://exemplo.businessmap.io/api/v2",
            transport=httpx.MockTransport(handler), sleep=no_sleep,
        ) as client:
            return await fn(client)

    return asyncio.run(go())


def column(name, section, parent=0, limit=0):
    return {"workflow_id": 7, "name": name, "section": section, "parent_column_id": parent, "limit": limit}


def structure():
    return {
        "board_id": 3, "name": "Time A", "limit_type": 0,
        "workflows": {
            "8": {"type": 1, "position": 1, "is_enabled": 0, "name": "Iniciativas", "section_columns": []},
            "9": {"type": 2, "position": 2, "is_enabled": 1, "name": "Linha do tempo", "section_columns": []},
            "7": {"type": 0, "position": 0, "is_enabled": 1, "name": "Cards", "top_lanes": [21, 20],
                  "section_columns": {"1": [1], "2": [2], "3": [3], "4": [4], "5": [5]}},
        },
        "lanes": {"20": {"workflow_id": 7, "name": "Padrão"}, "21": {"workflow_id": 7, "name": "Urgente"}},
        "columns": {
            "1": column("Backlog", 1), "2": column("A fazer", 2), "3": column("Em andamento", 3, limit=5),
            "31": column("Fazendo", 3, parent=3, limit=2), "32": column("Revisão", 3, parent=3),
            "4": column("Concluído", 4), "5": column("Arquivar", 5),
        },
        "child_columns": {"3": [31, 32]},
    }


def test_estrutura_segue_a_ordem_e_abre_subcolunas():
    workflows = build_workflows(structure())
    assert [w["name"] for w in workflows] == ["Cards"]
    cards = workflows[0]
    assert [l["name"] for l in cards["lanes"]] == ["Urgente", "Padrão"]
    assert [c["name"] for c in cards["columns"]] == ["Backlog", "A fazer", "Fazendo", "Revisão", "Concluído", "Arquivar"]
    doing = cards["columns"][2]
    assert doing["limit"] == 2
    assert doing["parents"] == [{"column_id": 3, "name": "Em andamento", "limit": 5}]


def test_subcoluna_listada_na_secao_nao_duplica_nem_perde_o_grupo():
    s = structure()
    s["workflows"]["7"]["section_columns"]["3"] = [31, 32, 3]
    doing = [c for c in build_workflows(s)[0]["columns"] if c["section"] == 3]
    assert [c["name"] for c in doing] == ["Fazendo", "Revisão"]
    assert all(c["parents"] for c in doing)


def test_mapas_vazios_podem_vir_como_lista():
    s = {**structure(), "child_columns": []}
    assert "Em andamento" in [c["name"] for c in build_workflows(s)[0]["columns"]]
    assert build_workflows({"workflows": [], "lanes": [], "columns": []}) == []


@pytest.mark.parametrize("raw,expected", [(None, 3), (1, 1), (4, 4), (250, 4)])
def test_prioridade_segue_a_regra_da_api(raw, expected):
    assert build_card({"card_id": 1, "priority": raw})["priority"] == expected


def test_card_bloqueado_e_subtarefas():
    card = build_card({"card_id": 1, "title": "X", "is_blocked": 1, "block_reason": {"comment": " Falta acesso "},
                       "finished_subtask_count": 2, "unfinished_subtask_count": 1})
    assert card["block_comment"] == "Falta acesso"
    assert (card["finished_subtasks"], card["total_subtasks"]) == (2, 3)
    assert build_card({"card_id": 2, "is_blocked": 1, "block_reason": None})["block_comment"] == ""
    assert build_card({"card_id": 3, "is_blocked": 0})["block_comment"] is None


def test_quadro_usa_poucas_consultas_e_avisa_quando_corta():
    paths = []

    def handler(request: httpx.Request):
        paths.append(request.url.path.removeprefix("/api/v2"))
        assert request.method == "GET"
        if request.url.path.endswith("/currentStructure"):
            return httpx.Response(200, json={"data": structure()})
        assert request.url.params["board_ids"] == "3"
        page = int(request.url.params["page"])
        return httpx.Response(200, json={"data": {
            "pagination": {"all_pages": 9}, "data": [{"card_id": page, "position": 10 - page}]}})

    board = call(handler, lambda c: c.kanban(3))
    assert paths == ["/boards/3/currentStructure", "/cards", "/cards", "/cards"]
    assert board["truncated"] is True
    assert [c["card_id"] for c in board["cards"]] == [3, 2, 1]


def test_diretorio_tolera_falta_de_permissao_mas_nao_chave_invalida():
    def handler(request: httpx.Request):
        if request.url.path.endswith("/users"):
            return httpx.Response(403, json={"error": {"code": "X", "message": "forbidden"}})
        if request.url.path.endswith("/cardTypes"):
            return httpx.Response(200, json={"data": [{"type_id": 1, "name": "Correção"}]})
        return httpx.Response(200, json={"data": [{"workspace_id": 5, "name": "Produto"}]})

    directory = call(handler, lambda c: c.kanban_directory())
    assert directory == {"users": [], "types": [{"type_id": 1, "name": "Correção"}],
                         "workspaces": [{"workspace_id": 5, "name": "Produto"}]}
    with pytest.raises(BusinessmapError):
        call(lambda r: httpx.Response(401, json={}), lambda c: c.kanban_directory())


def test_detalhes_do_card_em_texto_simples():
    def handler(request: httpx.Request):
        if request.url.path.endswith("/comments"):
            return httpx.Response(200, json={"data": [
                {"comment_id": 1, "text": "<p>Antigo</p>", "created_at": "2026-01-01", "author": {"type": "internal", "value": 2}},
                {"comment_id": 2, "text": "Novo", "created_at": "2026-02-01", "sender": {"type": "external", "value": "x"}},
            ]})
        return httpx.Response(200, json={"data": {
            "card_id": 9, "board_id": 3, "description": "<p>Linha 1</p><ul><li>A &amp; B</li></ul>",
            "subtasks": [{"subtask_id": 4, "description": "<p>Testar</p>", "finished_at": "2026-01-02"}]}})

    card = call(handler, lambda c: c.kanban_card(9))
    assert card["description"] == "Linha 1\nA & B"
    assert card["url"] == "https://exemplo.businessmap.io/ctrl_board/3/cards/9/details/"
    assert card["subtasks"] == [{"subtask_id": 4, "description": "Testar", "finished": True}]
    assert [c["comment_id"] for c in card["comments"]] == [2, 1]
    assert card["comments"][0]["author"]["type"] == "external"


def test_plain_lines_vazio():
    assert plain_lines(None) == "" and plain_lines("<p> </p>") == ""


# ---------- movimentação ----------

def test_regras_de_movimentacao_vem_da_estrutura():
    s = structure()
    s["allow_exceeding"] = 1
    s["columns"]["2"]["checklist_items"] = [90, 91]
    s["columns"]["2"]["card_ordering"] = '[{"field_name":"priority"}]'
    s["columns"]["4"]["card_ordering"] = None
    s["column_checklist_items"] = {"90": {"column_id": 2, "text": "Estimado", "position": 0}}
    s["cell_card_orderings"] = {"21": {"4": '[{"field_name":"deadline"}]'}}
    s["cell_limits"] = {"20": {"4": 6}}
    s["lane_section_limits"] = {"20": {"3": 10}}
    board = build_board(s, [{"card_id": 1, "checked_column_checklist_items": [{"item_id": 90}]}])
    columns = {c["name"]: c for c in board["workflows"][0]["columns"]}
    assert board["exceeding_policy"] == 1
    assert columns["A fazer"]["exit_criteria"] == [{"item_id": 90, "text": "Estimado"}]
    assert columns["A fazer"]["auto_order"] is True and columns["Concluído"]["auto_order"] is False
    assert columns["Concluído"]["auto_order_lanes"] == [21]
    assert columns["Concluído"]["lane_limits"] == {"20": 6}
    assert board["workflows"][0]["lanes"][1]["section_limits"] == {"3": 10}
    assert board["cards"][0]["checked_criteria"] == [90]


def move_handler(seen, column_id=2):
    def handler(request: httpx.Request):
        assert request.url.path == "/api/v2/cards/9"
        if request.method == "PATCH":
            seen.append(json.loads(request.content))
        return httpx.Response(200, json={"data": {"card_id": 9, "column_id": column_id, "lane_id": 20}})
    return handler


def test_mover_envia_so_os_campos_da_movimentacao():
    seen = []
    call(move_handler(seen), lambda c: c.move_card(9, 2, 20, 31, 21, position=0, exceeding_reason="  Urgente "))
    call(move_handler(seen), lambda c: c.move_card(9, 2, 20, 31, 20))
    assert seen == [
        {"column_id": 31, "lane_id": 21, "position": 0, "exceeding_reason": "Urgente"},
        {"column_id": 31, "lane_id": 20},
    ]


def test_mover_nao_sobrescreve_a_movimentacao_de_outra_pessoa():
    seen = []
    with pytest.raises(BusinessmapError) as err:
        call(move_handler(seen, column_id=4), lambda c: c.move_card(9, 2, 20, 31, 20))
    assert err.value.status == 409 and seen == []


# ---------- ações no card ----------

def recorder(seen, response=None):
    def handler(request: httpx.Request):
        body = json.loads(request.content) if request.content else None
        seen.append((request.method, request.url.path.removeprefix("/api/v2"), body))
        return response or httpx.Response(204)
    return handler


def test_editar_envia_so_o_que_mudou_e_nulo_limpa():
    seen = []
    call(recorder(seen), lambda c: c.update_card(9, {"owner_user_id": None}))
    call(recorder(seen), lambda c: c.update_card(9, {"deadline": "2026-01-31", "title": "ignorado"}))
    assert [b for _, _, b in seen] == [{"owner_user_id": None}, {"deadline": "2026-01-31T23:59:59+00:00"}]
    for invalid in ({}, {"deadline": "31/01"}, {"priority": 9}):
        with pytest.raises(ValueError):
            call(recorder(seen), lambda c: c.update_card(9, invalid))
    assert len(seen) == 2


def test_incluir_e_remover_corresponsaveis():
    seen = []
    call(recorder(seen), lambda c: c.update_card(9, {"co_owner_ids_to_add": [5]}))
    call(recorder(seen), lambda c: c.update_card(9, {"co_owner_ids_to_remove": [5]}))
    created = httpx.Response(200, json={"data": [{"card_id": 50, "column_id": 1, "lane_id": 20, "co_owner_ids": [5, 6]}]})
    card = call(recorder(seen, created), lambda c: c.create_card("Novo", 1, 20, co_owner_ids_to_add=[5, 6]))
    assert [b for _, _, b in seen] == [
        {"co_owner_ids_to_add": [5]},
        {"co_owner_ids_to_remove": [5]},
        {"title": "Novo", "column_id": 1, "lane_id": 20, "co_owner_ids_to_add": [5, 6]},
    ]
    assert card["co_owner_ids"] == [5, 6]


def test_mover_para_a_raia_de_outra_pessoa_e_uma_gravacao_so():
    seen = []
    call(move_handler(seen), lambda c: c.move_card(9, 2, 20, 31, 20, changes={"owner_user_id": 5}))
    assert seen == [{"owner_user_id": 5, "column_id": 31, "lane_id": 20}]


def test_criar_card():
    seen = []
    created = httpx.Response(200, json={"data": [{"card_id": 50, "title": "Novo", "column_id": 1, "lane_id": 20}]})
    card = call(recorder(seen, created), lambda c: c.create_card(
        " Novo ", 1, 20, description="a < b\n\nfim", type_id=2, parent_card_id=8, owner_user_id=None, priority=2))
    assert seen == [("POST", "/cards", {
        "title": "Novo", "column_id": 1, "lane_id": 20, "priority": 2, "type_id": 2,
        "links_to_existing_cards_to_add_or_update": [{"linked_card_id": 8, "link_type": "parent"}],
        "description": "<p>a &lt; b</p><p>fim</p>"})]
    assert card["card_id"] == 50 and card["priority"] == 3
    with pytest.raises(ValueError):
        call(recorder(seen), lambda c: c.create_card("  ", 1, 20))


def test_comentario_e_subtarefa():
    seen = []
    comment = call(
        recorder(seen, httpx.Response(200, json={"data": {"comment_id": 3, "type": "plain", "text": "usa List<String>"}})),
        lambda c: c.add_comment(9, " usa List<String> "))
    assert comment["comment_id"] == 3 and comment["text"] == "usa List<String>"
    subtask = call(
        recorder(seen, httpx.Response(200, json={"data": {"subtask_id": 4, "description": "<p>Testar &lt;b&gt;</p>"}})),
        lambda c: c.add_subtask(9, "Testar <b>"))
    assert subtask == {"subtask_id": 4, "description": "Testar <b>", "finished": False}
    call(recorder(seen), lambda c: c.finish_subtask(9, 4, True))
    assert seen == [
        ("POST", "/cards/9/comments", {"text": "usa List<String>"}),
        ("POST", "/cards/9/subtasks", {"description": "<p>Testar &lt;b&gt;</p>"}),
        ("PATCH", "/cards/9/subtasks/4", {"is_finished": 1}),
    ]


def test_bloquear_e_desbloquear():
    seen = []
    call(recorder(seen), lambda c: c.block_card(9, " Falta acesso "))
    call(recorder(seen), lambda c: c.block_card(9, "Fornecedor", 7))
    call(recorder(seen), lambda c: c.unblock_card(9))
    assert seen == [
        ("PUT", "/cards/9/blockReason", {"comment": "Falta acesso"}),
        ("PUT", "/cards/9/blockReason", {"comment": "Fornecedor", "reason_id": 7}),
        ("DELETE", "/cards/9/blockReason", None),
    ]
    with pytest.raises(ValueError):
        call(recorder(seen), lambda c: c.block_card(9, " "))


def test_motivos_de_bloqueio_do_quadro():
    def handler(request: httpx.Request):
        if request.url.path.endswith("/boards/3/blockReasons"):
            return httpx.Response(200, json={"data": [{"reason_id": 7}]})
        assert request.url.params["reason_ids"] == "7"
        return httpx.Response(200, json={"data": [{"reason_id": 7, "label": "Esperando terceiros"}]})
    assert call(handler, lambda c: c.block_reasons(3)) == [{"reason_id": 7, "label": "Esperando terceiros"}]
    assert call(lambda r: httpx.Response(403, json={}), lambda c: c.block_reasons(3)) == []


@pytest.mark.parametrize("fn", [
    lambda c: c.add_comment(9, "oi"),
    lambda c: c.create_card("Novo", 1, 20),
    lambda c: c.create_logged_times([{"card_id": 9, "date": "2026-01-05", "minutes": 30}], 1),
])
def test_criacao_nao_e_repetida_apos_erro_do_servidor(fn):
    """Um 503 pode chegar depois de gravar: repetir duplicaria horas, cards ou comentários."""
    seen = []
    with pytest.raises(BusinessmapError):
        call(recorder(seen, httpx.Response(503, json={})), fn)
    assert len(seen) == 1


def test_regras_de_chegada_e_de_saida():
    seen = []
    condition = {"field_type": "plain", "field_name": "tags", "operator": "are_present", "values": []}
    response = httpx.Response(200, json={"data": [{"rule_id": 1, "name": "Entrada", "is_enabled": 1, "workflow_id": 7, "conditions": [condition]}]})
    rules = call(recorder(seen, response), lambda c: c.movement_rules(3, "arrival"))
    assert seen[0][1] == "/boards/3/arrivalRules"
    assert rules[0]["conditions"] == [condition] and rules[0]["column_id"] is None
    assert call(lambda r: httpx.Response(403, json={}), lambda c: c.movement_rules(3, "departure")) == []
