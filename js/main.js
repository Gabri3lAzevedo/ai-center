import {
  initState,
  subscribe,
  onStorageError,
  onOfflineSyncFail,
  getState,
  getToolsMap,
  canResetToDefaults,
  togglePinTool,
  togglePinPrompt,
  duplicatePrompt,
  applyVisibleToolOrder,
  resetToDefaults,
  exportCatalogJson,
  previewImportCatalogJson,
  commitImportedCatalog,
} from "./state.js";

import {
  loadPrefs,
  applyPrefs,
  getPrefs,
  updatePrefs,
  toggleDarkLight,
  subscribePrefs,
  onPrefsStorageError,
} from "./prefs.js";

import {
  openTool,
  launchGroup,
  onWindowsChange,
  focusToolWindow,
  closeAllWindows,
  untrackToolWindow,
} from "./windowManager.js";

import {
  TOP_SHORTCUT_KEYS,
  MAX_IMPORT_BYTES,
  escapeHtml,
  debounce,
  getToolShortcutByIndex,
  extractPromptVariables,
} from "./utils.js";

import {
  showToast,
  showModalBackdrop,
  hideModalBackdrop,
  isAnyModalOpen,
  openPrefsModal,
  openToolModal,
  openWorkspaceModal,
  openPromptModal,
  openPromptRunnerModal,
  openWindowHelpModal,
  closeEditorModal,
  confirmDeleteTool,
  confirmDeleteWorkspace,
  confirmDeletePrompt,
} from "./modals.js";

import {
  initRailTooltips,
  renderSidebar,
  renderActiveWindows,
  renderSelectionBar,
  syncTopbarPrimaryAction,
  syncLaunchModeButtons,
} from "./views/sidebarView.js";

import {
  renderToolsView,
  cleanupToolsView,
  updateToolCardSelectionDom,
  clearToolSelectionsDom,
} from "./views/toolsView.js";

import { renderWorkspacesView } from "./views/workspacesView.js";
import { renderPromptsView, clearExpandedPrompts } from "./views/promptsView.js";
import { initShortcuts } from "./shortcuts.js";

let currentView = "all";
let searchQuery = "";
let categoryFilter = "all";
let promptCategoryFilter = "all";
let sortMode = "default";
const selectedIds = new Set();

let cmdActiveIndex = 0;
let cmdItems = [];

function getLaunchMode() {
  return getPrefs().launchMode;
}

function setMobileSidebar(open) {
  document.getElementById("sidebar").classList.toggle("open", open);
  const overlay = document.getElementById("sidebarOverlay");
  overlay.classList.toggle("open", open);
  overlay.setAttribute("aria-hidden", String(!open));
}

function syncClearFiltersButton() {
  const btn = document.getElementById("clearFiltersBtn");
  if (!btn) return;
  const isToolView = currentView === "all" || currentView === "pinned" || currentView.startsWith("cat:");
  const hasActiveFilter =
    Boolean(searchQuery.trim()) ||
    (currentView === "all" && categoryFilter !== "all") ||
    (isToolView && sortMode !== "default") ||
    (currentView === "prompts" && promptCategoryFilter !== "all");
  btn.classList.toggle("hidden", !hasActiveFilter);
}

function clearActiveFilters() {
  searchQuery = "";
  const searchInput = document.getElementById("inlineSearchInput");
  if (searchInput) searchInput.value = "";

  if (currentView === "all") {
    categoryFilter = "all";
    const catSelect = document.getElementById("categoryFilterSelect");
    if (catSelect) catSelect.value = "all";
  }

  if (currentView === "all" || currentView === "pinned" || currentView.startsWith("cat:")) {
    sortMode = "default";
    const sortSelect = document.getElementById("sortToolsSelect");
    if (sortSelect) sortSelect.value = "default";
  }

  if (currentView === "prompts") {
    promptCategoryFilter = "all";
  }

  renderContentOnly({ animate: true });
}

function handleOpenTool(tool, forceWeb = false) {
  const res = openTool(tool, { mode: getLaunchMode(), forceWeb });
  if (res.invalidUrl) {
    showToast(`URL ou protocolo bloqueado por segurança em "${tool.name}".`, "error");
  } else if (res.desktop) {
    showToast(`A invocar ${tool.name} (${res.protocol})...`);
  } else if (res.blocked) {
    showToast("Pop-up bloqueado pelo browser. Permite pop-ups para este domínio.", "warn");
  }
}

