import test from "node:test";
import assert from "node:assert/strict";
import { focusGroups, needsAttention, overLimits, teamSummaries } from "../js/kanban-overview.js";

const NOW = Date.parse("2026-12-23T12:00:00Z");
const since = (days) => new Date(NOW - days * 86400000).toISOString();
const card = (card_id, extra = {}) => ({
  card_id, title: `Card ${card_id}`, board_id: 1, column_id: 31, section: 3, owner_user_id: 7, co_owner_ids: [],
  priority: 3, deadline: null, size: null, in_position_since: since(0), is_blocked: false, ...extra,
});
const group = { column_id: 3, name: "Em andamento", limit: 3 };
const team = (extra = {}) => ({
  board_id: 1, name: "Time", limit_by_size: false,
  columns: [
    { column_id: 31, name: "Fazendo", limit: 1, parents: [group] },
    { column_id: 32, name: "Revisão", limit: 0, parents: [group] },
    { column_id: 90, name: "Épicos", limit: 0, parents: [], is_initiative: true },
  ],
  ...extra,
});
const ids = (cards) => cards.map((c) => c.card_id);

test("meu foco separa o que está em andamento, bloqueado e próximo", () => {
  const groups = focusGroups([
    card(1), card(2, { is_blocked: true }), card(3, { section: 1, priority: 1 }), card(4, { section: 2 }),
    card(5, { section: 4 }), card(6, { owner_user_id: 8 }), card(7, { owner_user_id: 8, co_owner_ids: [7], priority: 1 }),
  ], 7);
  assert.deepEqual([ids(groups.doing), ids(groups.blocked), ids(groups.next)], [[7, 1], [2], [4, 3]]);
});

test("com a mesma prioridade, o prazo mais próximo vem antes", () => {
  const { doing } = focusGroups([card(1), card(2, { deadline: "2027-02-01" }), card(3, { deadline: "2027-01-01" })], 7);
  assert.deepEqual(ids(doing), [3, 2, 1]);
});

test("limite vale para a coluna e para o grupo", () => {
  const cards = [card(1), card(2), card(3, { column_id: 32 }), card(4, { column_id: 32 })];
  assert.deepEqual(overLimits(team(), cards), [{ name: "Em andamento", limit: 3, load: 4 }, { name: "Fazendo", limit: 1, load: 2 }]);
  assert.deepEqual(overLimits(team(), cards.slice(1)), []);
  assert.deepEqual(overLimits(team({ limit_by_size: true }), [card(1, { size: 5 })]).map((o) => o.load), [5, 5]);
});

test("situação do time conta seções e ignora iniciativas", () => {
  const cards = [card(1, { in_position_since: since(9) }), card(2, { section: 2, column_id: 2, is_blocked: true }), card(3, { column_id: 90, in_position_since: since(90) })];
  const [s] = teamSummaries({ teams: [team()], cards }, NOW);
  assert.deepEqual(s.counts, { 1: 0, 2: 1, 3: 1, 4: 0 });
  assert.deepEqual([s.blocked, s.stale, s.over.length], [1, 1, 0]);
});

test("atenção traz bloqueados primeiro e depois os mais parados", () => {
  const cards = [card(1, { in_position_since: since(6) }), card(2, { in_position_since: since(20) }), card(3, { is_blocked: true }), card(4), card(5, { column_id: 90, in_position_since: since(90) })];
  assert.deepEqual(ids(needsAttention({ teams: [team()], cards }, NOW)), [3, 2, 1]);
});
