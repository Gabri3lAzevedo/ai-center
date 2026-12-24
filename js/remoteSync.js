/**
 * AI Center v7.6 — Motor de Sincronização Unificada PC <-> Telemóvel (/api/sync/state)
 * - Sincroniza por secção (catalog, ideas, ailab, blueprint, prefs) com timestamps individuais.
 * - Funciona em 127.0.0.1:8090, Tailscale HTTPS (*.ts.net) e GitHub Pages desktop.
 * - Zero conflitos de eco (flag isApplyingRemote) e debounce seguro para escritas contínuas.
 */

const SYNC_META_KEY = "ai_center_remote_sync_meta_v1";
const BRIDGE_FALLBACK_BASE = "http://127.0.0.1:8090";
const ALL_SECTIONS = ["catalog", "ideas", "ailab", "blueprint", "prefs"];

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

function getSyncBridgeBase() {
  return isBridgeSameOriginHost() ? "" : BRIDGE_FALLBACK_BASE;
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
  return { online: syncOnline, lastSyncedAt };
}

async function fetchSyncJson(path, { method = "GET", body = null, timeoutMs = 3500 } = {}) {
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

function collectSectionData(sec) {
  if (!providers || typeof providers.read?.[sec] !== "function") return null;
  try {
    return providers.read[sec]();
  } catch {
    return null;
  }
}

function schedulePush() {
  if (pushTimer) clearTimeout(pushTimer);
  pushTimer = setTimeout(() => {
    pushTimer = null;
    flushDirtySections().catch(() => {});
  }, 750);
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
  const res = await fetchSyncJson("/api/sync/state", {
    method: "POST",
    body: { sections: payloadSections },
    timeoutMs: 5000,
  });
  if (res) {
    for (const sec of toFlush) dirtySections.delete(sec);
    syncOnline = true;
    lastSyncedAt = res.updatedAt || new Date().toISOString();
    return true;
  }
  syncOnline = false;
  return false;
}

export async function initRemoteStateSync(config) {
  providers = config;
  const remote = await fetchSyncJson("/api/sync/state", { method: "GET", timeoutMs: 2800 });
  if (!remote) {
    syncOnline = false;
    return { status: "offline", pulled: [], pushed: [] };
  }

  syncOnline = true;
  const remoteSections = remote.sections && typeof remote.sections === "object" ? remote.sections : {};
  const localStamps = readSectionTimestamps();
  const pulled = [];
  const toPush = {};
  const nowIso = new Date().toISOString();

  isApplyingRemote = true;
  try {
    for (const sec of ALL_SECTIONS) {
      const rem = remoteSections[sec];
      const remTs = typeof rem?.updatedAt === "string" ? rem.updatedAt : "";
      const hasRemData = rem && rem.data !== undefined && rem.data !== null;
      const locTs = typeof localStamps[sec] === "string" ? localStamps[sec] : "";

      if (hasRemData && (!locTs || (remTs && remTs > locTs))) {
        if (typeof providers.apply?.[sec] === "function") {
          try {
            providers.apply[sec](rem.data);
            localStamps[sec] = remTs || nowIso;
            pulled.push(sec);
          } catch (err) {
            console.warn(`[AI Center Sync] Falha ao aplicar secção "${sec}":`, err);
          }
        }
      } else if (!hasRemData || (locTs && (!remTs || locTs > remTs))) {
        const localData = collectSectionData(sec);
        if (localData !== null && localData !== undefined) {
          const ts = locTs || nowIso;
          localStamps[sec] = ts;
          toPush[sec] = { updatedAt: ts, data: localData };
        }
      }
    }
    writeSectionTimestamps(localStamps);
  } finally {
    isApplyingRemote = false;
  }

  const pushed = Object.keys(toPush);
  if (pushed.length > 0) {
    await fetchSyncJson("/api/sync/state", {
      method: "POST",
      body: { sections: toPush },
      timeoutMs: 5000,
    });
  }

  lastSyncedAt = new Date().toISOString();
  return { status: "synced", pulled, pushed };
}
