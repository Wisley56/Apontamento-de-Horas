/** HTML de "Todos os times": a situação de cada quadro e os cards que precisam de atenção. */

import { esc } from "./ui.js";
import { SECTIONS, needsAttention, teamSummaries } from "./kanban-overview.js";
import { cardLineHtml } from "./kanban-overview-line.js";
import { avatarHtml } from "./kanban-view.js";

const FIRST_CARDS = 15;

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function flowHtml(counts) {
  const parts = Object.entries(counts).filter(([, n]) => n);
  if (!parts.length) return `<p class="muted small">Sem cards ativos</p>`;
  const label = parts.map(([s, n]) => `${SECTIONS[s]}: ${n}`).join(", ");
  return `<div class="kb-flow" role="img" aria-label="${label}">${parts.map(([s, n]) => `<span class="is-s${s}" style="flex-grow: ${n}" title="${SECTIONS[s]}: ${n}">${n}</span>`).join("")}</div>`;
}

function signalsHtml({ blocked, stale, over, counts }) {
  const tags = [
    blocked ? `<span class="kb-tag is-danger">${plural(blocked, "bloqueado", "bloqueados")}</span>` : "",
    ...over.map((o) => `<span class="kb-tag is-danger">${esc(o.name)} acima do limite (${o.load} / ${o.limit})</span>`),
    stale ? `<span class="kb-tag is-warn">${plural(stale, "parado", "parados")}</span>` : "",
  ].join("");
  return tags || (Object.values(counts).some(Boolean) ? `<span class="kb-tag is-ok">Fluxo normal</span>` : "");
}

export function teamsHtml(overview, ctx) {
  const teams = teamSummaries(overview);
  const attention = needsAttention(overview);
  const shown = ctx.expanded.has("attention") ? attention : attention.slice(0, FIRST_CARDS);
  return `<div class="kb-stack"><section class="panel">
      <h2>Situação por time</h2>
      <p class="kb-legend">${Object.entries(SECTIONS).map(([s, name]) => `<span><i class="is-s${s}"></i>${name}</span>`).join("")}</p>
      <ul class="kb-lines">${teams.map((t) => `<li class="kb-team-line">
        <div><strong>${esc(t.team.name)}</strong><div class="muted small">${esc(ctx.workspaceName(t.team.workspace_id))}</div></div>
        ${flowHtml(t.counts)}<div class="kb-signals">${signalsHtml(t)}</div>
        <button type="button" class="btn btn-secondary btn-sm" data-ov-team="${t.team.board_id}" aria-label="Abrir o quadro ${esc(t.team.name)}">Abrir quadro</button></li>`).join("")}</ul>
    </section>
    <section class="panel"><h2>Precisa de atenção <span class="muted">${attention.length}</span></h2>
      ${attention.length ? `<ul class="kb-lines">${shown.map((c) => cardLineHtml(c, { team: ctx.teamOf(c), actions: avatarHtml(c.owner_user_id, ctx.personName(c.owner_user_id)) })).join("")}</ul>` : `<p class="muted">Nenhum card bloqueado ou parado.</p>`}
      ${attention.length > shown.length ? `<button type="button" class="btn btn-ghost btn-sm" data-ov-more="attention">Mostrar mais ${attention.length - shown.length}</button>` : ""}
    </section></div>`;
}
