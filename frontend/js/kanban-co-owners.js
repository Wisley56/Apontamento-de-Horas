/** Campo de corresponsáveis: pessoas escolhidas, com botão de remover, e a lista para incluir outra. */

import { esc, icon } from "./ui.js";
import { peopleOptionsHtml } from "./kanban-options.js";

/** @param {{ selectId: string, ids: number[], ownerId: number|null, people: object[], personName: (id: number) => string }} options */
export function coOwnersHtml({ selectId, ids, ownerId, people, personName }) {
  const available = people.filter((p) => p.id !== ownerId && !ids.includes(p.id));
  const chips = ids.map((id) => `<span class="kb-person">${esc(personName(id))}<button type="button" data-co-owner-remove="${id}" aria-label="Remover ${esc(personName(id))}">${icon("x")}</button></span>`).join("");
  return `${chips ? `<div class="kb-co-owners">${chips}</div>` : ""}<select id="${selectId}">${peopleOptionsHtml(available, null, "Incluir pessoa…")}</select>`;
}
