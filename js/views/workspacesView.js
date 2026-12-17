/**
 * Vista de Workspaces Rápidos: lookups O(1), contagem filtrada e empty-state acionável.
 */

import {
  escapeHtml,
  foldText,
  LAYOUT_LABELS,
  resolveEffectiveLayout,
  sanitizeCssColor,
} from "../utils.js";
import { renderToolMiniLogo, bindLogoFallbacks } from "../brandIcons.js";
import { attachGridDragReorder, wasRecentlyDragged } from "../dragReorder.js";

let activeWsDragCleanup = null;

export function cleanupWorkspacesView() {
  if (typeof activeWsDragCleanup === "function") {
    activeWsDragCleanup();
    activeWsDragCleanup = null;
  }
}

const LAYOUT_CLASS_MAP = {
  single: "ws-layout-single",
  "split-50": "ws-layout-50-50",
  "split-60-40": "ws-layout-60-40",
  "cols-3": "ws-layout-cols-3",
  "grid-2x2": "ws-layout-grid-2x2",
};

function createWorkspaceCard(ws, toolsById, index, { onLaunch, onEdit, onDelete }, { canReorder = false } = {}) {
  const card = document.createElement("article");
  card.className = `workspace-card${canReorder ? " is-draggable-card" : ""}`;
  card.dataset.workspaceId = ws.id;
  card.style.setProperty("--i", String(index));

  const resolvedTools = (ws.toolIds || [])
    .map((id) => toolsById.get(id))
    .filter(Boolean);

  const effectiveLayout = resolveEffectiveLayout(ws.layout, resolvedTools.length);
  const layoutCls = LAYOUT_CLASS_MAP[effectiveLayout] || "ws-layout-50-50";

  const previewPanesHtml = resolvedTools.length
    ? resolvedTools
        .slice(0, 4)
        .map(
          (t) => `
          <div class="ws-preview-pane" style="--pane-bg:${sanitizeCssColor(t.bannerBg, "#f4f6fb")}" title="${escapeHtml(t.name)}">
            ${renderToolMiniLogo(t, resolvedTools.length >= 4 ? 32 : 40, { framed: false })}
          </div>
        `
        )
        .join("")
    : '<div class="ws-preview-empty">Sem ferramentas associadas</div>';

  const chipsHtml = resolvedTools
    .map(
      (t) =>
        `<span class="ws-tool-chip">${renderToolMiniLogo(t, 14, { framed: true })}<span>${escapeHtml(t.name)}</span></span>`
    )
    .join("");

  card.innerHTML = `
    <div class="workspace-header">
      <div class="ws-head-copy">
        <h3 class="tool-name">${escapeHtml(ws.name)}</h3>
        <p class="ws-desc">${escapeHtml(ws.description || "Combinação personalizada multi-janela.")}</p>
      </div>
      <span class="layout-badge">${escapeHtml(LAYOUT_LABELS[ws.layout] || ws.layout)}</span>
    </div>

    <div class="ws-preview-stage ${layoutCls}" data-action="stage-launch" role="button" tabindex="0" title="Lançar ${escapeHtml(ws.name)}">
      ${previewPanesHtml}
    </div>

    <div class="workspace-tools-list">${chipsHtml || '<span class="tool-domain">Sem ferramentas associadas</span>'}</div>

    <div class="tool-card-footer">
      <div class="card-btn-group">
        <button type="button" class="card-icon-btn" data-action="edit" title="Editar workspace" aria-label="Editar workspace">
          <svg class="icon"><use href="#i-edit"></use></svg>
        </button>
        <button type="button" class="card-icon-btn danger" data-action="delete" title="Remover workspace" aria-label="Remover workspace">
          <svg class="icon"><use href="#i-trash"></use></svg>
        </button>
      </div>
      <button type="button" class="btn btn-primary btn-xs" data-action="launch">
        <span>Lançar (${resolvedTools.length})</span>
        <svg class="icon"><use href="#i-arrow-up-right"></use></svg>
      </button>
    </div>
  `;

  const stage = card.querySelector("[data-action='stage-launch']");
  stage.addEventListener("click", () => {
    if (wasRecentlyDragged()) return;
    onLaunch(ws, resolvedTools);
  });
  stage.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onLaunch(ws, resolvedTools);
    }
  });

  card.querySelector("[data-action='launch']").addEventListener("click", () => onLaunch(ws, resolvedTools));
  card.querySelector("[data-action='edit']").addEventListener("click", () => onEdit(ws));
  card.querySelector("[data-action='delete']").addEventListener("click", () => onDelete(ws));

  return card;
}

export function renderWorkspacesView({
  root,
  titleEl,
  subtitleEl,
  searchInput,
  query,
  animate,
  toolsById,
  workspaces,
  handlers,
}) {
  cleanupWorkspacesView();
  titleEl.textContent = "Workspaces Rápidos";
  if (searchInput) searchInput.placeholder = "Filtrar workspaces por nome, descrição ou ferramenta...";

  const q = foldText(query.trim());
  const filtered = workspaces.filter((ws) => {
    if (!q) return true;
    const toolNames = foldText(
      (ws.toolIds || []).map((id) => toolsById.get(id)?.name || "").join(" ")
    );
    return (
      foldText(ws.name).includes(q) ||
      foldText(ws.description).includes(q) ||
      toolNames.includes(q)
    );
  });

  const total = workspaces.length;
  const noun = total === 1 ? "workspace" : "workspaces";
  subtitleEl.textContent = q
    ? `${filtered.length} de ${total} ${noun}`
    : `${total} ${noun} multi-janela`;

  if (!filtered.length) {
    const box = document.createElement("div");
    box.className = "empty-state";
    const isFiltered = Boolean(q);
    box.innerHTML = `
      <span class="empty-state-icon" aria-hidden="true"><svg class="icon"><use href="${isFiltered ? "#i-search" : "#i-layout"}"></use></svg></span>
      <strong class="empty-state-title">${isFiltered ? "Nenhum workspace corresponde à pesquisa" : "Sem workspaces configurados"}</strong>
      <p class="empty-state-desc">${isFiltered ? "Limpa a pesquisa para ver todas as combinações guardadas." : "Agrupa 2 a 4 ferramentas para as abrir lado a lado num clique."}</p>
      <div class="empty-state-actions">
        <button type="button" class="btn btn-primary btn-sm" data-empty-cta>${isFiltered ? "Limpar filtros" : "+ Workspace"}</button>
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
  grid.className = `workspaces-grid${animate ? " cards-stagger" : ""}`;
  const frag = document.createDocumentFragment();
  filtered.forEach((ws, idx) =>
    frag.appendChild(createWorkspaceCard(ws, toolsById, idx, handlers, { canReorder }))
  );
  grid.appendChild(frag);
  bindLogoFallbacks(grid);
  root.appendChild(grid);
  if (canReorder) {
    activeWsDragCleanup = attachGridDragReorder(grid, {
      cardSelector: ".workspace-card",
      idKey: "workspaceId",
      ignoreSelector: "button, input, label, a, select, textarea",
      liveShortcuts: false,
      onCommitOrder: (orderedIds) => handlers.onReorder?.(orderedIds),
    });
  }
}
