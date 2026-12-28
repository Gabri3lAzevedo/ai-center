/**
 * AI Center v7.14 — Cliente Supabase REST Puro (Cloud Sync 24/7 Sem VPN)
 * Melhorias v7.14 (P0 + P1):
 *  - Web Locks API (navigator.locks) na rotação de refresh_token para impedir corrida multi-tab.
 *  - signOutCloud() revoga a sessão no GoTrue (/auth/v1/logout) em best-effort com keepalive.
 *  - Suporte a keepalive: true em upserts de saída (< 58 KB) para pagehide fiável.
 *  - Eliminação de N+1 DELETEs em pushCloudChatsSnapshot() usando batch DELETE (?chat_id=in.(...)).
 */

const CLOUD_CFG_KEY = "ai_center_cloud_cfg_v1";
const CLOUD_AUTH_KEY = "ai_center_cloud_auth_v1";
const CLOUD_STATUS_KEY = "ai_center_cloud_status_v1";
const REFRESH_LOCK_NAME = "ai_center_cloud_refresh_v1";

let refreshInFlight = null;

function readJsonLs(key) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function writeJsonLs(key, obj) {
  try {
    if (obj === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(obj));
    return true;
  } catch {
    return false;
  }
}

export function normalizeSupabaseUrl(rawUrl) {
  const s = String(rawUrl || "").trim().replace(/\/+$/, "");
  if (!s) return "";
  try {
    const u = new URL(s);
    if (u.protocol !== "https:") return "";
    return `${u.protocol}//${u.host}`;
  } catch {
    return "";
  }
}

export function getCloudConfig() {
  const cfg = readJsonLs(CLOUD_CFG_KEY) || {};
  return {
    url: normalizeSupabaseUrl(cfg.url || ""),
    anonKey: String(cfg.anonKey || "").trim(),
    email: String(cfg.email || "").trim(),
  };
}

export function saveCloudConfig({ url, anonKey, email = "" }) {
  const cleanUrl = normalizeSupabaseUrl(url);
  const cleanKey = String(anonKey || "").trim();
  if (!cleanUrl) throw new Error('URL Supabase inválido (usa "https://<id>.supabase.co").');
  if (cleanKey.length < 20) throw new Error("Chave pública (Anon / Publishable Key) inválida.");
  const prev = getCloudConfig();
  writeJsonLs(CLOUD_CFG_KEY, {
    url: cleanUrl,
    anonKey: cleanKey,
    email: String(email || prev.email || "").trim(),
  });
  return getCloudConfig();
}

function getAuthSession() {
  return readJsonLs(CLOUD_AUTH_KEY);
}

function saveAuthSession(sess) {
  writeJsonLs(CLOUD_AUTH_KEY, sess);
}

function recordCloudStatus(patch) {
  const prev = readJsonLs(CLOUD_STATUS_KEY) || {};
  writeJsonLs(CLOUD_STATUS_KEY, { ...prev, ...patch });
}

export function isCloudSignedIn() {
  const cfg = getCloudConfig();
  const sess = getAuthSession();
  return Boolean(cfg.url && cfg.anonKey && sess?.access_token && sess?.user_id);
}

export function getCloudStatus() {
  const cfg = getCloudConfig();
  const sess = getAuthSession();
  const st = readJsonLs(CLOUD_STATUS_KEY) || {};
  return {
    configured: Boolean(cfg.url && cfg.anonKey),
    signedIn: Boolean(cfg.url && cfg.anonKey && sess?.access_token && sess?.user_id),
    url: cfg.url,
    anonKey: cfg.anonKey,
    email: sess?.email || cfg.email || "",
    userId: sess?.user_id || "",
    lastSyncedAt: st.lastSyncedAt || "",
    lastChatsSyncedAt: st.lastChatsSyncedAt || "",
    lastError: st.lastError || "",
  };
}

