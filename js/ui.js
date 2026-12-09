import {
  getState,
  upsertTool,
  deleteTool,
  upsertWorkspace,
  deleteWorkspace,
  upsertPrompt,
  deletePrompt,
} from "./state.js";

import { getPrefs, renderPrefsContent } from "./prefs.js";
import { renderToolBannerVisual } from "./brandIcons.js";

const LAYOUT_LABELS = {
  auto: "Automático",
  "split-50": "50% / 50%",
  "split-60-40": "60% / 40%",
  "cols-3": "3 Colunas",
  "grid-2x2": "Grelha 2×2",
};

let draggedToolId = null;
let currentDropTargetId = null;
let lastDropTimestamp = 0;

export function showToast(message, type = "info") {
  const stack = document.getElementById("toastStack");
  const el = document.createElement("div");
  el.className = `toast ${type}`;
  el.textContent = message;
  stack.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, 3800);
}

export function escapeHtml(str = "") {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function getDomain(url) {
  try {
    const u = new URL(url);
    return u.port ? `${u.hostname}:${u.port}` : u.hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

export function renderSidebar(currentView, onSelectView) {
  const { categories, tools, workspaces, prompts } = getState();
  const { launchMode } = getPrefs();

  document.getElementById("countAll").textContent = String(tools.length);
  document.getElementById("countPinned").textContent = String(tools.filter((t) => t.pinned).length);
  document.getElementById("countWorkspaces").textContent = String(workspaces.length);
  document.getElementById("countPrompts").textContent = String(prompts.length);

  document.querySelectorAll(".nav-item[data-view]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.view === currentView);
  });

  const catList = document.getElementById("categoryNavList");
  catList.innerHTML = "";
  categories.forEach((cat) => {
    const count = tools.filter((t) => t.category === cat.id).length;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `nav-item${currentView === `cat:${cat.id}` ? " active" : ""}`;
    btn.title = cat.name;
    btn.innerHTML = `
      <svg class="icon nav-icon"><use href="#i-folder"></use></svg>
      <span class="nav-item-text">${escapeHtml(cat.name)}</span>
      <span class="nav-count">${count}</span>
    `;
    btn.addEventListener("click", () => onSelectView(`cat:${cat.id}`));
    catList.appendChild(btn);
  });

  const catSelect = document.getElementById("categoryFilterSelect");
  if (catSelect) {
    const prevVal = catSelect.value;
    catSelect.innerHTML = [
      '<option value="all">Categoria: Todas</option>',
      ...categories.map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`),
    ].join("");
    catSelect.value = categories.some((c) => c.id === prevVal) ? prevVal : "all";
  }

  document.querySelectorAll(".seg-btn[data-launch-mode]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.launchMode === launchMode);
  });
}

export function renderActiveWindows(activeTools, { onFocus }) {
  const bar = document.getElementById("activeWindowsBar");
  const label = document.getElementById("activeWindowsLabel");
  const chips = document.getElementById("activeWindowsChips");

  if (!activeTools.length) {
    bar.classList.add("hidden");
    chips.innerHTML = "";
    return;
  }

  bar.classList.remove("hidden");
  label.textContent =
    activeTools.length === 1 ? "1 janela ativa" : `${activeTools.length} janelas ativas`;

  chips.innerHTML = "";
  activeTools.forEach((tool) => {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "win-chip";
    chip.innerHTML = `<span class="ws-tool-dot" style="background:${escapeHtml(tool.color || "#38bdf8")}"></span>${escapeHtml(tool.name)}`;
    chip.title = `Focar janela de ${tool.name}`;
    chip.addEventListener("click", () => onFocus(tool.id));
    chips.appendChild(chip);
  });
}

export function renderSelectionBar(selectedIds) {
  const bar = document.getElementById("selectionBar");
  const countEl = document.getElementById("selectionCount");

  if (selectedIds.size < 2) {
    bar.classList.add("hidden");
    return;
  }

  bar.classList.remove("hidden");
  countEl.textContent = `${selectedIds.size} selecionadas`;
}

function clearDropIndicators() {
  currentDropTargetId = null;
  document.querySelectorAll(".tool-card.drag-over-box").forEach((el) => {
    el.classList.remove("drag-over-box");
  });
}

function setDropTarget(card, toolId) {
  if (currentDropTargetId === toolId) return;
  clearDropIndicators();
  currentDropTargetId = toolId;
  if (card) card.classList.add("drag-over-box");
}

function createToolCard(
  tool,
  { isSelected, visibleIds, onOpen, onOpenWeb, onToggleSelect, onEdit, onDelete, onPin, onReorder }
) {
  const prefs = getPrefs();
  const card = document.createElement("article");
  card.className = `tool-card${isSelected ? " selected" : ""}`;
  card.draggable = true;
  card.dataset.toolId = tool.id;

  const domain = tool.isDesktopApp && tool.protocolUrl
    ? `${getDomain(tool.url)} · ${tool.protocolUrl}`
    : getDomain(tool.url);

  const bannerBg = tool.bannerBg || "#f4f6fb";

  const tagsHtml =
    prefs.showTags && (tool.tags || []).length
      ? `<div class="tool-tags">${(tool.tags || [])
          .slice(0, 4)
          .map((tag) => `<span class="tag-pill">${escapeHtml(tag)}</span>`)
          .join("")}</div>`
      : "";

  const descHtml = prefs.showDescriptions
    ? `<p class="tool-desc">${escapeHtml(tool.description || "Sem descrição.")}</p>`
    : "";

  const shortcutHtml = tool.shortcut
    ? `<kbd title="Atalho de teclado">${escapeHtml(tool.shortcut)}</kbd>`
    : "";

  const desktopBadge = tool.isDesktopApp
    ? `<span class="desktop-pill" title="Lançado via protocolo local (${escapeHtml(tool.protocolUrl || "URI")})">${tool.id === "deadliner" ? "Local" : "App"}</span>`
    : "";

  const webFallbackBtn = tool.isDesktopApp && tool.protocolUrl && /^https?:\/\//i.test(tool.url || "")
    ? `<button type="button" class="card-icon-btn" data-action="open-web" title="Abrir diretamente no browser (${escapeHtml(getDomain(tool.url))})" aria-label="Abrir no browser">
         <svg class="icon"><use href="#i-globe"></use></svg>
       </button>`
    : "";

  card.innerHTML = `
    <div class="tool-card-top">
      <div class="tool-title-wrap">
        <div class="tool-name-row">
          <h3 class="tool-name">${escapeHtml(tool.name)}</h3>
          ${desktopBadge}
        </div>
        <div class="tool-domain" title="${escapeHtml(domain)}">${escapeHtml(domain)}</div>
      </div>
      <div class="tool-top-actions">
        ${shortcutHtml}
        <button type="button" class="card-icon-btn${tool.pinned ? " pinned" : ""}" data-action="pin" title="Fixar ferramenta" aria-label="Fixar ferramenta">
          <svg class="icon"><use href="${tool.pinned ? "#i-star-fill" : "#i-star"}"></use></svg>
        </button>
        <button type="button" class="card-icon-btn" data-action="edit" title="Editar ferramenta" aria-label="Editar ferramenta">
          <svg class="icon"><use href="#i-edit"></use></svg>
        </button>
      </div>
    </div>

    <div class="tool-banner" style="--banner-bg:${escapeHtml(bannerBg)}" data-action="banner-open" role="button" tabindex="0" title="Abrir ${escapeHtml(tool.name)} (ou arrasta o cartão para outra caixa)">
      ${renderToolBannerVisual(tool)}
    </div>

    ${descHtml}
    ${tagsHtml}

    <div class="tool-card-footer">
      <label class="select-toggle" title="Selecionar para abrir lado a lado">
        <input type="checkbox" ${isSelected ? "checked" : ""} />
        <span>Multi</span>
      </label>
      <div class="card-btn-group">
        ${webFallbackBtn}
        <button type="button" class="card-icon-btn danger" data-action="delete" title="Remover ferramenta" aria-label="Remover ferramenta">
          <svg class="icon"><use href="#i-trash"></use></svg>
        </button>
        <button type="button" class="btn btn-primary btn-xs btn-pill" data-action="open">
          <span>Abrir</span>
          <svg class="icon"><use href="#i-arrow-up-right"></use></svg>
        </button>
      </div>
    </div>
  `;

  // Fallback de logotipo oficial local -> SVG/favicon
  const localLogo = card.querySelector(".banner-logo-img");
  const svgFallback = card.querySelector(".banner-svg-fallback");
  if (localLogo && svgFallback) {
    localLogo.addEventListener("error", () => {
      localLogo.classList.add("hidden");
      svgFallback.classList.remove("hidden");
    });
  }

  // Fallback de favicon remoto -> iniciais
  const img = card.querySelector(".banner-favicon");
  const fallback = card.querySelector(".banner-fallback");
  if (img && fallback) {
    img.addEventListener("error", () => {
      img.classList.add("hidden");
      fallback.classList.remove("hidden");
    });
  }

  // Drag & Drop por caixa-alvo direta (largar em cima do cartão coloca-o nessa posição)
  card.addEventListener("dragstart", (e) => {
    if (e.target.closest("button, input, label, a")) {
      e.preventDefault();
      return;
    }
    draggedToolId = tool.id;
    card.classList.add("is-dragging");
    document.body.classList.add("is-reordering-tools");
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", tool.id);
    }
  });

  card.addEventListener("dragenter", (e) => {
    if (!draggedToolId || draggedToolId === tool.id) return;
    e.preventDefault();
    setDropTarget(card, tool.id);
  });

  card.addEventListener("dragover", (e) => {
    if (!draggedToolId || draggedToolId === tool.id) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
    setDropTarget(card, tool.id);
  });

  card.addEventListener("dragleave", (e) => {
    if (!card.contains(e.relatedTarget) && currentDropTargetId === tool.id) {
      clearDropIndicators();
    }
  });

  card.addEventListener("drop", (e) => {
    e.preventDefault();
    const sourceId = draggedToolId || (e.dataTransfer && e.dataTransfer.getData("text/plain"));
    clearDropIndicators();
    if (sourceId && sourceId !== tool.id && typeof onReorder === "function") {
      lastDropTimestamp = Date.now();
      onReorder(sourceId, tool.id, visibleIds);
    }
  });

  card.addEventListener("dragend", () => {
    draggedToolId = null;
    card.classList.remove("is-dragging");
    document.body.classList.remove("is-reordering-tools");
    clearDropIndicators();
  });

  const banner = card.querySelector("[data-action='banner-open']");
  banner.addEventListener("click", () => {
    if (Date.now() - lastDropTimestamp < 250) return;
    onOpen(tool);
  });
  banner.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onOpen(tool);
    }
  });

  card.querySelector("[data-action='open']").addEventListener("click", () => onOpen(tool));
  const webBtn = card.querySelector("[data-action='open-web']");
  if (webBtn) webBtn.addEventListener("click", () => onOpenWeb(tool));
  card.querySelector("[data-action='pin']").addEventListener("click", () => onPin(tool.id));
  card.querySelector("[data-action='edit']").addEventListener("click", () => onEdit(tool));
  card.querySelector("[data-action='delete']").addEventListener("click", () => onDelete(tool));
  card.querySelector("input[type='checkbox']").addEventListener("change", () => onToggleSelect(tool.id));

  return card;
}

