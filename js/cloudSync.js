/**
 * AI Center v7.8 — Cliente Supabase REST Puro (Cloud Sync 24/7 Sem VPN)
 * - Zero bibliotecas externas / zero CDN (usa apenas fetch() nativo contra GoTrue + PostgREST).
 * - Zero segredos no código-fonte: URL, Anon Key e sessão JWT ficam apenas no localStorage do utilizador.
 * - Suporta refresh automático do token JWT, pairing por JSON sem password e espelho leve de All The Chats.
 */

const CLOUD_CFG_KEY = "ai_center_cloud_cfg_v1";
const CLOUD_AUTH_KEY = "ai_center_cloud_auth_v1";
const CLOUD_STATUS_KEY = "ai_center_cloud_status_v1";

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
  saveAuthSession(null);
  recordCloudStatus({ lastError: "" });
}

async function refreshSessionToken() {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = (async () => {
    const cfg = getCloudConfig();
    const sess = getAuthSession();
    if (!cfg.url || !cfg.anonKey || !sess?.refresh_token) return null;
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
  })().finally(() => {
    refreshInFlight = null;
  });
  return refreshInFlight;
}

async function getValidAuth() {
  const cfg = getCloudConfig();
  let sess = getAuthSession();
  if (!cfg.url || !cfg.anonKey || !sess?.access_token || !sess?.user_id) return null;
  if (Number(sess.expires_at || 0) - Date.now() < 90_000) {
    const refreshed = await refreshSessionToken();
    if (refreshed) sess = refreshed;
    else if (Number(sess.expires_at || 0) <= Date.now()) return null;
  }
  return { cfg, sess };
}

async function restRequest(path, { method = "GET", body = null, prefer = "", timeoutMs = 8000 } = {}) {
  const auth = await getValidAuth();
  if (!auth) return null;
  const { cfg, sess } = auth;
  const headers = {
    apikey: cfg.anonKey,
    Authorization: `Bearer ${sess.access_token}`,
  };
  if (body !== null) headers["Content-Type"] = "application/json";
  if (prefer) headers.Prefer = prefer;

  let res = await fetchWithTimeout(
    `${cfg.url}/rest/v1${path}`,
    {
      method,
      headers,
      cache: "no-cache",
      body: body !== null ? JSON.stringify(body) : undefined,
    },
    timeoutMs
  );

  // Retry 1x se o JWT tiver acabado de expirar
  if (res.status === 401 && sess.refresh_token) {
    const renewed = await refreshSessionToken();
    if (!renewed) return null;
    headers.Authorization = `Bearer ${renewed.access_token}`;
    res = await fetchWithTimeout(
      `${cfg.url}/rest/v1${path}`,
      {
        method,
        headers,
        cache: "no-cache",
        body: body !== null ? JSON.stringify(body) : undefined,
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

export async function upsertCloudStateSections(sectionsMap) {
  const auth = await getValidAuth();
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
  await restRequest("/ai_center_state?on_conflict=user_id,section", {
    method: "POST",
    body: rows,
    prefer: "resolution=merge-duplicates,return=minimal",
    timeoutMs: 9000,
  });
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

export async function pushCloudChatsSnapshot({ threads = [], folders = [], counts = {}, lifetime = {} }) {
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

  // Batch upsert (máximo 50 por pedido)
  for (let i = 0; i < cleanRows.length; i += 50) {
    await restRequest("/ai_center_chats_snapshot?on_conflict=user_id,chat_id", {
      method: "POST",
      body: cleanRows.slice(i, i + 50),
      prefer: "resolution=merge-duplicates,return=minimal",
      timeoutMs: 10000,
    });
  }

  // Remover da cloud chats já apagados/desafixados que não constam no snapshot atual
  try {
    const existing = await restRequest("/ai_center_chats_snapshot?select=chat_id", {
      method: "GET",
      timeoutMs: 5000,
    });
    if (Array.isArray(existing) && cleanRows.length > 0) {
      const keepSet = new Set(cleanRows.map((r) => r.chat_id));
      const staleIds = existing.map((r) => r.chat_id).filter((id) => id && !keepSet.has(id));
      for (const sid of staleIds.slice(0, 40)) {
        await restRequest(`/ai_center_chats_snapshot?chat_id=eq.${encodeURIComponent(sid)}`, {
          method: "DELETE",
          timeoutMs: 4000,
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
    const [metaRows, chatRows] = await Promise.all([
      restRequest("/ai_center_chats_meta?select=folders,counts,lifetime,updated_at&limit=1", {
        method: "GET",
        timeoutMs: 6500,
      }),
      restRequest("/ai_center_chats_snapshot?select=chat_id,payload,updated_at&order=last_activity_at.desc&limit=300", {
        method: "GET",
        timeoutMs: 7500,
      }),
    ]);
    if (!Array.isArray(chatRows)) return null;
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
