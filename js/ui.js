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
import {
  renderToolBannerVisual,
  renderToolMiniLogo,
  bindLogoFallbacks,
} from "./brandIcons.js";
import { attachGridDragReorder, wasRecentlyDragged } from "./dragReorder.js";

const LAYOUT_LABELS = {
  auto: "Automático",
  "split-50": "50% / 50%",
  "split-60-40": "60% / 40%",
  "cols-3": "3 Colunas",
  "grid-2x2": "Grelha 2×2",
};

const CATEGORY_ICON_SYMBOLS = {
  sparkles: "#i-sparkles",
  layers: "#i-layers",
  "file-text": "#i-file-text",
  code: "#i-code",
  rocket: "#i-rocket",
  folder: "#i-folder",
  terminal: "#i-terminal",
  grid: "#i-grid",
  globe: "#i-globe",
};

const expandedPrompts = new Set();

export function showToast(message, type = "info") {
  const stack = document.getElementById("toastStack");
  const el = document.createElement("div");
  el.className = `toast ${type}`;
  el.textContent = message;
  stack.appendChild(el);
  setTimeout(() => {
    el.classList.add("is-leaving");
    setTimeout(() => el.remove(), 220);
  }, 3400);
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

function resolveCategoryIconSymbol(cat) {
  if (cat?.icon && CATEGORY_ICON_SYMBOLS[cat.icon]) {
    return CATEGORY_ICON_SYMBOLS[cat.icon];
  }
  if (cat?.id === "projects") return "#i-rocket";
  return "#i-folder";
}

export function extractPromptVariables(content = "") {
  const matches = String(content).matchAll(/\{\{\s*([^{}\n]+?)\s*\}\}/g);
  const unique = [];
  const seen = new Set();
  for (const m of matches) {
    const key = m[1].trim();
    if (key && !seen.has(key)) {
      seen.add(key);
      unique.push(key);
    }
  }
  return unique;
}

function formatPromptPreviewHtml(content = "") {
  const escaped = escapeHtml(content);
  return escaped.replace(
    /\{\{\s*([^{}\n]+?)\s*\}\}/g,
    '<span class="prompt-var-chip">{{$1}}</span>'
  );
}

function syncTopbarPrimaryAction(currentView) {
  const btnTool = document.getElementById("newToolBtn");
  const btnWs = document.getElementById("newWorkspaceBtn");
  const btnPrompt = document.getElementById("newPromptBtn");
  if (!btnTool || !btnWs || !btnPrompt) return;

  const activeBtn =
    currentView === "workspaces"
      ? btnWs
      : currentView === "prompts"
        ? btnPrompt
        : btnTool;

  [btnTool, btnWs, btnPrompt].forEach((btn) => {
    const isPrimary = btn === activeBtn;
    btn.classList.toggle("btn-primary", isPrimary);
    btn.classList.toggle("btn-secondary", !isPrimary);
  });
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
    const iconHref = resolveCategoryIconSymbol(cat);
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `nav-item${currentView === `cat:${cat.id}` ? " active" : ""}`;
    btn.title = cat.name;
    btn.innerHTML = `
      <svg class="icon nav-icon"><use href="${iconHref}"></use></svg>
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
    chip.innerHTML = `${renderToolMiniLogo(tool, 14, { framed: true })}<span>${escapeHtml(tool.name)}</span>`;
    chip.title = `Focar janela de ${tool.name}`;
    chip.addEventListener("click", () => onFocus(tool.id));
    chips.appendChild(chip);
  });
  bindLogoFallbacks(chips);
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

function createToolCard(
  tool,
  { index, isSelected, onOpen, onOpenWeb, onToggleSelect, onEdit, onDelete, onPin }
) {
  const prefs = getPrefs();
  const card = document.createElement("article");
  card.className = `tool-card${isSelected ? " selected" : ""}`;
  card.dataset.toolId = tool.id;
  card.style.setProperty("--i", String(index));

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
    ? `<kbd class="shortcut-kbd" title="Atalho de teclado (${escapeHtml(tool.shortcut)})">${escapeHtml(tool.shortcut)}</kbd>`
    : "";

  const desktopBadge = tool.isDesktopApp
    ? `<span class="desktop-pill" title="Lançado via protocolo local (${escapeHtml(tool.protocolUrl || "URI")})">${tool.id === "deadliner" ? "Local" : "App"}</span>`
    : "";

  const webFallbackBtn = tool.isDesktopApp && tool.protocolUrl && /^https?:\/\//i.test(tool.url || "")
    ? `<button type="button" class="card-icon-btn" data-action="open-web" title="Abrir diretamente no browser (${escapeHtml(getDomain(tool.url))})" aria-label="Abrir no browser">
         <svg class="icon"><use href="#i-globe"></use></svg>
       </button>`
    : "";

  const pinClass = tool.pinned ? "card-icon-btn pinned" : "card-icon-btn";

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
        <button type="button" class="${pinClass}" data-action="pin" title="${tool.pinned ? "Desafixar ferramenta" : "Fixar ferramenta"}" aria-label="Fixar ferramenta">
          <svg class="icon"><use href="${tool.pinned ? "#i-star-fill" : "#i-star"}"></use></svg>
        </button>
        <button type="button" class="card-icon-btn" data-action="edit" title="Editar ferramenta" aria-label="Editar ferramenta">
          <svg class="icon"><use href="#i-edit"></use></svg>
        </button>
      </div>
    </div>

    <div class="tool-banner" style="--banner-bg:${escapeHtml(bannerBg)}" data-action="banner-open" role="button" tabindex="0" title="Abrir ${escapeHtml(tool.name)} (arrasta para reordenar)">
      ${renderToolBannerVisual(tool)}
    </div>

    ${descHtml}
    ${tagsHtml}

    <div class="tool-card-footer">
      <label class="select-toggle" title="Selecionar 2 ou mais ferramentas para abrir lado a lado">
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

  bindLogoFallbacks(card);

  const banner = card.querySelector("[data-action='banner-open']");
  banner.addEventListener("click", () => {
    if (wasRecentlyDragged()) return;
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

function resolveWorkspaceLayoutClass(ws, count) {
  if (ws.layout === "split-60-40" && count === 2) return "ws-layout-60-40";
  if (ws.layout === "cols-3" || (ws.layout === "auto" && count === 3)) return "ws-layout-cols-3";
  if (ws.layout === "grid-2x2" || count >= 4) return "ws-layout-grid-2x2";
  if (count === 1) return "ws-layout-single";
  return "ws-layout-50-50";
}

function createWorkspaceCard(ws, allTools, index, { onLaunch, onEdit, onDelete }) {
  const card = document.createElement("article");
  card.className = "workspace-card";
  card.style.setProperty("--i", String(index));

  const resolvedTools = ws.toolIds
    .map((id) => allTools.find((t) => t.id === id))
    .filter(Boolean);

  const layoutCls = resolveWorkspaceLayoutClass(ws, resolvedTools.length);

  const previewPanesHtml = resolvedTools.length
    ? resolvedTools
        .slice(0, 4)
        .map(
          (t) => `
          <div class="ws-preview-pane" style="--pane-bg:${escapeHtml(t.bannerBg || "#f4f6fb")}" title="${escapeHtml(t.name)}">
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
      <button type="button" class="btn btn-primary btn-xs btn-pill" data-action="launch">
        <span>Lançar (${resolvedTools.length})</span>
        <svg class="icon"><use href="#i-arrow-up-right"></use></svg>
      </button>
    </div>
  `;

  bindLogoFallbacks(card);

  const stage = card.querySelector("[data-action='stage-launch']");
  stage.addEventListener("click", () => onLaunch(ws, resolvedTools));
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

function createPromptCard(
  prompt,
  allTools,
  index,
  { onCopy, onCopyAndOpen, onRunVariables, onPin, onDuplicate, onEdit, onDelete }
) {
  const card = document.createElement("article");
  card.className = `prompt-card${prompt.pinned ? " is-pinned-prompt" : ""}`;
  card.style.setProperty("--i", String(index));

  const defaultTool = allTools.find((t) => t.id === prompt.defaultToolId);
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
          <span class="tag-pill">${escapeHtml(prompt.category || "Geral")}</span>
        </div>
        <div class="prompt-meta-row">
          ${toolBadgeHtml}
          <span class="prompt-meta-dot" aria-hidden="true">·</span>
          <span class="prompt-meta-text">${words} ${words === 1 ? "palavra" : "palavras"}</span>
          ${varsBadgeHtml}
        </div>
      </div>

      <div class="tool-top-actions">
        <button type="button" class="card-icon-btn${prompt.pinned ? " pinned" : ""}" data-action="pin" title="Fixar prompt" aria-label="Fixar prompt">
          <svg class="icon"><use href="${prompt.pinned ? "#i-star-fill" : "#i-star"}"></use></svg>
        </button>
        <button type="button" class="card-icon-btn" data-action="duplicate" title="Duplicar prompt" aria-label="Duplicar prompt">
          <svg class="icon"><use href="#i-copy"></use></svg>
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
            ? `<button type="button" class="btn btn-secondary btn-xs btn-pill" data-action="fill-vars" title="Preencher variáveis antes de copiar">
                 <svg class="icon"><use href="#i-sparkles"></use></svg>
                 <span>Preencher</span>
               </button>`
            : ""
        }
      </div>
      <div class="prompt-footer-actions">
        <button type="button" class="btn btn-secondary btn-xs btn-pill" data-action="copy">
          <svg class="icon"><use href="#i-copy"></use></svg>
          <span>Copiar</span>
        </button>
        ${
          defaultTool
            ? `<button type="button" class="btn btn-primary btn-xs btn-pill prompt-open-btn" data-action="copy-open" title="Copiar e abrir ${escapeHtml(defaultTool.name)}">
                 ${renderToolMiniLogo(defaultTool, 14, { framed: true })}
                 <span class="prompt-open-label">Copiar + Abrir</span>
                 <svg class="icon"><use href="#i-arrow-up-right"></use></svg>
               </button>`
            : ""
        }
      </div>
    </div>
  `;

  bindLogoFallbacks(card);

  const copyBtn = card.querySelector("[data-action='copy']");
  copyBtn.addEventListener("click", async () => {
    const ok = await onCopy(prompt);
    if (ok) {
      const original = copyBtn.innerHTML;
      copyBtn.classList.add("is-copied");
      copyBtn.innerHTML = '<svg class="icon"><use href="#i-check"></use></svg><span>Copiado</span>';
      setTimeout(() => {
        copyBtn.classList.remove("is-copied");
        copyBtn.innerHTML = original;
      }, 1500);
    }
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

  card.querySelector("[data-action='pin']").addEventListener("click", () => onPin(prompt.id));
  card.querySelector("[data-action='duplicate']").addEventListener("click", () => onDuplicate(prompt.id));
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
  promptCategoryFilter,
  sortMode,
  selectedIds,
  animate = false,
  handlers,
}) {
  const { categories, tools, workspaces, prompts } = getState();
  const root = document.getElementById("contentRoot");
  const titleEl = document.getElementById("viewTitle");
  const subtitleEl = document.getElementById("viewSubtitle");
  const toolsFilterControls = document.getElementById("toolsFilterControls");
  const catFilterSelect = document.getElementById("categoryFilterSelect");
  const searchInput = document.getElementById("inlineSearchInput");
  const q = query.trim().toLowerCase();

  syncTopbarPrimaryAction(currentView);

  root.innerHTML = "";
  root.classList.remove("view-enter");
  if (animate) {
    void root.offsetWidth;
    root.classList.add("view-enter");
  }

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
    if (searchInput) searchInput.placeholder = "Filtrar workspaces por nome, descrição ou ferramenta...";

    const filtered = workspaces.filter((ws) => {
      if (!q) return true;
      const toolNames = ws.toolIds
        .map((id) => tools.find((t) => t.id === id)?.name || "")
        .join(" ")
        .toLowerCase();
      return (
        ws.name.toLowerCase().includes(q) ||
        (ws.description || "").toLowerCase().includes(q) ||
        toolNames.includes(q)
      );
    });

    if (!filtered.length) {
      root.innerHTML = '<div class="empty-state">Nenhum workspace encontrado. Cria um novo no botão "+ Workspace".</div>';
      return;
    }

    const grid = document.createElement("div");
    grid.className = `workspaces-grid${animate ? " cards-stagger" : ""}`;
    filtered.forEach((ws, idx) => grid.appendChild(createWorkspaceCard(ws, tools, idx, handlers.workspace)));
    root.appendChild(grid);
    return;
  }

  if (currentView === "prompts") {
    titleEl.textContent = "Biblioteca de Prompts";
    subtitleEl.textContent = "Prompts reutilizáveis com variáveis {{dinâmicas}}, cópia instantânea e abertura direta.";
    if (searchInput) searchInput.placeholder = "Filtrar prompts por título, categoria ou conteúdo...";

    const catCounts = new Map();
    let pinnedCount = 0;
    prompts.forEach((p) => {
      if (p.pinned) pinnedCount += 1;
      const cat = (p.category || "Geral").trim() || "Geral";
      catCounts.set(cat, (catCounts.get(cat) || 0) + 1);
    });

    const bar = document.createElement("div");
    bar.className = "prompts-filter-pills";

    const addPill = (id, label, count) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `prompt-cat-pill${promptCategoryFilter === id ? " active" : ""}`;
      btn.innerHTML = `<span>${escapeHtml(label)}</span><span class="pill-count">${count}</span>`;
      btn.addEventListener("click", () => handlers.prompt.onFilterCategory(id));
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
        p.title.toLowerCase().includes(q) ||
        p.content.toLowerCase().includes(q) ||
        (p.category || "").toLowerCase().includes(q)
      );
    });

    filtered = [...filtered].sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)));

    if (!filtered.length) {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      empty.textContent = prompts.length
        ? "Nenhum prompt corresponde ao filtro atual."
        : 'Nenhum prompt guardado. Clica em "+ Prompt" para criar o primeiro.';
      root.appendChild(empty);
      return;
    }

    const grid = document.createElement("div");
    grid.className = `prompts-grid${animate ? " cards-stagger" : ""}`;
    filtered.forEach((p, idx) => grid.appendChild(createPromptCard(p, tools, idx, handlers.prompt)));
    root.appendChild(grid);
    return;
  }

  if (searchInput) searchInput.placeholder = "Filtrar por nome, domínio, categoria ou tag...";
  let filteredTools = tools.filter(matchesTool);

  if (currentView === "pinned") {
    titleEl.textContent = "Fixadas";
    subtitleEl.textContent = "Ferramentas prioritárias · arrasta para reorganizar e mantém scroll fluido.";
    filteredTools = filteredTools.filter((t) => t.pinned);
  } else if (currentView.startsWith("cat:")) {
    const catId = currentView.slice(4);
    const cat = categories.find((c) => c.id === catId);
    titleEl.textContent = cat ? cat.name : "Categoria";
    subtitleEl.textContent = "Ferramentas filtradas por categoria · arrasta para reorganizar.";
    filteredTools = filteredTools.filter((t) => t.category === catId);
  } else {
    titleEl.textContent = "Ferramentas";
    subtitleEl.textContent = `${tools.length} ferramentas · top 10 com atalhos automáticos 1–9 e 0 · arrasta para reorganizar.`;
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

  const grid = document.createElement("div");
  grid.className = `cards-grid${animate ? " cards-stagger" : ""}`;
  filteredTools.forEach((tool, idx) =>
    grid.appendChild(
      createToolCard(tool, {
        index: idx,
        isSelected: selectedIds.has(tool.id),
        ...handlers.tool,
      })
    )
  );
  root.appendChild(grid);

  const isLiveTopShortcuts =
    currentView === "all" && !q && (!categoryFilter || categoryFilter === "all") && sortMode === "default";

  attachGridDragReorder(grid, {
    liveShortcuts: isLiveTopShortcuts,
    onCommitOrder: (finalOrderedIds) => handlers.tool.onCommitOrder(finalOrderedIds),
  });
}

