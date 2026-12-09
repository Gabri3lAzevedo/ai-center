/**
 * Motor de Reordenação Fluida (Pointer Events + FLIP + Auto-Scroll)
 * - Arrasto suave sem ghost nativo do browser
 * - Auto-scroll automático junto às margens superior/inferior + suporte a roda do rato/trackpad
 * - Animação FLIP em tempo real: ao passar sobre outra caixa, os cartões deslizam suavemente
 * - Animação de assentamento ao largar + cancelamento limpo com Esc
 */

const DRAG_THRESHOLD = 7;
const EDGE_ZONE = 115;
const MAX_SCROLL_SPEED = 22;
const SWAP_COOLDOWN_MS = 135;
const SHORTCUT_KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"];

let lastDragEndTs = 0;

export function wasRecentlyDragged() {
  return Date.now() - lastDragEndTs < 260;
}

export function attachGridDragReorder(grid, { liveShortcuts = false, onCommitOrder }) {
  if (!grid) return;

  let session = null;
  let rafId = null;
  let lastSwapTs = 0;
  const cleanupTimers = new WeakMap();

  function cancelSession(restoreOriginal = false) {
    if (!session) return;
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }

    const s = session;
    session = null;

    window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("pointerup", onPointerUp);
    window.removeEventListener("pointercancel", onPointerCancel);
    window.removeEventListener("scroll", onWindowScroll, true);
    window.removeEventListener("keydown", onKeyDown);

    if (!s.active) return;

    document.body.classList.remove("is-reordering-tools");

    if (restoreOriginal) {
      // Repõe a ordem inicial antes de animar de volta
      const byId = new Map(Array.from(grid.children).map((el) => [el.dataset.toolId, el]));
      s.initialOrder.forEach((id) => {
        const node = byId.get(id);
        if (node) grid.appendChild(node);
      });
      if (liveShortcuts) refreshLiveShortcutBadges(grid, s.ghost, s.card);
    }

    const targetRect = s.card.getBoundingClientRect();
    const ghost = s.ghost;
    ghost.classList.remove("is-lifted");
    ghost.classList.add("is-settling");
    ghost.style.transform = `translate3d(${targetRect.left}px, ${targetRect.top}px, 0) scale(1)`;

    const finalize = () => {
      ghost.remove();
      s.card.classList.remove("tool-card-placeholder");
      lastDragEndTs = Date.now();

      if (!restoreOriginal) {
        const finalOrder = Array.from(grid.children)
          .map((el) => el.dataset.toolId)
          .filter(Boolean);
        const changed =
          finalOrder.length === s.initialOrder.length &&
          finalOrder.some((id, idx) => id !== s.initialOrder[idx]);
        if (changed && typeof onCommitOrder === "function") {
          onCommitOrder(finalOrder);
        }
      }
    };

    setTimeout(finalize, 200);
  }

  function refreshLiveShortcutBadges(container, ghostEl, placeholderCard) {
    const cards = Array.from(container.children);
    cards.forEach((el, idx) => {
      const key = idx < SHORTCUT_KEYS.length ? SHORTCUT_KEYS[idx] : "";
      updateCardShortcutBadge(el, key);
      if (el === placeholderCard && ghostEl) {
        updateCardShortcutBadge(ghostEl, key);
      }
    });
  }

  function updateCardShortcutBadge(cardEl, key) {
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
      void kbd.offsetWidth;
      kbd.classList.add("kbd-pop");
    }
  }

  function flipMovePlaceholder(placeholder, targetCard) {
    const children = Array.from(grid.children);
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
      // Force single layout reflow for batch FLIP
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

    const children = Array.from(grid.children);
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
      rafId = null;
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

    rafId = requestAnimationFrame(autoScrollLoop);
  }

  function activateDrag(e) {
    const s = session;
    const rect = s.card.getBoundingClientRect();
    s.active = true;
    s.offsetX = s.startX - rect.left;
    s.offsetY = s.startY - rect.top;
    s.initialOrder = Array.from(grid.children)
      .map((el) => el.dataset.toolId)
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

    rafId = requestAnimationFrame(autoScrollLoop);
  }

  function onPointerMove(e) {
    if (!session || e.pointerId !== session.pointerId) return;
    session.lastClientX = e.clientX;
    session.lastClientY = e.clientY;

    if (!session.active) {
      const dist = Math.hypot(e.clientX - session.startX, e.clientY - session.startY);
      if (dist < DRAG_THRESHOLD) return;
      activateDrag(e);
    }

    e.preventDefault();
    const x = e.clientX - session.offsetX;
    const y = e.clientY - session.offsetY;
    session.ghost.style.transform = `translate3d(${x}px, ${y}px, 0) scale(1.03)`;
    checkSwapAtPoint(e.clientX, e.clientY);
  }

  function onWindowScroll() {
    if (session && session.active) {
      checkSwapAtPoint(session.lastClientX, session.lastClientY);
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

  grid.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    if (e.target.closest("button, input, label, a, select, textarea")) return;
    const card = e.target.closest(".tool-card");
    if (!card || !grid.contains(card)) return;

    session = {
      card,
      toolId: card.dataset.toolId,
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
  });
}
