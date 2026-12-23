/**
 * Regras dos pull requests nos cards (puro, testável): vínculo com o card e situação.
 * Um PR é do card quando traz o número ou o ID personalizado dele na branch ou no título,
 * ou o link do card na descrição.
 */

import { normalizeLabel } from "./ui.js";

const MIN_DIGITS = 3; // evita confundir "v2" ou "fase 1" com um card
const NUMBERS = new RegExp(`\\d{${MIN_DIGITS},}`, "g");

const slug = (text) => `-${normalizeLabel(text).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}-`;

/** @returns {(card: { card_id: number, custom_id?: string }) => object[]} pull requests do card */
export function linkPulls(pulls) {
  const byNumber = new Map();
  const texts = pulls.map((pr) => {
    const text = `${pr.branch} ${pr.title}`;
    for (const id of new Set([...(text.match(NUMBERS) || []).map(Number), ...pr.linked_card_ids])) {
      byNumber.set(id, [...(byNumber.get(id) || []), pr]);
    }
    return { pr, slug: slug(text) };
  });
  return (card) => {
    const found = new Set(byNumber.get(card.card_id));
    const custom = slug(card.custom_id || "");
    if (custom.length >= MIN_DIGITS + 2) for (const t of texts) if (t.slug.includes(custom)) found.add(t.pr);
    return [...found].sort((a, b) => urgency(a) - urgency(b) || b.number - a.number);
  };
}

const STATUS = {
  changes: { label: "Mudanças pedidas", tone: "danger" },
  failed: { label: "CI falhou", tone: "danger" },
  pending: { label: "Em revisão", tone: "" },
  approved: { label: "Aprovado", tone: "ok" },
  draft: { label: "Rascunho", tone: "muted" },
  merged: { label: "Integrado", tone: "ok" },
};

function statusKey(pr) {
  if (pr.merged) return "merged";
  if (pr.review === "changes") return "changes";
  if (pr.checks_failed) return "failed";
  return pr.draft ? "draft" : pr.review;
}

/** O que mais pede ação aparece primeiro; o integrado, por último. */
const urgency = (pr) => Object.keys(STATUS).indexOf(statusKey(pr));

/** @returns {{ label: string, tone: string }} */
export const pullStatus = (pr) => STATUS[statusKey(pr)];

export const pullRef = (pr) => `${pr.repo.split("/").at(-1)} #${pr.number}`;