function createWorkspaceCard(ws, allTools, { onLaunch, onEdit, onDelete }) {
  const card = document.createElement("article");
  card.className = "workspace-card";

  const resolvedTools = ws.toolIds
    .map((id) => allTools.find((t) => t.id === id))
    .filter(Boolean);

  const chipsHtml = resolvedTools
    .map(
      (t) =>
        `<span class="ws-tool-chip"><span class="ws-tool-dot" style="background:${escapeHtml(t.color || "#38bdf8")}"></span>${escapeHtml(t.name)}</span>`
    )
    .join("");

  card.innerHTML = `
    <div class="workspace-header">
      <div>
        <h3 class="tool-name">${escapeHtml(ws.name)}</h3>
        <p class="tool-desc" style="min-height:auto;margin-top:4px">${escapeHtml(ws.description || "")}</p>
      </div>
      <span class="layout-badge">${escapeHtml(LAYOUT_LABELS[ws.layout] || ws.layout)}</span>
    </div>

    <div class="workspace-tools-list">${chipsHtml || '<span class="tool-domain">Sem ferramentas associadas</span>'}</div>

    <div class="tool-card-footer">
      <div class="card-btn-group">
        <button type="button" class="btn btn-outline btn-xs" data-action="edit">Editar</button>
        <button type="button" class="btn btn-outline btn-xs" data-action="delete">Apagar</button>
      </div>
      <button type="button" class="btn btn-primary btn-xs btn-pill" data-action="launch">Lançar (${resolvedTools.length})</button>
    </div>
  `;

  card.querySelector("[data-action='launch']").addEventListener("click", () => onLaunch(ws, resolvedTools));
  card.querySelector("[data-action='edit']").addEventListener("click", () => onEdit(ws));
  card.querySelector("[data-action='delete']").addEventListener("click", () => onDelete(ws));

  return card;
}

