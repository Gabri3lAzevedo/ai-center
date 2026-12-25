/**
 * AI Center v7.8 — Motor Unificado de Sincronização Segura (Ponte Local + Supabase Cloud 24/7)
 * Regras estritas anti-perda de dados e isolamento por dispositivo:
 *  1. Nunca sobrescreve dados locais pré-existentes no 1.º sync de um origin (!locTs && hasLocal).
 *  2. Guarda sempre um snapshot local de emergência (ai_center_presync_backup_v1) antes de aplicar
 *     qualquer dado remoto.
 *  3. Preferências de layout específicas do ecrã (density, uiDensity, gridColumns, contentWidth,
 *     fontScale, sidebarCollapsed, launchMode, defaultLayout) são SEMPRE locais por dispositivo —
 *     o PC mantém Ultra/8 colunas e o telemóvel mantém o layout mobile sem desformatação!
 *  4. Quando ligado à Supabase Cloud, cada edição grava localmente + na Ponte Local (se ativa) +
 *     na Cloud 24/7 com debounce seguro.
 */

import {
  isCloudSignedIn,
  fetchCloudStateSections,
  upsertCloudStateSections,
} from "./cloudSync.js";

const SYNC_META_KEY = "ai_center_remote_sync_meta_v1";
const PRESYNC_BACKUP_KEY = "ai_center_presync_backup_v1";
const BRIDGE_FALLBACK_BASE = "http://127.0.0.1:8090";
const ALL_SECTIONS = ["catalog", "ideas", "ailab", "blueprint", "prefs"];

export const DEVICE_LOCAL_PREF_KEYS = new Set([
  "density",
  "uiDensity",
  "gridColumns",
  "contentWidth",
  "fontScale",
  "sidebarCollapsed",
  "launchMode",
  "defaultLayout",
]);

let isApplyingRemote = false;
let syncOnline = null;
let lastSyncedAt = "";
const dirtySections = new Set();
let pushTimer = null;
let providers = null;

export function isBridgeSameOriginHost() {
  if (typeof window === "undefined") return false;
  const h = window.location.hostname.toLowerCase();
  return h === "127.0.0.1" || h === "localhost" || h === "::1" || h.endsWith(".ts.net");
}

function isMobileViewport() {
  if (typeof window === "undefined") return false;
  return Boolean(
    window.innerWidth <= 899 || window.matchMedia?.("(pointer: coarse)")?.matches
  );
}

function shouldAttemptLocalBridge() {
  if (isBridgeSameOriginHost()) return true;
  // No telemóvel em github.io nunca existe 127.0.0.1:8090 — evita timeouts inúteis
  if (isMobileViewport()) return false;
  return true;
}

function getSyncBridgeBase() {
  return isBridgeSameOriginHost() ? "" : BRIDGE_FALLBACK_BASE;
}

export function stripDeviceLocalPrefs(rawPrefs) {
  if (!rawPrefs || typeof rawPrefs !== "object") return {};
  const clean = {};
  for (const [k, v] of Object.entries(rawPrefs)) {
    if (!DEVICE_LOCAL_PREF_KEYS.has(k)) clean[k] = v;
  }
  return clean;
}

function readSectionTimestamps() {
  try {
    const raw = localStorage.getItem(SYNC_META_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") return parsed;
    }
  } catch {
    // ignora
  }
  return {};
}

function writeSectionTimestamps(map) {
  try {
    localStorage.setItem(SYNC_META_KEY, JSON.stringify(map));
  } catch {
    // ignora
  }
}

function hasPersistedLocalDataForSection(sec) {
  try {
    const keys = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (k && k.startsWith("ai_center_")) keys.push(k);
    }
    if (sec === "ideas") {
      const raw = localStorage.getItem("ai_center_project_ideas_v1");
      if (!raw) return false;
      const arr = JSON.parse(raw);
      return Array.isArray(arr) && arr.length > 0;
    }
    if (sec === "prefs") {
      return Boolean(localStorage.getItem("ai_center_prefs_v21"));
    }
    if (sec === "ailab") {
      return keys.some((k) => k.includes("ailab") || k.includes("lab"));
    }
    if (sec === "blueprint") {
      return keys.some((k) => k.includes("blueprint"));
    }
    if (sec === "catalog") {
      return keys.some((k) => k.includes("catalog") || k.includes("state"));
    }
  } catch {
    return false;
  }
  return false;
}

