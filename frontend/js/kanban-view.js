/**
 * HTML do Kanban: quadro, cards e seletor de times. Só monta texto; não guarda estado.
 */

import { esc, icon } from "./ui.js";
import { isoToBr } from "./hours.js";
import { pullTagHtml } from "./pulls-view.js";
import { PRIORITIES, cardRef, columnLoad, daysInPosition, initials, isStale } from "./kanban-board.js";

const CARDS_PER_CELL = 30;
const AVATAR_TONES = 6;

const dateBr = (iso) => isoToBr(String(iso).slice(0, 10));

export function avatarHtml(userId, name) {
  if (!userId) return `<span class="kb-avatar is-empty" title="Sem responsável">–</span>`;
  return `<span class="kb-avatar tone-${userId % AVATAR_TONES}" title="${esc(name)}">${esc(initials(name))}</span>`;
}

const priorityHtml = (p) => `<span class="kb-priority is-p${p}" title="Prioridade ${PRIORITIES[p].toLowerCase()}">${PRIORITIES[p]}</span>`;

function cardHtml(card, column, ctx) {
  const type = ctx.typeName(card.type_id);
  const stale = isStale(card, column);
  return `<button type="button" class="kb-card ${card.is_blocked ? "is-blocked" : ""} ${ctx.openId === card.card_id ? "is-open" : ""}" data-kb-card="${card.card_id}" aria-keyshortcuts="Shift+ArrowLeft Shift+ArrowRight">
    <span class="kb-row">${type ? `<span class="kb-tag">${esc(type)}</span>` : ""}<span class="kb-ref">${esc(cardRef(card))}</span>${card.priority !== 3 ? priorityHtml(card.priority) : ""}</span>
    <span class="kb-card-title">${esc(card.title)}</span>
    ${card.is_blocked ? `<span class="kb-tag is-danger">${icon("alert")}<span>${esc(card.block_comment || "Bloqueado")}</span></span>` : ""}
    ${ctx.timerCardId === card.card_id ? `<span class="kb-tag">${icon("clock")}<span>Cronômetro ligado</span></span>` : ""}
    ${stale ? `<span class="kb-tag is-warn">Parado há ${daysInPosition(card)} dias</span>` : ""}
    ${pullTagHtml(ctx.pullsOf(card))}
    <span class="kb-row kb-meta">
      ${card.total_subtasks ? `<span title="Subtarefas concluídas">${icon("check")}${card.finished_subtasks}/${card.total_subtasks}</span>` : ""}
      ${card.deadline ? `<span title="Prazo">${icon("clock")}${esc(dateBr(card.deadline).slice(0, 5))}</span>` : ""}
      ${card.co_owner_ids.length ? `<span class="kb-with" title="Corresponsáveis: ${esc(card.co_owner_ids.map(ctx.personName).join(", "))}">+${card.co_owner_ids.length}</span>` : ""}<span class="kb-owner">${avatarHtml(card.owner_user_id, ctx.personName(card.owner_user_id))}</span>
    </span>
  </button>`;
}

function countHtml(column, ctx) {
  const load = columnLoad(ctx.allCards, [column.column_id], ctx.limitBySize);
  const over = column.limit > 0 && load > column.limit;
  const title = over ? "Acima do limite da coluna" : column.limit ? "Ocupação / limite" : "Ocupação";
  return { over, html: `<span class="kb-count" title="${title}">${column.limit ? `${load} / ${column.limit}` : load}</span>` };
}

const area = (rows, columns) => `style="grid-area: ${rows[0]} / ${columns[0]} / ${rows[1]} / ${columns[1]}"`;

function headHtml(column, at, ctx) {
  const groups = column.parents.map((g) => {
    const ids = ctx.columns.filter((c) => c.parents.some((p) => p.column_id === g.column_id)).map((c) => c.column_id);
    const total = columnLoad(ctx.allCards, ids, ctx.limitBySize);
    return `<span class="${g.limit && total > g.limit ? "is-over" : ""}">${esc(g.name)}${g.limit ? ` ${total} / ${g.limit}` : ""}</span>`;
  }).join(" › ");
  const count = countHtml(column, ctx);
  return `<button type="button" class="kb-head ${count.over ? "is-over" : ""}" ${area([1, 2], [at, at + 1])} data-kb-collapse="${column.column_id}" aria-expanded="true" title="Recolher ${esc(column.name)}">
    ${groups ? `<span class="kb-group">${groups}</span>` : ""}<span class="kb-col-name">${esc(column.name)}</span>
    ${count.html}</button>`;
}

