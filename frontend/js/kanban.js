/**
 * Aba Kanban, visão Quadro: escolha do time (quadro do Businessmap), filtros, raias, movimentação e criação de cards.
 * As gravações do painel do card ficam em kanban-card-actions.js; as outras visões, em kanban-overview-screen.js.
 *
 * Ao mover, a tela muda na hora e a gravação segue numa fila, na ordem em que foi feita.
 * Se o Businessmap recusar, o card volta ao lugar.
 */

import { bm, getApiKey } from "./api.js";
import { esc, icon, $, $$, storage, normalizeLabel, toast, openDialog, confirmDialog } from "./ui.js";
import { PRIORITIES, SECTION_ARCHIVE, SECTION_DONE, buildLanes, cardRef, filterCards } from "./kanban-board.js";
import { initDrag, isDragging } from "./kanban-drag.js";
import { EXCEEDING, applyMove, dropPosition, exceededLimits, isAutoOrdered, laneTarget, pendingCriteria, placeOf } from "./kanban-moves.js";
import { createCardActions } from "./kanban-card-actions.js";
import { detailsHtml } from "./kanban-details-view.js";
import { initBlockDialog } from "./kanban-block-dialog.js";
import { initNewCardDialog, openNewCardDialog } from "./kanban-new-card-dialog.js";
import { initOverview, invalidateOverview, invalidateToday, refreshOverview, resetOverview, showOverview } from "./kanban-overview-screen.js";
import { optionsHtml } from "./kanban-options.js";
import { refusalText, refusedBy, rulesFor } from "./kanban-rules.js";
import { loadPulls, pullsNotice, pullsOf } from "./pulls-store.js";
import { avatarHtml, boardHtml, teamListHtml } from "./kanban-view.js";
import { openLogDialog } from "./log-dialog.js";
import { getTimer, startTimerFor, stopAndLog } from "./timer-bar.js";

const PREFS_KEY = "apnt_kanban_v1";
const RELOAD_GAP_MS = 60 * 1000; // a API permite 30 consultas por minuto; voltar à aba não repete a busca
const MAX_AVATARS = 8;
const UNDO_MS = 8000;
const RULE_MS = 15000; // a explicação de uma regra é mais longa
const UNDO_REASON = "Movimentação desfeita";
const NO_FILTER = { q: "", person: null, type: null, only: "" };

const prefs = { mode: "board", boardId: null, group: {}, collapsed: {}, ...storage.get(PREFS_KEY, {}) };
let K = emptyState();
let hooks = {};
let loadToken = 0;
let saveQueue = Promise.resolve();
let saveCount = 0; // gravações iniciadas; detecta uma busca que ficou desatualizada
let renderPending = false;

function emptyState() {
  return {
    boards: [], directory: null, board: null, workflowId: null, loadedAt: 0, loading: false, error: "",
    filter: { ...NO_FILTER }, expanded: new Set(), openId: null, details: {}, drafts: {}, pendingId: null,
  };
}

/** Enfileira uma gravação, para o Businessmap recebê-las na ordem em que foram feitas. */
function save(run) {
  saveCount++;
  const result = saveQueue.then(run);
  saveQueue = result.catch(() => {}); // quem chamou trata o erro; a fila segue
  invalidateOverview();
  return result;
}

const cardActions = createCardActions({
  card: (id) => findCard(id),
  details: (id) => K.details[id]?.data,
  draft: (id) => draftOf(id),
  personName: (id) => personName(id),
  board: () => ({ boardId: prefs.boardId, allowsGeneric: K.board.allows_generic_block }),
  redraw: () => renderDetails(),
  isOpen: (id) => K.openId === id,
  save,
  patchCard(id, changes) {
    if (!findCard(id)) return;
    K.board.cards = K.board.cards.map((c) => (c.card_id === id ? { ...c, ...changes } : c));
    render();
  },
});

/** O cronômetro mudou: atualiza o card e o painel, se a aba estiver aberta. */
export function refreshKanban() {
  if ($("#view-kanban").hidden) return;
  if (isBoardMode()) render();
  else refreshOverview();
}

/** A configuração do GitHub mudou: atualiza as etiquetas e busca de novo. */
export function refreshKanbanPulls() {
  refreshKanban();
  if (!$("#view-kanban").hidden) loadPulls(refreshKanban, { force: true });
}

