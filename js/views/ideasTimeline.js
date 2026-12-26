/**
 * AI Center v8.6 — Timeline Interativa de Ideias (js/views/ideasTimeline.js)
 * - Fila visual sequencial sem datas (#1 Em Foco -> #2 -> #3 -> ...).
 * - Drag-and-drop bidirecional (Banco de Ideias <-> Timeline + reordenação interna com indicador de encaixe).
 * - Controlo por teclado (Shift+Setas, Enter, Delete) e botões táteis (← / → / ×) para telemóvel.
 */

import { escapeHtml, sanitizeCssColor } from "../utils.js";

export const IDEA_DND_MIME = "application/x-aicenter-idea-id";

let activeDragIdeaId = null;
let activeDragSource = null; // "timeline" | "backlog" | null

function isMobileTimelineLayout() {
  return typeof window !== "undefined" && window.matchMedia && window.matchMedia("(max-width: 899.98px)").matches;
}

function cleanIdeaPreviewText(raw) {
  if (!raw) return "Sem descrição.";
  let txt = String(raw)
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[*_`~#]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!txt) return "Sem descrição.";
  if (txt.length > 140) txt = `${txt.slice(0, 139).trimEnd()}…`;
  return txt;
}

function readDraggedIdeaId(event) {
  if (activeDragIdeaId) return activeDragIdeaId;
  try {
    const custom = event?.dataTransfer?.getData(IDEA_DND_MIME);
    if (custom) return custom.trim();
    const plain = event?.dataTransfer?.getData("text/plain");
    if (plain && plain.startsWith("idea:")) return plain.slice(5).trim();
  } catch {
    // ignora
  }
  return "";
}

function hasIdeaDragPayload(event) {
  if (activeDragIdeaId) return true;
  const types = event?.dataTransfer?.types;
  if (!types) return false;
  return Array.from(types).includes(IDEA_DND_MIME);
}

function clearAllIdeaDragVisuals() {
  if (typeof document === "undefined") return;
  document
    .querySelectorAll(".is-drop-before, .is-drop-after, .is-drop-active, .is-timeline-return-target, .is-dragging")
    .forEach((el) =>
      el.classList.remove("is-drop-before", "is-drop-after", "is-drop-active", "is-timeline-return-target", "is-dragging")
    );
}

function handleGlobalIdeaDragKeyDown(e) {
  if (e.key === "Escape") {
    clearAllIdeaDragVisuals();
    endIdeaDrag();
  }
}

function handleGlobalIdeaDragEnd() {
  clearAllIdeaDragVisuals();
  endIdeaDrag();
}

export function startIdeaDrag(ideaId, source, event) {
  if (!ideaId) return;
  activeDragIdeaId = String(ideaId);
  activeDragSource = source === "timeline" ? "timeline" : "backlog";
  if (event?.dataTransfer) {
    try {
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData(IDEA_DND_MIME, activeDragIdeaId);
      event.dataTransfer.setData("text/plain", `idea:${activeDragIdeaId}`);
    } catch {
      // ignora
    }
  }
  if (typeof document !== "undefined" && document.body) {
    document.body.classList.add("is-dragging-idea");
    document.body.dataset.ideaDragSource = activeDragSource;
  }
  if (typeof window !== "undefined") {
    window.addEventListener("keydown", handleGlobalIdeaDragKeyDown, true);
    window.addEventListener("dragend", handleGlobalIdeaDragEnd, true);
  }
}

export function endIdeaDrag() {
  activeDragIdeaId = null;
  activeDragSource = null;
  clearAllIdeaDragVisuals();
  if (typeof window !== "undefined") {
    window.removeEventListener("keydown", handleGlobalIdeaDragKeyDown, true);
    window.removeEventListener("dragend", handleGlobalIdeaDragEnd, true);
  }
  if (typeof document !== "undefined" && document.body) {
    document.body.classList.remove("is-dragging-idea");
    delete document.body.dataset.ideaDragSource;
  }
}

function clearDropHighlights(container) {
  if (!container) return;
  container
    .querySelectorAll(".is-drop-before, .is-drop-after, .is-drop-active")
    .forEach((el) => el.classList.remove("is-drop-before", "is-drop-after", "is-drop-active"));
}

/**
 * Constrói e devolve a secção completa da Timeline de Execução para "Meus Projetos".
 */
export function renderIdeasTimelineSection({
  timelineIdeas = [],
  backlogCount = 0,
  isFiltered = false,
  handlers = {},
} = {}) {
  const section = document.createElement("section");
  section.className = "projects-section ideas-timeline-section";
  section.setAttribute("aria-label", "Timeline de execução de ideias");

  const count = timelineIdeas.length;
  const hintText = isFiltered
    ? "Limpa a pesquisa para reordenar"
    : count > 0
      ? "Arrasta para reordenar · arrasta para Ideias para retirar"
      : backlogCount > 0
        ? "Arrasta ideias de baixo para definir a tua ordem"
        : "Cria uma ideia para começar a planear a tua sequência";

  section.innerHTML = `
    <div class="projects-section-head">
      <h2 class="projects-section-title">Timeline</h2>
      <span class="projects-section-count">${count}</span>
      <span class="projects-section-hint">${escapeHtml(hintText)}</span>
    </div>
    <div class="ideas-tl-stage${count === 0 ? " is-empty" : ""}" id="ideasTimelineStage"></div>
  `;

  const stage = section.querySelector("#ideasTimelineStage");

  if (count === 0) {
    stage.innerHTML = `
      <div class="ideas-tl-empty-dropzone" data-tl-drop-end="1">
        <div class="ideas-tl-empty-rail" aria-hidden="true">
          <span class="ideas-tl-ghost-node">1</span>
          <span class="ideas-tl-ghost-line"></span>
          <span class="ideas-tl-ghost-node">2</span>
          <span class="ideas-tl-ghost-line"></span>
          <span class="ideas-tl-ghost-node">3</span>
        </div>
        <div class="ideas-tl-empty-copy">
          <strong>${isFiltered ? "Nenhuma ideia na Timeline corresponde ao filtro" : "A tua Timeline está livre"}</strong>
          <span>${isFiltered ? "Limpa a pesquisa para veres toda a sequência." : "Arrasta qualquer ideia do banco abaixo (ou clica em + Timeline) para decidir o que vais fazer primeiro."}</span>
        </div>
      </div>
    `;
  } else {
    const track = document.createElement("div");
    track.className = "ideas-tl-track";
    track.setAttribute("role", "list");

    timelineIdeas.forEach((idea, idx) => {
      const safeColor = sanitizeCssColor(idea.color, "#38bdf8");
      const isFocus = idx === 0;
      const isFirst = idx === 0;
      const isLast = idx === count - 1;
      const tagsHtml = Array.isArray(idea.tags) && idea.tags.length
        ? `<div class="ideas-tl-tags">${idea.tags
            .slice(0, 2)
            .map((t) => `<span class="ideas-tl-tag">${escapeHtml(t)}</span>`)
            .join("")}</div>`
        : "";

      const item = document.createElement("div");
      item.className = `ideas-tl-item${isFocus ? " is-focus" : ""}${isLast ? " is-last" : ""}`;
      item.setAttribute("role", "listitem");
      item.dataset.tlIndex = String(idx);
      item.dataset.ideaId = idea.id;
      item.style.setProperty("--idea-color", safeColor);

      const moveDisabledAttr = (boundDisabled) =>
        isFiltered || boundDisabled ? " disabled" : "";
      const prevTitle = isFiltered ? "Limpa a pesquisa para reordenar" : "Mover para antes (Shift+←)";
      const nextTitle = isFiltered ? "Limpa a pesquisa para reordenar" : "Mover para depois (Shift+→)";
      const pinTitle = idea.pinned ? "Desafixar ideia" : "Fixar ideia";

      item.innerHTML = `
        <div class="ideas-tl-rail-node" aria-hidden="true">
          <span class="ideas-tl-step-dot">${idx + 1}</span>
        </div>
        <article class="ideas-tl-card" draggable="${isFiltered ? "false" : "true"}" tabindex="0" aria-label="Passo ${idx + 1}: ${escapeHtml(idea.title)}">
          <div class="ideas-tl-card-top">
            <span class="ideas-tl-step-badge${isFocus ? " is-focus" : ""}">
              ${isFocus ? "#1 · Em Foco" : `#${idx + 1}`}
            </span>
            <div class="ideas-tl-card-actions">
              <button type="button" class="ideas-tl-icon-btn ideas-tl-pin-btn${idea.pinned ? " is-pinned" : ""}" data-tl-action="pin" title="${pinTitle}" aria-label="${pinTitle}" aria-pressed="${idea.pinned ? "true" : "false"}">
                <svg class="icon"><use href="${idea.pinned ? "#i-star-fill" : "#i-star"}"></use></svg>
              </button>
              <button type="button" class="ideas-tl-icon-btn" data-tl-action="prev" title="${prevTitle}" aria-label="Mover para posição anterior"${moveDisabledAttr(isFirst)}>←</button>
              <button type="button" class="ideas-tl-icon-btn" data-tl-action="next" title="${nextTitle}" aria-label="Mover para posição seguinte"${moveDisabledAttr(isLast)}>→</button>
              <button type="button" class="ideas-tl-icon-btn is-remove" data-tl-action="remove" title="Devolver ao Banco de Ideias" aria-label="Retirar da Timeline">
                <svg class="icon"><use href="#i-close"></use></svg>
              </button>
            </div>
          </div>
          <div class="ideas-tl-card-body" data-tl-action="open">
            <h3 class="ideas-tl-title" title="${escapeHtml(idea.title)}">${escapeHtml(idea.title)}</h3>
            <p class="ideas-tl-desc">${escapeHtml(cleanIdeaPreviewText(idea.description))}</p>
            ${tagsHtml}
          </div>
        </article>
      `;

      const cardEl = item.querySelector(".ideas-tl-card");

      if (!isFiltered) {
        cardEl.addEventListener("dragstart", (e) => {
          startIdeaDrag(idea.id, "timeline", e);
          cardEl.classList.add("is-dragging");
        });

        cardEl.addEventListener("dragend", () => {
          cardEl.classList.remove("is-dragging");
          clearDropHighlights(stage);
          endIdeaDrag();
        });

        item.addEventListener("dragover", (e) => {
          if (!hasIdeaDragPayload(e)) return;
          e.preventDefault();
          e.stopPropagation();
          if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
          if (activeDragIdeaId === idea.id) {
            item.classList.remove("is-drop-before", "is-drop-after");
            return;
          }
          const rect = item.getBoundingClientRect();
          const vertical = isMobileTimelineLayout();
          const ratio = vertical
            ? (e.clientY - rect.top) / Math.max(1, rect.height)
            : (e.clientX - rect.left) / Math.max(1, rect.width);
          const before = ratio < 0.5;
          clearDropHighlights(stage);
          item.classList.add(before ? "is-drop-before" : "is-drop-after");
        });

        item.addEventListener("dragleave", (e) => {
          if (!item.contains(e.relatedTarget)) {
            item.classList.remove("is-drop-before", "is-drop-after");
          }
        });

        item.addEventListener("drop", (e) => {
          if (!hasIdeaDragPayload(e)) return;
          e.preventDefault();
          e.stopPropagation();
          const draggedId = readDraggedIdeaId(e);
          const dropBefore = item.classList.contains("is-drop-before");
          clearDropHighlights(stage);
          endIdeaDrag();
          if (!draggedId || draggedId === idea.id) return;
          const targetInsertPos = dropBefore ? idx : idx + 1;
          handlers.onInsertAt?.(draggedId, targetInsertPos);
        });
      }

      cardEl.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-tl-action]");
        const action = btn?.dataset?.tlAction || "open";
        if (action === "pin") {
          e.stopPropagation();
          handlers.onPin?.(idea.id);
          return;
        }
        if (action === "prev") {
          e.stopPropagation();
          if (!isFiltered) handlers.onStep?.(idea.id, -1);
          return;
        }
        if (action === "next") {
          e.stopPropagation();
          if (!isFiltered) handlers.onStep?.(idea.id, 1);
          return;
        }
        if (action === "remove") {
          e.stopPropagation();
          handlers.onRemove?.(idea.id);
          return;
        }
        handlers.onOpenIdea?.(idea);
      });

      cardEl.addEventListener("keydown", (e) => {
        if (e.target !== cardEl) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          handlers.onOpenIdea?.(idea);
        } else if (e.shiftKey && (e.key === "ArrowLeft" || e.key === "ArrowUp")) {
          if (isFiltered) return;
          e.preventDefault();
          handlers.onStep?.(idea.id, -1);
        } else if (e.shiftKey && (e.key === "ArrowRight" || e.key === "ArrowDown")) {
          if (isFiltered) return;
          e.preventDefault();
          handlers.onStep?.(idea.id, 1);
        } else if (e.key === "Delete" || e.key === "Backspace") {
          e.preventDefault();
          handlers.onRemove?.(idea.id);
        }
      });

      track.appendChild(item);
    });

    // End-cap drop slot para largar confortavelmente no fim da fila (oculto durante filtro)
    if (!isFiltered) {
      const endSlot = document.createElement("div");
      endSlot.className = "ideas-tl-end-slot";
      endSlot.dataset.tlDropEnd = "1";
      endSlot.innerHTML = `
        <span class="ideas-tl-end-plus" aria-hidden="true">+</span>
        <span class="ideas-tl-end-lbl">Largar no fim</span>
      `;
      track.appendChild(endSlot);
    }

    stage.appendChild(track);
  }

  // Drop genérico no stage / end-slot (anexa ao fim da Timeline apenas sem filtro ativo)
  if (!isFiltered) {
    stage.addEventListener("dragover", (e) => {
      if (!hasIdeaDragPayload(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
      clearDropHighlights(stage);
      const endTarget = stage.querySelector("[data-tl-drop-end]");
      if (endTarget) endTarget.classList.add("is-drop-active");
      stage.classList.add("is-drop-active");
    });

    stage.addEventListener("dragleave", (e) => {
      if (!stage.contains(e.relatedTarget)) {
        clearDropHighlights(stage);
      }
    });

    stage.addEventListener("drop", (e) => {
      if (!hasIdeaDragPayload(e)) return;
      e.preventDefault();
      const draggedId = readDraggedIdeaId(e);
      clearDropHighlights(stage);
      endIdeaDrag();
      if (!draggedId) return;
      handlers.onInsertAt?.(draggedId, timelineIdeas.length);
    });
  }

  return section;
}

/**
 * Liga a grelha "IDEIAS" (Banco de Ideias) à Timeline:
 *  - Permite arrastar qualquer cartão .idea-card da grelha para a Timeline (sem interferir com dragReorder local).
 *  - Permite arrastar qualquer cartão da Timeline de volta para a secção/grelha de Ideias para o retirar da fila.
 */
export function wireIdeasBacklogDropZone(backlogContainerEl, { onRemoveFromTimeline } = {}) {
  if (!backlogContainerEl) return;

  backlogContainerEl.addEventListener("dragstart", (e) => {
    const card = e.target.closest?.(".idea-card[data-idea-id]");
    if (!card) return;
    const ideaId = card.dataset.ideaId;
    if (ideaId) {
      startIdeaDrag(ideaId, "backlog", e);
    }
  });

  backlogContainerEl.addEventListener("dragend", () => {
    backlogContainerEl.classList.remove("is-timeline-return-target");
    endIdeaDrag();
  });

  backlogContainerEl.addEventListener("dragover", (e) => {
    if (activeDragSource !== "timeline" || !activeDragIdeaId) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
    backlogContainerEl.classList.add("is-timeline-return-target");
  });

  backlogContainerEl.addEventListener("dragleave", (e) => {
    if (!backlogContainerEl.contains(e.relatedTarget)) {
      backlogContainerEl.classList.remove("is-timeline-return-target");
    }
  });

  backlogContainerEl.addEventListener("drop", (e) => {
    if (activeDragSource !== "timeline") return;
    e.preventDefault();
    e.stopPropagation();
    const ideaId = readDraggedIdeaId(e);
    backlogContainerEl.classList.remove("is-timeline-return-target");
    endIdeaDrag();
    if (ideaId) {
      onRemoveFromTimeline?.(ideaId);
    }
  });
}
