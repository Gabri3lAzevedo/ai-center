/**
 * AI Lab — Motor de Benchmarks & Arena (v4.0):
 * - Matriz Modelo × Effort com previews ao vivo e ingestão 1-clique via manage.py local
 * - Cronómetro integrado (auto-início ao copiar prompt + captura automática de tempo)
 * - Modo Cego (Blind Mode) com nomes anónimos baralhados
 * - Scoreboard com badges automáticos (MAIS RÁPIDO / MELHOR NOTA / COMPACTO) + Timeline "One Clock"
 * - Auto-Runner de 8 testes para o Desafio 3 (Forensics)
 */

import { slugify, sanitizeCssColor, isSafeAssetPath } from "./utils.js";

const LAB_STORAGE_KEY = "ai_center_ailab_v1";
const LAB_BACKUP_KEY = "ai_center_ailab_v1_backup";
const FETCH_TIMEOUT_MS = 5000;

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
  const host = window.location.hostname;
  return host === "127.0.0.1" || host === "localhost" || host === "::1";
}

export function makeSlotKey(challengeId, modelId, effortId) {
  return `${challengeId}::${modelId}::${effortId}`;
}

export function parseSlotKey(key) {
  const [challengeId = "", modelId = "", effortId = ""] = String(key || "").split("::");
  return { challengeId, modelId, effortId };
}

export function formatDuration(totalSec) {
  if (totalSec === null || totalSec === undefined || !Number.isFinite(Number(totalSec))) return "—";
  const s = Math.max(0, Math.round(Number(totalSec)));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  if (mins === 0) return `${rem}s`;
  return `${mins}m ${String(rem).padStart(2, "0")}s`;
}

