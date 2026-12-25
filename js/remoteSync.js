/**
 * AI Center v7.14 — Motor Unificado de Sincronização Segura (Ponte Local + Supabase Cloud 24/7)
 * Melhorias v7.14 (P0 + P1 + P2):
 *  1. Comparação estrita por epoch numérico (toEpochMs) em vez de strings ISO ("Z" vs "+00:00").
 *  2. Filas independentes por destino: pendingCloudSections persistida em localStorage (nunca descarta
 *     alterações offline no PC só porque 127.0.0.1:8090 respondeu 200).
 *  3. Deduplicação por hash FNV-1a antes de cada envio + suporte a keepalive: true em pagehide.
 *  4. Fonte de verdade única no arranque: com Cloud ligada, Supabase manda e app_state.json funciona
 *     como espelho write-through local (elimina conflitos de duplo merge).
 */

import {
  isCloudSignedIn,
  fetchCloudStateSections,
  upsertCloudStateSections,
} from "./cloudSync.js";
import {
  isLocalBridgeHost,
  isMobileViewport,
  toEpochMs,
  fnv1aHash,
} from "./env.js";

const SYNC_META_KEY = "ai_center_remote_sync_meta_v1";
const PRESYNC_BACKUP_KEY = "ai_center_presync_backup_v1";
const PENDING_CLOUD_KEY = "ai_center_pending_cloud_v1";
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
const dirtyLocalSections = new Set();
const lastPushedHash = { local: {}, cloud: {} };
let pushTimer = null;
let providers = null;

export function isBridgeSameOriginHost() {
  return isLocalBridgeHost();
}

function shouldAttemptLocalBridge() {
  if (isLocalBridgeHost()) return true;
  if (isMobileViewport()) return false;
  return true;
}

function getSyncBridgeBase() {
  return isLocalBridgeHost() ? "" : BRIDGE_FALLBACK_BASE;
}

export function stripDeviceLocalPrefs(rawPrefs) {
  if (!rawPrefs || typeof rawPrefs !== "object") return {};
  const clean = {};
  for (const [k, v] of Object.entries(rawPrefs)) {
    if (!DEVICE_LOCAL_PREF_KEYS.has(k)) clean[k] = v;
  }
  return clean;
}

function readJsonMap(key) {
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") return parsed;
    }
  } catch {
    // ignora
  }
  return {};
}

function writeJsonMap(key, map) {
  try {
    localStorage.setItem(key, JSON.stringify(map));
  } catch {
    // ignora
  }
}

function readSectionTimestamps() {
  return readJsonMap(SYNC_META_KEY);
}

function writeSectionTimestamps(map) {
  writeJsonMap(SYNC_META_KEY, map);
}

function readPendingCloudSet() {
  try {
    const raw = localStorage.getItem(PENDING_CLOUD_KEY);
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return new Set();
    return new Set(arr.filter((s) => ALL_SECTIONS.includes(s)));
  } catch {
    return new Set();
  }
}

