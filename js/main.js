import {
  initState,
  subscribe,
  getState,
  togglePinTool,
  togglePinPrompt,
  duplicatePrompt,
  applyVisibleToolOrder,
  commitToolOrder,
  resetToDefaults,
  exportCatalogJson,
  importCatalogJson,
} from "./state.js";

import {
  loadPrefs,
  applyPrefs,
  getPrefs,
  updatePrefs,
  toggleDarkLight,
  subscribePrefs,
} from "./prefs.js";

import {
  openTool,
  launchGroup,
  onWindowsChange,
  focusToolWindow,
  retileActiveWindows,
  closeAllWindows,
} from "./windowManager.js";

import {
  escapeHtml,
  renderSidebar,
  renderMainView,
  renderActiveWindows,
  renderSelectionBar,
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
  showToast,
} from "./ui.js";

import { initShortcuts } from "./shortcuts.js";

let currentView = "all";
let searchQuery = "";
let categoryFilter = "all";
let promptCategoryFilter = "all";
let sortMode = "default";
const selectedIds = new Set();

let cmdActiveIndex = 0;
let cmdItems = [];
let cmdCloseTimer = null;

function getLaunchMode() {
  return getPrefs().launchMode;
}

function setMobileSidebar(open) {
  document.getElementById("sidebar").classList.toggle("open", open);
  document.getElementById("sidebarOverlay").classList.toggle("hidden", !open);
}

