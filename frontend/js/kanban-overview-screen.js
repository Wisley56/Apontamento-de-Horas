/**
 * Visões "Meu foco" e "Todos os times": busca o resumo, guarda por escopo e trata os cliques.
 * Mover e editar continuam no quadro, onde as regras do time são conferidas.
 */

import { bm } from "./api.js";
import { $, esc, icon } from "./ui.js";
import { isWeekendIso, toISODateLocal } from "./hours.js";
import { cardRef } from "./kanban-board.js";
import { focusHtml } from "./kanban-focus-view.js";
import { teamsHtml } from "./kanban-teams-view.js";
import { openLogDialog } from "./log-dialog.js";
import { getGithub } from "./github.js";
import { loadPulls, pullsNotice, pullsToReview } from "./pulls-store.js";
import { getTimer, startTimerFor, stopAndLog } from "./timer-bar.js";

const RELOAD_GAP_MS = 60 * 1000; // a API permite 30 consultas por minuto

let host = null;
let O = emptyState();
let boardVersion = 0; // muda a cada gravação no quadro; detecta um resumo desatualizado

function emptyState() {
  return { mode: "focus", scope: "mine", data: {}, directory: null, user: null, today: { entries: null, error: "", at: 0 }, loading: 0, error: "", expanded: new Set() };
}

/**
 * @param {{ openBoard: (boardId: number, cardId?: number) => void, dailyMinutes: () => number,
 *   openSettings: () => void, afterSaves: () => Promise<void> }} h
 */
export function initOverview(h) {
  host = h;
  $("#kb-overview").addEventListener("click", onClick);
}

export function showOverview(mode) {
  O.mode = mode;
  O.expanded.clear();
  render();
  load();
}

export function resetOverview() {
  O = { ...emptyState(), mode: O.mode };
}

/** Algo foi gravado no quadro: a próxima abertura busca de novo. */
export function invalidateOverview() {
  boardVersion++;
}

/** Horas foram lançadas: atualiza o total do dia, se estiver na tela. */
export function invalidateToday() {
  O.today.at = 0;
  if (isVisible() && O.mode === "focus") loadToday();
}

/** O cronômetro mudou. */
export function refreshOverview() {
  if (isVisible()) render();
}

const isVisible = () => !$("#view-kanban").hidden && !$("#kb-overview").hidden;
const scope = () => (O.mode === "focus" ? "mine" : O.scope);
const isOld = (at) => Date.now() - at > RELOAD_GAP_MS;

async function load({ force = false } = {}) {
  const state = O; // trocar de conta substitui o estado; a resposta antiga cai fora
  const key = scope();
  if (O.mode === "focus" && (force || isOld(O.today.at))) loadToday();
  if (!force && O.data[key]?.version === boardVersion && !isOld(O.data[key].at)) return;
  state.loading++;
  state.error = "";
  render();
  try {
    await host.afterSaves();
    const seen = { at: Date.now(), version: boardVersion };
    const [directory, user] = await Promise.all([bm.kanbanDirectory(), bm.ensureUser()]);
    const overview = await bm.kanbanOverview(key);
    if (state === O) Object.assign(O, { directory, user, data: { ...O.data, [key]: { overview, ...seen } } });
  } catch (e) {
    state.error = e.message;
  }
  state.loading--;
  if (state === O) refreshOverview();
}

async function loadToday() {
  const state = O;
  const iso = toISODateLocal(new Date());
  state.today.at = Date.now();
  try {
    state.today.entries = await bm.conference(iso, iso);
    state.today.error = "";
  } catch (e) {
    state.today.error = e.message;
    state.today.at = 0;
  }
  if (state === O) refreshOverview();
}

const nameOf = (list, key, id) => list?.find((x) => x[key] === id)?.name;

