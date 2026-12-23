/** Pull requests carregados do GitHub, compartilhados pelas visões do Kanban. */

import { fetchPulls, getGithub } from "./github.js";
import { linkPulls } from "./pull-requests.js";

const RELOAD_GAP_MS = 2 * 60 * 1000;

let S = emptyState();

function emptyState() {
  return { pulls: [], linked: () => [], truncated: false, error: "", at: 0 };
}

/** Pull requests de um card, o mais urgente primeiro. */
export const pullsOf = (card) => S.linked(card);

export const pullsToReview = () => S.pulls.filter((pr) => pr.review_requested);

/** Aviso para a tela: a falta do GitHub nunca impede o uso do Kanban. */
export function pullsNotice() {
  if (S.error) return `Pull requests desatualizados: ${S.error}`;
  return S.truncated ? "Há pull requests abertos demais: só os 300 mais recentes aparecem nos cards." : "";
}

export function resetPulls() {
  S = emptyState();
}

/** Busca se já passou tempo suficiente e avisa quando houver algo novo para mostrar. */
export async function loadPulls(onChange, { force = false } = {}) {
  const settings = getGithub();
  if (!settings || (!force && Date.now() - S.at < RELOAD_GAP_MS)) return;
  const state = S; // trocar a configuração substitui o estado; a resposta antiga cai fora
  state.at = Date.now();
  try {
    usePulls(await fetchPulls(settings), state);
  } catch (e) {
    state.error = e.message;
  }
  if (state === S) onChange();
}

export function usePulls({ pulls, truncated }, state = S) {
  Object.assign(state, { pulls, truncated, linked: linkPulls(pulls), error: "", at: Date.now() });
}