function handleLaunchGroup(tools, layout = "auto") {
  if (!tools.length) {
    showToast("Nenhuma ferramenta válida neste workspace.", "warn");
    return;
  }
  const { opened, blocked, desktop, invalid } = launchGroup(tools, { layout, mode: getLaunchMode() });
  if (invalid > 0) {
    showToast(`Ignoradas ${invalid} ferramentas com URL/protocolo não permitido.`, "error");
  }
  if (blocked > 0) {
    showToast(
      `Abertas ${opened}, bloqueadas ${blocked}. Permite pop-ups na barra de endereço para abrir várias janelas em simultâneo.`,
      "warn"
    );
  } else if (opened > 0 || desktop > 0) {
    const parts = [];
    if (opened) parts.push(`${opened} ${opened === 1 ? "janela" : "janelas"}`);
    if (desktop) parts.push(`${desktop} app local`);
    showToast(`Workspace lançado (${parts.join(" + ")}).`);
  }
}

function handleCommitToolOrder(finalOrderedIds) {
  const wasSorted = sortMode !== "default";
  if (wasSorted) {
    sortMode = "default";
    const sortSelect = document.getElementById("sortToolsSelect");
    if (sortSelect) sortSelect.value = "default";
  }
  applyVisibleToolOrder(finalOrderedIds);
  if (wasSorted) {
    showToast('Ordem guardada e atalhos 1–0 atualizados ("Padrão").');
  }
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

function openPromptRunnerFlow(prompt, preferredTool) {
  openPromptRunnerModal(prompt, preferredTool, {
    onCopyRaw: async (text) => {
      const ok = await copyText(text);
      showToast(ok ? "Prompt preenchido copiado." : "Falha ao copiar prompt.", ok ? "info" : "error");
    },
    onOpenWithText: async (text, chosenTool) => {
      const ok = await copyText(text);
      if (chosenTool) {
        handleOpenTool(chosenTool, false);
        showToast(
          ok
            ? `Prompt preenchido copiado e ${chosenTool.name} aberto.`
            : `${chosenTool.name} aberto, mas falhou ao copiar o prompt.`,
          ok ? "info" : "warn"
        );
      } else {
        showToast(
          ok ? "Prompt preenchido copiado para o clipboard." : "Falha ao copiar prompt.",
          ok ? "info" : "error"
        );
      }
    },
  });
}

function triggerExport() {
  const blob = new Blob([exportCatalogJson()], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "catalog.json";
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast("catalog.json exportado. Substitui em data/catalog.json para sincronizar.");
}

function triggerImport() {
  document.getElementById("importFileInput").click();
}

function resetTransientFilters() {
  const { categories, prompts } = getState();
  selectedIds.clear();
  clearExpandedPrompts();
  if (categoryFilter !== "all" && !categories.some((c) => c.id === categoryFilter)) {
    categoryFilter = "all";
  }
  if (
    promptCategoryFilter !== "all" &&
    promptCategoryFilter !== "__pinned" &&
    !prompts.some((p) => ((p.category || "Geral").trim() || "Geral") === promptCategoryFilter)
  ) {
    promptCategoryFilter = "all";
  }
  if (currentView.startsWith("cat:") && !categories.some((c) => c.id === currentView.slice(4))) {
    currentView = "all";
  }
}

function triggerResetCatalog() {
  if (!canResetToDefaults()) {
    showToast("Impossível repor em modo offline: catálogo do repositório indisponível.", "warn");
    return;
  }
  if (confirm("Repor ferramentas, workspaces e prompts originais do repositório?")) {
    if (resetToDefaults()) {
      resetTransientFilters();
      closeEditorModal();
      showToast("Catálogo reposto para os valores originais.");
    } else {
      showToast("Catálogo original indisponível.", "warn");
    }
  }
}

function renderContentOnly({ animate = false } = {}) {
  const { categories, tools, workspaces, prompts } = getState();
  const toolsById = getToolsMap();
  const root = document.getElementById("contentRoot");
  const titleEl = document.getElementById("viewTitle");
  const subtitleEl = document.getElementById("viewSubtitle");
  const toolsFilterControls = document.getElementById("toolsFilterControls");
  const catFilterSelect = document.getElementById("categoryFilterSelect");
  const searchInput = document.getElementById("inlineSearchInput");

  syncTopbarPrimaryAction(currentView);
  syncClearFiltersButton();
  cleanupToolsView();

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

  if (currentView === "workspaces") {
    renderWorkspacesView({
      root,
      titleEl,
      subtitleEl,
      searchInput,
      query: searchQuery,
      animate,
      toolsById,
      workspaces,
      handlers: {
        onLaunch: (ws, resolvedTools) => handleLaunchGroup(resolvedTools, ws.layout),
        onEdit: (ws) => openWorkspaceModal(ws),
        onDelete: (ws) => confirmDeleteWorkspace(ws),
        onClearFilters: clearActiveFilters,
        onCreateNew: () => openWorkspaceModal(null),
      },
    });
    return;
  }

  if (currentView === "prompts") {
    renderPromptsView({
      root,
      titleEl,
      subtitleEl,
      searchInput,
      query: searchQuery,
      promptCategoryFilter,
      animate,
      toolsById,
      prompts,
      handlers: {
        onFilterCategory: (cat) => {
          promptCategoryFilter = cat;
          renderContentOnly({ animate: true });
        },
        onCopy: async (prompt) => {
          const ok = await copyText(prompt.content);
          showToast(ok ? "Prompt copiado para o clipboard." : "Falha ao copiar prompt.", ok ? "info" : "error");
          return ok;
        },
        onCopyAndOpen: async (prompt, tool) => {
          const ok = await copyText(prompt.content);
          handleOpenTool(tool, false);
          showToast(
            ok ? `Prompt copiado e ${tool.name} aberto.` : `${tool.name} aberto, mas falhou ao copiar o prompt.`,
            ok ? "info" : "warn"
          );
        },
        onRunVariables: (prompt, preferredTool) => openPromptRunnerFlow(prompt, preferredTool),
        onPin: (id) => togglePinPrompt(id),
        onDuplicate: (id) => {
          const copy = duplicatePrompt(id);
          if (copy) showToast(`Prompt duplicado: "${copy.title}".`);
        },
        onEdit: (prompt) => openPromptModal(prompt),
        onDelete: (prompt) => confirmDeletePrompt(prompt),
        onClearFilters: clearActiveFilters,
        onCreateNew: () => openPromptModal(null),
      },
    });
    return;
  }

  renderToolsView({
    root,
    titleEl,
    subtitleEl,
    searchInput,
    currentView,
    query: searchQuery,
    categoryFilter,
    sortMode,
    selectedIds,
    animate,
    categories,
    tools,
    handlers: {
      onOpen: (tool) => handleOpenTool(tool, false),
      onOpenWeb: (tool) => handleOpenTool(tool, true),
      onPin: (id) => togglePinTool(id),
      onEdit: (tool) => openToolModal(tool),
      onDelete: (tool) => {
        if (confirmDeleteTool(tool)) {
          selectedIds.delete(tool.id);
          untrackToolWindow(tool.id);
          renderSelectionBar(selectedIds);
        }
      },
      onToggleSelect: (id) => {
        const nowSelected = !selectedIds.has(id);
        if (nowSelected) selectedIds.add(id);
        else selectedIds.delete(id);
        updateToolCardSelectionDom(id, nowSelected);
        renderSelectionBar(selectedIds);
      },
      onCommitOrder: handleCommitToolOrder,
      onClearFilters: clearActiveFilters,
      onCreateNew: () => openToolModal(null),
      onGoAllTools: () => {
        currentView = "all";
        renderAll({ animate: true });
      },
    },
  });
}

function renderAll({ animate = false } = {}) {
  renderSidebar(currentView, (nextView) => {
    const changed = currentView !== nextView;
    currentView = nextView;
    setMobileSidebar(false);
    renderAll({ animate: changed });
  });

  const layoutSelect = document.getElementById("adhocLayoutSelect");
  if (layoutSelect && !layoutSelect.dataset.userTouched) {
    layoutSelect.value = getPrefs().defaultLayout || "auto";
  }

  renderSelectionBar(selectedIds);
  renderContentOnly({ animate });
}

/* ==================== COMMAND PALETTE ==================== */
function buildPaletteItems(query) {
  const { tools, workspaces, prompts } = getState();
  const toolsById = getToolsMap();
  const q = query.trim().toLowerCase();

  const toolItems = [];
  const wsItems = [];
  const promptItems = [];

  tools.forEach((tool, idx) => {
    if (
      !q ||
      tool.name.toLowerCase().includes(q) ||
      (tool.description || "").toLowerCase().includes(q) ||
      (tool.tags || []).some((t) => t.toLowerCase().includes(q))
    ) {
      const sc = getToolShortcutByIndex(idx);
      toolItems.push({
        type: sc ? `Tecla ${sc}` : tool.isDesktopApp ? "App Local" : "Ferramenta",
        title: tool.name,
        subtitle: tool.protocolUrl || tool.url,
        run: () => handleOpenTool(tool, false),
      });
    }
  });

  for (const ws of workspaces) {
    if (!q || ws.name.toLowerCase().includes(q) || (ws.description || "").toLowerCase().includes(q)) {
      wsItems.push({
        type: "Workspace",
        title: ws.name,
        subtitle: ws.description || `${ws.toolIds.length} ferramentas`,
        run: () => {
          const resolved = ws.toolIds.map((id) => toolsById.get(id)).filter(Boolean);
          handleLaunchGroup(resolved, ws.layout);
        },
      });
    }
  }

  for (const p of prompts) {
    if (!q || p.title.toLowerCase().includes(q) || p.content.toLowerCase().includes(q)) {
      const hasVars = extractPromptVariables(p.content).length > 0;
      const defaultTool = p.defaultToolId ? toolsById.get(p.defaultToolId) || null : null;
      promptItems.push({
        type: "Prompt",
        title: p.title,
        subtitle: hasVars ? "Preencher variáveis e copiar" : "Copiar para clipboard",
        run: async () => {
          if (hasVars) {
            openPromptRunnerFlow(p, defaultTool);
            return;
          }
          const ok = await copyText(p.content);
          showToast(
            ok ? `Prompt "${p.title}" copiado.` : "Falha ao copiar prompt.",
            ok ? "info" : "error"
          );
        },
      });
    }
  }

  if (!q) {
    return [
      ...toolItems.slice(0, 7),
      ...wsItems.slice(0, 4),
      ...promptItems.slice(0, 4),
    ];
  }

  const maxTotal = 16;
  const reservedWs = wsItems.slice(0, 4);
  const reservedPr = promptItems.slice(0, 4);
  const toolBudget = Math.max(4, maxTotal - reservedWs.length - reservedPr.length);
  const chosenTools = toolItems.slice(0, toolBudget);
  const remaining = maxTotal - chosenTools.length - reservedWs.length - reservedPr.length;

  return [
    ...chosenTools,
    ...reservedWs,
    ...reservedPr,
    ...(remaining > 0 ? wsItems.slice(4, 4 + remaining) : []),
    ...(remaining > 0 ? promptItems.slice(4, 4 + remaining) : []),
  ].slice(0, maxTotal);
}

function syncCmdActiveItem() {
  const list = document.getElementById("cmdResults");
  const buttons = list.querySelectorAll(".cmd-item");
  buttons.forEach((btn, idx) => {
    const active = idx === cmdActiveIndex;
    btn.classList.toggle("active", active);
    if (active) btn.scrollIntoView({ block: "nearest" });
  });
}

function renderCmdPalette() {
  const input = document.getElementById("cmdInput");
  const list = document.getElementById("cmdResults");
  cmdItems = buildPaletteItems(input.value);
  if (cmdActiveIndex >= cmdItems.length) cmdActiveIndex = 0;

  list.innerHTML = "";
  if (!cmdItems.length) {
    list.innerHTML = '<div class="empty-state" style="padding:18px">Sem resultados.</div>';
    return;
  }

  const frag = document.createDocumentFragment();
  cmdItems.forEach((item, idx) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `cmd-item${idx === cmdActiveIndex ? " active" : ""}`;
    btn.innerHTML = `
      <div>
        <div class="cmd-item-title">${escapeHtml(item.title)}</div>
        <div class="cmd-item-sub">${escapeHtml(item.subtitle)}</div>
      </div>
      <span class="cmd-type-badge">${escapeHtml(item.type)}</span>
    `;
    btn.addEventListener("mouseenter", () => {
      if (cmdActiveIndex !== idx) {
        cmdActiveIndex = idx;
        syncCmdActiveItem();
      }
    });
    btn.addEventListener("click", () => {
      closeCmdPalette();
      item.run();
    });
    frag.appendChild(btn);
  });
  list.appendChild(frag);
}

function openCmdPalette() {
  const modal = document.getElementById("cmdModal");
  const input = document.getElementById("cmdInput");
  showModalBackdrop(modal);
  input.value = "";
  cmdActiveIndex = 0;
  renderCmdPalette();
  requestAnimationFrame(() => input.focus());
}

function closeCmdPalette() {
  hideModalBackdrop(document.getElementById("cmdModal"), 160);
}

/* ==================== EVENTOS ==================== */
function wireEvents() {
  document.querySelectorAll(".nav-item[data-view]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const nextView = btn.dataset.view;
      const changed = currentView !== nextView;
      currentView = nextView;
      setMobileSidebar(false);
      renderAll({ animate: changed });
    });
  });

  document.getElementById("sidebarToggleBtn").addEventListener("click", () => {
    updatePrefs({ sidebarCollapsed: !getPrefs().sidebarCollapsed });
  });

  document.getElementById("mobileMenuBtn").addEventListener("click", () => setMobileSidebar(true));
  document.getElementById("sidebarOverlay").addEventListener("click", () => setMobileSidebar(false));

  document.querySelectorAll(".seg-btn[data-launch-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const mode = btn.dataset.launchMode;
      updatePrefs({ launchMode: mode });
      showToast(mode === "popup" ? "Modo ativo: Janelas (Tiling)." : "Modo ativo: Separadores normais.");
    });
  });

  document.getElementById("themeToggleBtn").addEventListener("click", () => toggleDarkLight());

  document.getElementById("openPrefsBtn").addEventListener("click", () => {
    setMobileSidebar(false);
    openPrefsModal({
      onExport: triggerExport,
      onImport: triggerImport,
      onResetCatalog: triggerResetCatalog,
    });
  });

  const debouncedSearchRender = debounce(() => renderContentOnly(), 120);
  document.getElementById("inlineSearchInput").addEventListener("input", (e) => {
    searchQuery = e.target.value;
    syncClearFiltersButton();
    debouncedSearchRender();
  });

  document.getElementById("clearFiltersBtn").addEventListener("click", clearActiveFilters);

  document.getElementById("categoryFilterSelect").addEventListener("change", (e) => {
    categoryFilter = e.target.value;
    renderContentOnly({ animate: true });
  });

  document.getElementById("sortToolsSelect").addEventListener("change", (e) => {
    sortMode = e.target.value;
    renderContentOnly({ animate: true });
  });

  document.getElementById("newToolBtn").addEventListener("click", () => openToolModal(null));
  document.getElementById("newWorkspaceBtn").addEventListener("click", () => openWorkspaceModal(null));
  document.getElementById("newPromptBtn").addEventListener("click", () => openPromptModal(null));
  document.getElementById("windowHelpBtn").addEventListener("click", openWindowHelpModal);

  document.getElementById("closeAllWindowsBtn").addEventListener("click", () => {
    const n = closeAllWindows();
    showToast(`${n} ${n === 1 ? "janela fechada" : "janelas fechadas"}.`);
  });

  const layoutSelect = document.getElementById("adhocLayoutSelect");
  layoutSelect.addEventListener("change", () => {
    layoutSelect.dataset.userTouched = "1";
  });

  document.getElementById("launchSelectedBtn").addEventListener("click", () => {
    const { tools } = getState();
    const chosen = tools.filter((t) => selectedIds.has(t.id));
    handleLaunchGroup(chosen, layoutSelect.value);
  });
  document.getElementById("clearSelectionBtn").addEventListener("click", () => {
    selectedIds.clear();
    clearToolSelectionsDom();
    renderSelectionBar(selectedIds);
  });

  document.getElementById("exportDataBtn").addEventListener("click", triggerExport);
  document.getElementById("importDataBtn").addEventListener("click", triggerImport);

  const fileInput = document.getElementById("importFileInput");
  fileInput.addEventListener("change", async () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    try {
      if (file.size > MAX_IMPORT_BYTES) {
        throw new Error("Ficheiro demasiado grande (máximo permitido: 2 MB).");
      }
      const text = await file.text();
      const { catalog, discarded, desktopProtocols } = previewImportCatalogJson(text);

      const summaryLines = [
        `Substituir o catálogo atual por "${file.name}"?`,
        `• ${catalog.tools.length} ferramentas, ${catalog.workspaces.length} workspaces e ${catalog.prompts.length} prompts.`,
      ];
      if (discarded.total > 0) {
        summaryLines.push(
          `• Aviso: ${discarded.total} registo(s) inválido(s) ou duplicado(s) serão descartados (${discarded.tools} ferr., ${discarded.workspaces} ws., ${discarded.prompts} prompts).`
        );
      }
      if (desktopProtocols.length > 0) {
        const listStr = desktopProtocols.map((d) => `${d.name} (${d.protocolUrl})`).join(", ");
        summaryLines.push(`• Protocolos locais incluídos: ${listStr}`);
      }

      if (!confirm(summaryLines.join("\n"))) {
        return;
      }

      commitImportedCatalog(catalog);
      resetTransientFilters();
      renderAll({ animate: true });
      if (discarded.total > 0) {
        showToast(`Catálogo importado (${discarded.total} item(s) inválido(s) descartado(s)).`, "warn");
      } else {
        showToast("Catálogo importado com sucesso.");
      }
    } catch (err) {
      showToast(err.message || "Erro ao importar JSON.", "error");
    } finally {
      fileInput.value = "";
    }
  });

  document.getElementById("openCmdPaletteBtn").addEventListener("click", openCmdPalette);
  const cmdInput = document.getElementById("cmdInput");
  cmdInput.addEventListener("input", () => {
    cmdActiveIndex = 0;
    renderCmdPalette();
  });
  cmdInput.addEventListener("keydown", (e) => {
    if (!cmdItems.length) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      cmdActiveIndex = (cmdActiveIndex + 1) % cmdItems.length;
      syncCmdActiveItem();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      cmdActiveIndex = (cmdActiveIndex - 1 + cmdItems.length) % cmdItems.length;
      syncCmdActiveItem();
    } else if (e.key === "Enter") {
      e.preventDefault();
      const target = cmdItems[cmdActiveIndex];
      if (target) {
        closeCmdPalette();
        target.run();
      }
    }
  });

  document.getElementById("cmdModal").addEventListener("click", (e) => {
    if (e.target.id === "cmdModal") closeCmdPalette();
  });
  document.getElementById("editorModal").addEventListener("click", (e) => {
    if (e.target.id === "editorModal") closeEditorModal();
  });
  document.getElementById("closeEditorModalBtn").addEventListener("click", closeEditorModal);
}