/** Horas foram lançadas em qualquer tela. */
export const refreshKanbanHours = invalidateToday;

/** @param {{ needKey?: () => void, dailyMinutes: () => number }} h */
export function initKanban(h = {}) {
  hooks = h;
  bind();
  initOverview({ openBoard, dailyMinutes: h.dailyMinutes, openSettings: () => hooks.needKey?.(), afterSaves: () => saveQueue });
}

const isBoardMode = () => prefs.mode === "board" || !getApiKey();

function setMode(mode) {
  hideKanban();
  prefs.mode = mode;
  savePrefs();
  showKanban();
}

/** Vai para o quadro de um time e, se pedido, abre um card. */
function openBoard(boardId, cardId = null) {
  K.pendingId = cardId;
  const isCurrent = boardId === prefs.boardId;
  if (isCurrent && cardId && !findCard(cardId)) K.loadedAt = 0; // o card pode ter chegado depois da última busca
  if (!isCurrent) switchBoard(boardId);
  setMode("board");
  if (!K.loading) openPending();
}

function openPending() {
  const id = K.pendingId;
  K.pendingId = null;
  if (!id || !K.board) return;
  const card = findCard(id);
  const target = card && K.board.workflows.find((w) => w.columns.some((c) => c.column_id === card.column_id));
  if (!target) return toast("O card não está mais neste quadro.", "warn");
  K.workflowId = target.workflow_id;
  K.filter = { ...NO_FILTER };
  render();
  openCard(id);
}

export function showKanban() {
  const board = isBoardMode();
  $$("[data-kb-mode]").forEach((b) => {
    const on = b.dataset.kbMode === (board ? "board" : prefs.mode);
    b.classList.toggle("is-active", on);
    b.setAttribute("aria-pressed", on);
  });
  $("#kb-board-view").hidden = !board;
  $("#kb-overview").hidden = board;
  if (getApiKey()) loadPulls(refreshKanban);
  if (!board) return showOverview(prefs.mode);
  if (getApiKey() && !K.loading && Date.now() - K.loadedAt > RELOAD_GAP_MS) load();
  else render();
}

/** Ao sair da aba: fecha o que fica por cima da página. */
export function hideKanban() {
  closeTeams();
  K.openId = null;
  renderDetails();
}

/** Chamado quando a chave muda (outra conta → outros quadros). */
export function resetKanban() {
  loadToken++;
  K = emptyState();
  resetOverview();
}

const savePrefs = () => storage.set(PREFS_KEY, prefs);

// ---------- dados ----------

async function load() {
  const token = ++loadToken;
  K.loading = true;
  K.error = "";
  render();
  try {
    const [boards, directory, user] = await Promise.all([bm.boards(), bm.kanbanDirectory(), bm.ensureUser()]);
    if (token !== loadToken) return;
    Object.assign(K, { boards, directory, user });
    if (!boards.some((b) => b.board_id === prefs.boardId)) prefs.boardId = null;
    if (prefs.boardId) {
      let board;
      let seen;
      do { // uma busca feita durante uma gravação traria o quadro antigo
        await saveQueue;
        seen = saveCount;
        board = await bm.kanbanBoard(prefs.boardId);
        if (token !== loadToken) return;
      } while (seen !== saveCount);
      K.board = board;
      if (!board.workflows.some((w) => w.workflow_id === K.workflowId)) {
        K.workflowId = (board.workflows.find((w) => w.type === 0) || board.workflows[0])?.workflow_id ?? null;
      }
      K.loadedAt = Date.now();
      K.details = {};
      if (K.openId) loadDetails(K.openId);
    }
  } catch (e) {
    if (token !== loadToken) return;
    K.error = e.message;
  }
  K.loading = false;
  render();
  if (!K.error) openPending();
  if (!prefs.boardId && !K.error) openTeams();
}

function selectBoard(id) {
  closeTeams();
  if (id === prefs.boardId && K.board) return;
  switchBoard(id);
  load();
}

function switchBoard(id) {
  loadToken++; // descarta a busca do quadro anterior
  K.loading = false;
  prefs.boardId = id;
  savePrefs();
  Object.assign(K, { board: null, workflowId: null, filter: { ...NO_FILTER }, expanded: new Set(), openId: null, details: {}, drafts: {}, loadedAt: 0 });
}

