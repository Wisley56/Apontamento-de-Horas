import { test } from "node:test";
import assert from "node:assert/strict";
import { buildLanes, columnLoad, daysInPosition, filterCards, initials, isStale } from "../js/kanban-board.js";
import { boardHtml } from "../js/kanban-view.js";

const NOW = Date.parse("2026-12-20T12:00:00Z");
const columns = [
  { column_id: 1, name: "A fazer", section: 2, limit: 0, parents: [] },
  { column_id: 2, name: "Fazendo", section: 3, limit: 1, parents: [] },
];
const card = (id, extra = {}) => ({
  card_id: id, custom_id: null, title: `Card ${id}`, owner_user_id: null, co_owner_ids: [], type_id: null, size: null, priority: 3,
  column_id: 1, lane_id: 10, in_position_since: "2026-12-10T12:00:00+00:00", is_blocked: false, block_comment: null,
  finished_subtasks: 0, total_subtasks: 0, deadline: null, ...extra,
});
const ids = (list) => list.map((c) => c.card_id);

test("parado só vale para colunas em andamento", () => {
  assert.equal(daysInPosition(card(1), NOW), 10);
  assert.equal(daysInPosition(card(1, { in_position_since: null }), NOW), null);
  assert.equal(isStale(card(1), columns[0], NOW), false);
  assert.equal(isStale(card(1), columns[1], NOW), true);
  assert.equal(isStale(card(1, { in_position_since: null }), columns[1], NOW), false);
});

test("filtros combinam texto sem acento, pessoa (inclusive co-responsável), tipo e bloqueio", () => {
  const cards = [
    card(1, { title: "Solicitação de férias", owner_user_id: 7, type_id: 4 }),
    card(2, { co_owner_ids: [7], is_blocked: true, column_id: 2 }),
    card(3, { custom_id: "PRJ-9", owner_user_id: 8 }),
  ];
  const f = (filter) => ids(filterCards(cards, columns, filter, NOW));
  assert.deepEqual(f({ q: "solicitacao" }), [1]);
  assert.deepEqual(f({ q: "#3" }), [3]);
  assert.deepEqual(f({ q: "prj-9" }), [3]);
  assert.deepEqual(f({ person: 7 }), [1, 2]);
  assert.deepEqual(f({ person: 7, type: 4 }), [1]);
  assert.deepEqual(f({ only: "blocked" }), [2]);
  assert.deepEqual(f({ only: "stale" }), [2]);
});

test("ocupação conta cards ou soma tamanhos", () => {
  const cards = [card(1, { size: 3 }), card(2, { size: 2, column_id: 2 }), card(3)];
  assert.equal(columnLoad(cards, [1]), 2);
  assert.equal(columnLoad(cards, [1, 2], true), 5);
});

test("raias: quadro mantém vazias; pessoa começa por mim e termina sem responsável", () => {
  const cards = [card(1), card(2, { owner_user_id: 8 }), card(3, { owner_user_id: 7 })];
  const lanes = [{ lane_id: 10, name: "Padrão" }, { lane_id: 11, name: "Urgente" }];
  assert.deepEqual(buildLanes(cards, "lane", { lanes }).map((l) => l.cards.length), [3, 0]);
  assert.deepEqual(buildLanes(cards, "person", { me: 7 }).map((l) => l.key), ["u7", "u8", "u0"]);
  assert.deepEqual(buildLanes([card(1, { priority: 1 }), card(2)], "priority").map((l) => l.label), ["Prioridade crítica", "Prioridade média"]);
  assert.equal(buildLanes(cards, "none").length, 1);
});

test("iniciais", () => {
  assert.equal(initials("Ana Maria Souza"), "AS");
  assert.equal(initials("ana"), "A");
  assert.equal(initials(""), "?");
});

test("o quadro escapa textos e destaca a coluna acima do limite", () => {
  const cards = [card(1, { title: "<img src=x>", column_id: 2 }), card(2, { column_id: 2 })];
  const html = boardHtml(buildLanes(cards, "none"), {
    columns, allCards: cards, limitBySize: false, collapsed: new Set(), expanded: new Set(), openId: null, filtering: false,
    pullsOf: () => [], typeName: () => "", personName: () => "",
  });
  assert.ok(!html.includes("<img"));
  assert.ok(html.includes("2 / 1"));
  assert.match(html, /kb-head is-over/);
});
