import { test } from "node:test";
import assert from "node:assert/strict";
import { elapsedMs, formatElapsed, pauseTimer, resumeTimer, startTimer, timerMinutes } from "../js/timer.js";
import { parseWorkedTime } from "../js/hours.js";

const MIN = 60 * 1000;
const T0 = new Date(2026, 0, 5, 23, 50).getTime();

test("pausar guarda o tempo e continuar soma ao que já havia", () => {
  let t = startTimer({ card_id: 1 }, T0);
  t = pauseTimer(t, T0 + 10 * MIN);
  assert.equal(elapsedMs(t, T0 + 60 * MIN), 10 * MIN);
  assert.deepEqual(pauseTimer(t, T0 + 60 * MIN), t);
  t = resumeTimer(t, T0 + 60 * MIN);
  assert.equal(elapsedMs(t, T0 + 65 * MIN), 15 * MIN);
  assert.equal(resumeTimer(t, T0 + 65 * MIN), t);
});

test("o dia do lançamento é o do início, mesmo passando da meia-noite", () => {
  assert.equal(pauseTimer(startTimer({}, T0), T0 + 30 * MIN).day, "2026-01-05");
});

test("minutos: arredonda, mínimo 1 e nunca negativo", () => {
  const t = startTimer({}, T0);
  assert.equal(timerMinutes(t, T0 + 5000), 1);
  assert.equal(timerMinutes(t, T0 + 2.6 * MIN), 3);
  assert.equal(elapsedMs(t, T0 - MIN), 0);
});

test("formato do relógio", () => {
  assert.equal(formatElapsed(0), "0:00:00");
  assert.equal(formatElapsed((26 * 3600 + 61) * 1000 + 999), "26:01:01");
});

test("tempo digitado", () => {
  assert.deepEqual(["1:30", "1h30", "45m", "1,5", "2"].map(parseWorkedTime), [90, 90, 45, 90, 120]);
  assert.deepEqual(["", "abc", "1h75"].map(parseWorkedTime), [null, null, null]);
});
