/**
 * Regras de movimentação do Kanban (puro, testável): posição, limites e critérios de saída.
 * A ordem da lista de cards é a ordem do quadro; a célula é o par coluna + raia.
 */

import { columnLoad } from "./kanban-board.js";

/** Política do quadro ao passar do limite (allow_exceeding). */
export const EXCEEDING = { FREE: 0, NEEDS_REASON: 1, FORBIDDEN: 2 };

const inCell = (card, place) => card.column_id === place.column_id && card.lane_id === place.lane_id;
const cellOf = (cards, place, exceptId) => cards.filter((c) => c.card_id !== exceptId && inCell(c, place));

export const isAutoOrdered = (column, laneId) => column.auto_order || column.auto_order_lanes.includes(laneId);

/** Onde o card está: { column_id, lane_id, position }. */
export function placeOf(cards, card) {
  return { column_id: card.column_id, lane_id: card.lane_id, position: cards.filter((c) => inCell(c, card)).indexOf(card) };
}

/**
 * Posição na célula de destino a partir do que está na tela, que pode ter filtros ou várias
 * raias juntas: fica antes do primeiro card seguinte que seja da mesma célula, ou no fim.
 */
export function dropPosition(cards, card, place, followingIds = []) {
  const cell = cellOf(cards, place, card.card_id);
  const index = cell.findIndex((c) => c.card_id === followingIds.find((id) => cell.some((x) => x.card_id === id)));
  return index < 0 ? cell.length : index;
}

/** Nova lista com o card no lugar indicado. A lista recebida não é alterada. */
export function applyMove(cards, cardId, place, changes = {}) {
  const card = cards.find((c) => c.card_id === cardId);
  if (!card) return cards;
  const rest = cards.filter((c) => c !== card);
  const next = cellOf(rest, place)[place.position];
  const at = next ? rest.indexOf(next) : rest.length;
  const moved = { ...card, ...changes, column_id: place.column_id, lane_id: place.lane_id };
  return [...rest.slice(0, at), moved, ...rest.slice(at)];
}

/**
 * O que muda ao soltar em uma raia: a raia do quadro, o responsável ou a prioridade,
 * conforme o agrupamento. As chaves são as de buildLanes.
 */
export function laneTarget(card, group, laneKey) {
  const id = laneKey ? Number(laneKey.slice(1)) : null;
  const target = { lane_id: card.lane_id, changes: {} };
  if (id === null) return target;
  if (group === "lane") target.lane_id = id;
  if (group === "person" && id !== (card.owner_user_id || 0)) target.changes = { owner_user_id: id || null };
  if (group === "priority" && id !== card.priority) target.changes = { priority: id };
  return target;
}

/** Limites que o destino passaria a exceder: [{ name, limit, load }]. */
export function exceededLimits(cards, card, place, { columns, lanes, bySize = false }) {
  const after = cards.map((c) => (c === card ? { ...c, column_id: place.column_id, lane_id: place.lane_id } : c));
  const target = columns.find((c) => c.column_id === place.column_id);
  const lane = lanes.find((l) => l.lane_id === place.lane_id);
  const ofLane = (list) => list.filter((c) => c.lane_id === place.lane_id);
  const idsWhere = (test) => columns.filter(test).map((c) => c.column_id);
  const checks = [
    { name: target.name, limit: target.limit, ids: [target.column_id], scope: (l) => l },
    ...target.parents.map((p) => ({
      name: p.name, limit: p.limit, ids: idsWhere((c) => c.parents.some((x) => x.column_id === p.column_id)), scope: (l) => l,
    })),
    { name: `${target.name} na raia ${lane?.name}`, limit: target.lane_limits[place.lane_id], ids: [target.column_id], scope: ofLane },
    { name: `Etapa de ${target.name} na raia ${lane?.name}`, limit: lane?.section_limits[target.section], ids: idsWhere((c) => c.section === target.section), scope: ofLane },
  ];
  return checks
    .filter((c) => c.limit > 0)
    .map((c) => ({ name: c.name, limit: c.limit, load: columnLoad(c.scope(after), c.ids, bySize), before: columnLoad(c.scope(cards), c.ids, bySize) }))
    .filter((c) => c.load > c.limit && c.load > c.before)
    .map(({ name, limit, load }) => ({ name, limit, load }));
}

/** Critérios de saída ainda não cumpridos, quando o card avança no fluxo. */
export function pendingCriteria(card, place, columns) {
  const from = columns.findIndex((c) => c.column_id === card.column_id);
  const to = columns.findIndex((c) => c.column_id === place.column_id);
  if (from < 0 || to <= from) return [];
  return columns[from].exit_criteria.filter((i) => !card.checked_criteria.includes(i.item_id)).map((i) => i.text);
}
