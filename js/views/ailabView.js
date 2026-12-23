/**
 * Vista "AI Lab" (v4.11 — Arena 1-Click Gerar, Plataformas por Effort & GitHub Pages Bridge):
 * - Funciona diretamente em https://gabri3lazevedo.github.io/ai-center/:
 *   1. Ponte Local Automática (127.0.0.1:8090 via systemd --user) — 0 cliques!
 *   2. Pasta Chrome Nativa (File System Access API + IndexedDB) — 1 clique, sem servidor.
 * - Matriz Modelo × Effort com previews ao vivo seguros em HTTPS, ingestão 1-clique,
 *   Modo Cego, Duelo 50/50, Auto-Runner D3 (8 testes) e Scoreboard sem cronómetro manual.
 */

import {
  getLabState,
  isLabLoaded,
  getArenaConnectionInfo,
  getLocalArtifacts,
  getLocalArtifact,
  getRecentDownloads,
  scanLocalArtifacts,
  connectLocalFolderViaChrome,
  disconnectLocalFolder,
  resolveArtifactPreviewUrl,
  getArtifactExternalUrl,
  saveLocalArtifact,
  runDesafio3Tests,
  updateLabUi,
  toggleArenaCompareSlot,
  toggleBlindMode,
  getBlindDisplayMap,
  setLabDetailOpen,
  setLabChecklistItem,
  toggleCompareModel,
  deleteLabRun,
  setRunOfficial,
  computeRunMetrics,
  getOfficialRun,
  buildArenaSessions,
  buildGlobalRanking,
  buildChallengeRanking,
  getEffortBreakdown,
  formatBytesCompact,
  parseSlotKey,
  releaseLabPreviewUrls,
  getModelPlatformForEffort,
  hasEffortPlatformOverride,
} from "../ailab.js";
import { openArenaStageModal, openArenaDuelModal, isArenaStageOpen } from "./ailabStage.js";
import { escapeHtml, formatInlineMarkdownHtml, sanitizeCssColor } from "../utils.js";
import { renderToolMiniLogo, bindLogoFallbacks } from "../brandIcons.js";

const EFFORT_COLORS = {
  low: "#94a3b8",
  medium: "#38bdf8",
  high: "#a855f7",
  "extra-high": "#f97316",
};

const PLATFORM_FALLBACK_TOOLS = {
  "gemini-web": { id: "gemini", name: "Gemini Web", url: "https://gemini.google.com/app" },
  "ai-studio": { id: "aistudio", name: "Google AI Studio", url: "https://aistudio.google.com/" },
  antigravity: {
    id: "antigravity",
    name: "Antigravity",
    url: "https://antigravity.google/",
    protocolUrl: "antigravity://",
    isDesktopApp: true,
  },
  "claude-desktop": {
    id: "claude-desktop",
    name: "Claude Desktop",
    url: "https://claude.ai/",
    protocolUrl: "claude://",
    isDesktopApp: true,
  },
  "zed-max": {
    id: "zed",
    name: "Zed",
    url: "https://zed.dev/",
    protocolUrl: "zed://",
    isDesktopApp: true,
  },
};

let activeResizeObserver = null;
let activeArenaPasteHandler = null;
let pendingGenSlotKey = "";

function ensureTopbarLabSlot() {
  let slot = document.getElementById("topbarLabActions");
  if (slot) return slot;
  const topbar = document.querySelector(".topbar");
  if (!topbar) return null;
  slot = document.createElement("div");
  slot.id = "topbarLabActions";
  slot.className = "topbar-view-actions hidden";
  const actionsWrap = document.getElementById("topbarActions");
  if (actionsWrap && actionsWrap.parentNode === topbar) {
    topbar.insertBefore(slot, actionsWrap.nextSibling);
  } else {
    topbar.appendChild(slot);
  }
  return slot;
}

export function cleanupAiLabView({ revokeBlobs = false } = {}) {
  if (activeResizeObserver) {
    activeResizeObserver.disconnect();
    activeResizeObserver = null;
  }
  if (activeArenaPasteHandler) {
    window.removeEventListener("paste", activeArenaPasteHandler);
    activeArenaPasteHandler = null;
  }
  const slot = document.getElementById("topbarLabActions");
  if (slot) {
    slot.classList.add("hidden");
    slot.innerHTML = "";
  }
  if (revokeBlobs) {
    releaseLabPreviewUrls();
  }
}

function resolveToolForModel(model, platforms, tools, effortId = "") {
  const plat = getPlatformMeta(platforms, getModelPlatformForEffort(model, effortId));
  const byToolId = plat.toolId ? tools.find((t) => t.id === plat.toolId) : null;
  if (byToolId) return { platform: plat, tool: byToolId };

  // Fallback por fornecedor caso o modelo seja de outro provider (OpenAI, DeepSeek, Grok)
  const hay = `${model?.provider || ""} ${model?.name || ""}`.toLowerCase();
  if (hay.includes("openai") || hay.includes("chatgpt") || hay.includes("gpt-")) {
    const t = tools.find((x) => x.id === "chatgpt");
    if (t) return { platform: plat, tool: t };
  }
  if (hay.includes("deepseek")) {
    const t = tools.find((x) => x.id === "deepseek");
    if (t) return { platform: plat, tool: t };
  }
  if (hay.includes("grok") || hay.includes("xai")) {
    const t = tools.find((x) => x.id === "grok");
    if (t) return { platform: plat, tool: t };
  }

  const fallback = PLATFORM_FALLBACK_TOOLS[plat.id] || PLATFORM_FALLBACK_TOOLS["gemini-web"];
  return { platform: plat, tool: fallback };
}

function isClipboardStillChallengePrompt(text, challengeId) {
  const trimmed = String(text || "").trim();
  if (!trimmed) return false;
  const ch = getLabState().challenges.find((c) => c.id === challengeId);
  if (!ch || !ch.prompt) return false;
  const promptTrimmed = ch.prompt.trim();
  if (trimmed === promptTrimmed) return true;
  if (promptTrimmed.length > 140 && trimmed.startsWith(promptTrimmed.slice(0, 140))) return true;
  return false;
}

function getPlatformMeta(platforms, id) {
  return platforms.find((p) => p.id === id) || { id, name: id, short: id, toolId: "" };
}

function getEffortLabel(levels, id) {
  return levels.find((e) => e.id === id)?.label || id;
}

function renderEffortBars(effortId) {
  const lv = effortId === "low" ? 1 : effortId === "medium" ? 2 : effortId === "high" ? 3 : 4;
  return `<span class="lab-signal-bars lv-${lv}" aria-hidden="true"><i></i><i></i><i></i><i></i></span>`;
}

function bindInlineImgFallbacks(root) {
  if (!root) return;
  root.querySelectorAll("img[data-hide-on-error]").forEach((img) => {
    if (img.dataset.errBound === "1") return;
    img.dataset.errBound = "1";
    img.addEventListener("error", () => {
      img.style.display = "none";
    });
  });
}

function renderModelVisual(model, { blindMode = false, blindMap = null } = {}) {
  if (blindMode && blindMap) {
    const alias = blindMap.get(model.id) || { label: "Candidato ?", color: "#64748b" };
    return {
      name: alias.label,
      color: alias.color,
      plan: "",
      provider: "Anónimo",
      dotHtml: `<span class="lab-model-dot" style="background:${alias.color}"></span>`,
    };
  }
  const color = sanitizeCssColor(model.color, "#38bdf8");
  const dotHtml = model.logo
    ? `<img class="lab-inline-logo" src="${escapeHtml(model.logo)}" alt="" loading="lazy" data-hide-on-error="1" />`
    : `<span class="lab-model-dot" style="background:${color}"></span>`;
  return {
    name: model.name,
    color,
    plan: model.plan || "",
    provider: model.provider || "",
    dotHtml,
  };
}

function formatScore(n) {
  if (n === null || n === undefined) return "—";
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

function scoreToneClass(pct) {
  if (pct >= 82) return "tone-high";
  if (pct >= 62) return "tone-mid";
  return "tone-low";
}

function formatShortDate(iso) {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleDateString("pt-PT", { day: "2-digit", month: "short" });
  } catch {
    return "";
  }
}

const THUMB_VIRTUAL_W = 1600;
const THUMB_VIRTUAL_H = 900;

/* ==================== LIVE SCALED IFRAME THUMBNAIL OBSERVER & ASYNC HYDRATION ==================== */
function bindThumbnailScaling(container) {
  if (activeResizeObserver) {
    activeResizeObserver.disconnect();
    activeResizeObserver = null;
  }
  const frames = container.querySelectorAll(".lab-thumb-stage");
  if (!frames.length) return;

  const updateOne = (box) => {
    const rect = box.getBoundingClientRect();
    const w = rect.width || box.clientWidth;
    if (!w) return;
    const h = rect.height || box.clientHeight || (w * THUMB_VIRTUAL_H) / THUMB_VIRTUAL_W;
    const scale = Math.min(w / THUMB_VIRTUAL_W, h / THUMB_VIRTUAL_H);
    const ifr = box.querySelector("iframe");
    if (ifr) {
      ifr.style.width = `${THUMB_VIRTUAL_W}px`;
      ifr.style.height = `${THUMB_VIRTUAL_H}px`;
      ifr.style.transform = `scale(${scale.toFixed(4)})`;
    }
  };

  frames.forEach(updateOne);
  if (typeof ResizeObserver !== "undefined") {
    activeResizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        updateOne(entry.target);
      }
    });
    frames.forEach((box) => activeResizeObserver.observe(box));
  }
}

function hydrateArenaThumbnails(container) {
  const iframes = container.querySelectorAll("iframe[data-preview-slot]");
  iframes.forEach((ifr) => {
    const stage = ifr.closest(".lab-thumb-stage");
    const markLoaded = () => {
      if (stage && stage.isConnected) stage.classList.add("is-loaded");
    };
    ifr.addEventListener("load", markLoaded, { once: true });
    ifr.addEventListener("error", markLoaded, { once: true });

    const slotKey = ifr.dataset.previewSlot;
    const { challengeId, modelId, effortId } = parseSlotKey(slotKey);
    resolveArtifactPreviewUrl(challengeId, modelId, effortId)
      .then((src) => {
        if (src && ifr.isConnected) {
          ifr.src = src;
          const updatedArt = getLocalArtifact(challengeId, modelId, effortId);
          if (updatedArt && updatedArt.lines !== null && updatedArt.lines !== undefined) {
            const label = `${formatBytesCompact(updatedArt.bytes)} · ${updatedArt.lines} ln`;
            container.querySelectorAll(`[data-slot-metrics="${CSS.escape(slotKey)}"]`).forEach((el) => {
              el.textContent = label;
            });
          }
        } else {
          markLoaded();
        }
      })
      .catch(markLoaded);
  });
}

/* ==================== TAB 0: ARENA (CLEARBENCH EDITION) ==================== */
function renderConnectionBanner(conn) {
  if (conn.mode === "github-bridge" || conn.mode === "local-origin") {
    return "";
  }
  if (conn.mode === "fs-api") {
    return "";
  }
  if (conn.mode === "fs-needs-permission") {
    return `
      <div class="lab-arena-connect-bar is-prompt">
        <div class="lab-arena-connect-copy">
          <svg class="icon"><use href="#i-folder"></use></svg>
          <span><strong>Pasta Desafios memorizada:</strong> clica para reativar acesso direto aos teus ficheiros neste separador (ou ativa a Ponte Local automática com <code>python3 manage.py install-bridge</code>).</span>
        </div>
        <div class="lab-arena-connect-actions">
          <button type="button" class="btn btn-primary btn-xs" id="arenaConnectFolderBtn">
            <svg class="icon"><use href="#i-folder"></use></svg>
            <span>Reativar Pasta Desafios</span>
          </button>
          <button type="button" class="bp-mini-link" id="arenaPickNewFolderBtn">Mudar pasta</button>
        </div>
      </div>
    `;
  }

  return `
    <div class="lab-arena-connect-bar">
      <div class="lab-arena-connect-copy">
        <svg class="icon"><use href="#i-folder"></use></svg>
        <span><strong>Ligar às tuas pastas locais no GitHub Pages:</strong> escolhe a pasta <code>Desafios/</code> diretamente no Chrome ou ativa a Ponte Local automática (0 cliques + <code>~/Downloads</code> + 8 testes D3) correndo uma vez <code>python3 manage.py install-bridge</code>.</span>
      </div>
      <div class="lab-arena-connect-actions">
        ${
          conn.supportsFsApi
            ? `<button type="button" class="btn btn-primary btn-xs" id="arenaConnectFolderBtn">
                 <svg class="icon"><use href="#i-folder"></use></svg>
                 <span>Ligar Pasta Desafios (Chrome)</span>
               </button>`
            : ""
        }
        <button type="button" class="btn btn-secondary btn-xs" id="arenaRetryBridgeBtn">
          <svg class="icon"><use href="#i-refresh"></use></svg>
          <span>Detetar Ponte Local</span>
        </button>
      </div>
    </div>
  `;
}

function renderConnectionBadge(conn) {
  if (conn.mode === "github-bridge" || conn.mode === "local-origin") {
    return `<span class="ac-bridge-pill is-online" title="Ligado automaticamente à Ponte Local em 127.0.0.1:8090">Ponte Local</span>`;
  }
  if (conn.mode === "fs-api") {
    return `<span class="ac-bridge-pill is-online" title="Ligado diretamente à pasta Desafios via Chrome">
              <span>Pasta Chrome</span>
              <button type="button" class="lab-conn-disconnect" id="arenaDisconnectFolderBtn" title="Desligar pasta">×</button>
            </span>`;
  }
  return `<span class="ac-bridge-pill is-warn" title="Sem ponte local ativa — liga a pasta Desafios ou inicia a Ponte Local">Modo Estático</span>`;
}

