/** Opções de campos de seleção do Kanban. */

import { esc } from "./ui.js";

export const optionsHtml = (list, selected) => list.map(([v, label]) =>
  `<option value="${esc(v)}" ${String(v) === String(selected ?? "") ? "selected" : ""}>${esc(label)}</option>`).join("");

/** Nome da coluna com os grupos de que faz parte. */
export const columnPath = (c) => [...c.parents.map((p) => p.name), c.name].join(" › ");

/** @param {{ id: number, name: string, onBoard: boolean }[]} people quem já tem cards no quadro vem primeiro */
export function peopleOptionsHtml(people, selected, emptyLabel = "Sem responsável") {
  const group = (label, list) => (list.length ? `<optgroup label="${label}">${optionsHtml(list.map((p) => [p.id, p.name]), selected)}</optgroup>` : "");
  return optionsHtml([["", emptyLabel]], selected || "")
    + group("Com cards no quadro", people.filter((p) => p.onBoard)) + group("Outras pessoas", people.filter((p) => !p.onBoard));
}