export function formatClockMMSS(totalSec) {
  const s = Math.max(0, Math.floor(Number(totalSec) || 0));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(mins).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

export function parseDurationInput(raw) {
  const txt = String(raw || "").trim().toLowerCase();
  if (!txt) return null;
  if (/^\d+$/.test(txt)) return Math.min(86400, Number(txt));
  const mmss = txt.match(/^(\d{1,3}):(\d{1,2})$/);
  if (mmss) return Math.min(86400, Number(mmss[1]) * 60 + Number(mmss[2]));
  const ms = txt.match(/(?:(\d+)\s*m)?\s*(?:(\d+)\s*s)?/);
  if (ms && (ms[1] || ms[2])) {
    return Math.min(86400, (Number(ms[1]) || 0) * 60 + (Number(ms[2]) || 0));
  }
  return null;
}

export function formatBytesCompact(bytes) {
  const b = Number(bytes) || 0;
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  return `${(b / (1024 * 1024)).toFixed(2)} MB`;
}

let defaultLabData = null;
let labInitialized = false;
let localArenaOnline = false;
let artifactsMap = {};
let recentDownloads = [];
let scanInFlight = null;

let labState = {
  version: "4.0.0",
  desafiosDir: DEFAULT_DESAFIOS_DIR,
  platforms: [],
  effortLevels: [],
  challenges: [],
  models: [],
  runs: [],
  ui: {
    tab: "arena", // "arena" | "rankings" | "compare" | "challenges"
    arenaChallengeId: "d1-web-visual",
    arenaProviderFilter: "all",
    arenaEffortFilter: "all",
    arenaOnlyWithFiles: false,
    arenaScoreboardSort: "score", // "score" | "time" | "size" | "model"
    arenaCompareSlots: [], // up to 2 slotKeys for 50/50 Split-Screen Duel
    blindMode: false,
    blindSeed: 1,
    timer: {
      running: false,
      startedAt: null,
      accumulatedSec: 0,
      challengeId: "d1-web-visual",
      label: "",
    },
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

function notify() {
  for (const fn of listeners) fn(getLabState());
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

export function isLocalArenaConnected() {
  return localArenaOnline;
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
  const rawLogo = typeof raw.logo === "string" ? raw.logo.trim() : "";
  const logo = rawLogo && isSafeAssetPath(rawLogo) ? rawLogo : inferModelLogo(name, provider);
  return {
    id,
    name,
    provider,
    plan: String(raw.plan || "").trim(),
    color: sanitizeCssColor(raw.color, "#38bdf8"),
    defaultPlatform,
    logo,
  };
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
    `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

  const rawDur = raw.durationSec;
  const durationSec =
    rawDur !== null && rawDur !== undefined && Number.isFinite(Number(rawDur)) && Number(rawDur) >= 0
      ? Math.round(Number(rawDur))
      : null;

  return {
    id,
    modelId,
    challengeId,
    platformId,
    effort,
    isOfficial: Boolean(raw.isOfficial),
    firstTryOk: Boolean(raw.firstTryOk),
    durationSec,
    scores,
    notes: String(raw.notes || "").trim(),
    createdAt: typeof raw.createdAt === "string" && raw.createdAt ? raw.createdAt : new Date().toISOString(),
  };
}

function saveLabLocal() {
  try {
    const payload = {
      version: labState.version,
      models: labState.models,
      runs: labState.runs,
      ui: labState.ui,
      cachedBase: defaultLabData || {
        version: labState.version,
        desafiosDir: labState.desafiosDir,
        platforms: labState.platforms,
        effortLevels: labState.effortLevels,
        challenges: labState.challenges,
        models: labState.models,
      },
    };
    localStorage.setItem(LAB_STORAGE_KEY, JSON.stringify(payload));
    return true;
  } catch (err) {
    console.warn("[AI Center] Falha ao guardar AI Lab em localStorage:", err);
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

  const sourceModels =
    Array.isArray(saved?.models) && saved.models.length ? saved.models : baseData.models || [];

  const seenModels = new Set();
  const models = [];
  for (const m of sourceModels) {
    const clean = normalizeModel(m, platformIds);
    if (clean && !seenModels.has(clean.id)) {
      seenModels.add(clean.id);
      models.push(clean);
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

  const savedTimer = savedUi.timer && typeof savedUi.timer === "object" ? savedUi.timer : {};

  labState = {
    version: baseData.version || "4.0.0",
    desafiosDir:
      typeof baseData.desafiosDir === "string" && baseData.desafiosDir.trim()
        ? baseData.desafiosDir.trim()
        : DEFAULT_DESAFIOS_DIR,
    platforms,
    effortLevels,
    challenges,
    models,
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
      arenaScoreboardSort: ["score", "time", "size", "model"].includes(savedUi.arenaScoreboardSort)
        ? savedUi.arenaScoreboardSort
        : "score",
      arenaCompareSlots: Array.isArray(savedUi.arenaCompareSlots)
        ? savedUi.arenaCompareSlots.map(String).filter(Boolean).slice(0, 2)
        : [],
      blindMode: Boolean(savedUi.blindMode),
      blindSeed: Number.isFinite(Number(savedUi.blindSeed)) ? Number(savedUi.blindSeed) : 1,
      timer: {
        running: Boolean(savedTimer.running),
        startedAt: Number.isFinite(Number(savedTimer.startedAt)) ? Number(savedTimer.startedAt) : null,
        accumulatedSec: Number.isFinite(Number(savedTimer.accumulatedSec))
          ? Math.max(0, Number(savedTimer.accumulatedSec))
          : 0,
        challengeId: challengeMap.has(savedTimer.challengeId)
          ? savedTimer.challengeId
          : challenges[0]?.id || "d1-web-visual",
        label: typeof savedTimer.label === "string" ? savedTimer.label : "",
      },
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
  if (cached?.cachedBase?.challenges?.length) {
    hydrateLab(cached.cachedBase, cached);
    labInitialized = true;
    notify();
    fetchRepoLab()
      .then((repoData) => {
        defaultLabData = repoData;
        hydrateLab(repoData, {
          models: labState.models,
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
    const base = defaultLabData || synced?.cachedBase;
    if (base && synced) {
      hydrateLab(base, synced);
      notify();
    }
  });
}

/* ==================== LOCAL ARENA API (manage.py serve) ==================== */
function applyScanPayload(data) {
  if (!data || !data.ok) return;
  localArenaOnline = true;
  artifactsMap = data.artifacts && typeof data.artifacts === "object" ? data.artifacts : {};
  recentDownloads = Array.isArray(data.downloads) ? data.downloads : [];
  notify();
}

export async function scanLocalArtifacts() {
  if (!isLocalArenaOrigin()) {
    localArenaOnline = false;
    return null;
  }
  if (scanInFlight) return scanInFlight;
  scanInFlight = (async () => {
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 3500) : null;
    try {
      const res = await fetch("/api/lab/scan", {
        cache: "no-cache",
        signal: controller?.signal,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      applyScanPayload(data);
      return data;
    } catch {
      localArenaOnline = false;
      return null;
    } finally {
      if (timer) clearTimeout(timer);
      scanInFlight = null;
    }
  })();
  return scanInFlight;
}

export async function saveLocalArtifact({
  mode = "paste",
  challengeId,
  modelId,
  effortId,
  content = "",
  filename = "",
  downloadFilename = "",
  durationSec = null,
}) {
  if (!isLocalArenaOrigin()) {
    throw new Error('A gravação automática requer o servidor local ("python3 manage.py serve").');
  }
  const mdl = labState.models.find((m) => m.id === modelId);
  const res = await fetch("/api/lab/artifact", {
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
      durationSec,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) {
    throw new Error(data.error || `Falha ao guardar ficheiro (HTTP ${res.status}).`);
  }
  if (data.scan) applyScanPayload(data.scan);
  return data;
}

export async function runDesafio3Tests(modelId, effortId) {
  if (!isLocalArenaOrigin()) {
    throw new Error('O executor automático do Desafio 3 requer "python3 manage.py serve".');
  }
  const mdl = labState.models.find((m) => m.id === modelId);
  const res = await fetch("/api/lab/run-d3", {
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
  if (data.scan) applyScanPayload(data.scan);
  return data.result;
}

/* ==================== STOPWATCH / CRONÓMETRO ==================== */
export function getLabTimerElapsedSec() {
  const t = labState.ui.timer || {};
  let sec = Number(t.accumulatedSec) || 0;
  if (t.running && t.startedAt) {
    sec += Math.max(0, Math.floor((Date.now() - t.startedAt) / 1000));
  }
  return sec;
}

export function startLabTimer({ challengeId, label = "", reset = false } = {}) {
  const cur = labState.ui.timer || {};
  const acc = reset ? 0 : getLabTimerElapsedSec();
  updateLabUi({
    timer: {
      running: true,
      startedAt: Date.now(),
      accumulatedSec: acc,
      challengeId: challengeId || cur.challengeId || labState.ui.arenaChallengeId,
      label: label || cur.label || "",
    },
  });
}

export function pauseLabTimer() {
  const cur = labState.ui.timer || {};
  const acc = getLabTimerElapsedSec();
  updateLabUi({
    timer: {
      ...cur,
      running: false,
      startedAt: null,
      accumulatedSec: acc,
    },
  });
}

export function resetLabTimer() {
  const cur = labState.ui.timer || {};
  updateLabUi({
    timer: {
      ...cur,
      running: false,
      startedAt: null,
      accumulatedSec: 0,
      label: "",
    },
  });
}

/* ==================== BLIND MODE (MODO CEGO) ==================== */
export function getBlindDisplayMap() {
  const models = labState.models || [];
  const seed = labState.ui.blindSeed || 1;
  // Deterministic Fisher-Yates shuffle based on blindSeed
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
    blindSeed: next ? ((labState.ui.blindSeed || 1) + 1) : labState.ui.blindSeed,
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

  // Sync durationSec to local slot meta if server is active
  if (clean.durationSec !== null && isLocalArenaOrigin()) {
    saveLocalArtifact({
      mode: "meta",
      challengeId: clean.challengeId,
      modelId: clean.modelId,
      effortId: clean.effort,
      durationSec: clean.durationSec,
    }).catch(() => {});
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
      const durationSec =
        run?.durationSec ?? (artifact?.durationSec !== undefined ? artifact.durationSec : null);

      sessions.push({
        slotKey,
        challenge,
        model,
        effort,
        artifact: artifact?.exists ? artifact : null,
        d3Result: artifact?.d3Result || null,
        run,
        metrics,
        durationSec,
        hasContent: Boolean(artifact?.exists || run),
      });
    }
  }

  // Compute automatic ClearBench-style winner badges across populated sessions
  const withTime = sessions.filter((s) => s.durationSec !== null && s.durationSec > 0);
  const fastestSec = withTime.length ? Math.min(...withTime.map((s) => s.durationSec)) : null;

  const withScore = sessions.filter((s) => s.metrics);
  const bestScore = withScore.length ? Math.max(...withScore.map((s) => s.metrics.sum)) : null;

  const withSize = sessions.filter((s) => s.artifact?.bytes > 0);
  const smallestBytes = withSize.length ? Math.min(...withSize.map((s) => s.artifact.bytes)) : null;

  for (const s of sessions) {
    s.isFastest = fastestSec !== null && s.durationSec === fastestSec && withTime.length >= 2;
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

  throw new Error("Não foi possível descarregar o ficheiro (servidor local inativo).");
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

  if (isLocalArenaOrigin()) {
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 2500) : null;
    try {
      const res = await fetch("/api/open-desafios", {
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
