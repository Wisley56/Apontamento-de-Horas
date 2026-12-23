/**
 * Cronômetro na barra do topo: visível em todas as abas e mantido ao recarregar a página.
 */

import { $, confirmDialog, esc, icon, storage } from "./ui.js";
import { elapsedMs, formatElapsed, pauseTimer, resumeTimer, startTimer, timerMinutes } from "./timer.js";
import { openLogDialog } from "./log-dialog.js";

const TIMER_KEY = "apnt_timer_v1";
let onChange = () => {};
let tick = null;

export const getTimer = () => storage.get(TIMER_KEY, null);

/** @param {{ onChange?: () => void }} hooks onChange: o cronômetro começou, parou ou mudou de estado */
export function initTimerBar(hooks = {}) {
  onChange = hooks.onChange || onChange;
  $("#timer-bar").addEventListener("click", (e) => {
    const action = e.target.closest("[data-timer]")?.dataset.timer;
    if (action) ACTIONS[action]();
  });
  window.addEventListener("storage", (e) => { // iniciado ou parado em outra janela
    if (e.key === TIMER_KEY) changed();
  });
  render();
}

function save(timer) {
  if (timer) storage.set(TIMER_KEY, timer);
  else storage.remove(TIMER_KEY);
  changed();
}

function changed() {
  render();
  onChange();
}

/** @param {{ card_id: number, board_id: number, ref: string, title: string }} card */
export async function startTimerFor(card) {
  const current = getTimer();
  if (!current) return save(startTimer(card));
  const ok = await confirmDialog({
    title: "Já há um cronômetro",
    message: `O cronômetro de <strong>${esc(current.card.ref)}</strong> está em ${formatElapsed(elapsedMs(current))}. Lance ou descarte esse tempo antes de começar outro.`,
    confirmLabel: "Lançar horas",
  });
  if (ok) stopAndLog();
}

/** Pausa e abre o lançamento. O tempo só é apagado depois de lançado. */
export function stopAndLog() {
  const running = getTimer();
  if (!running) return;
  const timer = pauseTimer(running);
  save(timer);
  openLogDialog(timer.card, {
    minutes: timerMinutes(timer),
    date: timer.day,
    onLogged: () => {
      const now = getTimer();
      if (now?.card.card_id === timer.card.card_id && now.accumulated === timer.accumulated) save(null);
    },
  });
}

const ACTIONS = {
  toggle: () => {
    const timer = getTimer();
    if (timer) save(timer.runningSince === null ? resumeTimer(timer) : pauseTimer(timer));
  },
  stop: stopAndLog,
  discard: async () => {
    const timer = getTimer();
    if (!timer) return;
    const ok = await confirmDialog({
      title: "Descartar o tempo?",
      message: `${formatElapsed(elapsedMs(timer))} em <strong>${esc(timer.card.ref)}</strong> não serão lançados.`,
      confirmLabel: "Descartar",
      danger: true,
    });
    if (ok) save(null);
  },
};

function render() {
  const bar = $("#timer-bar");
  const timer = getTimer();
  clearInterval(tick);
  bar.hidden = !timer;
  if (!timer) {
    bar.innerHTML = "";
    return;
  }
  const paused = timer.runningSince === null;
  bar.classList.toggle("is-paused", paused);
  bar.innerHTML = `<div class="timer-inner">${icon("clock")}<strong class="timer-time" role="timer"></strong>
    <span class="timer-card" title="${esc(timer.card.title)}">${paused ? "Pausado · " : ""}${esc(timer.card.ref)} ${esc(timer.card.title)}</span>
    <button type="button" class="btn btn-ghost btn-sm" data-timer="toggle">${paused ? "Continuar" : "Pausar"}</button>
    <button type="button" class="btn btn-primary btn-sm" data-timer="stop">Lançar horas</button>
    <button type="button" class="btn-icon" data-timer="discard" aria-label="Descartar o tempo" title="Descartar o tempo">${icon("x")}</button></div>`;
  const time = $(".timer-time", bar);
  const paint = () => { time.textContent = formatElapsed(elapsedMs(timer)); };
  paint();
  if (!paused) tick = setInterval(paint, 1000);
}
