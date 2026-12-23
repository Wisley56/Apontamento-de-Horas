import { test } from "node:test";
import assert from "node:assert/strict";
import { conditionText, refusalText, refusedBy, rulesFor } from "../js/kanban-rules.js";

const names = { personName: (id) => `Pessoa ${id}`, typeName: (id) => ({ 3: "Story" })[id] || "" };
const MESSAGE = "Detalhe: The card with reference CCR does not meet the conditions of the workflow level arrival rules on the board with id 39.";
const rule = (extra) => ({ is_enabled: 1, workflow_id: 7, column_id: null, lane_id: null, area_id: null, conditions: [], ...extra });
const place = { workflow_id: 7, column_id: 1, lane_id: 20 };

test("reconhece a recusa por regra", () => {
  assert.equal(refusedBy(MESSAGE), "arrival");
  assert.equal(refusedBy("does not meet the departure rules"), "departure");
  assert.equal(refusedBy("Sua conta não tem permissão"), null);
});

test("só as regras ligadas que valem para o lugar", () => {
  const flow = rule({}), off = rule({ is_enabled: 0 }), other = rule({ workflow_id: 8 });
  const here = rule({ column_id: 1 }), elsewhere = rule({ column_id: 2 });
  assert.deepEqual(rulesFor([flow, off, other, here, elsewhere], place, MESSAGE), [flow]);
  assert.deepEqual(rulesFor([flow, off, other, here, elsewhere], place, "column arrival rules"), [flow, here]);
});

test("condições em português", () => {
  const text = (field_name, operator, values, extra) => conditionText({ field_type: "plain", field_name, operator, values, ...extra }, names);
  assert.equal(text("tags", "are_present", []), "Tags: obrigatório");
  assert.equal(text("type", "=", ["3", "9"]), "Tipo: igual a Story ou 9");
  assert.equal(text("priority", "!=", [1, 2]), "Prioridade: diferente de Crítica e Alta");
  assert.equal(text("owner", "=", [5]), "Responsável: igual a Pessoa 5");
  assert.equal(text("size", "between", [1, 5], { ignore_if_not_present: 1 }), "Tamanho: entre 1 e 5 (se preenchido)");
  assert.equal(text("Cliente", "contains", ["Av:4", "Ov:LG"]), "Cliente: contém um valor específico da lista ou LG");
  assert.equal(conditionText({ field_id: 12, operator: "is_not_empty" }, names), "Campo personalizado 12: obrigatório");
  assert.equal(text("parent_cards", "all_match", undefined, { nested_conditions: [{ field_name: "size", operator: "is_not_empty" }] }), "Cards pais: todos com (Tamanho: obrigatório)");
});

test("texto da recusa, com e sem acesso às regras", () => {
  const rules = [rule({ conditions: [{ field_name: "tags", operator: "are_present" }] })];
  assert.equal(refusalText("arrival", rules, names), "O quadro tem uma regra de chegada que este card não atende. Para entrar, ele precisa de:\n• Tags: obrigatório");
  const story = [{ field_name: "parent_cards", operator: "exist" }, { field_name: "type", operator: "=", values: [3] }];
  assert.equal(refusalText("arrival", [rule({ conditions: story }), rule({ conditions: story }), ...rules], names),
    "O quadro tem uma regra de chegada que este card não atende. Regras do quadro:\n• Cards pais: obrigatório + Tipo: igual a Story\n• Tags: obrigatório");
  assert.match(refusalText("departure", [], names), /regra de saída.*não foi possível ler/);
});
