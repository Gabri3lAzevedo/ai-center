/**
 * Vista da Biblioteca de Prompts: lookups O(1), contagem filtrada,
 * empty-state acionável e variáveis dinâmicas.
 */

import {
  escapeHtml,
  foldText,
  extractPromptVariables,
  formatPromptPreviewHtml,
} from "../utils.js";
import { renderToolMiniLogo, bindLogoFallbacks } from "../brandIcons.js";
import { attachGridDragReorder } from "../dragReorder.js";

const expandedPrompts = new Set();
let activePromptDragCleanup = null;

export function cleanupPromptsView() {
  if (typeof activePromptDragCleanup === "function") {
    activePromptDragCleanup();
    activePromptDragCleanup = null;
  }
}
let lastPinnedPromptId = null;
const copyResetTimers = new WeakMap();

const COPY_BTN_IDLE_HTML = '<svg class="icon"><use href="#i-copy"></use></svg><span>Copiar</span>';
const COPY_BTN_DONE_HTML = '<svg class="icon"><use href="#i-check"></use></svg><span>Copiado</span>';

export function clearExpandedPrompts() {
  expandedPrompts.clear();
}

function createPromptCard(
  prompt,
  toolsById,
  index,
  { onCopy, onCopyAndOpen, onRunVariables, onPin, onDuplicate, onEdit, onDelete },
  { canReorder = false } = {}
) {
  const card = document.createElement("article");
  card.className = `prompt-card${prompt.pinned ? " is-pinned" : ""}${canReorder ? " is-draggable-card" : ""}`;
  card.dataset.promptId = prompt.id;
  card.style.setProperty("--i", String(index));

  const defaultTool = prompt.defaultToolId ? toolsById.get(prompt.defaultToolId) : null;
  const vars = extractPromptVariables(prompt.content);
  const words = (prompt.content || "").trim().split(/\s+/).filter(Boolean).length;
  const isLong = (prompt.content || "").length > 220 || (prompt.content || "").split("\n").length > 5;
  const isExpanded = expandedPrompts.has(prompt.id);

  const toolBadgeHtml = defaultTool
    ? `<span class="prompt-tool-pill">${renderToolMiniLogo(defaultTool, 14, { framed: true })}<span>${escapeHtml(defaultTool.name)}</span></span>`
    : '<span class="prompt-meta-text">Qualquer ferramenta</span>';

  const varsBadgeHtml = vars.length
    ? `<span class="prompt-vars-badge" title="Campos dinâmicos: ${escapeHtml(vars.join(", "))}">${vars.length} ${vars.length === 1 ? "variável" : "variáveis"}</span>`
    : "";

  card.innerHTML = `
    <div class="prompt-card-header">
      <div class="prompt-title-group">
        <div class="prompt-title-row">
          <h3 class="prompt-title">${escapeHtml(prompt.title)}</h3>
        </div>
        <div class="prompt-meta-row">
          <span class="tag-pill">${escapeHtml(prompt.category || "Geral")}</span>
          ${toolBadgeHtml}
          <span class="prompt-meta-dot" aria-hidden="true">·</span>
          <span class="prompt-meta-text">${words} ${words === 1 ? "palavra" : "palavras"}</span>
          ${varsBadgeHtml}
        </div>
      </div>

      <div class="tool-top-actions">
        <button type="button" class="card-icon-btn${prompt.pinned ? ` pinned${lastPinnedPromptId === prompt.id ? " is-star-pop" : ""}` : ""}" data-action="pin" title="Fixar prompt" aria-label="Fixar prompt">
          <svg class="icon"><use href="${prompt.pinned ? "#i-star-fill" : "#i-star"}"></use></svg>
        </button>
        <button type="button" class="card-icon-btn" data-action="duplicate" title="Duplicar prompt" aria-label="Duplicar prompt">
          <svg class="icon"><use href="#i-duplicate"></use></svg>
        </button>
        <button type="button" class="card-icon-btn" data-action="edit" title="Editar prompt" aria-label="Editar prompt">
          <svg class="icon"><use href="#i-edit"></use></svg>
        </button>
        <button type="button" class="card-icon-btn danger" data-action="delete" title="Apagar prompt" aria-label="Apagar prompt">
          <svg class="icon"><use href="#i-trash"></use></svg>
        </button>
      </div>
    </div>

    <div class="prompt-body-wrap${isLong && !isExpanded ? " is-clamped" : ""}">
      <div class="prompt-body">${formatPromptPreviewHtml(prompt.content)}</div>
      ${
        isLong
          ? `<button type="button" class="prompt-expand-btn" data-action="toggle-expand">
               <span>${isExpanded ? "Recolher" : "Ver completo"}</span>
               <svg class="icon${isExpanded ? " icon-flip-v" : ""}"><use href="#i-chevron-down"></use></svg>
             </button>`
          : ""
      }
    </div>

    <div class="prompt-card-footer">
      <div class="prompt-footer-left">
        ${
          vars.length
            ? `<button type="button" class="btn btn-secondary btn-xs" data-action="fill-vars" title="Preencher variáveis antes de copiar">
                 <svg class="icon"><use href="#i-sparkles"></use></svg>
                 <span>Preencher</span>
               </button>`
            : ""
        }
      </div>
      <div class="prompt-footer-actions">
        <button type="button" class="btn btn-secondary btn-xs" data-action="copy">
          ${COPY_BTN_IDLE_HTML}
        </button>
        ${
          defaultTool
            ? `<button type="button" class="btn btn-primary btn-xs prompt-open-btn" data-action="copy-open" title="Copiar e abrir ${escapeHtml(defaultTool.name)}">
                 ${renderToolMiniLogo(defaultTool, 14, { framed: true })}
                 <span class="prompt-open-label">Copiar + Abrir</span>
                 <svg class="icon"><use href="#i-arrow-up-right"></use></svg>
               </button>`
            : ""
        }
      </div>
    </div>
  `;

  const copyBtn = card.querySelector("[data-action='copy']");
  copyBtn.addEventListener("click", async () => {
    const ok = await onCopy(prompt);
    if (!ok) return;
    const prevTimer = copyResetTimers.get(copyBtn);
    if (prevTimer) clearTimeout(prevTimer);

    copyBtn.classList.add("is-copied");
    copyBtn.innerHTML = COPY_BTN_DONE_HTML;
    const timer = setTimeout(() => {
      copyBtn.classList.remove("is-copied");
      copyBtn.innerHTML = COPY_BTN_IDLE_HTML;
      copyResetTimers.delete(copyBtn);
    }, 1500);
    copyResetTimers.set(copyBtn, timer);
  });

  const copyOpenBtn = card.querySelector("[data-action='copy-open']");
  if (copyOpenBtn && defaultTool) {
    copyOpenBtn.addEventListener("click", () => {
      if (vars.length) {
        onRunVariables(prompt, defaultTool);
      } else {
        onCopyAndOpen(prompt, defaultTool);
      }
    });
  }

  const fillBtn = card.querySelector("[data-action='fill-vars']");
  if (fillBtn) {
    fillBtn.addEventListener("click", () => onRunVariables(prompt, defaultTool || null));
  }

  const expandBtn = card.querySelector("[data-action='toggle-expand']");
  if (expandBtn) {
    expandBtn.addEventListener("click", () => {
      if (expandedPrompts.has(prompt.id)) expandedPrompts.delete(prompt.id);
      else expandedPrompts.add(prompt.id);
      const wrap = card.querySelector(".prompt-body-wrap");
      const nowExpanded = expandedPrompts.has(prompt.id);
      wrap.classList.toggle("is-clamped", !nowExpanded);
      expandBtn.querySelector("span").textContent = nowExpanded ? "Recolher" : "Ver completo";
      expandBtn.querySelector("svg").classList.toggle("icon-flip-v", nowExpanded);
    });
  }

  if (prompt.pinned && lastPinnedPromptId === prompt.id) lastPinnedPromptId = null;
  card.querySelector("[data-action='pin']").addEventListener("click", () => {
    if (!prompt.pinned) lastPinnedPromptId = prompt.id;
    onPin(prompt.id);
  });
  card.querySelector("[data-action='duplicate']").addEventListener("click", () => onDuplicate(prompt.id));
  card.querySelector("[data-action='edit']").addEventListener("click", () => onEdit(prompt));
  card.querySelector("[data-action='delete']").addEventListener("click", () => onDelete(prompt));
  return card;
}