async function loadDetails(id) {
  const details = (K.details[id] = {});
  renderDetails();
  try {
    details.data = await bm.kanbanCard(id);
  } catch (e) {
    details.error = e.message;
  }
  if (K.details[id] === details && K.openId === id) renderDetails();
}

// ---------- consultas ao estado ----------

const nameOf = (list, idKey, id) => list?.find((x) => x[idKey] === id)?.name;
const typeName = (id) => (id && nameOf(K.directory?.types, "type_id", id)) || "";
const workspaceName = (id) => nameOf(K.directory?.workspaces, "workspace_id", id) || "Outros times";

function personName(id) {
  if (!id) return "Sem responsável";
  return nameOf(K.directory?.users, "user_id", id) || (id === K.user?.user_id ? K.user.realname : `Pessoa ${id}`);
}

const workflow = () => K.board?.workflows.find((w) => w.workflow_id === K.workflowId);
const isFiltering = () => Object.values(K.filter).some(Boolean);

/** Sem escolha do usuário: raias do quadro, quando ele tem mais de uma. */
const groupBy = () => prefs.group[prefs.boardId] ?? (workflow()?.lanes.length > 1 ? "lane" : "none");

function collapsedColumns() {
  const saved = prefs.collapsed[K.workflowId];
  return new Set(saved || workflow().columns.filter((c) => c.section === SECTION_ARCHIVE).map((c) => c.column_id));
}

function workflowCards() {
  const ids = new Set(workflow().columns.map((c) => c.column_id));
  return K.board.cards.filter((c) => ids.has(c.column_id));
}

const draftOf = (id) => (K.drafts[id] ??= { comment: "", subtask: "", sending: "" });

function people() {
  const onBoard = new Set(K.board.cards.map((c) => c.owner_user_id).filter(Boolean));
  const ids = new Set([...onBoard, ...(K.directory?.users || []).map((u) => u.user_id)]);
  if (K.user) ids.add(K.user.user_id);
  return [...ids].map((id) => ({ id, name: personName(id), onBoard: onBoard.has(id) })).sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
}

const viewContext = () => ({
  timerCardId: getTimer()?.card.card_id,
  columns: workflow().columns, allCards: workflowCards(), limitBySize: K.board.limit_by_size,
  collapsed: collapsedColumns(), expanded: K.expanded, openId: K.openId, filtering: isFiltering(), typeName, personName, pullsOf,
});

// ---------- renderização ----------

function render() {
  const current = K.boards.find((b) => b.board_id === prefs.boardId);
  $("#kb-team-name").textContent = current?.name || K.board?.name || "Escolha um time";
  $("#kb-team").disabled = !K.boards.length;
  $("#kb-refresh").disabled = K.loading || !prefs.boardId;
  $("#kb-updated").textContent = K.loading ? "Atualizando…" : K.board && K.loadedAt ? `Atualizado às ${new Date(K.loadedAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}` : "";
  $("#kb-new").hidden = !workflow();
  $("#kb-filters").hidden = !workflow();
  if (workflow()) renderFilters();
  renderBoard();
  renderDetails();
}

function stateHtml() {
  if (!getApiKey()) return `<div class="empty-state">${icon("settings")}<p>Configure sua API Key do Businessmap para ver os quadros.</p><button type="button" class="btn btn-primary" data-kb-act="settings">Abrir configurações</button></div>`;
  if (K.error && !K.board) return `<div class="list-state is-error">${esc(K.error)} <button type="button" class="btn btn-secondary btn-sm" data-kb-act="refresh">Tentar de novo</button></div>`;
  if (K.loading && !K.board) return `<div class="list-state"><span class="spinner spinner-sm"></span> Buscando o quadro no Businessmap…</div>`;
  if (!K.board) return `<div class="empty-state">${icon("list")}<p>Escolha o time para ver o quadro.</p><button type="button" class="btn btn-primary" data-kb-act="teams">Escolher time</button></div>`;
  return `<div class="empty-state">${icon("list")}<p>Este quadro não tem um fluxo de colunas para exibir.</p></div>`;
}

