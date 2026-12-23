"""
Resumo de vários quadros para "Meu foco" e "Todos os times" (puro, sem rede).

- GET /boards?expand=structure → times e suas colunas.
- GET /cards                   → cards ativos, com a seção em que estão.
"""

from __future__ import annotations

from typing import List

from .kanban_board import LIMIT_BY_SIZE, build_card, build_workflows

INITIATIVES_WORKFLOW = 1
AI_CANVAS_BOARD = 2
CARD_FIELDS = (
    "card_id", "custom_id", "title", "owner_user_id", "co_owner_ids", "size", "priority", "deadline",
    "column_id", "in_position_since", "is_blocked", "block_comment",
)


def is_kanban(board: dict) -> bool:
    return board.get("type") != AI_CANVAS_BOARD


def build_team(board: dict) -> dict:
    """Sem a estrutura (o formato no lote não é documentado), o time aparece sem nomes de coluna nem limites."""
    structure = board.get("structure")
    structure = structure if isinstance(structure, dict) else {}
    return {
        "board_id": board.get("board_id"),
        "workspace_id": board.get("workspace_id"),
        "name": board.get("name") or "",
        "limit_by_size": structure.get("limit_type") == LIMIT_BY_SIZE,
        "columns": [
            {
                "column_id": c["column_id"], "name": c["name"], "limit": c["limit"], "parents": c["parents"],
                "is_initiative": w["type"] == INITIATIVES_WORKFLOW,
            }
            for w in build_workflows(structure)
            for c in w["columns"]
        ],
    }


def build_overview(boards: List[dict], cards: List[dict], truncated: bool = False) -> dict:
    teams = sorted((build_team(b) for b in boards if is_kanban(b)), key=lambda t: t["name"].lower())
    known = {t["board_id"] for t in teams}
    unique = {c.get("card_id"): c for c in cards if c.get("board_id") in known}
    return {
        "teams": teams,
        "cards": [
            {**{k: v for k, v in build_card(c).items() if k in CARD_FIELDS},
             "board_id": c["board_id"], "section": c.get("section")}
            for c in unique.values()
        ],
        "truncated": truncated,
    }