/* ==================== MODAIS ==================== */
let modalCloseTimer = null;

export function openEditorModal(title, contentNode, { subtitle = "", wide = false } = {}) {
  const modal = document.getElementById("editorModal");
  const dialog = document.getElementById("editorModalDialog");
  const subEl = document.getElementById("editorModalSub");

  if (modalCloseTimer) {
    clearTimeout(modalCloseTimer);
    modalCloseTimer = null;
  }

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

  modal.classList.remove("hidden", "is-closing");
}

export function closeEditorModal() {
  const modal = document.getElementById("editorModal");
  if (modal.classList.contains("hidden") || modal.classList.contains("is-closing")) return;
  modal.classList.add("is-closing");
  modalCloseTimer = setTimeout(() => {
    modal.classList.add("hidden");
    modal.classList.remove("is-closing");
    modalCloseTimer = null;
  }, 170);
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

  const autoShortcutInfo = tool?.shortcut
    ? `Tecla ${tool.shortcut} (automático pela posição)`
    : "Automático nas 10 primeiras posições (1–9, 0)";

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
        <label>Atalho de teclado</label>
        <input type="text" value="${escapeHtml(autoShortcutInfo)}" disabled class="input-muted" />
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
        ${renderToolMiniLogo(t, 16, { framed: true })}
        <span class="checkbox-pill-label">${escapeHtml(t.name)}</span>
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

  bindLogoFallbacks(form);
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

  openEditorModal(isEdit ? "Editar Workspace" : "Novo Workspace", form, { wide: true });
}