function handleOpenTool(tool, forceWeb = false) {
  const res = openTool(tool, { mode: getLaunchMode(), forceWeb });
  if (res.desktop) {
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
  const { opened, blocked, desktop } = launchGroup(tools, { layout, mode: getLaunchMode() });
  if (blocked > 0) {
    showToast(
      `Abertas ${opened}, bloqueadas ${blocked}. Permite pop-ups na barra de endereço para abrir várias janelas em simultâneo.`,
      "warn"
    );
  } else {
    const parts = [];
    if (opened) parts.push(`${opened} ${opened === 1 ? "janela" : "janelas"}`);
    if (desktop) parts.push(`${desktop} app local`);
    showToast(`Workspace lançado (${parts.join(" + ")}).`);
  }
}

function handleCommitToolOrder(finalOrderedIds) {
  if (sortMode !== "default") {
    commitToolOrder(finalOrderedIds);
    sortMode = "default";
    const sortSelect = document.getElementById("sortToolsSelect");
    if (sortSelect) sortSelect.value = "default";
    showToast('Ordem guardada e atalhos 1–0 atualizados ("Padrão").');
    return;
  }
  applyVisibleToolOrder(finalOrderedIds);
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

function triggerExport() {
  const blob = new Blob([exportCatalogJson()], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "catalog.json";
  a.click();
  URL.revokeObjectURL(url);
  showToast("catalog.json exportado. Substitui em data/catalog.json para sincronizar.");
}

function triggerImport() {
  document.getElementById("importFileInput").click();
}

function triggerResetCatalog() {
  if (confirm("Repor ferramentas, workspaces e prompts originais do repositório?")) {
    selectedIds.clear();
    resetToDefaults();
    closeEditorModal();
    showToast("Catálogo reposto para os valores originais.");
  }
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

  renderMainView({
    currentView,
    query: searchQuery,
    categoryFilter,
    promptCategoryFilter,
    sortMode,
    selectedIds,
    animate,
    handlers: {
      tool: {
        onOpen: (tool) => handleOpenTool(tool, false),
        onOpenWeb: (tool) => handleOpenTool(tool, true),
        onPin: (id) => togglePinTool(id),
        onEdit: (tool) => openToolModal(tool),
        onDelete: (tool) => {
          selectedIds.delete(tool.id);
          confirmDeleteTool(tool);
        },
        onToggleSelect: (id) => {
          if (selectedIds.has(id)) selectedIds.delete(id);
          else selectedIds.add(id);
          renderAll();
        },
        onCommitOrder: handleCommitToolOrder,
      },
      workspace: {
        onLaunch: (ws, resolvedTools) => handleLaunchGroup(resolvedTools, ws.layout),
        onEdit: (ws) => openWorkspaceModal(ws),
        onDelete: (ws) => confirmDeleteWorkspace(ws),
      },
      prompt: {
        onFilterCategory: (cat) => {
          promptCategoryFilter = cat;
          renderAll({ animate: true });
        },
        onCopy: async (prompt) => {
          const ok = await copyText(prompt.content);
          showToast(ok ? "Prompt copiado para o clipboard." : "Falha ao copiar prompt.", ok ? "info" : "error");
          return ok;
        },
        onCopyAndOpen: async (prompt, tool) => {
          await copyText(prompt.content);
          handleOpenTool(tool, false);
          showToast(`Prompt copiado e ${tool.name} aberto.`);
        },
        onRunVariables: (prompt, preferredTool) => {
          openPromptRunnerModal(prompt, preferredTool, {
            onCopyRaw: async (text) => {
              const ok = await copyText(text);
              showToast(ok ? "Prompt preenchido copiado." : "Falha ao copiar prompt.", ok ? "info" : "error");
            },
            onOpenWithText: async (text, chosenTool) => {
              await copyText(text);
              if (chosenTool) {
                handleOpenTool(chosenTool, false);
                showToast(`Prompt preenchido copiado e ${chosenTool.name} aberto.`);
              } else {
                showToast("Prompt preenchido copiado para o clipboard.");
              }
            },
          });
        },
        onPin: (id) => togglePinPrompt(id),
        onDuplicate: (id) => {
          const copy = duplicatePrompt(id);
          if (copy) showToast(`Prompt duplicado: "${copy.title}".`);
        },
        onEdit: (prompt) => openPromptModal(prompt),
        onDelete: (prompt) => confirmDeletePrompt(prompt),
      },
    },
  });
}

function buildPaletteItems(query) {
  const { tools, workspaces, prompts } = getState();
  const q = query.trim().toLowerCase();
  const items = [];

  tools.forEach((tool) => {
    if (
      !q ||
      tool.name.toLowerCase().includes(q) ||
      (tool.description || "").toLowerCase().includes(q) ||
      (tool.tags || []).some((t) => t.toLowerCase().includes(q))
    ) {
      items.push({
        type: tool.shortcut ? `Tecla ${tool.shortcut}` : tool.isDesktopApp ? "App Local" : "Ferramenta",
        title: tool.name,
        subtitle: tool.protocolUrl || tool.url,
        run: () => handleOpenTool(tool, false),
      });
    }
  });

  workspaces.forEach((ws) => {
    if (!q || ws.name.toLowerCase().includes(q) || (ws.description || "").toLowerCase().includes(q)) {
      items.push({
        type: "Workspace",
        title: ws.name,
        subtitle: ws.description || `${ws.toolIds.length} ferramentas`,
        run: () => {
          const resolved = ws.toolIds.map((id) => tools.find((t) => t.id === id)).filter(Boolean);
          handleLaunchGroup(resolved, ws.layout);
        },
      });
    }
  });

  prompts.forEach((p) => {
    if (!q || p.title.toLowerCase().includes(q) || p.content.toLowerCase().includes(q)) {
      items.push({
        type: "Prompt",
        title: p.title,
        subtitle: "Copiar para clipboard",
        run: async () => {
          await copyText(p.content);
          showToast(`Prompt "${p.title}" copiado.`);
        },
      });
    }
  });

  return items.slice(0, 14);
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
    btn.addEventListener("click", () => {
      closeCmdPalette();
      item.run();
    });
    list.appendChild(btn);
  });
}

function openCmdPalette() {
  const modal = document.getElementById("cmdModal");
  const input = document.getElementById("cmdInput");
  if (cmdCloseTimer) {
    clearTimeout(cmdCloseTimer);
    cmdCloseTimer = null;
  }
  modal.classList.remove("hidden", "is-closing");
  input.value = "";
  cmdActiveIndex = 0;
  renderCmdPalette();
  requestAnimationFrame(() => input.focus());
}

function closeCmdPalette() {
  const modal = document.getElementById("cmdModal");
  if (modal.classList.contains("hidden") || modal.classList.contains("is-closing")) return;
  modal.classList.add("is-closing");
  cmdCloseTimer = setTimeout(() => {
    modal.classList.add("hidden");
    modal.classList.remove("is-closing");
    cmdCloseTimer = null;
  }, 160);
}

function isAnyModalOpen() {
  return (
    !document.getElementById("cmdModal").classList.contains("hidden") ||
    !document.getElementById("editorModal").classList.contains("hidden")
  );
}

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

  document.getElementById("inlineSearchInput").addEventListener("input", (e) => {
    searchQuery = e.target.value;
    renderAll();
  });

  document.getElementById("categoryFilterSelect").addEventListener("change", (e) => {
    categoryFilter = e.target.value;
    renderAll({ animate: true });
  });

  document.getElementById("sortToolsSelect").addEventListener("change", (e) => {
    sortMode = e.target.value;
    renderAll({ animate: true });
  });

  document.getElementById("newToolBtn").addEventListener("click", () => openToolModal(null));
  document.getElementById("newWorkspaceBtn").addEventListener("click", () => openWorkspaceModal(null));
  document.getElementById("newPromptBtn").addEventListener("click", () => openPromptModal(null));
  document.getElementById("windowHelpBtn").addEventListener("click", openWindowHelpModal);

  document.getElementById("retileWindowsBtn").addEventListener("click", () => {
    retileActiveWindows();
    showToast("Pedido de realinhamento enviado às janelas ativas.");
  });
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
    renderAll();
  });

  document.getElementById("exportDataBtn").addEventListener("click", triggerExport);
  document.getElementById("importDataBtn").addEventListener("click", triggerImport);

  const fileInput = document.getElementById("importFileInput");
  fileInput.addEventListener("change", async () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      importCatalogJson(text);
      showToast("Catálogo importado com sucesso.");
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
      renderCmdPalette();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      cmdActiveIndex = (cmdActiveIndex - 1 + cmdItems.length) % cmdItems.length;
      renderCmdPalette();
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

  let firstRender = true;
  subscribe(() => {
    renderAll({ animate: firstRender });
    firstRender = false;
  });
  subscribePrefs(() => renderAll());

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
      const tool = getState().tools.find((t) => String(t.shortcut) === digit);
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