function writePendingCloudSet(setObj) {
  try {
    const arr = Array.from(setObj).filter((s) => ALL_SECTIONS.includes(s));
    if (!arr.length) localStorage.removeItem(PENDING_CLOUD_KEY);
    else localStorage.setItem(PENDING_CLOUD_KEY, JSON.stringify(arr));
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
        k !== PENDING_CLOUD_KEY &&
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
  dirtyLocalSections.add(section);
  if (isCloudSignedIn()) {
    const pend = readPendingCloudSet();
    pend.add(section);
    writePendingCloudSet(pend);
  }
  schedulePush();
}

export function isApplyingRemoteSync() {
  return isApplyingRemote;
}

export function getRemoteSyncStatus() {
  return {
    online: syncOnline,
    lastSyncedAt,
    cloud: isCloudSignedIn(),
    pendingCloudCount: readPendingCloudSet().size,
  };
}

async function fetchLocalBridgeJson(
  path,
  { method = "GET", body = null, timeoutMs = 2800, keepalive = false } = {}
) {
  if (!shouldAttemptLocalBridge()) return null;
  const serialized = body !== null ? JSON.stringify(body) : undefined;
  const safeKeepalive = Boolean(keepalive && (!serialized || serialized.length < 58_000));
  const controller = !safeKeepalive && typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const headers = { "X-AI-Center-Action": "sync-api" };
    if (serialized !== undefined) headers["Content-Type"] = "application/json";
    const opts = {
      method,
      headers,
      cache: "no-cache",
      body: serialized,
      keepalive: safeKeepalive,
      signal: controller?.signal,
    };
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

function buildChangedPayload(sectionNames, destKey, stamps) {
  const payload = {};
  const hashes = {};
  for (const sec of sectionNames) {
    const data = collectSectionData(sec);
    if (data === null || data === undefined) continue;
    const h = fnv1aHash(JSON.stringify(data));
    if (lastPushedHash[destKey][sec] === h) continue;
    hashes[sec] = h;
    payload[sec] = { updatedAt: stamps[sec] || new Date().toISOString(), data };
  }
  return { payload, hashes };
}

function schedulePush() {
  if (pushTimer) clearTimeout(pushTimer);
  pushTimer = setTimeout(() => {
    pushTimer = null;
    flushDirtySections().catch(() => {});
  }, 850);
}

export async function flushDirtySections({ keepalive = false } = {}) {
  if (!providers || isApplyingRemote) return false;
  const stamps = readSectionTimestamps();
  const localList = Array.from(dirtyLocalSections);
  const pendingCloudSet = readPendingCloudSet();
  const cloudList = isCloudSignedIn() ? Array.from(pendingCloudSet) : [];

  if (!localList.length && !cloudList.length) return false;

  let localOk = false;
  let cloudOk = false;
  const jobs = [];

  if (localList.length && shouldAttemptLocalBridge()) {
    const { payload, hashes } = buildChangedPayload(localList, "local", stamps);
    const keys = Object.keys(payload);
    if (!keys.length) {
      localList.forEach((s) => dirtyLocalSections.delete(s));
    } else {
      jobs.push(
        fetchLocalBridgeJson("/api/sync/state", {
          method: "POST",
          body: { sections: payload },
          timeoutMs: 4500,
          keepalive,
        }).then((r) => {
          if (r) {
            localOk = true;
            for (const sec of keys) {
              lastPushedHash.local[sec] = hashes[sec];
              dirtyLocalSections.delete(sec);
            }
          }
        })
      );
    }
  } else if (localList.length && !shouldAttemptLocalBridge()) {
    dirtyLocalSections.clear();
  }

  if (cloudList.length && isCloudSignedIn()) {
    const { payload, hashes } = buildChangedPayload(cloudList, "cloud", stamps);
    const keys = Object.keys(payload);
    if (!keys.length) {
      cloudList.forEach((s) => pendingCloudSet.delete(s));
      writePendingCloudSet(pendingCloudSet);
    } else {
      jobs.push(
        upsertCloudStateSections(payload, { keepalive })
          .then((ok) => {
            if (ok) {
              cloudOk = true;
              const curPend = readPendingCloudSet();
              for (const sec of keys) {
                lastPushedHash.cloud[sec] = hashes[sec];
                curPend.delete(sec);
              }
              writePendingCloudSet(curPend);
            }
          })
          .catch(() => {})
      );
    }
  }

  await Promise.all(jobs);

  const anyOk = localOk || cloudOk;
  if (anyOk) {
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
  const sectionHashes = {};
  for (const sec of ALL_SECTIONS) {
    const data = collectSectionData(sec);
    if (data === null || data === undefined) continue;
    stamps[sec] = nowIso;
    payloadSections[sec] = { updatedAt: nowIso, data };
    sectionHashes[sec] = fnv1aHash(JSON.stringify(data));
  }
  writeSectionTimestamps(stamps);

  let okCloud = false;
  let okLocal = false;
  if (toCloud && isCloudSignedIn()) {
    okCloud = await upsertCloudStateSections(payloadSections);
    if (okCloud) {
      Object.assign(lastPushedHash.cloud, sectionHashes);
      writePendingCloudSet(new Set());
    }
  }
  if (toLocal && shouldAttemptLocalBridge()) {
    const res = await fetchLocalBridgeJson("/api/sync/state", {
      method: "POST",
      body: { sections: payloadSections },
      timeoutMs: 5000,
    });
    okLocal = Boolean(res);
    if (okLocal) {
      Object.assign(lastPushedHash.local, sectionHashes);
      dirtyLocalSections.clear();
    }
  }
  if (okCloud || okLocal) {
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
        lastPushedHash.cloud[sec] = fnv1aHash(JSON.stringify(val));
        pulled.push(sec);
      }
    }
    writeSectionTimestamps(localStamps);
    writePendingCloudSet(new Set());
  } finally {
    isApplyingRemote = false;
  }

  if (pulled.length > 0 && shouldAttemptLocalBridge()) {
    const mirror = {};
    for (const sec of pulled) {
      const data = collectSectionData(sec);
      if (data !== null && data !== undefined) {
        mirror[sec] = { updatedAt: localStamps[sec] || nowIso, data };
      }
    }
    if (Object.keys(mirror).length) {
      fetchLocalBridgeJson("/api/sync/state", {
        method: "POST",
        body: { sections: mirror },
        timeoutMs: 4000,
      }).catch(() => {});
    }
  }

  lastSyncedAt = nowIso;
  syncOnline = true;
  return { ok: true, pulled };
}

async function mergeFromRemoteSource(remoteSections, { pushBackFn, destKey = "cloud" }) {
  const localStamps = readSectionTimestamps();
  const freshProfile = isBrowserFreshProfile();
  const pulled = [];
  const toPush = {};
  const nowIso = new Date().toISOString();
  const sectionsToPull = [];

  for (const sec of ALL_SECTIONS) {
    const rem = remoteSections[sec];
    const remTs = typeof rem?.updatedAt === "string" ? rem.updatedAt : "";
    const remMs = toEpochMs(remTs);
    const hasRemData = rem && rem.data !== undefined && rem.data !== null;
    const locTs = typeof localStamps[sec] === "string" ? localStamps[sec] : "";
    const locMs = toEpochMs(locTs);
    const hasLocal = hasPersistedLocalDataForSection(sec);

    if (hasRemData) {
      if (locMs > 0 && remMs > 0 && remMs > locMs) {
        sectionsToPull.push({ sec, data: rem.data, ts: remTs || nowIso });
      } else if (locMs === 0 && (freshProfile || !hasLocal)) {
        sectionsToPull.push({ sec, data: rem.data, ts: remTs || nowIso });
      } else if (locMs > 0 && (remMs === 0 || locMs > remMs)) {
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
            lastPushedHash[destKey][item.sec] = fnv1aHash(JSON.stringify(val));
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
    const okPush = await pushBackFn(toPush).catch(() => false);
    if (okPush) {
      for (const sec of pushed) {
        lastPushedHash[destKey][sec] = fnv1aHash(JSON.stringify(toPush[sec].data));
      }
    }
  }
  return { pulled, pushed };
}

export async function initRemoteStateSync(config) {
  providers = config;
  const pulledSet = new Set();
  const pushedSet = new Set();
  let anyOnline = false;

  if (isCloudSignedIn()) {
    if (readPendingCloudSet().size > 0) {
      await flushDirtySections().catch(() => {});
    }
    const cloud = await fetchCloudStateSections();
    if (cloud && cloud.sections) {
      anyOnline = true;
      const res = await mergeFromRemoteSource(cloud.sections, {
        pushBackFn: (sections) => upsertCloudStateSections(sections),
        destKey: "cloud",
      });
      res.pulled.forEach((s) => pulledSet.add(s));
      res.pushed.forEach((s) => pushedSet.add(s));

      if (shouldAttemptLocalBridge() && (res.pulled.length > 0 || res.pushed.length > 0)) {
        const stamps = readSectionTimestamps();
        const mirror = {};
        for (const sec of new Set([...res.pulled, ...res.pushed])) {
          const data = collectSectionData(sec);
          if (data !== null && data !== undefined) {
            mirror[sec] = { updatedAt: stamps[sec] || new Date().toISOString(), data };
          }
        }
        if (Object.keys(mirror).length) {
          fetchLocalBridgeJson("/api/sync/state", {
            method: "POST",
            body: { sections: mirror },
            timeoutMs: 4000,
          }).catch(() => {});
        }
      }
    }
  } else if (shouldAttemptLocalBridge()) {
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
        destKey: "local",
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

  const flushNowIfDirty = (useKeepalive = false) => {
    if (dirtyLocalSections.size > 0 || (isCloudSignedIn() && readPendingCloudSet().size > 0)) {
      if (pushTimer) {
        clearTimeout(pushTimer);
        pushTimer = null;
      }
      flushDirtySections({ keepalive: useKeepalive }).catch(() => {});
    }
  };

  window.addEventListener("pagehide", () => flushNowIfDirty(true));
  document.addEventListener("visibilitychange", async () => {
    if (document.hidden) {
      flushNowIfDirty(true);
      return;
    }
    if (!providers || isApplyingRemote || !isCloudSignedIn()) return;
    if (readPendingCloudSet().size > 0) {
      await flushDirtySections().catch(() => {});
    }
    if (Date.now() - lastAutoPullAt < minIntervalMs) return;
    lastAutoPullAt = Date.now();
    try {
      const cloud = await fetchCloudStateSections();
      if (!cloud || !cloud.sections) return;
      const res = await mergeFromRemoteSource(cloud.sections, {
        pushBackFn: (sections) => upsertCloudStateSections(sections),
        destKey: "cloud",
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