function isBrowserFreshProfile() {
  try {
    let dataKeys = 0;
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i) || "";
      if (
        k.startsWith("ai_center_") &&
        k !== SYNC_META_KEY &&
        k !== PRESYNC_BACKUP_KEY &&
        k !== "ai_center_nav_v1" &&
        k !== "ai_center_glow_palette_v414" &&
        k !== "ai_center_chats_group_v75" &&
        !k.startsWith("ai_center_cloud_")
      ) {
        dataKeys += 1;
      }
    }
    return dataKeys === 0;
  } catch {
    return false;
  }
}

function savePreSyncSafetySnapshot() {
  if (!providers) return;
  try {
    const snap = { savedAt: new Date().toISOString(), sections: {} };
    for (const sec of ALL_SECTIONS) {
      const val = collectSectionData(sec, { rawPrefs: true });
      if (val !== null && val !== undefined) snap.sections[sec] = val;
    }
    localStorage.setItem(PRESYNC_BACKUP_KEY, JSON.stringify(snap));
  } catch {
    // ignora
  }
}

export function markLocalSectionUpdated(section, ts = null) {
  if (isApplyingRemote || !ALL_SECTIONS.includes(section)) return;
  const stamps = readSectionTimestamps();
  stamps[section] = ts || new Date().toISOString();
  writeSectionTimestamps(stamps);
  dirtySections.add(section);
  schedulePush();
}

export function isApplyingRemoteSync() {
  return isApplyingRemote;
}

export function getRemoteSyncStatus() {
  return { online: syncOnline, lastSyncedAt, cloud: isCloudSignedIn() };
}