function renderArenaTab(lab, container) {
  const { ui, challenges, effortLevels, platforms } = lab;
  const activeCh = challenges.find((c) => c.id === ui.arenaChallengeId) || challenges[0];
  if (pendingGenSlotKey) {
    const pSlot = parseSlotKey(pendingGenSlotKey);
    const existingArt = getLocalArtifact(pSlot.challengeId, pSlot.modelId, pSlot.effortId);
    if (existingArt?.exists) {
      pendingGenSlotKey = "";
    }
  }
  const isD3 = activeCh?.id === "d3-forensics";
  const conn = getArenaConnectionInfo();
  const blindMode = Boolean(ui.blindMode);
  const blindMap = blindMode ? getBlindDisplayMap() : null;
  const compareSlots = new Set(ui.arenaCompareSlots || []);
  const downloads = getRecentDownloads();
  const matchingDl = downloads.find((d) => (isD3 ? d.ext === ".py" : d.ext === ".html" || d.ext === ".htm"));

  const sessions = buildArenaSessions(activeCh.id, {
    providerFilter: ui.arenaProviderFilter,
    effortFilter: ui.arenaEffortFilter,
  });

  const populatedCount = sessions.filter((s) => s.artifact).length;
  const ratedCount = sessions.filter((s) => s.run).length;

  const modelsOrder = [];
  const byModel = new Map();
  for (const s of sessions) {
    if (!byModel.has(s.model.id)) {
      byModel.set(s.model.id, { model: s.model, slots: [] });
      modelsOrder.push(s.model.id);
    }
    byModel.get(s.model.id).slots.push(s);
  }

  const visibleModelIds = ui.arenaOnlyWithFiles
    ? modelsOrder.filter((mid) => byModel.get(mid).slots.some((s) => s.hasContent))
    : modelsOrder;

  const effPillsHtml = [
    `<button type="button" class="lab-mini-pill${ui.arenaEffortFilter === "all" ? " active" : ""}" data-arena-eff="all">Todos</button>`,
    ...effortLevels.map(
      (lv) => `
      <button type="button" class="lab-mini-pill${ui.arenaEffortFilter === lv.id ? " active" : ""}" data-arena-eff="${escapeHtml(lv.id)}">
        ${renderEffortBars(lv.id)}
        <span>${escapeHtml(lv.label)}</span>
      </button>`
    ),
  ].join("");

  const duelReady = (ui.arenaCompareSlots || []).length === 2;

  const toolbarHtml = `
    <div class="lab-arena-toolbar is-compact-row">
      <div class="lab-arena-row-filters">
        <div class="lab-arena-filter-group">
          <span class="lab-filter-label">EFFORT</span>
          ${effPillsHtml}
          <span class="lab-arena-stat-pill" title="Builds detetados em Desafios/${escapeHtml(activeCh.code)}">
            <svg class="icon"><use href="#i-check-circle"></use></svg>
            <strong>${populatedCount}/${sessions.length}</strong> · <strong>${ratedCount}</strong> aval.
          </span>
        </div>

        <div class="lab-arena-filter-group">
          <select id="arenaProviderFilter" class="ac-select is-sm" aria-label="Filtrar modelos">
            <option value="all" ${ui.arenaProviderFilter === "all" ? "selected" : ""}>Modelos: Todos</option>
            <option value="Google" ${ui.arenaProviderFilter === "Google" ? "selected" : ""}>Google (Gemini)</option>
            <option value="Anthropic" ${ui.arenaProviderFilter === "Anthropic" ? "selected" : ""}>Anthropic (Claude)</option>
            <option value="other" ${ui.arenaProviderFilter === "other" ? "selected" : ""}>Outros</option>
          </select>

          <label class="lab-check-pill">
            <input type="checkbox" id="arenaOnlyFilesToggle" ${ui.arenaOnlyWithFiles ? "checked" : ""} />
            <span>Só com ficheiros</span>
          </label>

          ${
            !isD3 && (ui.arenaCompareSlots || []).length > 0
              ? `<button type="button" class="ac-btn is-sm ${duelReady ? "is-primary" : "is-secondary"}" id="arenaLaunchDuelBtn" ${duelReady ? "" : "disabled"}>
                   <svg class="icon"><use href="#i-columns"></use></svg>
                   <span>Duelar 50/50 (${(ui.arenaCompareSlots || []).length}/2)</span>
                 </button>
                 <button type="button" class="bp-mini-link" id="arenaClearDuelBtn">Limpar</button>`
              : ""
          }
        </div>
      </div>
    </div>
  `;

  const colHeadersHtml =
    ui.arenaEffortFilter === "all"
      ? `<div class="lab-matrix-col-headers">
           ${effortLevels
             .map(
               (lv) => `
             <div class="lab-matrix-col-head">
               ${renderEffortBars(lv.id)}
               <span>${escapeHtml(lv.label.toUpperCase())}</span>
             </div>`
             )
             .join("")}
         </div>`
      : "";

  const gridColsClass = ui.arenaEffortFilter === "all" ? "cols-4" : "cols-single";
  const rowsHtml = visibleModelIds.length
    ? visibleModelIds
        .map((mid) => {
          const group = byModel.get(mid);
          const vis = renderModelVisual(group.model, { blindMode, blindMap });
          const readyInRow = group.slots.filter((s) => s.artifact).length;
          const ratedSlots = group.slots.filter((s) => s.metrics);
          let effortDeltaHtml = "";
          if (ratedSlots.length >= 2) {
            const first = ratedSlots[0];
            const last = ratedSlots[ratedSlots.length - 1];
            const delta = Math.round((last.metrics.sum - first.metrics.sum) * 10) / 10;
            const cls = delta > 0 ? "is-pos" : delta < 0 ? "is-neg" : "is-flat";
            const sign = delta > 0 ? "+" : "";
            effortDeltaHtml = `<span class="lab-effort-delta-pill ${cls}" title="Evolução da nota com o nível de Effort">${escapeHtml(first.effort.label)} ${formatScore(first.metrics.sum)} → ${escapeHtml(last.effort.label)} ${formatScore(last.metrics.sum)} (${sign}${formatScore(delta)})</span>`;
          }

          const rowPlat = getPlatformMeta(platforms, group.model.defaultPlatform);
          const overridePillsHtml = !blindMode
            ? effortLevels
                .filter((lv) => hasEffortPlatformOverride(group.model, lv.id))
                .map((lv) => {
                  const ovPlat = getPlatformMeta(platforms, getModelPlatformForEffort(group.model, lv.id));
                  const ovShort = ovPlat.short || ovPlat.name;
                  return `<button type="button" class="lab-row-plat-btn is-override" data-lab-edit-model="${escapeHtml(group.model.id)}" title="${escapeHtml(`${lv.label} está disponível apenas em ${ovPlat.name} (clica para alterar)`)}">
                            <span>${escapeHtml(lv.label)} → ${escapeHtml(ovShort)}</span>
                          </button>`;
                })
                .join("")
            : "";

          const cardsHtml = group.slots
            .map((s) =>
              renderArenaSlotCard(s, {
                vis,
                isD3,
                compareSlots,
                conn,
                matchingDl,
                platforms,
                blindMode,
              })
            )
            .join("");

          return `
            <section class="lab-matrix-model-row">
              <div class="lab-matrix-row-label">
                <div class="lab-matrix-row-ident">
                  ${vis.dotHtml}
                  <strong>${escapeHtml(vis.name)}</strong>
                  ${vis.plan ? `<span class="lab-plan-badge">${escapeHtml(vis.plan)}</span>` : ""}
                  ${
                    !blindMode
                      ? `<button type="button" class="lab-row-plat-btn" data-lab-edit-model="${escapeHtml(group.model.id)}" title="Plataforma habitual usada pelo botão Gerar (clica para alterar)">
                           <svg class="icon"><use href="#i-arrow-up-right"></use></svg>
                           <span>${escapeHtml(rowPlat.short || rowPlat.name)}</span>
                         </button>
                         ${overridePillsHtml}`
                      : ""
                  }
                  ${effortDeltaHtml}
                </div>
                <span class="lab-matrix-row-count">${readyInRow}/${group.slots.length} prontos</span>
              </div>
              <div class="lab-matrix-cards ${gridColsClass}">${cardsHtml}</div>
            </section>
          `;
        })
        .join("")
    : `<div class="empty-state">
         <span class="empty-state-icon"><svg class="icon"><use href="#i-flask"></use></svg></span>
         <strong class="empty-state-title">Ainda não há ficheiros neste filtro</strong>
         <p class="empty-state-desc">Desmarca "Só com ficheiros" para ver a matriz completa e colar ou arrastar código diretamente nos cartões.</p>
       </div>`;

  const scoreboardHtml = renderArenaScoreboard(sessions, {
    sortBy: ui.arenaScoreboardSort,
    blindMode,
    blindMap,
    isD3,
  });

  container.innerHTML = `
    ${renderConnectionBanner(conn)}
    ${toolbarHtml}
    <div class="lab-matrix-wrap">
      ${colHeadersHtml}
      ${rowsHtml}
    </div>
    ${scoreboardHtml}
  `;

  bindThumbnailScaling(container);
  hydrateArenaThumbnails(container);
}