function renderBoard() {
  if (isDragging()) { // redesenhar agora tiraria o card da mão; o fim do arraste redesenha
    renderPending = true;
    return;
  }
  const el = $("#kb-board");
  $("#kb-notice").innerHTML = [
    K.error && K.board ? `Não foi possível atualizar: ${esc(K.error)} O quadro abaixo é o da última busca.` : "",
    esc(pullsNotice()),
    K.board?.truncated ? "Este quadro tem cards demais: só os 3.000 primeiros foram carregados, então as contagens estão incompletas." : "",
  ].filter(Boolean).map((t) => `<p>${t}</p>`).join("");
  if (!getApiKey() || !workflow()) {
    el.innerHTML = stateHtml();
    return;
  }
  renderPending = false;
  const { scrollLeft, scrollTop } = el;
  const focused = document.activeElement?.dataset?.kbCard;
  const cards = filterCards(workflowCards(), workflow().columns, K.filter);
  const lanes = buildLanes(cards, groupBy(), { lanes: workflow().lanes, personName, me: K.user?.user_id });
  el.innerHTML = lanes.length ? boardHtml(lanes, viewContext()) : `<div class="empty-state">${icon("search")}<p>Nenhum card com estes filtros.</p></div>`;
  Object.assign(el, { scrollLeft, scrollTop });
  if (focused) $(`[data-kb-card="${focused}"]`, el)?.focus({ preventScroll: true });
}

function renderFilters() {
  const cards = workflowCards();
  const me = K.user?.user_id;
  const count = new Map();
  for (const c of cards) if (c.owner_user_id) count.set(c.owner_user_id, (count.get(c.owner_user_id) || 0) + 1);
  const people = [...count.keys()].sort((a, b) => (b === me) - (a === me) || count.get(b) - count.get(a));
  const f = K.filter;

  $("#kb-people").innerHTML = people.slice(0, MAX_AVATARS).map((id) =>
    `<button type="button" data-kb-person="${id}" class="${f.person === id ? "is-active" : ""}" aria-pressed="${f.person === id}" aria-label="Filtrar por ${esc(personName(id))}">${avatarHtml(id, personName(id))}</button>`).join("");
  const more = $("#kb-person");
  more.hidden = people.length <= MAX_AVATARS;
  more.innerHTML = optionsHtml([["", "Todas as pessoas"], ...people.map((id) => [id, personName(id)]).sort((a, b) => a[1].localeCompare(b[1], "pt-BR"))], f.person);

  const types = [...new Set(cards.map((c) => c.type_id))].filter((id) => typeName(id));
  $("#kb-type").hidden = types.length < 2;
  $("#kb-type").innerHTML = optionsHtml([["", "Todos os tipos"], ...types.map((id) => [id, typeName(id)])], f.type);

  $("#kb-workflow").hidden = K.board.workflows.length < 2;
  $("#kb-workflow").innerHTML = optionsHtml(K.board.workflows.map((w) => [w.workflow_id, w.name]), K.workflowId);

  $("#kb-group").innerHTML = optionsHtml([["none", "Sem agrupamento"],
    ...(workflow().lanes.length > 1 ? [["lane", "Raias do quadro"]] : []),
    ["person", "Raias por pessoa"], ["priority", "Raias por prioridade"]], groupBy());

  if ($("#kb-q").value !== f.q) $("#kb-q").value = f.q;
  const toggle = (act, on) => { const b = $(`[data-kb-act="${act}"]`, $("#kb-filters")); b.classList.toggle("is-active", on); b.setAttribute("aria-pressed", on); };
  toggle("mine", Boolean(me) && f.person === me);
  toggle("blocked", f.only === "blocked");
  toggle("stale", f.only === "stale");
  $('[data-kb-act="clear"]').hidden = !isFiltering();
}

function renderDetails() {
  const el = $("#kb-details");
  const card = K.openId && workflow() ? workflowCards().find((c) => c.card_id === K.openId) : null;
  el.hidden = !card;
  if (!card) {
    el.innerHTML = "";
    return;
  }
  const column = workflow().columns.find((c) => c.column_id === card.column_id);
  // O painel é refeito a cada mudança: devolve o foco e o cursor a quem estava digitando.
  const active = el.contains(document.activeElement) ? document.activeElement : null;
  const { id, selectionStart, selectionEnd } = active || {};
  el.innerHTML = detailsHtml(card, column, K.details[card.card_id] || {}, draftOf(card.card_id), { ...viewContext(), people: people() });
  const again = id && document.getElementById(id);
  if (!again) return;
  again.focus({ preventScroll: true });
  if (typeof selectionStart === "number") again.setSelectionRange(selectionStart, selectionEnd);
}

