/**
 * Motor de Reordenação Fluida (Pointer Events + FLIP + Auto-Scroll + rAF Batching)
 * - Agrupa pointermove em requestAnimationFrame (evita thrashing em ratos 1000Hz)
 * - Elimina múltiplos reflows síncronos em loop ao atualizar badges 1–0
 * - Bloqueia novo drag durante o assentamento (200ms) e expõe cleanup() para desmontagem segura
 */

import { TOP_SHORTCUT_KEYS } from "./utils.js";

const DRAG_THRESHOLD = 7;
const EDGE_ZONE = 115;
const MAX_SCROLL_SPEED = 22;
const SWAP_COOLDOWN_MS = 135;

let lastDragEndTs = 0;
let globalSettling = false;
let activeDragOwner = null;

export function wasRecentlyDragged() {
  return Date.now() - lastDragEndTs < 260;
}

export function attachGridDragReorder(
  grid,
  {
    cardSelector = ".tool-card",
    idKey = "toolId",
    ignoreSelector = "button, input, label, a:not(.tool-banner), select, textarea",
    liveShortcuts = false,
    onCommitOrder,
  }
) {
  if (!grid) return () => {};

  let session = null;
  let scrollRafId = null;
  let moveRafId = null;
  let settleTimerId = null;
  let isSettling = false;
  let lastSwapTs = 0;
  const ownerToken = Symbol("dragInstance");
  const cleanupTimers = new WeakMap();

  function getScopedCards() {
    return Array.from(grid.children).filter((el) => el.matches(cardSelector));
  }

  function detachWindowListeners() {
    window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("pointerup", onPointerUp);
    window.removeEventListener("pointercancel", onPointerCancel);
    window.removeEventListener("scroll", onWindowScroll, true);
    window.removeEventListener("keydown", onKeyDown);
  }

  function stopLoops() {
    if (scrollRafId !== null) {
      cancelAnimationFrame(scrollRafId);
      scrollRafId = null;
    }
    if (moveRafId !== null) {
      cancelAnimationFrame(moveRafId);
      moveRafId = null;
    }
  }

  function cancelSession(restoreOriginal = false, immediate = false) {
    if (!session) return;
    stopLoops();
    detachWindowListeners();

    const s = session;
    session = null;

    if (!s.active) {
      if (activeDragOwner === ownerToken) activeDragOwner = null;
      return;
    }

    document.body.classList.remove("is-reordering-tools");

    if (restoreOriginal && grid.isConnected) {
      const scoped = getScopedCards();
      const anchor = scoped.length ? scoped[scoped.length - 1].nextSibling : null;
      const byId = new Map(scoped.map((el) => [el.dataset[idKey], el]));
      s.initialOrder.forEach((id) => {
        const node = byId.get(id);
        if (node) grid.insertBefore(node, anchor);
      });
      if (liveShortcuts) refreshLiveShortcutBadges(grid, s.ghost, s.card);
    }

    const ghost = s.ghost;
    if (immediate || !grid.isConnected) {
      if (ghost) ghost.remove();
      s.card.classList.remove("tool-card-placeholder");
      isSettling = false;
      if (activeDragOwner === ownerToken) {
        globalSettling = false;
        activeDragOwner = null;
      }
      return;
    }

    isSettling = true;
    globalSettling = true;
    const targetRect = s.card.getBoundingClientRect();
    ghost.classList.remove("is-lifted");
    ghost.classList.add("is-settling");
    ghost.style.transform = `translate3d(${targetRect.left}px, ${targetRect.top}px, 0) scale(1)`;

    settleTimerId = setTimeout(() => {
      settleTimerId = null;
      isSettling = false;
      if (activeDragOwner === ownerToken) {
        globalSettling = false;
        activeDragOwner = null;
      }
      ghost.remove();
      s.card.classList.remove("tool-card-placeholder");
      lastDragEndTs = Date.now();

      if (!restoreOriginal && grid.isConnected) {
        const finalOrder = getScopedCards()
          .map((el) => el.dataset[idKey])
          .filter(Boolean);
        const changed =
          finalOrder.length === s.initialOrder.length &&
          finalOrder.some((id, idx) => id !== s.initialOrder[idx]);
        if (changed && typeof onCommitOrder === "function") {
          onCommitOrder(finalOrder);
        }
      }
    }, 200);
  }

  function applyShortcutText(cardEl, key, changedKbds) {
    const topActions = cardEl.querySelector(".tool-top-actions");
    if (!topActions) return;
    let kbd = topActions.querySelector("kbd.shortcut-kbd");
    if (!key) {
      if (kbd) kbd.remove();
      return;
    }
    if (!kbd) {
      kbd = document.createElement("kbd");
      kbd.className = "shortcut-kbd";
      topActions.prepend(kbd);
    }
    if (kbd.textContent !== key) {
      kbd.textContent = key;
      kbd.title = `Atalho de teclado (${key})`;
      kbd.classList.remove("kbd-pop");
      changedKbds.push(kbd);
    }
  }

  function refreshLiveShortcutBadges(container, ghostEl, placeholderCard) {
    const cards = Array.from(container.children).filter((el) => el.matches(cardSelector));
    const changedKbds = [];

    cards.forEach((el, idx) => {
      const key = idx < TOP_SHORTCUT_KEYS.length ? TOP_SHORTCUT_KEYS[idx] : "";
      applyShortcutText(el, key, changedKbds);
      if (el === placeholderCard && ghostEl) {
        applyShortcutText(ghostEl, key, changedKbds);
      }
    });

    if (changedKbds.length) {
      void container.offsetWidth;
      changedKbds.forEach((kbd) => kbd.classList.add("kbd-pop"));
    }
  }

  function flipMovePlaceholder(placeholder, targetCard) {
    const children = getScopedCards();
    const fromIdx = children.indexOf(placeholder);
    const toIdx = children.indexOf(targetCard);
    if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return false;

    const firstRects = new Map();
    children.forEach((el) => {
      if (el !== placeholder) {
        firstRects.set(el, el.getBoundingClientRect());
      }
    });

    if (fromIdx < toIdx) {
      grid.insertBefore(placeholder, targetCard.nextSibling);
    } else {
      grid.insertBefore(placeholder, targetCard);
    }

    const movedEls = [];
    firstRects.forEach((first, el) => {
      const last = el.getBoundingClientRect();
      const dx = first.left - last.left;
      const dy = first.top - last.top;
      if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
        const prevTimer = cleanupTimers.get(el);
        if (prevTimer) clearTimeout(prevTimer);

        el.style.transition = "none";
        el.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
        movedEls.push(el);
      }
    });

    if (movedEls.length) {
      void grid.offsetHeight;
      movedEls.forEach((el) => {
        el.style.transition = "transform 280ms cubic-bezier(0.22, 1, 0.36, 1)";
        el.style.transform = "translate3d(0, 0, 0)";
        const timer = setTimeout(() => {
          el.style.transition = "";
          el.style.transform = "";
          cleanupTimers.delete(el);
        }, 295);
        cleanupTimers.set(el, timer);
      });
    }

    if (liveShortcuts && session) {
      refreshLiveShortcutBadges(grid, session.ghost, placeholder);
    }
    return true;
  }

  function checkSwapAtPoint(clientX, clientY) {
    if (!session || !session.active) return;
    const now = performance.now();
    if (now - lastSwapTs < SWAP_COOLDOWN_MS) return;

    const children = getScopedCards();
    const inset = 8;

    for (const el of children) {
      if (el === session.card) continue;
      const rect = el.getBoundingClientRect();
      if (
        clientX >= rect.left + inset &&
        clientX <= rect.right - inset &&
        clientY >= rect.top + inset &&
        clientY <= rect.bottom - inset
      ) {
        if (flipMovePlaceholder(session.card, el)) {
          lastSwapTs = now;
        }
        break;
      }
    }
  }

  function autoScrollLoop() {
    if (!session || !session.active) {
      scrollRafId = null;
      return;
    }

    const y = session.lastClientY;
    const vh = window.innerHeight;
    let delta = 0;

    if (y < EDGE_ZONE) {
      const ratio = Math.min(1, (EDGE_ZONE - y) / EDGE_ZONE);
      delta = -Math.max(3, Math.round(Math.pow(ratio, 1.45) * MAX_SCROLL_SPEED));
    } else if (y > vh - EDGE_ZONE) {
      const ratio = Math.min(1, (y - (vh - EDGE_ZONE)) / EDGE_ZONE);
      delta = Math.max(3, Math.round(Math.pow(ratio, 1.45) * MAX_SCROLL_SPEED));
    }

    if (delta !== 0) {
      const prevY = window.scrollY;
      window.scrollBy(0, delta);
      if (window.scrollY !== prevY) {
        checkSwapAtPoint(session.lastClientX, session.lastClientY);
      }
    }

    scrollRafId = requestAnimationFrame(autoScrollLoop);
  }

  function activateDrag(e) {
    const s = session;
    const rect = s.card.getBoundingClientRect();
    s.active = true;
    s.offsetX = s.startX - rect.left;
    s.offsetY = s.startY - rect.top;
    s.initialOrder = getScopedCards()
      .map((el) => el.dataset[idKey])
      .filter(Boolean);

    const ghost = s.card.cloneNode(true);
    ghost.classList.remove("selected");
    ghost.classList.add("tool-card-ghost");
    ghost.style.width = `${rect.width}px`;
    ghost.style.height = `${rect.height}px`;
    ghost.style.transform = `translate3d(${e.clientX - s.offsetX}px, ${e.clientY - s.offsetY}px, 0)`;
    document.body.appendChild(ghost);
    s.ghost = ghost;

    requestAnimationFrame(() => {
      if (session && session.ghost === ghost) {
        ghost.classList.add("is-lifted");
      }
    });

    s.card.classList.add("tool-card-placeholder");
    document.body.classList.add("is-reordering-tools");

    scrollRafId = requestAnimationFrame(autoScrollLoop);
  }

  function flushPointerMove() {
    moveRafId = null;
    if (!session || !session.active || !session.ghost) return;
    const x = session.lastClientX - session.offsetX;
    const y = session.lastClientY - session.offsetY;
    session.ghost.style.transform = `translate3d(${x}px, ${y}px, 0) scale(1.03)`;
    checkSwapAtPoint(session.lastClientX, session.lastClientY);
  }

  function onPointerMove(e) {
    if (!session || e.pointerId !== session.pointerId) return;
    if (document.body.classList.contains("is-dragging-idea")) {
      cancelSession(false, true);
      return;
    }
    session.lastClientX = e.clientX;
    session.lastClientY = e.clientY;

    if (!session.active) {
      const dist = Math.hypot(e.clientX - session.startX, e.clientY - session.startY);
      if (dist < DRAG_THRESHOLD) return;
      activateDrag(e);
    }

    e.preventDefault();
    if (moveRafId === null) {
      moveRafId = requestAnimationFrame(flushPointerMove);
    }
  }

  function onWindowScroll() {
    if (session && session.active && moveRafId === null) {
      moveRafId = requestAnimationFrame(flushPointerMove);
    }
  }

  function onPointerUp(e) {
    if (!session || e.pointerId !== session.pointerId) return;
    cancelSession(false);
  }

  function onPointerCancel(e) {
    if (!session || e.pointerId !== session.pointerId) return;
    cancelSession(true);
  }

  function onKeyDown(e) {
    if (e.key === "Escape" && session && session.active) {
      e.preventDefault();
      cancelSession(true);
    }
  }

  function onNativeDragStart() {
    if (session) {
      cancelSession(false, true);
    }
  }

  function onPointerDown(e) {
    if (e.pointerType === "touch") return;
    if (document.body.classList.contains("is-dragging-idea")) return;
    if (isSettling || globalSettling || session || activeDragOwner) return;
    if (e.button !== 0) return;
    if (ignoreSelector && e.target.closest(ignoreSelector)) return;
    const card = e.target.closest(cardSelector);
    if (!card || !grid.contains(card)) return;

    activeDragOwner = ownerToken;
    session = {
      card,
      toolId: card.dataset[idKey],
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      lastClientX: e.clientX,
      lastClientY: e.clientY,
      offsetX: 0,
      offsetY: 0,
      active: false,
      ghost: null,
      initialOrder: [],
    };

    window.addEventListener("pointermove", onPointerMove, { passive: false });
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerCancel);
    window.addEventListener("scroll", onWindowScroll, true);
    window.addEventListener("keydown", onKeyDown);
  }

  grid.addEventListener("pointerdown", onPointerDown);
  grid.addEventListener("dragstart", onNativeDragStart);

  return function cleanup() {
    grid.removeEventListener("pointerdown", onPointerDown);
    grid.removeEventListener("dragstart", onNativeDragStart);
    if (settleTimerId !== null) {
      clearTimeout(settleTimerId);
      settleTimerId = null;
    }
    if (session) {
      cancelSession(false, true);
    }
    if (activeDragOwner === ownerToken) {
      document.querySelectorAll(".tool-card-ghost").forEach((el) => el.remove());
      document.body.classList.remove("is-reordering-tools");
      globalSettling = false;
      activeDragOwner = null;
    }
    isSettling = false;
  };
}