function renderArenaSlotCard(s, { vis, isD3, compareSlots, conn, matchingDl, platforms = [], blindMode = false }) {
  const { slotKey, challenge, model, effort, artifact, d3Result, metrics } = s;
  const isSelectedForDuel = compareSlots.has(slotKey);
  const slotPlatId = getModelPlatformForEffort(model, effort.id);
  const slotPlat = getPlatformMeta(platforms, slotPlatId);
  const slotPlatShort = slotPlat.short || slotPlat.name || "Modelo";
  const isPlatOverride = hasEffortPlatformOverride(model, effort.id);
  const slotPlatTagHtml =
    !blindMode && isPlatOverride
      ? `<span class="lab-slot-plat-tag" title="${escapeHtml(`${effort.label} neste modelo é exclusivo de ${slotPlat.name}`)}">Só ${escapeHtml(slotPlatShort)}</span>`
      : "";

  if (!artifact) {
    const isAwaiting = pendingGenSlotKey === slotKey;
    const genLabel = blindMode ? "Gerar Build" : `Gerar · ${slotPlatShort}`;
    const genTitle = blindMode
      ? `Copiar prompt do ${challenge.code} e abrir plataforma deste candidato (${effort.label})`
      : `Copiar prompt do ${challenge.code} e abrir ${slotPlat.name} (Effort: ${effort.label}${isPlatOverride ? ` · apenas em ${slotPlat.name}` : ""})`;
    const att = challenge.attachment;
    const attShort = att?.filename?.endsWith(".zip") ? "ZIP" : att?.filename?.endsWith(".md") ? "MD" : "JSON";
    const dlHint = conn.canImportDownloads
      ? matchingDl
        ? `Importar ${matchingDl.name}`
        : "Importar último ficheiro de ~/Downloads"
      : 'Requer Ponte Local ("python3 manage.py install-bridge")';

    const headerRightHtml = isAwaiting
      ? `<button type="button" class="lab-awaiting-pill" data-arena-cancel-await="${escapeHtml(slotKey)}" title="A aguardar código (Ctrl+V cola aqui) · Clica para cancelar">
           <span class="lab-awaiting-dot" aria-hidden="true"></span>
           <span>A gerar…</span>
         </button>`
      : metrics
        ? `<span class="lab-score-pill ${scoreToneClass(metrics.pct)}">${formatScore(metrics.sum)}/50</span>`
        : '<span class="lab-slot-empty-tag">Vazio</span>';

    return `
      <article class="lab-arena-card is-empty-slot${isAwaiting ? " is-awaiting-build" : ""}" data-drop-slot="${escapeHtml(slotKey)}">
        <div class="lab-arena-card-head">
          <div class="lab-arena-card-meta">
            ${renderEffortBars(effort.id)}
            <span class="lab-arena-eff-name">${escapeHtml(effort.label)}</span>
            ${slotPlatTagHtml}
          </div>
          <div class="lab-slot-head-status">${headerRightHtml}</div>
        </div>

        <div class="lab-dropzone-body">
          <div class="lab-dropzone-idle" aria-hidden="true">
            <span class="lab-dropzone-plus">
              <svg class="icon"><use href="${isAwaiting ? "#i-clipboard" : "#i-plus"}"></use></svg>
            </span>
            <span class="lab-dropzone-copy">
              ${
                isAwaiting
                  ? `Pronto para colar <kbd>Ctrl+V</kbd>`
                  : `Arrastar ou Colar <code>${isD3 ? ".py" : ".html"}</code>`
              }
            </span>
          </div>
          <div class="lab-dropzone-reveal">
            <div class="lab-dropzone-gen-row">
              <button
                type="button"
                class="btn btn-primary btn-xs lab-gen-btn"
                data-arena-generate="${escapeHtml(slotKey)}"
                title="${escapeHtml(genTitle)}"
              >
                <svg class="icon"><use href="#i-sparkles"></use></svg>
                <span>${escapeHtml(genLabel)}</span>
              </button>
              ${
                att
                  ? `<button
                       type="button"
                       class="btn btn-secondary btn-xs lab-gen-attach-btn"
                       data-lab-download-att="${escapeHtml(challenge.id)}"
                       title="${escapeHtml(`Descarregar ${att.filename} para anexar na IA`)}"
                     >
                       <svg class="icon"><use href="#i-paperclip"></use></svg>
                       <span>${attShort}</span>
                     </button>`
                  : ""
              }
            </div>
            <div class="lab-dropzone-actions">
              <button type="button" class="btn btn-secondary btn-xs${isAwaiting ? " is-awaiting-cta" : ""}" data-arena-paste="${escapeHtml(slotKey)}" ${conn.canWrite ? "" : "disabled"} title="Colar código HTML/Python do clipboard diretamente para esta pasta">
                <svg class="icon"><use href="#i-clipboard"></use></svg>
                <span>Colar Código</span>
              </button>
              <button type="button" class="btn btn-outline btn-xs" data-arena-import-dl="${escapeHtml(slotKey)}" ${conn.canImportDownloads ? "" : "disabled"} title="${escapeHtml(dlHint)}">
                <svg class="icon"><use href="#i-download"></use></svg>
                <span>~/Downloads</span>
              </button>
            </div>
            <div class="lab-dropzone-sub">
              <button type="button" class="bp-mini-link" data-arena-file-pick="${escapeHtml(slotKey)}" ${conn.canWrite ? "" : "disabled"}>Escolher ficheiro...</button>
              <span>·</span>
              <button type="button" class="bp-mini-link" data-lab-add-run="${escapeHtml(model.id)}" data-lab-ch="${escapeHtml(challenge.id)}" data-lab-eff="${escapeHtml(effort.id)}">Avaliar sem ficheiro</button>
            </div>
          </div>
        </div>
      </article>
    `;
  }

  const badgesHtml = [
    s.isBestScore ? '<span class="lab-win-badge is-best">MELHOR NOTA</span>' : "",
    s.isSmallest ? '<span class="lab-win-badge is-compact">COMPACTO</span>' : "",
  ]
    .filter(Boolean)
    .join("");

  let previewBodyHtml = "";
  if (isD3) {
    const scorePill = d3Result
      ? `<div class="lab-d3-card-score ${d3Result.passedCount >= 7 ? "is-high" : d3Result.passedCount >= 4 ? "is-mid" : "is-low"}">
           <strong>${d3Result.passedCount}/${d3Result.totalCount}</strong>
           <span>testes passaram ${d3Result.idempotent ? "· idempotente ✓" : ""}</span>
         </div>`
      : `<div class="lab-d3-card-score is-pending">
           <strong>Por testar</strong>
           <span>${conn.canRunD3 ? 'Clica em "Correr 8 Testes"' : "Ativa a Ponte Local para testar"}</span>
         </div>`;

    previewBodyHtml = `
      <div class="lab-d3-thumb">
        <div class="lab-d3-thumb-file">
          <svg class="icon"><use href="#i-terminal"></use></svg>
          <code>${escapeHtml(artifact.filename)}</code>
        </div>
        ${scorePill}
        <div class="lab-d3-thumb-actions">
          <button type="button" class="btn btn-primary btn-xs" data-arena-run-d3="${escapeHtml(slotKey)}" ${conn.canRunD3 ? "" : "disabled"}>
            <svg class="icon"><use href="#i-play"></use></svg>
            <span>Correr 8 Testes</span>
          </button>
          <button type="button" class="btn btn-secondary btn-xs" data-arena-open-stage="${escapeHtml(slotKey)}">
            <span>Abrir & Avaliar</span>
          </button>
        </div>
      </div>
    `;
  } else {
    previewBodyHtml = `
      <div class="lab-thumb-stage" data-arena-open-stage="${escapeHtml(slotKey)}" title="Clica para testar em ecrã inteiro e avaliar">
        <iframe
          class="lab-thumb-iframe"
          data-preview-slot="${escapeHtml(slotKey)}"
          loading="lazy"
          scrolling="no"
          sandbox="allow-scripts allow-same-origin"
          tabindex="-1"
          title="Preview ${escapeHtml(vis.name)} ${escapeHtml(effort.label)}"
        ></iframe>
        <div class="lab-thumb-overlay">
          <button type="button" class="btn btn-primary btn-xs" data-arena-open-stage="${escapeHtml(slotKey)}">
            <svg class="icon"><use href="#i-maximize"></use></svg>
            <span>Testar & Avaliar</span>
          </button>
          <div class="lab-thumb-overlay-row">
            <button type="button" class="btn btn-secondary btn-xs${isSelectedForDuel ? " is-selected-duel" : ""}" data-arena-duel-toggle="${escapeHtml(slotKey)}">
              <svg class="icon"><use href="#i-columns"></use></svg>
              <span>${isSelectedForDuel ? "No Duelo ✓" : "Comparar"}</span>
            </button>
            <button type="button" class="btn btn-secondary btn-xs" data-arena-open-tab="${escapeHtml(slotKey)}" title="Abrir em separador novo">
              <svg class="icon"><use href="#i-arrow-up-right"></use></svg>
            </button>
          </div>
        </div>
      </div>
    `;
  }

  return `
    <article class="lab-arena-card is-filled${isSelectedForDuel ? " is-duel-picked" : ""}" data-drop-slot="${escapeHtml(slotKey)}">
      <div class="lab-arena-card-head">
        <div class="lab-arena-card-meta">
          ${renderEffortBars(effort.id)}
          <span class="lab-arena-eff-name">${escapeHtml(effort.label)}</span>
          ${
            slotPlatTagHtml
              ? slotPlatTagHtml
              : `<span class="lab-arena-stack-tag">${isD3 ? "Python 3" : "HTML/CSS/JS"}</span>`
          }
        </div>
        <div class="lab-arena-card-status">
          ${
            metrics
              ? `<span class="lab-score-pill ${scoreToneClass(metrics.pct)}">${formatScore(metrics.sum)}/50</span>`
              : '<span class="lab-done-chip"><svg class="icon"><use href="#i-check"></use></svg>Pronto</span>'
          }
        </div>
      </div>

      ${previewBodyHtml}

      <div class="lab-arena-card-foot">
        <div class="lab-arena-metrics-row">
          <span class="lab-arena-filename" title="${escapeHtml(artifact.filename)}">${escapeHtml(artifact.filename)}</span>
          <span class="lab-arena-size" title="Tamanho & linhas" data-slot-metrics="${escapeHtml(slotKey)}">${formatBytesCompact(artifact.bytes)}${artifact.lines !== null && artifact.lines !== undefined ? ` · ${artifact.lines} ln` : ""}</span>
        </div>
        ${badgesHtml ? `<div class="lab-win-badges-row">${badgesHtml}</div>` : ""}
      </div>
    </article>
  `;
}

function renderArenaScoreboard(sessions, { sortBy, blindMode, blindMap, isD3 }) {
  const populated = sessions.filter((s) => s.hasContent);
  if (!populated.length) return "";

  const sorted = [...populated].sort((a, b) => {
    if (sortBy === "size") {
      return (a.artifact?.bytes ?? 999999999) - (b.artifact?.bytes ?? 999999999);
    }
    if (sortBy === "model") {
      return a.model.name.localeCompare(b.model.name, "pt");
    }
    const scoreDiff = (b.metrics?.sum ?? -1) - (a.metrics?.sum ?? -1);
    if (scoreDiff !== 0) return scoreDiff;
    const d3Diff = (b.d3Result?.passedCount ?? -1) - (a.d3Result?.passedCount ?? -1);
    if (d3Diff !== 0) return d3Diff;
    return (a.artifact?.bytes ?? 999999999) - (b.artifact?.bytes ?? 999999999);
  });

  const rowsHtml = sorted
    .map((s) => {
      const vis = renderModelVisual(s.model, { blindMode, blindMap });
      return `
        <tr>
          <td>
            <div class="lab-sb-session">
              ${renderEffortBars(s.effort.id)}
              <span class="lab-sb-eff">${escapeHtml(s.effort.label)}</span>
              ${vis.dotHtml}
              <strong>${escapeHtml(vis.name)}</strong>
            </div>
          </td>
          <td>
            ${
              s.artifact
                ? `<span class="lab-done-chip"><svg class="icon"><use href="#i-check"></use></svg>Pronto</span>`
                : '<span class="lab-slot-empty-tag">Só nota</span>'
            }
            ${s.run?.firstTryOk ? '<span class="lab-tag-chip is-ok">À 1.ª</span>' : ""}
          </td>
          <td class="mono">
            ${s.artifact ? `<span data-slot-metrics="${escapeHtml(s.slotKey)}">${formatBytesCompact(s.artifact.bytes)}${s.artifact.lines !== null && s.artifact.lines !== undefined ? ` · ${s.artifact.lines} ln` : ""}</span>` : "—"}
            ${s.isSmallest ? '<span class="lab-win-badge is-compact">COMPACTO</span>' : ""}
          </td>
          ${
            isD3
              ? `<td class="mono">${s.d3Result ? `${s.d3Result.passedCount}/${s.d3Result.totalCount}` : "—"}</td>`
              : ""
          }
          <td class="mono">
            ${
              s.metrics
                ? `<span class="lab-score-pill ${scoreToneClass(s.metrics.pct)}">${formatScore(s.metrics.sum)}/50 (${s.metrics.pct}%)</span>`
                : "—"
            }
            ${s.isBestScore ? '<span class="lab-win-badge is-best">MELHOR</span>' : ""}
          </td>
          <td class="lab-sb-actions-cell">
            ${
              s.artifact
                ? `<button type="button" class="bp-mini-link" data-arena-open-stage="${escapeHtml(s.slotKey)}">Abrir & Avaliar</button>`
                : `<button type="button" class="bp-mini-link" data-lab-add-run="${escapeHtml(s.model.id)}" data-lab-ch="${escapeHtml(s.challenge.id)}" data-lab-eff="${escapeHtml(s.effort.id)}">Avaliar</button>`
            }
          </td>
        </tr>
      `;
    })
    .join("");

  return `
    <section class="bp-panel lab-scoreboard-panel">
      <div class="bp-panel-head">
        <div>
          <span class="lab-kicker">SCOREBOARD</span>
          <h2 class="bp-section-title">
            <svg class="icon"><use href="#i-trophy"></use></svg>
            <span>Resumo, tamanho e pontuação</span>
          </h2>
        </div>
        <select id="arenaScoreboardSort" class="control-select select-sm" aria-label="Ordenar scoreboard">
          <option value="score" ${sortBy === "score" ? "selected" : ""}>Ordenar: Melhor Nota</option>
          <option value="size" ${sortBy === "size" ? "selected" : ""}>Ordenar: Mais Compacto</option>
          <option value="model" ${sortBy === "model" ? "selected" : ""}>Ordenar: Modelo (A–Z)</option>
        </select>
      </div>

      <div class="lab-sb-table-wrap">
        <table class="lab-sb-table">
          <thead>
            <tr>
              <th>Sessão</th>
              <th>Estado</th>
              <th>Tamanho</th>
              ${isD3 ? "<th>Testes D3</th>" : ""}
              <th>Nota</th>
              <th></th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
    </section>
  `;
}

