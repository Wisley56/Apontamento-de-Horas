/**
 * HTML do Kanban: quadro, cards, seletor de times e detalhes. Só monta texto; não guarda estado.
 */

import { esc, icon } from "./ui.js";
import { isoToBr } from "./hours.js";
import { PRIORITIES, columnLoad, daysInPosition, initials, isStale } from "./kanban-board.js";

const CARDS_PER_CELL = 30;
const AVATAR_TONES = 6;

export const cardRef = (card) => card.custom_id || `#${card.card_id}`;
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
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
    ${stale ? `<span class="kb-tag is-warn">Parado há ${daysInPosition(card)} dias</span>` : ""}
    <span class="kb-row kb-meta">
      ${card.total_subtasks ? `<span title="Subtarefas concluídas">${icon("check")}${card.finished_subtasks}/${card.total_subtasks}</span>` : ""}
      ${card.deadline ? `<span title="Prazo">${icon("clock")}${esc(dateBr(card.deadline).slice(0, 5))}</span>` : ""}
      <span class="kb-owner">${avatarHtml(card.owner_user_id, ctx.personName(card.owner_user_id))}</span>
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

function moreHtml(details, ctx) {
  if (details.error) return `<div class="list-state is-error">${esc(details.error)} <button type="button" class="btn btn-secondary btn-sm" data-kb-act="retry-card">Tentar de novo</button></div>`;
  if (!details.data) return `<div class="list-state"><span class="spinner spinner-sm"></span> Buscando detalhes…</div>`;
  const { description, subtasks, comments, url } = details.data;
  const done = subtasks.filter((s) => s.finished).length;
  const author = (a) => (a.type === "internal" ? ctx.personName(a.value) : a.value || "Externo");
  return `<section><h3>Descrição</h3>${description ? `<p class="kb-text">${esc(description)}</p>` : `<p class="muted">Sem descrição.</p>`}</section>
    <section><h3>Subtarefas <span class="muted">${subtasks.length ? `${done} de ${subtasks.length}` : ""}</span></h3>
      ${subtasks.length ? `<ul class="kb-subtasks">${subtasks.map((s) => `<li class="${s.finished ? "is-done" : ""}">${s.finished ? icon("check") : `<span class="kb-open" aria-hidden="true"></span>`}<span>${esc(s.description)}<span class="sr-only">${s.finished ? " (concluída)" : " (em aberto)"}</span></span></li>`).join("")}</ul>` : `<p class="muted">Sem subtarefas.</p>`}</section>
    <section><h3>Comentários <span class="muted">${comments.length || ""}</span></h3>
      ${comments.length ? comments.map((c) => `<article class="kb-comment"><p><strong>${esc(author(c.author))}</strong> <span class="muted small">${c.created_at ? esc(dateBr(c.created_at)) : ""}</span></p><p class="kb-text">${esc(c.text)}</p></article>`).join("") : `<p class="muted">Sem comentários.</p>`}</section>
    <a class="btn btn-secondary" href="${esc(url)}" target="_blank" rel="noopener">Abrir no Businessmap</a>`;
}

export function detailsHtml(card, column, details, ctx) {
  const days = daysInPosition(card);
  const type = ctx.typeName(card.type_id);
  const rows = [
    ["Responsável", card.owner_user_id ? ctx.personName(card.owner_user_id) : "Sem responsável"],
    ["Participantes", card.co_owner_ids.map(ctx.personName).join(", ")],
    ["Prioridade", PRIORITIES[card.priority]],
    ["Tamanho", card.size],
    ["Prazo", card.deadline ? dateBr(card.deadline) : ""],
    ["Nesta posição", days === null ? "" : days === 0 ? "Há menos de um dia" : `Há ${plural(days, "dia", "dias")}`],
  ].filter(([, v]) => v);
  const columnName = (c) => [...c.parents.map((p) => p.name), c.name].join(" › ");
  return `<header class="kb-row">${type ? `<span class="kb-tag">${esc(type)}</span>` : ""}<span class="kb-ref">${esc(cardRef(card))}</span>
      <button type="button" class="btn-icon" data-kb-act="close" aria-label="Fechar detalhes">${icon("x")}</button></header>
    <h2 id="kb-details-title">${esc(card.title)}</h2>
    ${card.is_blocked ? `<p class="kb-block"><strong>Bloqueado.</strong> ${esc(card.block_comment)}</p>` : ""}
    <div class="field"><label for="kb-move">Coluna</label>
      <select id="kb-move">${ctx.columns.map((c) => `<option value="${c.column_id}" ${c === column ? "selected" : ""}>${esc(columnName(c))}</option>`).join("")}</select></div>
    <dl>${rows.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join("")}</dl>${moreHtml(details, ctx)}`;
}