function createPromptCard(prompt, allTools, { onCopy, onCopyAndOpen, onEdit, onDelete }) {
  const card = document.createElement("article");
  card.className = "prompt-card";
  const defaultTool = allTools.find((t) => t.id === prompt.defaultToolId);

  card.innerHTML = `
    <div class="workspace-header">
      <div>
        <h3 class="tool-name">${escapeHtml(prompt.title)}</h3>
      </div>
      <span class="tag-pill">${escapeHtml(prompt.category || "Geral")}</span>
    </div>

    <pre class="prompt-body">${escapeHtml(prompt.content)}</pre>

    <div class="tool-card-footer">
      <div class="card-btn-group">
        <button type="button" class="btn btn-outline btn-xs" data-action="edit">Editar</button>
        <button type="button" class="btn btn-outline btn-xs" data-action="delete">Apagar</button>
      </div>
      <div class="card-btn-group">
        <button type="button" class="btn btn-secondary btn-xs" data-action="copy">
          <svg class="icon"><use href="#i-copy"></use></svg>
          <span>Copiar</span>
        </button>
        ${
          defaultTool
            ? `<button type="button" class="btn btn-primary btn-xs btn-pill" data-action="copy-open">Copiar + ${escapeHtml(defaultTool.name)}</button>`
            : ""
        }
      </div>
    </div>
  `;

  card.querySelector("[data-action='copy']").addEventListener("click", () => onCopy(prompt));
  const copyOpenBtn = card.querySelector("[data-action='copy-open']");
  if (copyOpenBtn && defaultTool) {
    copyOpenBtn.addEventListener("click", () => onCopyAndOpen(prompt, defaultTool));
  }
  card.querySelector("[data-action='edit']").addEventListener("click", () => onEdit(prompt));
  card.querySelector("[data-action='delete']").addEventListener("click", () => onDelete(prompt));
  return card;
}