export function renderPromptsView({
  root,
  titleEl,
  subtitleEl,
  searchInput,
  query,
  promptCategoryFilter,
  animate,
  toolsById,
  prompts,
  handlers,
}) {
  cleanupPromptsView();
  titleEl.textContent = "Biblioteca de Prompts";
  if (searchInput) searchInput.placeholder = "Filtrar prompts por título, categoria ou conteúdo...";

  const q = foldText(query.trim());
  const catCounts = new Map();
  let pinnedCount = 0;
  for (const p of prompts) {
    if (p.pinned) pinnedCount += 1;
    const cat = (p.category || "Geral").trim() || "Geral";
    catCounts.set(cat, (catCounts.get(cat) || 0) + 1);
  }

  const bar = document.createElement("div");
  bar.className = "prompts-filter-pills";

  const addPill = (id, label, count) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `prompt-cat-pill${promptCategoryFilter === id ? " active" : ""}`;
    btn.innerHTML = `<span>${escapeHtml(label)}</span><span class="pill-count">${count}</span>`;
    btn.addEventListener("click", () => handlers.onFilterCategory(id));
    bar.appendChild(btn);
  };

  addPill("all", "Todos", prompts.length);
  if (pinnedCount > 0 || promptCategoryFilter === "__pinned") {
    addPill("__pinned", "Fixados", pinnedCount);
  }
  Array.from(catCounts.entries())
    .sort((a, b) => a[0].localeCompare(b[0], "pt"))
    .forEach(([catName, count]) => addPill(catName, catName, count));

  root.appendChild(bar);

  const hasFilter = Boolean(q) || promptCategoryFilter !== "all";

  let filtered = prompts.filter((p) => {
    if (promptCategoryFilter === "__pinned" && !p.pinned) return false;
    if (
      promptCategoryFilter !== "all" &&
      promptCategoryFilter !== "__pinned" &&
      ((p.category || "Geral").trim() || "Geral") !== promptCategoryFilter
    ) {
      return false;
    }
    if (!q) return true;
    return (
      foldText(p.title).includes(q) ||
      foldText(p.content).includes(q) ||
      foldText(p.category).includes(q)
    );
  });

  filtered = [...filtered].sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)));

  const total = prompts.length;
  const noun = total === 1 ? "prompt" : "prompts";
  subtitleEl.textContent = hasFilter
    ? `${filtered.length} de ${total} ${noun}`
    : `${total} ${noun} · suporta {{variáveis}}`;

  if (!filtered.length) {
    const box = document.createElement("div");
    box.className = "empty-state";
    const isFiltered = prompts.length > 0 && hasFilter;
    box.innerHTML = `
      <span class="empty-state-icon" aria-hidden="true"><svg class="icon"><use href="${isFiltered ? "#i-search" : "#i-terminal"}"></use></svg></span>
      <strong class="empty-state-title">${isFiltered ? "Nenhum prompt corresponde ao filtro" : "Biblioteca de prompts vazia"}</strong>
      <p class="empty-state-desc">${isFiltered ? "Limpa a pesquisa ou a categoria ativa para ver os restantes prompts." : "Guarda prompts reutilizáveis com {{variáveis}} para copiar e lançar rapidamente."}</p>
      <div class="empty-state-actions">
        <button type="button" class="btn btn-primary btn-sm" data-empty-cta>${isFiltered ? "Limpar filtros" : "+ Prompt"}</button>
      </div>
    `;
    box.querySelector("[data-empty-cta]").addEventListener("click", () => {
      if (isFiltered) handlers.onClearFilters?.();
      else handlers.onCreateNew?.();
    });
    root.appendChild(box);
    return;
  }

  const canReorder = Boolean(handlers.onReorder && filtered.length > 1);
  const grid = document.createElement("div");
  grid.className = `prompts-grid${animate ? " cards-stagger" : ""}`;
  const frag = document.createDocumentFragment();
  filtered.forEach((p, idx) =>
    frag.appendChild(createPromptCard(p, toolsById, idx, handlers, { canReorder }))
  );
  if (canReorder) {
    activePromptDragCleanup = attachGridDragReorder(grid, {
      cardSelector: ".prompt-card",
      idKey: "promptId",
      ignoreSelector: "button, input, label, a, select, textarea",
      liveShortcuts: false,
      onCommitOrder: (orderedIds) => handlers.onReorder?.(orderedIds),
    });
  }
  grid.appendChild(frag);
  bindLogoFallbacks(grid);
  root.appendChild(grid);
}
