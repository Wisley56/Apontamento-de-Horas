/** HTML de "Meu foco": o trabalho da pessoa em todos os times dela e as horas de hoje. */

import { esc, icon } from "./ui.js";
import { minutesToHHMM } from "./hours.js";
import { focusGroups } from "./kanban-overview.js";
import { reviewsHtml } from "./pulls-view.js";
import { cardLineHtml } from "./kanban-overview-line.js";

const FIRST_CARDS = 8;

function sectionHtml(key, title, cards, empty, ctx) {
  const shown = ctx.expanded.has(key) ? cards : cards.slice(0, FIRST_CARDS);
  const lines = shown.map((c) => {
    const running = ctx.timerCardId === c.card_id;
    return cardLineHtml(c, {
      team: ctx.teamOf(c),
      place: c.owner_user_id === ctx.me ? "" : `corresponsável, com ${ctx.personName(c.owner_user_id)}`,
      actions: `<button type="button" class="btn btn-secondary btn-sm" data-ov-timer="${c.card_id}">${icon("clock")} ${running ? "Parar e lançar" : "Cronômetro"}</button>
        <button type="button" class="btn btn-secondary btn-sm" data-ov-log="${c.card_id}">${icon("plus")} Lançar horas</button>`,
    });
  }).join("");
  const rest = cards.length - shown.length;
  return `<section class="panel"><h2>${title} <span class="muted">${cards.length}</span></h2>
    ${cards.length ? `<ul class="kb-lines">${lines}</ul>` : `<p class="muted">${empty}</p>`}
    ${rest ? `<button type="button" class="btn btn-ghost btn-sm" data-ov-more="${key}">Mostrar mais ${rest}</button>` : ""}</section>`;
}

const connectHtml = `<section class="panel"><h2>Pull requests</h2><p class="muted">Conecte o GitHub para ver os reviews que esperam por você e a situação dos PRs nos cards.</p>
  <button type="button" class="btn btn-secondary btn-sm" data-ov-settings>Conectar o GitHub</button></section>`;

/** @param {{ entries: object[]|null, error: string, target: number|null }} today */
function todayHtml({ entries, error, target }) {
  if (error) return `<section class="panel"><h2>Horas de hoje</h2><p class="muted">${esc(error)}</p></section>`;
  if (!entries) return `<section class="panel"><h2>Horas de hoje</h2><p class="muted">Buscando…</p></section>`;
  const total = entries.reduce((sum, e) => sum + e.minutes, 0);
  const missing = target ? target - total : 0;
  const cards = new Map();
  for (const e of entries) {
    const known = cards.get(e.card_id) || { title: e.card_title, minutes: 0 };
    cards.set(e.card_id, { ...known, minutes: known.minutes + e.minutes });
  }
  return `<section class="panel"><h2>Horas de hoje</h2>
    <p class="kb-today">${minutesToHHMM(total)}</p>
    ${target ? `<p class="muted small">${missing > 0 ? `Faltam ${minutesToHHMM(missing)} para ${minutesToHHMM(target)}` : "Jornada completa"}</p>
      <progress max="${target}" value="${Math.min(total, target)}" aria-label="Horas lançadas hoje"></progress>` : ""}
    <ul class="kb-lines">${[...cards.values()].map((c) => `<li class="kb-line is-tight"><span class="kb-line-text">${esc(c.title)}</span><strong>${minutesToHHMM(c.minutes)}</strong></li>`).join("")}</ul>
    ${entries.length ? "" : `<p class="muted">Nada lançado hoje.</p>`}</section>`;
}

export function focusHtml(overview, today, ctx) {
  const { doing, blocked, next } = focusGroups(overview.cards, ctx.me);
  return `<div class="kb-focus"><div class="kb-stack">
    ${sectionHtml("doing", "Em andamento", doing, "Nada em andamento. Puxe um dos próximos.", ctx)}
    ${ctx.toReview ? reviewsHtml(ctx.toReview) : ""}
    ${blocked.length ? sectionHtml("blocked", "Bloqueados", blocked, "", ctx) : ""}
    ${sectionHtml("next", "Próximos", next, "Sem cards na fila.", ctx)}
  </div><div class="kb-stack kb-side">${todayHtml(today)}${ctx.toReview ? "" : connectHtml}</div></div>`;
}
