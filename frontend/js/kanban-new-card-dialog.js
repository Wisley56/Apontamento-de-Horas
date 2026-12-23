/** Diálogo para criar um card no quadro aberto. */

import { $, closeDialog, openDialog } from "./ui.js";
import { PRIORITIES } from "./kanban-board.js";
import { coOwnersHtml } from "./kanban-co-owners.js";
import { initParentPicker, parentCardId, resetParentPicker } from "./kanban-parent-picker.js";
import { columnPath, optionsHtml, peopleOptionsHtml } from "./kanban-options.js";

let current = null; // { onSubmit, people, personName, coOwnerIds }

export function initNewCardDialog() {
  $("#kb-new-form").addEventListener("submit", submit);
  initParentPicker();
  $("#kb-new-owner").addEventListener("change", () => setCoOwners(current.coOwnerIds));
  $("#kb-new-co-owners").addEventListener("change", (e) => setCoOwners([...current.coOwnerIds, Number(e.target.value)]));
  $("#kb-new-co-owners").addEventListener("click", (e) => {
    const id = Number(e.target.closest("[data-co-owner-remove]")?.dataset.coOwnerRemove);
    if (id) setCoOwners(current.coOwnerIds.filter((x) => x !== id));
  });
}

function setCoOwners(ids) {
  const ownerId = Number($("#kb-new-owner").value) || null;
  current.coOwnerIds = ids.filter((id) => id && id !== ownerId); // o responsável não é também corresponsável
  $("#kb-new-co-owners").innerHTML = coOwnersHtml({ selectId: "kb-new-co-owner", ids: current.coOwnerIds, ownerId, people: current.people, personName: current.personName });
}

/** @param {{ columns, lanes, types, people, me: number, parents, boardName, personName, onSubmit: (card: object) => Promise<boolean> }} options onSubmit devolve false se o usuário desistiu */
export function openNewCardDialog({ columns, lanes, types, people, me, parents, boardName, personName, onSubmit }) {
  current = { onSubmit, people, personName, coOwnerIds: [] };
  $("#kb-new-title").value = "";
  $("#kb-new-description").value = "";
  $("#kb-new-deadline").value = "";
  $("#kb-new-column").innerHTML = optionsHtml(columns.map((c) => [c.column_id, columnPath(c)]));
  $("#kb-new-lane").innerHTML = optionsHtml(lanes.map((l) => [l.lane_id, l.name]));
  $("#kb-new-lane-field").hidden = lanes.length < 2;
  $("#kb-new-type").innerHTML = optionsHtml([["", "Sem tipo"], ...types.map((t) => [t.type_id, t.name])]);
  $("#kb-new-owner").innerHTML = peopleOptionsHtml(people, me);
  setCoOwners([]);
  $("#kb-new-priority").innerHTML = optionsHtml(Object.entries(PRIORITIES), 3);
  resetParentPicker({ suggestions: parents, boardName });
  showError("");
  $("#kb-new-save").disabled = false;
  openDialog($("#kb-new-dialog"));
  $("#kb-new-title").focus();
}

function showError(message) {
  $("#kb-new-error").hidden = !message;
  $("#kb-new-error").textContent = message;
}

async function submit(e) {
  e.preventDefault();
  const target = current;
  const title = $("#kb-new-title").value.trim();
  if (!title) return showError("Informe o título do card.");
  const parent_card_id = parentCardId();
  if (parent_card_id === undefined) return showError("Escolha o card pai na lista ou limpe o campo.");
  showError("");
  $("#kb-new-save").disabled = true;
  try {
    const created = await target.onSubmit({
      title,
      description: $("#kb-new-description").value.trim() || null,
      column_id: Number($("#kb-new-column").value),
      lane_id: Number($("#kb-new-lane").value),
      type_id: Number($("#kb-new-type").value) || null,
      owner_user_id: Number($("#kb-new-owner").value) || null,
      priority: Number($("#kb-new-priority").value),
      deadline: $("#kb-new-deadline").value || null,
      parent_card_id,
      co_owner_ids_to_add: target.coOwnerIds,
    });
    if (created && current === target) closeDialog($("#kb-new-dialog"));
  } catch (err) {
    if (current === target) showError(err.message);
  }
  if (current === target) $("#kb-new-save").disabled = false;
}
