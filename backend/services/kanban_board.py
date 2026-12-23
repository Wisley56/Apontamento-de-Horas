"""
Montagem do quadro Kanban a partir das respostas da API v2 do Businessmap (puro, sem rede).

- GET /boards/{id}/currentStructure → fluxos, raias e colunas (com subcolunas e limites).
- GET /cards?board_ids=             → cards ativos do quadro.

Seções das colunas: 1 Backlog, 2 Solicitado, 3 Em andamento, 4 Concluído, 5 Pronto para arquivar.
Tipos de fluxo: 0 Cards, 1 Iniciativas, 2 Linha do tempo (não é um quadro de colunas; fica de fora).
"""

from __future__ import annotations

from typing import Any, Dict, List, Optional

SECTIONS = ("1", "2", "3", "4", "5")
COLUMN_WORKFLOW_TYPES = (0, 1)
LIMIT_BY_SIZE = 1
DEFAULT_PRIORITY = 3
LOWEST_PRIORITY = 4


def _mapping(value: Any) -> Dict[str, Any]:
    """Mapas vazios podem chegar como lista vazia ([]) em vez de objeto."""
    return {str(k): v for k, v in value.items()} if isinstance(value, dict) else {}


def _is_auto_ordered(ordering: Any) -> bool:
    return bool(ordering) and ordering != "[]"


def _leaf_columns(section_ids: List[int], columns: dict, children: dict, structure: dict) -> List[dict]:
    """Colunas onde os cards ficam de fato: uma coluna com subcolunas dá lugar a elas."""
    leaves: List[dict] = []
    criteria = _mapping(structure.get("column_checklist_items"))
    cell_orderings = _mapping(structure.get("cell_card_orderings"))
    cell_limits = _mapping(structure.get("cell_limits"))
    seen = set()

    def walk(column_id: int, parents: List[dict]):
        key = str(column_id)
        column = columns.get(key)
        if column is None or key in seen:
            return
        seen.add(key)
        sub = children.get(key) or []
        if sub:
            group = {"column_id": int(key), "name": column.get("name") or "", "limit": column.get("limit") or 0}
            for child in sub:
                walk(child, [*parents, group])
            return
        leaves.append({
            "column_id": int(key),
            "name": column.get("name") or "",
            "section": column.get("section"),
            "limit": column.get("limit") or 0,
            "parents": parents,
            # Critérios de saída: o que o time combinou cumprir antes de o card deixar a coluna.
            "exit_criteria": [
                {"item_id": int(i), "text": criteria[str(i)].get("text") or ""}
                for i in column.get("checklist_items") or []
                if str(i) in criteria
            ],
            "auto_order": _is_auto_ordered(column.get("card_ordering")),
            "auto_order_lanes": [
                int(lane) for lane, cells in cell_orderings.items() if _is_auto_ordered(_mapping(cells).get(key))
            ],
            "lane_limits": {lane: _mapping(cells)[key] for lane, cells in cell_limits.items() if _mapping(cells).get(key)},
        })

    # Colunas de primeiro nível antes, para uma subcoluna listada na seção não perder o grupo.
    top = [c for c in section_ids if not (columns.get(str(c)) or {}).get("parent_column_id")]
    for column_id in [*top, *section_ids]:
        walk(column_id, [])
    return leaves


def build_workflows(structure: dict) -> List[dict]:
    """Fluxos visíveis do quadro, na ordem do Businessmap, cada um com suas raias e colunas."""
    columns = _mapping(structure.get("columns"))
    lanes = _mapping(structure.get("lanes"))
    children = _mapping(structure.get("child_columns"))
    section_limits = _mapping(structure.get("lane_section_limits"))
    result = []
    for key, workflow in _mapping(structure.get("workflows")).items():
        if not workflow.get("is_enabled", 1) or workflow.get("type", 0) not in COLUMN_WORKFLOW_TYPES:
            continue
        sections = _mapping(workflow.get("section_columns"))
        lane_ids = [str(i) for i in workflow.get("top_lanes") or []]
        lane_ids += [k for k, lane in lanes.items() if str(lane.get("workflow_id")) == key and k not in lane_ids]
        result.append({
            "workflow_id": int(key),
            "name": workflow.get("name") or "",
            "type": workflow.get("type", 0),
            "position": workflow.get("position") or 0,
            "lanes": [
                {"lane_id": int(i), "name": lanes[i].get("name") or "", "section_limits": _mapping(section_limits.get(i))}
                for i in lane_ids
                if i in lanes
            ],
            "columns": [c for s in SECTIONS for c in _leaf_columns(sections.get(s) or [], columns, children, structure)],
        })
    return sorted(result, key=lambda w: w["position"])


def _priority(value: Any) -> int:
    """1 crítica, 2 alta, 3 média, 4 baixa. Nulo vale média; acima de 4 vale baixa (regra da API)."""
    return min(int(value), LOWEST_PRIORITY) if value else DEFAULT_PRIORITY


def _block_comment(card: dict) -> Optional[str]:
    if not card.get("is_blocked"):
        return None
    reason = card.get("block_reason")
    return ((reason.get("comment") if isinstance(reason, dict) else None) or "").strip()


def build_card(card: dict) -> dict:
    finished = card.get("finished_subtask_count") or 0
    return {
        "card_id": card.get("card_id"),
        "custom_id": card.get("custom_id"),
        "title": card.get("title") or f"Card {card.get('card_id')}",
        "owner_user_id": card.get("owner_user_id"),
        "co_owner_ids": card.get("co_owner_ids") or [],
        "type_id": card.get("type_id"),
        "size": card.get("size"),
        "priority": _priority(card.get("priority")),
        "deadline": card.get("deadline"),
        "workflow_id": card.get("workflow_id"),
        "column_id": card.get("column_id"),
        "lane_id": card.get("lane_id"),
        "position": card.get("position") or 0,
        "in_position_since": card.get("in_current_position_since"),
        "is_blocked": bool(card.get("is_blocked")),
        "block_comment": _block_comment(card),
        "finished_subtasks": finished,
        "total_subtasks": finished + (card.get("unfinished_subtask_count") or 0),
        "comment_count": card.get("comment_count") or 0,
        "checked_criteria": [
            i.get("item_id") if isinstance(i, dict) else i for i in card.get("checked_column_checklist_items") or []
        ],
    }


def build_board(structure: dict, cards: List[dict], truncated: bool = False) -> dict:
    return {
        "board_id": structure.get("board_id"),
        "name": structure.get("name") or "",
        "limit_by_size": structure.get("limit_type") == LIMIT_BY_SIZE,
        # Ao passar do limite: 0 livre, 1 só com motivo, 2 proibido.
        "exceeding_policy": structure.get("allow_exceeding") or 0,
        "allows_generic_block": structure.get("allow_generic_blocker", 1) != 0,
        "workflows": build_workflows(structure),
        "cards": sorted((build_card(c) for c in cards), key=lambda c: c["position"]),
        "truncated": truncated,
    }
