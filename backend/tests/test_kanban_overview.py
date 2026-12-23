import httpx

from services import businessmap_client
from services.kanban_overview import build_overview
from test_kanban import call, structure


def board(board_id, name, **extra):
    return {"board_id": board_id, "workspace_id": 1, "name": name, "type": 1, "structure": structure(), **extra}


def test_times_trazem_colunas_e_limites():
    overview = build_overview([board(3, "Time B"), board(4, "Time A")], [])
    assert [t["name"] for t in overview["teams"]] == ["Time A", "Time B"]
    doing = next(c for c in overview["teams"][0]["columns"] if c["name"] == "Fazendo")
    assert doing["limit"] == 2 and doing["parents"][0]["limit"] == 5 and not doing["is_initiative"]


def test_sem_estrutura_o_time_aparece_sem_colunas():
    for missing in (None, []):
        assert build_overview([board(3, "Time", structure=missing)], [])["teams"][0]["columns"] == []


def test_cards_sem_repeticao_e_so_dos_times_exibidos():
    card = {"card_id": 1, "board_id": 3, "column_id": 31, "section": 3, "title": "A", "is_blocked": 1,
            "block_reason": {"comment": "Esperando"}, "co_owner_ids": [5]}
    cards = build_overview([board(3, "Time")], [card, card, {**card, "card_id": 2, "board_id": 99}])["cards"]
    assert [c["card_id"] for c in cards] == [1]
    assert cards[0]["section"] == 3 and cards[0]["block_comment"] == "Esperando" and cards[0]["co_owner_ids"] == [5]


def server(seen, all_pages=1):
    def handler(request):
        params = dict(request.url.params)
        seen.append((request.url.path.rsplit("/", 1)[1], params))
        if request.url.path.endswith("/boards"):
            return httpx.Response(200, json={"data": [board(3, "Time"), board(4, "Canvas", type=2)]})
        mine = "owner_user_ids" in params
        card = {"card_id": 9 if mine else 1, "board_id": 3, "section": 3}
        return httpx.Response(200, json={"data": {"pagination": {"all_pages": all_pages}, "data": [card]}})
    return handler


def test_busca_so_os_times_do_usuario():
    seen = []
    result = call(server(seen), lambda c: c.kanban_overview(7))
    assert seen[0][1]["if_assigned"] == "1"
    assert [(p["board_ids"], p["sections"]) for path, p in seen if path == "cards"] == [("3", "2,3"), ("3", "1,4")]
    assert not result["truncated"]


def test_todos_os_times_nao_filtra_quadros():
    seen = []
    call(server(seen), lambda c: c.kanban_overview(7, only_mine=False))
    assert not any("if_assigned" in p or "board_ids" in p for _, p in seen)


def test_com_cards_demais_os_do_usuario_nao_faltam():
    seen = []
    result = call(server(seen, all_pages=50), lambda c: c.kanban_overview(7))
    assert result["truncated"]
    assert {c["card_id"] for c in result["cards"]} == {1, 9}
    assert len(seen) == 1 + 2 * businessmap_client.OVERVIEW_MAX_PAGES + 1
