/**
 * Regras do cronômetro (puro, testável). Só existe um por vez.
 * Formato: { card: { card_id, board_id, ref, title }, day, accumulated, runningSince }
 * accumulated em ms; runningSince é nulo quando pausado.
 */

import { toISODateLocal } from "./hours.js";

const MINUTE_MS = 60 * 1000;

export const startTimer = (card, now = Date.now()) => ({ card, day: toISODateLocal(new Date(now)), accumulated: 0, runningSince: now });

/** Relógio do computador atrasado não pode gerar tempo negativo. */
export const elapsedMs = (timer, now = Date.now()) => timer.accumulated + (timer.runningSince === null ? 0 : Math.max(0, now - timer.runningSince));

export const pauseTimer = (timer, now = Date.now()) => ({ ...timer, accumulated: elapsedMs(timer, now), runningSince: null });

export const resumeTimer = (timer, now = Date.now()) => (timer.runningSince === null ? { ...timer, runningSince: now } : timer);

/** Minutos a lançar: arredondados, no mínimo 1. */
export const timerMinutes = (timer, now = Date.now()) => Math.max(1, Math.round(elapsedMs(timer, now) / MINUTE_MS));

/** "H:MM:SS" */
export function formatElapsed(ms) {
  const s = Math.floor(ms / 1000);
  const pad = (n) => String(n).padStart(2, "0");
  return `${Math.floor(s / 3600)}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`;
}