function sortToolsList(list, sortMode) {
  const copy = [...list];
  if (sortMode === "pinned") {
    return copy.sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || a.name.localeCompare(b.name, "pt"));
  }
  if (sortMode === "az") {
    return copy.sort((a, b) => a.name.localeCompare(b.name, "pt"));
  }
  if (sortMode === "category") {
    return copy.sort((a, b) => (a.category || "").localeCompare(b.category || "") || a.name.localeCompare(b.name, "pt"));
  }
  return copy;
}

export function renderMainView({
  currentView,
  query,
  categoryFilter,
  sortMode,
  selectedIds,
  handlers,
}) {
  const { categories, tools, workspaces, prompts } = getState();
  const root = document.getElementById("contentRoot");
  const titleEl = document.getElementById("viewTitle");
  const subtitleEl = document.getElementById("viewSubtitle");
  const toolsFilterControls = document.getElementById("toolsFilterControls");
  const catFilterSelect = document.getElementById("categoryFilterSelect");
  const q = query.trim().toLowerCase();

  root.innerHTML = "";

  const isToolView = currentView === "all" || currentView === "pinned" || currentView.startsWith("cat:");
  toolsFilterControls.classList.toggle("hidden", !isToolView);
  if (catFilterSelect) {
    catFilterSelect.classList.toggle("hidden", currentView.startsWith("cat:"));
  }

  const matchesTool = (t) => {
    if (!q) return true;
    return (
      t.name.toLowerCase().includes(q) ||
      (t.description || "").toLowerCase().includes(q) ||
      t.url.toLowerCase().includes(q) ||
      (t.tags || []).some((tag) => tag.toLowerCase().includes(q))
    );
  };

  if (currentView === "workspaces") {
    titleEl.textContent = "Workspaces Rápidos";
    subtitleEl.textContent = "Lança combinações de 2 a 4 ferramentas automaticamente alinhadas no ecrã.";
    const filtered = workspaces.filter(
      (ws) => !q || ws.name.toLowerCase().includes(q) || (ws.description || "").toLowerCase().includes(q)
    );
    if (!filtered.length) {
      root.innerHTML = '<div class="empty-state">Nenhum workspace encontrado. Cria um novo no botão "+ Workspace".</div>';
      return;
    }
    const grid = document.createElement("div");
    grid.className = "workspaces-grid";
    filtered.forEach((ws) => grid.appendChild(createWorkspaceCard(ws, tools, handlers.workspace)));
    root.appendChild(grid);
    return;
  }

  if (currentView === "prompts") {
    titleEl.textContent = "Biblioteca de Prompts";
    subtitleEl.textContent = "Prompts reutilizáveis com cópia instantânea e abertura direta na ferramenta preferida.";
    const filtered = prompts.filter(
      (p) =>
        !q ||
        p.title.toLowerCase().includes(q) ||
        p.content.toLowerCase().includes(q) ||
        (p.category || "").toLowerCase().includes(q)
    );
    if (!filtered.length) {
      root.innerHTML = '<div class="empty-state">Nenhum prompt guardado. Clica em "+ Prompt" para adicionar.</div>';
      return;
    }
    const grid = document.createElement("div");
    grid.className = "prompts-grid";
    filtered.forEach((p) => grid.appendChild(createPromptCard(p, tools, handlers.prompt)));
    root.appendChild(grid);
    return;
  }

  let filteredTools = tools.filter(matchesTool);

  if (currentView === "pinned") {
    titleEl.textContent = "Fixadas";
    subtitleEl.textContent = "Ferramentas prioritárias · larga qualquer cartão em cima de outra caixa para trocar de posição.";
    filteredTools = filteredTools.filter((t) => t.pinned);
  } else if (currentView.startsWith("cat:")) {
    const catId = currentView.slice(4);
    const cat = categories.find((c) => c.id === catId);
    titleEl.textContent = cat ? cat.name : "Categoria";
    subtitleEl.textContent = "Ferramentas filtradas por categoria · arrasta para cima de outra caixa para reordenar.";
    filteredTools = filteredTools.filter((t) => t.category === catId);
  } else {
    titleEl.textContent = "Ferramentas";
    subtitleEl.textContent = `${tools.length} ferramentas disponíveis · atalhos 1–9, multi-janela e arrastar diretamente para outra caixa.`;
    if (categoryFilter && categoryFilter !== "all") {
      filteredTools = filteredTools.filter((t) => t.category === categoryFilter);
    }
  }

  filteredTools = sortToolsList(filteredTools, sortMode);

  if (!filteredTools.length) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = "Nenhuma ferramenta corresponde ao filtro atual.";
    root.appendChild(empty);
    return;
  }

  const visibleIds = filteredTools.map((t) => t.id);
  const grid = document.createElement("div");
  grid.className = "cards-grid";
  filteredTools.forEach((tool) =>
    grid.appendChild(
      createToolCard(tool, {
        isSelected: selectedIds.has(tool.id),
        visibleIds,
        ...handlers.tool,
      })
    )
  );
  root.appendChild(grid);
}

