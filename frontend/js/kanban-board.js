/**
 * Regras do quadro Kanban (puro, testável): filtros, raias, limites e cards parados.
 */

import { normalizeLabel } from "./ui.js";

export const PRIORITIES = { 1: "Crítica", 2: "Alta", 3: "Média", 4: "Baixa" };
export const STALE_DAYS = 5;

const SECTION_IN_PROGRESS = 3;
export const SECTION_DONE = 4;
export const SECTION_ARCHIVE = 5;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Dias completos desde que o card chegou à posição atual; null quando a data não veio. */
export function daysInPosition(card, now = Date.now()) {
  const since = Date.parse(card.in_position_since || "");
  return Number.isNaN(since) ? null : Math.max(0, Math.floor((now - since) / DAY_MS));
}

/** Parado: há dias na mesma posição de uma coluna de trabalho em andamento. */
export function isStale(card, column, now = Date.now()) {
  return column?.section === SECTION_IN_PROGRESS && (daysInPosition(card, now) ?? 0) >= STALE_DAYS;
}

export const cardRef = (card) => card.custom_id || `#${card.card_id}`;

export const isPersonOn = (card, userId) => card.owner_user_id === userId || card.co_owner_ids.includes(userId);

/**
 * @param {{ q?: string, person?: number|null, type?: number|null, only?: ""|"blocked"|"stale" }} filter
 */
export function filterCards(cards, columns, filter, now = Date.now()) {
  const q = normalizeLabel(filter.q).replace(/^#/, "");
  const byId = new Map(columns.map((c) => [c.column_id, c]));
  return cards.filter((card) => {
    if (filter.person && !isPersonOn(card, filter.person)) return false;
    if (filter.type && card.type_id !== filter.type) return false;
    if (filter.only === "blocked" && !card.is_blocked) return false;
    if (filter.only === "stale" && !isStale(card, byId.get(card.column_id), now)) return false;
    return !q || normalizeLabel(`${card.card_id} ${card.custom_id || ""} ${card.title}`).includes(q);
  });
}

/** Ocupação de uma coluna (ou grupo): quantidade de cards ou soma dos tamanhos, conforme o quadro. */
export function columnLoad(cards, columnIds, bySize = false) {
  const inside = cards.filter((c) => columnIds.includes(c.column_id));
  return bySize ? inside.reduce((sum, c) => sum + (Number(c.size) || 0), 0) : inside.length;
}

/** Raias a exibir: [{ key, label, cards }]. As do quadro aparecem sempre; as demais, só com cards. */
export function buildLanes(cards, group, { lanes = [], personName = (id) => `Pessoa ${id}`, me = null } = {}) {
  if (group === "lane") {
    return lanes.map((l) => ({ key: `l${l.lane_id}`, label: l.name, cards: cards.filter((c) => c.lane_id === l.lane_id) }));
  }
  if (group === "priority") {
    return Object.entries(PRIORITIES)
      .map(([p, name]) => ({ key: `p${p}`, label: `Prioridade ${name.toLowerCase()}`, cards: cards.filter((c) => c.priority === Number(p)) }))
      .filter((l) => l.cards.length);
  }
  if (group === "person") {
    const rank = (id) => (id === me ? 0 : id ? 1 : 2);
    return [...new Set(cards.map((c) => c.owner_user_id || null))]
      .map((id) => ({ id, key: `u${id || 0}`, label: id ? personName(id) : "Sem responsável", cards: cards.filter((c) => (c.owner_user_id || null) === id) }))
      .sort((a, b) => rank(a.id) - rank(b.id) || a.label.localeCompare(b.label, "pt-BR"));
  }
  return [{ key: "all", label: "", cards }];
}

/** Iniciais para o avatar: primeira letra do primeiro e do último nome. */
export function initials(name) {
  const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  return (parts[0][0] + (parts.length > 1 ? parts.at(-1)[0] : "")).toUpperCase();
}