export function exportCloudPairingPayload() {
  const cfg = getCloudConfig();
  const sess = getAuthSession();
  if (!cfg.url || !cfg.anonKey) {
    throw new Error("Configura primeiro o URL e a Anon Key do Supabase.");
  }
  return JSON.stringify({
    app: "ai-center-cloud-config",
    url: cfg.url,
    anonKey: cfg.anonKey,
    email: sess?.email || cfg.email || "",
  });
}

export function parseCloudPairingPayload(rawText) {
  const parsed = JSON.parse(String(rawText || "").trim());
  if (!parsed || typeof parsed !== "object") {
    throw new Error("Texto de configuração inválido.");
  }
  const url = normalizeSupabaseUrl(parsed.url);
  const anonKey = String(parsed.anonKey || "").trim();
  const email = String(parsed.email || "").trim();
  if (!url || anonKey.length < 20) {
    throw new Error("Configuração Supabase incompleta (falta URL ou Anon Key).");
  }
  saveCloudConfig({ url, anonKey, email });
  return { url, anonKey, email };
}

async function fetchWithTimeout(url, opts = {}, timeoutMs = 8000) {
  if (opts.keepalive) {
    return fetch(url, opts);
  }
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    return await fetch(url, { ...opts, signal: controller?.signal });
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function signInCloud({ url, anonKey, email, password }) {
  const cfg = saveCloudConfig({ url, anonKey, email });
  const cleanEmail = String(email || "").trim();
  const cleanPass = String(password || "");
  if (!cleanEmail || !cleanPass) {
    throw new Error("Preenche o e-mail e a palavra-passe da tua conta Supabase.");
  }

  const res = await fetchWithTimeout(
    `${cfg.url}/auth/v1/token?grant_type=password`,
    {
      method: "POST",
      headers: {
        apikey: cfg.anonKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ email: cleanEmail, password: cleanPass }),
    },
    10000
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token || !data.user?.id) {
    const msg = data.error_description || data.msg || data.message || `Erro HTTP ${res.status}`;
    recordCloudStatus({ lastError: msg });
    throw new Error(`Falha no login Supabase: ${msg}`);
  }

  const expiresIn = Number(data.expires_in || 3600);
  saveAuthSession({
    access_token: data.access_token,
    refresh_token: data.refresh_token || "",
    expires_at: Date.now() + expiresIn * 1000,
    user_id: data.user.id,
    email: data.user.email || cleanEmail,
  });
  recordCloudStatus({ lastError: "" });
  return getCloudStatus();
}

export function signOutCloud() {
  const cfg = getCloudConfig();
  const sess = getAuthSession();
  saveAuthSession(null);
  recordCloudStatus({ lastError: "" });
  if (typeof window !== "undefined") {
    try {
      window.dispatchEvent(new CustomEvent("aicenter:cloud-signout"));
    } catch {
      // ignora
    }
  }
  if (cfg.url && cfg.anonKey && sess?.access_token) {
    fetch(`${cfg.url}/auth/v1/logout`, {
      method: "POST",
      headers: {
        apikey: cfg.anonKey,
        Authorization: `Bearer ${sess.access_token}`,
      },
      keepalive: true,
    }).catch(() => {});
  }
}

async function performRefreshLocked(staleAccessToken = "") {
  const cfg = getCloudConfig();
  const sess = getAuthSession();
  if (!cfg.url || !cfg.anonKey || !sess?.refresh_token) return null;

  if (
    sess.access_token &&
    sess.access_token !== staleAccessToken &&
    Number(sess.expires_at || 0) - Date.now() >= 90_000
  ) {
    return sess;
  }

  try {
    const res = await fetchWithTimeout(
      `${cfg.url}/auth/v1/token?grant_type=refresh_token`,
      {
        method: "POST",
        headers: {
          apikey: cfg.anonKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ refresh_token: sess.refresh_token }),
      },
      8000
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.access_token) {
      const latest = getAuthSession();
      if (
        latest?.access_token &&
        latest.access_token !== sess.access_token &&
        Number(latest.expires_at || 0) > Date.now()
      ) {
        return latest;
      }
      if (res.status === 400 || res.status === 401) {
        saveAuthSession(null);
        recordCloudStatus({ lastError: "Sessão expirada — inicia sessão novamente." });
      }
      return null;
    }
    const expiresIn = Number(data.expires_in || 3600);
    const updated = {
      access_token: data.access_token,
      refresh_token: data.refresh_token || sess.refresh_token,
      expires_at: Date.now() + expiresIn * 1000,
      user_id: data.user?.id || sess.user_id,
      email: data.user?.email || sess.email,
    };
    saveAuthSession(updated);
    recordCloudStatus({ lastError: "" });
    return updated;
  } catch {
    return null;
  }
}

