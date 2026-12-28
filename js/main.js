import {
  initState,
  subscribe,
  onStorageError,
  onOfflineSyncFail,
  getState,
  getToolsMap,
  canResetToDefaults,
  upsertTool,
  batchPatchTools,
  togglePinTool,
  togglePinPrompt,
  duplicatePrompt,
  applyVisibleToolOrder,
  applyVisibleWorkspaceOrder,
  applyVisiblePromptOrder,
  resetToDefaults,
  exportCatalogObject,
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
  APP_VERSION,
  TOP_SHORTCUT_KEYS,
  MAX_IMPORT_BYTES,
  escapeHtml,
  foldText,
  stripMarkdownInline,
  initMarkdownFormatShortcuts,
  debounce,
  getToolShortcutByIndex,
  extractPromptVariables,
  getRecommendedToolGlowColor,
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
  openBlueprintBlockModal,
  openLabRunModal,
  openLabModelModal,
  openFullBackupImportModal,
  openConfirmModal,
  openIdeaModal,
  confirmDeleteIdea,
} from "./modals.js";
import {
  loadIdeas,
  syncIdeasFromBridge,
  getIdeas,
  subscribeIdeas,
  togglePinIdea,
  applyVisibleIdeaOrder,
  moveIdeaInVisibleOrder,
  exportIdeasSnapshot,
  importIdeasSnapshot,
  onIdeasStorageError,
} from "./ideas.js";

import {
  initRailTooltips,
  renderSidebar,
  renderActiveWindows,
  renderSelectionBar,
  syncTopbarPrimaryAction,
  syncLaunchModeButtons,
  syncBlueprintNavBadge,
  syncLabNavBadge,
  syncNewsNavBadge,
  syncChatsNavBadge,
} from "./views/sidebarView.js";

import {
  renderToolsView,
  cleanupToolsView,
  updateToolCardSelectionDom,
  clearToolSelectionsDom,
} from "./views/toolsView.js";

import { renderWorkspacesView, cleanupWorkspacesView } from "./views/workspacesView.js";
import { renderPromptsView, cleanupPromptsView, clearExpandedPrompts } from "./views/promptsView.js";
import { renderBlueprintView, cleanupBlueprintView } from "./views/blueprintView.js";
import { SETTINGS_CATEGORIES } from "./views/prefsView.js";
import { renderAiLabView, cleanupAiLabView } from "./views/ailabView.js";
import { renderAiIntelView, cleanupAiIntelView } from "./views/aiIntelView.js";
import { renderNewsView, cleanupNewsView, isNewsReaderOpen, closeNewsReaderModal } from "./views/newsView.js";
import {
  initAiIntel,
  subscribeAiIntel,
  getAiIntelState,
  setLabMode,
  getUnreadNewsCount,
} from "./aiIntel.js";
import { isArenaStageOpen, closeArenaStage } from "./views/ailabStage.js";
import {
  initLab,
  subscribeLab,
  getLabState,
  updateLabUi,
  upsertLabModel,
  deleteLabModel,
  upsertLabRun,
  exportLabJson,
  importLabJson,
  downloadChallengeAttachment,
  openDesafiosFolder,
  toggleBlindMode,
  onLabStorageError,
  releaseLabPreviewUrls,
} from "./ailab.js";
import {
  initBlueprint,
  subscribeBlueprint,
  getBlueprintState,
  setBlueprintMode,
  updateBlueprintBlock,
  compileKickoffPrompt,
  compileUpdatePrompt,
  compileAgentsMd,
  compileSingleModulePrompt,
  generateBootstrapPython,
  onBlueprintStorageError,
  exportBlueprintSnapshot,
  importBlueprintSnapshot,
} from "./blueprint.js";
// === CHAT_OS_V50_MAIN_IMPORTS_START ===
import { renderChatsView, renderChatSnippetHtml, cleanupChatsView } from "./views/chatsView.js";
/* AI_CENTER_V88_SYNC_ENGINE */
import {
  initChats,
  subscribeChats,
  getChatsState,
  refreshChats,
  syncChatsToCloudNow,
  refreshChatsFromCloudSilent,
  queryChatsForPalette,
} from "./chats.js";
// === CHAT_OS_V50_MAIN_IMPORTS_END ===
import { initShortcuts } from "./shortcuts.js";
import {
  initRemoteStateSync,
  reconcileSyncNow,
  markLocalSectionUpdated,
  isApplyingRemoteSync,
  pushAllLocalSectionsNow,
  pullAllFromCloudNow,
  startCloudAutoPull,
} from "./remoteSync.js";
import {
  getCloudStatus,
  signInCloud,
  signOutCloud,
  exportCloudPairingPayload,
  parseCloudPairingPayload,
} from "./cloudSync.js";

const NAV_STORAGE_KEY = "ai_center_nav_v1";
const STATIC_VIEWS = new Set(["all", "pinned", "workspaces", "prompts", "blueprint", "ailab", "news", "chats"]);

function isValidViewName(view) {
  return typeof view === "string" && (STATIC_VIEWS.has(view) || (view.startsWith("cat:") && view.length > 4));
}