/* ==================== MODAIS ==================== */
export function openEditorModal(title, contentNode, { subtitle = "", wide = false } = {}) {
  const modal = document.getElementById("editorModal");
  const dialog = document.getElementById("editorModalDialog");
  const subEl = document.getElementById("editorModalSub");

  dialog.classList.toggle("modal-wide", Boolean(wide));
  document.getElementById("editorModalTitle").textContent = title;
  if (subtitle) {
    subEl.textContent = subtitle;
    subEl.classList.remove("hidden");
  } else {
    subEl.textContent = "";
    subEl.classList.add("hidden");
  }

  const body = document.getElementById("editorModalBody");
  body.innerHTML = "";
  body.appendChild(contentNode);
  modal.classList.remove("hidden");
}

export function closeEditorModal() {
  document.getElementById("editorModal").classList.add("hidden");
}

export function openPrefsModal({ onExport, onImport, onResetCatalog }) {
  const { tools, workspaces, prompts } = getState();
  const wrap = document.createElement("div");
  renderPrefsContent(wrap, {
    stats: {
      tools: tools.length,
      workspaces: workspaces.length,
      prompts: prompts.length,
    },
    onExport,
    onImport,
    onResetCatalog,
    onToast: showToast,
  });
  openEditorModal("Preferências", wrap, {
    subtitle: "Temas visuais, cor de destaque, densidade e gestão de dados locais.",
    wide: true,
  });
}

