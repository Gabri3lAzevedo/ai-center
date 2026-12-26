/**
 * AI Lab — Motor de Benchmarks & Arena (v4.14):
 * - Ligação Híbrida para GitHub Pages & Localhost:
 *   1. Ponte Local Automática (127.0.0.1:8090 via systemd --user) — zero cliques no GitHub Pages!
 *   2. Fallback Nativo Chrome (File System Access API + IndexedDB) — lê/grava Desafios/ sem servidor.
 * - Matriz Modelo × Effort com previews ao vivo (Blob URL seguro em HTTPS + JSON shim D1),
 *   ingestão 1-clique, Modo Cego, Duelo 50/50, Scoreboard e Auto-Runner de 8 testes do Desafio 3.
 */

import { slugify, sanitizeCssColor, isSafeAssetPath, generateUniqueId } from "./utils.js";
import {
  hasFileSystemAccessSupport,
  saveDirectoryHandle,
  loadSavedDirectoryHandle,
  clearSavedDirectoryHandle,
  queryHandlePermission,
  requestHandlePermission,
  scanDirectoryHandle,
  writeSlotFileViaHandle,
  deleteSlotFileViaHandle,
  readSlotFileText,
  buildPreviewBlobUrl,
  revokeAllPreviewUrls,
} from "./localFsBridge.js";

const LAB_STORAGE_KEY = "ai_center_ailab_v1";
const LAB_BASE_STORAGE_KEY = "ai_center_ailab_base_v1";
const LAB_BACKUP_KEY = "ai_center_ailab_v1_backup";
const FETCH_TIMEOUT_MS = 5000;
const BRIDGE_CANDIDATE_BASES = ["http://127.0.0.1:8090"];

const EFFORT_RANK = { low: 1, medium: 2, high: 3, "extra-high": 4 };
const DEFAULT_DESAFIOS_DIR = "/home/gabriel/OneDrive/!Iscte Sintra/zExtra e Projetos (uni)/AI Center/Desafios/";
const LEGACY_MODEL_NAMES = {
  neon: { old: "Neon", next: "Gemini 4 Neon" },
  hydrogen: { old: "Hydrogen", next: "Gemini 4 Hydrogen" },
  carbon: { old: "Carbon", next: "Gemini 4 Carbon" },
  "claude-sonnet-55": { old: "Sonnet 5.5", next: "Claude Sonnet 5.5" },
  "claude-opus-55": { old: "Opus 5.5", next: "Claude Opus 5.5" },
  "claude-haiku-55": { old: "Haiku 5.5", next: "Claude Haiku 5.5" },
};

function inferModelLogo(name = "", provider = "") {
  const txt = `${provider} ${name}`.toLowerCase();
  if (txt.includes("gemini") || txt.includes("google") || txt.includes("neon") || txt.includes("hydrogen") || txt.includes("carbon")) {
    return "assets/logos/gemini.png";
  }
  if (txt.includes("claude") || txt.includes("anthropic") || txt.includes("opus") || txt.includes("sonnet") || txt.includes("haiku")) {
    return "assets/logos/claude.png";
  }
  if (txt.includes("gpt") || txt.includes("openai") || txt.includes("chatgpt")) {
    return "assets/logos/chatgpt.png";
  }
  if (txt.includes("deepseek")) return "assets/logos/deepseek.png";
  if (txt.includes("grok") || txt.includes("xai")) return "assets/logos/grok.png";
  return "";
}

export function isLocalArenaOrigin() {
  if (typeof window === "undefined") return false;
  const host = window.location.hostname.toLowerCase();
  return host === "127.0.0.1" || host === "localhost" || host === "::1" || host.endsWith(".ts.net");
}

export function makeSlotKey(challengeId, modelId, effortId) {
  return `${challengeId}::${modelId}::${effortId}`;
}

export function parseSlotKey(key) {
  const [challengeId = "", modelId = "", effortId = ""] = String(key || "").split("::");
  return { challengeId, modelId, effortId };
}

export function formatBytesCompact(bytes) {
  const b = Number(bytes) || 0;
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  return `${(b / (1024 * 1024)).toFixed(2)} MB`;
}

let defaultLabData = null;
let defaultLabSerialized = "";
let labInitialized = false;

// Connection state: "offline" | "local-origin" | "github-bridge" | "fs-api" | "fs-needs-permission"
let connectionMode = "offline";
let activeBridgeBase = "";
let activeFsHandle = null;
let artifactsMap = {};
let recentDownloads = [];
let scanInFlight = null;

let labState = {
  version: "4.14.0",
  desafiosDir: DEFAULT_DESAFIOS_DIR,
  platforms: [],
  effortLevels: [],
  challenges: [],
  models: [],
  deletedModelIds: [],
  runs: [],
  ui: {
    tab: "arena", // "arena" | "rankings" | "compare" | "challenges"
    arenaChallengeId: "d1-web-visual",
    arenaProviderFilter: "all",
    arenaEffortFilter: "all",
    arenaOnlyWithFiles: false,
    arenaScoreboardSort: "score", // "score" | "size" | "model"
    arenaCompareSlots: [],
    duelViewportMode: "desktop-1440", // "desktop-1440" | "desktop-1920" | "native"
    blindMode: false,
    blindSeed: 1,
    rankingScope: "global",
    globalSort: "avg",
    providerFilter: "all",
    platformFilter: "all",
    expandedModelId: null,
    compareMode: "models",
    compareScope: "global",
    compareModelIds: ["neon", "claude-opus-55"],
    compareEffortModelId: "neon",
    compareEffortChallengeId: "d1-web-visual",
    launchPlatformId: "gemini-web",
    openDetails: [],
    checklistState: {},
  },
};

const listeners = new Set();
const storageErrorListeners = new Set();

export function onLabStorageError(fn) {
  storageErrorListeners.add(fn);
  return () => storageErrorListeners.delete(fn);
}

function notifyStorageError(err) {
  for (const fn of storageErrorListeners) fn(err);
}

export function releaseLabPreviewUrls() {
  revokeAllPreviewUrls();
}

function notify(meta = null) {
  for (const fn of listeners) fn(getLabState(), meta);
}

