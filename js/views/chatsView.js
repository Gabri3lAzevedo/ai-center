/**
 * AI Center v8.7 "All The Chats" — Mission Control Pro (Vista Principal & Inspetor)
 */

import {
  getChatsState,
  updateChatsFilters,
  resetChatsFilters,
  updateChatsUiPrefs,
  toggleChatSelection,
  clearChatSelection,
  refreshChats,
  startChatsAutoRefresh,
  stopChatsAutoRefresh,
  consumeSilentRenderFlag,
  searchChatsFts,
  getChatDetail,
  requestChatImportHandoff,
  searchChatTurns,
  exportChatMarkdown,
  updateChatsSettings,
  openChatLocalPath,
  updateChatThread,
  bulkUpdateChats,
  reorderChats,
  manageChatFolder,
  triggerPrivateChatBackup,
  requestChatRenewHandoff,
  requestBootFromCheckpoint,
  linkChatLineage,
  mergeChatsHandoff,
  deleteChatCheckpoint,
  summarizeChatOllama,
  runBatchSummarizeChats,
  cancelBatchSummarize,
  indexChatEmbeddingsOllama,
} from "../chats.js";
import { APP_VERSION, escapeHtml, foldText, formatInlineMarkdownHtml, stripMarkdownInline, debounce } from "../utils.js";
import { getPrefs } from "../prefs.js";
import { isCloudSignedIn } from "../cloudSync.js";
import { getState } from "../state.js";
import { showModalBackdrop, hideModalBackdrop } from "../modals.js";

function safeExternalHref(rawUrl) {
  const s = String(rawUrl || "").trim();
  return /^https?:\/\//i.test(s) ? s : "";
}