// ---------- movimentação ----------

const findCard = (id) => K.board?.cards.find((c) => c.card_id === id);
const findColumn = (id) => workflow().columns.find((c) => c.column_id === id);

function canDrop(cardId, cell) {
  return Boolean(cell && workflow() && findCard(cardId));
}

function dropCard(cardId, cell, followingIds) {
  const card = findCard(cardId);
  // Coluna recolhida não tem raia: o card mantém a que tinha.
  const { lane_id, changes } = laneTarget(card, groupBy(), cell.kbLane);
  requestMove(cardId, { column_id: Number(cell.kbCell), lane_id }, followingIds, changes);
}

/** Confere critérios de saída e limites, pergunta o que for preciso e move. */
async function requestMove(cardId, target, followingIds = [], changes = {}) {
  const board = K.board;
  const card = findCard(cardId);
  const from = placeOf(board.cards, card);
  const sameCell = from.column_id === target.column_id && from.lane_id === target.lane_id;
  const autoOrdered = isAutoOrdered(findColumn(target.column_id), target.lane_id);
  const place = { ...target, position: dropPosition(board.cards, card, target, followingIds) };
  const onlyPosition = sameCell && !Object.keys(changes).length;
  if (onlyPosition && place.position === from.position) return;
  if (onlyPosition && autoOrdered) {
    toast("Esta coluna é ordenada automaticamente pelo Businessmap.", "info");
    return;
  }

  const criteria = pendingCriteria(card, place, workflow().columns);
  if (criteria.length) {
    const ok = await confirmDialog({
      title: "Critérios de saída pendentes",
      message: `Antes de sair de <strong>${esc(findColumn(card.column_id).name)}</strong>, falta:<ul>${criteria.map((c) => `<li>${esc(c)}</li>`).join("")}</ul>`,
      confirmLabel: "Mover mesmo assim",
    });
    if (!ok) return renderDetails();
  }
  const over = overLimit(card, place);
  let reason = null;
  if (over.length && board.exceeding_policy === EXCEEDING.NEEDS_REASON) {
    reason = await askReason(over);
    if (!reason) return renderDetails();
  }
  // Durante as perguntas o quadro pode ter sido trocado ou atualizado.
  if (K.board !== board || findCard(cardId) !== card) {
    toast("O quadro mudou enquanto você respondia. Mova o card de novo.", "warn");
    return;
  }
  commitMove(card, from, place, { reason, over, autoOrdered, changes });
}

const overLimit = (card, place) => exceededLimits(K.board.cards.includes(card) ? K.board.cards : [...K.board.cards, card], card, place, { columns: workflow().columns, lanes: workflow().lanes, bySize: K.board.limit_by_size });

/** Se a recusa veio de uma regra do quadro, busca as condições e as explica; senão, devolve a mensagem original. */
async function explainRefusal(error, boardId, { from, to }) {
  const kind = refusedBy(error.message);
  if (!kind) return error.message;
  const rules = await bm.boardRules(boardId, kind).catch(() => []);
  return refusalText(kind, rulesFor(rules, kind === "arrival" ? to : from, error.message), { personName, typeName });
}

function askReason(over) {
  const dialog = $("#kb-reason-dialog");
  $("#kb-reason-text").textContent = `${over.map((o) => `${o.name} ficará com ${o.load} de ${o.limit}`).join("; ")}. O time pede um motivo para passar do limite.`;
  $("#kb-reason").value = "";
  dialog.returnValue = "";
  return new Promise((resolve) => {
    dialog.addEventListener("close", () => resolve(dialog.returnValue === "ok" ? $("#kb-reason").value.trim() : ""), { once: true });
    openDialog(dialog);
  });
}