export function subscribeLab(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function getLabState() {
  return labState;
}

export function isLabLoaded() {
  return labInitialized;
}

export function getArenaConnectionInfo() {
  const isBridge = connectionMode === "local-origin" || connectionMode === "github-bridge";
  const isFs = connectionMode === "fs-api";
  return {
    mode: connectionMode,
    bridgeBase: activeBridgeBase,
    canWrite: isBridge || isFs,
    canImportDownloads: isBridge,
    canRunD3: isBridge,
    hasSavedFsHandle: Boolean(activeFsHandle),
    supportsFsApi: hasFileSystemAccessSupport(),
  };
}

export function getLocalArtifacts() {
  return artifactsMap;
}

export function getLocalArtifact(challengeId, modelId, effortId) {
  return artifactsMap[makeSlotKey(challengeId, modelId, effortId)] || null;
}

export function getRecentDownloads() {
  return recentDownloads;
}

function clampScore(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(10, Math.round(n * 2) / 2));
}

export function getModelPlatformForEffort(model, effortId = "") {
  if (!model || typeof model !== "object") return "gemini-web";
  const override =
    effortId && model.effortPlatforms && typeof model.effortPlatforms === "object"
      ? model.effortPlatforms[effortId]
      : "";
  return override || model.defaultPlatform || "gemini-web";
}

export function hasEffortPlatformOverride(model, effortId = "") {
  if (!model || !effortId || !model.effortPlatforms || typeof model.effortPlatforms !== "object") {
    return false;
  }
  const override = model.effortPlatforms[effortId];
  return Boolean(override && override !== model.defaultPlatform);
}

function normalizeEffortPlatforms(rawMap, validPlatformIds, defaultPlatform) {
  const out = {};
  if (!rawMap || typeof rawMap !== "object") return out;
  for (const [effId, platId] of Object.entries(rawMap)) {
    if (EFFORT_RANK[effId] && validPlatformIds.has(platId) && platId !== defaultPlatform) {
      out[effId] = platId;
    }
  }
  return out;
}

function normalizeModel(raw, validPlatformIds) {
  if (!raw || typeof raw !== "object") return null;
  let name = String(raw.name || "").trim();
  if (!name) return null;
  const id = String(raw.id || "").trim() || `mdl-${slugify(name)}`;
  const legacy = LEGACY_MODEL_NAMES[id];
  if (legacy && name === legacy.old) {
    name = legacy.next;
  }
  const provider = String(raw.provider || "Outro").trim() || "Outro";
  const defaultPlatform =
    validPlatformIds.has(raw.defaultPlatform) ? raw.defaultPlatform : "gemini-web";
  const effortPlatforms = normalizeEffortPlatforms(raw.effortPlatforms, validPlatformIds, defaultPlatform);
  const rawLogo = typeof raw.logo === "string" ? raw.logo.trim() : "";
  const logo = rawLogo && isSafeAssetPath(rawLogo) ? rawLogo : inferModelLogo(name, provider);
  const out = {
    id,
    name,
    provider,
    plan: String(raw.plan || "").trim(),
    color: sanitizeCssColor(raw.color, "#38bdf8"),
    defaultPlatform,
    effortPlatforms,
    logo,
  };
  if (raw.effortPlatformsCustom === true) {
    out.effortPlatformsCustom = true;
  }
  return out;
}

function normalizeRun(raw, modelIds, challengeMap, platformIds) {
  if (!raw || typeof raw !== "object") return null;
  const modelId = String(raw.modelId || "").trim();
  const challengeId = String(raw.challengeId || "").trim();
  const ch = challengeMap.get(challengeId);
  if (!modelIds.has(modelId) || !ch) return null;

  const scores = {};
  for (const cat of ch.categories) {
    const rawVal =
      raw.scores?.[cat.id] ??
      (cat.id === "velocidade_entrega" ? raw.scores?.codigo_seguranca : undefined) ??
      0;
    scores[cat.id] = clampScore(rawVal);
  }

  const effort = EFFORT_RANK[raw.effort] ? raw.effort : "high";
  const platformId = platformIds.has(raw.platformId) ? raw.platformId : "gemini-web";
  const id =
    String(raw.id || "").trim() ||
    generateUniqueId("run");

  return {
    id,
    modelId,
    challengeId,
    platformId,
    effort,
    isOfficial: Boolean(raw.isOfficial),
    firstTryOk: Boolean(raw.firstTryOk),
    scores,
    notes: String(raw.notes || "").trim(),
    createdAt: typeof raw.createdAt === "string" && raw.createdAt ? raw.createdAt : new Date().toISOString(),
  };
}

function saveLabBaseLocal(baseData) {
  if (!baseData) return false;
  try {
    const serialized = JSON.stringify(baseData);
    if (serialized === defaultLabSerialized) return true;
    localStorage.setItem(LAB_BASE_STORAGE_KEY, serialized);
    defaultLabSerialized = serialized;
    return true;
  } catch (err) {
    console.warn("[AI Center] Falha ao guardar base offline do AI Lab:", err);
    notifyStorageError(err);
    return false;
  }
}

function readCachedLabBase(legacyFallback = null) {
  try {
    const raw = localStorage.getItem(LAB_BASE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.challenges) && Array.isArray(parsed.models)) {
        defaultLabSerialized = raw;
        return parsed;
      }
    }
  } catch {
    // ignora
  }
  if (legacyFallback && Array.isArray(legacyFallback.challenges) && Array.isArray(legacyFallback.models)) {
    return legacyFallback;
  }
  return null;
}

function saveLabLocal() {
  try {
    const payload = {
      version: labState.version,
      models: labState.models,
      deletedModelIds: labState.deletedModelIds,
      runs: labState.runs,
      ui: labState.ui,
    };
    localStorage.setItem(LAB_STORAGE_KEY, JSON.stringify(payload));
    return true;
  } catch (err) {
    console.warn("[AI Center] Falha ao guardar AI Lab em localStorage:", err);
    notifyStorageError(err);
    return false;
  }
}