async function refreshSessionToken(staleAccessToken = "") {
  if (refreshInFlight) return refreshInFlight;
  const run = async () => {
    if (typeof navigator !== "undefined" && navigator.locks?.request) {
      return navigator.locks.request(REFRESH_LOCK_NAME, () => performRefreshLocked(staleAccessToken));
    }
    return performRefreshLocked(staleAccessToken);
  };
  refreshInFlight = run().finally(() => {
    refreshInFlight = null;
  });
  return refreshInFlight;
}

/* AI_CENTER_V88_SYNC_ENGINE */
async function getValidAuth({ syncOnly = false } = {}) {
  const cfg = getCloudConfig();
  let sess = getAuthSession();
  if (!cfg.url || !cfg.anonKey || !sess?.access_token || !sess?.user_id) return null;
  const remainingMs = Number(sess.expires_at || 0) - Date.now();
  if (syncOnly) {
    if (remainingMs > 2_000) return { cfg, sess };
    return null;
  }
  if (remainingMs < 90_000) {
    const refreshed = await refreshSessionToken(sess.access_token);
    if (refreshed) sess = refreshed;
    else if (Number(sess.expires_at || 0) <= Date.now()) return null;
  }
  return { cfg, sess };
}

async function restRequest(
  path,
  { method = "GET", body = null, prefer = "", timeoutMs = 8000, keepalive = false } = {}
) {
  const auth = await getValidAuth({ syncOnly: keepalive });
  if (!auth) return null;
  const { cfg, sess } = auth;
  const headers = {
    apikey: cfg.anonKey,
    Authorization: `Bearer ${sess.access_token}`,
  };
  let serialized = undefined;
  if (body !== null) {
    headers["Content-Type"] = "application/json";
    serialized = JSON.stringify(body);
  }
  if (prefer) headers.Prefer = prefer;

  const safeKeepalive = Boolean(keepalive && (!serialized || serialized.length < 58_000));

  let res = await fetchWithTimeout(
    `${cfg.url}/rest/v1${path}`,
    {
      method,
      headers,
      cache: "no-cache",
      body: serialized,
      keepalive: safeKeepalive,
    },
    timeoutMs
  );

  if (res.status === 401 && sess.refresh_token && !safeKeepalive) {
    const renewed = await refreshSessionToken(sess.access_token);
    if (!renewed) return null;
    headers.Authorization = `Bearer ${renewed.access_token}`;
    res = await fetchWithTimeout(
      `${cfg.url}/rest/v1${path}`,
      {
        method,
        headers,
        cache: "no-cache",
        body: serialized,
      },
      timeoutMs
    );
  }

  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    const msg = errBody.message || errBody.hint || `HTTP ${res.status}`;
    recordCloudStatus({ lastError: msg });
    throw new Error(msg);
  }
  if (res.status === 204) return { ok: true };
  const txt = await res.text();
  if (!txt) return { ok: true };
  return JSON.parse(txt);
}

export async function fetchCloudStateSections() {
  try {
    const rows = await restRequest("/ai_center_state?select=section,data,updated_at", {
      method: "GET",
      timeoutMs: 6500,
    });
    if (!Array.isArray(rows)) return null;
    const sections = {};
    for (const r of rows) {
      if (r && typeof r.section === "string" && r.data !== undefined) {
        sections[r.section] = {
          updatedAt: String(r.updated_at || ""),
          data: r.data,
        };
      }
    }
    recordCloudStatus({ lastError: "" });
    return { ok: true, sections };
  } catch {
    return null;
  }
}