/** Coluna recolhida: uma faixa única, do cabeçalho à última raia. Um card solto nela mantém a raia. */
function stripHtml(column, at, ctx) {
  const count = countHtml(column, ctx);
  return `<button type="button" class="kb-strip ${count.over ? "is-over" : ""}" ${area([1, -1], [at, at + 1])} data-kb-collapse="${column.column_id}" data-kb-cell="${column.column_id}" aria-expanded="false" title="Expandir ${esc(column.name)}">
    <span class="kb-strip-label">${count.html}<span class="kb-col-name">${esc(column.name)}</span></span></button>`;
}

function cellHtml(lane, column, [row, at], ctx) {
  const inside = lane.cards.filter((c) => c.column_id === column.column_id);
  const key = `${lane.key}:${column.column_id}`;
  const shown = ctx.expanded.has(key) ? inside : inside.slice(0, CARDS_PER_CELL);
  const rest = inside.length - shown.length;
  return `<div class="kb-cell" ${area([row, row + 1], [at, at + 1])} data-kb-cell="${column.column_id}" data-kb-lane="${lane.key}">${shown.map((c) => cardHtml(c, column, ctx)).join("")}
    ${rest ? `<button type="button" class="btn btn-ghost btn-sm" data-kb-more="${key}">Mostrar mais ${rest}</button>` : ""}
    ${!inside.length && !lane.label ? `<p class="kb-empty">${ctx.filtering ? "Nada com estes filtros" : "Sem cards"}</p>` : ""}</div>`;
}

/** Sequências de colunas abertas, como linhas da grade: [[início, fim]]. */
function openRuns(ctx) {
  const runs = [];
  ctx.columns.forEach((c, i) => {
    if (ctx.collapsed.has(c.column_id)) return;
    const last = runs.at(-1);
    if (last?.[1] === i + 1) last[1] = i + 2;
    else runs.push([i + 1, i + 2]);
  });
  return runs;
}

/** O título se repete em cada sequência de colunas abertas, para nunca cruzar uma coluna recolhida. */
const laneTitleHtml = (lane, row, runs) => runs.map((run, i) =>
  `<h2 class="kb-lane" ${area([row, row + 1], run)} ${i ? 'aria-hidden="true"' : ""}><span title="${esc(lane.label)}">${esc(lane.label)} <span class="muted">${lane.cards.length}</span></span></h2>`).join("");

export function boardHtml(lanes, ctx) {
  const isCollapsed = (c) => ctx.collapsed.has(c.column_id);
  const tracks = ctx.columns.map((c) => (isCollapsed(c) ? "52px" : "minmax(236px, 1fr)")).join(" ");
  const runs = openRuns(ctx);
  let row = 1;
  const body = lanes.map((lane) => {
    const title = lane.label ? laneTitleHtml(lane, ++row, runs) : "";
    row++;
    return title + ctx.columns.map((c, i) => (isCollapsed(c) ? "" : cellHtml(lane, c, [row, i + 1], ctx))).join("");
  }).join("");
  // A última linha absorve a sobra de altura quando a faixa recolhida é mais alta que os cards.
  return `<div class="kb-grid" style="grid-template: repeat(${row - 1}, auto) 1fr / ${tracks}">
    ${ctx.columns.map((c, i) => (isCollapsed(c) ? stripHtml : headHtml)(c, i + 1, ctx)).join("")}${body}
  </div>`;
}

export function teamListHtml(boards, workspaceName, selectedId) {
  if (!boards.length) return `<p class="kb-empty">Nenhum time encontrado</p>`;
  const groups = new Map();
  for (const b of boards) {
    const name = workspaceName(b.workspace_id);
    groups.set(name, [...(groups.get(name) || []), b]);
  }
  return [...groups].sort((a, b) => a[0].localeCompare(b[0], "pt-BR")).map(([name, list]) => `<h3>${esc(name)}</h3>${list.map((b) =>
    `<button type="button" class="kb-team ${b.board_id === selectedId ? "is-active" : ""}" data-kb-board="${b.board_id}">${esc(b.name)}</button>`).join("")}`).join("");
}