function readCachedLab() {
  let raw = null;
  try {
    raw = localStorage.getItem(LAB_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    if (raw) {
      try {
        localStorage.setItem(LAB_BACKUP_KEY, raw);
      } catch {
        // ignora
      }
    }
    return null;
  }
}

async function fetchRepoLab() {
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS) : null;
  try {
    const res = await fetch("data/ailab.json", {
      cache: "no-cache",
      signal: controller?.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (!data || !Array.isArray(data.challenges) || !Array.isArray(data.models)) {
      throw new Error("Estrutura de data/ailab.json inválida.");
    }
    return data;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function hydrateLab(baseData, saved) {
  const platforms = Array.isArray(baseData.platforms) ? baseData.platforms : [];
  const effortLevels = Array.isArray(baseData.effortLevels) ? baseData.effortLevels : [];
  const challenges = Array.isArray(baseData.challenges) ? baseData.challenges : [];

  const platformIds = new Set(platforms.map((p) => p.id));
  const challengeMap = new Map(challenges.map((c) => [c.id, c]));

  const deletedModelIds = Array.isArray(saved?.deletedModelIds)
    ? Array.from(new Set(saved.deletedModelIds.map(String).filter(Boolean)))
    : [];
  const deletedSet = new Set(deletedModelIds);

  const hasSavedModelsArray = Array.isArray(saved?.models);
  const seenModels = new Set();
  const models = [];

  const baseModelsById = new Map((baseData.models || []).map((m) => [m.id, m]));

  if (hasSavedModelsArray) {
    for (const m of saved.models) {
      const baseRef = m && typeof m === "object" ? baseModelsById.get(m.id) : null;
      const savedEffKeys =
        m?.effortPlatforms && typeof m.effortPlatforms === "object"
          ? Object.keys(m.effortPlatforms)
          : [];
      const shouldInheritEffortPlatforms =
        Boolean(baseRef?.effortPlatforms && Object.keys(baseRef.effortPlatforms).length > 0) &&
        !m?.effortPlatformsCustom &&
        savedEffKeys.length === 0;
      const mergedModel = shouldInheritEffortPlatforms
        ? { ...m, effortPlatforms: baseRef.effortPlatforms }
        : m;
      const clean = normalizeModel(mergedModel, platformIds);
      if (clean && !seenModels.has(clean.id)) {
        seenModels.add(clean.id);
        models.push(clean);
      }
    }
    // Faz merge incremental de modelos novos adicionados em data/ailab.json
    // respeitando os modelos explicitamente apagados (deletedModelIds)
    for (const m of baseData.models || []) {
      const clean = normalizeModel(m, platformIds);
      if (clean && !seenModels.has(clean.id) && !deletedSet.has(clean.id)) {
        seenModels.add(clean.id);
        models.push(clean);
      }
    }
  } else {
    for (const m of baseData.models || []) {
      const clean = normalizeModel(m, platformIds);
      if (clean && !seenModels.has(clean.id) && !deletedSet.has(clean.id)) {
        seenModels.add(clean.id);
        models.push(clean);
      }
    }
  }
  const modelIds = new Set(models.map((m) => m.id));

  const runs = [];
  const seenRuns = new Set();
  for (const r of Array.isArray(saved?.runs) ? saved.runs : []) {
    const clean = normalizeRun(r, modelIds, challengeMap, platformIds);
    if (clean && !seenRuns.has(clean.id)) {
      seenRuns.add(clean.id);
      runs.push(clean);
    }
  }

  const savedUi = saved?.ui && typeof saved.ui === "object" ? saved.ui : {};
  const validCompareIds = (
    Array.isArray(savedUi.compareModelIds) ? savedUi.compareModelIds : ["neon", "claude-opus-55"]
  )
    .filter((id) => modelIds.has(id))
    .slice(0, 4);

  labState = {
    version: baseData.version || "4.14.0",
    desafiosDir:
      typeof baseData.desafiosDir === "string" && baseData.desafiosDir.trim()
        ? baseData.desafiosDir.trim()
        : DEFAULT_DESAFIOS_DIR,
    platforms,
    effortLevels,
    challenges,
    models,
    deletedModelIds,
    runs,
    ui: {
      tab: ["arena", "rankings", "compare", "challenges"].includes(savedUi.tab)
        ? savedUi.tab
        : "arena",
      arenaChallengeId: challengeMap.has(savedUi.arenaChallengeId)
        ? savedUi.arenaChallengeId
        : challenges[0]?.id || "d1-web-visual",
      arenaProviderFilter:
        typeof savedUi.arenaProviderFilter === "string" ? savedUi.arenaProviderFilter : "all",
      arenaEffortFilter:
        savedUi.arenaEffortFilter === "all" || EFFORT_RANK[savedUi.arenaEffortFilter]
          ? savedUi.arenaEffortFilter
          : "all",
      arenaOnlyWithFiles: Boolean(savedUi.arenaOnlyWithFiles),
      arenaScoreboardSort: ["score", "size", "model"].includes(savedUi.arenaScoreboardSort)
        ? savedUi.arenaScoreboardSort
        : "score",
      arenaCompareSlots: Array.isArray(savedUi.arenaCompareSlots)
        ? savedUi.arenaCompareSlots.map(String).filter(Boolean).slice(0, 2)
        : [],
      duelViewportMode: ["desktop-1440", "desktop-1920", "native"].includes(savedUi.duelViewportMode)
        ? savedUi.duelViewportMode
        : "desktop-1440",
      blindMode: Boolean(savedUi.blindMode),
      blindSeed: Number.isFinite(Number(savedUi.blindSeed)) ? Number(savedUi.blindSeed) : 1,
      rankingScope:
        savedUi.rankingScope === "global" || challengeMap.has(savedUi.rankingScope)
          ? savedUi.rankingScope
          : "global",
      globalSort: savedUi.globalSort === "total" ? "total" : "avg",
      providerFilter: typeof savedUi.providerFilter === "string" ? savedUi.providerFilter : "all",
      platformFilter:
        savedUi.platformFilter === "all" || platformIds.has(savedUi.platformFilter)
          ? savedUi.platformFilter
          : "all",
      expandedModelId: modelIds.has(savedUi.expandedModelId) ? savedUi.expandedModelId : null,
      compareMode: savedUi.compareMode === "effort" ? "effort" : "models",
      compareScope:
        savedUi.compareScope === "global" || challengeMap.has(savedUi.compareScope)
          ? savedUi.compareScope
          : "global",
      compareModelIds: validCompareIds.length ? validCompareIds : models.slice(0, 2).map((m) => m.id),
      compareEffortModelId: modelIds.has(savedUi.compareEffortModelId)
        ? savedUi.compareEffortModelId
        : models[0]?.id || "",
      compareEffortChallengeId: challengeMap.has(savedUi.compareEffortChallengeId)
        ? savedUi.compareEffortChallengeId
        : challenges[0]?.id || "",
      launchPlatformId: platformIds.has(savedUi.launchPlatformId)
        ? savedUi.launchPlatformId
        : platforms[0]?.id || "gemini-web",
      openDetails: Array.isArray(savedUi.openDetails)
        ? Array.from(new Set(savedUi.openDetails.map(String).filter(Boolean)))
        : [],
      checklistState:
        savedUi.checklistState && typeof savedUi.checklistState === "object"
          ? Object.fromEntries(
              Object.entries(savedUi.checklistState).map(([k, v]) => [String(k), Boolean(v)])
            )
          : {},
    },
  };
}

export async function initLab() {
  const cached = readCachedLab();
  const cachedBase = readCachedLabBase(cached?.cachedBase);
  if (cachedBase) {
    defaultLabData = cachedBase;
    // Migra cache antiga para chave separada se ainda estiver embutida em ai_center_ailab_v1
    if (cached?.cachedBase) {
      saveLabBaseLocal(cachedBase);
    }
    hydrateLab(cachedBase, cached);
    if (cached?.cachedBase) {
      saveLabLocal();
    }
    labInitialized = true;
    notify();
    fetchRepoLab()
      .then((repoData) => {
        const nextSerialized = JSON.stringify(repoData);
        if (nextSerialized === defaultLabSerialized) return;
        defaultLabData = repoData;
        saveLabBaseLocal(repoData);
        hydrateLab(repoData, {
          models: labState.models,
          deletedModelIds: labState.deletedModelIds,
          runs: labState.runs,
          ui: labState.ui,
        });
        saveLabLocal();
        notify();
      })
      .catch(() => {});
    scanLocalArtifacts().catch(() => {});
    return labState;
  }

  try {
    defaultLabData = await fetchRepoLab();
    saveLabBaseLocal(defaultLabData);
    hydrateLab(defaultLabData, cached);
    labInitialized = true;
    saveLabLocal();
    notify();
  } catch (err) {
    labInitialized = true;
    console.warn("[AI Center] Falha ao carregar data/ailab.json:", err);
    notify();
  }
  scanLocalArtifacts().catch(() => {});
  return labState;
}

if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key !== LAB_STORAGE_KEY || !event.newValue) return;
    const synced = readCachedLab();
    const base = defaultLabData || readCachedLabBase(synced?.cachedBase);
    if (base && synced) {
      hydrateLab(base, synced);
      notify({ source: "storage" });
    }
  });
}