export async function upsertCloudStateSections(sectionsMap, { keepalive = false } = {}) {
  const auth = await getValidAuth({ syncOnly: keepalive });
  if (!auth || !sectionsMap || typeof sectionsMap !== "object") return false;
  const userId = auth.sess.user_id;
  const rows = [];
  for (const [section, entry] of Object.entries(sectionsMap)) {
    if (!entry || entry.data === undefined) continue;
    rows.push({
      user_id: userId,
      section,
      data: entry.data,
      updated_at: entry.updatedAt || new Date().toISOString(),
    });
  }
  if (!rows.length) return true;

  // Em pagehide/keepalive, enviar cada secção em pedido separado impede que uma secção >58KB (ex.: ailab)
  // desative keepalive para secções críticas mais leves (ideas, catalog, blueprint, prefs).
  if (keepalive && rows.length > 1) {
    const results = await Promise.allSettled(
      rows.map((row) =>
        restRequest("/ai_center_state?on_conflict=user_id,section", {
          method: "POST",
          body: [row],
          prefer: "resolution=merge-duplicates,return=minimal",
          timeoutMs: 9000,
          keepalive: true,
        })
      )
    );
    const allOk = results.every((r) => r.status === "fulfilled" && r.value !== null);
    if (allOk) {
      recordCloudStatus({ lastSyncedAt: new Date().toISOString(), lastError: "" });
    }
    return allOk;
  }

  const res = await restRequest("/ai_center_state?on_conflict=user_id,section", {
    method: "POST",
    body: rows,
    prefer: "resolution=merge-duplicates,return=minimal",
    timeoutMs: 9000,
    keepalive,
  });
  if (!res) return false;
  const nowIso = new Date().toISOString();
  recordCloudStatus({ lastSyncedAt: nowIso, lastError: "" });
  return true;
}

function compactThreadForCloud(th) {
  if (!th || !th.id) return null;
  return {
    id: th.id,
    platform: th.platform || "gemini",
    external_id: th.external_id || "",
    title: String(th.title || "").slice(0, 220),
    url: String(th.url || "").slice(0, 500),
    folder_id: th.folder_id || "utilitarios",
    status: th.status || "active",
    generation: Number(th.generation || 1),
    lineage_root_id: th.lineage_root_id || th.id,
    parent_chat_id: th.parent_chat_id || null,
    lineage_size: Number(th.lineage_size || 1),
    pinned_in_gemini: Boolean(th.pinned_in_gemini),
    pinned_in_hub: Boolean(th.pinned_in_hub),
    sort_order: Number(th.sort_order || 0),
    turns_count: Number(th.turns_count || 0),
    total_chars: Number(th.total_chars || 0),
    est_tokens: Number(th.est_tokens || 0),
    is_complete_history: Boolean(th.is_complete_history),
    context_health: th.context_health || "unknown",
    checkpoints_count: Number(th.checkpoints_count || 0),
    days_since_activity: Number(th.days_since_activity || 0),
    last_activity_at: String(th.last_activity_at || ""),
    last_synced_at: String(th.last_synced_at || ""),
    summary: String(th.summary || "").slice(0, 1400),
    current_state: String(th.current_state || "").slice(0, 1400),
    decisions: Array.isArray(th.decisions) ? th.decisions.slice(0, 14).map((d) => String(d || "").slice(0, 320)) : [],
    notes: String(th.notes || "").slice(0, 1400),
    tags: Array.isArray(th.tags) ? th.tags.slice(0, 12) : [],
    linked_tool_id: th.linked_tool_id || "",
  };
}

