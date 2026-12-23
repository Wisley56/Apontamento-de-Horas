/** HTML dos pull requests: etiqueta do card, lista do painel e reviews pendentes. */

import { esc } from "./ui.js";
import { pullRef, pullStatus } from "./pull-requests.js";

const statusHtml = (pr, prefix = "") => {
  const { label, tone } = pullStatus(pr);
  return `<span class="kb-tag ${tone ? `is-${tone}` : ""}">${prefix}${label}</span>`;
};

/** Uma etiqueta por card, com o PR que mais pede ação. */
export function pullTagHtml(pulls) {
  if (!pulls.length) return "";
  const title = pulls.map((pr) => `${pullRef(pr)}: ${pullStatus(pr).label}`).join("\n");
  return `<span class="kb-pull" title="${esc(title)}">${statusHtml(pulls[0], "PR: ")}${pulls.length > 1 ? `<span class="muted small">+${pulls.length - 1}</span>` : ""}</span>`;
}

function pullLineHtml(pr, info) {
  return `<li class="kb-line is-tight"><div class="kb-line-text">
    <a href="${esc(pr.url)}" target="_blank" rel="noopener">${esc(pr.title)}</a>
    <div class="muted small">${esc(info)}</div></div>${statusHtml(pr)}</li>`;
}

export function pullsSectionHtml(pulls) {
  if (!pulls.length) return "";
  return `<section><h3>Pull requests <span class="muted">${pulls.length}</span></h3>
    <ul class="kb-lines">${pulls.map((pr) => pullLineHtml(pr, `${pullRef(pr)} · ${pr.branch}`)).join("")}</ul></section>`;
}

export function reviewsHtml(pulls) {
  return `<section class="panel"><h2>Esperando o seu review <span class="muted">${pulls.length}</span></h2>
    ${pulls.length ? `<ul class="kb-lines">${pulls.map((pr) => pullLineHtml(pr, `${pullRef(pr)} · de ${pr.author || "autor desconhecido"}`)).join("")}</ul>` : `<p class="muted">Nenhum review pendente.</p>`}</section>`;
}