function render() {
  const el = $("#kb-overview");
  const current = O.data[scope()];
  const focused = document.activeElement?.closest?.("#kb-overview") && { ...document.activeElement.dataset };
  const top = `<div class="kb-top"><h1>${O.mode === "focus" ? "Meu foco" : "Todos os times"}</h1>
    ${O.mode === "teams" ? `<div class="segmented" role="group" aria-label="Times exibidos">${[["mine", "Os meus"], ["all", "Todos"]].map(([k, name]) => `<button type="button" data-ov-scope="${k}" class="${O.scope === k ? "is-active" : ""}" aria-pressed="${O.scope === k}">${name}</button>`).join("")}</div>` : ""}
    <span class="muted small" aria-live="polite">${O.loading ? "Atualizando…" : current ? `Atualizado às ${new Date(current.at).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}` : ""}</span>
    <button type="button" class="btn-icon" data-ov-refresh aria-label="Atualizar" title="Atualizar" aria-disabled="${O.loading > 0}">${icon("refresh")}</button></div>`;
  const notices = [
    O.error && current ? `Não foi possível atualizar: ${esc(O.error)} Os dados abaixo são os da última busca.` : "",
    current?.overview.truncated ? "Há cards demais nestes times: as contagens estão incompletas." : "",
    current ? esc(pullsNotice()) : "",
  ].filter(Boolean).map((t) => `<p>${t}</p>`).join("");
  el.innerHTML = `${top}<div class="kb-notice">${notices}</div>${bodyHtml(current)}`;
  // A tela é refeita inteira: devolve o foco ao botão que o tinha.
  const [name, value] = Object.entries(focused || {})[0] || [];
  if (name) [...el.querySelectorAll("button")].find((b) => b.dataset[name] === value)?.focus({ preventScroll: true });
}

function bodyHtml(current) {
  if (!current) {
    if (O.error) return `<div class="list-state is-error">${esc(O.error)} <button type="button" class="btn btn-secondary btn-sm" data-ov-refresh>Tentar de novo</button></div>`;
    return `<div class="list-state"><span class="spinner spinner-sm"></span> Buscando seus times no Businessmap…</div>`;
  }
  const { overview } = current;
  if (!overview.teams.length) return `<div class="empty-state">${icon("list")}<p>Você ainda não faz parte de nenhum quadro no Businessmap.</p></div>`;
  const teams = new Map(overview.teams.map((t) => [t.board_id, t]));
  const ctx = {
    me: O.user.user_id, expanded: O.expanded, timerCardId: getTimer()?.card.card_id,
    toReview: getGithub() ? pullsToReview() : null, // nulo: GitHub não configurado
    teamOf: (card) => teams.get(card.board_id),
    personName: (id) => (id ? nameOf(O.directory.users, "user_id", id) || `Pessoa ${id}` : "Sem responsável"),
    workspaceName: (id) => nameOf(O.directory.workspaces, "workspace_id", id) || "",
  };
  if (O.mode === "teams") return teamsHtml(overview, ctx);
  const target = isWeekendIso(toISODateLocal(new Date())) ? null : host.dailyMinutes();
  return focusHtml(overview, { ...O.today, target }, ctx);
}

function cardInfo(id) {
  const card = O.data[scope()].overview.cards.find((c) => c.card_id === Number(id));
  return { card_id: card.card_id, board_id: card.board_id, ref: cardRef(card), title: card.title };
}

function onClick(e) {
  const d = e.target.closest("button")?.dataset;
  if (!d) return;
  if (d.ovOpen) host.openBoard(Number(d.ovBoard), Number(d.ovOpen));
  else if (d.ovTeam) host.openBoard(Number(d.ovTeam));
  else if (d.ovLog) openLogDialog(cardInfo(d.ovLog));
  else if (d.ovTimer) getTimer()?.card.card_id === Number(d.ovTimer) ? stopAndLog() : startTimerFor(cardInfo(d.ovTimer));
  else if (d.ovMore) {
    O.expanded.add(d.ovMore);
    render();
  } else if (d.ovScope) {
    O.scope = d.ovScope;
    showOverview("teams");
  } else if ("ovSettings" in d) host.openSettings();
  else if ("ovRefresh" in d && !O.loading) {
    loadPulls(refreshOverview, { force: true });
    load({ force: true });
  }
}