export function openPromptModal(prompt = null) {
  const { tools, prompts } = getState();
  const isEdit = Boolean(prompt);
  const form = document.createElement("form");
  form.className = "form-grid";

  const existingCats = Array.from(
    new Set(["Análise", "Código", "Escrita", "Estudo", "Investigação", "Produtividade", ...prompts.map((p) => p.category || "Geral")])
  ).sort((a, b) => a.localeCompare(b, "pt"));

  const catDatalist = existingCats.map((c) => `<option value="${escapeHtml(c)}"></option>`).join("");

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
        <input id="prTitle" name="title" required value="${escapeHtml(prompt?.title || "")}" placeholder="Ex.: Revisão crítica de código" />
      </div>
      <div class="field">
        <label for="prCat">Categoria</label>
        <input id="prCat" name="category" list="promptCatSuggestions" value="${escapeHtml(prompt?.category || "Geral")}" placeholder="Análise, Código..." />
        <datalist id="promptCatSuggestions">${catDatalist}</datalist>
      </div>
    </div>
    <div class="field">
      <label for="prTool">Ferramenta preferida</label>
      <select id="prTool" name="defaultToolId">${toolOptions}</select>
    </div>
    <div class="field">
      <div class="field-label-row">
        <label for="prContent">Texto do Prompt</label>
        <span class="field-hint" id="prVarHint">Usa {{variavel}} para campos preenchíveis</span>
      </div>
      <textarea id="prContent" name="content" rows="6" required placeholder="Ex.: Analisa o seguinte {{codigo}} e identifica bugs críticos...">${escapeHtml(prompt?.content || "")}</textarea>
    </div>
    <label class="select-toggle">
      <input type="checkbox" name="pinned" ${prompt?.pinned ? "checked" : ""} />
      <span>Fixar este prompt no topo da biblioteca</span>
    </label>
    <div class="form-actions">
      <button type="button" class="btn btn-outline btn-sm" data-cancel>Cancelar</button>
      <button type="submit" class="btn btn-primary btn-sm">${isEdit ? "Guardar Prompt" : "Guardar Novo Prompt"}</button>
    </div>
  `;

  const contentInput = form.querySelector("#prContent");
  const varHint = form.querySelector("#prVarHint");
  const syncVarHint = () => {
    const vars = extractPromptVariables(contentInput.value);
    varHint.textContent = vars.length
      ? `Variáveis detetadas: ${vars.map((v) => `{{${v}}}`).join(", ")}`
      : "Usa {{variavel}} para campos preenchíveis";
  };
  contentInput.addEventListener("input", syncVarHint);
  syncVarHint();

  form.querySelector("[data-cancel]").addEventListener("click", closeEditorModal);
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    upsertPrompt({
      id: prompt?.id,
      title: String(fd.get("title")).trim(),
      category: String(fd.get("category") || "Geral").trim() || "Geral",
      defaultToolId: String(fd.get("defaultToolId") || ""),
      content: String(fd.get("content")).trim(),
      pinned: fd.get("pinned") === "on",
    });
    closeEditorModal();
    showToast(isEdit ? "Prompt atualizado." : "Prompt guardado.");
  });

  openEditorModal(isEdit ? "Editar Prompt" : "Novo Prompt", form, { wide: true });
}

export function openPromptRunnerModal(prompt, preferredTool, { onCopyRaw, onOpenWithText }) {
  const { tools } = getState();
  const vars = extractPromptVariables(prompt.content);
  const form = document.createElement("form");
  form.className = "form-grid";

  const fieldsHtml = vars
    .map(
      (v, i) => `
      <div class="field">
        <label for="varInput_${i}">${escapeHtml(v)}</label>
        <textarea id="varInput_${i}" data-var-name="${escapeHtml(v)}" rows="2" placeholder="Valor para {{${escapeHtml(v)}}}..."></textarea>
      </div>
    `
    )
    .join("");

  const toolOptions = [
    '<option value="">Apenas copiar (não abrir ferramenta)</option>',
    ...tools.map(
      (t) =>
        `<option value="${escapeHtml(t.id)}" ${preferredTool?.id === t.id ? "selected" : ""}>${escapeHtml(t.name)}</option>`
    ),
  ].join("");

  form.innerHTML = `
    ${fieldsHtml}
    <div class="field">
      <label for="runnerToolSelect">Abrir ferramenta após copiar</label>
      <select id="runnerToolSelect">${toolOptions}</select>
    </div>
    <div class="field">
      <label>Pré-visualização final</label>
      <div class="prompt-body prompt-runner-preview" id="runnerPreview"></div>
    </div>
    <div class="form-actions">
      <button type="button" class="btn btn-outline btn-sm" data-cancel>Cancelar</button>
      <button type="button" class="btn btn-secondary btn-sm" id="runnerCopyOnlyBtn">Copiar Final</button>
      <button type="submit" class="btn btn-primary btn-sm" id="runnerLaunchBtn">Copiar + Abrir</button>
    </div>
  `;

  const previewEl = form.querySelector("#runnerPreview");
  const toolSelect = form.querySelector("#runnerToolSelect");
  const launchBtn = form.querySelector("#runnerLaunchBtn");

  const buildFinalText = () => {
    let output = prompt.content;
    form.querySelectorAll("[data-var-name]").forEach((input) => {
      const name = input.dataset.varName;
      const val = input.value;
      if (val) {
        const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        output = output.replace(new RegExp(`\\{\\{\\s*${escapedName}\\s*\\}\\}`, "g"), val);
      }
    });
    return output;
  };

  const syncPreview = () => {
    previewEl.innerHTML = formatPromptPreviewHtml(buildFinalText());
    const chosen = tools.find((t) => t.id === toolSelect.value);
    launchBtn.textContent = chosen ? `Copiar + ${chosen.name}` : "Copiar Final";
  };

  form.querySelectorAll("[data-var-name]").forEach((el) => el.addEventListener("input", syncPreview));
  toolSelect.addEventListener("change", syncPreview);
  syncPreview();

  form.querySelector("[data-cancel]").addEventListener("click", closeEditorModal);
  form.querySelector("#runnerCopyOnlyBtn").addEventListener("click", async () => {
    await onCopyRaw(buildFinalText());
    closeEditorModal();
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const chosen = tools.find((t) => t.id === toolSelect.value) || null;
    await onOpenWithText(buildFinalText(), chosen);
    closeEditorModal();
  });

  openEditorModal(`Preencher: ${prompt.title}`, form, {
    subtitle: "Substitui as variáveis dinâmicas e envia diretamente para a tua ferramenta.",
    wide: true,
  });

  const firstInput = form.querySelector("[data-var-name]");
  if (firstInput) setTimeout(() => firstInput.focus(), 40);
}

export function openWindowHelpModal() {
  const wrap = document.createElement("div");
  wrap.innerHTML = `
    <ul class="help-list">
      <li><strong>Atalhos Automáticos (1–9 e 0):</strong> As 10 primeiras ferramentas da grelha recebem automaticamente os atalhos <code>1</code> a <code>9</code> e <code>0</code>. Basta arrastares uma ferramenta para as duas primeiras linhas para atualizar o seu número.</li>
      <li><strong>Arrastar + Scroll Automático:</strong> Segura e arrasta qualquer cartão sobre os outros — a grelha reorganiza-se em tempo real com animação suave. Aproxima o cursor do topo ou do fundo do ecrã (ou usa a roda do rato) para fazer scroll enquanto seguras o cartão.</li>
      <li><strong>Permissão de Pop-ups (1 vez):</strong> Para lançar 2 ou mais ferramentas web em simultâneo, permite sempre pop-ups para este domínio na barra de endereço.</li>
      <li><strong>Apps Desktop & Deadliner:</strong> Cartões com <code>APP</code> ou <code>LOCAL</code> usam protocolos URI (<code>vscode://</code>, <code>claude://</code>, <code>antigravity://</code>, <code>zed://</code>, <code>deadliner://open</code>). Usa o ícone de globo para abrir diretamente no browser.</li>
    </ul>
  `;
  openEditorModal("Modo Multi-Janela, Atalhos & Apps Locais", wrap);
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