/* ==================== PURE SVG RADAR CHART (v4.4 INTERACTIVE) ==================== */
function renderRadarSvg({ axes, series }) {
  const width = 390;
  const height = 340;
  const cx = width / 2;
  const cy = height / 2 + 4;
  const radius = 104;
  const n = axes.length;
  if (n < 3) return "";

  const angleFor = (i) => -Math.PI / 2 + (i * 2 * Math.PI) / n;
  const pointFor = (i, ratio) => {
    const a = angleFor(i);
    return [cx + Math.cos(a) * radius * ratio, cy + Math.sin(a) * radius * ratio];
  };

  const maxAxisVal = axes[0]?.max || 10;
  const rings = [0.2, 0.4, 0.6, 0.8, 1.0]
    .map((ratio) => {
      const pts = axes.map((_, i) => pointFor(i, ratio).map((v) => v.toFixed(1)).join(",")).join(" ");
      const tickVal = Math.round(maxAxisVal * ratio);
      const [tx, ty] = pointFor(0, ratio);
      return `
        <polygon class="lab-radar-ring" points="${pts}" />
        <text class="lab-radar-tick" x="${(tx + 5).toFixed(1)}" y="${(ty + 3).toFixed(1)}">${tickVal}</text>
      `;
    })
    .join("");

  const spokes = axes
    .map((axis, i) => {
      const [x2, y2] = pointFor(i, 1);
      const [lx, ly] = pointFor(i, 1.24);
      const anchor = Math.abs(lx - cx) < 12 ? "middle" : lx > cx ? "start" : "end";
      const shortLabel = axis.label.length > 20 ? axis.label.slice(0, 19) + "…" : axis.label;
      return `
        <line class="lab-radar-spoke" x1="${cx}" y1="${cy}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" />
        <text class="lab-radar-label" x="${lx.toFixed(1)}" y="${(ly + 3).toFixed(1)}" text-anchor="${anchor}">${escapeHtml(shortLabel)}</text>
      `;
    })
    .join("");

  const polygons = series
    .map((s) => {
      const color = sanitizeCssColor(s.color, "#38bdf8");
      const pts = axes.map((axis, i) => {
        const val = Math.max(0, Math.min(axis.max, Number(s.values[axis.id] ?? 0)));
        return { pos: pointFor(i, val / axis.max), axis, val };
      });
      const ptsStr = pts.map(({ pos: [x, y] }) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
      const dots = pts
        .map(
          ({ pos: [x, y], axis, val }) =>
            `<circle class="lab-radar-dot" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3.8" fill="${color}"><title>${escapeHtml(s.label)} · ${escapeHtml(axis.label)}: ${formatScore(val)} / ${axis.max}</title></circle>`
        )
        .join("");
      return `
        <g class="lab-radar-series" data-radar-group="${escapeHtml(s.id)}">
          <polygon points="${ptsStr}" fill="${color}" fill-opacity="0.16" stroke="${color}" stroke-width="2.2" stroke-linejoin="round" />
          ${dots}
        </g>
      `;
    })
    .join("");

  return `
    <svg class="lab-radar-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="Gráfico radar de comparação">
      ${rings}
      ${spokes}
      ${polygons}
    </svg>
  `;
}

/* ==================== TAB 1: RANKINGS ==================== */
function renderRankingsTab(lab, container) {
  const { ui, challenges, platforms, runs } = lab;
  const globalRows = buildGlobalRanking({
    providerFilter: ui.providerFilter,
    platformFilter: ui.platformFilter,
    sortBy: ui.globalSort,
  });

  const globalLeader = globalRows.find((r) => r.rank === 1) || null;
  const challengeLeaders = challenges.map((ch) => {
    const rows = buildChallengeRanking(ch.id, {
      providerFilter: ui.providerFilter,
      platformFilter: ui.platformFilter,
    });
    return { challenge: ch, leader: rows.find((r) => r.rank === 1) || null };
  });

  const kpiHtml = `
    <div class="lab-kpi-grid">
      <button type="button" class="lab-kpi-card${ui.rankingScope === "global" ? " is-active" : ""}" data-lab-scope="global">
        <div class="lab-kpi-head">
          <span class="lab-kpi-icon is-gold"><svg class="icon"><use href="#i-trophy"></use></svg></span>
          <span class="lab-kpi-label">Líder Global</span>
        </div>
        ${
          globalLeader
            ? `<div class="lab-kpi-value">
                 ${renderModelVisual(globalLeader.model).dotHtml}
                 <strong>${escapeHtml(globalLeader.model.name)}</strong>
               </div>
               <small class="lab-kpi-sub">${globalLeader.avgPct}% média · ${globalLeader.testedCount}/${globalLeader.totalChallenges} desafios</small>`
            : `<div class="lab-kpi-value"><strong>Por estrear</strong></div>
               <small class="lab-kpi-sub">${runs.length} avaliações registadas</small>`
        }
      </button>

      ${challengeLeaders
        .map(
          ({ challenge, leader }) => `
        <button type="button" class="lab-kpi-card${ui.rankingScope === challenge.id ? " is-active" : ""}" data-lab-scope="${escapeHtml(challenge.id)}">
          <div class="lab-kpi-head">
            <span class="lab-kpi-icon"><svg class="icon"><use href="${escapeHtml(challenge.icon)}"></use></svg></span>
            <span class="lab-kpi-label">${escapeHtml(challenge.code)} · ${escapeHtml(challenge.shortName)}</span>
          </div>
          ${
            leader
              ? `<div class="lab-kpi-value">
                   ${renderModelVisual(leader.model).dotHtml}
                   <strong>${escapeHtml(leader.model.name)}</strong>
                 </div>
                 <small class="lab-kpi-sub">${formatScore(leader.metrics.sum)} / 50 (${leader.metrics.pct}%)</small>`
              : `<div class="lab-kpi-value"><strong>Sem líder</strong></div>
                 <small class="lab-kpi-sub">Clica para ver ranking</small>`
          }
        </button>`
        )
        .join("")}
    </div>
  `;

  const activeScopeCh = ui.rankingScope === "global" ? null : challenges.find((c) => c.id === ui.rankingScope);
  const scopeCaptionHtml = activeScopeCh
    ? `<div class="lab-rank-scope-caption">
         <svg class="icon"><use href="${escapeHtml(activeScopeCh.icon)}"></use></svg>
         <span>${escapeHtml(activeScopeCh.code)} · ${escapeHtml(activeScopeCh.name)}</span>
       </div>`
    : `<div class="lab-rank-scope-caption">
         <svg class="icon"><use href="#i-trophy"></use></svg>
         <span>Ranking Global (${challenges.length} Desafios)</span>
       </div>`;

  const controlsHtml = `
    <div class="lab-rank-toolbar">
      ${scopeCaptionHtml}
      <div class="lab-rank-filters">
        <select id="labProviderFilter" class="control-select select-sm" aria-label="Filtrar por fornecedor">
          <option value="all" ${ui.providerFilter === "all" ? "selected" : ""}>Todos os modelos</option>
          <option value="Google" ${ui.providerFilter === "Google" ? "selected" : ""}>Google (Gemini)</option>
          <option value="Anthropic" ${ui.providerFilter === "Anthropic" ? "selected" : ""}>Anthropic (Claude)</option>
          <option value="other" ${ui.providerFilter === "other" ? "selected" : ""}>Outros</option>
        </select>
        <select id="labPlatformFilter" class="control-select select-sm" aria-label="Filtrar por plataforma">
          <option value="all" ${ui.platformFilter === "all" ? "selected" : ""}>Plataforma: Todas</option>
          ${platforms
            .map(
              (p) =>
                `<option value="${escapeHtml(p.id)}" ${ui.platformFilter === p.id ? "selected" : ""}>${escapeHtml(p.name)}</option>`
            )
            .join("")}
        </select>
        ${
          ui.rankingScope === "global"
            ? `<select id="labGlobalSort" class="control-select select-sm" aria-label="Ordenação global">
                 <option value="avg" ${ui.globalSort === "avg" ? "selected" : ""}>Ordenar: Média %</option>
                 <option value="total" ${ui.globalSort === "total" ? "selected" : ""}>Ordenar: Total /${challenges.length * 50}</option>
               </select>`
            : ""
        }
      </div>
    </div>
  `;

  let rowsHtml = "";
  if (ui.rankingScope === "global") {
    rowsHtml = globalRows.map((row) => renderGlobalModelRow(row, lab)).join("");
  } else {
    const ch = challenges.find((c) => c.id === ui.rankingScope);
    const chRows = buildChallengeRanking(ch.id, {
      providerFilter: ui.providerFilter,
      platformFilter: ui.platformFilter,
    });
    rowsHtml = chRows.map((row) => renderChallengeModelRow(row, ch, lab)).join("");
  }

  container.innerHTML = `
    ${kpiHtml}
    ${controlsHtml}
    <div class="lab-board-list">${rowsHtml || '<div class="empty-state"><strong class="empty-state-title">Nenhum modelo corresponde aos filtros.</strong></div>'}</div>
  `;
}

function renderRankMedal(rank) {
  if (!rank) return '<span class="lab-rank-num is-untested">—</span>';
  const cls = rank === 1 ? "is-gold" : rank === 2 ? "is-silver" : rank === 3 ? "is-bronze" : "";
  return `<span class="lab-rank-num ${cls}">#${rank}</span>`;
}

function renderExpandedModelPanel(model, lab) {
  const { challenges, platforms, effortLevels, runs } = lab;
  const modelRuns = runs.filter((r) => r.modelId === model.id);

  if (!modelRuns.length) {
    return `
      <div class="lab-detail-drawer">
        <div class="lab-detail-empty">
          <span>Ainda não existem avaliações guardadas para <strong>${escapeHtml(model.name)}</strong>.</span>
          <button type="button" class="btn btn-primary btn-xs" data-lab-add-run="${escapeHtml(model.id)}">
            <svg class="icon"><use href="#i-plus"></use></svg>
            <span>Registar 1.ª avaliação</span>
          </button>
        </div>
      </div>
    `;
  }

  const sections = challenges
    .map((ch) => {
      const chRuns = modelRuns.filter((r) => r.challengeId === ch.id);
      const effortItems = getEffortBreakdown(model.id, ch.id);
      const hasMultiEffort = effortItems.length > 1;

      const effortStripHtml = hasMultiEffort
        ? `
          <div class="lab-effort-strip">
            <span class="lab-effort-title">Comparação de Effort:</span>
            ${effortItems
              .map(
                (item) => `
              <span class="lab-effort-pill${item.run.isOfficial ? " is-official" : ""}">
                <i style="background:${EFFORT_COLORS[item.effort.id] || "#38bdf8"}"></i>
                <strong>${escapeHtml(item.effort.label)}</strong>
                <span>${formatScore(item.metrics.sum)}/50</span>
              </span>`
              )
              .join("")}
          </div>`
        : "";

      const runsListHtml = chRuns.length
        ? chRuns
            .map((run) => {
              const m = computeRunMetrics(run, ch);
              const plat = getPlatformMeta(platforms, run.platformId);
              const eff = getEffortLabel(effortLevels, run.effort);
              return `
                <div class="lab-run-entry${run.isOfficial ? " is-official" : ""}">
                  <div class="lab-run-entry-top">
                    <div class="lab-run-meta-tags">
                      <span class="lab-score-pill ${scoreToneClass(m.pct)}">${formatScore(m.sum)} / 50 (${m.pct}%)</span>
                      <span class="lab-tag-chip">${escapeHtml(plat.short)}</span>
                      <span class="lab-tag-chip is-effort">${escapeHtml(eff)}</span>
                      ${run.firstTryOk ? '<span class="lab-tag-chip is-ok">À 1.ª</span>' : ""}
                      ${run.isOfficial ? '<span class="lab-tag-chip is-official-badge">Oficial</span>' : ""}
                      <span class="lab-date-muted">${formatShortDate(run.createdAt)}</span>
                    </div>
                    <div class="lab-run-entry-actions">
                      ${
                        !run.isOfficial
                          ? `<button type="button" class="bp-mini-link" data-lab-set-official="${escapeHtml(run.id)}" title="Usar esta avaliação no ranking principal">Tornar oficial</button>`
                          : ""
                      }
                      <button type="button" class="card-icon-btn" data-lab-edit-run="${escapeHtml(run.id)}" title="Editar avaliação">
                        <svg class="icon"><use href="#i-edit"></use></svg>
                      </button>
                      <button type="button" class="card-icon-btn danger" data-lab-del-run="${escapeHtml(run.id)}" title="Apagar avaliação (2 cliques)">
                        <svg class="icon"><use href="#i-trash"></use></svg>
                      </button>
                    </div>
                  </div>
                  <div class="lab-cat-mini-grid">
                    ${ch.categories
                      .map(
                        (cat) => `
                      <div class="lab-cat-mini-cell">
                        <span>${escapeHtml(cat.name)}</span>
                        <strong>${formatScore(run.scores[cat.id])}</strong>
                      </div>`
                      )
                      .join("")}
                  </div>
                  ${run.notes ? `<p class="lab-run-notes">${formatInlineMarkdownHtml(run.notes)}</p>` : ""}
                </div>
              `;
            })
            .join("")
        : `<div class="lab-detail-missing">
             <span>Por testar neste desafio.</span>
             <button type="button" class="bp-mini-link" data-lab-add-run="${escapeHtml(model.id)}" data-lab-ch="${escapeHtml(ch.id)}">+ Avaliar agora</button>
           </div>`;

      return `
        <div class="lab-detail-challenge">
          <div class="lab-detail-ch-head">
            <span class="lab-detail-ch-title">
              <svg class="icon"><use href="${escapeHtml(ch.icon)}"></use></svg>
              <strong>${escapeHtml(ch.code)} · ${escapeHtml(ch.shortName)}</strong>
            </span>
            <button type="button" class="bp-mini-link" data-lab-add-run="${escapeHtml(model.id)}" data-lab-ch="${escapeHtml(ch.id)}">+ Novo teste / Effort</button>
          </div>
          ${effortStripHtml}
          <div class="lab-runs-stack">${runsListHtml}</div>
        </div>
      `;
    })
    .join("");

  return `
    <div class="lab-detail-drawer">
      <div class="lab-detail-header">
        <span class="field-hint">Histórico de testes e níveis de Effort de <strong>${escapeHtml(model.name)}</strong></span>
        <div class="lab-detail-header-actions">
          <button type="button" class="bp-mini-link" data-lab-compare-effort="${escapeHtml(model.id)}">
            <svg class="icon"><use href="#i-bar-chart"></use></svg>
            <span>Gráfico de Effort</span>
          </button>
          <button type="button" class="bp-mini-link" data-lab-edit-model="${escapeHtml(model.id)}">
            <svg class="icon"><use href="#i-edit"></use></svg>
            <span>Editar modelo</span>
          </button>
        </div>
      </div>
      <div class="lab-detail-grid">${sections}</div>
    </div>
  `;
}

function renderGlobalModelRow(row, lab) {
  const { model, rank, byChallenge, testedCount, totalChallenges, totalSum, avgPct, platformsUsed, effortsUsed } = row;
  const { challenges, platforms, effortLevels, ui } = lab;
  const isExpanded = ui.expandedModelId === model.id;
  const vis = renderModelVisual(model);

  const challengeChips = challenges
    .map((ch) => {
      const entry = byChallenge[ch.id];
      if (!entry) {
        return `<button type="button" class="lab-ch-cell is-empty" data-lab-add-run="${escapeHtml(model.id)}" data-lab-ch="${escapeHtml(ch.id)}" title="Avaliar ${escapeHtml(model.name)} em ${escapeHtml(ch.code)}">
          <span>${escapeHtml(ch.code.replace("Desafio ", "D"))}</span>
          <strong>+</strong>
        </button>`;
      }
      return `<div class="lab-ch-cell ${scoreToneClass(entry.metrics.pct)}" title="${escapeHtml(ch.name)}: ${formatScore(entry.metrics.sum)}/50">
        <span>${escapeHtml(ch.code.replace("Desafio ", "D"))}</span>
        <strong>${formatScore(entry.metrics.sum)}</strong>
      </div>`;
    })
    .join("");

  const platTags = platformsUsed
    .map((pid) => `<span class="lab-tag-chip">${escapeHtml(getPlatformMeta(platforms, pid).short)}</span>`)
    .join("");
  const effTags = effortsUsed
    .map((eid) => `<span class="lab-tag-chip is-effort">${escapeHtml(getEffortLabel(effortLevels, eid))}</span>`)
    .join("");

  return `
    <article class="lab-row-card${isExpanded ? " is-expanded" : ""}${rank === 1 ? " is-leader" : ""}">
      <div class="lab-row-main" data-lab-expand="${escapeHtml(model.id)}" role="button" tabindex="0">
        ${renderRankMedal(rank)}

        <div class="lab-model-ident">
          <div class="lab-model-title-row">
            ${vis.dotHtml}
            <strong class="lab-model-name">${escapeHtml(model.name)}</strong>
            ${model.plan ? `<span class="lab-plan-badge">${escapeHtml(model.plan)}</span>` : ""}
          </div>
          <div class="lab-model-sub-row">
            <span class="lab-provider-text">${escapeHtml(model.provider)}</span>
            ${platTags}
            ${effTags}
          </div>
        </div>

        <div class="lab-ch-cells-group" style="--lab-ch-count:${challenges.length}">${challengeChips}</div>

        <div class="lab-score-summary">
          ${
            avgPct !== null
              ? `<div class="lab-score-num-row">
                   <strong class="lab-score-pct ${scoreToneClass(avgPct)}">${avgPct}%</strong>
                   <small>${formatScore(totalSum)}/${testedCount * 50}</small>
                 </div>
                 <div class="lab-progress-track">
                   <div class="lab-progress-fill" style="width:${Math.min(100, avgPct)}%;background:${vis.color}"></div>
                 </div>`
              : `<span class="lab-untested-label">Por testar (${testedCount}/${totalChallenges})</span>`
          }
        </div>

        <div class="lab-row-actions">
          <button type="button" class="btn btn-secondary btn-xs" data-lab-add-run="${escapeHtml(model.id)}" title="Registar avaliação para ${escapeHtml(model.name)}">
            <svg class="icon"><use href="#i-plus"></use></svg>
            <span>Avaliar</span>
          </button>
          <span class="lab-expand-chevron" aria-hidden="true">
            <svg class="icon"><use href="#i-chevron-down"></use></svg>
          </span>
        </div>
      </div>
      ${isExpanded ? renderExpandedModelPanel(model, lab) : ""}
    </article>
  `;
}

function renderChallengeModelRow(row, challenge, lab) {
  const { model, rank, run, metrics, artifact, effortCount } = row;
  const { platforms, effortLevels, ui } = lab;
  const isExpanded = ui.expandedModelId === model.id;
  const vis = renderModelVisual(model);

  const plat = run ? getPlatformMeta(platforms, run.platformId) : null;
  const eff = run ? getEffortLabel(effortLevels, run.effort) : null;
  const slotKey = run ? `${challenge.id}::${model.id}::${run.effort}` : "";

  const catBarsHtml = run
    ? `<div class="lab-inline-cats">
        ${challenge.categories
          .map((cat) => {
            const val = Number(run.scores[cat.id] || 0);
            return `
              <div class="lab-inline-cat" title="${escapeHtml(cat.name)}: ${formatScore(val)} / 10">
                <div class="lab-inline-cat-top">
                  <span>${escapeHtml(cat.name)}</span>
                  <strong>${formatScore(val)}</strong>
                </div>
                <div class="lab-mini-bar">
                  <div class="lab-mini-bar-fill" style="width:${val * 10}%;background:${vis.color}"></div>
                </div>
              </div>`;
          })
          .join("")}
      </div>`
    : `<div class="lab-inline-empty">Ainda sem pontuação em ${escapeHtml(challenge.code)}.</div>`;

  return `
    <article class="lab-row-card is-challenge-row${isExpanded ? " is-expanded" : ""}${rank === 1 ? " is-leader" : ""}">
      <div class="lab-row-main" data-lab-expand="${escapeHtml(model.id)}" role="button" tabindex="0">
        ${renderRankMedal(rank)}

        <div class="lab-model-ident">
          <div class="lab-model-title-row">
            ${vis.dotHtml}
            <strong class="lab-model-name">${escapeHtml(model.name)}</strong>
            ${model.plan ? `<span class="lab-plan-badge">${escapeHtml(model.plan)}</span>` : ""}
          </div>
          <div class="lab-model-sub-row">
            ${plat ? `<span class="lab-tag-chip">${escapeHtml(plat.short)}</span>` : `<span class="lab-provider-text">${escapeHtml(model.provider)}</span>`}
            ${eff ? `<span class="lab-tag-chip is-effort">${escapeHtml(eff)}</span>` : ""}
            ${run?.firstTryOk ? '<span class="lab-tag-chip is-ok">À 1.ª</span>' : ""}
            ${effortCount > 1 ? `<span class="lab-tag-chip">+${effortCount - 1} effort</span>` : ""}
          </div>
        </div>

        ${catBarsHtml}

        <div class="lab-score-summary">
          ${
            metrics
              ? `<div class="lab-score-num-row">
                   <strong class="lab-score-pct ${scoreToneClass(metrics.pct)}">${formatScore(metrics.sum)}</strong>
                   <small>/ 50 (${metrics.pct}%)</small>
                 </div>
                 <div class="lab-progress-track">
                   <div class="lab-progress-fill" style="width:${Math.min(100, metrics.pct)}%;background:${vis.color}"></div>
                 </div>`
              : `<span class="lab-untested-label">Por testar</span>`
          }
        </div>

        <div class="lab-row-actions">
          ${
            artifact && slotKey
              ? `<button type="button" class="btn btn-outline btn-xs" data-arena-open-stage="${escapeHtml(slotKey)}" title="Abrir preview ao vivo">
                   <svg class="icon"><use href="#i-play"></use></svg>
                   <span>Preview</span>
                 </button>`
              : ""
          }
          <button type="button" class="btn btn-secondary btn-xs" data-lab-add-run="${escapeHtml(model.id)}" data-lab-ch="${escapeHtml(challenge.id)}">
            <svg class="icon"><use href="#i-plus"></use></svg>
            <span>${run ? "Novo" : "Avaliar"}</span>
          </button>
          <span class="lab-expand-chevron" aria-hidden="true">
            <svg class="icon"><use href="#i-chevron-down"></use></svg>
          </span>
        </div>
      </div>
      ${isExpanded ? renderExpandedModelPanel(model, lab) : ""}
    </article>
  `;
}

/* ==================== TAB 2: COMPARE (MODELS & EFFORT) ==================== */
function renderCompareTab(lab, container) {
  const { ui, models, challenges } = lab;
  const isEffortMode = ui.compareMode === "effort";

  const modeBarHtml = `
    <div class="lab-cmp-toolbar">
      <div class="seg-control lab-cmp-mode-seg" role="tablist">
        <button type="button" role="tab" class="seg-btn${!isEffortMode ? " active" : ""}" data-lab-cmp-mode="models">
          Modelos lado a lado
        </button>
        <button type="button" role="tab" class="seg-btn${isEffortMode ? " active" : ""}" data-lab-cmp-mode="effort">
          Níveis de Effort (mesmo modelo)
        </button>
      </div>

      ${
        !isEffortMode
          ? `<div class="lab-scope-pills">
               <button type="button" class="prompt-cat-pill${ui.compareScope === "global" ? " active" : ""}" data-lab-cmp-scope="global">Global (${challenges.length} Desafios)</button>
               ${challenges
                 .map(
                   (ch) => `
                 <button type="button" class="prompt-cat-pill${ui.compareScope === ch.id ? " active" : ""}" data-lab-cmp-scope="${escapeHtml(ch.id)}">
                   <svg class="icon"><use href="${escapeHtml(ch.icon)}"></use></svg>
                   <span>${escapeHtml(ch.code)} · ${escapeHtml(ch.shortName)}</span>
                 </button>`
                 )
                 .join("")}
             </div>`
          : `<div class="lab-rank-filters">
               <select id="labEffortModelSelect" class="control-select select-sm" aria-label="Escolher modelo">
                 ${models
                   .map(
                     (m) =>
                       `<option value="${escapeHtml(m.id)}" ${ui.compareEffortModelId === m.id ? "selected" : ""}>${escapeHtml(m.name)}${m.plan ? ` (${escapeHtml(m.plan)})` : ""}</option>`
                   )
                   .join("")}
               </select>
               <select id="labEffortChallengeSelect" class="control-select select-sm" aria-label="Escolher desafio">
                 ${challenges
                   .map(
                     (ch) =>
                       `<option value="${escapeHtml(ch.id)}" ${ui.compareEffortChallengeId === ch.id ? "selected" : ""}>${escapeHtml(ch.code)} · ${escapeHtml(ch.shortName)}</option>`
                   )
                   .join("")}
               </select>
             </div>`
      }
    </div>
  `;

  if (isEffortMode) {
    const model = models.find((m) => m.id === ui.compareEffortModelId) || models[0];
    const ch = challenges.find((c) => c.id === ui.compareEffortChallengeId) || challenges[0];
    const breakdown = model && ch ? getEffortBreakdown(model.id, ch.id) : [];

    if (!breakdown.length) {
      container.innerHTML = `
        ${modeBarHtml}
        <div class="empty-state">
          <span class="empty-state-icon"><svg class="icon"><use href="#i-bar-chart"></use></svg></span>
          <strong class="empty-state-title">Sem testes de Effort para ${escapeHtml(model?.name || "este modelo")}</strong>
          <p class="empty-state-desc">Regista 2 ou mais avaliações em níveis de Effort diferentes (ex.: Medium vs High vs Extra High) para comparar o ganho real.</p>
          <div class="empty-state-actions">
            <button type="button" class="btn btn-primary btn-sm" data-lab-add-run="${escapeHtml(model?.id || "")}" data-lab-ch="${escapeHtml(ch?.id || "")}">
              + Registar Avaliação
            </button>
          </div>
        </div>
      `;
      return;
    }

    const axes = ch.categories.map((c) => ({ id: c.id, label: c.name, max: 10 }));
    const series = breakdown.map((item) => ({
      id: item.effort.id,
      label: `${item.effort.label} (${formatScore(item.metrics.sum)}/50)`,
      color: EFFORT_COLORS[item.effort.id] || "#38bdf8",
      total: item.metrics.sum,
      pct: item.metrics.pct,
      values: item.run.scores,
    }));

    container.innerHTML = `
      ${modeBarHtml}
      ${renderComparisonCanvas({
        title: `${model.name} · ${ch.code} (${ch.shortName})`,
        axes,
        series,
      })}
    `;
    return;
  }

  const selectedIds = new Set(ui.compareModelIds || []);
  const modelPickerHtml = `
    <div class="lab-model-picker">
      <span class="field-hint">Seleciona 2 a 4 modelos para comparar:</span>
      <div class="lab-picker-pills">
        ${models
          .map((m) => {
            const active = selectedIds.has(m.id);
            const vis = renderModelVisual(m);
            return `
              <button type="button" class="lab-picker-chip${active ? " active" : ""}" data-lab-cmp-toggle="${escapeHtml(m.id)}" style="--chip-color:${vis.color}">
                ${vis.dotHtml}
                <span>${escapeHtml(m.name)}</span>
                ${m.plan ? `<small>${escapeHtml(m.plan)}</small>` : ""}
              </button>`;
          })
          .join("")}
      </div>
    </div>
  `;

  const chosenModels = models.filter((m) => selectedIds.has(m.id));
  let axes = [];
  let series = [];
  let title = "";

  if (ui.compareScope === "global") {
    title = `Comparação Global (${challenges.length} Desafios · escala 0–50)`;
    axes = challenges.map((ch) => ({ id: ch.id, label: `${ch.code} · ${ch.shortName}`, max: 50 }));
    series = chosenModels.map((m) => {
      const values = {};
      let sum = 0;
      let count = 0;
      for (const ch of challenges) {
        const run = getOfficialRun(m.id, ch.id);
        const pts = run ? computeRunMetrics(run, ch).sum : 0;
        values[ch.id] = pts;
        if (run) {
          sum += pts;
          count += 1;
        }
      }
      const pct = count ? Math.round((sum / (count * 50)) * 1000) / 10 : 0;
      return {
        id: m.id,
        label: m.name,
        subLabel: count ? `${pct}% (${formatScore(sum)}/${count * 50})` : "Por testar",
        color: m.color,
        total: sum,
        pct,
        hasData: count > 0,
        values,
      };
    });
  } else {
    const ch = challenges.find((c) => c.id === ui.compareScope) || challenges[0];
    title = `${ch.code} · ${ch.name}`;
    axes = ch.categories.map((c) => ({ id: c.id, label: c.name, max: 10 }));
    series = chosenModels.map((m) => {
      const run = getOfficialRun(m.id, ch.id);
      const metrics = run ? computeRunMetrics(run, ch) : null;
      return {
        id: m.id,
        label: m.name,
        subLabel: metrics ? `${formatScore(metrics.sum)}/50 (${metrics.pct}%)` : "Por testar",
        color: m.color,
        total: metrics ? metrics.sum : 0,
        pct: metrics ? metrics.pct : 0,
        hasData: Boolean(run),
        values: run ? run.scores : {},
      };
    });
  }

  const anyData = series.some((s) => s.hasData);

  container.innerHTML = `
    ${modeBarHtml}
    ${modelPickerHtml}
    ${
      anyData
        ? renderComparisonCanvas({ title, axes, series })
        : `<div class="empty-state">
             <span class="empty-state-icon"><svg class="icon"><use href="#i-bar-chart"></use></svg></span>
             <strong class="empty-state-title">Sem avaliações nos modelos selecionados</strong>
             <p class="empty-state-desc">Corre um dos ${challenges.length} desafios no Gemini 4 Neon, Hydrogen ou Claude e regista as notas para ver o gráfico radar e as barras comparativas em tempo real.</p>
             <div class="empty-state-actions">
               <button type="button" class="btn btn-primary btn-sm" data-lab-add-run="">+ Registar 1.ª Avaliação</button>
             </div>
           </div>`
    }
  `;
}

function renderComparisonCanvas({ title, axes, series }) {
  const legendHtml = series
    .map(
      (s) => `
      <div class="lab-legend-item" data-radar-series="${escapeHtml(s.id)}" tabindex="0" role="button" title="Passa o rato para destacar ${escapeHtml(s.label)}">
        <span class="lab-model-dot" style="background:${sanitizeCssColor(s.color, "#38bdf8")}"></span>
        <strong>${escapeHtml(s.label)}</strong>
        ${s.subLabel ? `<small>${escapeHtml(s.subLabel)}</small>` : ""}
      </div>`
    )
    .join("");

  const barsHtml = axes
    .map((axis) => {
      const vals = series.map((s) => ({
        ...s,
        val: Number(s.values?.[axis.id] ?? 0),
      }));
      const sorted = [...vals].sort((a, b) => b.val - a.val);
      const topVal = sorted[0]?.val || 0;
      const gap = sorted.length >= 2 ? Math.round((sorted[0].val - sorted[1].val) * 10) / 10 : 0;

      return `
        <div class="lab-cmp-cat-card">
          <div class="lab-cmp-cat-head">
            <strong>${escapeHtml(axis.label)}</strong>
            ${
              topVal > 0 && gap > 0
                ? `<span class="lab-delta-badge">${escapeHtml(sorted[0].label)} +${formatScore(gap)}</span>`
                : topVal > 0 && sorted.length >= 2
                  ? '<span class="lab-delta-badge is-tie">Empate</span>'
                  : ""
            }
          </div>
          <div class="lab-cmp-bars-stack">
            ${vals
              .map((item) => {
                const pct = Math.min(100, (item.val / axis.max) * 100);
                const isWinner = topVal > 0 && item.val === topVal;
                const col = sanitizeCssColor(item.color, "#38bdf8");
                return `
                  <div class="lab-cmp-bar-row${isWinner ? " is-winner" : ""}">
                    <span class="lab-cmp-bar-name">${escapeHtml(item.label)}</span>
                    <div class="lab-cmp-bar-track">
                      <div class="lab-cmp-bar-fill" style="width:${pct}%;background:${col}"></div>
                    </div>
                    <strong class="lab-cmp-bar-val">${formatScore(item.val)}</strong>
                  </div>`;
              })
              .join("")}
          </div>
        </div>
      `;
    })
    .join("");

  return `
    <div class="lab-cmp-grid">
      <section class="bp-panel lab-radar-panel">
        <div class="bp-panel-head">
          <h2 class="bp-section-title">
            <svg class="icon"><use href="#i-bar-chart"></use></svg>
            <span>${escapeHtml(title)}</span>
          </h2>
        </div>
        <div class="lab-radar-wrap">${renderRadarSvg({ axes, series })}</div>
        <div class="lab-legend-row">${legendHtml}</div>
      </section>

      <section class="bp-panel lab-bars-panel">
        <div class="bp-panel-head">
          <h2 class="bp-section-title">
            <svg class="icon"><use href="#i-sliders"></use></svg>
            <span>Detalhe por Categoria</span>
          </h2>
          <span class="field-hint">Destaque automático do vencedor em cada métrica</span>
        </div>
        <div class="lab-cmp-cats-list">${barsHtml}</div>
      </section>
    </div>
  `;
}

/* ==================== TAB 3: CHALLENGES & PROMPTS ==================== */
function renderChallengesTab(lab, tools, container) {
  const { challenges, platforms, ui } = lab;
  const openDetailsSet = new Set(ui.openDetails || []);
  const checkState = ui.checklistState || {};
  const activePlat = getPlatformMeta(platforms, ui.launchPlatformId);
  const linkedTool = tools.find((t) => t.id === activePlat.toolId) || null;

  const platformBarHtml = `
    <div class="lab-ch-topbar">
      <div class="lab-ch-topbar-copy">
        <strong>Protocolo One-Shot:</strong>
        <span>envia o prompt (+ anexo quando existir) numa conversa nova, depois cola ou importa o código diretamente na aba <strong>Arena</strong>.</span>
      </div>
      <div class="lab-ch-platform-pick">
        <label for="labLaunchPlatform">Abrir prompt em:</label>
        <select id="labLaunchPlatform" class="control-select select-sm">
          ${platforms
            .map(
              (p) =>
                `<option value="${escapeHtml(p.id)}" ${p.id === activePlat.id ? "selected" : ""}>${escapeHtml(p.name)}</option>`
            )
            .join("")}
        </select>
      </div>
    </div>
  `;

  const cardsHtml = challenges
    .map((ch) => {
      const rows = buildChallengeRanking(ch.id);
      const leader = rows.find((r) => r.rank === 1) || null;
      const testedCount = rows.filter((r) => r.run).length;

      const catsHtml = ch.categories
        .map(
          (cat, i) => `
          <div class="lab-crit-pill" title="${escapeHtml(cat.hint)}">
            <span class="lab-crit-num">${i + 1}</span>
            <strong>${escapeHtml(cat.name)}</strong>
            <small>${escapeHtml(cat.hint)}</small>
          </div>`
        )
        .join("");

      const checklistKey = `checklist:${ch.id}`;
      const checklistOpen = openDetailsSet.has(checklistKey) ? " open" : "";
      const checklistHtml =
        Array.isArray(ch.checklist) && ch.checklist.length
          ? `
          <details class="lab-details-box" data-lab-detail="${escapeHtml(checklistKey)}"${checklistOpen}>
            <summary>
              <svg class="icon"><use href="#i-shield"></use></svg>
              <span>Gabarito de Correção (${ch.checklist.length} falhas escondidas — não enviar à IA)</span>
            </summary>
            <div class="lab-checklist-body">
              ${ch.checklist
                .map((item, idx) => {
                  const ckKey = `${ch.id}:${idx}`;
                  const isChecked = checkState[ckKey] ? " checked" : "";
                  return `
                <label class="lab-check-item">
                  <input type="checkbox" data-lab-check="${escapeHtml(ckKey)}"${isChecked} />
                  <span>${escapeHtml(item)}</span>
                </label>`;
                })
                .join("")}
            </div>
          </details>`
          : "";

      return `
        <article class="lab-challenge-card">
          <div class="lab-ch-card-head">
            <div class="lab-ch-title-wrap">
              <span class="lab-ch-icon-box" aria-hidden="true">
                <svg class="icon"><use href="${escapeHtml(ch.icon)}"></use></svg>
              </span>
              <div>
                <div class="lab-ch-badge-row">
                  <span class="bp-code-tag">${escapeHtml(ch.code)}</span>
                  <span class="field-hint">${escapeHtml(ch.pillar)}</span>
                </div>
                <h2 class="lab-ch-title">${escapeHtml(ch.name)}</h2>
              </div>
            </div>

            <div class="lab-ch-leader-box">
              ${
                leader
                  ? `<span class="lab-leader-pill">
                       <svg class="icon"><use href="#i-trophy"></use></svg>
                       <span>${escapeHtml(leader.model.name)} · ${formatScore(leader.metrics.sum)}/50</span>
                     </span>`
                  : '<span class="bp-tok-chip">0 modelos avaliados</span>'
              }
              ${testedCount > 0 ? `<small class="field-hint">${testedCount} avaliado(s)</small>` : ""}
            </div>
          </div>

          <p class="lab-ch-desc">${escapeHtml(ch.description)}</p>

          <div class="lab-crit-grid">${catsHtml}</div>

          <div class="lab-ch-actions">
            ${
              linkedTool
                ? `<button type="button" class="btn btn-primary btn-sm" data-lab-copy-open="${escapeHtml(ch.id)}">
                     ${renderToolMiniLogo(linkedTool, 14, { framed: true })}
                     <span>Copiar Prompt + ${escapeHtml(activePlat.short)}</span>
                     <svg class="icon"><use href="#i-arrow-up-right"></use></svg>
                   </button>`
                : ""
            }
            <button type="button" class="btn btn-secondary btn-sm" data-lab-copy-prompt="${escapeHtml(ch.id)}">
              <svg class="icon"><use href="#i-copy"></use></svg>
              <span>Copiar Prompt</span>
            </button>
            ${
              ch.attachment
                ? `<button type="button" class="btn btn-outline btn-sm" data-lab-download-att="${escapeHtml(ch.id)}">
                     <svg class="icon"><use href="#i-paperclip"></use></svg>
                     <span>${escapeHtml(ch.attachment.label)}</span>
                   </button>`
                : `<span class="lab-no-attach-badge">
                     <svg class="icon"><use href="#i-zap"></use></svg>
                     <span>100% Procedural · Zero anexos</span>
                   </span>`
            }
            <button type="button" class="btn btn-outline btn-sm" data-lab-open-arena-ch="${escapeHtml(ch.id)}">
              <svg class="icon"><use href="#i-grid"></use></svg>
              <span>Abrir na Arena</span>
            </button>
            <button type="button" class="btn btn-outline btn-sm" data-lab-open-folder="${escapeHtml(ch.code)}" title="Abrir pasta Desafios/${escapeHtml(ch.code)}">
              <svg class="icon"><use href="#i-folder"></use></svg>
              <span>Pasta</span>
            </button>
            <button type="button" class="btn btn-outline btn-sm lab-rate-btn" data-lab-add-run="" data-lab-ch="${escapeHtml(ch.id)}">
              <svg class="icon"><use href="#i-plus"></use></svg>
              <span>Registar Nota</span>
            </button>
          </div>

          <details class="lab-details-box" data-lab-detail="prompt:${escapeHtml(ch.id)}"${openDetailsSet.has(`prompt:${ch.id}`) ? " open" : ""}>
            <summary>
              <svg class="icon"><use href="#i-file-text"></use></svg>
              <span>Ver Prompt Completo (${ch.prompt.split("\n").length} linhas)</span>
            </summary>
            <pre class="lab-prompt-pre">${escapeHtml(ch.prompt)}</pre>
          </details>

          ${checklistHtml}
        </article>
      `;
    })
    .join("");

  container.innerHTML = `
    ${platformBarHtml}
    <div class="lab-challenges-stack">${cardsHtml}</div>
  `;
  bindLogoFallbacks(container);
}

/* ==================== MAIN AI LAB ENTRYPOINT ==================== */
export function renderAiLabView({ root, titleEl, subtitleEl, tools, handlers }) {
  cleanupAiLabView();
  const lab = getLabState();
  const { ui, challenges, models, runs } = lab;
  const artifactsCount = Object.values(getLocalArtifacts()).filter((a) => a?.exists).length;

  titleEl.textContent = "AI Lab";
  subtitleEl.textContent = `Arena One-Shot · ${models.length} modelos · ${artifactsCount} builds detetados · ${runs.length} avaliações.`;

  if (!challenges.length) {
    root.innerHTML = isLabLoaded()
      ? `
        <div class="empty-state">
          <span class="empty-state-icon"><svg class="icon"><use href="#i-flask"></use></svg></span>
          <strong class="empty-state-title">AI Lab indisponível</strong>
          <p class="empty-state-desc">Verifica se o ficheiro <code>data/ailab.json</code> existe no projeto e recarrega.</p>
        </div>
      `
      : `
        <div class="empty-state">
          <span class="empty-state-icon"><svg class="icon"><use href="#i-flask"></use></svg></span>
          <strong class="empty-state-title">A carregar AI Lab...</strong>
          <p class="empty-state-desc">A preparar Arena, desafios, modelos e avaliações guardadas.</p>
        </div>
      `;
    return;
  }

  const shell = document.createElement("div");
  shell.className = "lab-shell";
  shell.innerHTML = `
    <div class="lab-top-nav">
      <div class="lab-main-tabs" role="tablist" aria-label="Secções do AI Lab">
        <button type="button" role="tab" class="lab-tab-btn${ui.tab === "arena" ? " active" : ""}" data-lab-tab="arena">
          <svg class="icon"><use href="#i-grid"></use></svg>
          <span>Arena</span>
          <span class="lab-tab-count">${artifactsCount}</span>
        </button>
        <button type="button" role="tab" class="lab-tab-btn${ui.tab === "rankings" ? " active" : ""}" data-lab-tab="rankings">
          <svg class="icon"><use href="#i-trophy"></use></svg>
          <span>Rankings</span>
          <span class="lab-tab-count">${runs.length}</span>
        </button>
        <button type="button" role="tab" class="lab-tab-btn${ui.tab === "compare" ? " active" : ""}" data-lab-tab="compare">
          <svg class="icon"><use href="#i-bar-chart"></use></svg>
          <span>Comparar</span>
        </button>
        <button type="button" role="tab" class="lab-tab-btn${ui.tab === "challenges" ? " active" : ""}" data-lab-tab="challenges">
          <svg class="icon"><use href="#i-flask"></use></svg>
          <span>Os ${challenges.length} Desafios</span>
          <span class="lab-tab-count">${challenges.length}</span>
        </button>
      </div>

      ${
        ui.tab === "arena"
          ? `<div class="lab-top-actions">
               <select id="arenaChallengeSelect" class="ac-select is-sm" aria-label="Selecionar desafio da Arena">
                 ${challenges
                   .map(
                     (ch) =>
                       `<option value="${escapeHtml(ch.id)}" ${ch.id === (ui.arenaChallengeId || challenges[0]?.id) ? "selected" : ""}>${escapeHtml(ch.code)} · ${escapeHtml(ch.shortName)}</option>`
                   )
                   .join("")}
               </select>
               <button type="button" class="ac-btn is-sm is-secondary${ui.blindMode ? " is-blind-active" : ""}" id="arenaBlindToggleBtn" title="Esconde nomes e logos dos modelos para avaliação sem viés">
                 <svg class="icon"><use href="${ui.blindMode ? "#i-eye" : "#i-eye-off"}"></use></svg>
                 <span>${ui.blindMode ? "Revelar Modelos" : "Modo Cego"}</span>
               </button>
               <button type="button" class="ac-btn is-sm is-secondary" id="arenaScanBtn" title="Re-analisar pastas em Desafios/">
                 <svg class="icon"><use href="#i-refresh"></use></svg>
                 <span>Atualizar</span>
               </button>
             </div>`
          : ""
      }
    </div>

    <input type="file" id="labSlotFileInput" accept=".html,.htm,.py,text/html,text/x-python" hidden />
    <div class="lab-tab-body" id="labTabBody"></div>
  `;

  // Topbar Global Contextual (#topbarLabActions)
  const topbarLabSlot = ensureTopbarLabSlot();
  const connNow = getArenaConnectionInfo();
  if (topbarLabSlot) {
    topbarLabSlot.classList.remove("hidden");
    topbarLabSlot.innerHTML = `
      ${renderConnectionBadge(connNow)}
      <button type="button" class="ac-btn is-sm is-secondary" id="labOpenDesafiosBtn" title="Abrir pasta local Desafios no Dolphin">
        <svg class="icon"><use href="#i-folder"></use></svg>
        <span>Pasta Desafios</span>
      </button>
      <button type="button" class="ac-btn is-sm is-primary" id="labNewRunBtn">
        <svg class="icon"><use href="#i-plus"></use></svg>
        <span>Avaliar</span>
      </button>
      <button type="button" class="ac-btn is-sm is-secondary" id="labNewModelBtn">
        <svg class="icon"><use href="#i-cpu"></use></svg>
        <span>+ Modelo</span>
      </button>
      <button type="button" class="icon-btn" id="labExportBtn" title="Exportar dados do AI Lab (.json)" aria-label="Exportar AI Lab">
        <svg class="icon"><use href="#i-download"></use></svg>
      </button>
      <button type="button" class="icon-btn" id="labImportBtn" title="Importar dados do AI Lab (.json)" aria-label="Importar AI Lab">
        <svg class="icon"><use href="#i-upload"></use></svg>
      </button>
    `;
  }

  root.appendChild(shell);
  const bodyEl = shell.querySelector("#labTabBody");
  const slotFileInput = shell.querySelector("#labSlotFileInput");
  let pendingFileSlotKey = "";

  if (ui.tab === "arena") renderArenaTab(lab, bodyEl);
  else if (ui.tab === "rankings") renderRankingsTab(lab, bodyEl);
  else if (ui.tab === "compare") renderCompareTab(lab, bodyEl);
  else renderChallengesTab(lab, tools, bodyEl);
  bindInlineImgFallbacks(bodyEl);

  // Top-level controls (Tabs + Arena Line 1 + Topbar Right Slot)
  shell.querySelectorAll("[data-lab-tab]").forEach((btn) => {
    btn.addEventListener("click", () => updateLabUi({ tab: btn.dataset.labTab }));
  });
  shell.querySelector("#arenaChallengeSelect")?.addEventListener("change", (e) => {
    updateLabUi({ arenaChallengeId: e.target.value, arenaCompareSlots: [] });
  });
  shell.querySelector("#arenaBlindToggleBtn")?.addEventListener("click", () => {
    toggleBlindMode();
    handlers.onToast(
      getLabState().ui.blindMode
        ? "Modo Cego ativo: modelos mascarados para avaliação imparcial."
        : "Modelos revelados!"
    );
  });
  shell.querySelector("#arenaScanBtn")?.addEventListener("click", async (ev) => {
    const btn = ev.currentTarget;
    const icon = btn.querySelector("svg");
    btn.disabled = true;
    icon?.classList.add("is-spinning");
    try {
      const res = await scanLocalArtifacts();
      if (res) {
        handlers.onToast(
          res.mode === "fs-api"
            ? "Pasta Desafios atualizada via Chrome."
            : "Ponte Local sincronizada com Desafios/ e ~/Downloads."
        );
      } else {
        handlers.onToast(
          'Ponte Local não detetada em 127.0.0.1:8090. Usa "Ligar Pasta Desafios" ou corre python3 manage.py install-bridge.',
          "warn"
        );
      }
    } finally {
      btn.disabled = false;
      icon?.classList.remove("is-spinning");
    }
  });

  topbarLabSlot?.querySelector("#arenaDisconnectFolderBtn")?.addEventListener("click", async () => {
    await disconnectLocalFolder();
    handlers.onToast("Pasta Chrome desligada.");
  });
  topbarLabSlot?.querySelector("#labOpenDesafiosBtn")?.addEventListener("click", () => handlers.onOpenDesafiosFolder(""));
  topbarLabSlot?.querySelector("#labNewRunBtn")?.addEventListener("click", () => handlers.onOpenRunModal({}));
  topbarLabSlot?.querySelector("#labNewModelBtn")?.addEventListener("click", () => handlers.onOpenModelModal(null));
  topbarLabSlot?.querySelector("#labExportBtn")?.addEventListener("click", handlers.onExportLab);
  topbarLabSlot?.querySelector("#labImportBtn")?.addEventListener("click", handlers.onImportLab);

  // Hidden file picker for empty Arena slots
  slotFileInput.addEventListener("change", async () => {
    const file = slotFileInput.files?.[0];
    if (!file || !pendingFileSlotKey) return;
    const { challengeId, modelId, effortId } = parseSlotKey(pendingFileSlotKey);
    try {
      const content = await file.text();
      await saveLocalArtifact({
        mode: "upload",
        challengeId,
        modelId,
        effortId,
        filename: file.name,
        content,
      });
      if (pendingGenSlotKey === pendingFileSlotKey) pendingGenSlotKey = "";
      handlers.onToast(`Ficheiro "${file.name}" guardado na Arena!`);
    } catch (err) {
      handlers.onToast(err.message || "Falha ao carregar ficheiro.", "error");
    } finally {
      slotFileInput.value = "";
      pendingFileSlotKey = "";
    }
  });

  // Drag & Drop directly onto Arena cards
  bodyEl.addEventListener("dragover", (e) => {
    const card = e.target.closest("[data-drop-slot]");
    if (!card) return;
    e.preventDefault();
    card.classList.add("is-drag-over");
  });

  bodyEl.addEventListener("dragleave", (e) => {
    const card = e.target.closest("[data-drop-slot]");
    if (card && !card.contains(e.relatedTarget)) {
      card.classList.remove("is-drag-over");
    }
  });

  bodyEl.addEventListener("drop", async (e) => {
    const card = e.target.closest("[data-drop-slot]");
    if (!card) return;
    e.preventDefault();
    card.classList.remove("is-drag-over");
    const file = e.dataTransfer?.files?.[0];
    if (!file) return;
    const { challengeId, modelId, effortId } = parseSlotKey(card.dataset.dropSlot);
    try {
      const content = await file.text();
      await saveLocalArtifact({
        mode: "upload",
        challengeId,
        modelId,
        effortId,
        filename: file.name,
        content,
      });
      if (pendingGenSlotKey === card.dataset.dropSlot) pendingGenSlotKey = "";
      handlers.onToast(`"${file.name}" gravado diretamente no slot!`);
    } catch (err) {
      handlers.onToast(err.message || "Erro ao gravar ficheiro largado.", "error");
    }
  });

  // Click delegation inside tab body
  bodyEl.addEventListener("click", async (e) => {
    // Connection controls (Chrome FS API & Bridge retry)
    if (e.target.closest("#arenaConnectFolderBtn") || e.target.closest("#arenaPickNewFolderBtn")) {
      const forceNew = Boolean(e.target.closest("#arenaPickNewFolderBtn"));
      try {
        const res = await connectLocalFolderViaChrome({ forceNewPicker: forceNew });
        handlers.onToast(`Pasta "${res.folderName}" ligada (${res.count} builds detetados)!`);
      } catch (err) {
        if (err?.name !== "AbortError") {
          handlers.onToast(err.message || "Falha ao ligar pasta local.", "error");
        }
      }
      return;
    }

    if (e.target.closest("#arenaDisconnectFolderBtn")) {
      await disconnectLocalFolder();
      handlers.onToast("Pasta Chrome desligada.");
      return;
    }

    if (e.target.closest("#arenaRetryBridgeBtn") || e.target.closest("#arenaScanBtn")) {
      const res = await scanLocalArtifacts();
      if (res) {
        handlers.onToast(
          res.mode === "fs-api"
            ? "Pasta Desafios atualizada via Chrome."
            : "Ponte Local sincronizada com Desafios/ e ~/Downloads."
        );
      } else {
        handlers.onToast(
          'Ponte Local não detetada em 127.0.0.1:8090. Usa "Ligar Pasta Desafios" ou corre python3 manage.py install-bridge.',
          "warn"
        );
      }
      return;
    }

    // Arena controls
    const arenaChBtn = e.target.closest("[data-arena-ch]");
    if (arenaChBtn) {
      updateLabUi({ arenaChallengeId: arenaChBtn.dataset.arenaCh, arenaCompareSlots: [] });
      return;
    }

    const arenaEffBtn = e.target.closest("[data-arena-eff]");
    if (arenaEffBtn) {
      updateLabUi({ arenaEffortFilter: arenaEffBtn.dataset.arenaEff });
      return;
    }

    if (e.target.closest("#arenaBlindToggleBtn")) {
      toggleBlindMode();
      handlers.onToast(
        getLabState().ui.blindMode
          ? "Modo Cego ativo: modelos mascarados para avaliação imparcial."
          : "Modelos revelados!"
      );
      return;
    }

    if (e.target.closest("#arenaLaunchDuelBtn")) {
      const slots = getLabState().ui.arenaCompareSlots || [];
      if (slots.length === 2) {
        openArenaDuelModal({
          slotA: parseSlotKey(slots[0]),
          slotB: parseSlotKey(slots[1]),
          onToast: handlers.onToast,
        });
      }
      return;
    }

    if (e.target.closest("#arenaClearDuelBtn")) {
      updateLabUi({ arenaCompareSlots: [] });
      return;
    }

    const duelToggleBtn = e.target.closest("[data-arena-duel-toggle]");
    if (duelToggleBtn) {
      e.stopPropagation();
      toggleArenaCompareSlot(duelToggleBtn.dataset.arenaDuelToggle);
      return;
    }

    const openTabBtn = e.target.closest("[data-arena-open-tab]");
    if (openTabBtn) {
      e.stopPropagation();
      const { challengeId, modelId, effortId } = parseSlotKey(openTabBtn.dataset.arenaOpenTab);
      const targetUrl =
        getArtifactExternalUrl(challengeId, modelId, effortId) ||
        (await resolveArtifactPreviewUrl(challengeId, modelId, effortId));
      if (targetUrl) window.open(targetUrl, "_blank", "noopener,noreferrer");
      return;
    }

    const openStageBtn = e.target.closest("[data-arena-open-stage]");
    if (openStageBtn) {
      e.stopPropagation();
      const slot = parseSlotKey(openStageBtn.dataset.arenaOpenStage);
      openArenaStageModal({ ...slot, onToast: handlers.onToast });
      return;
    }

    const genBtn = e.target.closest("[data-arena-generate]");
    if (genBtn) {
      e.stopPropagation();
      const slotKey = genBtn.dataset.arenaGenerate;
      const { challengeId, modelId, effortId } = parseSlotKey(slotKey);
      const st = getLabState();
      const ch = st.challenges.find((c) => c.id === challengeId);
      const mdl = st.models.find((m) => m.id === modelId);
      const eff = st.effortLevels.find((lv) => lv.id === effortId) || { id: effortId, label: effortId };
      if (!ch || !mdl) return;

      pendingGenSlotKey = slotKey;
      // Atualiza visualmente os cartões vazios in-place sem recarregar thumbnails
      bodyEl.querySelectorAll(".lab-arena-card.is-empty-slot").forEach((card) => {
        const isTarget = card.dataset.dropSlot === slotKey;
        card.classList.toggle("is-awaiting-build", isTarget);
        const statusWrap = card.querySelector(".lab-slot-head-status");
        if (statusWrap) {
          if (isTarget) {
            statusWrap.innerHTML = `<button type="button" class="lab-awaiting-pill" data-arena-cancel-await="${escapeHtml(slotKey)}" title="A aguardar código (Ctrl+V cola aqui) · Clica para cancelar"><span class="lab-awaiting-dot" aria-hidden="true"></span><span>A gerar…</span></button>`;
          } else if (statusWrap.querySelector(".lab-awaiting-pill")) {
            statusWrap.innerHTML = '<span class="lab-slot-empty-tag">Vazio</span>';
          }
        }
        const idleIcon = card.querySelector(".lab-dropzone-plus use");
        if (idleIcon) idleIcon.setAttribute("href", isTarget ? "#i-clipboard" : "#i-plus");
        const idleCopy = card.querySelector(".lab-dropzone-copy");
        if (idleCopy) {
          idleCopy.innerHTML = isTarget
            ? "Pronto para colar <kbd>Ctrl+V</kbd>"
            : `Arrastar ou Colar <code>${ch.id === "d3-forensics" ? ".py" : ".html"}</code>`;
        }
        card.querySelector("[data-arena-paste]")?.classList.toggle("is-awaiting-cta", isTarget);
      });

      const { platform, tool } = resolveToolForModel(mdl, st.platforms, tools, effortId);
      if (handlers.onGenerateSlot) {
        await handlers.onGenerateSlot({ challenge: ch, model: mdl, effort: eff, platform, tool });
      } else if (handlers.onCopyAndOpen) {
        await handlers.onCopyAndOpen(ch.prompt, tool, ch.code);
      }
      return;
    }

    const cancelAwaitBtn = e.target.closest("[data-arena-cancel-await]");
    if (cancelAwaitBtn) {
      e.stopPropagation();
      const slotKey = cancelAwaitBtn.dataset.arenaCancelAwait;
      if (pendingGenSlotKey === slotKey) pendingGenSlotKey = "";
      const card = cancelAwaitBtn.closest(".lab-arena-card.is-empty-slot");
      if (card) {
        const { challengeId } = parseSlotKey(slotKey);
        card.classList.remove("is-awaiting-build");
        const statusWrap = card.querySelector(".lab-slot-head-status");
        if (statusWrap) statusWrap.innerHTML = '<span class="lab-slot-empty-tag">Vazio</span>';
        const idleIcon = card.querySelector(".lab-dropzone-plus use");
        if (idleIcon) idleIcon.setAttribute("href", "#i-plus");
        const idleCopy = card.querySelector(".lab-dropzone-copy");
        if (idleCopy) {
          idleCopy.innerHTML = `Arrastar ou Colar <code>${challengeId === "d3-forensics" ? ".py" : ".html"}</code>`;
        }
        card.querySelector("[data-arena-paste]")?.classList.remove("is-awaiting-cta");
      }
      return;
    }

    const pasteBtn = e.target.closest("[data-arena-paste]");
    if (pasteBtn) {
      e.stopPropagation();
      const slotKey = pasteBtn.dataset.arenaPaste;
      const { challengeId, modelId, effortId } = parseSlotKey(slotKey);
      try {
        const clipText = await navigator.clipboard.readText();
        if (!clipText || !clipText.trim()) {
          handlers.onToast("Clipboard vazio. Copia primeiro o código HTML/Python gerado pela IA.", "warn");
          return;
        }
        if (isClipboardStillChallengePrompt(clipText, challengeId)) {
          handlers.onToast("O clipboard ainda tem o prompt do desafio — copia primeiro o código gerado pela IA.", "warn");
          return;
        }
        const res = await saveLocalArtifact({
          mode: "paste",
          challengeId,
          modelId,
          effortId,
          content: clipText,
        });
        if (pendingGenSlotKey === slotKey) pendingGenSlotKey = "";
        handlers.onToast(`Código guardado como ${res.savedAs} (${formatBytesCompact(res.bytes)})!`);
      } catch (err) {
        handlers.onToast(err.message || "Falha ao ler clipboard ou gravar ficheiro.", "error");
      }
      return;
    }

    const importDlBtn = e.target.closest("[data-arena-import-dl]");
    if (importDlBtn) {
      e.stopPropagation();
      const slotKey = importDlBtn.dataset.arenaImportDl;
      const { challengeId, modelId, effortId } = parseSlotKey(slotKey);
      try {
        const res = await saveLocalArtifact({
          mode: "import-download",
          challengeId,
          modelId,
          effortId,
        });
        if (pendingGenSlotKey === slotKey) pendingGenSlotKey = "";
        handlers.onToast(`Importado "${res.importedFrom}" -> ${res.savedAs}!`);
      } catch (err) {
        handlers.onToast(err.message || "Nenhum ficheiro recente em ~/Downloads.", "warn");
      }
      return;
    }

    const filePickBtn = e.target.closest("[data-arena-file-pick]");
    if (filePickBtn) {
      e.stopPropagation();
      pendingFileSlotKey = filePickBtn.dataset.arenaFilePick;
      slotFileInput.click();
      return;
    }

    const runD3Btn = e.target.closest("[data-arena-run-d3]");
    if (runD3Btn) {
      e.stopPropagation();
      const { modelId, effortId } = parseSlotKey(runD3Btn.dataset.arenaRunD3);
      runD3Btn.disabled = true;
      runD3Btn.innerHTML = '<svg class="icon is-spinning"><use href="#i-refresh"></use></svg><span>A testar...</span>';
      try {
        const res = await runDesafio3Tests(modelId, effortId);
        handlers.onToast(`Desafio 3: ${res.passedCount}/${res.totalCount} testes passaram!`);
      } catch (err) {
        handlers.onToast(err.message || "Erro ao correr testes Forensics.", "error");
        runD3Btn.disabled = false;
      }
      return;
    }

    const openArenaChBtn = e.target.closest("[data-lab-open-arena-ch]");
    if (openArenaChBtn) {
      updateLabUi({ tab: "arena", arenaChallengeId: openArenaChBtn.dataset.labOpenArenaCh });
      return;
    }

    // Rankings & General controls
    const scopeBtn = e.target.closest("[data-lab-scope]");
    if (scopeBtn) {
      updateLabUi({ rankingScope: scopeBtn.dataset.labScope });
      return;
    }

    const addRunBtn = e.target.closest("[data-lab-add-run]");
    if (addRunBtn) {
      e.stopPropagation();
      handlers.onOpenRunModal({
        modelId: addRunBtn.dataset.labAddRun || undefined,
        challengeId:
          addRunBtn.dataset.labCh || (ui.rankingScope !== "global" ? ui.rankingScope : undefined),
        effortId: addRunBtn.dataset.labEff || undefined,
      });
      return;
    }

    const editRunBtn = e.target.closest("[data-lab-edit-run]");
    if (editRunBtn) {
      e.stopPropagation();
      const run = getLabState().runs.find((r) => r.id === editRunBtn.dataset.labEditRun);
      if (run) handlers.onOpenRunModal({ run });
      return;
    }

    const delRunBtn = e.target.closest("[data-lab-del-run]");
    if (delRunBtn) {
      e.stopPropagation();
      if (delRunBtn.dataset.confirming === "1") {
        deleteLabRun(delRunBtn.dataset.labDelRun);
        handlers.onToast("Avaliação removida.");
        return;
      }
      delRunBtn.dataset.confirming = "1";
      delRunBtn.classList.add("is-confirming");
      delRunBtn.innerHTML = '<svg class="icon"><use href="#i-check"></use></svg>';
      delRunBtn.title = "Clica novamente para confirmar remoção";
      setTimeout(() => {
        if (delRunBtn.isConnected) {
          delRunBtn.dataset.confirming = "0";
          delRunBtn.classList.remove("is-confirming");
          delRunBtn.innerHTML = '<svg class="icon"><use href="#i-trash"></use></svg>';
          delRunBtn.title = "Apagar avaliação (2 cliques)";
        }
      }, 2600);
      return;
    }

    const officialBtn = e.target.closest("[data-lab-set-official]");
    if (officialBtn) {
      e.stopPropagation();
      setRunOfficial(officialBtn.dataset.labSetOfficial);
      handlers.onToast("Avaliação definida como Oficial no ranking.");
      return;
    }

    const editModelBtn = e.target.closest("[data-lab-edit-model]");
    if (editModelBtn) {
      e.stopPropagation();
      const model = getLabState().models.find((m) => m.id === editModelBtn.dataset.labEditModel);
      if (model) handlers.onOpenModelModal(model);
      return;
    }

    const cmpEffortBtn = e.target.closest("[data-lab-compare-effort]");
    if (cmpEffortBtn) {
      e.stopPropagation();
      updateLabUi({
        tab: "compare",
        compareMode: "effort",
        compareEffortModelId: cmpEffortBtn.dataset.labCompareEffort,
      });
      return;
    }

    const expandRow = e.target.closest("[data-lab-expand]");
    if (expandRow) {
      const mid = expandRow.dataset.labExpand;
      updateLabUi({ expandedModelId: getLabState().ui.expandedModelId === mid ? null : mid });
      return;
    }

    const cmpModeBtn = e.target.closest("[data-lab-cmp-mode]");
    if (cmpModeBtn) {
      updateLabUi({ compareMode: cmpModeBtn.dataset.labCmpMode });
      return;
    }

    const cmpScopeBtn = e.target.closest("[data-lab-cmp-scope]");
    if (cmpScopeBtn) {
      updateLabUi({ compareScope: cmpScopeBtn.dataset.labCmpScope });
      return;
    }

    const cmpToggleBtn = e.target.closest("[data-lab-cmp-toggle]");
    if (cmpToggleBtn) {
      toggleCompareModel(cmpToggleBtn.dataset.labCmpToggle);
      return;
    }

    const copyPromptBtn = e.target.closest("[data-lab-copy-prompt]");
    if (copyPromptBtn) {
      const ch = getLabState().challenges.find((c) => c.id === copyPromptBtn.dataset.labCopyPrompt);
      if (ch) {
        await handlers.onCopyText(ch.prompt, `Prompt do ${ch.code} (${ch.shortName}) copiado.`);
      }
      return;
    }

    const openFolderBtn = e.target.closest("[data-lab-open-folder]");
    if (openFolderBtn) {
      await handlers.onOpenDesafiosFolder(openFolderBtn.dataset.labOpenFolder || "");
      return;
    }

    const downloadAttBtn = e.target.closest("[data-lab-download-att]");
    if (downloadAttBtn) {
      await handlers.onDownloadAttachment(downloadAttBtn.dataset.labDownloadAtt);
      return;
    }

    const copyOpenBtn = e.target.closest("[data-lab-copy-open]");
    if (copyOpenBtn) {
      const st = getLabState();
      const ch = st.challenges.find((c) => c.id === copyOpenBtn.dataset.labCopyOpen);
      const plat = getPlatformMeta(st.platforms, st.ui.launchPlatformId);
      const tool = tools.find((t) => t.id === plat.toolId);
      if (ch && tool) {
        await handlers.onCopyAndOpen(ch.prompt, tool, ch.code);
      }
    }
  });

  // Colagem rápida global (Ctrl+V) diretamente para o slot marcado por "Gerar"
  if (ui.tab === "arena") {
    activeArenaPasteHandler = async (e) => {
      if (!pendingGenSlotKey) return;
      if (isArenaStageOpen() || document.querySelector(".modal-backdrop:not(.hidden)")) return;
      const tag = document.activeElement?.tagName;
      if (
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        document.activeElement?.isContentEditable
      ) {
        return;
      }
      const st = getLabState();
      const { challengeId, modelId, effortId } = parseSlotKey(pendingGenSlotKey);
      if (challengeId !== st.ui.arenaChallengeId) return;
      if (!getArenaConnectionInfo().canWrite) return;

      const pasted = e.clipboardData?.getData("text/plain") || "";
      if (!pasted.trim()) return;
      e.preventDefault();

      if (isClipboardStillChallengePrompt(pasted, challengeId)) {
        handlers.onToast("O clipboard ainda tem o prompt do desafio — copia primeiro o código gerado pela IA.", "warn");
        return;
      }

      try {
        const res = await saveLocalArtifact({
          mode: "paste",
          challengeId,
          modelId,
          effortId,
          content: pasted,
        });
        pendingGenSlotKey = "";
        const mdl = st.models.find((m) => m.id === modelId);
        const eff = getEffortLabel(st.effortLevels, effortId);
        const targetLabel = st.ui.blindMode ? eff : `${mdl?.name || modelId} (${eff})`;
        handlers.onToast(`Colado em ${targetLabel} → ${res.savedAs} (${formatBytesCompact(res.bytes)})!`);
      } catch (err) {
        handlers.onToast(err.message || "Falha ao gravar código colado.", "error");
      }
    };
    window.addEventListener("paste", activeArenaPasteHandler);
  }

  // Keyboard accessibility on expandable rows
  bodyEl.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    const expandRow = e.target.closest("[data-lab-expand]");
    if (expandRow && e.target === expandRow) {
      e.preventDefault();
      const mid = expandRow.dataset.labExpand;
      updateLabUi({ expandedModelId: getLabState().ui.expandedModelId === mid ? null : mid });
    }
  });

  // Persist open <details>
  bodyEl.addEventListener(
    "toggle",
    (e) => {
      const det = e.target;
      if (det instanceof HTMLDetailsElement && det.dataset.labDetail) {
        setLabDetailOpen(det.dataset.labDetail, det.open);
      }
    },
    true
  );

  // Interactive Radar SVG series spotlight on legend hover/focus
  const setRadarHighlight = (seriesId) => {
    const panel = bodyEl.querySelector(".lab-radar-panel");
    if (!panel) return;
    let highlightedGroup = null;
    panel.querySelectorAll("[data-radar-group]").forEach((g) => {
      const match = Boolean(seriesId) && g.dataset.radarGroup === seriesId;
      g.classList.toggle("is-highlighted", match);
      g.classList.toggle("is-dimmed", Boolean(seriesId) && !match);
      if (match) highlightedGroup = g;
    });
    if (highlightedGroup && highlightedGroup.parentNode) {
      highlightedGroup.parentNode.appendChild(highlightedGroup);
    }
    panel.querySelectorAll("[data-radar-series]").forEach((item) => {
      const match = Boolean(seriesId) && item.dataset.radarSeries === seriesId;
      item.classList.toggle("is-active", match);
      item.classList.toggle("is-dimmed", Boolean(seriesId) && !match);
    });
  };
  bodyEl.addEventListener("pointerover", (e) => {
    const leg = e.target.closest("[data-radar-series]");
    if (leg) setRadarHighlight(leg.dataset.radarSeries);
  });
  bodyEl.addEventListener("pointerout", (e) => {
    const leg = e.target.closest("[data-radar-series]");
    if (leg && !leg.contains(e.relatedTarget)) setRadarHighlight("");
  });
  bodyEl.addEventListener("focusin", (e) => {
    const leg = e.target.closest("[data-radar-series]");
    if (leg) setRadarHighlight(leg.dataset.radarSeries);
  });
  bodyEl.addEventListener("focusout", (e) => {
    const leg = e.target.closest("[data-radar-series]");
    if (leg) setRadarHighlight("");
  });

  // Selects & checkboxes
  bodyEl.addEventListener("change", (e) => {
    const checkKey = e.target?.dataset?.labCheck;
    if (checkKey) {
      setLabChecklistItem(checkKey, e.target.checked);
      return;
    }
    const id = e.target.id;
    if (id === "arenaProviderFilter") updateLabUi({ arenaProviderFilter: e.target.value });
    else if (id === "arenaOnlyFilesToggle") updateLabUi({ arenaOnlyWithFiles: e.target.checked });
    else if (id === "arenaScoreboardSort") updateLabUi({ arenaScoreboardSort: e.target.value });
    else if (id === "labProviderFilter") updateLabUi({ providerFilter: e.target.value });
    else if (id === "labPlatformFilter") updateLabUi({ platformFilter: e.target.value });
    else if (id === "labGlobalSort") updateLabUi({ globalSort: e.target.value });
    else if (id === "labEffortModelSelect") updateLabUi({ compareEffortModelId: e.target.value });
    else if (id === "labEffortChallengeSelect") updateLabUi({ compareEffortChallengeId: e.target.value });
    else if (id === "labLaunchPlatform") updateLabUi({ launchPlatformId: e.target.value });
  });
}