export function openToolModal(tool = null) {
  const { categories } = getState();
  const isEdit = Boolean(tool);
  const form = document.createElement("form");
  form.className = "form-grid";

  const catOptions = categories
    .map(
      (c) =>
        `<option value="${escapeHtml(c.id)}" ${tool?.category === c.id ? "selected" : ""}>${escapeHtml(c.name)}</option>`
    )
    .join("");

  form.innerHTML = `
    <div class="field">
      <label for="toolName">Nome</label>
      <input id="toolName" name="name" required value="${escapeHtml(tool?.name || "")}" placeholder="Ex.: Perplexity" />
    </div>
    <div class="form-row-2">
      <div class="field">
        <label for="toolUrl">URL Web</label>
        <input id="toolUrl" name="url" type="url" required value="${escapeHtml(tool?.url || "")}" placeholder="https://..." />
      </div>
      <div class="field">
        <label for="toolProtocol">Protocolo App Local (opcional)</label>
        <input id="toolProtocol" name="protocolUrl" value="${escapeHtml(tool?.protocolUrl || "")}" placeholder="Ex.: vscode://, claude://, deadliner://open" />
      </div>
    </div>
    <div class="form-row-2">
      <div class="field">
        <label for="toolCategory">Categoria</label>
        <select id="toolCategory" name="category">${catOptions}</select>
      </div>
      <div class="field">
        <label for="toolShortcut">Atalho (1–9, opcional)</label>
        <input id="toolShortcut" name="shortcut" maxlength="1" pattern="[1-9]?" value="${escapeHtml(tool?.shortcut || "")}" placeholder="Ex.: 9" />
      </div>
    </div>
    <div class="form-row-2">
      <div class="field">
        <label for="toolLogo">Caminho do logotipo (opcional)</label>
        <input id="toolLogo" name="logo" value="${escapeHtml(tool?.logo || "")}" placeholder="assets/logos/nome.png" />
      </div>
      <div class="field">
        <label for="toolBannerBg">Fundo do cartão (Hero)</label>
        <input id="toolBannerBg" name="bannerBg" type="color" value="${escapeHtml(tool?.bannerBg || "#f4f6fb")}" style="height:40px;padding:4px" />
      </div>
    </div>
    <div class="field">
      <label for="toolTags">Tags (separadas por vírgula)</label>
      <input id="toolTags" name="tags" value="${escapeHtml((tool?.tags || []).join(", "))}" placeholder="ia, pesquisa, codigo" />
    </div>
    <div class="field">
      <label for="toolDesc">Descrição</label>
      <textarea id="toolDesc" name="description" rows="2" placeholder="Para que usas esta ferramenta?">${escapeHtml(tool?.description || "")}</textarea>
    </div>
    <div class="form-actions">
      <button type="button" class="btn btn-outline btn-sm" data-cancel>Cancelar</button>
      <button type="submit" class="btn btn-primary btn-sm">${isEdit ? "Guardar Alterações" : "Adicionar Ferramenta"}</button>
    </div>
  `;

  form.querySelector("[data-cancel]").addEventListener("click", closeEditorModal);
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const tags = String(fd.get("tags") || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const protocolUrl = String(fd.get("protocolUrl") || "").trim();
    const logoPath = String(fd.get("logo") || "").trim();

    upsertTool({
      id: tool?.id,
      name: String(fd.get("name")).trim(),
      url: String(fd.get("url")).trim(),
      protocolUrl: protocolUrl || undefined,
      isDesktopApp: Boolean(protocolUrl),
      logo: logoPath || undefined,
      category: String(fd.get("category")),
      shortcut: String(fd.get("shortcut") || "").trim(),
      color: tool?.color || "#2563eb",
      bannerBg: String(fd.get("bannerBg") || "#f4f6fb"),
      icon: tool?.icon,
      description: String(fd.get("description") || "").trim(),
      pinned: tool ? Boolean(tool.pinned) : false,
      tags,
    });
    closeEditorModal();
    showToast(isEdit ? "Ferramenta atualizada." : "Ferramenta adicionada.");
  });

  openEditorModal(isEdit ? "Editar Ferramenta" : "Nova Ferramenta", form);
}

