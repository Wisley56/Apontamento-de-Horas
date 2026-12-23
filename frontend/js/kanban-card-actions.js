/**
 * Gravações feitas pelo painel do card: campos, subtarefas, comentários e bloqueio.
 * O estado do quadro fica em kanban.js, acessado por `host`:
 *   card(id), details(id), patchCard(id, mudanças), redraw(), isOpen(id), save(gravação), draft(id), personName(id), board()
 */

import { bm } from "./api.js";
import { toast } from "./ui.js";
import { isoToBr } from "./hours.js";
import { PRIORITIES, cardRef } from "./kanban-board.js";
import { openBlockDialog } from "./kanban-block-dialog.js";

const UNDO_MS = 8000;
const fieldValue = (card, field) => (field === "deadline" ? card.deadline?.slice(0, 10) || null : card[field] || null);

export function createCardActions(host) {
  const describe = {
    owner_user_id: (v) => (v ? `agora é de ${host.personName(v)}` : "ficou sem responsável"),
    priority: (v) => `agora tem prioridade ${PRIORITIES[v].toLowerCase()}`,
    deadline: (v) => (v ? `agora tem prazo em ${isoToBr(v)}` : "ficou sem prazo"),
  };

  const failed = (card, what, e) => toast(`${cardRef(card)}: ${what}. ${e.message}`, "error", UNDO_MS);

  async function setField(id, field, value, { undoing = false } = {}) {
    const card = host.card(id);
    if (!card) return;
    const before = fieldValue(card, field);
    if (before === value) return;
    host.patchCard(id, { [field]: value });
    try {
      await host.save(() => bm.updateCard(id, { [field]: value }));
      const undo = { label: "Desfazer", onClick: () => setField(id, field, before, { undoing: true }) };
      toast(`${cardRef(card)} ${describe[field](value)}.`, "success", undoing ? 3500 : UNDO_MS, undoing ? null : undo);
    } catch (e) {
      const now = host.card(id);
      if (now && fieldValue(now, field) === value) host.patchCard(id, { [field]: before });
      failed(card, "a alteração não foi salva", e);
    }
  }

  /** Inclui ou remove uma pessoa sem mexer nas demais, que podem ter mudado no Businessmap. */
  async function setCoOwner(id, userId, on, { undoing = false } = {}) {
    const apply = (included) => {
      const ids = host.card(id)?.co_owner_ids.filter((x) => x !== userId);
      if (ids) host.patchCard(id, { co_owner_ids: included ? [...ids, userId] : ids });
    };
    const card = host.card(id);
    if (!card || card.co_owner_ids.includes(userId) === on) return;
    apply(on);
    try {
      await host.save(() => bm.updateCard(id, { [on ? "co_owner_ids_to_add" : "co_owner_ids_to_remove"]: [userId] }));
      const undo = { label: "Desfazer", onClick: () => setCoOwner(id, userId, !on, { undoing: true }) };
      toast(`${host.personName(userId)} ${on ? "agora é corresponsável por" : "saiu de"} ${cardRef(card)}.`, "success", undoing ? 3500 : UNDO_MS, undoing ? null : undo);
    } catch (e) {
      apply(!on);
      failed(card, "a alteração não foi salva", e);
    }
  }

  function markSubtask(id, subtaskId, finished) {
    const subtask = host.details(id)?.subtasks.find((s) => s.subtask_id === subtaskId);
    const card = host.card(id);
    if (subtask) subtask.finished = finished;
    if (card) host.patchCard(id, { finished_subtasks: Math.max(0, card.finished_subtasks + (finished ? 1 : -1)) });
  }

  async function finishSubtask(id, subtaskId, finished) {
    const card = host.card(id);
    markSubtask(id, subtaskId, finished);
    try {
      await host.save(() => bm.finishSubtask(id, subtaskId, finished));
    } catch (e) {
      markSubtask(id, subtaskId, !finished);
      failed(card, "a subtarefa não foi salva", e);
    }
  }

  /** Envia o rascunho e só o apaga depois de gravado. */
  async function sendDraft(id, field, send, onSaved) {
    const draft = host.draft(id);
    const text = (draft[field] || "").trim();
    const card = host.card(id);
    if (!text || draft.sending) return;
    draft.sending = field;
    host.redraw();
    try {
      const item = await host.save(() => send(id, text));
      draft[field] = "";
      onSaved(item);
    } catch (e) {
      failed(card, field === "comment" ? "o comentário não foi salvo" : "a subtarefa não foi criada", e);
    }
    draft.sending = "";
    host.redraw();
    if (host.isOpen(id)) document.querySelector(`[data-kb-draft="${field}"]`)?.focus();
  }

  const addSubtask = (id) => sendDraft(id, "subtask", bm.addSubtask, (subtask) => {
    const list = host.details(id)?.subtasks;
    if (list && !list.some((s) => s.subtask_id === subtask.subtask_id)) list.push(subtask);
    const card = host.card(id);
    if (card) host.patchCard(id, { total_subtasks: card.total_subtasks + 1 });
  });

  const addComment = (id) => sendDraft(id, "comment", bm.addComment, (comment) => {
    const list = host.details(id)?.comments;
    if (list && !list.some((c) => c.comment_id === comment.comment_id)) list.unshift(comment);
  });

  function block(id) {
    const card = host.card(id);
    const { boardId, allowsGeneric } = host.board();
    openBlockDialog({
      ref: cardRef(card), boardId, allowsGeneric,
      onSubmit: async (comment, reasonId) => {
        await host.save(() => bm.blockCard(id, comment, reasonId));
        host.patchCard(id, { is_blocked: true, block_comment: comment });
        toast(`${cardRef(card)} bloqueado.`, "success");
      },
    });
  }

  async function unblock(id) {
    const card = host.card(id);
    try {
      await host.save(() => bm.unblockCard(id));
      host.patchCard(id, { is_blocked: false, block_comment: "" });
      toast(`${cardRef(card)} desbloqueado.`, "success");
    } catch (e) {
      failed(card, "o card continua bloqueado", e);
    }
  }

  return { setField, setCoOwner, finishSubtask, addSubtask, addComment, block, unblock };
}
