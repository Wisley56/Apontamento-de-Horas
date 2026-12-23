import { test } from "node:test";
import assert from "node:assert/strict";
import { applyMove, dropPosition, exceededLimits, isAutoOrdered, laneTarget, pendingCriteria, placeOf } from "../js/kanban-moves.js";

const col = (column_id, extra = {}) => ({
  column_id, name: `C${column_id}`, section: 3, limit: 0, parents: [], exit_criteria: [], auto_order: false, auto_order_lanes: [], lane_limits: {}, ...extra,
});
const lane = (lane_id, section_limits = {}) => ({ lane_id, name: `R${lane_id}`, section_limits });
const card = (card_id, column_id, lane_id = 1, extra = {}) => ({ card_id, column_id, lane_id, size: null, checked_criteria: [], ...extra });
const cell = (cards, c, l = 1) => cards.filter((x) => x.column_id === c && x.lane_id === l).map((x) => x.card_id);

test("posição ignora cards de outra raia que aparecem juntos na tela", () => {
  const cards = [card(1, 1), card(2, 2, 1), card(3, 2, 2), card(4, 2, 1)];
  const to = { column_id: 2, lane_id: 1 };
  assert.equal(dropPosition(cards, cards[0], to, [3, 4]), 1);
  assert.equal(dropPosition(cards, cards[0], to, [2, 3, 4]), 0);
  assert.equal(dropPosition(cards, cards[0], to, []), 2);
});

test("mover e voltar restaura a ordem original", () => {
  const cards = [card(1, 1), card(2, 1), card(3, 1), card(4, 2), card(5, 2)];
  const from = placeOf(cards, cards[1]);
  assert.deepEqual(from, { column_id: 1, lane_id: 1, position: 1 });
  const moved = applyMove(cards, 2, { column_id: 2, lane_id: 1, position: 1 }, { in_position_since: "agora" });
  assert.deepEqual([cell(moved, 1), cell(moved, 2)], [[1, 3], [4, 2, 5]]);
  assert.equal(moved.find((c) => c.card_id === 2).in_position_since, "agora");
  assert.equal(cards[1].column_id, 1);
  const back = applyMove(moved, 2, from);
  assert.deepEqual([cell(back, 1), cell(back, 2)], [[1, 2, 3], [4, 5]]);
});

test("reposicionar dentro da mesma coluna", () => {
  const cards = [card(1, 1), card(2, 1), card(3, 1)];
  const position = dropPosition(cards, cards[2], { column_id: 1, lane_id: 1 }, [1, 2]);
  assert.deepEqual(cell(applyMove(cards, 3, { column_id: 1, lane_id: 1, position }), 1), [3, 1, 2]);
});

test("limites: coluna, grupo, coluna na raia e etapa na raia", () => {
  const group = [{ column_id: 9, name: "Grupo", limit: 2 }];
  const columns = [col(1, { section: 2 }), col(2, { limit: 1, parents: group, lane_limits: { 1: 1 } }), col(3, { parents: group })];
  const lanes = [lane(1, { 3: 2 }), lane(2)];
  const cards = [card(1, 1), card(2, 2), card(3, 3)];
  const names = (c, to, list = cards) => exceededLimits(list, c, to, { columns, lanes }).map((o) => o.name);
  assert.deepEqual(names(cards[0], { column_id: 2, lane_id: 1 }), ["C2", "Grupo", "C2 na raia R1", "Etapa de C2 na raia R1"]);
  assert.deepEqual(names(cards[0], { column_id: 2, lane_id: 2 }), ["C2", "Grupo"]);
  // Trocar de subcoluna não aumenta a ocupação do grupo.
  assert.deepEqual(names(cards[1], { column_id: 3, lane_id: 1 }), []);
  // Reordenar em coluna já estourada não é uma nova infração.
  const full = [card(1, 2), card(2, 2)];
  assert.deepEqual(names(full[0], { column_id: 2, lane_id: 1 }, full), []);
});

test("limite por tamanho soma os tamanhos", () => {
  const columns = [col(1), col(2, { limit: 5 })];
  const cards = [card(1, 1, 1, { size: 3 }), card(2, 2, 1, { size: 3 })];
  assert.deepEqual(exceededLimits(cards, cards[0], { column_id: 2, lane_id: 1 }, { columns, lanes: [lane(1)], bySize: true }), [{ name: "C2", limit: 5, load: 6 }]);
});

test("critérios de saída só valem ao avançar", () => {
  const criteria = [{ item_id: 7, text: "Testado" }, { item_id: 8, text: "Revisado" }];
  const columns = [col(1), col(2, { exit_criteria: criteria }), col(3)];
  const c = card(1, 2, 1, { checked_criteria: [7] });
  assert.deepEqual(pendingCriteria(c, { column_id: 3 }, columns), ["Revisado"]);
  assert.deepEqual(pendingCriteria(c, { column_id: 1 }, columns), []);
  assert.deepEqual(pendingCriteria(c, { column_id: 2 }, columns), []);
});

test("ordenação automática por coluna ou só em uma raia", () => {
  assert.equal(isAutoOrdered(col(1, { auto_order: true }), 1), true);
  assert.equal(isAutoOrdered(col(1, { auto_order_lanes: [2] }), 2), true);
  assert.equal(isAutoOrdered(col(1, { auto_order_lanes: [2] }), 1), false);
});

test("soltar em outra raia muda raia, responsável ou prioridade conforme o agrupamento", () => {
  const c = card(1, 1, 10, { owner_user_id: 5, priority: 3 });
  assert.deepEqual(laneTarget(c, "lane", "l11"), { lane_id: 11, changes: {} });
  assert.deepEqual(laneTarget(c, "person", "u7"), { lane_id: 10, changes: { owner_user_id: 7 } });
  assert.deepEqual(laneTarget(c, "person", "u0"), { lane_id: 10, changes: { owner_user_id: null } });
  assert.deepEqual(laneTarget({ ...c, owner_user_id: null }, "person", "u0").changes, {});
  assert.deepEqual(laneTarget(c, "priority", "p1").changes, { priority: 1 });
  for (const [group, key] of [["person", "u5"], ["priority", "p3"], ["none", "all"], ["lane", undefined]]) {
    assert.deepEqual(laneTarget(c, group, key), { lane_id: 10, changes: {} });
  }
});
