import { test } from "node:test";
import assert from "node:assert/strict";
import { reconcileLaunched } from "../js/launched-sync.js";

const days = () => [
  { iso: "2026-12-01", launched: [
    { card_id: 10, subtask_id: null, logged_time_id: 1, minutes: 240, comment: "Tela", label: "#10 · Cadastro" },
    { card_id: 11, subtask_id: 5, logged_time_id: 2, minutes: 240, comment: "", label: "#11 · Login › Ajuste" },
  ] },
  { iso: "2026-12-02", launched: [] },
];

test("mantém rótulos conhecidos e atualiza o tempo", () => {
  const d = days();
  const changed = reconcileLaunched(d, [
    { logged_time_id: 1, card_id: 10, date: "2026-12-01", minutes: 200, comment: "[Melhoria] Tela" },
    { logged_time_id: 2, card_id: 11, subtask_id: 5, date: "2026-12-01", minutes: 240, comment: "" },
  ]);
  assert.ok(changed);
  assert.equal(d[0].launched[0].minutes, 200);
  assert.equal(d[0].launched[0].label, "#10 · Cadastro");
  assert.equal(d[0].launched[0].comment, "Tela");
});

test("remove o que foi excluído e move o que mudou de dia", () => {
  const d = days();
  reconcileLaunched(d, [{ logged_time_id: 2, card_id: 11, subtask_id: 5, date: "2026-12-02", minutes: 240, comment: "" }]);
  assert.equal(d[0].launched.length, 0);
  assert.equal(d[1].launched[0].label, "#11 · Login › Ajuste");
});

test("lançamento feito fora do app entra com o número do card", () => {
  const d = days();
  reconcileLaunched(d, [{ logged_time_id: 9, card_id: 77, date: "2026-12-02", minutes: 30, comment: "Reunião" }]);
  assert.deepEqual(d[1].launched, [
    { card_id: 77, subtask_id: null, logged_time_id: 9, minutes: 30, comment: "Reunião", label: "#77 · Lançado no Businessmap" },
  ]);
});

test("sem mudanças devolve false; fora do período é ignorado", () => {
  const d = days();
  const same = [
    { logged_time_id: 1, card_id: 10, date: "2026-12-01", minutes: 240, comment: "Tela" },
    { logged_time_id: 2, card_id: 11, subtask_id: 5, date: "2026-12-01", minutes: 240, comment: "" },
    { logged_time_id: 3, card_id: 12, date: "2026-11-30", minutes: 60, comment: "" },
  ];
  assert.equal(reconcileLaunched(d, same), false);
});