async function bootstrap() {
  applyPrefs(loadPrefs());
  wireEvents();
  initRailTooltips();

  let firstRender = true;
  subscribe(() => {
    renderAll({ animate: firstRender });
    firstRender = false;
  });

  const handleStorageFailure = () => {
    showToast(
      "Não foi possível guardar no browser (armazenamento cheio ou modo privado). Exporta o catalog.json.",
      "error"
    );
  };
  onStorageError(handleStorageFailure);
  onPrefsStorageError(handleStorageFailure);
  onOfflineSyncFail(() => {
    showToast("Sem ligação ao repositório: a usar catálogo local em cache.", "warn");
  });

  subscribePrefs((prefs, changedKeys) => {
    if (!changedKeys) return;
    if (changedKeys.has("launchMode")) {
      syncLaunchModeButtons();
    }
    if (changedKeys.has("defaultLayout")) {
      const layoutSelect = document.getElementById("adhocLayoutSelect");
      if (layoutSelect && !layoutSelect.dataset.userTouched) {
        layoutSelect.value = prefs.defaultLayout || "auto";
      }
    }
    if (changedKeys.has("showDescriptions") || changedKeys.has("showTags")) {
      renderContentOnly();
    }
  });

  onWindowsChange((activeTools) =>
    renderActiveWindows(activeTools, {
      onFocus: (id) => focusToolWindow(id),
    })
  );

  initShortcuts({
    onOpenPalette: openCmdPalette,
    onCloseModals: () => {
      closeCmdPalette();
      closeEditorModal();
      setMobileSidebar(false);
    },
    onLaunchByNumber: (digit) => {
      const idx = TOP_SHORTCUT_KEYS.indexOf(digit);
      const tool = idx >= 0 ? getState().tools[idx] : null;
      if (tool) handleOpenTool(tool, false);
    },
    isModalOpen: isAnyModalOpen,
  });

  try {
    await initState();
  } catch (err) {
    document.getElementById("contentRoot").innerHTML = `
      <div class="empty-state">
        <strong>Erro ao iniciar o AI Center:</strong> ${escapeHtml(err.message)}<br />
        Executa via servidor local (<code>python3 manage.py serve</code>) ou GitHub Pages.
      </div>
    `;
  }
}

bootstrap();
