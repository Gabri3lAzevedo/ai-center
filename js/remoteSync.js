/**
 * AI Center v7.7 — Motor de Sincronização Segura PC <-> Telemóvel (/api/sync/state)
 * Regras anti-perda de dados:
 *  1. Nunca sobrescreve dados locais pré-existentes no 1.º sync de um origin (!locTs).
 *  2. Só faz auto-pull no 1.º sync se o browser estiver realmente vazio (ex.: telemóvel novo).
 *  3. Só faz auto-push no boot se a secção existir efetivamente em localStorage (nunca empurra
 *     defaults de fábrica de um separador vazio como 127.0.0.1:8090).
 *  4. Guarda sempre um snapshot local de emergência (ai_center_presync_backup_v1) antes de aplicar
 *     qualquer alteração remota.
 */

const SYNC_META_KEY = "ai_center_remote_sync_meta_v1";
const PRESYNC_BACKUP_KEY = "ai_center_presync_backup_v1";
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
        k !== "ai_center_chats_group_v75"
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
      const val = collectSectionData(sec);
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

export async function pushAllLocalSectionsNow() {
  if (!providers) return false;
  const nowIso = new Date().toISOString();
  const stamps = readSectionTimestamps();
  const payloadSections = {};
  for (const sec of ALL_SECTIONS) {
    const data = collectSectionData(sec);
    if (data !== null && data !== undefined) {
      stamps[sec] = nowIso;
      payloadSections[sec] = { updatedAt: nowIso, data };
    }
  }
  writeSectionTimestamps(stamps);
  const res = await fetchSyncJson("/api/sync/state", {
    method: "POST",
    body: { sections: payloadSections },
    timeoutMs: 6000,
  });
  if (res) {
    syncOnline = true;
    lastSyncedAt = res.updatedAt || nowIso;
    return true;
  }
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
  const freshProfile = isBrowserFreshProfile();
  const pulled = [];
  const toPush = {};
  const nowIso = new Date().toISOString();

  // Verifica primeiro se alguma secção vai ser puxada para guardar snapshot de segurança
  const sectionsToPull = [];
  for (const sec of ALL_SECTIONS) {
    const rem = remoteSections[sec];
    const remTs = typeof rem?.updatedAt === "string" ? rem.updatedAt : "";
    const hasRemData = rem && rem.data !== undefined && rem.data !== null;
    const locTs = typeof localStamps[sec] === "string" ? localStamps[sec] : "";
    const hasLocal = hasPersistedLocalDataForSection(sec);

    if (hasRemData) {
      if (locTs && remTs && remTs > locTs) {
        // Este browser já participou no sync e o servidor tem uma versão comprovadamente mais recente
        sectionsToPull.push({ sec, data: rem.data, ts: remTs || nowIso });
      } else if (!locTs && (freshProfile || !hasLocal)) {
        // 1.º sync num browser/telemóvel verdadeiramente vazio -> seguro puxar do servidor
        sectionsToPull.push({ sec, data: rem.data, ts: remTs || nowIso });
      }
      // Se !locTs && hasLocal: NUNCA sobrescreve dados locais pré-existentes!
    } else if (hasLocal) {
      // Servidor ainda não tem esta secção e este browser tem dados reais guardados -> espelhar para servidor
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
            providers.apply[item.sec](item.data);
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