function commitMove(card, from, place, { reason = null, over = [], autoOrdered = false, undoing = false, changes = {} }) {
  const boardId = prefs.boardId;
  const workflow_id = K.workflowId;
  const column = findColumn(place.column_id);
  const sameColumn = from.column_id === place.column_id;
  const before = Object.fromEntries(Object.keys(changes).map((k) => [k, card[k]]));
  K.board.cards = applyMove(K.board.cards, card.card_id, place, { ...changes, ...(sameColumn ? {} : { in_position_since: new Date().toISOString() }) });
  render();

  const run = async () => {
    try {
      await bm.moveCard(card.card_id, {
        from_column_id: from.column_id, from_lane_id: from.lane_id, column_id: place.column_id, lane_id: place.lane_id,
        position: autoOrdered ? null : place.position, exceeding_reason: reason, changes,
      });
    } catch (e) {
      explainRefusal(e, boardId, { from: { ...from, workflow_id }, to: { ...place, workflow_id } })
        .then((text) => toast(`${cardRef(card)} não foi movido. ${text}`, "error", refusedBy(e.message) ? RULE_MS : UNDO_MS));
      if (prefs.boardId !== boardId || !K.board) return;
      K.board.cards = applyMove(K.board.cards, card.card_id, from, { ...before, in_position_since: card.in_position_since });
      render();
      if (e.status !== 429) reloadAfterQueue();
      return;
    }
    if (undoing) toast(`${cardRef(card)} voltou para o lugar anterior.`, "success");
    else if (prefs.boardId === boardId) announce(card, column, from, place, { over, changes, before });
  };
  save(run).catch((e) => console.error(e));
}

/** A falha pode vir de uma mudança feita por outra pessoa: busca o estado real. */
function reloadAfterQueue() {
  setTimeout(load, 0);
}

function announce(card, column, from, place, { over, changes, before }) {
  const open = card.total_subtasks - card.finished_subtasks;
  const notes = [
    column.section >= SECTION_DONE && open > 0 ? `com ${open} ${open === 1 ? "subtarefa" : "subtarefas"} em aberto` : "",
    over.length ? "acima do limite" : "",
  ].filter(Boolean).join(" e ");
  const moved = from.column_id === place.column_id ? "" : ` movido para ${column.name}`;
  const changed = [
    "owner_user_id" in changes ? `responsável: ${changes.owner_user_id ? personName(changes.owner_user_id) : "ninguém"}` : "",
    "priority" in changes ? `prioridade: ${PRIORITIES[changes.priority].toLowerCase()}` : "",
  ].filter(Boolean).join(", ");
  const text = `${cardRef(card)}${moved || (changed ? "" : " reposicionado")}${changed ? ` (${changed})` : ""}`;
  toast(`${text}${notes ? `, ${notes}` : ""}.`, notes ? "warn" : "success", UNDO_MS, { label: "Desfazer", onClick: () => undoMove(card, from, place, before) });
}

function undoMove(original, from, place, before) {
  const card = findCard(original.card_id);
  if (!card || !workflow() || card.column_id !== place.column_id || card.lane_id !== place.lane_id) {
    toast("Não dá para desfazer: o card já mudou de lugar ou o quadro foi trocado.", "warn");
    return;
  }
  const needsReason = K.board.exceeding_policy === EXCEEDING.NEEDS_REASON && overLimit(card, from).length > 0;
  commitMove(card, placeOf(K.board.cards, card), from, {
    reason: needsReason ? UNDO_REASON : null, autoOrdered: isAutoOrdered(findColumn(from.column_id), from.lane_id), undoing: true, changes: before,
  });
}

function moveByKeyboard(cardId, step) {
  const { columns } = workflow();
  const card = findCard(cardId);
  const next = columns[columns.findIndex((c) => c.column_id === card.column_id) + step];
  if (next) requestMove(cardId, { column_id: next.column_id, lane_id: card.lane_id });
}

// ---------- novo card ----------

