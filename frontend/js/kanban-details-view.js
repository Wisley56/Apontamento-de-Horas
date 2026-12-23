/**
 * HTML do painel do card: ações, campos editáveis, subtarefas e comentários.
 */

import { esc, icon } from "./ui.js";
import { isoToBr } from "./hours.js";
import { PRIORITIES, cardRef, daysInPosition } from "./kanban-board.js";
import { coOwnersHtml } from "./kanban-co-owners.js";
import { pullsSectionHtml } from "./pulls-view.js";
import { columnPath, optionsHtml, peopleOptionsHtml } from "./kanban-options.js";

const field = (id, label, control) => `<div class="field"><label for="${id}">${label}</label>${control}</div>`;
const button = (act, label, iconName, cls = "btn-secondary") =>
  `<button type="button" class="btn ${cls} btn-sm" id="kb-act-${act}" data-kb-act="${act}">${icon(iconName)} ${label}</button>`;

function actionsHtml(card, ctx) {
  return `<div class="kb-row">${button("log", "Lançar horas", "plus", "btn-primary")}
    ${ctx.timerCardId === card.card_id ? button("timer-stop", "Parar e lançar", "clock") : button("timer-start", "Iniciar cronômetro", "clock")}
    ${card.is_blocked ? button("unblock", "Desbloquear", "check") : button("block", "Bloquear", "alert")}</div>`;
}

function fieldsHtml(card, column, ctx) {
  return `<div class="kb-fields">
    ${field("kb-move", "Coluna", `<select id="kb-move">${optionsHtml(ctx.columns.map((c) => [c.column_id, columnPath(c)]), column.column_id)}</select>`)}
    ${field("kb-owner", "Responsável", `<select id="kb-owner">${peopleOptionsHtml(ctx.people, card.owner_user_id)}</select>`)}
    ${field("kb-priority", "Prioridade", `<select id="kb-priority">${optionsHtml(Object.entries(PRIORITIES), card.priority)}</select>`)}
    ${field("kb-deadline", "Prazo", `<input type="date" id="kb-deadline" min="2000-01-01" value="${esc(card.deadline?.slice(0, 10) || "")}" />`)}
    <div class="field is-wide-field"><label for="kb-co-owner">Corresponsáveis</label>${coOwnersHtml({ selectId: "kb-co-owner", ids: card.co_owner_ids, ownerId: card.owner_user_id, people: ctx.people, personName: ctx.personName })}</div></div>`;
}

function infoHtml(card) {
  const days = daysInPosition(card);
  const rows = [
    ["Tamanho", card.size],
    ["Nesta posição", days === null ? "" : days === 0 ? "Há menos de um dia" : `Há ${days} ${days === 1 ? "dia" : "dias"}`],
  ].filter(([, v]) => v);
  return rows.length ? `<dl>${rows.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join("")}</dl>` : "";
}

function subtasksHtml(subtasks, draft) {
  const done = subtasks.filter((s) => s.finished).length;
  const off = draft.sending === "subtask" ? "disabled" : "";
  return `<section><h3>Subtarefas <span class="muted">${subtasks.length ? `${done} de ${subtasks.length}` : ""}</span></h3>
    ${subtasks.length ? `<ul class="kb-subtasks">${subtasks.map((s) => `<li><label class="check ${s.finished ? "is-done" : ""}">
      <input type="checkbox" id="kb-sub-${s.subtask_id}" data-kb-subtask="${s.subtask_id}" ${s.finished ? "checked" : ""} /><span>${esc(s.description)}</span></label></li>`).join("")}</ul>` : ""}
    <form class="kb-add" data-kb-form="subtask"><input type="text" id="kb-new-subtask" data-kb-draft="subtask" aria-label="Nova subtarefa" placeholder="Nova subtarefa" autocomplete="off" value="${esc(draft.subtask)}" ${off} />
      <button class="btn btn-secondary btn-sm" ${off}>Adicionar</button></form></section>`;
}

function commentsHtml(comments, draft, ctx) {
  const author = (a) => (a.type === "internal" ? ctx.personName(a.value) : a.value || "Externo");
  const off = draft.sending === "comment" ? "disabled" : "";
  return `<section><h3>Comentários <span class="muted">${comments.length || ""}</span></h3>
    <form class="kb-add is-comment" data-kb-form="comment"><textarea id="kb-new-comment" data-kb-draft="comment" rows="2" aria-label="Novo comentário" placeholder="Escreva um comentário (Ctrl + Enter envia)" ${off}>${esc(draft.comment)}</textarea>
      <button class="btn btn-secondary btn-sm" ${off}>${off ? "Enviando…" : "Comentar"}</button></form>
    ${comments.map((c) => `<article class="kb-comment"><p><strong>${esc(author(c.author))}</strong> <span class="muted small">${c.created_at ? esc(isoToBr(c.created_at.slice(0, 10))) : ""}</span></p><p class="kb-text">${esc(c.text)}</p></article>`).join("")}</section>`;
}

function moreHtml(details, draft, ctx) {
  if (details.error) return `<div class="list-state is-error">${esc(details.error)} <button type="button" class="btn btn-secondary btn-sm" data-kb-act="retry-card">Tentar de novo</button></div>`;
  if (!details.data) return `<div class="list-state"><span class="spinner spinner-sm"></span> Buscando detalhes…</div>`;
  const { description, subtasks, comments, url } = details.data;
  return `<section><h3>Descrição</h3>${description ? `<p class="kb-text">${esc(description)}</p>` : `<p class="muted">Sem descrição.</p>`}</section>
    ${subtasksHtml(subtasks, draft)}${commentsHtml(comments, draft, ctx)}
    <a class="btn btn-secondary" href="${esc(url)}" target="_blank" rel="noopener">Abrir no Businessmap</a>`;
}

/** @param {{ comment?: string, subtask?: string, sending?: string }} draft textos ainda não enviados */
export function detailsHtml(card, column, details, draft, ctx) {
  const type = ctx.typeName(card.type_id);
  return `<header class="kb-row">${type ? `<span class="kb-tag">${esc(type)}</span>` : ""}<span class="kb-ref">${esc(cardRef(card))}</span>
      <button type="button" class="btn-icon" data-kb-act="close" aria-label="Fechar detalhes">${icon("x")}</button></header>
    <h2 id="kb-details-title">${esc(card.title)}</h2>
    ${card.is_blocked ? `<p class="kb-block"><strong>Bloqueado.</strong> ${esc(card.block_comment)}</p>` : ""}
    ${actionsHtml(card, ctx)}${fieldsHtml(card, column, ctx)}${infoHtml(card)}${pullsSectionHtml(ctx.pullsOf(card))}${moreHtml(details, draft, ctx)}`;
}
