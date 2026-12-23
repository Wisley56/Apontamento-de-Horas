/**
 * Arrastar e soltar do Kanban com mouse, caneta ou toque (Pointer Events).
 * No toque, o arraste começa ao segurar o card, para não atrapalhar a rolagem.
 */

const START_DISTANCE = 6;
const TOUCH_HOLD_MS = 300;
const EDGE = 60;
const SCROLL_STEP = 14;

let drag = null;

export const isDragging = () => Boolean(drag?.active);

/**
 * @param {HTMLElement} board elemento rolável com [data-kb-card] dentro de [data-kb-cell]
 * @param {{ canDrop: (cardId:number, cell:DOMStringMap) => boolean,
 *           onDrop: (cardId:number, cell:DOMStringMap, followingIds:number[]) => void,
 *           onEnd: () => void }} hooks
 */
export function initDrag(board, hooks) {
  let swallowClick = false;

  board.addEventListener("pointerdown", (e) => {
    swallowClick = false;
    const el = e.target.closest("[data-kb-card]");
    if (!el || e.button || drag) return;
    const r = el.getBoundingClientRect();
    drag = {
      el, id: Number(el.dataset.kbCard), pointerId: e.pointerId, touch: e.pointerType === "touch", active: false,
      startX: e.clientX, startY: e.clientY, x: e.clientX, y: e.clientY,
      offsetX: e.clientX - r.left, offsetY: e.clientY - r.top, width: r.width,
    };
    if (drag.touch) drag.hold = setTimeout(lift, TOUCH_HOLD_MS);
  });

  document.addEventListener("pointermove", (e) => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    if (!drag.active) {
      if (Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) < START_DISTANCE) return;
      if (drag.touch) return finish(false); // moveu antes de segurar: é rolagem
      lift();
    }
    drag.x = e.clientX;
    drag.y = e.clientY;
    follow();
  });
  document.addEventListener("pointerup", (e) => { if (e.pointerId === drag?.pointerId) finish(true); });
  document.addEventListener("pointercancel", (e) => { if (e.pointerId === drag?.pointerId) finish(false); });
  document.addEventListener("touchmove", (e) => { if (isDragging()) e.preventDefault(); }, { passive: false });
  document.addEventListener("contextmenu", (e) => { if (drag?.touch) e.preventDefault(); });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || !isDragging()) return;
    e.stopPropagation();
    finish(false);
  }, true);
  // O navegador dispara um clique ao soltar; ele não pode abrir o card.
  board.addEventListener("click", (e) => {
    if (!swallowClick) return;
    swallowClick = false;
    e.stopPropagation();
  }, true);

  function lift() {
    const d = drag;
    d.active = true;
    d.ghost = d.el.cloneNode(true);
    d.ghost.removeAttribute("data-kb-card");
    d.ghost.classList.add("kb-ghost");
    d.ghost.style.width = `${d.width}px`;
    d.marker = document.createElement("div");
    d.marker.className = "kb-marker";
    document.body.append(d.ghost);
    document.body.classList.add("is-dragging");
    d.el.classList.add("is-dragged");
    d.scroller = setInterval(autoScroll, 16);
    follow();
  }

  function follow() {
    const d = drag;
    d.ghost.style.left = `${d.x - d.offsetX}px`;
    d.ghost.style.top = `${d.y - d.offsetY}px`;
    const under = document.elementFromPoint(d.x, d.y)?.closest("[data-kb-cell]");
    const cell = under && board.contains(under) && hooks.canDrop(d.id, under.dataset) ? under : null;
    if (cell !== d.cell) {
      d.cell?.classList.remove("is-target");
      cell?.classList.add("is-target");
      d.cell = cell;
    }
    if (!cell) return d.marker.remove();
    const cards = [...cell.querySelectorAll("[data-kb-card]:not(.is-dragged)")];
    const at = cards.findIndex((c) => {
      const r = c.getBoundingClientRect();
      return d.y < r.top + r.height / 2;
    });
    d.following = at < 0 ? [] : cards.slice(at).map((c) => Number(c.dataset.kbCard));
    const last = [...cell.querySelectorAll("[data-kb-card]")].at(-1);
    if (at >= 0) cards[at].before(d.marker);
    else if (last) last.after(d.marker);
    else cell.prepend(d.marker);
  }

  function autoScroll() {
    const r = board.getBoundingClientRect();
    const { x, y } = drag;
    const { scrollLeft, scrollTop } = board;
    if (x > r.right - EDGE) board.scrollLeft += SCROLL_STEP;
    else if (x < r.left + EDGE) board.scrollLeft -= SCROLL_STEP;
    if (y > r.bottom - EDGE) board.scrollTop += SCROLL_STEP;
    else if (y < r.top + EDGE) board.scrollTop -= SCROLL_STEP;
    if (board.scrollLeft !== scrollLeft || board.scrollTop !== scrollTop) follow();
  }

  function finish(drop) {
    const d = drag;
    drag = null;
    clearTimeout(d.hold);
    if (!d.active) return;
    clearInterval(d.scroller);
    swallowClick = true;
    setTimeout(() => { swallowClick = false; }, 50);
    d.ghost.remove();
    d.marker.remove();
    d.el.classList.remove("is-dragged");
    d.cell?.classList.remove("is-target");
    document.body.classList.remove("is-dragging");
    if (drop && d.cell) hooks.onDrop(d.id, d.cell.dataset, d.following);
    hooks.onEnd();
  }
}