function newCard() {
  if (!workflow()) return;
  const boardId = prefs.boardId;
  const workflow_id = K.workflowId;
  openNewCardDialog({
    columns: workflow().columns, lanes: workflow().lanes, types: K.directory?.types || [], people: people(), me: K.user?.user_id,
    parents: K.board.cards.filter((c) => !workflow().columns.some((x) => x.column_id === c.column_id)), // cards dos outros fluxos
    personName,
    boardName: (id) => (id === boardId ? "" : K.boards.find((b) => b.board_id === id)?.name || ""),
    async onSubmit(fields) {
      const place = { column_id: fields.column_id, lane_id: fields.lane_id };
      let reason = null;
      if (K.board.exceeding_policy === EXCEEDING.NEEDS_REASON) {
        const over = overLimit({ column_id: null, lane_id: null, size: null }, place);
        if (over.length && !(reason = await askReason(over))) return false;
      }
      let card;
      try {
        card = await save(() => bm.createCard({ ...fields, exceeding_reason: reason }));
      } catch (e) {
        throw new Error(await explainRefusal(e, boardId, { to: { ...place, workflow_id } }));
      }
      if (prefs.boardId === boardId && K.board) {
        K.board.cards = applyMove([...K.board.cards.filter((c) => c.card_id !== card.card_id), card], card.card_id, { ...place, position: card.position });
        render();
      }
      toast(`${cardRef(card)} criado.`, "success", UNDO_MS, { label: "Abrir", onClick: () => findCard(card.card_id) && openCard(card.card_id) });
      return true;
    },
  });
}

// ---------- ações ----------

const openCardInfo = () => {
  const card = findCard(K.openId);
  return { card_id: card.card_id, board_id: prefs.boardId, ref: cardRef(card), title: card.title };
};

function openCard(id) {
  K.openId = id;
  renderBoard();
  if (K.details[id]?.data) renderDetails();
  else loadDetails(id);
  $("#kb-details").scrollTop = 0;
}

function closeCard() {
  const id = K.openId;
  K.openId = null;
  renderBoard();
  renderDetails();
  $(`[data-kb-card="${id}"]`)?.focus({ preventScroll: true });
}

function renderTeams() {
  const q = normalizeLabel($("#kb-team-q").value);
  const found = K.boards.filter((b) => normalizeLabel(`${b.name} ${workspaceName(b.workspace_id)}`).includes(q));
  $("#kb-team-list").innerHTML = teamListHtml(found, workspaceName, prefs.boardId);
}

function openTeams() {
  if (!K.boards.length || $("#view-kanban").hidden || !isBoardMode()) return;
  $("#kb-team-q").value = "";
  renderTeams();
  $("#kb-teams").hidden = false;
  $("#kb-team").setAttribute("aria-expanded", "true");
  $("#kb-team-q").focus();
}

function closeTeams() {
  $("#kb-teams").hidden = true;
  $("#kb-team").setAttribute("aria-expanded", "false");
}

function toggleColumn(id) {
  const set = collapsedColumns();
  if (!set.delete(id)) set.add(id);
  prefs.collapsed[K.workflowId] = [...set];
  savePrefs();
  renderBoard();
  $(`[data-kb-collapse="${id}"]`)?.focus({ preventScroll: true });
}

function setFilter(change) {
  Object.assign(K.filter, change);
  renderFilters();
  renderBoard();
}

const ACTIONS = {
  settings: () => hooks.needKey?.(),
  refresh: () => {
    loadPulls(refreshKanban, { force: true });
    load();
  },
  teams: () => ($("#kb-teams").hidden ? openTeams() : closeTeams()),
  mine: () => setFilter({ person: K.filter.person === K.user?.user_id ? null : K.user?.user_id }),
  blocked: () => setFilter({ only: K.filter.only === "blocked" ? "" : "blocked" }),
  stale: () => setFilter({ only: K.filter.only === "stale" ? "" : "stale" }),
  clear: () => setFilter(NO_FILTER),
  close: closeCard,
  "retry-card": () => loadDetails(K.openId),
  new: newCard,
  log: () => openLogDialog(openCardInfo()),
  "timer-start": () => startTimerFor(openCardInfo()),
  "timer-stop": stopAndLog,
  block: () => cardActions.block(K.openId),
  unblock: () => cardActions.unblock(K.openId),
};

function onClick(e) {
  const removed = e.target.closest("#kb-details [data-co-owner-remove]");
  if (removed) return cardActions.setCoOwner(K.openId, Number(removed.dataset.coOwnerRemove), false);
  const mode = e.target.closest("[data-kb-mode]")?.dataset.kbMode;
  if (mode) return setMode(mode);
  const el = e.target.closest("[data-kb-act], [data-kb-card], [data-kb-board], [data-kb-person], [data-kb-collapse], [data-kb-more]");
  if (!el) return;
  const d = el.dataset;
  if (d.kbAct) ACTIONS[d.kbAct]();
  else if (d.kbCard) openCard(Number(d.kbCard));
  else if (d.kbBoard) selectBoard(Number(d.kbBoard));
  else if (d.kbPerson) setFilter({ person: K.filter.person === Number(d.kbPerson) ? null : Number(d.kbPerson) });
  else if (d.kbCollapse) toggleColumn(Number(d.kbCollapse));
  else if (d.kbMore) {
    K.expanded.add(d.kbMore);
    renderBoard();
  }
}