function readHashView() {
  try {
    const raw = decodeURIComponent(window.location.hash.replace(/^#/, "")).trim();
    return isValidViewName(raw) ? raw : null;
  } catch {
    return null;
  }
}

function loadNavState() {
  const hashView = readHashView();
  let saved = null;
  try {
    const raw = localStorage.getItem(NAV_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") saved = parsed;
    }
  } catch {
    // ignora
  }
  const resolvedView = hashView || (isValidViewName(saved?.currentView) ? saved.currentView : "all");
  return {
    currentView: resolvedView,
    searchQuery: typeof saved?.searchQuery === "string" ? saved.searchQuery : "",
    categoryFilter: typeof saved?.categoryFilter === "string" ? saved.categoryFilter : "all",
    promptCategoryFilter:
      typeof saved?.promptCategoryFilter === "string" ? saved.promptCategoryFilter : "all",
    sortMode: ["default", "pinned", "az", "category"].includes(saved?.sortMode)
      ? saved.sortMode
      : "default",
    scrollY: Number.isFinite(Number(saved?.scrollY)) ? Math.max(0, Math.round(Number(saved.scrollY))) : 0,
  };
}

const initialNav = loadNavState();
let currentView = initialNav.currentView;
let searchQuery = initialNav.searchQuery;
let categoryFilter = initialNav.categoryFilter;
let promptCategoryFilter = initialNav.promptCategoryFilter;
let sortMode = initialNav.sortMode;
let pendingRestoreScrollY = initialNav.scrollY;
const selectedIds = new Set();

let pendingLabRerender = false;
// === CHAT_OS_V50_PAL_STATE_START ===
let cmdChatResults = [];
let cmdChatSeq = 0;
let debouncedCmdChatSearch = null;
// === CHAT_OS_V50_PAL_STATE_END ===
let cmdActiveIndex = 0;
let cmdItems = [];

function syncUrlHash(view) {
  try {
    const targetHash = `#${encodeURIComponent(view)}`;
    if (window.location.hash !== targetHash) {
      history.replaceState(null, "", targetHash);
    }
  } catch {
    // ignora
  }
}

function saveNavState({ includeScroll = true } = {}) {
  try {
    const payload = {
      currentView,
      searchQuery,
      categoryFilter,
      promptCategoryFilter,
      sortMode,
      scrollY: includeScroll ? Math.max(0, Math.round(window.scrollY || 0)) : 0,
    };
    localStorage.setItem(NAV_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // ignora
  }
  syncUrlHash(currentView);
}

function setCurrentView(nextView, { animate = true } = {}) {
  const safeView = isValidViewName(nextView) ? nextView : "all";
  const prevView = currentView;
  const changed = prevView !== safeView;
  if (prevView === "ailab" && safeView !== "ailab") {
    cleanupAiLabView({ revokeBlobs: true });
  }
  if (prevView === "chats" && safeView !== "chats") {
    cleanupChatsView();
  }
  if (prevView === "blueprint" && safeView !== "blueprint") {
    cleanupBlueprintView();
  }
  if (prevView === "news" && safeView !== "news") {
    cleanupNewsView();
  }
  if (changed && getPrefs().clearSearchOnNav && searchQuery) {
    searchQuery = "";
    const searchEl = document.getElementById("inlineSearchInput");
    if (searchEl) searchEl.value = "";
  }
  currentView = safeView;
  saveNavState({ includeScroll: !changed });
  setMobileSidebar(false);
  // === CHAT_OS_V50_NAV_HOOK_START ===
  if (safeView === "chats") {
    refreshChats({ includeOllama: true }).catch(() => {});
  }
  // === CHAT_OS_V50_NAV_HOOK_END ===
  renderAll({ animate: animate && changed });
}

function getLaunchMode() {
  return getPrefs().launchMode;
}

function setMobileSidebar(open) {
  document.getElementById("sidebar").classList.toggle("open", open);
  const overlay = document.getElementById("sidebarOverlay");
  overlay.classList.toggle("open", open);
  overlay.setAttribute("aria-hidden", String(!open));
}

function syncSearchInputAffordances() {
  const kbdHint = document.getElementById("searchKbdHint");
  const clearInlineBtn = document.getElementById("inlineSearchClearBtn");
  const hasText = Boolean(searchQuery);
  if (kbdHint) kbdHint.classList.toggle("hidden", hasText);
  if (clearInlineBtn) clearInlineBtn.classList.toggle("hidden", !hasText);
}

function syncClearFiltersButton() {
  syncSearchInputAffordances();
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

  saveNavState();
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

function handleCommitIdeaOrder(finalOrderedIds) {
  const wasSorted = sortMode !== "default";
  if (wasSorted) {
    sortMode = "default";
    const sortSelect = document.getElementById("sortToolsSelect");
    if (sortSelect) sortSelect.value = "default";
    saveNavState();
  }
  if (applyVisibleIdeaOrder(finalOrderedIds)) {
    showToast(wasSorted ? 'Ordem das ideias guardada ("Padrão").' : "Ordem das ideias atualizada.");
  }
}

function handleMoveIdeaStep(id, delta, visibleIdeaIds) {
  if (sortMode !== "default") {
    sortMode = "default";
    const sortSelect = document.getElementById("sortToolsSelect");
    if (sortSelect) sortSelect.value = "default";
    saveNavState();
  }
  if (moveIdeaInVisibleOrder(id, delta, visibleIdeaIds)) {
    requestAnimationFrame(() => {
      document.querySelector(`.idea-card[data-idea-id="${CSS.escape(id)}"] .idea-banner`)?.focus();
    });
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

function downloadTextFile(filename, content, mime = "text/plain;charset=utf-8") {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function triggerExport() {
  downloadTextFile("catalog.json", exportCatalogJson(), "application/json");
  showToast("catalog.json exportado. Substitui em data/catalog.json para sincronizar.");
}

function triggerExportFullBackup() {
  const payload = {
    app: "ai-center-full-backup",
    version: APP_VERSION,
    exportedAt: new Date().toISOString(),
    catalog: exportCatalogObject(),
    ailab: JSON.parse(exportLabJson()),
    blueprint: exportBlueprintSnapshot(),
    projectIdeas: exportIdeasSnapshot(),
    prefs: getPrefs(),
  };
  const dateTag = new Date().toISOString().slice(0, 10);
  downloadTextFile(
    `ai_center_backup_${dateTag}.json`,
    JSON.stringify(payload, null, 2),
    "application/json"
  );
  showToast("Backup completo exportado (Catálogo + AI Lab + Blueprint + Ideias + Preferências).");
}

function triggerImport() {
  document.getElementById("importFileInput").click();
}

function openSettingsDialog(initialCategory = null) {
  setMobileSidebar(false);
  const labSnap = getLabState();
  openPrefsModal({
    initialCategory,
    labStats: {
      models: (labSnap.models || []).length,
      runs: (labSnap.runs || []).length,
    },
    onExport: triggerExport,
    onImport: triggerImport,
    onResetCatalog: triggerResetCatalog,
    onExportFullBackup: triggerExportFullBackup,
    onImportFullBackup: triggerImport,
    cloudHandlers: {
      getStatus: () => getCloudStatus(),
      onSignIn: async ({ url, anonKey, email, password }) => {
        try {
          await signInCloud({ url, anonKey, email, password });
          const isMob = window.innerWidth <= 899 || window.matchMedia?.("(pointer: coarse)")?.matches;
          if (isMob) {
            const res = await pullAllFromCloudNow();
            await refreshChats({ includeOllama: false, forceCloud: true });
            if (res.pulled?.length) renderAll({ animate: false });
            showToast("Cloud ligada! Dados e chats sincronizados no telemóvel.");
          } else {
            const res = await reconcileSyncNow();
            const okChats = await syncChatsToCloudNow({ force: false }).catch(() => false);
            if (res?.pulled?.length) renderAll({ animate: false });
            showToast(
              `Cloud Supabase ligada e sincronizada${okChats ? " (+ All The Chats)" : ""}!`
            );
          }
        } catch (err) {
          showToast(err.message || "Falha no login Supabase.", "error");
          throw err;
        }
      },
      onPushNow: async () => {
        try {
          const okState = await pushAllLocalSectionsNow({ toCloud: true, toLocal: true });
          const okChats = await syncChatsToCloudNow({ force: true }).catch(() => false);
          showToast(
            okState
              ? `Tudo enviado para a Cloud 24/7${okChats ? " (+ All The Chats)" : ""}!`
              : "Falha ao enviar para a Cloud.",
            okState ? "info" : "error"
          );
        } catch (err) {
          showToast(err.message || "Erro ao enviar para a Cloud.", "error");
        }
      },
      onPullNow: async () => {
        try {
          const res = await pullAllFromCloudNow();
          await refreshChats({ includeOllama: false, forceCloud: true });
          if (res.ok) {
            renderAll({ animate: false });
            showToast(`Estado puxado da Cloud (${res.pulled.length} secções).`);
          } else {
            showToast("Sem dados na Cloud ainda.", "warn");
          }
        } catch (err) {
          showToast(err.message || "Erro ao puxar da Cloud.", "error");
        }
      },
      onCopyConfig: async () => {
        try {
          const ok = await copyText(exportCloudPairingPayload());
          showToast(ok ? "Config Supabase copiada (sem password) — cola no telemóvel!" : "Falha ao copiar.", ok ? "info" : "error");
        } catch (err) {
          showToast(err.message || "Configura primeiro o Supabase.", "warn");
        }
      },
      onPasteConfig: async () => {
        try {
          const txt = await navigator.clipboard.readText();
          const parsed = parseCloudPairingPayload(txt);
          showToast(`Config Supabase colada (${parsed.email || parsed.url}) — introduz a palavra-passe.`);
          return parsed;
        } catch (err) {
          showToast(err.message || "Copia primeiro a Config no PC (ou cola os campos manualmente).", "warn");
          return null;
        }
      },
      onSignOut: () => {
        signOutCloud();
        showToast("Sessão Cloud terminada (os teus dados locais permanecem intactos).");
      },
    },
  });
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
  openConfirmModal({
    title: "Repor catálogo original",
    subtitle: "Esta ação substitui alterações locais no catálogo.",
    message: "Repor ferramentas, workspaces e prompts originais do repositório?",
    confirmLabel: "Repor Catálogo",
    danger: true,
    onConfirm: () => {
      if (resetToDefaults()) {
        resetTransientFilters();
        showToast("Catálogo reposto para os valores originais.");
      } else {
        showToast("Catálogo original indisponível.", "warn");
      }
    },
  });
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
  cleanupWorkspacesView();
  cleanupPromptsView();
  cleanupAiLabView();
  cleanupAiIntelView();
  if (currentView !== "news") cleanupNewsView();
  if (currentView !== "chats") cleanupChatsView();
  if (currentView !== "blueprint") cleanupBlueprintView();

  if (currentView !== "chats") {
    root.innerHTML = "";
  }
  root.classList.remove("view-enter");
  const hasOwnStagger =
    currentView === "all" ||
    currentView === "pinned" ||
    currentView.startsWith("cat:") ||
    currentView === "workspaces" ||
    currentView === "prompts";
  if (animate && !hasOwnStagger) {
    void root.offsetWidth;
    root.classList.add("view-enter");
  }

  const isBlueprintView = currentView === "blueprint";
  const isAiLabView = currentView === "ailab";
  const isNewsView = currentView === "news";
  const filterBar = document.getElementById("filterBar");
  if (filterBar) filterBar.classList.toggle("hidden", isBlueprintView || isAiLabView || isNewsView || currentView === "chats");

  const isToolView = currentView === "all" || currentView === "pinned" || currentView.startsWith("cat:");
  toolsFilterControls.classList.toggle("hidden", !isToolView);
  if (catFilterSelect) {
    catFilterSelect.classList.toggle("hidden", currentView.startsWith("cat:"));
  }

  // === CHAT_OS_V50_RENDER_START ===
  if (currentView === "chats") {
    renderChatsView({
      root,
      titleEl,
      subtitleEl,
      handlers: {
        onOpenUrl: (url, title) => {
          if (!url || !/^https?:\/\//i.test(url)) return;
          window.open(url, "_blank", "noopener,noreferrer");
          const platLbl = url.includes("chatgpt.com") ? "ChatGPT" : url.includes("claude.ai") ? "Claude" : "Gemini";
          if (title) showToast(`A abrir "${title}" no ${platLbl}…`);
        },
        onOpenTool: (tool) => handleOpenTool(tool, false),
        onOpenSettings: (cat = "data") => openSettingsDialog(cat),
        onToast: (msg, type = "info") => showToast(msg, type),
      },
    });
    return;
  }
  // === CHAT_OS_V50_RENDER_END ===
  if (isBlueprintView) {
    renderBlueprintView({
      root,
      titleEl,
      subtitleEl,
      tools,
      handlers: {
        onCopyText: async (text, okMsg) => {
          const ok = await copyText(text);
          showToast(ok ? okMsg : "Falha ao copiar para o clipboard.", ok ? "info" : "error");
        },
        onCopyAndOpen: async (text, tool) => {
          const ok = await copyText(text);
          handleOpenTool(tool, false);
          showToast(
            ok ? `Prompt copiado e ${tool.name} aberto.` : `${tool.name} aberto, mas falhou ao copiar.`,
            ok ? "info" : "warn"
          );
        },
        onDownloadFile: (filename, content) => {
          downloadTextFile(filename, content, "text/x-python;charset=utf-8");
          showToast(`Script ${filename} descarregado. Corre no Fish: python3 ~/Downloads/${filename}`);
        },
        onEditBlock: (block) => {
          openBlueprintBlockModal(block, {
            onSave: (patch) => updateBlueprintBlock(block.id, patch),
          });
        },
        onToast: (msg, type = "info") => showToast(msg, type),
      },
    });
    return;
  }

  if (isNewsView) {
    renderNewsView({
      root,
      titleEl,
      subtitleEl,
      handlers: {
        onToast: (msg, type = "info") => showToast(msg, type),
      },
    });
    return;
  }

  if (isAiLabView) {
    if (getAiIntelState().user?.labMode !== "classic") {
      renderAiIntelView({
        root,
        titleEl,
        subtitleEl,
        handlers: {
          onOpenNews: () => setCurrentView("news"),
          onToast: (msg, type = "info") => showToast(msg, type),
        },
      });
      return;
    }
    const classicWrap = document.createElement("div");
    classicWrap.innerHTML = `
      <div class="intel-classic-return-bar">
        <span><strong>AI Lab · Arquivo Clássico</strong> — Os teus 4 desafios e artefactos locais continuam preservados aqui.</span>
        <button type="button" class="btn btn-primary btn-xs" id="intelBackToLiveBtn">← Voltar ao AI Lab Live (v8.0)</button>
      </div>
      <div id="classicAiLabHost"></div>
    `;
    root.appendChild(classicWrap);
    classicWrap.querySelector("#intelBackToLiveBtn")?.addEventListener("click", () => setLabMode("live"));
    const classicHost = classicWrap.querySelector("#classicAiLabHost");
    renderAiLabView({
      root: classicHost,
      titleEl,
      subtitleEl,
      tools,
      handlers: {
        onOpenRunModal: ({ modelId, challengeId, effortId, run } = {}) => {
          openLabRunModal({
            labState: getLabState(),
            modelId,
            challengeId,
            effortId,
            run,
            onSave: (payload) => upsertLabRun(payload),
          });
        },
        onOpenModelModal: (model) => {
          openLabModelModal({
            labState: getLabState(),
            model,
            onSave: (payload) => upsertLabModel(payload),
            onDelete: (id) => deleteLabModel(id),
          });
        },
        onCopyText: async (text, okMsg) => {
          const ok = await copyText(text);
          showToast(ok ? okMsg : "Falha ao copiar.", ok ? "info" : "error");
        },
        onCopyAndOpen: async (text, tool, code) => {
          const ok = await copyText(text);
          handleOpenTool(tool, false);
          showToast(
            ok ? `Prompt ${code} copiado e ${tool.name} aberto.` : `${tool.name} aberto, mas falhou ao copiar.`,
            ok ? "info" : "warn"
          );
        },
        onGenerateSlot: async ({ challenge, effort, platform, tool }) => {
          const ok = await copyText(challenge.prompt);
          handleOpenTool(tool, false);
          const platName = tool?.name || platform?.name || "Modelo";
          const effSuffix = effort?.label ? ` · ${effort.label}` : "";
          const att = challenge.attachment;
          const msg = ok
            ? `Prompt ${challenge.code} copiado · ${platName} aberto${effSuffix}. Quando gerar, volta aqui e faz Ctrl+V.`
            : `${platName} aberto, mas falhou ao copiar o prompt.`;
          const toastOpts =
            ok && att?.filename
              ? {
                  actionLabel: `Baixar ${att.filename.endsWith(".zip") ? "ZIP" : att.filename.endsWith(".md") ? "MD" : "JSON"}`,
                  durationMs: 6500,
                  onAction: async () => {
                    try {
                      const res = await downloadChallengeAttachment(challenge.id);
                      showToast(`Ficheiro ${res.filename} descarregado.`);
                    } catch (err) {
                      showToast(err.message || "Falha ao descarregar anexo.", "error");
                    }
                  },
                }
              : { durationMs: 5200 };
          showToast(msg, ok ? "info" : "warn", toastOpts);
        },
        onOpenDesafiosFolder: async (subpath = "") => {
          const res = await openDesafiosFolder(subpath);
          if (res.mode === "local-api") {
            showToast(`Pasta aberta: ${subpath ? `Desafios/${subpath}` : "Desafios"}`);
          } else {
            await copyText(res.path);
            showToast(`A invocar pasta ${subpath ? `Desafios/${subpath}` : "Desafios"} (caminho copiado).`);
          }
        },
        onDownloadAttachment: async (challengeId) => {
          try {
            const res = await downloadChallengeAttachment(challengeId);
            showToast(`Ficheiro ${res.filename} descarregado.`);
          } catch (err) {
            showToast(err.message || "Falha ao descarregar anexo.", "error");
          }
        },
        onExportLab: () => {
          downloadTextFile("ailab_benchmarks.json", exportLabJson(), "application/json");
          showToast("Benchmarks do AI Lab exportados para ailab_benchmarks.json.");
        },
        onImportLab: () => {
          document.getElementById("importLabFileInput")?.click();
        },
        onToast: (msg, type = "info") => showToast(msg, type),
      },
    });
    return;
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
        onReorder: (orderedIds) => {
          if (applyVisibleWorkspaceOrder(orderedIds)) {
            showToast("Ordem dos workspaces guardada.");
          }
        },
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
          saveNavState();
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
        onReorder: (orderedIds) => {
          if (applyVisiblePromptOrder(orderedIds)) {
            showToast("Ordem dos prompts guardada.");
          }
        },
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
    ideas: currentView === "cat:projects" ? getIdeas() : [],
    handlers: {
      onOpen: (tool) => handleOpenTool(tool, false),
      onCreateIdea: () => openIdeaModal(null),
      onOpenIdea: (idea) => openIdeaModal(idea),
      onEditIdea: (idea) => openIdeaModal(idea),
      onDeleteIdea: (idea) => confirmDeleteIdea(idea),
      onPinIdea: (id) => togglePinIdea(id),
      onOpenWeb: (tool) => handleOpenTool(tool, true),
      onPin: (id) => togglePinTool(id),
      onEdit: (tool) => openToolModal(tool),
      onDelete: (tool) => {
        confirmDeleteTool(tool, {
          onDeleted: () => {
            selectedIds.delete(tool.id);
            untrackToolWindow(tool.id);
            renderSelectionBar(selectedIds);
          },
        });
      },
      onToggleSelect: (id) => {
        const nowSelected = !selectedIds.has(id);
        if (nowSelected) selectedIds.add(id);
        else selectedIds.delete(id);
        updateToolCardSelectionDom(id, nowSelected);
        renderSelectionBar(selectedIds);
      },
      onCommitOrder: handleCommitToolOrder,
      onCommitIdeaOrder: handleCommitIdeaOrder,
      onMoveIdeaStep: handleMoveIdeaStep,
      onClearFilters: clearActiveFilters,
      onCreateNew: () => openToolModal(null),
      onGoAllTools: () => {
        setCurrentView("all");
      },
    },
  });
}

function renderAll({ animate = false } = {}) {
  renderSidebar(currentView, (nextView) => {
    setCurrentView(nextView);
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
  const q = foldText(query.trim());

  const toolItems = [];
  const wsItems = [];
  const promptItems = [];

  tools.forEach((tool, idx) => {
    if (
      !q ||
      foldText(tool.name).includes(q) ||
      foldText(tool.description).includes(q) ||
      (tool.tags || []).some((t) => foldText(t).includes(q))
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

  const ideaItems = [];
  for (const idea of getIdeas()) {
    if (!q || foldText(idea.title).includes(q) || foldText(idea.description).includes(q)) {
      ideaItems.push({
        type: "Ideia",
        title: idea.title,
        subtitle: stripMarkdownInline(idea.description || "").slice(0, 90),
        run: () => {
          setCurrentView("cat:projects", { animate: false });
          openIdeaModal(idea);
        },
      });
    }
  }
  if (q && "nova ideia projeto anotar meus projetos".includes(q)) {
    ideaItems.push({
      type: "Ideia",
      title: "+ Nova Ideia (Meus Projetos)",
      subtitle: "Criar um novo cartão de ideia em Meus Projetos",
      run: () => {
        setCurrentView("cat:projects", { animate: false });
        openIdeaModal(null);
      },
    });
  }

  for (const ws of workspaces) {
    if (!q || foldText(ws.name).includes(q) || foldText(ws.description).includes(q)) {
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
    if (!q || foldText(p.title).includes(q) || foldText(p.content).includes(q) || foldText(p.category).includes(q)) {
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

  const lab = getLabState();
  const labItems = [];
  const labActions = [
    {
      title: "Abrir Pasta Desafios (AI Lab)",
      subtitle: "Abre diretamente a pasta local Desafios/ no explorador de ficheiros",
      search: "ai lab pasta desafios abrir dolphin folder diretorio",
      run: async () => {
        const res = await openDesafiosFolder("");
        showToast(
          res.mode === "local-api"
            ? "Pasta Desafios aberta."
            : "A invocar aicenter://desafios (caminho copiado)."
        );
        if (res.mode !== "local-api") await copyText(res.path);
      },
    },
    {
      title: "Abrir Arena de Previews (AI Lab)",
      subtitle: "Matriz Modelo × Effort com previews ao vivo, colar código e Duelo 50/50",
      search: "ai lab arena previews clearbench duelo matriz effort",
      run: () => {
        updateLabUi({ tab: "arena" }, { silent: true });
        setCurrentView("ailab");
      },
    },
    {
      title: "Alternar Modo Cego (AI Lab)",
      subtitle: "Esconde ou revela nomes dos modelos na Arena para avaliar sem viés",
      search: "ai lab modo cego blind mode revelar esconder modelos",
      run: () => {
        toggleBlindMode();
        updateLabUi({ tab: "arena" }, { silent: true });
        setCurrentView("ailab");
      },
    },
    {
      title: "Abrir Novidades IA (Lançamentos & Notícias)",
      subtitle: "Ver novos modelos detetados, blogs oficiais e releases dev",
      search: "novidades ia news lancamentos modelos openai anthropic google ollama",
      run: () => setCurrentView("news"),
    },
    {
      title: "Abrir AI Lab (Líder & Gráficos Live)",
      subtitle: "Ver The One in the Lead, Leaderboard, Pareto, Evolução e Radar",
      search: "ai lab live lider graficos pareto benchmarks",
      run: () => {
        setLabMode("live");
        setCurrentView("ailab");
      },
    },
    {
      title: "Abrir AI Lab (Rankings)",
      subtitle: "Ver rankings global e por desafio dos modelos testados",
      search: "ai lab benchmark ranking neon hydrogen carbon claude opus sonnet",
      run: () => {
        updateLabUi({ tab: "rankings" }, { silent: true });
        setCurrentView("ailab");
      },
    },
    {
      title: "Comparar Modelos (AI Lab)",
      subtitle: "Gráfico radar e barras lado a lado entre modelos ou níveis de Effort",
      search: "ai lab comparar modelos radar effort lado a lado",
      run: () => {
        updateLabUi({ tab: "compare" }, { silent: true });
        setCurrentView("ailab");
      },
    },
    {
      title: "Nova Avaliação de Modelo (AI Lab)",
      subtitle: "Registar notas 0–10 para um modelo num dos desafios",
      search: "ai lab avaliar modelo nota pontuacao desafio",
      run: () => {
        setCurrentView("ailab");
        openLabRunModal({
          labState: getLabState(),
          onSave: (payload) => upsertLabRun(payload),
        });
      },
    },
    ...(lab.challenges || []).map((ch) => ({
      title: `Copiar Prompt · ${ch.code} (${ch.shortName})`,
      subtitle: ch.pillar,
      search: foldText(`ai lab benchmark prompt ${ch.code} ${ch.shortName} ${ch.name}`),
      run: async () => {
        const ok = await copyText(ch.prompt);
        showToast(ok ? `Prompt do ${ch.code} copiado.` : "Falha ao copiar.", ok ? "info" : "error");
      },
    })),
  ];

  for (const act of labActions) {
    if (!q || foldText(act.title).includes(q) || foldText(act.search).includes(q)) {
      labItems.push({
        type: "AI Lab",
        title: act.title,
        subtitle: act.subtitle,
        run: act.run,
      });
    }
  }

  const bp = getBlueprintState();
  const bpItems = [];
  const bpActions = [
    {
      title: "Novo Projeto (Blueprint)",
      subtitle: "Escolher tipo de projeto e gerar prompt inicial ou pasta .py",
      search: "blueprint default novo projeto base criar pasta",
      run: () => {
        setBlueprintMode("new");
        setCurrentView("blueprint");
      },
    },
    {
      title: "Atualizar Projeto Existente",
      subtitle: "Aplicar peças escolhidas (ex.: 9 temas, .py) num projeto antigo",
      search: "blueprint atualizar continuar projeto antigo deadliner temas py",
      run: () => {
        setBlueprintMode("update");
        setCurrentView("blueprint");
      },
    },
    {
      title: "Copiar Prompt Inicial (Novo Projeto)",
      subtitle: "Copia o prompt pronto com o tipo e peças ativas",
      search: "blueprint prompt inicial copiar novo projeto",
      run: async () => {
        const ok = await copyText(compileKickoffPrompt(bp.selection));
        showToast(ok ? "Prompt inicial copiado." : "Falha ao copiar.", ok ? "info" : "error");
      },
    },
    {
      title: "Copiar Prompt de Atualização",
      subtitle: "Copia o prompt com as peças marcadas para projetos antigos",
      search: "blueprint prompt atualizar continuar copiar",
      run: async () => {
        const txt = compileUpdatePrompt(bp.selection);
        if (!txt) {
          setBlueprintMode("update");
          currentView = "blueprint";
          renderAll({ animate: true });
          showToast("Escolhe primeiro as peças na vista Atualizar Projeto.", "warn");
          return;
        }
        const ok = await copyText(txt);
        showToast(ok ? "Prompt de atualização copiado." : "Falha ao copiar.", ok ? "info" : "error");
      },
    },
    {
      title: "Descarregar Script Criar Pasta (.py)",
      subtitle: "Cria pasta, AGENTS.md, PROJECT_STATE.md, 9 temas e manage.py",
      search: "blueprint script python criar pasta bootstrap init",
      run: () => {
        const { filename, content } = generateBootstrapPython(bp.selection);
        downloadTextFile(filename, content, "text/x-python;charset=utf-8");
        showToast(`Script ${filename} descarregado.`);
      },
    },
    {
      title: "Copiar AGENTS.md",
      subtitle: "Copia o ficheiro de regras fixas para a raiz do projeto",
      search: "blueprint agents md regras copiar",
      run: async () => {
        const ok = await copyText(compileAgentsMd({ ...bp.selection, mode: "new" }));
        showToast(ok ? "AGENTS.md copiado." : "Falha ao copiar.", ok ? "info" : "error");
      },
    },
    {
      title: "Exportar Backup Completo (.json)",
      subtitle: "Guarda Catálogo, AI Lab, Blueprint e Preferências num único ficheiro",
      search: "backup exportar tudo completo catalog ailab blueprint prefs temas json",
      run: () => triggerExportFullBackup(),
    },
    {
      title: "Importar Backup Completo ou Catálogo (.json)",
      subtitle: "Restaura um backup unificado ou catalog.json com seleção de módulos",
      search: "backup importar restaurar tudo completo catalog ailab blueprint prefs json",
      run: () => triggerImport(),
    },
    ...(bp.modules || []).map((mod) => ({
      title: `Copiar peça: ${mod.name}`,
      subtitle: mod.shortDesc,
      search: foldText(`blueprint peca modulo ${mod.name} ${mod.shortDesc}`),
      run: async () => {
        const ok = await copyText(compileSingleModulePrompt(mod));
        showToast(ok ? `Peça "${mod.name}" copiada.` : "Falha ao copiar.", ok ? "info" : "error");
      },
    })),
  ];

  for (const act of bpActions) {
    if (!q || foldText(act.title).includes(q) || foldText(act.search).includes(q)) {
      bpItems.push({
        type: "Blueprint",
        title: act.title,
        subtitle: act.subtitle,
        run: act.run,
      });
    }
  }

  for (const cat of SETTINGS_CATEGORIES) {
    const title = `Definições: ${cat.label}`;
    const hay = foldText(`definicoes preferencias configuracoes settings ${cat.label} ${cat.search || ""}`);
    if (q && (foldText(title).includes(q) || hay.includes(q))) {
      bpItems.push({
        type: "Definições",
        title,
        subtitle: "Abrir diretamente esta secção nas Definições (Ctrl+,)",
        run: () => openSettingsDialog(cat.id),
      });
    }
  }

  // === CHAT_OS_V50_PAL_ITEMS_START ===
  const chatPalItems = [];
  if (!q || "all the chats gemini conversas historico fts5 ollama semantico".includes(q)) {
    chatPalItems.push({
      type: "All The Chats",
      title: "Abrir All The Chats (v8.7)",
      subtitle: "Gerir, filtrar e pesquisar todos os chats do Gemini localmente",
      run: () => setCurrentView("chats"),
    });
  }
  if (q && cmdChatResults.length) {
    for (const hit of cmdChatResults.slice(0, 5)) {
      const semPct = typeof hit.semantic_score === "number" ? ` ${Math.round(hit.semantic_score * 100)}%` : "";
      const kindTag =
        hit.match_source === "semantic"
          ? `Semântico${semPct}`
          : hit.match_source === "hybrid"
            ? `Híbrido${semPct}`
            : `v${hit.generation || 1}`;
      chatPalItems.push({
        type: `Chat · ${kindTag}`,
        title: hit.title,
        subtitle: hit.snippet || hit.url,
        subtitleHtml: renderChatSnippetHtml(hit.snippet || hit.url),
        run: () => {
          if (hit.url && /^https?:\/\//i.test(hit.url)) {
            window.open(hit.url, "_blank", "noopener,noreferrer");
          }
        },
      });
    }
  }
  // === CHAT_OS_V50_PAL_ITEMS_END ===
  if (!q) {
    return [
      ...toolItems.slice(0, 5),
      ...ideaItems.slice(0, 2),
      ...wsItems.slice(0, 3),
      ...promptItems.slice(0, 2),
      ...bpItems.slice(0, 2),
      ...labItems.slice(0, 2),
      ...chatPalItems.slice(0, 1),
    ];
  }

  const maxTotal = 16;
  const reservedIdeas = ideaItems.slice(0, 3);
  const reservedWs = wsItems.slice(0, 3);
  const reservedPr = promptItems.slice(0, 3);
  const reservedBp = bpItems.slice(0, 2);
  const reservedLab = labItems.slice(0, 3);
  const adjustedToolBudget = Math.max(
    4,
    maxTotal - reservedIdeas.length - reservedWs.length - reservedPr.length - reservedBp.length - reservedLab.length
  );
  const finalTools = toolItems.slice(0, adjustedToolBudget);
  return [
    ...finalTools,
    ...chatPalItems,
    ...reservedIdeas,
    ...reservedLab,
    ...reservedBp,
    ...reservedWs,
    ...reservedPr,
    ...ideaItems.slice(3),
    ...labItems.slice(3),
    ...bpItems.slice(2),
    ...wsItems.slice(3),
    ...promptItems.slice(3),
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

function getPaletteItemKey(item) {
  return item ? `${item.type || ""}::${item.title || ""}` : "";
}

function renderCmdPalette({ preserveSelection = false } = {}) {
  const input = document.getElementById("cmdInput");
  const list = document.getElementById("cmdResults");
  const prevKey = preserveSelection ? getPaletteItemKey(cmdItems[cmdActiveIndex]) : "";
  cmdItems = buildPaletteItems(input.value);
  if (preserveSelection && prevKey) {
    const keptIdx = cmdItems.findIndex((it) => getPaletteItemKey(it) === prevKey);
    cmdActiveIndex = keptIdx >= 0 ? keptIdx : 0;
  }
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
        <div class="cmd-item-sub">${item.subtitleHtml || escapeHtml(item.subtitle)}</div>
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
  cmdChatSeq += 1;
  cmdChatResults = [];
  debouncedCmdChatSearch?.cancel?.();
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
      setCurrentView(btn.dataset.view);
    });
  });

  window.addEventListener("hashchange", () => {
    const hashView = readHashView();
    if (hashView && hashView !== currentView) {
      setCurrentView(hashView, { animate: true });
    }
  });

  const debouncedSaveScroll = debounce(() => saveNavState(), 180);
  window.addEventListener("scroll", debouncedSaveScroll, { passive: true });
  window.addEventListener("beforeunload", () => {
    saveNavState();
    releaseLabPreviewUrls();
  });

  document.getElementById("sidebarToggleBtn").addEventListener("click", () => {
    updatePrefs({ sidebarCollapsed: !getPrefs().sidebarCollapsed });
  });

  document.getElementById("mobileMenuBtn").addEventListener("click", () => setMobileSidebar(true));
  document.getElementById("sidebarOverlay").addEventListener("click", () => setMobileSidebar(false));
  document.querySelectorAll(".mobile-nav-btn[data-mobile-view]").forEach((btn) => {
    btn.addEventListener("click", () => setCurrentView(btn.dataset.mobileView));
  });
  document.getElementById("mobileBottomMenuBtn")?.addEventListener("click", () => setMobileSidebar(true));

  document.querySelectorAll(".seg-btn[data-launch-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const mode = btn.dataset.launchMode;
      updatePrefs({ launchMode: mode });
      showToast(mode === "popup" ? "Modo ativo: Janelas (Tiling)." : "Modo ativo: Separadores normais.");
    });
  });

  document.getElementById("themeToggleBtn").addEventListener("click", () => toggleDarkLight());

  document.getElementById("openPrefsBtn").addEventListener("click", () => openSettingsDialog(null));

  const debouncedSearchRender = debounce(() => {
    saveNavState();
    renderContentOnly();
  }, 120);
  const inlineSearchEl = document.getElementById("inlineSearchInput");
  inlineSearchEl.addEventListener("input", (e) => {
    searchQuery = e.target.value;
    syncClearFiltersButton();
    debouncedSearchRender();
  });

  document.getElementById("inlineSearchClearBtn")?.addEventListener("click", () => {
    searchQuery = "";
    inlineSearchEl.value = "";
    syncClearFiltersButton();
    saveNavState();
    renderContentOnly();
    inlineSearchEl.focus();
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "," && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey) {
      e.preventDefault();
      if (isArenaStageOpen()) return;
      closeCmdPalette();
      openSettingsDialog(null);
      return;
    }
    if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey) return;
    if (isAnyModalOpen() || isArenaStageOpen()) return;
    const tag = e.target?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || e.target?.isContentEditable) return;
    const filterBar = document.getElementById("filterBar");
    if (!filterBar || filterBar.classList.contains("hidden")) return;
    e.preventDefault();
    inlineSearchEl.focus();
    inlineSearchEl.select();
  });

  document.getElementById("clearFiltersBtn").addEventListener("click", clearActiveFilters);

  document.getElementById("categoryFilterSelect").addEventListener("change", (e) => {
    categoryFilter = e.target.value;
    saveNavState();
    renderContentOnly({ animate: true });
  });

  document.getElementById("sortToolsSelect").addEventListener("change", (e) => {
    sortMode = e.target.value;
    saveNavState();
    renderContentOnly({ animate: true });
  });

  document.getElementById("newToolBtn").addEventListener("click", () => openToolModal(null));
  document.getElementById("newIdeaBtn")?.addEventListener("click", () => openIdeaModal(null));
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

  const fileInput = document.getElementById("importFileInput");
  fileInput.addEventListener("change", async () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    try {
      if (file.size > MAX_IMPORT_BYTES) {
        throw new Error("Ficheiro demasiado grande (máximo permitido: 2 MB).");
      }
      const text = await file.text();
      const rawParsed = JSON.parse(text);

      if (rawParsed && rawParsed.app === "ai-center-full-backup") {
        let previewCat = null;
        let catalogSummary = "";
        if (rawParsed.catalog && Array.isArray(rawParsed.catalog.tools)) {
          previewCat = previewImportCatalogJson(rawParsed.catalog);
          catalogSummary = `${previewCat.catalog.tools.length} ferramentas · ${previewCat.catalog.workspaces.length} workspaces · ${previewCat.catalog.prompts.length} prompts`;
        }
        openFullBackupImportModal({
          filename: file.name,
          backup: rawParsed,
          catalogSummary,
          catalogDiscarded: previewCat?.discarded || null,
          desktopProtocols: previewCat?.desktopProtocols || [],
          onApply: (chosen) => {
            const restored = [];
            if (chosen.catalog && previewCat) {
              commitImportedCatalog(previewCat.catalog);
              resetTransientFilters();
              restored.push("Catálogo");
            }
            if (chosen.ailab && rawParsed.ailab) {
              importLabJson(JSON.stringify(rawParsed.ailab));
              restored.push("AI Lab");
            }
            if (chosen.blueprint && rawParsed.blueprint) {
              importBlueprintSnapshot(rawParsed.blueprint);
              restored.push("Blueprint");
            }
            if (chosen.ideas && Array.isArray(rawParsed.projectIdeas)) {
              importIdeasSnapshot(rawParsed.projectIdeas);
              restored.push("Ideias");
            }
            if (chosen.prefs && rawParsed.prefs && typeof rawParsed.prefs === "object") {
              updatePrefs(rawParsed.prefs);
              restored.push("Preferências");
            }
            renderAll({ animate: true });
            showToast(`Backup restaurado: ${restored.join(", ")}.`);
          },
        });
        return;
      }

      const { catalog, discarded, desktopProtocols } = previewImportCatalogJson(text);

      const details = [
        `${catalog.tools.length} ferramentas, ${catalog.workspaces.length} workspaces e ${catalog.prompts.length} prompts.`,
      ];
      if (discarded.total > 0) {
        details.push(
          `Aviso: ${discarded.total} registo(s) inválido(s) ou duplicado(s) serão descartados (${discarded.tools} ferr., ${discarded.workspaces} ws., ${discarded.prompts} prompts).`
        );
      }
      if (desktopProtocols.length > 0) {
        const listStr = desktopProtocols.map((d) => `${d.name} (${d.protocolUrl})`).join(", ");
        details.push(`Protocolos locais incluídos: ${listStr}`);
      }

      openConfirmModal({
        title: "Importar Catálogo JSON",
        subtitle: file.name,
        message: `Substituir o catálogo atual por "${file.name}"?`,
        details,
        confirmLabel: "Importar Catálogo",
        danger: false,
        onConfirm: () => {
          commitImportedCatalog(catalog);
          resetTransientFilters();
          renderAll({ animate: true });
          if (discarded.total > 0) {
            showToast(`Catálogo importado (${discarded.total} item(s) inválido(s) descartado(s)).`, "warn");
          } else {
            showToast("Catálogo importado com sucesso.");
          }
        },
      });
    } catch (err) {
      showToast(err.message || "Erro ao importar JSON.", "error");
    } finally {
      fileInput.value = "";
    }
  });

  const labFileInput = document.getElementById("importLabFileInput");
  if (labFileInput) {
    labFileInput.addEventListener("change", async () => {
      const file = labFileInput.files?.[0];
      if (!file) return;
      try {
        if (file.size > MAX_IMPORT_BYTES) throw new Error("Ficheiro demasiado grande (máx. 2 MB).");
        const res = importLabJson(await file.text());
        showToast(`AI Lab importado: ${res.models} modelos e ${res.runs} avaliações.`);
      } catch (err) {
        showToast(err.message || "Erro ao importar JSON do AI Lab.", "error");
      } finally {
        labFileInput.value = "";
      }
    });
  }

  document.getElementById("openCmdPaletteBtn").addEventListener("click", openCmdPalette);
  const cmdInput = document.getElementById("cmdInput");
  cmdInput.addEventListener("input", () => {
    cmdActiveIndex = 0;
    // === CHAT_OS_V50_CMD_FTS_START ===
    if (!debouncedCmdChatSearch) {
      debouncedCmdChatSearch = debounce(async (qVal, seqId) => {
        const hits = await queryChatsForPalette(qVal, 5);
        if (seqId !== cmdChatSeq) return;
        const modalEl = document.getElementById("cmdModal");
        if (!modalEl || modalEl.classList.contains("hidden")) return;
        cmdChatResults = hits;
        renderCmdPalette({ preserveSelection: true });
      }, 150);
    }
    const qNow = cmdInput.value.trim();
    cmdChatSeq += 1;
    if (qNow.length < 2) {
      debouncedCmdChatSearch?.cancel?.();
      cmdChatResults = [];
      renderCmdPalette();
    } else {
      renderCmdPalette();
      debouncedCmdChatSearch(qNow, cmdChatSeq);
    }
    // === CHAT_OS_V50_CMD_FTS_END ===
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


const GLOW_MIGRATION_V414_KEY = "ai_center_glow_palette_v414";

function migrateToolGlowPaletteV414() {
  try {
    if (localStorage.getItem(GLOW_MIGRATION_V414_KEY) === "1") return;
  } catch {
    return;
  }
  const { tools } = getState();
  const patches = new Map();
  for (const tool of tools) {
    const rec = getRecommendedToolGlowColor(tool);
    if (rec && String(tool.color || "").toLowerCase() !== rec.toLowerCase()) {
      patches.set(tool.id, { color: rec });
    }
  }
  if (patches.size > 0) {
    try {
      batchPatchTools(patches);
    } catch {
      // ignora
    }
  }
  try {
    localStorage.setItem(GLOW_MIGRATION_V414_KEY, "1");
  } catch {
    // ignora
  }
}

async function bootstrap() {
  const initialPrefs = loadPrefs();
  loadIdeas();
  applyPrefs(initialPrefs);
  if (!readHashView() && initialPrefs.startView && initialPrefs.startView !== "last" && isValidViewName(initialPrefs.startView)) {
    currentView = initialPrefs.startView;
    pendingRestoreScrollY = 0;
  }
  wireEvents();
  initRailTooltips();
  initMarkdownFormatShortcuts();

  // Restaurar valores dos controlos de pesquisa e ordenação antes do 1.º render
  const searchInput = document.getElementById("inlineSearchInput");
  if (searchInput && searchQuery) searchInput.value = searchQuery;
  const sortSelect = document.getElementById("sortToolsSelect");
  if (sortSelect && sortMode) sortSelect.value = sortMode;
  syncUrlHash(currentView);

  let firstRender = true;
  subscribe((_st, meta) => {
    const { categories } = getState();
    if (currentView.startsWith("cat:") && !categories.some((c) => c.id === currentView.slice(4))) {
      currentView = "all";
      saveNavState({ includeScroll: false });
    }
    if (categoryFilter !== "all" && !categories.some((c) => c.id === categoryFilter)) {
      categoryFilter = "all";
    }
    renderAll({ animate: firstRender });
    const catSelect = document.getElementById("categoryFilterSelect");
    if (catSelect && categoryFilter) catSelect.value = categoryFilter;
    if (firstRender && pendingRestoreScrollY > 0) {
      const y = pendingRestoreScrollY;
      pendingRestoreScrollY = 0;
      requestAnimationFrame(() => window.scrollTo({ top: y, behavior: "instant" }));
    }
    if (!firstRender && !isApplyingRemoteSync() && meta?.source !== "storage") {
      markLocalSectionUpdated("catalog");
    }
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
  onLabStorageError(handleStorageFailure);
  onBlueprintStorageError(handleStorageFailure);
  onIdeasStorageError(handleStorageFailure);
  subscribeIdeas((_list, meta) => {
    if (!isApplyingRemoteSync() && meta?.source !== "storage") markLocalSectionUpdated("ideas");
    renderSidebar(currentView, (nextView) => setCurrentView(nextView));
    if (currentView === "cat:projects") renderContentOnly();
  });
  syncIdeasFromBridge()
    .then((res) => {
      if (res?.status === "restored" && res.count > 0) {
        showToast(`Ideias restauradas automaticamente da cópia local (${res.count}).`);
      }
    })
    .catch(() => {});
  onOfflineSyncFail(() => {
    showToast("Sem ligação ao repositório: a usar catálogo local em cache.", "warn");
  });

  subscribePrefs((prefs, changedKeys, meta) => {
    if (!changedKeys) return;
    if (!isApplyingRemoteSync() && meta?.source !== "storage") markLocalSectionUpdated("prefs");
    if (changedKeys.has("launchMode")) {
      syncLaunchModeButtons();
    }
    if (changedKeys.has("defaultLayout")) {
      const layoutSelect = document.getElementById("adhocLayoutSelect");
      if (layoutSelect && !layoutSelect.dataset.userTouched) {
        layoutSelect.value = prefs.defaultLayout || "auto";
      }
    }
    if (changedKeys.has("topbarActionMode")) {
      syncTopbarPrimaryAction(currentView);
    }
    if (changedKeys.has("showDescriptions") || changedKeys.has("showTags")) {
      renderContentOnly();
    }
    if (changedKeys.has("chatsHealthPreset") && currentView === "chats") {
      renderContentOnly();
    }
    if (
      changedKeys.has("showSidebarLab") &&
      prefs.showSidebarLab === false &&
      (currentView === "blueprint" || currentView === "ailab")
    ) {
      setCurrentView("all", { animate: false });
    }
    if (
      changedKeys.has("showSidebarChats") &&
      prefs.showSidebarChats === false &&
      currentView === "chats"
    ) {
      setCurrentView("all", { animate: false });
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
      if (isArenaStageOpen()) {
        closeArenaStage();
        return;
      }
      if (isNewsReaderOpen()) {
        closeNewsReaderModal();
        return;
      }
      closeCmdPalette();
      closeEditorModal();
      setMobileSidebar(false);
    },
    onLaunchByNumber: (digit) => {
      if (getPrefs().showShortcuts === false) return;
      const idx = TOP_SHORTCUT_KEYS.indexOf(digit);
      const tool = idx >= 0 ? getState().tools[idx] : null;
      if (tool) handleOpenTool(tool, false);
    },
    isModalOpen: () => isAnyModalOpen() || isArenaStageOpen() || isNewsReaderOpen(),
  });

  let bpReadyForSync = false;
  subscribeBlueprint((bp, meta) => {
    if (bpReadyForSync && !isApplyingRemoteSync() && meta?.source !== "storage") markLocalSectionUpdated("blueprint");
    const sel = bp.selection || {};
    const count = sel.mode === "update" ? (sel.updateModuleIds || []).length : (sel.moduleIds || []).length;
    syncBlueprintNavBadge(count);
    if (currentView === "blueprint") {
      renderContentOnly();
    }
  });

  const bpInitPromise = initBlueprint().catch(() => {});

  window.addEventListener("ailab:stage-closed", () => {
    if (pendingLabRerender && currentView === "ailab") {
      pendingLabRerender = false;
      renderContentOnly();
    }
  });

  let labReadyForSync = false;
  subscribeLab((lab, meta) => {
    if (labReadyForSync && !isApplyingRemoteSync() && meta?.source !== "storage") markLocalSectionUpdated("ailab");
    if (getAiIntelState().user?.labMode === "classic") {
      syncLabNavBadge((lab.runs || []).length);
    }
    if (currentView === "ailab" && getAiIntelState().user?.labMode === "classic") {
      if (isArenaStageOpen()) {
        pendingLabRerender = true;
        return;
      }
      renderContentOnly();
      if (pendingRestoreScrollY > 0) {
        const y = pendingRestoreScrollY;
        pendingRestoreScrollY = 0;
        requestAnimationFrame(() => window.scrollTo({ top: y, behavior: "instant" }));
      }
    }
  });
  const labInitPromise = initLab().catch(() => {});
  subscribeAiIntel((intel) => {
    const liveCount = (intel.benchmarks?.models || []).length;
    if (intel.user?.labMode !== "classic") {
      syncLabNavBadge(liveCount || "Live");
    } else {
      syncLabNavBadge((getLabState().runs || []).length);
    }
    syncNewsNavBadge(getUnreadNewsCount());
    if (currentView === "ailab" || currentView === "news") {
      renderContentOnly();
    }
  });
  initAiIntel().catch(() => {});
  // === CHAT_OS_V50_BOOT_START ===
  subscribeChats((cs) => {
    syncChatsNavBadge(cs.counts?.pinnedInGemini ?? cs.counts?.total ?? 0, cs.bridgeOnline !== false);
    if (currentView === "chats") {
      renderContentOnly();
    }
  });
  initChats().then(() => {
    if (currentView === "chats") {
      refreshChats({ includeOllama: true }).catch(() => {});
    }
  }).catch(() => {});
  // === CHAT_OS_V50_BOOT_END ===


  try {
    await initState();
    migrateToolGlowPaletteV414();
    await Promise.allSettled([bpInitPromise, labInitPromise]);
    bpReadyForSync = true;
    labReadyForSync = true;
    initRemoteStateSync({
      read: {
        catalog: () => exportCatalogObject(),
        ideas: () => exportIdeasSnapshot(),
        ailab: () => JSON.parse(exportLabJson()),
        blueprint: () => exportBlueprintSnapshot(),
        prefs: () => getPrefs(),
      },
      apply: {
        catalog: (data) => {
          const prev = previewImportCatalogJson(data);
          commitImportedCatalog(prev.catalog);
        },
        ideas: (data) => {
          if (Array.isArray(data)) importIdeasSnapshot(data);
        },
        ailab: (data) => {
          if (data && Array.isArray(data.runs)) importLabJson(JSON.stringify(data));
        },
        blueprint: (data) => {
          if (data && typeof data === "object") importBlueprintSnapshot(data);
        },
        prefs: (data) => {
          if (data && typeof data === "object") {
            const { sidebarCollapsed: _sc, ...syncable } = data;
            updatePrefs(syncable);
          }
        },
      },
    })
      .then((res) => {
        if (res?.pulled?.length) {
          renderAll({ animate: false });
        }
      })
      .catch(() => {});
    startCloudAutoPull(
      (pulled) => {
        if (pulled?.length) renderAll({ animate: false });
      },
      {
        minIntervalMs: 8_000,
        pollIntervalMs: 60_000,
        onCloudTick: ({ force } = {}) =>
          refreshChatsFromCloudSilent({ force: Boolean(force) }).catch(() => {}),
      }
    );
    if (
      "serviceWorker" in navigator &&
      (window.location.protocol === "https:" || window.location.hostname === "127.0.0.1" || window.location.hostname === "localhost")
    ) {
      let swRefreshing = false;
      navigator.serviceWorker.addEventListener("controllerchange", () => {
        if (swRefreshing) return;
        swRefreshing = true;
        window.location.reload();
      });
      navigator.serviceWorker
        .register("./sw.js", { updateViaCache: "none" })
        .then((reg) => {
          reg.update().catch(() => {});
          document.addEventListener("visibilitychange", () => {
            if (!document.hidden) reg.update().catch(() => {});
          });
        })
        .catch(() => {});
    }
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
