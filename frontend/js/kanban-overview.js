/**
 * Regras de "Meu foco" e "Todos os times" (puro, testável).
 * Recebe { teams, cards } do resumo; cada card traz a seção em que está.
 */

import { columnLoad, daysInPosition, isPersonOn, isStale } from "./kanban-board.js";

export const SECTIONS = { 1: "Backlog", 2: "A fazer", 3: "Em andamento", 4: "Concluído" };
const [BACKLOG, REQUESTED, IN_PROGRESS] = [1, 2, 3];

export const isCardStale = (card, now) => isStale(card, { section: card.section }, now);

const byUrgency = (a, b) => a.priority - b.priority || (a.deadline || "9999").localeCompare(b.deadline || "9999") || a.card_id - b.card_id;

/** Trabalho da pessoa, como responsável ou corresponsável: { doing, blocked, next }. */
export function focusGroups(cards, userId) {
  const mine = cards.filter((c) => isPersonOn(c, userId) && c.section <= IN_PROGRESS).sort(byUrgency);
  const free = mine.filter((c) => !c.is_blocked);
  return {
    doing: free.filter((c) => c.section === IN_PROGRESS),
    blocked: mine.filter((c) => c.is_blocked),
    next: [REQUESTED, BACKLOG].flatMap((s) => free.filter((c) => c.section === s)),
  };
}

/** Colunas e grupos de colunas acima do limite: [{ name, load, limit }]. */
export function overLimits(team, cards) {
  const areas = new Map();
  for (const column of team.columns) {
    for (const area of [...column.parents, column]) {
      if (!area.limit) continue;
      const known = areas.get(area.column_id) || { name: area.name, limit: area.limit, ids: [] };
      known.ids.push(column.column_id);
      areas.set(area.column_id, known);
    }
  }
  return [...areas.values()]
    .map(({ name, limit, ids }) => ({ name, limit, load: columnLoad(cards, ids, team.limit_by_size) }))
    .filter((a) => a.load > a.limit);
}

/** Iniciativas ficam de fora: duram meses e apareceriam sempre como paradas. */
function workCards(teams, cards) {
  const initiatives = new Set(teams.flatMap((t) => t.columns.filter((c) => c.is_initiative).map((c) => c.column_id)));
  return cards.filter((c) => !initiatives.has(c.column_id));
}

/** Situação de cada time: [{ team, counts: { [seção]: n }, blocked, stale, over }]. */
export function teamSummaries({ teams, cards }, now = Date.now()) {
  const byTeam = new Map(teams.map((t) => [t.board_id, []]));
  for (const c of workCards(teams, cards)) byTeam.get(c.board_id)?.push(c);
  return teams.map((team) => {
    const own = byTeam.get(team.board_id);
    return {
      team,
      counts: Object.fromEntries(Object.keys(SECTIONS).map((s) => [s, own.filter((c) => c.section === Number(s)).length])),
      blocked: own.filter((c) => c.is_blocked).length,
      stale: own.filter((c) => isCardStale(c, now)).length,
      over: overLimits(team, own),
    };
  });
}

/** Cards bloqueados e depois os parados, dos mais antigos para os mais novos. */
export function needsAttention({ teams, cards }, now = Date.now()) {
  const days = (c) => daysInPosition(c, now) ?? 0;
  return workCards(teams, cards)
    .filter((c) => c.is_blocked || isCardStale(c, now))
    .sort((a, b) => b.is_blocked - a.is_blocked || days(b) - days(a));
}