function onKeydown(e) {
  if ($("#view-kanban").hidden || !isBoardMode() || document.querySelector("dialog[open]")) return;
  if (e.key === "Escape") {
    if (!$("#kb-teams").hidden) {
      closeTeams();
      $("#kb-team").focus();
    } else if (K.openId) closeCard();
    return;
  }
  const focusedCard = e.target.closest("[data-kb-card]");
  if (focusedCard && e.shiftKey && (e.key === "ArrowRight" || e.key === "ArrowLeft")) {
    e.preventDefault();
    moveByKeyboard(Number(focusedCard.dataset.kbCard), e.key === "ArrowRight" ? 1 : -1);
    return;
  }
  const typing = e.target.closest("input, select, textarea");
  if (typing) {
    if (e.key === "Enter" && e.ctrlKey && e.target.id === "kb-new-comment") cardActions.addComment(K.openId);
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey || !workflow()) return;
  if (e.key === "/") {
    e.preventDefault();
    $("#kb-q").focus();
  } else if (e.key === "c") {
    e.preventDefault();
    newCard();
  }
}

function onDetailsChange(e) {
  const { id, value, dataset } = e.target;
  if (dataset.kbSubtask) cardActions.finishSubtask(K.openId, Number(dataset.kbSubtask), e.target.checked);
  else if (id === "kb-move") requestMove(K.openId, { column_id: Number(value), lane_id: findCard(K.openId).lane_id });
  else if (id === "kb-owner") cardActions.setField(K.openId, "owner_user_id", Number(value) || null);
  else if (id === "kb-co-owner" && value) cardActions.setCoOwner(K.openId, Number(value), true);
  else if (id === "kb-priority") cardActions.setField(K.openId, "priority", Number(value));
  // Ao digitar, o campo avisa a cada dígito: só vale uma data completa ou o campo vazio.
  else if (id === "kb-deadline" && e.target.validity.valid) cardActions.setField(K.openId, "deadline", value || null);
}

function bindDetails() {
  const el = $("#kb-details");
  el.addEventListener("change", onDetailsChange);
  el.addEventListener("input", (e) => {
    if (e.target.dataset.kbDraft) draftOf(K.openId)[e.target.dataset.kbDraft] = e.target.value;
  });
  el.addEventListener("submit", (e) => {
    e.preventDefault();
    if (e.target.dataset.kbForm === "subtask") cardActions.addSubtask(K.openId);
    else cardActions.addComment(K.openId);
  });
}

function bind() {
  $("#view-kanban").addEventListener("click", onClick);
  document.addEventListener("keydown", onKeydown);
  initDrag($("#kb-board"), {
    canDrop,
    onDrop: dropCard,
    onEnd: () => {
      if (renderPending) renderBoard();
    },
  });
  bindDetails();
  initBlockDialog();
  initNewCardDialog();
  document.addEventListener("click", (e) => {
    if (!e.target.closest("#kb-teams, #kb-team, [data-kb-act='teams']")) closeTeams();
  });
  $("#kb-team-q").addEventListener("input", renderTeams);
  $("#kb-q").addEventListener("input", (e) => setFilter({ q: e.target.value }));
  $("#kb-person").addEventListener("change", (e) => setFilter({ person: Number(e.target.value) || null }));
  $("#kb-type").addEventListener("change", (e) => setFilter({ type: Number(e.target.value) || null }));
  $("#kb-workflow").addEventListener("change", (e) => {
    K.workflowId = Number(e.target.value);
    K.openId = null;
    K.filter = { ...NO_FILTER };
    render();
  });
  $("#kb-group").addEventListener("change", (e) => {
    prefs.group[prefs.boardId] = e.target.value;
    savePrefs();
    renderBoard();
  });
}