export function openWorkspaceModal(ws = null) {
  const { tools } = getState();
  const isEdit = Boolean(ws);
  const selected = new Set(ws?.toolIds || []);
  const form = document.createElement("form");
  form.className = "form-grid";

  const checkboxes = tools
    .map(
      (t) => `
      <label class="checkbox-pill">
        <input type="checkbox" name="toolIds" value="${escapeHtml(t.id)}" ${selected.has(t.id) ? "checked" : ""} />
        <span>${escapeHtml(t.name)}</span>
      </label>
    `
    )
    .join("");

  const layoutOptions = Object.entries(LAYOUT_LABELS)
    .map(
      ([val, label]) =>
        `<option value="${val}" ${(ws?.layout || "split-50") === val ? "selected" : ""}>${label}</option>`
    )
    .join("");

  form.innerHTML = `
    <div class="field">
      <label for="wsName">Nome do Workspace</label>
      <input id="wsName" name="name" required value="${escapeHtml(ws?.name || "")}" placeholder="Ex.: Revisão de Código" />
    </div>
    <div class="field">
      <label for="wsDesc">Descrição</label>
      <input id="wsDesc" name="description" value="${escapeHtml(ws?.description || "")}" placeholder="Objetivo desta combinação" />
    </div>
    <div class="field">
      <label for="wsLayout">Layout de Janelas</label>
      <select id="wsLayout" name="layout">${layoutOptions}</select>
    </div>
    <div class="field">
      <label>Ferramentas incluídas (seleciona 2 a 4)</label>
      <div class="checkbox-list">${checkboxes}</div>
    </div>
    <div class="form-actions">
      <button type="button" class="btn btn-outline btn-sm" data-cancel>Cancelar</button>
      <button type="submit" class="btn btn-primary btn-sm">${isEdit ? "Guardar Workspace" : "Criar Workspace"}</button>
    </div>
  `;

  form.querySelector("[data-cancel]").addEventListener("click", closeEditorModal);
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const toolIds = fd.getAll("toolIds").map(String);
    if (!toolIds.length) {
      showToast("Seleciona pelo menos uma ferramenta.", "warn");
      return;
    }
    upsertWorkspace({
      id: ws?.id,
      name: String(fd.get("name")).trim(),
      description: String(fd.get("description") || "").trim(),
      layout: String(fd.get("layout")),
      toolIds,
    });
    closeEditorModal();
    showToast(isEdit ? "Workspace atualizado." : "Workspace criado.");
  });

  openEditorModal(isEdit ? "Editar Workspace" : "Novo Workspace", form);
}

