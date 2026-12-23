/**
 * Diálogo para lançar horas em um card, aberto pelo Kanban ou pelo cronômetro.
 */

import { bm } from "./api.js";
import { $, closeDialog, esc, openDialog, toast } from "./ui.js";
import { MINUTES_PER_DAY, minutesToHHMM, parseWorkedTime, toISODateLocal } from "./hours.js";

let current = null; // { card, onLogged }
let onAnyLogged = () => {};

/** @param {{ onLogged?: () => void }} hooks chamado depois de qualquer lançamento */
export function initLogDialog(hooks = {}) {
  onAnyLogged = hooks.onLogged || onAnyLogged;
  $("#log-form").addEventListener("submit", submit);
}

/**
 * @param {{ card_id: number, board_id: number, ref: string, title: string }} card
 * @param {{ minutes?: number, date?: string, onLogged?: () => void }} options
 */
export function openLogDialog(card, { minutes = 0, date = toISODateLocal(new Date()), onLogged = () => {} } = {}) {
  current = { card, onLogged };
  $("#log-card").innerHTML = `<strong>${esc(card.ref)}</strong> ${esc(card.title)}`;
  $("#log-time").value = minutes ? minutesToHHMM(minutes) : "";
  $("#log-date").value = date;
  $("#log-comment").value = "";
  showError("");
  setBusy(false);
  loadOptions("#log-subtask", "Card inteiro", async () => (await bm.subtasks(card.card_id)).filter((s) => !s.finished).map((s) => [s.subtask_id, s.description]));
  loadOptions("#log-category", "Nenhuma", async () => (await bm.categories(card.board_id)).map((c) => [c.category_id, c.label]));
  openDialog($("#log-dialog"));
}

async function loadOptions(selector, emptyLabel, fetchOptions) {
  const select = $(selector);
  const target = current;
  const fill = (options) => {
    select.innerHTML = [["", emptyLabel], ...options].map(([v, label]) => `<option value="${v}">${esc(label)}</option>`).join("");
  };
  fill([]);
  try {
    const options = await fetchOptions();
    if (current === target) fill(options);
  } catch {
    /* sem a lista, ainda dá para lançar no card e sem categoria */
  }
}

function showError(message) {
  $("#log-error").hidden = !message;
  $("#log-error").textContent = message;
}

function setBusy(busy) {
  $("#log-save").disabled = busy;
  $("#log-save").textContent = busy ? "Lançando…" : "Lançar";
}

async function submit(e) {
  e.preventDefault();
  if ($("#log-save").disabled) return;
  const target = current;
  const minutes = parseWorkedTime($("#log-time").value);
  const date = $("#log-date").value;
  if (!minutes || minutes > MINUTES_PER_DAY) return showError("Informe um tempo entre 1 minuto e 24 horas, como 1:30, 45m ou 1,5.");
  if (!date) return showError("Informe a data.");
  showError("");
  setBusy(true);
  try {
    await bm.createBatch([{
      card_id: target.card.card_id,
      subtask_id: Number($("#log-subtask").value) || null,
      category_id: Number($("#log-category").value) || null,
      date, minutes, comment: $("#log-comment").value.trim(),
    }]);
  } catch (err) {
    if (current === target) {
      setBusy(false);
      showError(err.message);
    }
    toast(`Horas não lançadas em ${target.card.ref}. ${err.message}`, "error", 6000);
    return;
  }
  if (current === target) closeDialog($("#log-dialog"));
  toast(`${minutesToHHMM(minutes)} lançadas em ${target.card.ref}.`, "success");
  target.onLogged();
  onAnyLogged();
}