function foldForCompare(raw) {
  return foldText(raw)
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function fmtTokens(n) {
  const v = Number(n || 0);
  if (v <= 0) return "0 tok";
  if (v < 1000) return `~${v} tok`;
  if (v >= 1_000_000) return `~${(v / 1_000_000).toFixed(1)}M tok`;
  return `~${(v / 1000).toFixed(v >= 10000 ? 0 : 1)}k tok`;
}

function fmtIntSpaced(n) {
  const v = Math.max(0, Math.round(Number(n || 0)));
  return String(v).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

function fmtLifetimeTurns(n) {
  const v = Math.max(0, Math.round(Number(n || 0)));
  if (v >= 100_000) return `${(v / 1000).toFixed(1)}k`;
  return fmtIntSpaced(v);
}

function fmtLifetimeTokens(n) {
  const v = Math.max(0, Math.round(Number(n || 0)));
  if (v <= 0) return "0";
  if (v < 1000) return `~${v}`;
  if (v < 1_000_000) return `~${(v / 1000).toFixed(v >= 100_000 ? 0 : 1).replace(/\.0$/, "")}k`;
  if (v < 1_000_000_000) {
    const dec = v >= 100_000_000 ? 1 : 2;
    return `~${(v / 1_000_000).toFixed(dec).replace(/\.0+$/, "").replace(/(\.\d)0$/, "$1")}M`;
  }
  return `~${(v / 1_000_000_000).toFixed(2).replace(/\.0+$/, "")}B`;
}

const CHAT_PLATFORM_LABELS = {
  gemini: "Gemini",
  chatgpt: "ChatGPT",
  claude: "Claude",
  other: "Outro",
};

function getChatPlatformLabel(platform) {
  const key = String(platform || "gemini").toLowerCase();
  return CHAT_PLATFORM_LABELS[key] || key.toUpperCase();
}

const CHAT_STATUS_LABELS = {
  active: "Ativo",
  paused: "Em Pausa",
  renewed: "Renovado",
  archived: "Arquivado",
};

function buildChatSummaryMarkdown(th, { folderName = "", checkpoints = [] } = {}) {
  const statusLabel = CHAT_STATUS_LABELS[th.status] || th.status || "Ativo";
  const metaParts = [
    `**Pasta:** ${folderName || "Utilitários"}`,
    `**Estado:** ${statusLabel}`,
    `**Geração:** v${th.generation || 1}`,
  ];
  if (Number(th.turns_count || 0) > 0) {
    metaParts.push(`**Turnos:** ${th.turns_count} (${fmtTokens(th.est_tokens)})`);
    metaParts.push(`**Histórico:** ${th.is_complete_history ? "Completo" : "Parcial"}`);
  } else {
    metaParts.push("**Turnos:** Sem turnos indexados");
  }

  const lines = [`# ${th.title || "Chat sem título"}`, `- ${metaParts.join(" · ")}`];

  const tags = Array.isArray(th.tags) ? th.tags.map((x) => String(x || "").trim()).filter(Boolean) : [];
  if (tags.length) {
    lines.push(`- **Tags:** ${tags.map((t) => (t.startsWith("#") ? t : `#${t}`)).join(", ")}`);
  }
  const safeUrl = safeExternalHref(th.url);
  if (safeUrl) {
    lines.push(`- **Link:** ${safeUrl}`);
  }

  const summary = String(th.summary || "").trim();
  const currentState = String(th.current_state || "").trim();
  const decisions = Array.isArray(th.decisions)
    ? th.decisions.map((d) => String(d || "").trim()).filter(Boolean)
    : [];
  const notes = String(th.notes || "").trim();

  if (summary) {
    lines.push("", "## Objetivo / Resumo", summary);
  }
  if (currentState) {
    lines.push("", "## Estado Atual", currentState);
  }
  if (decisions.length) {
    lines.push("", "## Decisões Fechadas", ...decisions.map((d) => `- ${d}`));
  }
  if (notes) {
    lines.push("", "## Notas Pessoais", notes);
  }

  let hasRichContent = Boolean(summary || currentState || decisions.length || notes);
  if (!hasRichContent && Array.isArray(checkpoints) && checkpoints.length) {
    const latestCp = String(checkpoints[0]?.checkpoint_md || "").trim();
    if (latestCp) {
      lines.push("", "## Último Checkpoint", latestCp);
      hasRichContent = true;
    }
  }

  return { text: lines.join("\n"), hasRichContent };
}

function highlightTurnHtml(rawText, query) {
  const safe = escapeHtml(rawText || "");
  const cleanQ = String(query || "").trim();
  if (!cleanQ) return safe;
  const words = Array.from(
    new Set(
      cleanQ
        .split(/\s+/)
        .map((w) => w.trim())
        .filter((w) => w.length >= 2)
    )
  ).slice(0, 6);
  const terms = words.length ? words : [cleanQ];
  const pattern = terms
    .map((t) => escapeHtml(t).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("|");
  if (!pattern) return safe;
  try {
    const re = new RegExp(`(${pattern})`, "gi");
    return safe.replace(re, '<mark class="chat-turn-mark">$1</mark>');
  } catch {
    return safe;
  }
}

async function triggerAutoImportInGemini(chatId, fallbackUrl, { onOpenUrl, onToast } = {}) {
  try {
    const res = await requestChatImportHandoff(chatId);
    const targetUrl = res?.open_url || fallbackUrl || "";
    if (targetUrl && /^https?:\/\//i.test(targetUrl)) {
      if (typeof onOpenUrl === "function") onOpenUrl(targetUrl, "");
      else window.open(targetUrl, "_blank", "noopener,noreferrer");
    }
    onToast?.("Chat aberto no Gemini — o Radar vai importar o histórico completo automaticamente.");
    return true;
  } catch (err) {
    onToast?.(err?.message || "Falha ao agendar importação automática.", "error");
    return false;
  }
}

function downloadMarkdownFile(filename, content) {
  const blob = new Blob([content], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename || "chat.md";
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function fmtCharCount(n) {
  const v = Math.max(0, Number(n || 0));
  if (v < 1000) return `${v} caracteres`;
  const k = v / 1000;
  const txt = k >= 10 ? String(Math.round(k)) : k.toFixed(1).replace(".", ",");
  return `${txt} mil caracteres`;
}

function fmtRelativeDays(days) {
  const d = Number(days || 0);
  if (d <= 0) return "Hoje";
  if (d === 1) return "Ontem";
  if (d < 7) return `Há ${d}d`;
  if (d < 30) return `Há ${Math.floor(d / 7)} sem.`;
  return `Há ${Math.floor(d / 30)}m`;
}

export function renderChatSnippetHtml(raw) {
  const escaped = escapeHtml(raw || "");
  return escaped.split("[[").join("<mark>").split("]]").join("</mark>");
}

function renderGenBadgeHtml(title, generation) {
  const gen = Number(generation || 1);
  if (gen <= 1) return "";
  const cleanTitle = String(title || "");
  if (/(?:\(\s*v\d+\s*\)|\bv\d+\s*$)/i.test(cleanTitle)) return "";
  return `<span class="chat-gen-badge">v${gen}</span>`;
}

let groupByFolderDefaultMigrated = false;
function resolveEffectiveGroupByFolder(ui, folderFilter) {
  let pref = Boolean(ui?.groupByFolder);
  if (!groupByFolderDefaultMigrated) {
    groupByFolderDefaultMigrated = true;
    try {
      const migKey = "ai_center_chats_group_v75";
      if (localStorage.getItem(migKey) !== "1") {
        localStorage.setItem(migKey, "1");
        if (!pref) {
          pref = true;
          queueMicrotask(() => updateChatsUiPrefs({ groupByFolder: true }));
        }
      }
    } catch {
      // ignora
    }
  }
  return pref && folderFilter === "all";
}

function healthLabel(h) {
  return { green: "Leve", amber: "Médio", red: "Crítico", unknown: "Sem histórico" }[h] || "—";
}

const HEALTH_PRESETS = {
  strict: { warn: 80_000, crit: 220_000, cap: 280_000, warnLabel: "80k", critLabel: "220k" },
  standard: { warn: 150_000, crit: 400_000, cap: 500_000, warnLabel: "150k", critLabel: "400k" },
  extended: { warn: 250_000, crit: 650_000, cap: 800_000, warnLabel: "250k", critLabel: "650k" },
};

function getHealthPresetConfig(preset) {
  return HEALTH_PRESETS[preset] || HEALTH_PRESETS.standard;
}

function computeThreadHealth(estTokens, turnsCount, presetCfg) {
  if (!turnsCount || turnsCount <= 0) return "unknown";
  const tok = Math.max(0, Number(estTokens || 0));
  if (tok >= presetCfg.crit) return "red";
  if (tok >= presetCfg.warn) return "amber";
  return "green";
}

function computeContextPercent(estTokens, turnsCount, presetCfg = HEALTH_PRESETS.standard) {
  if (!turnsCount || turnsCount <= 0) return 0;
  const tok = Math.max(0, Number(estTokens || 0));
  if (tok <= 0) return 6;
  const cap = presetCfg?.cap || 500_000;
  return Math.max(6, Math.min(100, Math.round((tok / cap) * 100)));
}

function filterRedundantTags(rawTags, folderName) {
  const arr = Array.isArray(rawTags) ? rawTags : [];
  const fNorm = foldForCompare(folderName);
  const fParts = fNorm.split(" ").filter((w) => w.length >= 2);
  const seen = new Set();
  const clean = [];
  for (const raw of arr) {
    const t = String(raw || "").replace(/^#/, "").trim();
    if (!t) continue;
    const tNorm = foldForCompare(t);
    if (!tNorm || seen.has(tNorm)) continue;
    if (fNorm && (tNorm === fNorm || (fParts.length === 1 && tNorm === fParts[0]))) continue;
    seen.add(tNorm);
    clean.push(t);
  }
  return clean;
}

function renderMatchBadge(hit) {
  const src = hit.match_source || "";
  const pct = typeof hit.semantic_score === "number" ? ` ${Math.round(hit.semantic_score * 100)}%` : "";
  if (src === "hybrid") {
    return `<span class="chat-match-badge is-hybrid" title="Correspondência exata FTS5 + similaridade semântica Ollama">Híbrido${pct}</span>`;
  }
  if (src === "semantic") {
    return `<span class="chat-match-badge is-semantic" title="Encontrado por significado via embeddings locais Ollama">Semântico${pct}</span>`;
  }
  if (src.startsWith("turn:")) return '<span class="chat-match-badge">FTS5</span>';
  return '<span class="chat-match-badge">Título/Meta</span>';
}

function isReducedMotionPreferred() {
  return (
    document.documentElement.getAttribute("data-motion") === "reduced" ||
    Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches)
  );
}

let inspectorSessionId = 0;
let openPopoverName = null; // "status" | "filters" | null
let openCardMenuId = null;
let lastPinnedChatId = null;
let prevBulkCount = 0;
const expandedTagCardIds = new Set();
const collapsedFolderIds = new Set();
let justDraggedUntil = 0;
let activeChatDragCleanup = null;

function ensureTopbarChatsSlot() {
  let slot = document.getElementById("topbarChatsActions");
  if (slot) return slot;
  const topbar = document.querySelector(".topbar");
  if (!topbar) return null;
  slot = document.createElement("div");
  slot.id = "topbarChatsActions";
  slot.className = "topbar-chats-actions hidden";
  const actionsWrap = document.getElementById("topbarActions");
  if (actionsWrap && actionsWrap.parentNode === topbar) {
    topbar.insertBefore(slot, actionsWrap.nextSibling);
  } else {
    topbar.appendChild(slot);
  }
  return slot;
}

export function cleanupChatsView() {
  stopChatsAutoRefresh();
  openPopoverName = null;
  openCardMenuId = null;
  prevBulkCount = 0;
  if (activeChatDragCleanup) {
    activeChatDragCleanup();
    activeChatDragCleanup = null;
  }
  const slot = document.getElementById("topbarChatsActions");
  if (slot) {
    slot.classList.add("hidden");
    slot.innerHTML = "";
  }
}

function clampPopoverHorizontal(pop) {
  if (!pop || pop.hidden) return;
  pop.classList.remove("is-flip-left");
  const sb = document.getElementById("sidebar");
  const minLeft = window.innerWidth >= 900 && sb ? Math.max(12, Math.round(sb.getBoundingClientRect().right) + 12) : 12;
  const rect = pop.getBoundingClientRect();
  if (rect.left < minLeft) {
    pop.classList.add("is-flip-left");
  }
}

function syncPopoversDom({ animate = false } = {}) {
  const statusPop = document.getElementById("chatsStatusPopover");
  const statusBtn = document.getElementById("chatsStatusPillBtn");
  const filtersPop = document.getElementById("chatsFiltersPopover");
  const filtersBtn = document.getElementById("chatsFiltersBtn");
  const lifetimePop = document.getElementById("chatsLifetimePopover");
  const lifetimeBtn = document.getElementById("chatsLifetimeBtn");

  const statusOpen = openPopoverName === "status";
  const filtersOpen = openPopoverName === "filters";
  const lifetimeOpen = openPopoverName === "lifetime";

  if (lifetimePop) {
    const wasHidden = lifetimePop.hidden;
    lifetimePop.hidden = !lifetimeOpen;
    if (lifetimeOpen) {
      clampPopoverHorizontal(lifetimePop);
      if (animate && wasHidden) {
        lifetimePop.classList.remove("is-opening");
        void lifetimePop.offsetWidth;
        lifetimePop.classList.add("is-opening");
      }
    } else {
      lifetimePop.classList.remove("is-opening", "is-flip-left");
    }
  }
  if (lifetimeBtn) lifetimeBtn.setAttribute("aria-expanded", lifetimeOpen ? "true" : "false");

  if (statusPop) {
    const wasHidden = statusPop.hidden;
    statusPop.hidden = !statusOpen;
    if (statusOpen) {
      clampPopoverHorizontal(statusPop);
      if (animate && wasHidden) {
        statusPop.classList.remove("is-opening");
        void statusPop.offsetWidth;
        statusPop.classList.add("is-opening");
      }
    } else {
      statusPop.classList.remove("is-opening", "is-flip-left");
    }
  }
  if (statusBtn) statusBtn.setAttribute("aria-expanded", statusOpen ? "true" : "false");

  if (filtersPop) {
    const wasHidden = filtersPop.hidden;
    filtersPop.hidden = !filtersOpen;
    if (filtersOpen) {
      clampPopoverHorizontal(filtersPop);
      if (animate && wasHidden) {
        filtersPop.classList.remove("is-opening");
        void filtersPop.offsetWidth;
        filtersPop.classList.add("is-opening");
      }
    } else {
      filtersPop.classList.remove("is-opening", "is-flip-left");
    }
  }
  if (filtersBtn) {
    filtersBtn.setAttribute("aria-expanded", filtersOpen ? "true" : "false");
    const activeCount = countActiveSecondaryFilters(getChatsState().filters);
    filtersBtn.classList.toggle("is-active", activeCount > 0 || filtersOpen);
  }
}

function syncCardMenusDom() {
  const root = document.getElementById("contentRoot");
  if (!root) return;
  root.querySelectorAll(".chat-card-menu[data-card-menu-panel]").forEach((panel) => {
    const isOpen = Boolean(openCardMenuId && panel.dataset.cardMenuPanel === openCardMenuId);
    panel.hidden = !isOpen;
    const owner = panel.closest(".chat-card, .chat-list-row");
    if (owner) owner.classList.toggle("is-menu-open", isOpen);
  });
  root.querySelectorAll("[data-card-menu]").forEach((btn) => {
    const isOpen = Boolean(openCardMenuId && btn.dataset.cardMenu === openCardMenuId);
    btn.setAttribute("aria-expanded", isOpen ? "true" : "false");
  });
}

function closeLocalOverlays() {
  if (!openPopoverName && !openCardMenuId) return;
  openPopoverName = null;
  openCardMenuId = null;
  syncPopoversDom();
  syncCardMenusDom();
}

function armInlineConfirm(btn, confirmLabel) {
  if (!btn) return false;
  if (btn.dataset.armed === "1") {
    if (btn._armTimer) {
      clearTimeout(btn._armTimer);
      btn._armTimer = null;
    }
    delete btn.dataset.armed;
    btn.classList.remove("chat-btn-armed");
    if (btn.dataset.origHtml) btn.innerHTML = btn.dataset.origHtml;
    return true;
  }
  btn.dataset.origHtml = btn.innerHTML;
  btn.dataset.armed = "1";
  btn.classList.add("chat-btn-armed");
  btn.textContent = confirmLabel;
  btn._armTimer = setTimeout(() => {
    if (btn.dataset.armed === "1") {
      delete btn.dataset.armed;
      btn.classList.remove("chat-btn-armed");
      if (btn.dataset.origHtml) btn.innerHTML = btn.dataset.origHtml;
    }
    btn._armTimer = null;
  }, 4000);
  return false;
}

function isInspectorSessionAlive(sessionId) {
  if (sessionId !== inspectorSessionId) return false;
  const modal = document.getElementById("editorModal");
  return Boolean(modal && !modal.classList.contains("hidden"));
}

function openEditorSurface(title, sub, bodyHtml, { wide = true, inspectorLayout = false } = {}) {
  inspectorSessionId += 1;
  closeLocalOverlays();
  const modal = document.getElementById("editorModal");
  const dialog = document.getElementById("editorModalDialog");
  const titleEl = document.getElementById("editorModalTitle");
  const subEl = document.getElementById("editorModalSub");
  const bodyEl = document.getElementById("editorModalBody");
  if (!modal || !bodyEl) return null;

  if (modal) modal.classList.remove("has-settings-preview");
  document.getElementById("settingsPreviewFloat")?.remove();

  if (dialog) {
    dialog.classList.toggle("modal-wide", Boolean(wide && !inspectorLayout));
    dialog.classList.toggle("modal-chat-inspector", Boolean(inspectorLayout));
    dialog.classList.remove("modal-prefs", "modal-settings", "has-preview");
  }
  titleEl.textContent = title;
  if (sub) {
    subEl.textContent = sub;
    subEl.classList.remove("hidden");
  } else {
    subEl.textContent = "";
    subEl.classList.add("hidden");
  }
  bodyEl.innerHTML = bodyHtml;
  showModalBackdrop(modal);
  return bodyEl;
}

function closeEditorSurface() {
  inspectorSessionId += 1;
  hideModalBackdrop(document.getElementById("editorModal"), 160);
}

function openChatConfirmModal({ title, subtitle = "", message, confirmLabel = "Confirmar", danger = true, onConfirm }) {
  const body = openEditorSurface(
    title,
    subtitle,
    `
      <div class="chat-confirm-body">
        <p class="chat-confirm-msg">${escapeHtml(message)}</p>
        <div class="form-actions">
          <button type="button" class="btn btn-outline btn-sm chat-btn-pill" id="ccCancelBtn">Cancelar</button>
          <button type="button" class="btn ${danger ? "chat-btn-danger" : "btn-primary"} btn-sm chat-btn-pill" id="ccConfirmBtn">${escapeHtml(confirmLabel)}</button>
        </div>
      </div>
    `,
    { wide: false }
  );
  if (!body) return;

  body.querySelector("#ccCancelBtn")?.addEventListener("click", closeEditorSurface);
  body.querySelector("#ccConfirmBtn")?.addEventListener("click", async (ev) => {
    const btn = ev.currentTarget;
    btn.disabled = true;
    try {
      await onConfirm?.();
      closeEditorSurface();
    } catch {
      btn.disabled = false;
    }
  });
  body.querySelector("#ccConfirmBtn")?.focus();
}

function openNewFolderModal(onToast) {
  const body = openEditorSurface(
    "Nova Pasta de Chats",
    "Cria uma pasta local personalizada para agrupar os teus tópicos.",
    `
      <form id="chatFolderForm" class="form-grid">
        <div class="field">
          <label for="cfName">Nome da pasta</label>
          <input id="cfName" type="text" required maxlength="50" placeholder="Ex.: Estágio, Projetos IA, Código..." />
        </div>
        <div class="field">
          <label for="cfColor">Cor identificadora</label>
          <div class="chat-color-row">
            <input id="cfColor" class="chat-color-input" type="color" value="#38bdf8" />
            <span class="field-hint">Usada no ponto identificador da pasta e nos filtros.</span>
          </div>
        </div>
        <div class="form-actions">
          <button type="button" class="btn btn-outline btn-sm chat-btn-pill" id="cfCancelBtn">Cancelar</button>
          <button type="submit" class="btn btn-primary btn-sm chat-btn-pill">Criar Pasta</button>
        </div>
      </form>
    `,
    { wide: false }
  );
  if (!body) return;

  body.querySelector("#cfCancelBtn")?.addEventListener("click", closeEditorSurface);
  body.querySelector("#chatFolderForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = body.querySelector("#cfName")?.value.trim();
    const color = body.querySelector("#cfColor")?.value || "#38bdf8";
    if (!name) return;
    try {
      await manageChatFolder({ action: "upsert", name, color });
      closeEditorSurface();
      onToast?.(`Pasta "${name}" criada.`);
    } catch (err) {
      onToast?.(err.message || "Erro ao criar pasta.", "error");
    }
  });
  body.querySelector("#cfName")?.focus();
}

function openMergeChatsModal({ onOpenUrl, onToast, preselectedIds = [] }) {
  const st = getChatsState();
  const candidates = (st.threads || []).filter((t) => t.status !== "archived");
  if (candidates.length < 2) {
    onToast?.("Precisas de pelo menos 2 chats ativos para fundir.", "warn");
    return;
  }
  const preSet = new Set(Array.isArray(preselectedIds) ? preselectedIds : []);

  const listHtml = candidates
    .map(
      (t) => `
        <label class="chat-merge-item">
          <input type="checkbox" name="mergeChatId" value="${escapeHtml(t.id)}" ${preSet.has(t.id) ? "checked" : ""} />
          <div class="chat-merge-info">
            <div class="chat-merge-title">${escapeHtml(t.title)}</div>
            <div class="chat-merge-meta">v${t.generation} · ${t.turns_count}t${t.checkpoints_count ? ` · ${t.checkpoints_count} cp` : ""}</div>
          </div>
        </label>
      `
    )
    .join("");

  const body = openEditorSurface(
    "Fundir Chats num Novo Chat Limpo",
    "Seleciona 2 a 5 chats para consolidar checkpoints e contexto recente num único Prompt de Arranque.",
    `
      <form id="chatMergeForm" class="form-grid">
        <div class="field">
          <label>Chats a fundir (2 a 5)</label>
          <div class="chat-merge-list">${listHtml}</div>
        </div>
        <div class="form-row-2">
          <div class="field">
            <label for="cmTitle">Nome do tópico unificado (opcional)</label>
            <input id="cmTitle" type="text" maxlength="120" placeholder="Ex.: MAT · Preparação Exame Final" />
          </div>
          <div class="field">
            <label for="cmGoal">Foco / Próximo passo (opcional)</label>
            <input id="cmGoal" type="text" maxlength="400" placeholder="Ex.: Rever valores próprios e exercícios do Teste 3" />
          </div>
        </div>
        <div class="form-actions">
          <button type="button" class="btn btn-outline btn-sm chat-btn-pill" id="cmCancelBtn">Cancelar</button>
          <button type="button" class="btn btn-secondary btn-sm chat-btn-pill" id="cmCopyOnlyBtn">Gerar &amp; Copiar Prompt</button>
          <button type="submit" class="btn btn-primary btn-sm chat-btn-pill">Fundir &amp; Abrir Novo Chat ↗</button>
        </div>
      </form>
    `,
    { wide: true }
  );
  if (!body) return;

  const getSelectedIds = () =>
    Array.from(body.querySelectorAll('input[name="mergeChatId"]:checked')).map((el) => el.value);

  const runMerge = async (openInGemini) => {
    const ids = getSelectedIds();
    if (ids.length < 2 || ids.length > 5) {
      onToast?.("Seleciona entre 2 e 5 chats.", "warn");
      return;
    }
    const targetTitle = body.querySelector("#cmTitle")?.value.trim() || "";
    const customGoal = body.querySelector("#cmGoal")?.value.trim() || "";
    try {
      const res = await mergeChatsHandoff({
        chatIds: ids,
        targetTitle,
        customGoal,
        queueBoot: openInGemini,
      });
      try {
        await navigator.clipboard.writeText(res.boot_prompt);
      } catch {
        // ignora
      }
      closeEditorSurface();
      if (openInGemini) {
        onOpenUrl?.("https://gemini.google.com/app", res.target_title);
        onToast?.(`Fusão pronta ("${res.target_title}")! O Radar vai pré-preencher o novo chat (também copiado).`);
      } else {
        onToast?.(`Prompt fundido de ${ids.length} chats copiado para o clipboard.`);
      }
    } catch (err) {
      onToast?.(err.message || "Falha ao fundir chats.", "error");
    }
  };

  body.querySelector("#cmCancelBtn")?.addEventListener("click", closeEditorSurface);
  body.querySelector("#cmCopyOnlyBtn")?.addEventListener("click", () => runMerge(false));
  body.querySelector("#chatMergeForm")?.addEventListener("submit", (e) => {
    e.preventDefault();
    runMerge(true);
  });
}

async function triggerRenewFlow(chatId, chatTitle, { onOpenUrl, onToast }) {
  try {
    const res = await requestChatRenewHandoff(chatId);
    onOpenUrl?.(res.open_url, chatTitle);
    onToast?.(`Renovação agendada para "${chatTitle}". O Radar vai gerar o Checkpoint e abrir o vN+1.`);
  } catch (err) {
    onToast?.(err.message || "Falha ao agendar renovação.", "error");
  }
}

export async function openChatInspector(
  chatId,
  { folders, onOpenUrl, onOpenTool, onToast, bannerNote = null, initialTab = "ficha" }
) {
  const loadingBody = openEditorSurface(
    "A carregar chat…",
    chatId,
    '<div class="chat-inspector-scroll"><div class="empty-state chat-empty-inline">A ler SQLite local…</div></div>',
    { inspectorLayout: true }
  );
  if (!loadingBody) return;
  const loadingSessionId = inspectorSessionId;

  let detail;
  try {
    detail = await getChatDetail(chatId, { limit: 80, offset: 0, order: "desc" });
  } catch (err) {
    if (!isInspectorSessionAlive(loadingSessionId)) return;
    loadingBody.innerHTML = `<div class="empty-state">Erro ao abrir detalhe: ${escapeHtml(err.message)}</div>`;
    return;
  }
  if (!isInspectorSessionAlive(loadingSessionId)) return;

  const th = detail.thread;
  const lineage = detail.lineage || [];
  const checkpoints = detail.checkpoints || [];
  let turnsDesc = Array.isArray(detail.turns) ? [...detail.turns] : [];
  let hasMoreTurns = Boolean(detail.pagination?.hasMore);
  const allFolders = folders && folders.length ? folders : getChatsState().folders;
  let newestFirst = true;
  let activeTab = initialTab === "history" ? "history" : "ficha";

  const folderOptions = allFolders
    .map((f) => `<option value="${escapeHtml(f.id)}" ${f.id === th.folder_id ? "selected" : ""}>${escapeHtml(f.name)}</option>`)
    .join("");

  const statusOptions = [
    ["active", "Ativo"],
    ["paused", "Em Pausa"],
    ["renewed", "Renovado"],
    ["archived", "Arquivado"],
  ]
    .map(([val, lbl]) => `<option value="${val}" ${val === th.status ? "selected" : ""}>${lbl}</option>`)
    .join("");

  const lineageHtml =
    lineage.length > 1
      ? `
        <div class="field">
          <label>Linhagem (${lineage.length} gerações)</label>
          <div class="chat-lineage-pills">
            ${lineage
              .map(
                (g) => `
                  <button type="button" class="btn btn-xs ${g.id === th.id ? "btn-primary" : "btn-outline"} chat-btn-pill" data-inspect-gen="${escapeHtml(g.id)}">
                    v${g.generation} · ${escapeHtml(g.title.slice(0, 26))} (${g.turns_count}t)
                  </button>
                `
              )
              .join("")}
          </div>
        </div>
      `
      : "";

  const cpHtml = checkpoints.length
    ? `
        <div class="field">
          <label>Checkpoints Guardados (${checkpoints.length})</label>
          <div class="chat-turns-box is-checkpoints">
            ${checkpoints
              .map(
                (cp) => `
                  <div class="chat-turn-item">
                    <div class="chat-turn-role">
                      <span>${escapeHtml(cp.source.toUpperCase())} · ${escapeHtml((cp.created_at || "").slice(0, 10))}</span>
                      ${cp.boot_prompt ? `
                        <div class="chat-cp-actions">
                          <button type="button" class="btn btn-xs btn-outline chat-btn-pill" data-copy-boot="${cp.id}">Copiar Prompt</button>
                          <button type="button" class="btn btn-xs btn-primary chat-btn-pill" data-boot-cp="${cp.id}">Arrancar Novo Chat ↗</button>
                          <button type="button" class="btn btn-xs btn-danger-ghost chat-btn-pill" data-del-cp="${cp.id}" title="Apagar checkpoint">Apagar</button>
                        </div>` : `<button type="button" class="btn btn-xs btn-danger-ghost chat-btn-pill" data-del-cp="${cp.id}">Apagar</button>`}
                    </div>
                    <div class="chat-turn-body">${escapeHtml(cp.checkpoint_md || cp.boot_prompt)}</div>
                  </div>
                `
              )
              .join("")}
          </div>
        </div>
      `
    : '<div class="chat-empty-cp-bar">Sem checkpoints guardados — usa "Renovar" ou "Handoff" para criar um ponto de retoma.</div>';

  let activeTurnQuery = "";
  let searchMatchedTurns = null;
  let activeMarkIndex = -1;
  let activeTurnSearchAbort = null;

  const renderTurnsList = (desc) => {
    const sourceList = searchMatchedTurns !== null ? searchMatchedTurns : turnsDesc;
    if (!sourceList.length) {
      return activeTurnQuery
        ? `<div class="empty-state chat-empty-inline">Nenhuma ocorrência para "${escapeHtml(activeTurnQuery)}" neste chat.</div>`
        : '<div class="empty-state chat-empty-inline">Ainda sem turnos capturados neste chat. Abre-o no Gemini e clica em "Importar histórico completo" na pílula do Radar.</div>';
    }
    const ordered =
      searchMatchedTurns !== null
        ? sourceList
        : desc
          ? sourceList
          : [...sourceList].reverse();
    return ordered
      .map(
        (t) => `
          <div class="chat-turn-item role-${escapeHtml(t.role)}" data-turn-id="${t.id}">
            <div class="chat-turn-role">
              <span>#${Number(t.seq_hint || 0) + 1} · ${t.role === "user" ? "Tu" : "Gemini"}</span>
              <span>${fmtCharCount(t.char_count)}</span>
            </div>
            <div class="chat-turn-body">${activeTurnQuery ? highlightTurnHtml(t.content, activeTurnQuery) : escapeHtml(t.content)}</div>
          </div>
        `
      )
      .join("");
  };

  const subtitleText =
    th.turns_count > 0
      ? `${th.platform.toUpperCase()} · v${th.generation} · ${th.turns_count} turnos (${fmtTokens(th.est_tokens)}) · ${th.is_complete_history ? "Histórico completo" : "Captura parcial"}`
      : `${th.platform.toUpperCase()} · v${th.generation} · Sem turnos indexados`;

  const historyBadgeCount = Number(th.turns_count || 0) + checkpoints.length;

  const folderMeta = allFolders.find((f) => f.id === th.folder_id);
  const folderLabel = folderMeta?.name || "Utilitários";
  const folderColor = folderMeta?.color || "#38bdf8";
  const statusLabels = { active: "Ativo", paused: "Em Pausa", renewed: "Renovado", archived: "Arquivado" };
  const statusLabel = statusLabels[th.status] || th.status || "Ativo";
  const catalogTools = getState().tools || [];
  const linkedToolObj = th.linked_tool_id ? catalogTools.find((t) => t.id === th.linked_tool_id) || null : null;
  const linkedLocalPath = String(th.linked_local_path || "").trim();
  const toolSelectOptions = [
    '<option value="">Nenhuma ferramenta ligada</option>',
    ...catalogTools.map(
      (t) => `<option value="${escapeHtml(t.id)}" ${t.id === th.linked_tool_id ? "selected" : ""}>${escapeHtml(t.name)}</option>`
    ),
  ].join("");
  const linkedChipsHtml =
    linkedToolObj || linkedLocalPath
      ? `<div class="chat-linked-bar">
          ${
            linkedToolObj
              ? `<button type="button" class="chat-linked-chip" id="cdOpenLinkedToolBtn" title="Abrir ${escapeHtml(linkedToolObj.name)}">
                   <svg class="icon"><use href="#i-rocket"></use></svg>
                   <span>${escapeHtml(linkedToolObj.name)} ↗</span>
                 </button>`
              : ""
          }
          ${
            linkedLocalPath
              ? `<button type="button" class="chat-linked-chip is-path" id="cdOpenLinkedPathBtn" title="Abrir pasta local no explorador de ficheiros">
                   <svg class="icon"><use href="#i-folder"></use></svg>
                   <span>${escapeHtml(linkedLocalPath)}</span>
                 </button>`
              : ""
          }
        </div>`
      : "";
  const decisionsArr = Array.isArray(th.decisions) ? th.decisions.filter(Boolean) : [];
  const tagsArr = Array.isArray(th.tags) ? th.tags.filter(Boolean) : [];
  let isEditMode = false;

  const parentLinkDetailsHtml = !th.parent_chat_id
    ? (() => {
        const otherChats = (getChatsState().threads || []).filter((x) => x.id !== th.id);
        if (!otherChats.length) return "";
        const opts = otherChats
          .map((x) => `<option value="${escapeHtml(x.id)}">${escapeHtml(x.title)} (v${x.generation})</option>`)
          .join("");
        return `
          <details class="chat-lineage-details">
            <summary>Ligar a um chat pai (v1)…</summary>
            <div class="chat-lineage-link-box">
              <select id="cdParentSelect" class="chats-select-pill is-sm chat-parent-select">
                <option value="">Selecionar chat pai (v1)…</option>
                ${opts}
              </select>
              <button type="button" class="chats-action-btn is-sm" id="cdLinkParentBtn">Ligar Linhagem</button>
            </div>
          </details>
        `;
      })()
    : "";

  const body = openEditorSurface(
    th.title,
    subtitleText,
    `
      <div class="chat-detail-stack">
        <div class="chat-inspector-sticky-top">
          <div class="chat-inspector-toolbar">
            <div class="chat-inspector-primary-zone">
              <a class="btn btn-primary btn-sm chat-inspector-pill-btn" id="cdOpenGeminiBtn" href="${escapeHtml(safeExternalHref(th.url) || "#")}" target="_blank" rel="noopener noreferrer" draggable="false">Abrir no ${escapeHtml(getChatPlatformLabel(th.platform))} ↗</a>
              <span class="chat-inspector-divider" aria-hidden="true"></span>
              <div class="chat-inspector-ai-group" role="group" aria-label="Ações de memória e IA">
                ${
                  (th.platform || "gemini") === "gemini"
                    ? `<button type="button" class="chats-action-btn is-sm" id="cdRenewBtn" title="Renovar chat em Neon Alto (v${th.generation} → v${th.generation + 1})">
                         <span class="chats-btn-dot"></span>Renovar
                       </button>`
                    : ""
                }
                <button type="button" class="chats-action-btn is-sm is-ollama" id="cdOllamaSummarizeBtn" title="Gerar Objetivo, Estado Atual, Decisões e Tags localmente no Ollama">
                  <span class="chats-btn-dot"></span>Ficha Viva
                </button>
                <button type="button" class="chats-action-btn is-sm is-ollama" id="cdOllamaHandoffBtn" title="Gerar Checkpoint + Prompt de Arranque offline via Ollama">
                  Handoff
                </button>
              </div>
            </div>

            <div class="chat-inspector-util-group" role="group" aria-label="Utilitários do chat">
              <button type="button" class="chat-inspector-icon-btn" id="cdCopyUrlBtn" title="Copiar URL do chat" aria-label="Copiar URL">
                <svg class="icon"><use href="#i-copy"></use></svg>
              </button>
              <button type="button" class="chat-inspector-icon-btn" id="cdToggleEditBtn" aria-pressed="false" title="Editar Ficha Viva" aria-label="Editar Ficha Viva">
                <svg class="icon"><use href="#i-edit"></use></svg>
              </button>
              <button type="button" class="chat-inspector-icon-btn is-danger" id="cdDeleteBtn" title="Remover do índice local" aria-label="Remover do índice local">
                <svg class="icon"><use href="#i-trash"></use></svg>
              </button>
            </div>
          </div>

          <div id="cdOllamaStatus" class="chat-ollama-banner${bannerNote ? ` is-${escapeHtml(bannerNote.kind || "ok")}` : " hidden"}">${bannerNote ? escapeHtml(bannerNote.text || "") : ""}</div>

          <div class="chat-inspector-tabs" role="tablist" aria-label="Secções do inspetor">
            <button type="button" class="chat-inspector-tab${activeTab === "ficha" ? " active" : ""}" role="tab" aria-selected="${activeTab === "ficha" ? "true" : "false"}" data-inspector-tab="ficha">
              <svg class="icon"><use href="#i-sparkles"></use></svg>
              <span>Ficha Viva</span>
            </button>
            <button type="button" class="chat-inspector-tab${activeTab === "history" ? " active" : ""}" role="tab" aria-selected="${activeTab === "history" ? "true" : "false"}" data-inspector-tab="history">
              <svg class="icon"><use href="#i-message-square"></use></svg>
              <span>Turnos &amp; Checkpoints</span>
              <span class="chat-inspector-tab-count">${historyBadgeCount}</span>
            </button>
          </div>
        </div>

        <div class="chat-inspector-scroll" id="cdInspectorScroll">
          <div class="chat-inspector-panel" data-inspector-panel="ficha" ${activeTab === "ficha" ? "" : "hidden"}>
            ${lineageHtml}

            <div class="chat-read-view" id="cdReadView">
              <div class="chat-read-meta">
                <span class="chat-read-meta-pill">
                  <span class="chat-folder-inline-dot" style="background:${escapeHtml(folderColor)};"></span>
                  <span>${escapeHtml(folderLabel)}</span>
                </span>
                <span class="chat-read-meta-pill">${escapeHtml(statusLabel)}</span>
                <div class="chat-read-tags">
                  ${
                    tagsArr.length
                      ? tagsArr.map((t) => `<span class="chat-tag">#${escapeHtml(t)}</span>`).join("")
                      : '<span class="field-hint">Sem tags</span>'
                  }
                </div>
              </div>
              ${linkedChipsHtml}

              <div class="chat-read-grid">
                <div class="chat-read-block" data-read-block="summary">
                  <div class="chat-read-block-head">
                    <span class="chat-read-block-label">Objetivo / Resumo</span>
                    <button type="button" class="chat-read-expand-btn hidden" data-read-expand>Expandir ▾</button>
                  </div>
                  <p class="chat-read-text${(th.summary || "").trim() ? "" : " is-empty"}">${formatInlineMarkdownHtml((th.summary || "").trim() || "Ainda sem resumo definido.")}</p>
                </div>

                <div class="chat-read-block" data-read-block="state">
                  <div class="chat-read-block-head">
                    <span class="chat-read-block-label">Estado Atual</span>
                    <button type="button" class="chat-read-expand-btn hidden" data-read-expand>Expandir ▾</button>
                  </div>
                  <p class="chat-read-text${(th.current_state || "").trim() ? "" : " is-empty"}">${formatInlineMarkdownHtml((th.current_state || "").trim() || "Sem estado atual registado.")}</p>
                </div>
              </div>

              <div class="chat-read-block" data-read-block="decisions">
                <div class="chat-read-block-head">
                  <span class="chat-read-block-label">Decisões Fechadas${decisionsArr.length ? ` (${decisionsArr.length})` : ""}</span>
                  ${
                    decisionsArr.length > 3
                      ? `<button type="button" class="chat-read-expand-btn" data-read-expand data-extra-count="${decisionsArr.length - 3}">Expandir (+${decisionsArr.length - 3}) ▾</button>`
                      : ""
                  }
                </div>
                ${
                  decisionsArr.length
                    ? `<ul class="chat-read-list">${decisionsArr
                        .map((d, i) => `<li class="chat-read-decision${i >= 3 ? " is-extra" : ""}">${formatInlineMarkdownHtml(d)}</li>`)
                        .join("")}</ul>`
                    : '<p class="chat-read-text is-empty">Nenhuma decisão fechada registada.</p>'
                }
              </div>

              ${
                (th.notes || "").trim()
                  ? `<div class="chat-read-block" data-read-block="notes">
                       <div class="chat-read-block-head">
                         <span class="chat-read-block-label">Notas / Pendências</span>
                         <button type="button" class="chat-read-expand-btn hidden" data-read-expand>Expandir ▾</button>
                       </div>
                       <p class="chat-read-text">${formatInlineMarkdownHtml(th.notes.trim())}</p>
                     </div>`
                  : ""
              }

              ${parentLinkDetailsHtml}
            </div>

            <form id="chatDetailForm" class="form-grid" hidden>
              <div class="chat-detail-grid">
                <div class="field">
                  <label for="cdTitle">Título</label>
                  <input id="cdTitle" type="text" value="${escapeHtml(th.title)}" required />
                </div>
                <div class="field">
                  <label for="cdFolder">Pasta</label>
                  <select id="cdFolder">${folderOptions}</select>
                </div>
                <div class="field">
                  <label for="cdStatus">Estado</label>
                  <select id="cdStatus">${statusOptions}</select>
                </div>
              </div>

              <div class="form-row-2">
                <div class="field">
                  <label for="cdSummary">Objetivo / Resumo</label>
                  <textarea id="cdSummary" class="chat-autosize-ta" rows="2" placeholder="1–2 linhas sobre o que este chat resolve...">${escapeHtml(th.summary || "")}</textarea>
                </div>
                <div class="field">
                  <label for="cdCurrentState">Estado Atual</label>
                  <textarea id="cdCurrentState" class="chat-autosize-ta" rows="2" placeholder="Onde paraste exatamente neste tópico...">${escapeHtml(th.current_state || "")}</textarea>
                </div>
              </div>

              <div class="field">
                <label for="cdDecisions">Decisões Fechadas (1 por linha)</label>
                <textarea id="cdDecisions" class="chat-autosize-ta" rows="2" placeholder="Ex.: Usar SQLite WAL + FTS5&#10;Manter armazenamento fora do OneDrive">${escapeHtml(decisionsArr.join("\n"))}</textarea>
              </div>

              <div class="form-row-2">
                <div class="field">
                  <label for="cdTags">Tags (separadas por vírgula)</label>
                  <input id="cdTags" type="text" value="${escapeHtml(tagsArr.join(", "))}" placeholder="cachyos, limine, mat, supabase..." />
                </div>
                <div class="field">
                  <label for="cdNotes">Notas / Pendências</label>
                  <input id="cdNotes" type="text" value="${escapeHtml(th.notes || "")}" placeholder="O que falta fazer ou lembretes..." />
                </div>
              </div>

              <div class="form-row-2">
                <div class="field">
                  <label for="cdLinkedTool">Projeto / Ferramenta ligada</label>
                  <select id="cdLinkedTool">${toolSelectOptions}</select>
                </div>
                <div class="field">
                  <label for="cdLinkedLocalPath">Pasta local no PC (dentro de ~/)</label>
                  <input id="cdLinkedLocalPath" type="text" value="${escapeHtml(linkedLocalPath)}" placeholder="Ex.: ~/OneDrive/!Iscte Sintra/zExtra e Projetos (uni)/AI Center" />
                </div>
              </div>
            </form>
          </div>

          <div class="chat-inspector-panel" data-inspector-panel="history" ${activeTab === "history" ? "" : "hidden"}>
            ${cpHtml}

            <div class="field">
              <div class="chat-turns-head">
                <label id="cdTurnsCountLabel">Turnos Indexados (${turnsDesc.length} de ${th.turns_count})</label>
                <div class="chat-turns-controls">
                  ${hasMoreTurns ? '<button type="button" class="chats-action-btn is-xs" id="cdLoadMoreTurnsBtn">Carregar mais antigos</button>' : ""}
                  ${turnsDesc.length > 1 ? '<button type="button" class="chats-action-btn is-xs" id="cdToggleOrderBtn">Ordem: Mais recentes</button>' : ""}
                  ${(th.platform || "gemini") === "gemini" ? '<button type="button" class="chats-action-btn is-xs" id="cdImportHistoryBtn" title="Abrir no Gemini e importar histórico completo automaticamente"><svg class="icon"><use href="#i-refresh"></use></svg><span>Importar no Gemini ↗</span></button>' : ""}
                  ${th.turns_count > 0 ? '<button type="button" class="chats-action-btn is-xs" id="cdExportMdBtn" title="Descarregar conversa completa em Markdown (.md)"><svg class="icon"><use href="#i-download"></use></svg><span>Exportar .md</span></button>' : ""}
                </div>
              </div>
              ${
                th.turns_count > 0
                  ? `<div class="chat-turns-search-bar">
                       <svg class="icon"><use href="#i-search"></use></svg>
                       <input type="search" id="cdTurnsSearchInput" placeholder="Pesquisar em todos os ${th.turns_count} turnos deste chat…" autocomplete="off" />
                       <span class="chat-turns-match-count hidden" id="cdTurnsMatchCount"></span>
                       <div class="chat-turns-jump-group hidden" id="cdTurnsJumpGroup">
                         <button type="button" class="chats-action-btn is-xs" id="cdTurnsPrevBtn" title="Ocorrência anterior">↑</button>
                         <button type="button" class="chats-action-btn is-xs" id="cdTurnsNextBtn" title="Próxima ocorrência">↓</button>
                       </div>
                       <button type="button" class="chats-search-clear hidden" id="cdTurnsSearchClearBtn" title="Limpar pesquisa">×</button>
                     </div>`
                  : ""
              }
              <div class="chat-turns-box" id="cdTurnsBox">${renderTurnsList(newestFirst)}</div>
            </div>
          </div>
        </div>

        <footer class="chat-inspector-footer">
          <div class="chat-inspector-footer-left" id="cdFooterHint">
            <span class="field-hint">${escapeHtml(th.is_complete_history ? "Histórico completo no SQLite FTS5" : "Captura parcial · importa no Radar para histórico completo")}</span>
          </div>
          <div class="chat-inspector-footer-actions" id="cdFooterReadActions">
            ${
              !th.is_complete_history && (th.platform || "gemini") === "gemini"
                ? `<button type="button" class="btn btn-secondary btn-sm chat-btn-pill" id="cdFooterImportBtn" title="Abrir no Gemini e importar todos os turnos automaticamente">
                     <svg class="icon"><use href="#i-download"></use></svg>
                     <span>Importar Histórico ↗</span>
                   </button>`
                : ""
            }
            <button type="button" class="btn btn-secondary btn-sm chat-btn-pill" id="cdCopySummaryBtn" title="Copiar resumo estruturado completo deste chat (Markdown)">
              <svg class="icon"><use href="#i-clipboard"></use></svg>
              <span>Copiar Resumo</span>
            </button>
            <button type="button" class="btn btn-outline btn-sm chat-btn-pill" id="cdFooterCloseBtn">Fechar</button>
          </div>
          <div class="chat-inspector-footer-actions" id="cdFooterEditActions" hidden>
            <button type="button" class="btn btn-outline btn-sm chat-btn-pill" id="cdCancelBtn">Cancelar</button>
            <button type="submit" form="chatDetailForm" class="btn btn-primary btn-sm chat-btn-pill">Guardar Alterações</button>
          </div>
        </footer>
      </div>
    `,
    { inspectorLayout: true }
  );

  if (!body) return;

  const autoSizeTextarea = (ta) => {
    if (!ta) return;
    ta.style.height = "auto";
    ta.style.height = `${Math.min(340, Math.max(64, ta.scrollHeight + 2))}px`;
  };

  const syncReadOverflowButtons = () => {
    body.querySelectorAll(".chat-read-block").forEach((block) => {
      const textEl = block.querySelector(".chat-read-text:not(.is-empty)");
      const btn = block.querySelector("[data-read-expand]");
      if (!textEl || !btn || btn.dataset.extraCount) return;
      const isClipped = textEl.scrollHeight > textEl.clientHeight + 2;
      btn.classList.toggle("hidden", !isClipped && !block.classList.contains("is-expanded"));
    });
  };
  requestAnimationFrame(syncReadOverflowButtons);

  body.querySelectorAll("[data-read-expand]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const block = btn.closest(".chat-read-block");
      if (!block) return;
      const nowExp = !block.classList.contains("is-expanded");
      block.classList.toggle("is-expanded", nowExp);
      const extra = btn.dataset.extraCount;
      btn.textContent = nowExp ? "Recolher ▴" : extra ? `Expandir (+${extra}) ▾` : "Expandir ▾";
    });
  });

  const readViewEl = body.querySelector("#cdReadView");
  const editFormEl = body.querySelector("#chatDetailForm");
  const toggleEditBtn = body.querySelector("#cdToggleEditBtn");

  const setActiveInspectorTab = (nextTab) => {
    activeTab = nextTab === "history" ? "history" : "ficha";
    body.querySelectorAll("[data-inspector-tab]").forEach((b) => {
      const isAct = b.dataset.inspectorTab === activeTab;
      b.classList.toggle("active", isAct);
      b.setAttribute("aria-selected", isAct ? "true" : "false");
    });
    body.querySelectorAll("[data-inspector-panel]").forEach((panel) => {
      panel.hidden = panel.dataset.inspectorPanel !== activeTab;
    });
    syncFooterVisibility();
    const scrollEl = body.querySelector("#cdInspectorScroll");
    if (scrollEl) scrollEl.scrollTop = 0;
    if (activeTab === "ficha" && !isEditMode) requestAnimationFrame(syncReadOverflowButtons);
  };

  const footerReadActions = body.querySelector("#cdFooterReadActions");
  const footerEditActions = body.querySelector("#cdFooterEditActions");

  const syncFooterVisibility = () => {
    const showEditFooter = Boolean(isEditMode && activeTab === "ficha");
    if (footerReadActions) footerReadActions.hidden = showEditFooter;
    if (footerEditActions) footerEditActions.hidden = !showEditFooter;
  };

  const setEditMode = (editing) => {
    isEditMode = Boolean(editing);
    if (isEditMode && activeTab !== "ficha") {
      setActiveInspectorTab("ficha");
    }
    if (readViewEl) readViewEl.hidden = isEditMode;
    if (editFormEl) editFormEl.hidden = !isEditMode;
    if (toggleEditBtn) {
      toggleEditBtn.classList.toggle("is-active", isEditMode);
      toggleEditBtn.setAttribute("aria-pressed", isEditMode ? "true" : "false");
      toggleEditBtn.title = isEditMode ? "Voltar a modo leitura" : "Editar Ficha Viva";
    }
    syncFooterVisibility();
    if (isEditMode) {
      body.querySelectorAll("textarea.chat-autosize-ta").forEach(autoSizeTextarea);
      body.querySelector("#cdTitle")?.focus();
    } else {
      requestAnimationFrame(syncReadOverflowButtons);
    }
  };

  body.querySelectorAll("textarea.chat-autosize-ta").forEach((ta) => {
    ta.addEventListener("input", () => autoSizeTextarea(ta));
  });

  toggleEditBtn?.addEventListener("click", () => setEditMode(!isEditMode));
  body.querySelector("#cdFooterCloseBtn")?.addEventListener("click", closeEditorSurface);

  // Separadores do Inspetor (alternância local sem refazer pedido)
  body.querySelectorAll("[data-inspector-tab]").forEach((tabBtn) => {
    tabBtn.addEventListener("click", () => setActiveInspectorTab(tabBtn.dataset.inspectorTab));
  });

  body.querySelector("#cdOpenGeminiBtn")?.addEventListener("click", (e) => {
    if (!safeExternalHref(th.url)) {
      e.preventDefault();
      return;
    }
    if (!e.ctrlKey && !e.metaKey && !e.shiftKey && e.button === 0) {
      onToast?.(`A abrir "${th.title}" no Gemini…`);
    }
  });
  body.querySelector("#cdRenewBtn")?.addEventListener("click", () => {
    closeEditorSurface();
    triggerRenewFlow(th.id, th.title, { onOpenUrl, onToast });
  });

  const setOllamaBanner = (kind, text) => {
    const box = body.querySelector("#cdOllamaStatus");
    if (!box) return;
    box.className = `chat-ollama-banner is-${kind}`;
    box.textContent = text;
  };

  const mySessionId = inspectorSessionId;

  body.querySelector("#cdOllamaSummarizeBtn")?.addEventListener("click", async (ev) => {
    const btn = ev.currentTarget;
    const otherBtn = body.querySelector("#cdOllamaHandoffBtn");
    btn.disabled = true;
    if (otherBtn) otherBtn.disabled = true;
    const prevHtml = btn.innerHTML;
    const started = Date.now();
    let timer = null;
    const updateTick = () => {
      if (!isInspectorSessionAlive(mySessionId)) {
        if (timer) clearInterval(timer);
        return;
      }
      const sec = Math.floor((Date.now() - started) / 1000);
      btn.textContent = `A resumir (${sec}s)…`;
      setOllamaBanner(
        "running",
        `Ollama local a gerar Ficha Viva (${sec}s)… Podes fechar este modal se quiseres; o resumo continua em segundo plano.`
      );
    };
    updateTick();
    timer = setInterval(updateTick, 1000);
    try {
      const res = await summarizeChatOllama({ chatId: th.id, alsoCheckpoint: false, queueBoot: false });
      clearInterval(timer);
      const t = res.thread || {};
      const msg = `Ficha Viva de "${th.title}" gerada em ${res.elapsedSec ?? "?"}s via ${res.model} (${(t.decisions || []).length} decisões, ${(t.tags || []).length} tags).`;
      onToast?.(msg);
      if (isInspectorSessionAlive(mySessionId)) {
        openChatInspector(th.id, {
          folders: allFolders,
          onOpenUrl,
          onOpenTool,
          onToast,
          bannerNote: { kind: "ok", text: msg },
          initialTab: "ficha",
        });
      }
    } catch (err) {
      clearInterval(timer);
      const errMsg =
        err?.name === "AbortError"
          ? "Timeout ao aguardar resposta do Ollama local."
          : err?.message || "Falha ao resumir com Ollama.";
      if (isInspectorSessionAlive(mySessionId)) {
        btn.disabled = false;
        if (otherBtn) otherBtn.disabled = false;
        btn.innerHTML = prevHtml;
        setOllamaBanner("err", `Erro Ollama: ${errMsg}`);
      }
      onToast?.(errMsg, "error");
    }
  });

  body.querySelector("#cdOllamaHandoffBtn")?.addEventListener("click", async (ev) => {
    const btn = ev.currentTarget;
    const otherBtn = body.querySelector("#cdOllamaSummarizeBtn");
    btn.disabled = true;
    if (otherBtn) otherBtn.disabled = true;
    const prevTxt = btn.textContent;
    const started = Date.now();
    let timer = null;
    const updateTick = () => {
      if (!isInspectorSessionAlive(mySessionId)) {
        if (timer) clearInterval(timer);
        return;
      }
      const sec = Math.floor((Date.now() - started) / 1000);
      btn.textContent = `Handoff (${sec}s)…`;
      setOllamaBanner("running", `Ollama local a gerar Checkpoint + Prompt de Arranque offline (${sec}s)…`);
    };
    updateTick();
    timer = setInterval(updateTick, 1000);
    try {
      const res = await summarizeChatOllama({ chatId: th.id, alsoCheckpoint: true, queueBoot: true });
      clearInterval(timer);
      try { await navigator.clipboard.writeText(res.boot_prompt || ""); } catch {}
      if (isInspectorSessionAlive(mySessionId)) closeEditorSurface();
      onOpenUrl?.("https://gemini.google.com/app", th.title);
      onToast?.(`Checkpoint offline gerado em ${res.elapsedSec ?? "?"}s (${res.model})! Novo chat aberto.`);
    } catch (err) {
      clearInterval(timer);
      const errMsg =
        err?.name === "AbortError"
          ? "Timeout ao aguardar Handoff Offline do Ollama."
          : err?.message || "Falha ao gerar Handoff Offline.";
      if (isInspectorSessionAlive(mySessionId)) {
        btn.disabled = false;
        if (otherBtn) otherBtn.disabled = false;
        btn.textContent = prevTxt;
        setOllamaBanner("err", `Erro Ollama: ${errMsg}`);
      }
      onToast?.(errMsg, "error");
    }
  });

  body.querySelector("#cdLinkParentBtn")?.addEventListener("click", async () => {
    const parentId = body.querySelector("#cdParentSelect")?.value;
    if (!parentId) {
      onToast?.("Escolhe primeiro o chat pai.", "warn");
      return;
    }
    try {
      await linkChatLineage({ parentChatId: parentId, childChatId: th.id });
      onToast?.("Linhagem ligada com sucesso!");
      openChatInspector(th.id, { folders: allFolders, onOpenUrl, onOpenTool, onToast, initialTab: "ficha" });
    } catch (err) {
      onToast?.(err.message || "Falha ao ligar linhagem.", "error");
    }
  });

  body.querySelectorAll("[data-boot-cp]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const cp = checkpoints.find((c) => String(c.id) === btn.dataset.bootCp);
      if (!cp?.boot_prompt) return;
      try {
        await requestBootFromCheckpoint({
          chatId: th.id,
          checkpointId: cp.id,
          bootPrompt: cp.boot_prompt,
          title: th.title,
        });
        try { await navigator.clipboard.writeText(cp.boot_prompt); } catch {}
        closeEditorSurface();
        onOpenUrl?.("https://gemini.google.com/app", th.title);
        onToast?.("Novo chat aberto — o Radar vai pré-preencher o Prompt de Arranque.");
      } catch (err) {
        onToast?.(err.message || "Falha ao preparar arranque.", "error");
      }
    });
  });

  body.querySelectorAll("[data-del-cp]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!armInlineConfirm(btn, "Confirmar?")) return;
      try {
        await deleteChatCheckpoint(Number(btn.dataset.delCp));
        onToast?.("Checkpoint removido.");
        openChatInspector(th.id, { folders: allFolders, onOpenUrl, onOpenTool, onToast, initialTab: "history" });
      } catch (err) {
        onToast?.(err.message || "Falha ao apagar checkpoint.", "error");
      }
    });
  });

  body.querySelector("#cdCopyUrlBtn")?.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(th.url);
      onToast?.("URL do chat copiado.");
    } catch {
      onToast?.("Falha ao copiar URL.", "error");
    }
  });

  let copySummaryTimer = null;
  const copySummaryBtn = body.querySelector("#cdCopySummaryBtn");
  copySummaryBtn?.addEventListener("click", async () => {
    const { text, hasRichContent } = buildChatSummaryMarkdown(th, {
      folderName: folderLabel,
      checkpoints,
    });
    try {
      await navigator.clipboard.writeText(text);
      onToast?.(
        hasRichContent
          ? "Resumo completo do chat copiado (Markdown)."
          : "Metadados copiados (gera a Ficha Viva para incluir o resumo completo).",
        hasRichContent ? "info" : "warn"
      );
      if (copySummaryTimer) clearTimeout(copySummaryTimer);
      copySummaryBtn.classList.add("is-copied");
      copySummaryBtn.innerHTML = '<svg class="icon"><use href="#i-check"></use></svg><span>Copiado</span>';
      copySummaryTimer = setTimeout(() => {
        if (!copySummaryBtn.isConnected) return;
        copySummaryBtn.classList.remove("is-copied");
        copySummaryBtn.innerHTML = '<svg class="icon"><use href="#i-clipboard"></use></svg><span>Copiar Resumo</span>';
      }, 1500);
    } catch {
      onToast?.("Falha ao copiar resumo do chat.", "error");
    }
  });

  body.querySelector("#cdCancelBtn")?.addEventListener("click", () => setEditMode(false));

  body.querySelector("#cdOpenLinkedToolBtn")?.addEventListener("click", () => {
    if (!linkedToolObj) return;
    if (typeof onOpenTool === "function") {
      onOpenTool(linkedToolObj);
    } else if (safeExternalHref(linkedToolObj.url)) {
      window.open(linkedToolObj.url, "_blank", "noopener,noreferrer");
    }
  });

  body.querySelector("#cdOpenLinkedPathBtn")?.addEventListener("click", async () => {
    if (!linkedLocalPath) return;
    try {
      await openChatLocalPath(linkedLocalPath);
      onToast?.("Pasta local aberta no explorador de ficheiros.");
    } catch (err) {
      onToast?.(err.message || "Não foi possível abrir a pasta local.", "error");
    }
  });

  const handleInspectorAutoImport = async (btnEl) => {
    if (btnEl) btnEl.disabled = true;
    try {
      await triggerAutoImportInGemini(th.id, th.url, { onOpenUrl, onToast });
    } finally {
      if (btnEl && btnEl.isConnected) btnEl.disabled = false;
    }
  };
  body.querySelector("#cdImportHistoryBtn")?.addEventListener("click", (e) => handleInspectorAutoImport(e.currentTarget));
  body.querySelector("#cdFooterImportBtn")?.addEventListener("click", (e) => handleInspectorAutoImport(e.currentTarget));

  const toggleOrderBtn = body.querySelector("#cdToggleOrderBtn");
  const loadMoreBtn = body.querySelector("#cdLoadMoreTurnsBtn");
  const exportMdBtn = body.querySelector("#cdExportMdBtn");
  const turnsCountLabel = body.querySelector("#cdTurnsCountLabel");
  const turnsBox = body.querySelector("#cdTurnsBox");
  const turnsSearchInput = body.querySelector("#cdTurnsSearchInput");
  const turnsMatchCount = body.querySelector("#cdTurnsMatchCount");
  const turnsJumpGroup = body.querySelector("#cdTurnsJumpGroup");
  const turnsPrevBtn = body.querySelector("#cdTurnsPrevBtn");
  const turnsNextBtn = body.querySelector("#cdTurnsNextBtn");
  const turnsSearchClearBtn = body.querySelector("#cdTurnsSearchClearBtn");

  const syncMarkNavigation = (jumpTo = 0) => {
    if (!turnsBox) return;
    const marks = Array.from(turnsBox.querySelectorAll("mark.chat-turn-mark"));
    if (!activeTurnQuery || !marks.length) {
      activeMarkIndex = -1;
      if (turnsMatchCount) {
        turnsMatchCount.textContent = activeTurnQuery ? "0" : "";
        turnsMatchCount.classList.toggle("hidden", !activeTurnQuery);
      }
      turnsJumpGroup?.classList.add("hidden");
      return;
    }
    activeMarkIndex = ((jumpTo % marks.length) + marks.length) % marks.length;
    marks.forEach((m, idx) => m.classList.toggle("is-current", idx === activeMarkIndex));
    marks[activeMarkIndex].scrollIntoView({ behavior: "smooth", block: "center" });
    if (turnsMatchCount) {
      turnsMatchCount.textContent = `${activeMarkIndex + 1}/${marks.length}`;
      turnsMatchCount.classList.remove("hidden");
    }
    turnsJumpGroup?.classList.toggle("hidden", marks.length <= 1);
  };

  const runTurnSearch = async (rawQ) => {
    const q = String(rawQ || "").trim();
    activeTurnQuery = q;
    turnsSearchClearBtn?.classList.toggle("hidden", !q);
    if (activeTurnSearchAbort) {
      activeTurnSearchAbort.abort();
      activeTurnSearchAbort = null;
    }
    if (!q) {
      searchMatchedTurns = null;
      if (turnsCountLabel) turnsCountLabel.textContent = `Turnos Indexados (${turnsDesc.length} de ${th.turns_count})`;
      if (turnsBox) turnsBox.innerHTML = renderTurnsList(newestFirst);
      syncMarkNavigation(0);
      return;
    }
    const ac = new AbortController();
    activeTurnSearchAbort = ac;
    try {
      const res = await searchChatTurns(th.id, q, {
        limit: 150,
        order: newestFirst ? "desc" : "asc",
        signal: ac.signal,
      });
      if (!isInspectorSessionAlive(mySessionId) || activeTurnQuery !== q) return;
      searchMatchedTurns = Array.isArray(res.turns) ? res.turns : [];
      if (turnsCountLabel) {
        turnsCountLabel.textContent = `${searchMatchedTurns.length} turno(s) encontrado(s) de ${th.turns_count}`;
      }
      if (turnsBox) turnsBox.innerHTML = renderTurnsList(newestFirst);
      syncMarkNavigation(0);
    } catch (err) {
      if (err?.name !== "AbortError") {
        onToast?.(err?.message || "Falha na pesquisa interna.", "error");
      }
    } finally {
      if (activeTurnSearchAbort === ac) activeTurnSearchAbort = null;
    }
  };

  const debouncedTurnSearch = debounce((val) => runTurnSearch(val), 220);
  turnsSearchInput?.addEventListener("input", () => debouncedTurnSearch(turnsSearchInput.value));
  turnsSearchInput?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      if (activeMarkIndex >= 0) syncMarkNavigation(activeMarkIndex + (e.shiftKey ? -1 : 1));
      else {
        debouncedTurnSearch.cancel();
        runTurnSearch(turnsSearchInput.value);
      }
    } else if (e.key === "Escape" && turnsSearchInput.value) {
      e.stopPropagation();
      turnsSearchInput.value = "";
      debouncedTurnSearch.cancel();
      runTurnSearch("");
    }
  });
  turnsPrevBtn?.addEventListener("click", () => syncMarkNavigation(activeMarkIndex - 1));
  turnsNextBtn?.addEventListener("click", () => syncMarkNavigation(activeMarkIndex + 1));
  turnsSearchClearBtn?.addEventListener("click", () => {
    if (turnsSearchInput) turnsSearchInput.value = "";
    debouncedTurnSearch.cancel();
    runTurnSearch("");
    turnsSearchInput?.focus();
  });

  exportMdBtn?.addEventListener("click", async () => {
    exportMdBtn.disabled = true;
    try {
      const res = await exportChatMarkdown(th.id);
      downloadMarkdownFile(res.filename, res.markdown);
      onToast?.(`Conversa exportada (${res.turnsCount} turnos · ${res.filename}).`);
    } catch (err) {
      onToast?.(err.message || "Falha ao exportar conversa.", "error");
    } finally {
      if (exportMdBtn.isConnected) exportMdBtn.disabled = false;
    }
  });

  toggleOrderBtn?.addEventListener("click", () => {
    newestFirst = !newestFirst;
    toggleOrderBtn.textContent = newestFirst ? "Ordem: Mais recentes" : "Ordem: Cronológica (início)";
    if (activeTurnQuery) {
      runTurnSearch(activeTurnQuery);
    } else if (turnsBox) {
      turnsBox.innerHTML = renderTurnsList(newestFirst);
    }
  });
  loadMoreBtn?.addEventListener("click", async () => {
    loadMoreBtn.disabled = true;
    loadMoreBtn.textContent = "A carregar…";
    try {
      const more = await getChatDetail(th.id, { limit: 80, offset: turnsDesc.length, order: "desc" });
      if (!isInspectorSessionAlive(mySessionId)) return;
      const incoming = Array.isArray(more.turns) ? more.turns : [];
      const seenIds = new Set(turnsDesc.map((x) => x.id));
      for (const item of incoming) {
        if (!seenIds.has(item.id)) turnsDesc.push(item);
      }
      hasMoreTurns = Boolean(more.pagination?.hasMore);
      if (turnsCountLabel) turnsCountLabel.textContent = `Turnos Indexados (${turnsDesc.length} de ${th.turns_count})`;
      if (turnsBox) turnsBox.innerHTML = renderTurnsList(newestFirst);
      if (!hasMoreTurns) {
        loadMoreBtn.remove();
      } else {
        loadMoreBtn.disabled = false;
        loadMoreBtn.textContent = "Carregar mais antigos";
      }
    } catch (err) {
      loadMoreBtn.disabled = false;
      loadMoreBtn.textContent = "Carregar mais antigos";
      onToast?.(err.message || "Falha ao carregar mais turnos.", "error");
    }
  });

  body.querySelectorAll("[data-inspect-gen]").forEach((btn) => {
    btn.addEventListener("click", () => {
      openChatInspector(btn.dataset.inspectGen, { folders: allFolders, onOpenUrl, onOpenTool, onToast, initialTab: activeTab });
    });
  });

  body.querySelectorAll("[data-copy-boot]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const cp = checkpoints.find((c) => String(c.id) === btn.dataset.copyBoot);
      if (!cp?.boot_prompt) return;
      try {
        await navigator.clipboard.writeText(cp.boot_prompt);
        onToast?.("Prompt de arranque copiado.");
      } catch {
        onToast?.("Falha ao copiar.", "error");
      }
    });
  });

  body.querySelector("#cdDeleteBtn")?.addEventListener("click", async (ev) => {
    const btn = ev.currentTarget;
    if (!armInlineConfirm(btn, "Confirmar?")) return;
    try {
      await updateChatThread({ chat_id: th.id, delete: true });
      closeEditorSurface();
      onToast?.("Chat removido do índice local.");
    } catch (err) {
      onToast?.(err.message || "Falha ao remover.", "error");
    }
  });

  body.querySelector("#chatDetailForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const title = body.querySelector("#cdTitle")?.value.trim();
    const folder_id = body.querySelector("#cdFolder")?.value;
    const status = body.querySelector("#cdStatus")?.value;
    const summary = body.querySelector("#cdSummary")?.value.trim();
    const current_state = body.querySelector("#cdCurrentState")?.value.trim();
    const decisions = (body.querySelector("#cdDecisions")?.value || "")
      .split("\n")
      .map((x) => x.replace(/^[-*•]\s*/, "").trim())
      .filter(Boolean);
    const notes = body.querySelector("#cdNotes")?.value.trim();
    const linked_tool_id = body.querySelector("#cdLinkedTool")?.value || "";
    const linked_local_path = body.querySelector("#cdLinkedLocalPath")?.value.trim() || "";
    const tags = (body.querySelector("#cdTags")?.value || "")
      .split(",")
      .map((x) => x.trim())
      .filter(Boolean);
    try {
      await updateChatThread({
        chat_id: th.id,
        title,
        folder_id,
        status,
        summary,
        current_state,
        decisions,
        notes,
        tags,
        linked_tool_id,
        linked_local_path,
      });
      closeEditorSurface();
      onToast?.("Alterações guardadas.");
    } catch (err) {
      onToast?.(err.message || "Falha ao guardar.", "error");
    }
  });
}

let debouncedFtsRunner = null;
let globalListenersBound = false;
let lastRenderedCardSig = "";

function bindGlobalListenersOnce() {
  if (globalListenersBound) return;
  globalListenersBound = true;

  document.addEventListener("keydown", (e) => {
    const input = document.getElementById("chatsSearchInput");
    const chatsActive = Boolean(input && input.offsetParent !== null);
    if (!chatsActive) return;

    const modalOpen = Boolean(
      document.getElementById("editorModal") &&
        !document.getElementById("editorModal").classList.contains("hidden")
    );

    if (e.key === "Escape") {
      if (modalOpen) return;
      if (openPopoverName || openCardMenuId) {
        closeLocalOverlays();
        return;
      }
      if (document.activeElement === input && input.value) {
        debouncedFtsRunner?.cancel?.();
        input.value = "";
        document.getElementById("chatsSearchClearBtn")?.classList.add("hidden");
        document.getElementById("chatsSearchKbd")?.classList.remove("hidden");
        updateChatsFilters({ q: "" }, { silent: true });
        searchChatsFts("", 0);
        refreshChats({ includeOllama: false });
        return;
      }
      if (getChatsState().selectedIds.size > 0) {
        clearChatSelection();
        return;
      }
      return;
    }

    if (modalOpen || e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey) return;
    const tag = (document.activeElement?.tagName || "").toLowerCase();
    if (tag === "input" || tag === "textarea" || tag === "select" || document.activeElement?.isContentEditable) {
      return;
    }
    e.preventDefault();
    input.focus();
    input.select();
  });

  document.addEventListener("click", (e) => {
    if (!openPopoverName && !openCardMenuId) return;
    if (
      e.target.closest(".chats-popover") ||
      e.target.closest("#chatsStatusPillBtn") ||
      e.target.closest("#chatsFiltersBtn") ||
      e.target.closest(".chat-card-menu") ||
      e.target.closest("[data-card-menu]")
    ) {
      return;
    }
    closeLocalOverlays();
  });
}

function countActiveSecondaryFilters(f) {
  let n = 0;
  if (f.health && f.health !== "all") n += 1;
  if (f.memory && f.memory !== "all") n += 1;
  if (f.activity && f.activity !== "all") n += 1;
  if (f.status && f.status !== "active") n += 1;
  if (f.tag && f.tag.trim()) n += 1;
  if (!f.pinnedOnly) n += 1;
  if (!f.grouped) n += 1;
  return n;
}

function renderCardMenuHtml(th, { hasTurns, isSummarizing, ollamaReachable, isMenuOpen }) {
  return `
    <div class="chat-card-menu" role="menu" data-card-menu-panel="${escapeHtml(th.id)}" ${isMenuOpen ? "" : "hidden"}>
      <button type="button" class="chat-card-menu-item" data-menu-action="inspect" data-chat-target="${escapeHtml(th.id)}">Inspecionar detalhes</button>
      ${
        hasTurns && ollamaReachable
          ? `<button type="button" class="chat-card-menu-item" data-menu-action="summarize" data-chat-target="${escapeHtml(th.id)}">${isSummarizing ? "A gerar Ficha Viva…" : "Gerar Ficha Viva (Ollama)"}</button>`
          : ""
      }
      ${(th.platform || "gemini") === "gemini" ? `<button type="button" class="chat-card-menu-item" data-menu-action="import-history" data-chat-target="${escapeHtml(th.id)}" data-chat-url="${escapeHtml(th.url)}">Importar histórico ↗</button>` : ""}
      <button type="button" class="chat-card-menu-item" data-menu-action="copy-summary" data-chat-target="${escapeHtml(th.id)}">Copiar resumo</button>
      <button type="button" class="chat-card-menu-item" data-menu-action="copy-url" data-chat-target="${escapeHtml(th.id)}" data-chat-url="${escapeHtml(th.url)}">Copiar URL</button>
      ${
        th.status !== "archived"
          ? `<button type="button" class="chat-card-menu-item" data-menu-action="archive" data-chat-target="${escapeHtml(th.id)}">Arquivar</button>`
          : `<button type="button" class="chat-card-menu-item" data-menu-action="unarchive" data-chat-target="${escapeHtml(th.id)}">Reativar</button>`
      }
      <button type="button" class="chat-card-menu-item is-danger" data-menu-action="delete" data-chat-target="${escapeHtml(th.id)}" data-chat-title="${escapeHtml(th.title)}">Remover do índice</button>
    </div>
  `;
}

export function renderChatsView({ root, titleEl, subtitleEl, handlers }) {
  bindGlobalListenersOnce();
  const isSilentRender = consumeSilentRenderFlag();
  startChatsAutoRefresh({
    intervalMs: 15000,
    shouldPause: () => {
      const cur = getChatsState();
      const ed = document.getElementById("editorModal");
      const cmd = document.getElementById("cmdModal");
      const modalOpen =
        Boolean(ed && !ed.classList.contains("hidden")) ||
        Boolean(cmd && !cmd.classList.contains("hidden"));
      const searchFocused = Boolean(document.activeElement && document.activeElement.id === "chatsSearchInput");
      const dragging =
        document.body.classList.contains("is-dragging-chat-card") || Date.now() < justDraggedUntil;
      return (
        modalOpen ||
        openPopoverName !== null ||
        openCardMenuId !== null ||
        dragging ||
        searchFocused ||
        cur.loading ||
        cur.batchSummarize.running ||
        cur.summarizingIds.size > 0 ||
        cur.indexingEmbeddings
      );
    },
  });

  const st = getChatsState();
  const { onOpenUrl, onOpenTool, onOpenSettings, onToast } = handlers || {};
  const topbarSlot = ensureTopbarChatsSlot();

  const prevActive = document.activeElement;
  const keepSearchFocus = Boolean(prevActive && prevActive.id === "chatsSearchInput");
  const selStart = keepSearchFocus ? prevActive.selectionStart : null;
  const selEnd = keepSearchFocus ? prevActive.selectionEnd : null;

  const f = st.filters;
  const ui = st.ui || { viewMode: "grid", groupByFolder: true };
  const viewMode = ui.viewMode || "grid";
  const groupByFolder = resolveEffectiveGroupByFolder(ui, f.folder);

  const isCloudReadOnly = Boolean(st.bridgeOnline === false && st.cloudMode);
  const isOfflineReadOnly = Boolean(st.bridgeOnline === false && !st.cloudMode && st.offlineSnapshot);
  root.dataset.chatsReadonly = isCloudReadOnly || isOfflineReadOnly ? "1" : "0";
  const snapDateLabel = st.snapshotCachedAt
    ? new Date(st.snapshotCachedAt).toLocaleString("pt-PT", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })
    : "";

  titleEl.textContent = "All The Chats";
  subtitleEl.textContent =
    st.bridgeOnline === true
      ? `${st.counts.pinnedInGemini} ativos · memória local privada`
      : isCloudReadOnly
        ? `${st.threads.length} chats · Cloud 24/7${snapDateLabel ? ` · ${snapDateLabel}` : ""}`
        : isOfflineReadOnly
          ? `${st.threads.length} em cache offline${snapDateLabel ? ` · snapshot ${snapDateLabel}` : ""}`
          : "Gestão local e privada dos teus chats do Gemini Web";

  if (st.bridgeOnline === false && !st.cloudMode && !st.offlineSnapshot) {
    if (topbarSlot) {
      topbarSlot.classList.add("hidden");
      topbarSlot.innerHTML = "";
    }
    const isMobileClient =
      window.innerWidth <= 899 || window.matchMedia?.("(pointer: coarse)")?.matches;
    const cloudReady = isCloudSignedIn();
    if (isMobileClient) {
      root.innerHTML = cloudReady
        ? `
          <div class="chats-offline-card">
            <div class="chats-offline-head">
              <h2 class="chats-offline-title">Cloud Ligada · Sem Chats Ainda</h2>
              <span class="cloud-status-pill is-online"><span class="cloud-status-dot"></span>Cloud 24/7</span>
            </div>
            <p class="chats-offline-desc">
              A tua conta Supabase já está ligada. No PC, abre <strong>Definições → Dados &amp; Backup</strong> e clica em
              <strong>"Enviar Tudo → Cloud"</strong> para publicar a lista dos teus chats.
            </p>
            <div class="chats-offline-actions">
              <button type="button" class="btn btn-primary btn-sm chat-btn-pill" id="chatsRetryBridgeBtn">Atualizar da Cloud</button>
              <button type="button" class="btn btn-secondary btn-sm chat-btn-pill" id="chatsOpenCloudCfgBtn">Definições Cloud</button>
            </div>
          </div>
        `
        : `
          <div class="chats-offline-card">
            <div class="chats-offline-head">
              <h2 class="chats-offline-title">Ligar Cloud Sync 24/7</h2>
              <span class="cloud-status-pill"><span class="cloud-status-dot"></span>Sem VPN</span>
            </div>
            <p class="chats-offline-desc">
              Para veres todos os teus chats, ideias, prompts e tema do PC aqui no telemóvel 24/7 sem VPN,
              liga a tua conta privada Supabase em 1 passo.
            </p>
            <div class="chats-offline-actions">
              <button type="button" class="btn btn-primary btn-sm chat-btn-pill" id="chatsOpenCloudCfgBtn">Configurar Cloud Sync →</button>
            </div>
          </div>
        `;
      root.querySelector("#chatsOpenCloudCfgBtn")?.addEventListener("click", () => {
        onOpenSettings?.("data");
      });
      root.querySelector("#chatsRetryBridgeBtn")?.addEventListener("click", async () => {
        const ok = await refreshChats({ includeOllama: false });
        if (!ok) onToast?.("Ainda sem chats na Cloud — envia primeiro a partir do PC.", "warn");
      });
      return;
    }
    root.innerHTML = `
      <div class="chats-offline-card">
        <div class="chats-offline-head">
          <h2 class="chats-offline-title">Ponte Local Privada Indisponível</h2>
          <span class="chats-bridge-pill"><span class="chats-live-dot is-offline"></span>Offline</span>
        </div>
        <p class="chats-offline-desc">
          Por privacidade, os teus chats nunca são enviados para o GitHub Pages — residem apenas em
          <code>~/.local/share/ai-center/chat_os.db</code> e são servidos localmente em <code>127.0.0.1:8090</code>.
        </p>
        <p class="chats-offline-hint">
          No teu CachyOS, confirma que o serviço está ativo com:
          <code>systemctl --user restart ai-center-bridge.service</code>
        </p>
        <div class="chats-offline-actions">
          <button type="button" class="btn btn-primary btn-sm chat-btn-pill" id="chatsRetryBridgeBtn">Tentar ligar novamente</button>
          <button type="button" class="btn btn-secondary btn-sm chat-btn-pill" id="chatsOpenCloudCfgBtn">Configurar Cloud 24/7</button>
        </div>
      </div>
    `;
    root.querySelector("#chatsOpenCloudCfgBtn")?.addEventListener("click", () => {
      onOpenSettings?.("data");
    });
    root.querySelector("#chatsRetryBridgeBtn")?.addEventListener("click", async () => {
      const ok = await refreshChats({ includeOllama: true });
      if (!ok) onToast?.("Ponte local ainda não responde em 127.0.0.1:8090.", "warn");
    });
    return;
  }

  const prefs = getPrefs();
  const showTagsPref = prefs.showTags !== false;
  const healthPreset = prefs.chatsHealthPreset || "standard";
  const healthCfg = getHealthPresetConfig(healthPreset);

  const foldersMap = new Map(st.folders.map((fld) => [fld.id, fld]));
  const totalInFolders = st.folders.reduce((acc, fld) => acc + Number(fld.count || 0), 0);
  const activeFiltersCount = countActiveSecondaryFilters(f);
  const criticalCount =
    healthPreset === "standard"
      ? Number(st.counts?.critical || 0)
      : st.threads.reduce(
          (acc, t) => acc + (computeThreadHealth(t.est_tokens, t.turns_count, healthCfg) === "red" ? 1 : 0),
          0
        );

  // ---- Topbar Direita: Status Pill (+ micro-badge críticos) + Ações Rápidas ----
  const statusPillLabel = st.ollama?.reachable
    ? "<strong>Local</strong> · Ollama OK"
    : "<strong>Local</strong> · Ollama offline";

  const statusPopoverHtml = `
    <div class="chats-popover is-right" id="chatsStatusPopover" role="dialog" aria-label="Estado do sistema local" ${openPopoverName === "status" ? "" : "hidden"}>
      <div class="chats-pop-title">
        <span>Sistema Local · v${escapeHtml(st.version || APP_VERSION)}</span>
        <span>127.0.0.1:8090</span>
      </div>
      <div class="chats-pop-stats">
        <div class="chats-pop-stat">
          <strong>${st.counts.pinnedInGemini}</strong>
          <span>Chats ativos</span>
        </div>
        <button type="button" class="chats-pop-stat is-clickable${criticalCount > 0 ? " is-crit" : ""}" data-status-quick="critical" title="Filtrar chats críticos (≥${healthCfg.critLabel} tok)">
          <strong>${criticalCount}</strong>
          <span>Críticos (&ge;${healthCfg.critLabel})</span>
        </button>
        <button type="button" class="chats-pop-stat is-clickable${st.counts.missingSummary > 0 ? " is-warn" : ""}" data-status-quick="missing" title="Filtrar chats sem Ficha Viva">
          <strong>${st.counts.missingSummary || 0}</strong>
          <span>Sem Ficha Viva</span>
        </button>
        <div class="chats-pop-stat">
          <strong>${st.embeddingsCount || 0}</strong>
          <span>Vetores Ollama</span>
        </div>
      </div>
      <div class="chats-pop-meta">
        ${
          st.ollama?.reachable
            ? `<strong>Ollama ativo:</strong> ${escapeHtml(st.ollama.chatModel || "—")} · ${escapeHtml(st.ollama.embedModel || "—")}`
            : "<strong>Ollama offline:</strong> inicia o Ollama para pesquisa semântica e Fichas Vivas."
        }
      </div>
      <div class="chats-pop-toggles">
        <label class="chats-pop-check" title="Cria automaticamente 1 snapshot privado por dia na primeira escrita">
          <input type="checkbox" id="chatsAutoBackupToggle" ${st.settings?.autoDailyBackup !== false ? "checked" : ""} />
          <span>Backup diário automático${st.settings?.lastAutoBackupDate ? ` <small class="field-hint">(${escapeHtml(st.settings.lastAutoBackupDate)})</small>` : ""}</span>
        </label>
        <label class="chats-pop-check" title="Atualiza a Ficha Viva em background via Ollama quando um chat acumula novos turnos">
          <input type="checkbox" id="chatsAutoSummarizeToggle" ${st.settings?.autoSummarize ? "checked" : ""} />
          <span>Auto-Ficha Viva (Ollama em background)</span>
        </label>
      </div>
      <div class="chats-pop-actions">
        ${
          st.ollama?.reachable
            ? `<button type="button" class="chats-action-btn is-ollama is-flex" id="chatsIndexEmbedBtn" ${st.indexingEmbeddings ? "disabled" : ""}>
                 <span class="chats-btn-dot"></span>${st.indexingEmbeddings ? "A indexar…" : "Indexar Vetores"}
               </button>`
            : ""
        }
        <button type="button" class="chats-action-btn is-flex" id="chatsBackupBtn">Backup JSON</button>
      </div>
    </div>
  `;

  const lt = st.lifetime || { turns: 0, tokens: 0, chars: 0, chats: 0, deletedChats: 0, topChats: [] };
  const topChats = Array.isArray(lt.topChats) ? lt.topChats.slice(0, 5) : [];
  const maxTopTok = Math.max(1, ...topChats.map((c) => Number(c.tokens || 0)));
  const tierRowsHtml = topChats.length
    ? topChats
        .map((c, idx) => {
          const rank = idx + 1;
          const pct = Math.max(6, Math.round((Number(c.tokens || 0) / maxTopTok) * 100));
          const isDel = Boolean(c.deleted);
          const tag = isDel ? "div" : "button";
          const attrs = isDel
            ? 'class="chats-tier-row is-deleted"'
            : `type="button" class="chats-tier-row is-clickable" data-tier-inspect="${escapeHtml(c.chat_id)}" title="Abrir inspetor deste chat"`;
          return `
            <${tag} ${attrs}>
              <div class="chats-tier-row-top">
                <span class="chats-tier-rank is-${rank}">#${rank}</span>
                <span class="chats-tier-title">${escapeHtml(c.title || c.chat_id)}</span>
                ${isDel ? '<span class="chats-tier-deleted-tag">Apagado</span>' : ""}
              </div>
              <div class="chats-tier-row-meta">
                <div class="chats-tier-bar"><div class="chats-tier-bar-fill" style="width:${pct}%"></div></div>
                <span class="chats-tier-nums">${escapeHtml(fmtLifetimeTokens(c.tokens))} tok · ${escapeHtml(fmtIntSpaced(c.turns))}t</span>
              </div>
            </${tag}>
          `;
        })
        .join("")
    : '<div class="field-hint">Ainda sem histórico indexado no Gemini.</div>';

  const lifetimePopoverHtml = `
    <div class="chats-popover chats-lifetime-popover" id="chatsLifetimePopover" role="dialog" aria-label="Top 5 All-Time de tokens no Gemini" ${openPopoverName === "lifetime" ? "" : "hidden"}>
      <div class="chats-pop-title">
        <span>Top 5 All-Time · Gemini</span>
        <span>${escapeHtml(fmtIntSpaced(lt.chats))} chats</span>
      </div>
      <div class="chats-tier-summary">
        <div class="chats-pop-stat">
          <strong>${escapeHtml(fmtIntSpaced(lt.turns))}</strong>
          <span>Turnos acumulados</span>
        </div>
        <div class="chats-pop-stat">
          <strong>${escapeHtml(fmtLifetimeTokens(lt.tokens))} tok</strong>
          <span>${escapeHtml(fmtCharCount(lt.chars))}</span>
        </div>
      </div>
      <div class="chats-tier-list">${tierRowsHtml}</div>
      <div class="field-hint">Só cresce · inclui chats renovados e apagados${lt.deletedChats > 0 ? ` (${fmtIntSpaced(lt.deletedChats)} removidos)` : ""}.</div>
    </div>
  `;

  const lifetimeStripHtml = `
    <div class="chats-popover-anchor">
      <button type="button" class="chats-lifetime-strip" id="chatsLifetimeBtn" aria-expanded="${openPopoverName === "lifetime" ? "true" : "false"}" title="Ver Top 5 All-Time de tokens no Gemini">
        <span class="chats-lifetime-chip is-turns">
          <svg class="icon" aria-hidden="true"><use href="#i-message-square"></use></svg>
          <strong class="chats-lifetime-val">${escapeHtml(fmtLifetimeTurns(lt.turns))}</strong>
          <span class="chats-lifetime-lbl">turnos</span>
        </span>
        <span class="chats-lifetime-sep" aria-hidden="true"></span>
        <span class="chats-lifetime-chip is-tokens">
          <svg class="icon" aria-hidden="true"><use href="#i-zap"></use></svg>
          <strong class="chats-lifetime-val">${escapeHtml(fmtLifetimeTokens(lt.tokens))}</strong>
          <span class="chats-lifetime-lbl">tok</span>
        </span>
        <svg class="icon chats-lifetime-caret" aria-hidden="true"><use href="#i-chevron-down"></use></svg>
      </button>
      ${lifetimePopoverHtml}
    </div>
    <span class="chats-topbar-divider" aria-hidden="true"></span>
  `;

  if (topbarSlot) {
    topbarSlot.classList.remove("hidden");
    topbarSlot.innerHTML = `
      ${lifetimeStripHtml}
      <button type="button" class="chats-action-btn" id="chatsMergeBtn">Fundir Chats</button>
      <button type="button" class="chats-action-btn" id="chatsAddFolderBtn">+ Pasta</button>
      <button type="button" class="chats-action-btn${st.loading ? " is-loading" : ""}" id="chatsRefreshBtn" title="Atualizar lista de chats" ${st.loading ? "disabled" : ""}>
        <svg class="icon icon-spin"><use href="#i-refresh"></use></svg>
        <span>Atualizar</span>
      </button>
      <div class="chats-popover-anchor">
        <button type="button" class="chats-status-pill" id="chatsStatusPillBtn" aria-expanded="${openPopoverName === "status" ? "true" : "false"}">
          <span class="chats-live-dot ${st.ollama?.reachable ? "is-online" : "is-warn"}"></span>
          <span>${statusPillLabel}</span>
          ${criticalCount > 0 ? `<span class="chats-crit-micro" title="${criticalCount} ${criticalCount === 1 ? `chat crítico (≥${healthCfg.critLabel} tok)` : `chats críticos (≥${healthCfg.critLabel} tok)`}">${criticalCount}</span>` : ""}
          <svg class="icon chats-pill-caret" aria-hidden="true"><use href="#i-chevron-down"></use></svg>
        </button>
        ${statusPopoverHtml}
      </div>
    `;
  }

  const folderPillsHtml = [
    `<button type="button" class="chats-folder-pill${f.folder === "all" ? " active" : ""}" data-folder="all" style="--folder-color:var(--accent)">
      <span class="chats-folder-dot"></span>
      <span>Todas</span>
      <span class="chats-folder-count">${totalInFolders}</span>
    </button>`,
    ...st.folders.map(
      (fld) => `
        <button type="button" class="chats-folder-pill${f.folder === fld.id ? " active" : ""}" data-folder="${escapeHtml(fld.id)}" style="--folder-color:${escapeHtml(fld.color || "#38bdf8")}">
          <span class="chats-folder-dot"></span>
          <span>${escapeHtml(fld.name)}</span>
          <span class="chats-folder-count">${fld.count || 0}</span>
        </button>
      `
    ),
  ].join("");

  // Popover de Filtros Avançados (sempre no DOM; visibilidade alternada localmente)
  const filtersPopoverHtml = `
    <div class="chats-popover is-right is-filters" id="chatsFiltersPopover" role="dialog" aria-label="Filtros avançados" ${openPopoverName === "filters" ? "" : "hidden"}>
      <div class="chats-pop-title">
        <span>Filtros</span>
        ${activeFiltersCount > 0 ? '<button type="button" class="chats-clear-all-btn" id="chatsPopClearBtn">Limpar tudo</button>' : ""}
      </div>

      <div class="chats-pop-section">
        <span class="chats-pop-title">Saúde de Contexto</span>
        <div class="chats-pop-chips">
          ${[
            ["all", "Todos"],
            ["red", `Críticos (>${healthCfg.critLabel})`],
            ["amber", `Médios (${healthCfg.warnLabel}–${healthCfg.critLabel})`],
            ["green", "Leves"],
            ["unknown", "Sem histórico"],
          ]
            .map(
              ([val, lbl]) =>
                `<button type="button" class="chats-chip-btn${f.health === val ? " active" : ""}" data-health-filter="${val}">${lbl}</button>`
            )
            .join("")}
        </div>
      </div>

      <div class="chats-pop-section">
        <span class="chats-pop-title">Memória &amp; Qualidade</span>
        <div class="chats-pop-chips">
          ${[
            ["all", "Todos"],
            ["no_summary", `Sem Ficha Viva${st.counts.missingSummary ? ` (${st.counts.missingSummary})` : ""}`],
            ["partial", `Captura Parcial${st.counts.partialHistory ? ` (${st.counts.partialHistory})` : ""}`],
            ["has_checkpoints", `Com Checkpoints${st.counts.withCheckpoints ? ` (${st.counts.withCheckpoints})` : ""}`],
            ["has_lineage", "Renovados (v2+)"],
            ["starred", `Com Estrela${st.counts.starred ? ` (${st.counts.starred})` : ""}`],
          ]
            .map(
              ([val, lbl]) =>
                `<button type="button" class="chats-chip-btn${f.memory === val ? " active" : ""}" data-mem-filter="${val}">${lbl}</button>`
            )
            .join("")}
        </div>
      </div>

      <div class="chats-pop-section">
        <span class="chats-pop-title">Atividade</span>
        <div class="chats-pop-chips">
          ${[
            ["all", "Todas"],
            ["active", "<7d"],
            ["paused", "7–30d"],
            ["dormant", "+30d"],
          ]
            .map(
              ([val, lbl]) =>
                `<button type="button" class="chats-chip-btn${f.activity === val ? " active" : ""}" data-act-filter="${val}">${lbl}</button>`
            )
            .join("")}
        </div>
      </div>

      <div class="chats-pop-section">
        <span class="chats-pop-title">Estado</span>
        <select id="chatsStatusSelect" class="chats-select-pill is-full">
          <option value="active" ${f.status === "active" ? "selected" : ""}>Apenas Ativos</option>
          <option value="all" ${f.status === "all" ? "selected" : ""}>Todos os Estados</option>
          <option value="renewed" ${f.status === "renewed" ? "selected" : ""}>Renovados (v1 antigos)</option>
          <option value="archived" ${f.status === "archived" ? "selected" : ""}>Arquivados</option>
        </select>
      </div>

      <div class="chats-pop-toggles">
        <label class="chats-pop-check">
          <input type="checkbox" id="chatsPinnedOnlyChk" ${f.pinnedOnly ? "checked" : ""} />
          <span>Mostrar apenas chats afixados no Gemini</span>
        </label>
        <label class="chats-pop-check">
          <input type="checkbox" id="chatsGroupedChk" ${f.grouped ? "checked" : ""} />
          <span>Agrupar linhagens (v1 → v2) num só cartão</span>
        </label>
      </div>
    </div>
  `;

  // Chips de filtros ativos
  const activeChips = [];
  if (f.health !== "all") {
    const mapH = {
      red: `Críticos (>${healthCfg.critLabel})`,
      amber: `Médios (${healthCfg.warnLabel}–${healthCfg.critLabel})`,
      green: "Leves",
      heavy: "Médios/Críticos",
      unknown: "Sem histórico",
    };
    activeChips.push({ key: "health", label: mapH[f.health] || f.health });
  }
  if (f.memory !== "all") {
    const mapM = { no_summary: "Sem Ficha Viva", partial: "Captura Parcial", has_checkpoints: "Com Checkpoints", has_lineage: "Renovados (v2+)", starred: "Com Estrela" };
    activeChips.push({ key: "memory", label: mapM[f.memory] || f.memory });
  }
  if (f.activity !== "all") {
    const mapA = { active: "Atividade <7d", paused: "Atividade 7–30d", dormant: "Atividade +30d" };
    activeChips.push({ key: "activity", label: mapA[f.activity] || f.activity });
  }
  if (f.status !== "active") {
    const mapS = { all: "Todos os estados", renewed: "Estado: Renovados", archived: "Estado: Arquivados" };
    activeChips.push({ key: "status", label: mapS[f.status] || f.status });
  }
  if (f.tag) {
    activeChips.push({ key: "tag", label: `#${f.tag}` });
  }
  if (!f.pinnedOnly) activeChips.push({ key: "pinnedOnly", label: "Incluir não afixados" });
  if (!f.grouped) activeChips.push({ key: "grouped", label: "Sem agrupar linhagens" });

  const activeFiltersStripHtml = activeChips.length
    ? `
      <section class="chats-active-filters" aria-label="Filtros ativos">
        ${activeChips
          .map(
            (c) =>
              `<button type="button" class="chats-active-chip" data-remove-filter="${escapeHtml(c.key)}">${escapeHtml(c.label)} <span aria-hidden="true">×</span></button>`
          )
          .join("")}
        <button type="button" class="chats-clear-all-btn" id="chatsClearAllFiltersBtn">Limpar filtros</button>
      </section>
    `
    : "";

  // Banner Contextual: Progresso em lote OU "Criar as N Fichas Vivas" quando filtro "Sem Ficha Viva" ativo
  let contextBannerHtml = "";
  const bs = st.batchSummarize;
  const missingEligible = st.threads.filter((t) => !(t.summary || "").trim() && Number(t.turns_count || 0) > 0);

  if (bs && bs.running) {
    const pct = bs.total > 0 ? Math.min(100, Math.round((bs.done / bs.total) * 100)) : 0;
    contextBannerHtml = `
      <section class="chats-context-banner" aria-live="polite">
        <div class="chats-context-banner-info">
          <strong>Ollama a criar Fichas Vivas (${bs.done}/${bs.total})${bs.cancelled ? " — a parar…" : ""}</strong>
          <span>A processar: ${escapeHtml(bs.currentTitle || "…")}</span>
          <div class="chats-batch-track"><div class="chats-batch-fill" style="width:${pct}%;"></div></div>
        </div>
        <button type="button" class="btn btn-danger-ghost btn-xs chats-pill-cta" id="chatsCancelBatchBtn" ${bs.cancelled ? "disabled" : ""}>Parar</button>
      </section>
    `;
  } else if (f.memory === "no_summary" && missingEligible.length > 0) {
    const nMiss = missingEligible.length;
    const btnLabel = nMiss === 1 ? "Criar a Ficha Viva" : `Criar as ${nMiss} Fichas Vivas`;
    contextBannerHtml = `
      <section class="chats-context-banner">
        <div class="chats-context-banner-info">
          <strong>${nMiss} ${nMiss === 1 ? "chat pronto" : "chats prontos"} para resumir no Ollama</strong>
          <span>${
            st.ollama?.reachable
              ? `Vai gerar Fichas Vivas sequencialmente com ${escapeHtml(st.ollama.chatModel || "Ollama")} e atualizar vetores no fim.`
              : "Inicia o Ollama local para ativar a criação em lote."
          }</span>
        </div>
        <button type="button" class="btn btn-primary btn-sm chats-pill-cta" id="chatsCreateAllMissingBtn" ${st.ollama?.reachable ? "" : "disabled"}>
          <svg class="icon"><use href="#i-sparkles"></use></svg>
          <span>${btnLabel}</span>
        </button>
      </section>
    `;
  }

  // Pesquisa Híbrida FTS5 + Semântica
  const ftsActive = Boolean(f.q && f.q.trim().length >= 2);
  let ftsBlockHtml = "";
  if (ftsActive) {
    if (st.ftsLoading) {
      ftsBlockHtml = `
        <section class="chats-fts-section">
          <div class="chats-fts-head"><span>Pesquisa Híbrida (FTS5 + Ollama)</span><span>A pesquisar…</span></div>
        </section>
      `;
    } else if (st.ftsResults.length) {
      ftsBlockHtml = `
        <section class="chats-fts-section">
          <div class="chats-fts-head">
            <span>${st.ftsSemanticUsed ? "Pesquisa Híbrida · FTS5 + Semântica" : "Resultados dentro dos chats · FTS5"}</span>
            <span>${st.ftsResults.length} correspondência(s)</span>
          </div>
          <div class="chats-fts-list">
            ${st.ftsResults
              .map((hit) => {
                const fld = foldersMap.get(hit.folder_id);
                return `
                  <div class="chats-fts-hit">
                    <div class="chats-fts-hit-main">
                      <div class="chats-fts-hit-title">
                        <span>${escapeHtml(hit.title)}</span>
                        ${renderGenBadgeHtml(hit.title, hit.generation)}
                        ${renderMatchBadge(hit)}
                        ${fld ? `<span class="chat-tag">${escapeHtml(fld.name)}</span>` : ""}
                      </div>
                      <div class="chats-fts-snippet">${renderChatSnippetHtml(hit.snippet)}</div>
                    </div>
                    <div class="chats-fts-actions">
                      <button type="button" class="chats-action-btn is-sm" data-fts-inspect="${escapeHtml(hit.chat_id)}">Inspecionar</button>
                      <a class="btn btn-primary btn-xs chat-open-link chats-fts-open-btn" href="${escapeHtml(safeExternalHref(hit.url) || "#")}" target="_blank" rel="noopener noreferrer" draggable="false" data-fts-open="${escapeHtml(hit.url)}" data-fts-title="${escapeHtml(hit.title)}">Abrir ↗</a>
                    </div>
                  </div>
                `;
              })
              .join("")}
          </div>
        </section>
      `;
    }
  }

  const canDragReorder = Boolean(!ftsActive && !groupByFolder && viewMode !== "list" && st.threads.length > 1);
  const nextCardSig = `${viewMode}:${groupByFolder ? 1 : 0}:${st.threads.map((t) => t.id).join("|")}`;
  const shouldAnimateCards = !isSilentRender && !keepSearchFocus && nextCardSig !== lastRenderedCardSig;
  lastRenderedCardSig = nextCardSig;

  const renderCardHtml = (th, idx) => {
    const fld = foldersMap.get(th.folder_id);
    const folderColor = fld?.color || "#38bdf8";
    const folderName = fld?.name || "Utilitários";
    const hasTurns = th.turns_count > 0;
    const effHealth = computeThreadHealth(th.est_tokens, th.turns_count, healthCfg);
    const ctxPct = computeContextPercent(th.est_tokens, th.turns_count, healthCfg);
    const isCritical = effHealth === "red";
    const isSelected = st.selectedIds.has(th.id);
    const isSummarizing = st.summarizingIds.has(th.id);
    const isMenuOpen = openCardMenuId === th.id;
    const isPinned = Boolean(th.pinned_in_hub);
    const isJustPinned = Boolean(isPinned && lastPinnedChatId === th.id);
    if (isJustPinned) lastPinnedChatId = null;
    const staggerMs = Math.min(idx, 10) * 24;

    const folderSelectOpts = st.folders
      .map(
        (opt) =>
          `<option value="${escapeHtml(opt.id)}" ${opt.id === th.folder_id ? "selected" : ""}>${escapeHtml(opt.name)}</option>`
      )
      .join("");

    const folderInlineHtml = `
      <span class="chat-folder-inline" title="Mudar pasta">
        <span class="chat-folder-inline-dot"></span>
        <span class="chat-folder-label">${escapeHtml(folderName)}</span>
        <svg class="icon chat-folder-caret" aria-hidden="true"><use href="#i-chevron-down"></use></svg>
        <select data-move-folder="${escapeHtml(th.id)}" aria-label="Mover pasta">
          ${folderSelectOpts}
        </select>
      </span>
    `;

    const platKey = String(th.platform || "gemini").toLowerCase();
    const platformBadgeHtml =
      platKey !== "gemini"
        ? `<span class="chat-platform-tag is-${escapeHtml(platKey)}">${escapeHtml(getChatPlatformLabel(platKey))}</span>`
        : "";
    const statusBadgeHtml =
      platformBadgeHtml +
      (th.status === "renewed"
        ? '<span class="chat-status-tag is-renewed">Renovado</span>'
        : th.status === "archived"
          ? '<span class="chat-status-tag">Arquivado</span>'
          : "");

    const cleanTags = filterRedundantTags(th.tags, folderName);
    const isTagsExpanded = expandedTagCardIds.has(th.id);
    const maxInlineTags = viewMode === "compact" ? 2 : 3;
    const hiddenTagsCount = Math.max(0, cleanTags.length - maxInlineTags);
    const activeTagNorm = foldForCompare(f.tag);

    const tagsHtml =
      showTagsPref && cleanTags.length && viewMode !== "list"
        ? `<div class="chat-card-tags${isTagsExpanded ? " is-expanded" : ""}">
            <div class="chat-card-tags-track">
              ${cleanTags
                .map((tag, tagIdx) => {
                  const isAct = activeTagNorm && foldForCompare(tag) === activeTagNorm;
                  const isExtra = tagIdx >= maxInlineTags;
                  return `<button type="button" class="chat-tag is-btn${isAct ? " is-active" : ""}${isExtra ? " chat-tag-extra" : ""}" data-filter-tag="${escapeHtml(tag)}" title="Filtrar por #${escapeHtml(tag)}">#${escapeHtml(tag)}</button>`;
                })
                .join("")}
            </div>
            ${
              hiddenTagsCount > 0
                ? `<button type="button" class="chat-tag is-btn is-more" data-expand-tags="${escapeHtml(th.id)}" data-hidden-count="${hiddenTagsCount}" data-total-tags="${cleanTags.length}" title="${isTagsExpanded ? "Recolher tags" : `Ver todas as ${cleanTags.length} tags`}">${isTagsExpanded ? "−" : `+${hiddenTagsCount}`}</button>`
                : ""
            }
           </div>`
        : "";

    /* AI_CENTER_V871_LINEAGE_DEDUP */
    const rawGens = Array.isArray(th.generations) ? th.generations : [];
    const gensByNum = new Map();
    for (const g of rawGens) {
      if (!g || !g.id) continue;
      const gNum = Number(g.generation || 1);
      const prev = gensByNum.get(gNum);
      if (!prev) {
        gensByNum.set(gNum, g);
        continue;
      }
      const pickNew =
        g.id === th.id ||
        (prev.id !== th.id &&
          ((g.status === "active" && prev.status !== "active") ||
            (g.status === prev.status && Number(g.turns_count || 0) > Number(prev.turns_count || 0))));
      if (pickNew) gensByNum.set(gNum, g);
    }
    const gens = Array.from(gensByNum.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([, g]) => g);
    const lineageStrip =
      gens.length > 1 && viewMode === "grid"
        ? `
          <div class="chat-card-lineage-strip">
            <span class="chat-lineage-lbl">Linhagem</span>
            ${gens
              .map(
                (g, i) =>
                  `<span class="chat-gen-step">${i > 0 ? '<span class="chat-gen-arrow" aria-hidden="true">→</span>' : ""}<button type="button" class="chat-gen-link" data-inspect-id="${escapeHtml(g.id)}" title="${escapeHtml(g.title)}">v${g.generation}${g.status === "renewed" ? " ✓" : ""}</button></span>`
              )
              .join("")}
          </div>
        `
        : "";

    const summaryText = (th.summary || "").trim() || (th.current_state || "").trim() || (th.notes || "").trim();
    const bodySnippetHtml = summaryText
      ? `<p class="chat-card-summary" title="${escapeHtml(stripMarkdownInline(th.current_state || summaryText))}">${formatInlineMarkdownHtml(summaryText)}</p>`
      : `<div class="chat-card-missing-wrap">
           <p class="chat-card-placeholder">${
             hasTurns ? "Sem Ficha Viva." : "Sem histórico sincronizado."
           }</p>
           ${
             hasTurns && st.ollama?.reachable
               ? `<button type="button" class="chat-inline-gen-btn" data-inline-summarize="${escapeHtml(th.id)}" ${isSummarizing ? "disabled" : ""}>
                    <svg class="icon"><use href="#i-sparkles"></use></svg>
                    <span>${isSummarizing ? "A gerar Ficha Viva…" : "Gerar Ficha Viva"}</span>
                  </button>`
               : ""
           }
         </div>`;

    const exceptionFlag = !hasTurns
      ? '<span class="chat-meter-flag">Sem sync</span>'
      : !th.is_complete_history
        ? '<span class="chat-meter-flag">Parcial</span>'
        : "";

    const meterTitle = hasTurns
      ? `Contexto ${healthLabel(effHealth)} (${ctxPct}%): ${th.turns_count} turnos · ${fmtTokens(th.est_tokens)} (${th.is_complete_history ? "completo" : "parcial"}) · Limiares: <${healthCfg.warnLabel} leve · ${healthCfg.warnLabel}–${healthCfg.critLabel} médio · ≥${healthCfg.critLabel} crítico`
      : "Abre no Gemini para sincronizar o histórico";

    const cardMenuHtml = renderCardMenuHtml(th, {
      hasTurns,
      isSummarizing,
      ollamaReachable: Boolean(st.ollama?.reachable),
      isMenuOpen,
    });

    // Vista Lista (horizontal compacta com paridade de menu, pasta e badges)
    if (viewMode === "list") {
      return `
        <div class="chat-list-row is-${escapeHtml(th.status)}${isPinned ? " is-pinned" : ""}${isSelected ? " is-selected" : ""}${isMenuOpen ? " is-menu-open" : ""}" data-chat-id="${escapeHtml(th.id)}" data-folder-id="${escapeHtml(th.folder_id || "utilitarios")}" style="--chat-folder-color:${escapeHtml(folderColor)};">
          <div class="chat-list-left">
            <button type="button" class="chat-select-cb${isSelected ? " is-checked" : ""}" data-toggle-select="${escapeHtml(th.id)}" aria-label="Selecionar chat">
              <svg class="icon"><use href="#i-check"></use></svg>
            </button>
            <button type="button" class="chat-card-icon-btn${th.pinned_in_hub ? ` is-pinned${isJustPinned ? " is-star-pop" : ""}` : ""}" data-pin-hub="${escapeHtml(th.id)}" data-pin-val="${th.pinned_in_hub ? "1" : "0"}" title="Destacar no topo">
              <svg class="icon"><use href="${th.pinned_in_hub ? "#i-star-fill" : "#i-star"}"></use></svg>
            </button>
          </div>

          <div class="chat-list-title-col">
            <div class="chat-list-title">
              <span class="chat-list-title-text">${escapeHtml(th.title)}</span>
              ${renderGenBadgeHtml(th.title, th.generation)}
            </div>
            <div class="chat-card-subline">
              ${folderInlineHtml}
              <span class="chat-sub-dot">·</span>
              <span>${fmtRelativeDays(th.days_since_activity)}</span>
              ${th.checkpoints_count > 0 ? `<span class="chat-sub-dot">·</span><span>${th.checkpoints_count} cp</span>` : ""}
              ${statusBadgeHtml}
            </div>
          </div>

          <div class="chat-list-summary" title="${escapeHtml(stripMarkdownInline(summaryText))}">${summaryText ? formatInlineMarkdownHtml(summaryText) : "Sem Ficha Viva"}</div>

          <div class="chat-list-meter chat-meter-minimal is-${escapeHtml(effHealth)}" title="${escapeHtml(meterTitle)}">
            <div class="chat-meter-head"><span class="chat-meter-metrics">${hasTurns ? `${th.turns_count}t · ${fmtTokens(th.est_tokens)}` : "Sem sync"}</span>${!th.is_complete_history && (th.platform || "gemini") === "gemini" ? `<button type="button" class="chat-card-import-pill" data-import-history="${escapeHtml(th.id)}" title="Abrir no Gemini e importar histórico completo automaticamente"><svg class="icon"><use href="#i-download"></use></svg><span>Importar ↗</span></button>` : ""}</div>
            <div class="chat-meter-track"><div class="chat-meter-fill" style="width:${ctxPct}%;"></div></div>
          </div>

          <div class="chat-list-actions">
            ${
              th.status === "active"
                ? `<button type="button" class="chat-card-secondary-btn${isCritical ? " is-urgent" : ""}" data-renew-id="${escapeHtml(th.id)}" data-renew-title="${escapeHtml(th.title)}">Renovar</button>`
                : ""
            }
            <a class="btn btn-primary btn-xs chat-open-link" href="${escapeHtml(safeExternalHref(th.url) || "#")}" target="_blank" rel="noopener noreferrer" draggable="false" data-open-url="${escapeHtml(th.url)}" data-open-title="${escapeHtml(th.title)}">Abrir ↗</a>
            <button type="button" class="chat-card-icon-btn" data-card-menu="${escapeHtml(th.id)}" aria-expanded="${isMenuOpen ? "true" : "false"}" title="Mais opções" aria-label="Mais opções">
              <svg class="icon"><use href="#i-more-vertical"></use></svg>
            </button>
            ${cardMenuHtml}
          </div>
        </div>
      `;
    }

    // Vista Grelha / Compacta
    return `
      <article class="chat-card is-${escapeHtml(th.status)}${isPinned ? " is-pinned" : ""}${shouldAnimateCards ? " is-entering" : ""}${isSelected ? " is-selected" : ""}${isMenuOpen ? " is-menu-open" : ""}" data-chat-id="${escapeHtml(th.id)}" data-folder-id="${escapeHtml(th.folder_id || "utilitarios")}" style="--chat-folder-color:${escapeHtml(folderColor)};--stagger:${staggerMs}ms;">
        <button type="button" class="chat-select-cb${isSelected ? " is-checked" : ""}" data-toggle-select="${escapeHtml(th.id)}" title="${isSelected ? "Desmarcar" : "Selecionar para ações em lote"}" aria-label="Selecionar chat">
          <svg class="icon"><use href="#i-check"></use></svg>
        </button>

        <div class="chat-card-head">
          <div class="chat-card-title-block">
            <div class="chat-card-title">${escapeHtml(th.title)}</div>
            <div class="chat-card-subline">
              ${folderInlineHtml}
              <span class="chat-sub-dot">·</span>
              <span>${fmtRelativeDays(th.days_since_activity)}</span>
              ${th.checkpoints_count > 0 ? `<span class="chat-sub-dot">·</span><span title="Checkpoints guardados">${th.checkpoints_count} cp</span>` : ""}
              ${statusBadgeHtml}
            </div>
          </div>

          <div class="chat-card-head-right">
            ${renderGenBadgeHtml(th.title, th.generation)}
            <button type="button" class="chat-card-icon-btn${th.pinned_in_hub ? ` is-pinned${isJustPinned ? " is-star-pop" : ""}` : ""}" data-pin-hub="${escapeHtml(th.id)}" data-pin-val="${th.pinned_in_hub ? "1" : "0"}" title="${th.pinned_in_hub ? "Remover destaque no AI Center" : "Destacar no topo do AI Center"}">
              <svg class="icon"><use href="${th.pinned_in_hub ? "#i-star-fill" : "#i-star"}"></use></svg>
            </button>
            <button type="button" class="chat-card-icon-btn" data-card-menu="${escapeHtml(th.id)}" aria-expanded="${isMenuOpen ? "true" : "false"}" title="Mais opções" aria-label="Mais opções">
              <svg class="icon"><use href="#i-more-vertical"></use></svg>
            </button>
            ${cardMenuHtml}
          </div>
        </div>

        <div class="chat-card-body">
          ${bodySnippetHtml}
          ${tagsHtml}
          ${lineageStrip}
        </div>

        <div class="chat-meter-minimal is-${escapeHtml(effHealth)}" title="${escapeHtml(meterTitle)}">
          <div class="chat-meter-row">
            <span class="chat-meter-metrics">${hasTurns ? `${th.turns_count}t · ${fmtTokens(th.est_tokens)}` : "Sem histórico"}</span>
            ${exceptionFlag}
          </div>
          <div class="chat-meter-track">
            <div class="chat-meter-fill" style="width:${ctxPct}%;"></div>
          </div>
        </div>

        <div class="chat-card-footer">
          ${
            th.status === "active" && st.bridgeOnline === true
              ? `<button type="button" class="chat-card-secondary-btn${isCritical ? " is-urgent" : ""}" data-renew-id="${escapeHtml(th.id)}" data-renew-title="${escapeHtml(th.title)}" title="Renovar chat em Neon Alto (Checkpoint -> v${th.generation + 1})">Renovar</button>`
              : ""
          }
          <a class="btn btn-primary btn-xs chat-card-open-btn chat-open-link" href="${escapeHtml(safeExternalHref(th.url) || "#")}" target="_blank" rel="noopener noreferrer" draggable="false" data-open-url="${escapeHtml(th.url)}" data-open-title="${escapeHtml(th.title)}">Abrir ↗</a>
        </div>
      </article>
    `;
  };

  // Renderização dos cartões (normal ou agrupado por pasta com colapso local suave)
  let contentBodyHtml = "";
  if (!st.threads.length) {
    contentBodyHtml = `<div class="empty-state chat-empty-main">
      ${st.loading ? "A carregar chats locais…" : "Nenhum chat encontrado com estes filtros."}
    </div>`;
  } else if (groupByFolder) {
    const byFolder = new Map();
    for (const th of st.threads) {
      const fid = th.folder_id || "utilitarios";
      if (!byFolder.has(fid)) byFolder.set(fid, []);
      byFolder.get(fid).push(th);
    }
    const orderedFolderIds = [
      ...st.folders.map((fld) => fld.id).filter((id) => byFolder.has(id)),
      ...Array.from(byFolder.keys()).filter((id) => !foldersMap.has(id)),
    ];
    contentBodyHtml = orderedFolderIds
      .map((fid) => {
        const fld = foldersMap.get(fid);
        const items = byFolder.get(fid) || [];
        const collapsed = collapsedFolderIds.has(fid);
        const containerClass = viewMode === "list" ? "chats-list" : `chats-grid${viewMode === "compact" ? " is-compact" : ""}`;
        return `
          <section class="chats-folder-group${collapsed ? " is-collapsed" : ""}" data-folder-group="${escapeHtml(fid)}" style="--folder-color:${escapeHtml(fld?.color || "#38bdf8")};">
            <button type="button" class="chats-folder-group-head" data-toggle-folder-group="${escapeHtml(fid)}" aria-expanded="${collapsed ? "false" : "true"}">
              <svg class="icon"><use href="#i-chevron-down"></use></svg>
              <span class="chats-folder-dot" style="--folder-color:${escapeHtml(fld?.color || "#38bdf8")}"></span>
              <span>${escapeHtml(fld?.name || fid)}</span>
              <span class="chats-folder-count">${items.length}</span>
              <span class="chats-folder-group-line"></span>
            </button>
            <div class="chats-folder-group-body">
              <div class="chats-folder-group-inner">
                <div class="${containerClass}">${items.map((th, i) => renderCardHtml(th, i)).join("")}</div>
              </div>
            </div>
          </section>
        `;
      })
      .join("");
  } else {
    const containerClass = viewMode === "list" ? "chats-list" : `chats-grid${viewMode === "compact" ? " is-compact" : ""}`;
    contentBodyHtml = `<section class="${containerClass}" aria-label="Lista de chats">${st.threads
      .map((th, idx) => renderCardHtml(th, idx))
      .join("")}</section>`;
  }

  // Barra Flutuante de Seleção Múltipla (anima apenas na transição 0 -> >= 1)
  const selCount = st.selectedIds.size;
  const bulkJustAppeared = selCount > 0 && prevBulkCount === 0;
  prevBulkCount = selCount;
  const bulkBarHtml =
    selCount > 0
      ? `
        <section class="chats-bulk-bar${bulkJustAppeared ? " is-entering" : ""}" aria-live="polite">
          <span class="chats-bulk-count">${selCount} ${selCount === 1 ? "selecionado" : "selecionados"}</span>
          <span class="chats-bulk-sep" aria-hidden="true"></span>
          <div class="chats-bulk-actions">
            <button type="button" class="btn btn-primary btn-xs chats-bulk-primary-btn" id="chatsBulkMergeBtn" ${selCount >= 2 && selCount <= 5 ? "" : "disabled"} title="Seleciona 2 a 5 chats para fundir">Fundir (${selCount})</button>
            <select id="chatsBulkMoveSelect" class="chats-select-pill is-sm" aria-label="Mover selecionados para pasta">
              <option value="">Mover pasta</option>
              ${st.folders.map((fld) => `<option value="${escapeHtml(fld.id)}">${escapeHtml(fld.name)}</option>`).join("")}
            </select>
            ${
              st.ollama?.reachable
                ? `<button type="button" class="chats-action-btn is-ollama is-sm" id="chatsBulkSummarizeBtn" ${bs?.running ? "disabled" : ""}><span class="chats-btn-dot"></span>Fichas Vivas</button>`
                : ""
            }
            <button type="button" class="chats-action-btn is-sm" id="chatsBulkArchiveBtn">Arquivar</button>
            <button type="button" class="chats-clear-all-btn" id="chatsBulkClearBtn">Limpar</button>
          </div>
        </section>
      `
      : "";

  if (!debouncedFtsRunner) {
    debouncedFtsRunner = debounce((val) => {
      refreshChats({ includeOllama: false });
      searchChatsFts(val, 15);
    }, 180);
  }

  let chatsShell = root.querySelector(':scope > .chats-view[data-chats-shell="1"]');
  if (!chatsShell) {
    root.innerHTML = `
      <div class="chats-view" data-chats-shell="1">
        <section class="chats-search-bar">
          <svg class="icon"><use href="#i-search"></use></svg>
          <input
            type="search"
            id="chatsSearchInput"
            class="chats-search-input"
            value="${escapeHtml(f.q || "")}"
            placeholder="Pesquisar chats por título, conceito, tag ou texto completo (FTS5 + Semântico)…"
            autocomplete="off"
          />
          <button type="button" class="chats-search-clear${f.q ? "" : " hidden"}" id="chatsSearchClearBtn" title="Limpar" aria-label="Limpar pesquisa">×</button>
          <span class="chats-search-kbd${f.q ? " hidden" : ""}" id="chatsSearchKbd" aria-hidden="true">/</span>
        </section>
        <div class="chats-dynamic-body" id="chatsDynamicBody"></div>
      </div>
    `;
    chatsShell = root.querySelector(':scope > .chats-view[data-chats-shell="1"]');
    const mountedSearch = chatsShell?.querySelector("#chatsSearchInput");
    const mountedClear = chatsShell?.querySelector("#chatsSearchClearBtn");
    const mountedKbd = chatsShell?.querySelector("#chatsSearchKbd");
    const syncSearchChrome = (qVal) => {
      const hasQ = Boolean(String(qVal || ""));
      mountedClear?.classList.toggle("hidden", !hasQ);
      mountedKbd?.classList.toggle("hidden", hasQ);
    };
    mountedSearch?.addEventListener("input", (e) => {
      const val = e.target.value;
      syncSearchChrome(val);
      updateChatsFilters({ q: val }, { silent: true });
      debouncedFtsRunner(val);
    });
    mountedClear?.addEventListener("click", () => {
      debouncedFtsRunner?.cancel?.();
      if (mountedSearch) mountedSearch.value = "";
      syncSearchChrome("");
      updateChatsFilters({ q: "" }, { silent: true });
      searchChatsFts("", 0);
      refreshChats({ includeOllama: false });
      mountedSearch?.focus({ preventScroll: true });
    });
  }

  chatsShell.classList.toggle("has-selection", selCount > 0);
  const liveSearchEl = chatsShell.querySelector("#chatsSearchInput");
  const liveClearBtn = chatsShell.querySelector("#chatsSearchClearBtn");
  const liveKbdEl = chatsShell.querySelector("#chatsSearchKbd");
  if (liveSearchEl && document.activeElement !== liveSearchEl && liveSearchEl.value !== (f.q || "")) {
    liveSearchEl.value = f.q || "";
  }
  const effSearchVal = liveSearchEl ? liveSearchEl.value : (f.q || "");
  liveClearBtn?.classList.toggle("hidden", !effSearchVal);
  liveKbdEl?.classList.toggle("hidden", Boolean(effSearchVal));

  const dynamicBody = chatsShell.querySelector("#chatsDynamicBody");
  dynamicBody.innerHTML = `
      <section class="chats-filter-shelf">
        <div class="chats-folders-bar" aria-label="Pastas de chats">${folderPillsHtml}</div>

        <div class="chats-controls-right">
          <select id="chatsSortSelect" class="chats-select-pill" aria-label="Ordenar chats">
            <option value="manual" ${f.sort === "manual" ? "selected" : ""}>Ordem: Manual</option>
            <option value="tokens_desc" ${f.sort === "tokens_desc" ? "selected" : ""}>Mais Pesados</option>
            <option value="turns_desc" ${f.sort === "turns_desc" ? "selected" : ""}>Mais Turnos</option>
            <option value="recent" ${f.sort === "recent" ? "selected" : ""}>Mais Recentes</option>
            <option value="az" ${f.sort === "az" ? "selected" : ""}>Nome (A–Z)</option>
          </select>

          <div class="chats-popover-anchor">
            <button type="button" class="chats-action-btn${activeFiltersCount > 0 || openPopoverName === "filters" ? " is-active" : ""}" id="chatsFiltersBtn" aria-expanded="${openPopoverName === "filters" ? "true" : "false"}">
              <svg class="icon"><use href="#i-sliders"></use></svg>
              <span>Filtros</span>
              ${activeFiltersCount > 0 ? `<span class="chats-badge-mini">${activeFiltersCount}</span>` : ""}
            </button>
            ${filtersPopoverHtml}
          </div>

          ${
            f.folder === "all"
              ? `<button type="button" class="chats-action-btn${groupByFolder ? " is-active" : ""}" id="chatsGroupFolderBtn" title="Agrupar cartões por pasta">Por pasta</button>`
              : ""
          }

          <div class="chats-view-seg" role="group" aria-label="Modo de visualização">
            <button type="button" class="chats-view-seg-btn${viewMode === "grid" ? " active" : ""}" data-view-mode="grid" title="Vista Grelha"><svg class="icon"><use href="#i-grid"></use></svg></button>
            <button type="button" class="chats-view-seg-btn${viewMode === "compact" ? " active" : ""}" data-view-mode="compact" title="Vista Compacta"><svg class="icon"><use href="#i-layout"></use></svg></button>
            <button type="button" class="chats-view-seg-btn${viewMode === "list" ? " active" : ""}" data-view-mode="list" title="Vista Lista"><svg class="icon"><use href="#i-menu"></use></svg></button>
          </div>
        </div>
      </section>

      ${
        isCloudReadOnly
          ? `<section class="chats-cloud-banner" role="status">
               <div class="chats-cloud-banner-copy">
                 <span class="chats-live-dot is-online"></span>
                 <span><strong>Cloud 24/7</strong> · Sem VPN${snapDateLabel ? ` · sync ${escapeHtml(snapDateLabel)}` : ""}</span>
               </div>
               <button type="button" class="btn btn-outline btn-xs" id="chatsOfflineReconnectBtn">Atualizar</button>
             </section>`
          : isOfflineReadOnly
            ? `<section class="chats-offline-banner" role="status">
                 <div class="chats-offline-banner-copy">
                   <span class="chats-live-dot is-warn"></span>
                   <span><strong>Modo Offline</strong> · Snapshot${snapDateLabel ? ` de ${escapeHtml(snapDateLabel)}` : ""} em leitura.</span>
                 </div>
                 <button type="button" class="btn btn-outline btn-xs" id="chatsOfflineReconnectBtn">Tentar ligar</button>
               </section>`
            : ""
      }
      ${activeFiltersStripHtml}
      ${contextBannerHtml}
      ${ftsBlockHtml}
      ${contentBodyHtml}
      ${bulkBarHtml}
  `;

  if (keepSearchFocus && liveSearchEl && document.activeElement !== liveSearchEl) {
    liveSearchEl.focus({ preventScroll: true });
    if (selStart !== null && selEnd !== null) {
      try {
        liveSearchEl.setSelectionRange(selStart, selEnd);
      } catch {
        // ignora
      }
    }
  }

  if (openPopoverName) {
    syncPopoversDom({ animate: false });
  }

  // ---- Wire Topbar Actions & Status Popover ----
  root.querySelectorAll("[data-import-history]").forEach((btn) => {
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      const cid = btn.dataset.importHistory;
      if (!cid) return;
      const target = st.threads.find((t) => t.id === cid);
      btn.disabled = true;
      try {
        await triggerAutoImportInGemini(cid, target?.url || "", { onOpenUrl, onToast });
      } finally {
        if (btn.isConnected) btn.disabled = false;
      }
    });
  });

  topbarSlot?.querySelector("#chatsLifetimeBtn")?.addEventListener("click", (e) => {
    e.stopPropagation();
    openCardMenuId = null;
    openPopoverName = openPopoverName === "lifetime" ? null : "lifetime";
    syncCardMenusDom();
    syncPopoversDom({ animate: true });
  });

  topbarSlot?.querySelectorAll("[data-tier-inspect]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const cid = btn.dataset.tierInspect;
      closeLocalOverlays();
      if (cid) openChatInspector(cid, { folders: st.folders, onOpenUrl, onOpenTool, onToast });
    });
  });

  topbarSlot?.querySelector("#chatsStatusPillBtn")?.addEventListener("click", (e) => {
    e.stopPropagation();
    openCardMenuId = null;
    openPopoverName = openPopoverName === "status" ? null : "status";
    syncCardMenusDom();
    syncPopoversDom({ animate: true });
  });

  topbarSlot?.querySelectorAll("[data-status-quick]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = btn.dataset.statusQuick;
      closeLocalOverlays();
      if (target === "critical") {
        updateChatsFilters({ health: "red" }, { silent: true });
      } else if (target === "missing") {
        updateChatsFilters({ memory: "no_summary" }, { silent: true });
      }
      refreshChats({ includeOllama: false });
    });
  });

  root.querySelector("#chatsOfflineReconnectBtn")?.addEventListener("click", async (ev) => {
    const b = ev.currentTarget;
    b.disabled = true;
    const ok = await refreshChats({ includeOllama: true });
    if (!ok) {
      onToast?.("PC ainda indisponível — a manter cache offline.", "warn");
      if (b.isConnected) b.disabled = false;
    } else {
      onToast?.("Ligação ao PC restabelecida!");
    }
  });

  topbarSlot?.querySelector("#chatsRefreshBtn")?.addEventListener("click", async (ev) => {
    const btn = ev.currentTarget;
    btn.classList.add("is-loading");
    btn.disabled = true;
    const ok = await refreshChats({ includeOllama: true });
    if (ok) onToast?.("Lista de chats atualizada.");
  });

  topbarSlot?.querySelector("#chatsAutoBackupToggle")?.addEventListener("change", async (e) => {
    const enabled = Boolean(e.target.checked);
    try {
      await updateChatsSettings({ autoDailyBackup: enabled });
      onToast?.(enabled ? "Backup diário automático ativado." : "Backup diário automático desativado.");
    } catch (err) {
      e.target.checked = !enabled;
      onToast?.(err.message || "Falha ao atualizar definição.", "error");
    }
  });

  topbarSlot?.querySelector("#chatsAutoSummarizeToggle")?.addEventListener("change", async (e) => {
    const enabled = Boolean(e.target.checked);
    try {
      await updateChatsSettings({ autoSummarize: enabled });
      onToast?.(
        enabled
          ? "Auto-Ficha Viva em background ativada (Ollama)."
          : "Auto-Ficha Viva em background desativada."
      );
    } catch (err) {
      e.target.checked = !enabled;
      onToast?.(err.message || "Falha ao atualizar definição.", "error");
    }
  });

  topbarSlot?.querySelector("#chatsBackupBtn")?.addEventListener("click", async () => {
    closeLocalOverlays();
    try {
      const res = await triggerPrivateChatBackup();
      onToast?.(`Backup privado guardado (${res.threads} chats, ${res.turns} turnos).`);
    } catch (err) {
      onToast?.(err.message || "Erro ao criar backup.", "error");
    }
  });

  topbarSlot?.querySelector("#chatsIndexEmbedBtn")?.addEventListener("click", async () => {
    closeLocalOverlays();
    try {
      const res = await indexChatEmbeddingsOllama({ force: false });
      onToast?.(`Vetores atualizados (${res.model}): +${res.indexed} indexados, ${res.skipped} já em cache.`);
    } catch (err) {
      onToast?.(err.message || "Falha ao indexar vetores no Ollama.", "error");
    }
  });

  topbarSlot?.querySelector("#chatsMergeBtn")?.addEventListener("click", () => {
    openMergeChatsModal({ onOpenUrl, onToast });
  });

  topbarSlot?.querySelector("#chatsAddFolderBtn")?.addEventListener("click", () => {
    openNewFolderModal(onToast);
  });

  // ---- Wire Filters Popover ----
  root.querySelector("#chatsFiltersBtn")?.addEventListener("click", (e) => {
    e.stopPropagation();
    openCardMenuId = null;
    openPopoverName = openPopoverName === "filters" ? null : "filters";
    syncCardMenusDom();
    syncPopoversDom({ animate: true });
  });

  // ---- Wire Folders, Sort, View Mode & Filters Popover ----
  root.querySelectorAll(".chats-folder-pill[data-folder]").forEach((btn) => {
    btn.addEventListener("click", () => {
      openPopoverName = null;
      openCardMenuId = null;
      updateChatsFilters({ folder: btn.dataset.folder }, { silent: true });
      refreshChats({ includeOllama: false });
    });
  });

  root.querySelector("#chatsSortSelect")?.addEventListener("change", (e) => {
    updateChatsFilters({ sort: e.target.value }, { silent: true });
    refreshChats({ includeOllama: false });
  });

  root.querySelector("#chatsGroupFolderBtn")?.addEventListener("click", () => {
    updateChatsUiPrefs({ groupByFolder: !ui.groupByFolder });
  });

  root.querySelectorAll("[data-view-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      updateChatsUiPrefs({ viewMode: btn.dataset.viewMode });
    });
  });

  root.querySelectorAll("[data-toggle-folder-group]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const fid = btn.dataset.toggleFolderGroup;
      const isNowCollapsed = !collapsedFolderIds.has(fid);
      if (isNowCollapsed) collapsedFolderIds.add(fid);
      else collapsedFolderIds.delete(fid);
      const groupEl = btn.closest(".chats-folder-group");
      if (groupEl) groupEl.classList.toggle("is-collapsed", isNowCollapsed);
      btn.setAttribute("aria-expanded", isNowCollapsed ? "false" : "true");
    });
  });

  root.querySelectorAll("[data-health-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      updateChatsFilters({ health: btn.dataset.healthFilter }, { silent: true });
      refreshChats({ includeOllama: false });
    });
  });

  root.querySelectorAll("[data-mem-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      updateChatsFilters({ memory: btn.dataset.memFilter }, { silent: true });
      refreshChats({ includeOllama: false });
    });
  });

  root.querySelectorAll("[data-act-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      updateChatsFilters({ activity: btn.dataset.actFilter }, { silent: true });
      refreshChats({ includeOllama: false });
    });
  });

  root.querySelector("#chatsStatusSelect")?.addEventListener("change", (e) => {
    updateChatsFilters({ status: e.target.value }, { silent: true });
    refreshChats({ includeOllama: false });
  });

  root.querySelector("#chatsPinnedOnlyChk")?.addEventListener("change", (e) => {
    updateChatsFilters({ pinnedOnly: e.target.checked }, { silent: true });
    refreshChats({ includeOllama: false });
  });

  root.querySelector("#chatsGroupedChk")?.addEventListener("change", (e) => {
    updateChatsFilters({ grouped: e.target.checked }, { silent: true });
    refreshChats({ includeOllama: false });
  });

  const handleClearAll = () => {
    openPopoverName = null;
    resetChatsFilters({ keepFolder: true });
    refreshChats({ includeOllama: false });
  };
  root.querySelector("#chatsClearAllFiltersBtn")?.addEventListener("click", handleClearAll);
  root.querySelector("#chatsPopClearBtn")?.addEventListener("click", handleClearAll);

  root.querySelectorAll("[data-remove-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const k = btn.dataset.removeFilter;
      const defaults = {
        health: "all",
        memory: "all",
        activity: "all",
        status: "active",
        tag: "",
        pinnedOnly: true,
        grouped: true,
      };
      if (k in defaults) {
        updateChatsFilters({ [k]: defaults[k] }, { silent: true });
        refreshChats({ includeOllama: false });
      }
    });
  });

  // ---- Wire Contextual Banner ("Criar as N Fichas Vivas" & Stop) ----
  root.querySelector("#chatsCreateAllMissingBtn")?.addEventListener("click", () => {
    runBatchSummarizeChats(missingEligible, { onToast });
  });
  root.querySelector("#chatsCancelBatchBtn")?.addEventListener("click", () => {
    cancelBatchSummarize();
  });

  // Search input é persistente na shell (#chatsSearchInput) e ligado uma única vez na montagem.

  // ---- Wire Cards & List Rows Interactions ----
  const INTERACTIVE_CLICK_SEL = "a, button, select, option, input, textarea, .chat-card-menu";

  root.querySelectorAll(".chat-card[data-chat-id], .chat-list-row[data-chat-id]").forEach((card) => {
    card.addEventListener("click", (e) => {
      if (Date.now() < justDraggedUntil) return;
      if (e.target.closest(INTERACTIVE_CLICK_SEL)) return;
      openChatInspector(card.dataset.chatId, { folders: st.folders, onOpenUrl, onOpenTool, onToast });
    });
  });

  root.querySelectorAll("[data-toggle-select]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      toggleChatSelection(btn.dataset.toggleSelect);
    });
  });

  root.querySelectorAll("[data-pin-hub]").forEach((btn) => {
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      const next = btn.dataset.pinVal !== "1";
      if (next) lastPinnedChatId = btn.dataset.pinHub;
      try {
        await updateChatThread({ chat_id: btn.dataset.pinHub, pinned_in_hub: next });
      } catch (err) {
        onToast?.(err.message || "Falha ao fixar.", "error");
      }
    });
  });

  root.querySelectorAll("[data-card-menu]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      openPopoverName = null;
      const target = btn.dataset.cardMenu;
      openCardMenuId = openCardMenuId === target ? null : target;
      syncPopoversDom();
      syncCardMenusDom();
    });
  });

  root.querySelectorAll("[data-menu-action]").forEach((btn) => {
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      const action = btn.dataset.menuAction;
      const cid = btn.dataset.chatTarget;
      closeLocalOverlays();
      if (action === "inspect") {
        openChatInspector(cid, { folders: st.folders, onOpenUrl, onOpenTool, onToast });
      } else if (action === "summarize") {
        try {
          const res = await summarizeChatOllama({ chatId: cid, alsoCheckpoint: false, queueBoot: false });
          onToast?.(`Ficha Viva gerada em ${res.elapsedSec ?? "?"}s.`);
        } catch (err) {
          onToast?.(err.message || "Falha ao gerar Ficha Viva.", "error");
        }
      } else if (action === "import-history") {
        const target = st.threads.find((t) => t.id === cid);
        await triggerAutoImportInGemini(cid, btn.dataset.chatUrl || target?.url || "", { onOpenUrl, onToast });
      } else if (action === "copy-summary") {
        const target = st.threads.find((t) => t.id === cid);
        if (!target) return;
        const fld = foldersMap.get(target.folder_id);
        const { text, hasRichContent } = buildChatSummaryMarkdown(target, {
          folderName: fld?.name || "Utilitários",
        });
        try {
          await navigator.clipboard.writeText(text);
          onToast?.(
            hasRichContent
              ? "Resumo completo do chat copiado (Markdown)."
              : "Metadados copiados (gera a Ficha Viva para incluir o resumo completo).",
            hasRichContent ? "info" : "warn"
          );
        } catch {
          onToast?.("Falha ao copiar resumo do chat.", "error");
        }
      } else if (action === "copy-url") {
        try {
          await navigator.clipboard.writeText(btn.dataset.chatUrl || "");
          onToast?.("URL copiado.");
        } catch {
          onToast?.("Falha ao copiar URL.", "error");
        }
      } else if (action === "archive" || action === "unarchive") {
        try {
          await updateChatThread({ chat_id: cid, status: action === "archive" ? "archived" : "active" });
          onToast?.(action === "archive" ? "Chat arquivado." : "Chat reativado.");
        } catch (err) {
          onToast?.(err.message || "Falha ao atualizar estado.", "error");
        }
      } else if (action === "delete") {
        const title = btn.dataset.chatTitle || cid;
        openChatConfirmModal({
          title: "Remover do índice local",
          subtitle: title,
          message: `Remover "${title}" do índice local? O chat original no Gemini Web não é apagado.`,
          confirmLabel: "Remover",
          danger: true,
          onConfirm: async () => {
            try {
              await updateChatThread({ chat_id: cid, delete: true });
              onToast?.("Chat removido do índice local.");
            } catch (err) {
              onToast?.(err.message || "Falha ao remover.", "error");
              throw err;
            }
          },
        });
      }
    });
  });

  root.querySelectorAll("[data-inline-summarize]").forEach((btn) => {
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      const cid = btn.dataset.inlineSummarize;
      try {
        const res = await summarizeChatOllama({ chatId: cid, alsoCheckpoint: false, queueBoot: false });
        onToast?.(`Ficha Viva gerada em ${res.elapsedSec ?? "?"}s (${res.model}).`);
      } catch (err) {
        onToast?.(err.message || "Falha ao gerar Ficha Viva.", "error");
      }
    });
  });

  root.querySelectorAll("[data-expand-tags]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const cid = btn.dataset.expandTags;
      const isNowExpanded = !expandedTagCardIds.has(cid);
      if (isNowExpanded) expandedTagCardIds.add(cid);
      else expandedTagCardIds.delete(cid);
      const wrap = btn.closest(".chat-card-tags");
      if (wrap) wrap.classList.toggle("is-expanded", isNowExpanded);
      const hiddenCount = btn.dataset.hiddenCount || "";
      const totalTags = btn.dataset.totalTags || "";
      btn.textContent = isNowExpanded ? "−" : `+${hiddenCount}`;
      btn.title = isNowExpanded ? "Recolher tags" : `Ver todas as ${totalTags} tags`;
    });
  });

  root.querySelectorAll("[data-filter-tag]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const tag = btn.dataset.filterTag;
      const next = foldForCompare(f.tag) === foldForCompare(tag) ? "" : tag;
      updateChatsFilters({ tag: next }, { silent: true });
      refreshChats({ includeOllama: false });
    });
  });

  root.querySelectorAll("[data-move-folder]").forEach((sel) => {
    sel.addEventListener("click", (e) => e.stopPropagation());
    sel.addEventListener("change", async (e) => {
      e.stopPropagation();
      try {
        await updateChatThread({ chat_id: sel.dataset.moveFolder, folder_id: sel.value });
        onToast?.("Pasta atualizada.");
      } catch (err) {
        onToast?.(err.message || "Falha ao mover pasta.", "error");
      }
    });
  });

  root.querySelectorAll("[data-renew-id]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      triggerRenewFlow(btn.dataset.renewId, btn.dataset.renewTitle, { onOpenUrl, onToast });
    });
  });

  root.querySelectorAll("[data-inspect-id]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      openChatInspector(btn.dataset.inspectId, { folders: st.folders, onOpenUrl, onOpenTool, onToast });
    });
  });

  root.querySelectorAll("[data-fts-inspect]").forEach((btn) => {
    btn.addEventListener("click", () => {
      openChatInspector(btn.dataset.ftsInspect, { folders: st.folders, onOpenUrl, onOpenTool, onToast });
    });
  });

  root.querySelectorAll("[data-open-url]").forEach((link) => {
    link.addEventListener("click", (e) => {
      e.stopPropagation();
      if (!safeExternalHref(link.dataset.openUrl)) {
        e.preventDefault();
        return;
      }
      if (!e.ctrlKey && !e.metaKey && !e.shiftKey && e.button === 0 && link.dataset.openTitle) {
        onToast?.(`A abrir "${link.dataset.openTitle}" no Gemini…`);
      }
    });
  });

  root.querySelectorAll("[data-fts-open]").forEach((link) => {
    link.addEventListener("click", (e) => {
      if (!safeExternalHref(link.dataset.ftsOpen)) {
        e.preventDefault();
        return;
      }
      if (!e.ctrlKey && !e.metaKey && !e.shiftKey && e.button === 0 && link.dataset.ftsTitle) {
        onToast?.(`A abrir "${link.dataset.ftsTitle}" no Gemini…`);
      }
    });
  });

  // ---- Wire Floating Bulk Action Bar ----
  root.querySelector("#chatsBulkClearBtn")?.addEventListener("click", () => clearChatSelection());

  root.querySelector("#chatsBulkMergeBtn")?.addEventListener("click", () => {
    const ids = Array.from(st.selectedIds);
    if (ids.length < 2 || ids.length > 5) {
      onToast?.("Seleciona entre 2 e 5 chats para fundir.", "warn");
      return;
    }
    openMergeChatsModal({ onOpenUrl, onToast, preselectedIds: ids });
  });

  root.querySelector("#chatsBulkMoveSelect")?.addEventListener("change", async (e) => {
    const fid = e.target.value;
    if (!fid) return;
    const ids = Array.from(st.selectedIds);
    try {
      await bulkUpdateChats({ chat_ids: ids, folder_id: fid });
      const fldName = foldersMap.get(fid)?.name || fid;
      onToast?.(`${ids.length} chat(s) movidos para "${fldName}".`);
    } catch (err) {
      onToast?.(err.message || "Falha ao mover em lote.", "error");
    }
  });

  root.querySelector("#chatsBulkSummarizeBtn")?.addEventListener("click", () => {
    const chosen = st.threads.filter((t) => st.selectedIds.has(t.id));
    clearChatSelection({ silent: true });
    runBatchSummarizeChats(chosen, { onToast });
  });

  root.querySelector("#chatsBulkArchiveBtn")?.addEventListener("click", () => {
    const ids = Array.from(st.selectedIds);
    if (!ids.length) return;
    openChatConfirmModal({
      title: "Arquivar chats selecionados",
      subtitle: `${ids.length} ${ids.length === 1 ? "chat selecionado" : "chats selecionados"}`,
      message: `Arquivar ${ids.length} ${ids.length === 1 ? "chat" : "chats"} no índice local? Podes reativá-los depois pelo filtro de estado.`,
      confirmLabel: "Arquivar",
      danger: false,
      onConfirm: async () => {
        try {
          await bulkUpdateChats({ chat_ids: ids, status: "archived" });
          onToast?.(`${ids.length} chat(s) arquivados.`);
        } catch (err) {
          onToast?.(err.message || "Falha ao arquivar em lote.", "error");
          throw err;
        }
      },
    });
  });

  // ---- Wire Drag-and-Drop Unificado (Mover para Categoria + Reordenar) ----
  /* AI_CENTER_V87_CHAT_DRAG_FOLDERS */
  const canDragToFolder = Boolean(
    st.bridgeOnline === true && st.folders.length > 1 && st.threads.length > 0
  );
  if (canDragReorder || canDragToFolder) {
    const gridEl = canDragReorder ? root.querySelector(".chats-grid") : null;
    wireChatsDragEngine(root, {
      gridEl,
      canReorder: Boolean(canDragReorder && gridEl),
      canMoveFolder: canDragToFolder,
      folders: st.folders,
      onCommitReorder: async (orderedIds) => {
        const wasNotManual = f.sort !== "manual";
        try {
          await reorderChats(orderedIds);
          if (wasNotManual) {
            onToast?.('Ordem personalizada guardada (modo alterado para "Manual").');
          }
        } catch (err) {
          onToast?.(err.message || "Falha ao guardar ordem dos chats.", "error");
          refreshChats({ includeOllama: false });
        }
      },
      onMoveToFolder: async (chatIds, targetFolderId, targetFolderName) => {
        const ids = Array.from(new Set(chatIds)).filter(Boolean);
        if (!ids.length || !targetFolderId) return;
        try {
          if (ids.length === 1) {
            await updateChatThread({ chat_id: ids[0], folder_id: targetFolderId });
            onToast?.(`Chat movido para "${targetFolderName}".`);
          } else {
            await bulkUpdateChats({ chat_ids: ids, folder_id: targetFolderId });
            onToast?.(`${ids.length} chats movidos para "${targetFolderName}".`);
          }
        } catch (err) {
          onToast?.(err.message || "Falha ao mover chat de categoria.", "error");
          refreshChats({ includeOllama: false });
        }
      },
    });
  } else if (activeChatDragCleanup) {
    activeChatDragCleanup();
    activeChatDragCleanup = null;
  }
}

function wireChatsDragEngine(
  root,
  { gridEl, canReorder, canMoveFolder, folders = [], onCommitReorder, onMoveToFolder }
) {
  if (activeChatDragCleanup) {
    activeChatDragCleanup();
    activeChatDragCleanup = null;
  }

  const INTERACTIVE_SEL =
    "a, button, select, option, input, textarea, .chat-card-menu, .chat-folder-inline, [data-move-folder], [data-pin-hub], [data-inspect-id], [data-renew-id], [data-toggle-select], [data-card-menu], [data-filter-tag], [data-expand-tags], [data-import-history]";
  const DRAG_THRESHOLD = 6;
  const PILL_HIT_PAD = 5;

  const foldersMeta = new Map(
    (folders || []).map((fld) => [
      fld.id,
      {
        id: fld.id,
        name: fld.name || fld.id,
        color: fld.color || "#38bdf8",
      },
    ])
  );

  let dragging = null;
  let scrollRaf = 0;

  const stopAutoScroll = () => {
    if (scrollRaf) {
      cancelAnimationFrame(scrollRaf);
      scrollRaf = 0;
    }
  };

  const getMovableIdsForFolder = (folderId) => {
    if (!dragging || !folderId || folderId === "all") return [];
    return dragging.dragIds.filter(
      (id) => (dragging.folderByChatId.get(id) || "utilitarios") !== folderId
    );
  };

  const getFolderMeta = (folderId, fallbackEl = null) => {
    const meta = foldersMeta.get(folderId);
    if (meta) return meta;
    const label =
      fallbackEl?.dataset?.folderName ||
      fallbackEl?.querySelector("span:not(.chats-folder-dot):not(.chats-folder-count)")?.textContent?.trim() ||
      folderId;
    const color =
      fallbackEl?.style?.getPropertyValue("--folder-color")?.trim() || "#38bdf8";
    return { id: folderId, name: label, color };
  };

  const markFolderTargetsReady = (ready) => {
    root.querySelectorAll(".chats-folder-pill[data-folder]").forEach((pill) => {
      const fid = pill.dataset.folder;
      pill.classList.remove("is-drop-target");
      if (ready && canMoveFolder && fid && fid !== "all" && getMovableIdsForFolder(fid).length > 0) {
        pill.classList.add("is-drop-ready");
      } else {
        pill.classList.remove("is-drop-ready");
      }
    });

    root.querySelectorAll(".chats-folder-group[data-folder-group]").forEach((grp) => {
      const fid = grp.dataset.folderGroup;
      grp.classList.remove("is-drop-target");
      if (ready && canMoveFolder && fid && getMovableIdsForFolder(fid).length > 0) {
        grp.classList.add("is-drop-ready");
      } else {
        grp.classList.remove("is-drop-ready");
      }
    });
  };

  const createFolderDock = () => {
    if (!canMoveFolder || !folders.length) return null;
    const dock = document.createElement("div");
    dock.className = "chats-drag-folder-dock";
    dock.setAttribute("role", "region");
    dock.setAttribute("aria-label", "Soltar numa categoria");

    const labelEl = document.createElement("span");
    labelEl.className = "chats-drag-dock-label";
    labelEl.textContent = "Mover para:";
    dock.appendChild(labelEl);

    const pillsWrap = document.createElement("div");
    pillsWrap.className = "chats-drag-dock-pills";

    for (const fld of folders) {
      const movable = getMovableIdsForFolder(fld.id);
      const pill = document.createElement("div");
      pill.className = `chats-drag-dock-pill${movable.length === 0 ? " is-current-folder" : ""}`;
      pill.dataset.dragFolderTarget = fld.id;
      pill.dataset.folderName = fld.name || fld.id;
      pill.style.setProperty("--folder-color", fld.color || "#38bdf8");

      const dot = document.createElement("span");
      dot.className = "chats-folder-dot";
      const nameSpan = document.createElement("span");
      nameSpan.textContent = fld.name || fld.id;

      pill.appendChild(dot);
      pill.appendChild(nameSpan);
      pillsWrap.appendChild(pill);
    }

    dock.appendChild(pillsWrap);
    document.body.appendChild(dock);
    return dock;
  };

  const syncDockVisibility = () => {
    if (!dragging || !dragging.dock) return;
    const firstPill = root.querySelector(".chats-folder-pill[data-folder]");
    let showDock = true;
    if (firstPill) {
      const r = firstPill.getBoundingClientRect();
      const pillsVisible = r.bottom > 10 && r.top < window.innerHeight - 20;
      showDock = !pillsVisible;
    }
    dragging.dockVisible = showDock;
    dragging.dock.classList.toggle("is-visible", showDock);
  };

  const hitRect = (r, x, y, pad = 0) =>
    r.width > 0 &&
    r.height > 0 &&
    x >= r.left - pad &&
    x <= r.right + pad &&
    y >= r.top - pad &&
    y <= r.bottom + pad;

  const findFolderTargetAt = (clientX, clientY) => {
    if (!canMoveFolder || !dragging) return null;

    // 1. Dock flutuante (quando a barra de pills saiu do ecrã)
    if (dragging.dock && dragging.dockVisible) {
      const dockPills = dragging.dock.querySelectorAll(".chats-drag-dock-pill[data-drag-folder-target]");
      for (const el of dockPills) {
        if (el.classList.contains("is-current-folder")) continue;
        const fid = el.dataset.dragFolderTarget;
        const movable = getMovableIdsForFolder(fid);
        if (!movable.length) continue;
        if (hitRect(el.getBoundingClientRect(), clientX, clientY, PILL_HIT_PAD)) {
          const meta = getFolderMeta(fid, el);
          return { el, folderId: meta.id, folderName: meta.name, folderColor: meta.color, movableIds: movable, kind: "dock" };
        }
      }
    }

    // 2. Pills de categoria no topo da vista
    const topPills = root.querySelectorAll(".chats-folder-pill[data-folder]");
    for (const el of topPills) {
      const fid = el.dataset.folder;
      if (!fid || fid === "all") continue;
      const movable = getMovableIdsForFolder(fid);
      if (!movable.length) continue;
      if (hitRect(el.getBoundingClientRect(), clientX, clientY, PILL_HIT_PAD)) {
        const meta = getFolderMeta(fid, el);
        return { el, folderId: meta.id, folderName: meta.name, folderColor: meta.color, movableIds: movable, kind: "pill" };
      }
    }

    // 3. Secções de pasta (quando "Por pasta" está ativo — expandidas ou colapsadas)
    const groups = root.querySelectorAll(".chats-folder-group[data-folder-group]");
    for (const grp of groups) {
      const fid = grp.dataset.folderGroup;
      if (!fid) continue;
      const movable = getMovableIdsForFolder(fid);
      if (!movable.length) continue;
      if (hitRect(grp.getBoundingClientRect(), clientX, clientY, 2)) {
        const meta = getFolderMeta(fid, grp);
        return { el: grp, folderId: meta.id, folderName: meta.name, folderColor: meta.color, movableIds: movable, kind: "group" };
      }
    }

    return null;
  };

  const updateGhostBadge = (target) => {
    if (!dragging || !dragging.ghost || !dragging.ghostBadge) return;
    const badge = dragging.ghostBadge;
    if (target) {
      const count = target.movableIds.length;
      badge.textContent = count > 1 ? `Mover ${count} → ${target.folderName}` : `→ ${target.folderName}`;
      badge.classList.remove("is-hidden");
      dragging.ghost.classList.add("is-targeting");
      dragging.ghost.style.setProperty("--drop-folder-color", target.folderColor || "var(--accent)");
    } else if (dragging.dragIds.length > 1) {
      badge.textContent = `${dragging.dragIds.length} chats`;
      badge.classList.remove("is-hidden");
      dragging.ghost.classList.remove("is-targeting");
      dragging.ghost.style.removeProperty("--drop-folder-color");
    } else {
      badge.textContent = "";
      badge.classList.add("is-hidden");
      dragging.ghost.classList.remove("is-targeting");
      dragging.ghost.style.removeProperty("--drop-folder-color");
    }
  };

  const setActiveFolderTarget = (next) => {
    if (!dragging) return;
    const prev = dragging.activeFolderTarget;
    if (prev && prev.el === next?.el && prev.folderId === next?.folderId) return;
    if (prev && prev.el) {
      prev.el.classList.remove("is-drop-target");
    }
    dragging.activeFolderTarget = next;
    if (next && next.el) {
      next.el.classList.add("is-drop-target");
    }
    updateGhostBadge(next);
  };

  const animateFlipSwap = (doMove) => {
    if (!gridEl) return;
    if (isReducedMotionPreferred()) {
      doMove();
      return;
    }
    const siblings = Array.from(gridEl.querySelectorAll(".chat-card")).filter(
      (el) => el !== dragging?.sourceCard
    );
    const before = new Map(siblings.map((el) => [el, el.getBoundingClientRect()]));
    doMove();
    for (const el of siblings) {
      const prev = before.get(el);
      if (!prev) continue;
      const next = el.getBoundingClientRect();
      const dx = prev.left - next.left;
      const dy = prev.top - next.top;
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) continue;
      el.style.transition = "none";
      el.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
      void el.offsetWidth;
      el.style.transition = "transform 200ms cubic-bezier(0.22, 1, 0.36, 1)";
      el.style.transform = "";
      const clearT = () => {
        el.style.transition = "";
        el.removeEventListener("transitionend", clearT);
      };
      el.addEventListener("transitionend", clearT);
    }
  };

  const findInsertPosition = (clientX, clientY) => {
    if (!gridEl) return null;
    const cards = Array.from(gridEl.querySelectorAll(".chat-card")).filter(
      (el) => el !== dragging.sourceCard
    );
    let bestEl = null;
    let bestDist = Infinity;
    let insertAfter = false;

    for (const card of cards) {
      const r = card.getBoundingClientRect();
      if (clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) {
        return { target: card, after: clientX > r.left + r.width * 0.5 };
      }
      const cx = r.left + r.width * 0.5;
      const cy = r.top + r.height * 0.5;
      const d = Math.hypot(clientX - cx, clientY - cy);
      if (d < bestDist) {
        bestDist = d;
        bestEl = card;
        insertAfter = clientY > r.bottom || (clientY >= r.top && clientX > cx);
      }
    }
    return bestEl ? { target: bestEl, after: insertAfter } : null;
  };

  const restoreGridSourcePosition = (sourceCard, initialNextSibling) => {
    if (!gridEl || !sourceCard || sourceCard.parentNode !== gridEl) return;
    if (initialNextSibling && initialNextSibling.parentNode === gridEl) {
      gridEl.insertBefore(sourceCard, initialNextSibling);
    } else {
      gridEl.appendChild(sourceCard);
    }
  };

  const cleanupDrag = (commit) => {
    stopAutoScroll();
    window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("pointerup", onPointerUp);
    window.removeEventListener("pointercancel", onPointerCancel);
    window.removeEventListener("keydown", onKeyDown);
    window.removeEventListener("blur", onPointerCancel);

    if (!dragging) return;
    const {
      sourceCard,
      extraOriginCards,
      ghost,
      dock,
      started,
      initialIds,
      initialNextSibling,
      reorderEnabledForDrag,
      activeFolderTarget,
    } = dragging;

    if (activeFolderTarget?.el) {
      activeFolderTarget.el.classList.remove("is-drop-target");
    }
    markFolderTargetsReady(false);
    dragging = null;

    document.body.classList.remove("is-dragging-chat-card", "is-dragging-chat-folder");

    if (ghost) ghost.remove();
    if (dock) dock.remove();
    if (sourceCard) {
      sourceCard.classList.remove("chat-card-drag-slot", "chat-card-drag-origin");
    }
    if (extraOriginCards?.length) {
      for (const el of extraOriginCards) {
        el.classList.remove("chat-card-drag-origin");
      }
    }

    if (!started) return;
    justDraggedUntil = Date.now() + 260;

    // 1. Soltou sobre uma categoria alvo -> mover categoria (tem prioridade sobre reordenar)
    if (commit && activeFolderTarget && activeFolderTarget.movableIds.length > 0) {
      if (reorderEnabledForDrag) {
        restoreGridSourcePosition(sourceCard, initialNextSibling);
      }
      onMoveToFolder?.(
        activeFolderTarget.movableIds,
        activeFolderTarget.folderId,
        activeFolderTarget.folderName
      );
      return;
    }

    // 2. Se estava em modo de reordenação na grelha
    if (!reorderEnabledForDrag || !gridEl) return;

    if (!commit) {
      restoreGridSourcePosition(sourceCard, initialNextSibling);
      return;
    }

    const finalIds = Array.from(gridEl.querySelectorAll(".chat-card"))
      .map((el) => el.dataset.chatId)
      .filter(Boolean);

    const changed =
      finalIds.length === initialIds.length &&
      finalIds.some((id, idx) => id !== initialIds[idx]);
    if (changed) {
      const stNow = getChatsState();
      const uiNow = stNow.ui || { viewMode: "grid", groupByFolder: false };
      lastRenderedCardSig = `${uiNow.viewMode || "grid"}:0:${finalIds.join("|")}`;
      onCommitReorder?.(finalIds);
    }
  };

  const runAutoScroll = () => {
    if (!dragging || !dragging.started) return;
    const edge = 76;
    const vh = window.innerHeight;
    let dy = 0;
    if (dragging.lastY < edge) {
      dy = -Math.ceil(((edge - dragging.lastY) / edge) * 16);
    } else if (dragging.lastY > vh - edge) {
      dy = Math.ceil(((dragging.lastY - (vh - edge)) / edge) * 16);
    }
    if (dy !== 0) {
      window.scrollBy(0, dy);
      syncDockVisibility();
      if (canMoveFolder) {
        setActiveFolderTarget(findFolderTargetAt(dragging.lastX, dragging.lastY));
      }
      scrollRaf = requestAnimationFrame(runAutoScroll);
    } else {
      scrollRaf = 0;
    }
  };

  const startDragVisual = (ev) => {
    const { sourceCard, reorderEnabledForDrag } = dragging;
    const rect = sourceCard.getBoundingClientRect();
    const isListRow = sourceCard.classList.contains("chat-list-row");
    const ghostWidth = isListRow ? Math.min(rect.width, 520) : rect.width;
    dragging.started = true;
    dragging.offsetX = Math.min(Math.max(ev.clientX - rect.left, 16), ghostWidth - 16);
    dragging.offsetY = Math.min(Math.max(ev.clientY - rect.top, 12), rect.height - 12);

    const ghost = sourceCard.cloneNode(true);
    ghost.classList.remove("is-entering", "is-menu-open");
    ghost.classList.add("chat-card-drag-ghost");
    if (!reorderEnabledForDrag) ghost.classList.add("is-folder-mode");
    ghost.style.width = `${ghostWidth}px`;
    ghost.style.height = `${rect.height}px`;
    ghost.style.left = "0px";
    ghost.style.top = "0px";
    const gx = ev.clientX - dragging.offsetX;
    const gy = ev.clientY - dragging.offsetY;
    ghost.style.transform = `translate3d(${gx}px, ${gy}px, 0) scale(1.015)`;

    const badge = document.createElement("div");
    badge.className = "chat-drag-ghost-badge is-hidden";
    ghost.appendChild(badge);
    document.body.appendChild(ghost);

    dragging.ghost = ghost;
    dragging.ghostBadge = badge;

    if (reorderEnabledForDrag) {
      sourceCard.classList.add("chat-card-drag-slot");
    } else {
      sourceCard.classList.add("chat-card-drag-origin");
    }

    if (dragging.dragIds.length > 1) {
      const idSet = new Set(dragging.dragIds);
      const extras = Array.from(root.querySelectorAll(".chat-card[data-chat-id], .chat-list-row[data-chat-id]"))
        .filter((el) => el !== sourceCard && idSet.has(el.dataset.chatId));
      extras.forEach((el) => el.classList.add("chat-card-drag-origin"));
      dragging.extraOriginCards = extras;
    }

    document.body.classList.add("is-dragging-chat-card");
    if (canMoveFolder) {
      document.body.classList.add("is-dragging-chat-folder");
      markFolderTargetsReady(true);
      dragging.dock = createFolderDock();
      syncDockVisibility();
    }
    updateGhostBadge(null);
  };

  const onPointerMove = (ev) => {
    if (!dragging) return;
    dragging.lastX = ev.clientX;
    dragging.lastY = ev.clientY;

    if (!dragging.started) {
      if (Math.hypot(ev.clientX - dragging.startX, ev.clientY - dragging.startY) < DRAG_THRESHOLD) {
        return;
      }
      startDragVisual(ev);
    }

    ev.preventDefault();
    const gx = ev.clientX - dragging.offsetX;
    const gy = ev.clientY - dragging.offsetY;

    syncDockVisibility();
    const folderTarget = canMoveFolder ? findFolderTargetAt(ev.clientX, ev.clientY) : null;
    setActiveFolderTarget(folderTarget);

    const scale = folderTarget ? 0.96 : 1.015;
    dragging.ghost.style.transform = `translate3d(${gx}px, ${gy}px, 0) scale(${scale})`;

    if (!scrollRaf) scrollRaf = requestAnimationFrame(runAutoScroll);

    if (!dragging.reorderEnabledForDrag || !gridEl || folderTarget) return;

    const pos = findInsertPosition(ev.clientX, ev.clientY);
    if (!pos || !pos.target) return;

    const { sourceCard } = dragging;
    const refNode = pos.after ? pos.target.nextSibling : pos.target;
    if (refNode === sourceCard || (pos.after && pos.target.nextSibling === sourceCard)) return;
    if (!pos.after && sourceCard.nextSibling === pos.target) return;

    animateFlipSwap(() => {
      if (pos.after) {
        gridEl.insertBefore(sourceCard, pos.target.nextSibling);
      } else {
        gridEl.insertBefore(sourceCard, pos.target);
      }
    });
  };

  const onPointerUp = () => cleanupDrag(true);
  const onPointerCancel = () => cleanupDrag(false);
  const onKeyDown = (ev) => {
    if (ev.key === "Escape") {
      ev.preventDefault();
      cleanupDrag(false);
    }
  };

  const onPointerDown = (ev) => {
    if (ev.pointerType === "touch") return;
    if (ev.button !== 0 || ev.ctrlKey || ev.metaKey || ev.altKey) return;
    if (ev.target.closest(INTERACTIVE_SEL)) return;

    const card = ev.target.closest(".chat-card[data-chat-id], .chat-list-row[data-chat-id]");
    if (!card || !root.contains(card)) return;

    const chatId = card.dataset.chatId;
    if (!chatId) return;

    const stNow = getChatsState();
    const folderByChatId = new Map();
    for (const th of stNow.threads || []) {
      folderByChatId.set(th.id, th.folder_id || "utilitarios");
    }
    if (!folderByChatId.has(chatId)) {
      folderByChatId.set(chatId, card.dataset.folderId || "utilitarios");
    }

    const isBulkDrag = Boolean(stNow.selectedIds?.has(chatId) && stNow.selectedIds.size > 1);
    const dragIds = isBulkDrag ? Array.from(stNow.selectedIds) : [chatId];
    const reorderEnabledForDrag = Boolean(
      canReorder && gridEl && !isBulkDrag && card.classList.contains("chat-card") && gridEl.contains(card)
    );

    if (!reorderEnabledForDrag && !canMoveFolder) return;

    dragging = {
      sourceCard: card,
      extraOriginCards: [],
      dragIds,
      folderByChatId,
      reorderEnabledForDrag,
      activeFolderTarget: null,
      ghost: null,
      ghostBadge: null,
      dock: null,
      dockVisible: false,
      started: false,
      startX: ev.clientX,
      startY: ev.clientY,
      lastX: ev.clientX,
      lastY: ev.clientY,
      offsetX: 0,
      offsetY: 0,
      initialNextSibling: card.nextSibling,
      initialIds:
        reorderEnabledForDrag && gridEl
          ? Array.from(gridEl.querySelectorAll(".chat-card"))
              .map((el) => el.dataset.chatId)
              .filter(Boolean)
          : [],
    };

    window.addEventListener("pointermove", onPointerMove, { passive: false });
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerCancel);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("blur", onPointerCancel);
  };

  root.addEventListener("pointerdown", onPointerDown);
  activeChatDragCleanup = () => {
    cleanupDrag(false);
    root.removeEventListener("pointerdown", onPointerDown);
  };
}