async function fetchLocalBridgeJson(path, { method = "GET", body = null, timeoutMs = 2800 } = {}) {
  if (!shouldAttemptLocalBridge()) return null;
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const headers = { "X-AI-Center-Action": "sync-api" };
    const opts = { method, headers, cache: "no-cache", signal: controller?.signal };
    if (body !== null) {
      headers["Content-Type"] = "application/json";
      opts.body = JSON.stringify(body);
    }
    const res = await fetch(`${getSyncBridgeBase()}${path}`, opts);
    if (!res.ok) return null;
    const data = await res.json().catch(() => null);
    return data && data.ok ? data : null;
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function collectSectionData(sec, { rawPrefs = false } = {}) {
  if (!providers || typeof providers.read?.[sec] !== "function") return null;
  try {
    const val = providers.read[sec]();
    if (sec === "prefs" && !rawPrefs) {
      return stripDeviceLocalPrefs(val);
    }
    return val;
  } catch {
    return null;
  }
}

function schedulePush() {
  if (pushTimer) clearTimeout(pushTimer);
  pushTimer = setTimeout(() => {
    pushTimer = null;
    flushDirtySections().catch(() => {});
  }, 850);
}

export async function flushDirtySections() {
  if (!providers || isApplyingRemote || dirtySections.size === 0) return false;
  const stamps = readSectionTimestamps();
  const payloadSections = {};
  const toFlush = Array.from(dirtySections);
  for (const sec of toFlush) {
    const data = collectSectionData(sec);
    if (data === null || data === undefined) continue;
    const ts = stamps[sec] || new Date().toISOString();
    payloadSections[sec] = { updatedAt: ts, data };
  }
  if (!Object.keys(payloadSections).length) {
    dirtySections.clear();
    return false;
  }

  let anyOk = false;
  const jobs = [];
  if (shouldAttemptLocalBridge()) {
    jobs.push(
      fetchLocalBridgeJson("/api/sync/state", {
        method: "POST",
        body: { sections: payloadSections },
        timeoutMs: 4500,
      }).then((r) => {
        if (r) anyOk = true;
      })
    );
  }
  if (isCloudSignedIn()) {
    jobs.push(
      upsertCloudStateSections(payloadSections)
        .then((ok) => {
          if (ok) anyOk = true;
        })
        .catch(() => {})
    );
  }
  await Promise.all(jobs);

  if (anyOk) {
    for (const sec of toFlush) dirtySections.delete(sec);
    syncOnline = true;
    lastSyncedAt = new Date().toISOString();
    return true;
  }
  syncOnline = false;
  return false;
}

export async function pushAllLocalSectionsNow({ toCloud = true, toLocal = true } = {}) {
  if (!providers) return false;
  const nowIso = new Date().toISOString();
  const stamps = readSectionTimestamps();
  const payloadSections = {};
  for (const sec of ALL_SECTIONS) {
    const data = collectSectionData(sec);
    if (data === null || data === undefined) continue;
    stamps[sec] = nowIso;
    payloadSections[sec] = { updatedAt: nowIso, data };
  }
  writeSectionTimestamps(stamps);

  let okCloud = false;
  let okLocal = false;
  if (toCloud && isCloudSignedIn()) {
    okCloud = await upsertCloudStateSections(payloadSections);
  }
  if (toLocal && shouldAttemptLocalBridge()) {
    const res = await fetchLocalBridgeJson("/api/sync/state", {
      method: "POST",
      body: { sections: payloadSections },
      timeoutMs: 5000,
    });
    okLocal = Boolean(res);
  }
  if (okCloud || okLocal) {
    dirtySections.clear();
    syncOnline = true;
    lastSyncedAt = nowIso;
    return true;
  }
  return false;
}

export async function pullAllFromCloudNow() {
  if (!providers || !isCloudSignedIn()) return { ok: false, pulled: [] };
  const remote = await fetchCloudStateSections();
  if (!remote || !remote.sections) return { ok: false, pulled: [] };

  savePreSyncSafetySnapshot();
  const localStamps = readSectionTimestamps();
  const nowIso = new Date().toISOString();
  const pulled = [];

  isApplyingRemote = true;
  try {
    for (const sec of ALL_SECTIONS) {
      const rem = remote.sections[sec];
      if (!rem || rem.data === undefined || rem.data === null) continue;
      if (typeof providers.apply?.[sec] === "function") {
        const val = sec === "prefs" ? stripDeviceLocalPrefs(rem.data) : rem.data;
        providers.apply[sec](val);
        localStamps[sec] = rem.updatedAt || nowIso;
        pulled.push(sec);
      }
    }
    writeSectionTimestamps(localStamps);
  } finally {
    isApplyingRemote = false;
  }

  lastSyncedAt = nowIso;
  syncOnline = true;
  return { ok: true, pulled };
}

async function mergeFromRemoteSource(remoteSections, { pushBackFn }) {
  const localStamps = readSectionTimestamps();
  const freshProfile = isBrowserFreshProfile();
  const pulled = [];
  const toPush = {};
  const nowIso = new Date().toISOString();
  const sectionsToPull = [];

  for (const sec of ALL_SECTIONS) {
    const rem = remoteSections[sec];
    const remTs = typeof rem?.updatedAt === "string" ? rem.updatedAt : "";
    const hasRemData = rem && rem.data !== undefined && rem.data !== null;
    const locTs = typeof localStamps[sec] === "string" ? localStamps[sec] : "";
    const hasLocal = hasPersistedLocalDataForSection(sec);

    if (hasRemData) {
      if (locTs && remTs && remTs > locTs) {
        sectionsToPull.push({ sec, data: rem.data, ts: remTs || nowIso });
      } else if (!locTs && (freshProfile || !hasLocal)) {
        sectionsToPull.push({ sec, data: rem.data, ts: remTs || nowIso });
      } else if (locTs && (!remTs || locTs > remTs)) {
        const localData = collectSectionData(sec);
        if (localData !== null && localData !== undefined) {
          toPush[sec] = { updatedAt: locTs, data: localData };
        }
      }
    } else if (hasLocal) {
      const localData = collectSectionData(sec);
      if (localData !== null && localData !== undefined) {
        const ts = locTs || nowIso;
        localStamps[sec] = ts;
        toPush[sec] = { updatedAt: ts, data: localData };
      }
    }
  }

  if (sectionsToPull.length > 0) {
    savePreSyncSafetySnapshot();
    isApplyingRemote = true;
    try {
      for (const item of sectionsToPull) {
        if (typeof providers.apply?.[item.sec] === "function") {
          try {
            const val = item.sec === "prefs" ? stripDeviceLocalPrefs(item.data) : item.data;
            providers.apply[item.sec](val);
            localStamps[item.sec] = item.ts;
            pulled.push(item.sec);
          } catch (err) {
            console.warn(`[AI Center Sync] Falha ao aplicar secção "${item.sec}":`, err);
          }
        }
      }
    } finally {
      isApplyingRemote = false;
    }
  }

  writeSectionTimestamps(localStamps);

  const pushed = Object.keys(toPush);
  if (pushed.length > 0 && typeof pushBackFn === "function") {
    await pushBackFn(toPush).catch(() => {});
  }
  return { pulled, pushed };
}

export async function initRemoteStateSync(config) {
  providers = config;
  const pulledSet = new Set();
  const pushedSet = new Set();
  let anyOnline = false;

  // 1. Supabase Cloud 24/7 (prioritário se o utilizador tiver sessão iniciada)
  if (isCloudSignedIn()) {
    const cloud = await fetchCloudStateSections();
    if (cloud && cloud.sections) {
      anyOnline = true;
      const res = await mergeFromRemoteSource(cloud.sections, {
        pushBackFn: (sections) => upsertCloudStateSections(sections),
      });
      res.pulled.forEach((s) => pulledSet.add(s));
      res.pushed.forEach((s) => pushedSet.add(s));
    }
  }

  // 2. Ponte Local 127.0.0.1:8090 (desktop)
  if (shouldAttemptLocalBridge()) {
    const local = await fetchLocalBridgeJson("/api/sync/state", { method: "GET", timeoutMs: 2200 });
    if (local && local.sections) {
      anyOnline = true;
      const res = await mergeFromRemoteSource(local.sections, {
        pushBackFn: (sections) =>
          fetchLocalBridgeJson("/api/sync/state", {
            method: "POST",
            body: { sections },
            timeoutMs: 4500,
          }),
      });
      res.pulled.forEach((s) => pulledSet.add(s));
      res.pushed.forEach((s) => pushedSet.add(s));
    }
  }

  syncOnline = anyOnline;
  if (anyOnline) lastSyncedAt = new Date().toISOString();
  return {
    status: anyOnline ? "synced" : "offline",
    pulled: Array.from(pulledSet),
    pushed: Array.from(pushedSet),
  };
}

let autoPullWired = false;
let lastAutoPullAt = 0;

export function startCloudAutoPull(onPulled, { minIntervalMs = 20_000 } = {}) {
  if (autoPullWired || typeof document === "undefined") return;
  autoPullWired = true;

  const flushNowIfDirty = () => {
    if (dirtySections.size > 0) {
      if (pushTimer) {
        clearTimeout(pushTimer);
        pushTimer = null;
      }
      flushDirtySections().catch(() => {});
    }
  };

  window.addEventListener("pagehide", flushNowIfDirty);
  document.addEventListener("visibilitychange", async () => {
    if (document.hidden) {
      flushNowIfDirty();
      return;
    }
    if (!providers || isApplyingRemote || !isCloudSignedIn()) return;
    if (Date.now() - lastAutoPullAt < minIntervalMs) return;
    lastAutoPullAt = Date.now();
    try {
      const cloud = await fetchCloudStateSections();
      if (!cloud || !cloud.sections) return;
      const res = await mergeFromRemoteSource(cloud.sections, {
        pushBackFn: (sections) => upsertCloudStateSections(sections),
      });
      if (res.pulled.length > 0) {
        lastSyncedAt = new Date().toISOString();
        if (typeof onPulled === "function") onPulled(res.pulled);
      }
    } catch {
      // ignora falha transitória de rede
    }
  });
}
