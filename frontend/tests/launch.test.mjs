import { test } from "node:test";
import assert from "node:assert/strict";

globalThis.window = {};
const { bm } = await import("../js/api.js");
const { openLaunch } = await import("../js/launch.js");

const days = [
  { iso: "2026-12-07", minutes: 430, tipo: "Melhoria" },
  { iso: "2026-12-08", minutes: 468, tipo: "Suporte" },
];
const cards = [
  { card_id: 1, title: "Atividade A", board_id: 10 },
  { card_id: 2, title: "Atividade B", board_id: 10 },
];
const settle = () => new Promise((resolve) => setImmediate(resolve));

async function setup(selectedDays = days, others = []) {
  const listeners = {};
  const elements = Object.fromEntries(
    ["launch-dialog", "launch-content", "launch-footer", "launch-subtitle"].map((id) => [
      id, {
        dataset: {},
        innerHTML: "",
        classList: { toggle() {} },
        querySelector() { return null; },
        addEventListener(type, handler) { listeners[type] = handler; },
        showModal() { this.open = true; },
      },
    ]),
  );
  globalThis.document = { querySelector: (selector) => elements[selector.slice(1)] };
  const saved = new Map();
  globalThis.localStorage = {
    getItem: (key) => saved.get(key) ?? null,
    setItem: (key, value) => saved.set(key, value),
  };
  let payload;
  let launched;
  bm.boards = async () => [{ board_id: 10, name: "Quadro" }];
  bm.myCards = async () => cards;
  bm.categories = async () => [];
  bm.loggedTime = async () => [];
  bm.createBatch = async (items) => {
    payload = items;
    return { created: [], count: items.length };
  };
  openLaunch(selectedDays, {
    otherPending: () => others,
    onLaunched: (_created, items) => { launched = items; },
  });
  async function act(type, action, data = {}, value = "") {
    const target = {
      tagName: type === "click" ? "BUTTON" : "INPUT",
      dataset: { act: action, ...data },
      value,
      checked: Boolean(value),
      closest() { return this; },
    };
    listeners[type]({ target });
    await settle();
  }
  const content = elements["launch-content"];
  const footer = elements["launch-footer"];
  return {
    act,
    html: () => content.innerHTML,
    canReview: () => /data-act="review"\s*>/.test(footer.innerHTML),
    payload: () => payload,
    launched: () => launched,
  };
}

test("lote divide em horas por tarefa e dia e preserva os valores no envio", async () => {
  const ui = await setup();
  assert.match(ui.html(), /em horas ou percentual/);
  await ui.act("click", "mode", { mode: "split" });
  assert.match(ui.html(), /data-unit="hours"/);
  assert.match(ui.html(), /data-unit="percent"/);
  await ui.act("click", "pick", { id: "1" });
  await ui.act("change", "alloc-hours", { i: "0" }, "02:00");
  await ui.act("input", "alloc-comment", { i: "0" }, "Primeira parte");
  await ui.act("click", "pick", { id: "2" });
  await ui.act("click", "alloc-dup", { i: "1" });
  await ui.act("change", "alloc-day", { i: "2" }, days[1].iso);
  await ui.act("change", "alloc-hours", { i: "1" }, "05:10");
  await ui.act("change", "alloc-hours", { i: "2" }, "07:48");
  await ui.act("input", "alloc-comment", { i: "2" }, "Outro dia");
  assert.equal(ui.canReview(), true);
  await ui.act("click", "review");
  await ui.act("click", "send");
  assert.deepEqual(ui.payload().map(({ card_id, date, minutes, comment }) => ({
    card_id, date, minutes, comment,
  })), [
    { card_id: 1, date: days[0].iso, minutes: 120, comment: "[Melhoria] Primeira parte" },
    { card_id: 2, date: days[0].iso, minutes: 310, comment: "[Melhoria]" },
    { card_id: 2, date: days[1].iso, minutes: 468, comment: "[Suporte] Outro dia" },
  ]);
});

test("percentuais usam o total de cada dia e a conversao preserva minutos e arredondamento", async () => {
  const ui = await setup();
  await ui.act("click", "mode", { mode: "split" });
  await ui.act("click", "unit", { unit: "percent" });
  await ui.act("click", "pick", { id: "1" });
  await ui.act("click", "alloc-dup", { i: "0" });
  await ui.act("input", "alloc-pct", { i: "0" }, "25");
  await ui.act("input", "alloc-pct", { i: "1" }, "75");
  await ui.act("click", "pick", { id: "2" });
  assert.equal(ui.canReview(), true);
  await ui.act("click", "unit", { unit: "hours" });
  assert.match(ui.html(), /value="01:48"/);
  assert.match(ui.html(), /value="05:22"/);
  assert.match(ui.html(), /value="07:48"/);
  await ui.act("click", "unit", { unit: "percent" });
  assert.equal(ui.canReview(), true);
  await ui.act("click", "review");
  await ui.act("click", "send");
  assert.deepEqual(ui.launched().map(({ iso, minutes }) => [iso, minutes]), [
    [days[0].iso, 108], [days[0].iso, 322], [days[1].iso, 468],
  ]);
});

test("lote bloqueia revisao se um dia excede e outro falta, mesmo com total geral correto", async () => {
  const ui = await setup();
  await ui.act("click", "mode", { mode: "split" });
  await ui.act("click", "pick", { id: "1" });
  assert.equal(ui.canReview(), false);
  await ui.act("click", "pick", { id: "2" });
  await ui.act("change", "alloc-hours", { i: "0" }, "08:10");
  await ui.act("change", "alloc-hours", { i: "1" }, "06:48");
  assert.equal(ui.canReview(), false);
  assert.match(ui.html(), /Passou 01:00/);
  assert.match(ui.html(), /Faltam 01:00/);
  await ui.act("click", "even");
  assert.equal(ui.canReview(), true);
  await ui.act("click", "unit", { unit: "percent" });
  await ui.act("input", "alloc-pct", { i: "0" }, "110");
  await ui.act("input", "alloc-pct", { i: "1" }, "90");
  await ui.act("change", "alloc-pct", { i: "1" });
  assert.equal(ui.canReview(), false);
  await ui.act("click", "even");
  assert.equal(ui.canReview(), true);
});

test("lancamento individual ainda aplica a divisao proporcional aos outros dias", async () => {
  const ui = await setup([days[0]], [days[1]]);
  await ui.act("click", "mode", { mode: "split" });
  await ui.act("click", "pick", { id: "1" });
  await ui.act("change", "alloc-hours", { i: "0" }, "02:00");
  await ui.act("click", "pick", { id: "2" });
  assert.doesNotMatch(ui.html(), /data-act="alloc-day"/);
  await ui.act("change", "apply-others", {}, "checked");
  await ui.act("click", "review");
  await ui.act("click", "send");
  assert.deepEqual(ui.payload().map(({ date, minutes }) => [date, minutes]), [
    [days[0].iso, 120], [days[0].iso, 310],
    [days[1].iso, 131], [days[1].iso, 337],
  ]);
});
