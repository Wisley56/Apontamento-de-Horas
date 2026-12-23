/** Diálogo de bloqueio de card: motivo do quadro e explicação obrigatória. */

import { bm } from "./api.js";
import { $, closeDialog, esc, openDialog } from "./ui.js";

const GENERIC = `<option value="">Bloqueio genérico</option>`;
let current = null; // { onSubmit }

export function initBlockDialog() {
  $("#kb-block-form").addEventListener("submit", submit);
}

/** @param {{ ref: string, boardId: number, allowsGeneric: boolean, onSubmit: (comment: string, reasonId: number|null) => Promise<void> }} options */
export async function openBlockDialog({ ref, boardId, allowsGeneric, onSubmit }) {
  const target = (current = { onSubmit });
  $("#kb-block-title").textContent = `Bloquear ${ref}`;
  $("#kb-block-comment").value = "";
  const select = $("#kb-block-reason");
  select.innerHTML = allowsGeneric ? GENERIC : `<option value="">Buscando motivos…</option>`;
  showError("");
  $("#kb-block-save").disabled = false;
  openDialog($("#kb-block-dialog"));
  $("#kb-block-comment").focus();
  let reasons = [];
  try {
    reasons = await bm.blockReasons(boardId);
  } catch (e) {
    if (current === target && !allowsGeneric) showError(e.message);
  }
  if (current !== target) return;
  const chosen = select.value;
  select.innerHTML = (allowsGeneric ? GENERIC : reasons.length ? "" : `<option value="">Nenhum motivo disponível</option>`)
    + reasons.map((r) => `<option value="${r.reason_id}">${esc(r.label)}</option>`).join("");
  if (allowsGeneric) select.value = chosen;
}

function showError(message) {
  $("#kb-block-error").hidden = !message;
  $("#kb-block-error").textContent = message;
}

async function submit(e) {
  e.preventDefault();
  const target = current;
  const comment = $("#kb-block-comment").value.trim();
  if (!comment) return showError("Explique por que o card está bloqueado.");
  $("#kb-block-save").disabled = true;
  try {
    await target.onSubmit(comment, Number($("#kb-block-reason").value) || null);
    if (current === target) closeDialog($("#kb-block-dialog"));
  } catch (err) {
    if (current === target) showError(err.message);
  }
  if (current === target) $("#kb-block-save").disabled = false;
}
