/**
 * Campo para escolher o card pai: sugere os cards dos outros fluxos do quadro (como iniciativas)
 * e busca em todos os quadros pelo número ou título.
 */

import { bm } from "./api.js";
import { $, esc, icon, normalizeLabel } from "./ui.js";
import { cardRef } from "./kanban-board.js";

const MAX_RESULTS = 8;
const MIN_SEARCH = 3;
const SEARCH_WAIT_MS = 500; // a API permite 30 consultas por minuto

let source = { suggestions: [], boardName: () => "" };
let results = [];
let chosen = null;
let timer = null;
let searchToken = 0;

const input = () => $("#kb-new-parent");
const list = () => $("#kb-new-parent-list");

export function initParentPicker() {
  input().addEventListener("focus", () => search());
  input().addEventListener("input", () => search());
  input().addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || !input().value.trim()) return;
    e.preventDefault(); // Enter escolhe o card em vez de enviar o formulário
    if (results.length) choose(results[0]);
  });
  $("#kb-new-parent-field").addEventListener("click", (e) => {
    const id = Number(e.target.closest("[data-parent]")?.dataset.parent);
    if (id) choose(results.find((c) => c.card_id === id));
    else if (e.target.closest("[data-parent-clear]")) {
      choose(null);
      input().focus();
    }
  });
  $("#kb-new-parent-field").addEventListener("focusout", (e) => {
    if (!e.currentTarget.contains(e.relatedTarget)) list().hidden = true;
  });
}

/** @param {{ suggestions: object[], boardName: (id: number) => string }} options */
export function resetParentPicker(options) {
  source = options;
  choose(null);
}

/** Card escolhido, nulo se o campo está vazio ou undefined se há texto sem escolha. */
export const parentCardId = () => (chosen ? chosen.card_id : input().value.trim() ? undefined : null);

function choose(card) {
  clearTimeout(timer);
  searchToken++;
  chosen = card;
  input().value = "";
  input().hidden = Boolean(card);
  list().hidden = true;
  const box = $("#kb-new-parent-chosen");
  box.hidden = !card;
  box.innerHTML = card ? `<span>${esc(cardRef(card))} ${esc(card.title)}</span><button type="button" class="btn-icon" data-parent-clear aria-label="Trocar o card pai">${icon("x")}</button>` : "";
}

function search() {
  clearTimeout(timer);
  const token = ++searchToken;
  const text = input().value.trim();
  const q = normalizeLabel(text).replace(/^#/, "");
  const local = source.suggestions.filter((c) => normalizeLabel(`${c.card_id} ${c.custom_id || ""} ${c.title}`).includes(q)).slice(0, MAX_RESULTS);
  if (q.length < MIN_SEARCH) return show(local, text || local.length ? "" : "Digite o número ou o título do card.");
  show(local, "Buscando em todos os quadros…");
  timer = setTimeout(async () => {
    let found = [];
    let message = "";
    try {
      found = await bm.searchCards(text);
    } catch (e) {
      message = e.message;
    }
    if (token !== searchToken) return;
    const known = new Set(local.map((c) => c.card_id));
    const all = [...local, ...found.filter((c) => !known.has(c.card_id))].slice(0, MAX_RESULTS);
    show(all, message || (all.length ? "" : "Nenhum card encontrado."));
  }, SEARCH_WAIT_MS);
}

function show(cards, message) {
  results = cards;
  list().hidden = !cards.length && !message;
  list().innerHTML = cards.map((c) => {
    const board = c.board_id ? source.boardName(c.board_id) : "";
    return `<button type="button" data-parent="${c.card_id}"><strong>${esc(cardRef(c))}</strong> ${esc(c.title)}${board ? ` <span class="muted small">${esc(board)}</span>` : ""}</button>`;
  }).join("") + (message ? `<p class="muted small" role="status">${esc(message)}</p>` : "");
}
