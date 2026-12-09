import {
  initState,
  subscribe,
  getState,
  getPrefs,
  setLaunchMode,
  togglePinTool,
  resetToDefaults,
  exportCatalogJson,
  importCatalogJson,
} from "./state.js";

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
  openToolModal,
  openWorkspaceModal,
  openPromptModal,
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
const selectedIds = new Set();

let cmdActiveIndex = 0;
let cmdItems = [];

function getLaunchMode() {
  return getPrefs().launchMode;
}

function handleOpenTool(tool) {
  const res = openTool(tool, { mode: getLaunchMode() });
  if (res.blocked) {
    showToast("Pop-up bloqueado pelo browser. Permite pop-ups para este domínio.", "warn");
  }
}

function handleLaunchGroup(tools, layout = "auto") {
  if (!tools.length) {
    showToast("Nenhuma ferramenta válida neste workspace.", "warn");
    return;
  }
  const { opened, blocked } = launchGroup(tools, { layout, mode: getLaunchMode() });
  if (blocked > 0) {
    showToast(
      `Abertas ${opened}, bloqueadas ${blocked}. Permite pop-ups na barra de endereço para abrir várias janelas em simultâneo.`,
      "warn"
    );
  } else {
    showToast(`Workspace lançado (${opened} ${opened === 1 ? "janela" : "janelas"}).`);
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

function renderAll() {
  renderSidebar(currentView, (nextView) => {
    currentView = nextView;
    document.getElementById("sidebar").classList.remove("open");
    renderAll();
  });

  renderSelectionBar(selectedIds);

  renderMainView({
    currentView,
    query: searchQuery,
    selectedIds,
    handlers: {
      tool: {
        onOpen: handleOpenTool,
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
      },
      workspace: {
        onLaunch: (ws, resolvedTools) => handleLaunchGroup(resolvedTools, ws.layout),
        onEdit: (ws) => openWorkspaceModal(ws),
        onDelete: (ws) => confirmDeleteWorkspace(ws),
      },
      prompt: {
        onCopy: async (prompt) => {
          const ok = await copyText(prompt.content);
          showToast(ok ? "Prompt copiado para o clipboard." : "Falha ao copiar prompt.", ok ? "info" : "error");
        },
        onCopyAndOpen: async (prompt, tool) => {
          await copyText(prompt.content);
          handleOpenTool(tool);
          showToast(`Prompt copiado e ${tool.name} aberto.`);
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

  tools.forEach((tool) => {
    if (
      !q ||
      tool.name.toLowerCase().includes(q) ||
      (tool.description || "").toLowerCase().includes(q) ||
      (tool.tags || []).some((t) => t.toLowerCase().includes(q))
    ) {
      items.push({
        type: tool.shortcut ? `Tecla ${tool.shortcut}` : "Ferramenta",
        title: tool.name,
        subtitle: tool.url,
        run: () => handleOpenTool(tool),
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
  modal.classList.remove("hidden");
  input.value = "";
  cmdActiveIndex = 0;
  renderCmdPalette();
  input.focus();
}

function closeCmdPalette() {
  document.getElementById("cmdModal").classList.add("hidden");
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
      currentView = btn.dataset.view;
      document.getElementById("sidebar").classList.remove("open");
      renderAll();
    });
  });

  document.querySelectorAll(".seg-btn[data-launch-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      setLaunchMode(btn.dataset.launchMode);
      showToast(
        btn.dataset.launchMode === "popup"
          ? "Modo ativo: Janelas (Tiling)."
          : "Modo ativo: Separadores normais."
      );
    });
  });

  document.getElementById("inlineSearchInput").addEventListener("input", (e) => {
    searchQuery = e.target.value;
    renderAll();
  });

  document.getElementById("newToolBtn").addEventListener("click", () => openToolModal(null));
  document.getElementById("newWorkspaceBtn").addEventListener("click", () => openWorkspaceModal(null));
  document.getElementById("newPromptBtn").addEventListener("click", () => openPromptModal(null));
  document.getElementById("windowHelpBtn").addEventListener("click", openWindowHelpModal);

  document.getElementById("mobileMenuBtn").addEventListener("click", () => {
    document.getElementById("sidebar").classList.toggle("open");
  });

  document.getElementById("retileWindowsBtn").addEventListener("click", () => {
    retileActiveWindows();
    showToast("Pedido de realinhamento enviado às janelas ativas.");
  });
  document.getElementById("closeAllWindowsBtn").addEventListener("click", () => {
    const n = closeAllWindows();
    showToast(`${n} ${n === 1 ? "janela fechada" : "janelas fechadas"}.`);
  });

  document.getElementById("launchSelectedBtn").addEventListener("click", () => {
    const { tools } = getState();
    const chosen = tools.filter((t) => selectedIds.has(t.id));
    const layout = document.getElementById("adhocLayoutSelect").value;
    handleLaunchGroup(chosen, layout);
  });
  document.getElementById("clearSelectionBtn").addEventListener("click", () => {
    selectedIds.clear();
    renderAll();
  });

  document.getElementById("exportDataBtn").addEventListener("click", () => {
    const blob = new Blob([exportCatalogJson()], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "catalog.json";
    a.click();
    URL.revokeObjectURL(url);
    showToast("catalog.json exportado. Substitui em data/catalog.json para sincronizar.");
  });

  const fileInput = document.getElementById("importFileInput");
  document.getElementById("importDataBtn").addEventListener("click", () => fileInput.click());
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

  document.getElementById("resetDataBtn").addEventListener("click", () => {
    if (confirm("Repor ferramentas, workspaces e prompts originais do repositório?")) {
      selectedIds.clear();
      resetToDefaults();
      showToast("Catálogo reposto para os valores originais.");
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
  wireEvents();

  subscribe(() => renderAll());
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
    },
    onLaunchByNumber: (digit) => {
      const tool = getState().tools.find((t) => String(t.shortcut) === digit);
      if (tool) handleOpenTool(tool);
    },
    isModalOpen: isAnyModalOpen,
  });

  try {
    await initState();
  } catch (err) {
    document.getElementById("contentRoot").innerHTML = `
      <div class="empty-state">
        <strong>Erro ao iniciar o AI Center:</strong> ${escapeHtml(err.message)}<br />
        Certifica-te de que estás a correr via servidor HTTP local (<code>python3 manage.py serve</code>) ou GitHub Pages, e não via <code>file://</code>.
      </div>
    `;
  }
}

bootstrap();