export async function pushCloudChatsSnapshot({ threads = [], folders = [], counts = {}, lifetime = {}, allowClearAll = false }) {
  const auth = await getValidAuth();
  if (!auth) return false;
  const userId = auth.sess.user_id;
  const nowIso = new Date().toISOString();

  await restRequest("/ai_center_chats_meta?on_conflict=user_id", {
    method: "POST",
    body: [{
      user_id: userId,
      folders: Array.isArray(folders) ? folders : [],
      counts: counts || {},
      lifetime: lifetime || {},
      updated_at: nowIso,
    }],
    prefer: "resolution=merge-duplicates,return=minimal",
    timeoutMs: 8000,
  });

  const cleanRows = (Array.isArray(threads) ? threads : [])
    .map(compactThreadForCloud)
    .filter(Boolean)
    .map((c) => ({
      user_id: userId,
      chat_id: c.id,
      payload: c,
      last_activity_at: c.last_activity_at || "",
      updated_at: nowIso,
    }));

  for (let i = 0; i < cleanRows.length; i += 50) {
    await restRequest("/ai_center_chats_snapshot?on_conflict=user_id,chat_id", {
      method: "POST",
      body: cleanRows.slice(i, i + 50),
      prefer: "resolution=merge-duplicates,return=minimal",
      timeoutMs: 10000,
    });
  }

  // Batch DELETE (1 pedido HTTP por cada 40 IDs obsoletos em vez de N+1 pedidos sequenciais)
  try {
    const existing = await restRequest("/ai_center_chats_snapshot?select=chat_id", {
      method: "GET",
      timeoutMs: 5000,
    });
    if (Array.isArray(existing) && (cleanRows.length > 0 || allowClearAll)) {
      const keepSet = new Set(cleanRows.map((r) => r.chat_id));
      const staleIds = existing.map((r) => r.chat_id).filter((id) => id && !keepSet.has(id));
      for (let i = 0; i < staleIds.length; i += 40) {
        const batch = staleIds.slice(i, i + 40);
        const inExpr = batch
          .map((id) => `"${String(id).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`)
          .join(",");
        await restRequest(`/ai_center_chats_snapshot?chat_id=in.(${encodeURIComponent(inExpr)})`, {
          method: "DELETE",
          timeoutMs: 6000,
        }).catch(() => {});
      }
    }
  } catch {
    // limpeza best-effort
  }

  recordCloudStatus({ lastChatsSyncedAt: nowIso, lastError: "" });
  return true;
}

export async function fetchCloudChatsSnapshot() {
  const auth = await getValidAuth();
  if (!auth) return null;
  try {
    const pageSize = 300;
    const maxPages = 5;
    const [metaRows, firstPage] = await Promise.all([
      restRequest("/ai_center_chats_meta?select=folders,counts,lifetime,updated_at&limit=1", {
        method: "GET",
        timeoutMs: 6500,
      }),
      restRequest(`/ai_center_chats_snapshot?select=chat_id,payload,updated_at&order=last_activity_at.desc&limit=${pageSize}&offset=0`, {
        method: "GET",
        timeoutMs: 7500,
      }),
    ]);
    if (!Array.isArray(firstPage)) return null;
    const chatRows = [...firstPage];
    for (let page = 1; page < maxPages && chatRows.length === page * pageSize; page += 1) {
      const nextRows = await restRequest(
        `/ai_center_chats_snapshot?select=chat_id,payload,updated_at&order=last_activity_at.desc&limit=${pageSize}&offset=${page * pageSize}`,
        { method: "GET", timeoutMs: 7500 }
      );
      if (!Array.isArray(nextRows) || nextRows.length === 0) break;
      chatRows.push(...nextRows);
    }
    const meta = Array.isArray(metaRows) && metaRows[0] ? metaRows[0] : {};
    const threads = chatRows.map((r) => r?.payload).filter((p) => p && p.id);
    const cachedAt = String(meta.updated_at || chatRows[0]?.updated_at || new Date().toISOString());
    recordCloudStatus({ lastError: "" });
    return {
      ok: true,
      cachedAt,
      threads,
      folders: Array.isArray(meta.folders) ? meta.folders : [],
      counts: meta.counts && typeof meta.counts === "object" ? meta.counts : {},
      lifetime: meta.lifetime && typeof meta.lifetime === "object" ? meta.lifetime : null,
    };
  } catch {
    return null;
  }
}