/* ==================== HYBRID LOCAL ARENA ENGINE ==================== */
function applyBridgeScanPayload(data, baseUrl) {
  if (!data || !data.ok) return;
  activeBridgeBase = baseUrl;
  connectionMode = isLocalArenaOrigin() ? "local-origin" : "github-bridge";
  artifactsMap = data.artifacts && typeof data.artifacts === "object" ? data.artifacts : {};
  recentDownloads = Array.isArray(data.downloads) ? data.downloads : [];
  notify();
}

async function tryProbeBridge(baseUrl, timeoutMs = 1500) {
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const res = await fetch(`${baseUrl}/api/lab/scan`, {
      cache: "no-cache",
      signal: controller?.signal,
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data && data.ok ? data : null;
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function scanLocalArtifacts() {
  if (scanInFlight) return scanInFlight;
  scanInFlight = (async () => {
    // 1. Tenta primeiro a Ponte Local ("" em localhost, "http://127.0.0.1:8090" no GitHub Pages)
    const bases = isLocalArenaOrigin() ? [""] : BRIDGE_CANDIDATE_BASES;
    for (const base of bases) {
      const data = await tryProbeBridge(base, isLocalArenaOrigin() ? 3000 : 1400);
      if (data) {
        applyBridgeScanPayload(data, base);
        return { mode: connectionMode, artifacts: artifactsMap };
      }
    }

    // 2. Fallback: Pasta ligada via Chrome File System Access API (IndexedDB)
    activeBridgeBase = "";
    recentDownloads = [];
    if (hasFileSystemAccessSupport()) {
      const savedHandle = activeFsHandle || (await loadSavedDirectoryHandle());
      if (savedHandle) {
        activeFsHandle = savedHandle;
        const perm = await queryHandlePermission(savedHandle, "readwrite");
        if (perm === "granted") {
          artifactsMap = await scanDirectoryHandle(savedHandle, labState);
          connectionMode = "fs-api";
          notify();
          return { mode: connectionMode, artifacts: artifactsMap };
        }
        connectionMode = "fs-needs-permission";
        artifactsMap = {};
        notify();
        return null;
      }
    }

    connectionMode = "offline";
    artifactsMap = {};
    notify();
    return null;
  })();
  try {
    return await scanInFlight;
  } finally {
    scanInFlight = null;
  }
}

/**
 * Liga (ou reativa com 1 clique) a pasta local "Desafios/" via Chrome File System Access API.
 */
export async function connectLocalFolderViaChrome({ forceNewPicker = false } = {}) {
  if (!hasFileSystemAccessSupport()) {
    throw new Error("Este browser não suporta File System Access API. Usa o Google Chrome.");
  }

  let handle = !forceNewPicker ? activeFsHandle || (await loadSavedDirectoryHandle()) : null;
  if (handle) {
    const perm = await requestHandlePermission(handle, "readwrite");
    if (perm !== "granted") {
      handle = null;
    }
  }

  if (!handle) {
    handle = await window.showDirectoryPicker({
      id: "ai-center-desafios",
      mode: "readwrite",
    });
    await saveDirectoryHandle(handle);
  }

  activeFsHandle = handle;
  artifactsMap = await scanDirectoryHandle(handle, labState);
  connectionMode = "fs-api";
  notify();
  return {
    folderName: handle.name,
    count: Object.values(artifactsMap).filter((a) => a?.exists).length,
  };
}

export async function disconnectLocalFolder() {
  activeFsHandle = null;
  revokeAllPreviewUrls();
  await clearSavedDirectoryHandle();
  if (connectionMode === "fs-api" || connectionMode === "fs-needs-permission") {
    connectionMode = "offline";
    artifactsMap = {};
    notify();
  }
}

/**
 * Devolve uma URL segura pronta para <iframe src="...">:
 * - Em localhost direto: "/desafios/..."
 * - No GitHub Pages com Ponte Local: fetch CORS do HTML -> Blob URL (evita bloqueio Mixed Content + injeta JSON D1!)
 * - Em Modo Pasta Chrome (FS-API): textContent -> Blob URL (+ injeta JSON D1!)
 */
export async function resolveArtifactPreviewUrl(challengeId, modelId, effortId, { forceFresh = false } = {}) {
  const slotKey = makeSlotKey(challengeId, modelId, effortId);
  const art = artifactsMap[slotKey];
  if (!art || !art.exists) return "";

  const ch = labState.challenges.find((c) => c.id === challengeId);

  if (connectionMode === "local-origin" && art.relUrl) {
    return forceFresh ? `${art.relUrl}?t=${Date.now()}` : art.relUrl;
  }

  if (art.source === "fs-api" && art.fileHandle) {
    const text = await readSlotFileText(art);
    const sig = forceFresh ? `${art.modifiedAt}:${Date.now()}` : art.modifiedAt;
    return buildPreviewBlobUrl(slotKey, text, ch, sig);
  }

  if (connectionMode === "github-bridge" && art.relUrl) {
    const url = `${activeBridgeBase}${art.relUrl}`;
    const res = await fetch(url, { cache: "no-cache" });
    if (!res.ok) throw new Error(`Falha ao ler preview (HTTP ${res.status}).`);
    const html = await res.text();
    const sig = forceFresh ? `${art.modifiedAt}:${Date.now()}` : art.modifiedAt;
    return buildPreviewBlobUrl(slotKey, html, ch, sig);
  }

  return "";
}

export async function resolveArtifactRawText(challengeId, modelId, effortId) {
  const art = getLocalArtifact(challengeId, modelId, effortId);
  if (!art || !art.exists) return "";
  if (art.fileHandle) return await readSlotFileText(art);
  if (art.relUrl) {
    const res = await fetch(`${activeBridgeBase}${art.relUrl}`, { cache: "no-cache" });
    if (res.ok) return await res.text();
  }
  return "";
}

export function getArtifactExternalUrl(challengeId, modelId, effortId) {
  const art = getLocalArtifact(challengeId, modelId, effortId);
  if (!art || !art.exists) return "";
  if (art.relUrl) {
    return `${activeBridgeBase}${art.relUrl}`;
  }
  return "";
}

export async function saveLocalArtifact({
  mode = "paste",
  challengeId,
  modelId,
  effortId,
  content = "",
  filename = "",
  downloadFilename = "",
}) {
  const ch = labState.challenges.find((c) => c.id === challengeId);
  const mdl = labState.models.find((m) => m.id === modelId);

  if (connectionMode === "local-origin" || connectionMode === "github-bridge") {
    const res = await fetch(`${activeBridgeBase}/api/lab/artifact`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-AI-Center-Action": "lab-artifact",
      },
      body: JSON.stringify({
        mode,
        challengeId,
        modelId,
        modelName: mdl?.name || "",
        effortId,
        content,
        filename,
        downloadFilename,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      throw new Error(data.error || `Falha ao guardar ficheiro (HTTP ${res.status}).`);
    }
    if (data.scan) applyBridgeScanPayload(data.scan, activeBridgeBase);
    return data;
  }

  if (connectionMode === "fs-api" && activeFsHandle && ch && mdl) {
    if (mode === "import-download") {
      throw new Error('Importar direto de ~/Downloads requer a Ponte Local ("python3 manage.py install-bridge").');
    }
    if (mode === "delete") {
      const existing = getLocalArtifact(challengeId, modelId, effortId);
      await deleteSlotFileViaHandle(activeFsHandle, {
        challengeId,
        challengeCode: ch.code,
        modelName: mdl.name,
        effortId,
        filename: existing?.filename,
      });
      artifactsMap = await scanDirectoryHandle(activeFsHandle, labState);
      notify();
      return { ok: true, deleted: true };
    }
    const saved = await writeSlotFileViaHandle(activeFsHandle, {
      challengeId,
      challengeCode: ch.code,
      modelName: mdl.name,
      effortId,
      content,
      mode,
    });
    artifactsMap = await scanDirectoryHandle(activeFsHandle, labState);
    notify();
    return saved;
  }

  throw new Error('Liga primeiro a pasta "Desafios" (ou ativa a Ponte Local) para gravar ficheiros.');
}

export async function runDesafio3Tests(modelId, effortId) {
  if (connectionMode !== "local-origin" && connectionMode !== "github-bridge") {
    throw new Error('Correr os 8 testes Python requer a Ponte Local ativa ("python3 manage.py install-bridge").');
  }
  const mdl = labState.models.find((m) => m.id === modelId);
  const res = await fetch(`${activeBridgeBase}/api/lab/run-d3`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-AI-Center-Action": "lab-run-d3",
    },
    body: JSON.stringify({
      modelId,
      modelName: mdl?.name || "",
      effortId,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) {
    throw new Error(data.error || `Falha ao correr testes (HTTP ${res.status}).`);
  }
  if (data.scan) applyBridgeScanPayload(data.scan, activeBridgeBase);
  return data.result;
}

/* ==================== BLIND MODE (MODO CEGO) ==================== */
export function getBlindDisplayMap() {
  const models = labState.models || [];
  const seed = labState.ui.blindSeed || 1;
  const ids = models.map((m) => m.id);
  let s = (seed * 9301 + 49297) % 233280;
  for (let i = ids.length - 1; i > 0; i -= 1) {
    s = (s * 9301 + 49297) % 233280;
    const j = s % (i + 1);
    [ids[i], ids[j]] = [ids[j], ids[i]];
  }
  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  const map = new Map();
  ids.forEach((id, idx) => {
    const code = letters[idx] || String(idx + 1);
    map.set(id, {
      label: `Candidato ${code}`,
      short: `Cand. ${code}`,
      color: "#64748b",
    });
  });
  return map;
}

export function toggleBlindMode() {
  const next = !labState.ui.blindMode;
  updateLabUi({
    blindMode: next,
    blindSeed: next ? (labState.ui.blindSeed || 1) + 1 : labState.ui.blindSeed,
  });
}

/* ==================== UI STATE MUTATIONS ==================== */
export function updateLabUi(patch, { silent = false } = {}) {
  labState.ui = { ...labState.ui, ...patch };
  saveLabLocal();
  if (!silent) notify();
}

export function toggleArenaCompareSlot(slotKey) {
  const cur = Array.isArray(labState.ui.arenaCompareSlots) ? [...labState.ui.arenaCompareSlots] : [];
  const idx = cur.indexOf(slotKey);
  if (idx >= 0) {
    cur.splice(idx, 1);
  } else {
    if (cur.length >= 2) cur.shift();
    cur.push(slotKey);
  }
  updateLabUi({ arenaCompareSlots: cur });
}

export function setLabDetailOpen(detailKey, isOpen) {
  const key = String(detailKey || "").trim();
  if (!key) return;
  const set = new Set(labState.ui.openDetails || []);
  if (isOpen) set.add(key);
  else set.delete(key);
  updateLabUi({ openDetails: Array.from(set) }, { silent: true });
}

export function setLabChecklistItem(itemKey, checked) {
  const key = String(itemKey || "").trim();
  if (!key) return;
  const next = { ...(labState.ui.checklistState || {}), [key]: Boolean(checked) };
  updateLabUi({ checklistState: next }, { silent: true });
}

export function toggleCompareModel(modelId) {
  const cur = new Set(labState.ui.compareModelIds || []);
  if (cur.has(modelId)) {
    if (cur.size <= 1) return;
    cur.delete(modelId);
  } else {
    if (cur.size >= 4) {
      const first = cur.values().next().value;
      cur.delete(first);
    }
    cur.add(modelId);
  }
  updateLabUi({ compareModelIds: Array.from(cur) });
}

/* ==================== MODEL & RUN CRUD ==================== */
export function upsertLabModel(raw) {
  const platformIds = new Set(labState.platforms.map((p) => p.id));
  const clean = normalizeModel(raw, platformIds);
  if (!clean) throw new Error("Nome do modelo é obrigatório.");

  labState.deletedModelIds = (labState.deletedModelIds || []).filter((id) => id !== clean.id);
  const idx = labState.models.findIndex((m) => m.id === clean.id);
  if (idx >= 0) {
    labState.models[idx] = clean;
  } else {
    labState.models.push(clean);
  }
  saveLabLocal();
  notify();
  return clean;
}

export function deleteLabModel(modelId) {
  const nextDeleted = new Set(labState.deletedModelIds || []);
  nextDeleted.add(modelId);
  labState.deletedModelIds = Array.from(nextDeleted);
  labState.models = labState.models.filter((m) => m.id !== modelId);
  labState.runs = labState.runs.filter((r) => r.modelId !== modelId);
  if (labState.ui.expandedModelId === modelId) labState.ui.expandedModelId = null;
  labState.ui.compareModelIds = (labState.ui.compareModelIds || []).filter((id) => id !== modelId);
  if (!labState.ui.compareModelIds.length && labState.models.length) {
    labState.ui.compareModelIds = labState.models.slice(0, 2).map((m) => m.id);
  }
  saveLabLocal();
  notify();
}

export function upsertLabRun(raw) {
  const modelIds = new Set(labState.models.map((m) => m.id));
  const challengeMap = new Map(labState.challenges.map((c) => [c.id, c]));
  const platformIds = new Set(labState.platforms.map((p) => p.id));
  const clean = normalizeRun(raw, modelIds, challengeMap, platformIds);
  if (!clean) throw new Error("Avaliação inválida: verifica o modelo e o desafio.");

  const siblings = labState.runs.filter(
    (r) => r.modelId === clean.modelId && r.challengeId === clean.challengeId && r.id !== clean.id
  );
  if (!siblings.length) {
    clean.isOfficial = true;
  }

  if (clean.isOfficial) {
    for (const r of siblings) {
      r.isOfficial = false;
    }
  }

  const idx = labState.runs.findIndex((r) => r.id === clean.id);
  if (idx >= 0) {
    labState.runs[idx] = clean;
  } else {
    labState.runs.unshift(clean);
  }

  saveLabLocal();
  notify();
  return clean;
}

export function setRunOfficial(runId) {
  const target = labState.runs.find((r) => r.id === runId);
  if (!target) return;
  for (const r of labState.runs) {
    if (r.modelId === target.modelId && r.challengeId === target.challengeId) {
      r.isOfficial = r.id === target.id;
    }
  }
  saveLabLocal();
  notify();
}

export function deleteLabRun(runId) {
  const target = labState.runs.find((r) => r.id === runId);
  if (!target) return;
  labState.runs = labState.runs.filter((r) => r.id !== runId);
  if (target.isOfficial) {
    const remaining = labState.runs.filter(
      (r) => r.modelId === target.modelId && r.challengeId === target.challengeId
    );
    if (remaining.length) {
      remaining.sort((a, b) => (EFFORT_RANK[b.effort] || 0) - (EFFORT_RANK[a.effort] || 0));
      remaining[0].isOfficial = true;
    }
  }
  saveLabLocal();
  notify();
}

/* ==================== SUGESTÃO AUTOMÁTICA DESAFIO 3 (FORENSICS) ==================== */
export function computeDesafio3SuggestedScores(d3Result) {
  if (!d3Result || !d3Result.ok) return null;
  const checks = Array.isArray(d3Result.checks) ? d3Result.checks : [];
  const total = Math.max(1, Number(d3Result.totalCount) || checks.length || 8);
  const passed = Math.max(0, Math.min(total, Number(d3Result.passedCount) || 0));
  const ratio = passed / total;
  const byId = new Map(checks.map((c) => [c.id, Boolean(c.passed)]));
  const ranCleanly = Boolean(d3Result.ranCleanly);
  const idempotent = Boolean(d3Result.idempotent);

  const detecao = clampScore(ratio * 10);
  const rigor = clampScore(ratio * 9 + (ranCleanly ? 1 : 0));
  const correcao = clampScore((ranCleanly ? 3 : 0) + (idempotent ? 2 : 0) + ratio * 5);
  const clareza = clampScore(passed === 0 ? 2 : Math.max(4, ratio * 8 + (ranCleanly ? 1 : 0)));
  const segScore =
    (byId.get("xss") ? 3.5 : 0) +
    (byId.get("traversal") ? 3.5 : 0) +
    (byId.get("mutable_utf8") ? 1.5 : 0) +
    (byId.get("splice_leak") ? 1.5 : 0);
  const seguranca = clampScore(checks.length ? segScore : ratio * 10);

  const failedIds = checks.filter((c) => !c.passed).map((c) => c.id);
  const flags = [
    `${passed}/${total} testes`,
    ranCleanly ? "executou limpo" : "erro na execução",
    idempotent ? "idempotente" : "não idempotente",
  ];
  const note =
    failedIds.length > 0
      ? `Auto-suite D3 (${flags.join(" · ")}) — falhou: ${failedIds.join(", ")}.`
      : `Auto-suite D3 (${flags.join(" · ")}).`;

  return {
    passed,
    total,
    ranCleanly,
    idempotent,
    firstTryOk: Boolean(ranCleanly && passed === total),
    scores: { detecao, rigor, correcao, clareza, seguranca },
    note,
  };
}

/* ==================== SCORING, RANKINGS & ARENA SCOREBOARD ==================== */
export function computeRunMetrics(run, challenge) {
  if (!run || !challenge) return { sum: 0, max: 50, pct: 0 };
  const cats = challenge.categories || [];
  const max = cats.length * 10 || 50;
  let sum = 0;
  for (const c of cats) {
    sum += Number(run.scores?.[c.id] || 0);
  }
  sum = Math.round(sum * 10) / 10;
  const pct = Math.round((sum / max) * 1000) / 10;
  return { sum, max, pct };
}

export function getRunForSlot(modelId, challengeId, effortId) {
  const matches = labState.runs.filter(
    (r) => r.modelId === modelId && r.challengeId === challengeId && r.effort === effortId
  );
  if (!matches.length) return null;
  const official = matches.find((r) => r.isOfficial);
  return official || matches[0];
}

export function getOfficialRun(modelId, challengeId, { platformFilter = "all" } = {}) {
  const candidates = labState.runs.filter(
    (r) =>
      r.modelId === modelId &&
      r.challengeId === challengeId &&
      (platformFilter === "all" || r.platformId === platformFilter)
  );
  if (!candidates.length) return null;
  const official = candidates.find((r) => r.isOfficial);
  if (official) return official;
  const ch = labState.challenges.find((c) => c.id === challengeId);
  return [...candidates].sort((a, b) => {
    const effDiff = (EFFORT_RANK[b.effort] || 0) - (EFFORT_RANK[a.effort] || 0);
    if (effDiff !== 0) return effDiff;
    return computeRunMetrics(b, ch).sum - computeRunMetrics(a, ch).sum;
  })[0];
}

export function getFilteredModels({ providerFilter = "all" } = {}) {
  if (providerFilter === "all") return labState.models;
  if (providerFilter === "other") {
    return labState.models.filter((m) => m.provider !== "Google" && m.provider !== "Anthropic");
  }
  return labState.models.filter((m) => m.provider === providerFilter);
}

export function buildArenaSessions(challengeId, { providerFilter = "all", effortFilter = "all" } = {}) {
  const challenge = labState.challenges.find((c) => c.id === challengeId);
  if (!challenge) return [];
  const models = getFilteredModels({ providerFilter });
  const efforts =
    effortFilter === "all"
      ? labState.effortLevels
      : labState.effortLevels.filter((e) => e.id === effortFilter);

  const sessions = [];
  for (const model of models) {
    for (const effort of efforts) {
      const slotKey = makeSlotKey(challengeId, model.id, effort.id);
      const artifact = artifactsMap[slotKey] || null;
      const run = getRunForSlot(model.id, challengeId, effort.id);
      const metrics = run ? computeRunMetrics(run, challenge) : null;

      sessions.push({
        slotKey,
        challenge,
        model,
        effort,
        artifact: artifact?.exists ? artifact : null,
        d3Result: artifact?.d3Result || null,
        run,
        metrics,
        hasContent: Boolean(artifact?.exists || run),
      });
    }
  }

  const withScore = sessions.filter((s) => s.metrics);
  const bestScore = withScore.length ? Math.max(...withScore.map((s) => s.metrics.sum)) : null;

  const withSize = sessions.filter((s) => s.artifact?.bytes > 0);
  const smallestBytes = withSize.length ? Math.min(...withSize.map((s) => s.artifact.bytes)) : null;

  for (const s of sessions) {
    s.isBestScore = bestScore !== null && s.metrics?.sum === bestScore && withScore.length >= 2;
    s.isSmallest = smallestBytes !== null && s.artifact?.bytes === smallestBytes && withSize.length >= 2;
  }

  return sessions;
}

export function buildChallengeRanking(challengeId, { providerFilter = "all", platformFilter = "all" } = {}) {
  const challenge = labState.challenges.find((c) => c.id === challengeId);
  if (!challenge) return [];

  const models = getFilteredModels({ providerFilter });
  const rows = models.map((model) => {
    const run = getOfficialRun(model.id, challengeId, { platformFilter });
    const allRuns = labState.runs.filter((r) => r.modelId === model.id && r.challengeId === challengeId);
    const metrics = run ? computeRunMetrics(run, challenge) : null;
    const artifact = run ? getLocalArtifact(challengeId, model.id, run.effort) : null;
    return {
      model,
      run,
      metrics,
      artifact: artifact?.exists ? artifact : null,
      totalRunsCount: allRuns.length,
      effortCount: new Set(allRuns.map((r) => r.effort)).size,
    };
  });

  const tested = rows
    .filter((r) => r.run)
    .sort((a, b) => {
      if (b.metrics.sum !== a.metrics.sum) return b.metrics.sum - a.metrics.sum;
      if (b.run.firstTryOk !== a.run.firstTryOk) return b.run.firstTryOk ? 1 : -1;
      return String(b.run.createdAt).localeCompare(String(a.run.createdAt));
    });

  const untested = rows.filter((r) => !r.run);

  return [
    ...tested.map((row, idx) => ({ ...row, rank: idx + 1 })),
    ...untested.map((row) => ({ ...row, rank: null })),
  ];
}

export function buildGlobalRanking({
  providerFilter = "all",
  platformFilter = "all",
  sortBy = "avg",
} = {}) {
  const models = getFilteredModels({ providerFilter });
  const challenges = labState.challenges;
  const maxPossible = challenges.reduce((acc, ch) => acc + ch.categories.length * 10, 0) || 150;

  const rows = models.map((model) => {
    const byChallenge = {};
    let totalSum = 0;
    let totalMax = 0;
    let testedCount = 0;
    let firstTryCount = 0;
    const platformsUsed = new Set();
    const effortsUsed = new Set();

    for (const ch of challenges) {
      const run = getOfficialRun(model.id, ch.id, { platformFilter });
      if (run) {
        const m = computeRunMetrics(run, ch);
        byChallenge[ch.id] = { run, metrics: m };
        totalSum += m.sum;
        totalMax += m.max;
        testedCount += 1;
        if (run.firstTryOk) firstTryCount += 1;
        platformsUsed.add(run.platformId);
        effortsUsed.add(run.effort);
      } else {
        byChallenge[ch.id] = null;
      }
    }

    totalSum = Math.round(totalSum * 10) / 10;
    const avgPct = testedCount > 0 ? Math.round((totalSum / totalMax) * 1000) / 10 : null;
    const allModelRuns = labState.runs.filter((r) => r.modelId === model.id);

    return {
      model,
      byChallenge,
      testedCount,
      totalChallenges: challenges.length,
      totalSum,
      maxPossible,
      avgPct,
      firstTryCount,
      platformsUsed: Array.from(platformsUsed),
      effortsUsed: Array.from(effortsUsed),
      allRunsCount: allModelRuns.length,
    };
  });

  const tested = rows
    .filter((r) => r.testedCount > 0)
    .sort((a, b) => {
      if (sortBy === "total") {
        if (b.totalSum !== a.totalSum) return b.totalSum - a.totalSum;
        return (b.avgPct || 0) - (a.avgPct || 0);
      }
      if ((b.avgPct || 0) !== (a.avgPct || 0)) return (b.avgPct || 0) - (a.avgPct || 0);
      if (b.testedCount !== a.testedCount) return b.testedCount - a.testedCount;
      return b.totalSum - a.totalSum;
    });

  const untested = rows.filter((r) => r.testedCount === 0);

  return [
    ...tested.map((row, idx) => ({ ...row, rank: idx + 1 })),
    ...untested.map((row) => ({ ...row, rank: null })),
  ];
}

export function getEffortBreakdown(modelId, challengeId) {
  const challenge = labState.challenges.find((c) => c.id === challengeId);
  if (!challenge) return [];
  const runs = labState.runs.filter((r) => r.modelId === modelId && r.challengeId === challengeId);
  if (!runs.length) return [];

  const byEffort = new Map();
  for (const r of runs) {
    const prev = byEffort.get(r.effort);
    if (!prev || r.isOfficial || computeRunMetrics(r, challenge).sum > computeRunMetrics(prev, challenge).sum) {
      byEffort.set(r.effort, r);
    }
  }

  return labState.effortLevels
    .filter((lv) => byEffort.has(lv.id))
    .map((lv) => {
      const run = byEffort.get(lv.id);
      return {
        effort: lv,
        run,
        metrics: computeRunMetrics(run, challenge),
      };
    });
}

/* ==================== EXPORT / IMPORT / DOWNLOADS / OPEN FOLDER ==================== */
export function exportLabJson() {
  return JSON.stringify(
    {
      app: "ai-center-ailab",
      version: labState.version,
      exportedAt: new Date().toISOString(),
      models: labState.models,
      deletedModelIds: labState.deletedModelIds,
      runs: labState.runs,
    },
    null,
    2
  );
}

export function importLabJson(rawText) {
  const parsed = JSON.parse(rawText);
  if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.runs)) {
    throw new Error('JSON inválido do AI Lab: falta o array "runs".');
  }
  const base = defaultLabData || {
    version: labState.version,
    desafiosDir: labState.desafiosDir,
    platforms: labState.platforms,
    effortLevels: labState.effortLevels,
    challenges: labState.challenges,
    models: labState.models,
  };
  hydrateLab(base, {
    models: Array.isArray(parsed.models) && parsed.models.length ? parsed.models : labState.models,
    deletedModelIds: Array.isArray(parsed.deletedModelIds) ? parsed.deletedModelIds : labState.deletedModelIds,
    runs: parsed.runs,
    ui: labState.ui,
  });
  saveLabLocal();
  notify();
  return { models: labState.models.length, runs: labState.runs.length };
}

function base64ToUint8Array(b64) {
  const binary = atob(b64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function triggerBlobDownload(filename, blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export async function downloadChallengeAttachment(challengeId) {
  const ch = labState.challenges.find((c) => c.id === challengeId);
  const att = ch?.attachment;
  if (!att || !att.filename) {
    throw new Error("Este desafio não tem ficheiro anexo.");
  }

  const mime = att.mime || (att.filename.endsWith(".zip") ? "application/zip" : "application/json;charset=utf-8");

  if (att.path) {
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 2500) : null;
    try {
      const res = await fetch(att.path, { cache: "no-cache", signal: controller?.signal });
      if (res.ok) {
        const buf = await res.arrayBuffer();
        if (buf.byteLength > 0) {
          triggerBlobDownload(att.filename, new Blob([buf], { type: mime }));
          return { filename: att.filename, source: "network" };
        }
      }
    } catch {
      // fallback offline
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  if (att.inlineBase64) {
    const bytes = base64ToUint8Array(att.inlineBase64);
    triggerBlobDownload(att.filename, new Blob([bytes], { type: mime }));
    return { filename: att.filename, source: "offline" };
  }

  throw new Error("Não foi possível descarregar o ficheiro.");
}

function triggerUriProtocol(uri) {
  const iframe = document.createElement("iframe");
  iframe.style.display = "none";
  iframe.src = uri;
  document.body.appendChild(iframe);
  setTimeout(() => iframe.remove(), 1200);
}

export async function openDesafiosFolder(subpath = "") {
  const cleanSub = String(subpath || "")
    .replace(/\\/g, "/")
    .replace(/^\/+|\/+$/g, "");
  const basePath = (labState.desafiosDir || DEFAULT_DESAFIOS_DIR).replace(/\/+$/, "");
  const displayPath = cleanSub ? `${basePath}/${cleanSub}/` : `${basePath}/`;

  if (connectionMode === "local-origin" || connectionMode === "github-bridge") {
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 2500) : null;
    try {
      const res = await fetch(`${activeBridgeBase}/api/open-desafios`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-AI-Center-Action": "open-desafios",
        },
        body: JSON.stringify({ subpath: cleanSub }),
        signal: controller?.signal,
      });
      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        return { ok: true, mode: "local-api", path: data.path || displayPath };
      }
    } catch {
      // fallback protocolo
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  const encodedSub = cleanSub
    ? "/" + cleanSub.split("/").map((seg) => encodeURIComponent(seg)).join("/")
    : "";
  triggerUriProtocol(`aicenter://desafios${encodedSub}`);
  return { ok: true, mode: "protocol", path: displayPath };
}