export function openPromptModal(prompt = null) {
  const { tools } = getState();
  const isEdit = Boolean(prompt);
  const form = document.createElement("form");
  form.className = "form-grid";

  const toolOptions = [
    '<option value="">Nenhuma (apenas copiar)</option>',
    ...tools.map(
      (t) =>
        `<option value="${escapeHtml(t.id)}" ${prompt?.defaultToolId === t.id ? "selected" : ""}>${escapeHtml(t.name)}</option>`
    ),
  ].join("");

  form.innerHTML = `
    <div class="form-row-2">
      <div class="field">
        <label for="prTitle">Título</label>
        <input id="prTitle" name="title" required value="${escapeHtml(prompt?.title || "")}" placeholder="Ex.: Revisão crítica" />
      </div>
      <div class="field">
        <label for="prCat">Categoria</label>
        <input id="prCat" name="category" value="${escapeHtml(prompt?.category || "Geral")}" placeholder="Análise, Código..." />
      </div>
    </div>
    <div class="field">
      <label for="prTool">Ferramenta preferida</label>
      <select id="prTool" name="defaultToolId">${toolOptions}</select>
    </div>
    <div class="field">
      <label for="prContent">Texto do Prompt</label>
      <textarea id="prContent" name="content" rows="5" required placeholder="Escreve o prompt reutilizável...">${escapeHtml(prompt?.content || "")}</textarea>
    </div>
    <div class="form-actions">
      <button type="button" class="btn btn-outline btn-sm" data-cancel>Cancelar</button>
      <button type="submit" class="btn btn-primary btn-sm">${isEdit ? "Guardar Prompt" : "Guardar Novo Prompt"}</button>
    </div>
  `;

  form.querySelector("[data-cancel]").addEventListener("click", closeEditorModal);
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    upsertPrompt({
      id: prompt?.id,
      title: String(fd.get("title")).trim(),
      category: String(fd.get("category") || "Geral").trim(),
      defaultToolId: String(fd.get("defaultToolId") || ""),
      content: String(fd.get("content")).trim(),
    });
    closeEditorModal();
    showToast(isEdit ? "Prompt atualizado." : "Prompt guardado.");
  });

  openEditorModal(isEdit ? "Editar Prompt" : "Novo Prompt", form);
}

export function openWindowHelpModal() {
  const wrap = document.createElement("div");
  wrap.innerHTML = `
    <ul class="help-list">
      <li><strong>Permissão de Pop-ups (1 vez):</strong> Para lançar 2 ou mais ferramentas web em simultâneo, o browser bloqueia a 2.ª janela por omissão. Permite sempre pop-ups para este domínio na barra de endereço.</li>
      <li><strong>Apps Desktop & Deadliner:</strong> Cartões com <code>APP</code> ou <code>LOCAL</code> usam protocolos URI (<code>vscode://</code>, <code>claude://</code>, <code>antigravity://</code>, <code>zed://</code>, <code>deadliner://open</code>). Para o Deadliner arrancar automaticamente pelo site, executa <code>python3 manage.py install-deadliner-uri</code> uma única vez. Usa o ícone de globo para abrir o URL diretamente no browser.</li>
      <li><strong>Reordenar por Caixa:</strong> Arrasta qualquer cartão e larga-o diretamente em cima da caixa de destino para ocupar essa posição exata.</li>
      <li><strong>Controlo de Sessão:</strong> Todas as janelas web abertas a partir desta página aparecem na barra superior, permitindo focar ou fechar todas num clique.</li>
    </ul>
  `;
  openEditorModal("Modo Multi-Janela & Apps Locais", wrap);
}

export function confirmDeleteTool(tool) {
  if (confirm(`Remover "${tool.name}" do catálogo?`)) {
    deleteTool(tool.id);
    showToast(`"${tool.name}" removida.`);
  }
}

export function confirmDeleteWorkspace(ws) {
  if (confirm(`Remover o workspace "${ws.name}"?`)) {
    deleteWorkspace(ws.id);
    showToast(`Workspace "${ws.name}" removido.`);
  }
}

export function confirmDeletePrompt(prompt) {
  if (confirm(`Remover o prompt "${prompt.title}"?`)) {
    deletePrompt(prompt.id);
    showToast(`Prompt "${prompt.title}" removido.`);
  }
}
