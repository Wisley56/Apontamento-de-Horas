/** Linha de card usada em "Meu foco" e "Todos os times". */

import { esc, icon } from "./ui.js";
import { isoToBr, toISODateLocal } from "./hours.js";
import { PRIORITIES, cardRef, daysInPosition } from "./kanban-board.js";
import { pullsOf } from "./pulls-store.js";
import { pullTagHtml } from "./pulls-view.js";
import { isCardStale } from "./kanban-overview.js";

function deadlineHtml(card) {
  if (!card.deadline) return "";
  const iso = card.deadline.slice(0, 10);
  const late = iso < toISODateLocal(new Date());
  return `<span class="kb-tag ${late ? "is-danger" : ""}">${late ? "Atrasado: " : "Prazo: "}${esc(isoToBr(iso))}</span>`;
}

/** @param {{ team?: object, place?: string, actions?: string }} options */
export function cardLineHtml(card, { team, place = "", actions = "" } = {}) {
  const column = team?.columns.find((c) => c.column_id === card.column_id);
  const where = [team?.name, column?.name, place].filter(Boolean).join(" · ");
  return `<li class="kb-line">
    <div class="kb-line-text">
      <button type="button" class="kb-line-title" data-ov-open="${card.card_id}" data-ov-board="${card.board_id}" title="Abrir no quadro"><span class="kb-ref">${esc(cardRef(card))}</span> ${esc(card.title)}</button>
      <div class="kb-line-info"><span class="muted small">${esc(where)}</span>
        ${card.priority < 3 ? `<span class="kb-priority is-p${card.priority}">${PRIORITIES[card.priority]}</span>` : ""}
        ${card.is_blocked ? `<span class="kb-tag is-danger">${icon("alert")}<span>${esc(card.block_comment || "Bloqueado")}</span></span>` : ""}
        ${isCardStale(card) ? `<span class="kb-tag is-warn">Parado há ${daysInPosition(card)} dias</span>` : ""}
        ${deadlineHtml(card)}${pullTagHtml(pullsOf(card))}</div>
    </div>
    <div class="kb-line-actions">${actions}</div>
  </li>`;
}
