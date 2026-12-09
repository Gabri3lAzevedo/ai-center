/**
 * Utilitários centrais de segurança, validação, formatação e layout.
 * Fonte única de verdade para evitar duplicação entre módulos.
 */

export const TOP_SHORTCUT_KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"];

export const ALLOWED_DESKTOP_PROTOCOLS = new Set([
  "vscode:",
  "vscode-insiders:",
  "zed:",
  "claude:",
  "antigravity:",
  "deadliner:",
  "obsidian:",
  "cursor:",
  "windsurf:",
  "figma:",
  "notion:",
  "slack:",
  "discord:",
  "linear:",
  "spotify:",
]);

const DANGEROUS_PROTOCOLS = new Set([
  "javascript:",
  "data:",
  "vbscript:",
  "file:",
  "blob:",
  "about:",
  "filesystem:",
]);

export const LAYOUT_LABELS = {
  auto: "Automático",
  "split-50": "50% / 50%",
  "split-60-40": "60% / 40%",
  "cols-3": "3 Colunas",
  "grid-2x2": "Grelha 2×2",
};

const VALID_LAYOUTS = new Set(Object.keys(LAYOUT_LABELS));

export function escapeHtml(str = "") {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function isValidHexColor(value) {
  return typeof value === "string" && /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(value.trim());
}

export function sanitizeCssColor(value, fallback = "#2563eb") {
  if (isValidHexColor(value)) return value.trim();
  return fallback;
}

export function isSafeWebUrl(rawUrl) {
  if (typeof rawUrl !== "string") return false;
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  try {
    const u = new URL(trimmed);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

export function isSafeDesktopProtocol(rawUri) {
  if (typeof rawUri !== "string") return false;
  const trimmed = rawUri.trim();
  if (!trimmed) return false;
  try {
    const u = new URL(trimmed);
    const proto = u.protocol.toLowerCase();
    if (DANGEROUS_PROTOCOLS.has(proto)) return false;
    return ALLOWED_DESKTOP_PROTOCOLS.has(proto);
  } catch {
    return false;
  }
}

export function isSafeAssetPath(rawPath) {
  if (typeof rawPath !== "string") return false;
  const trimmed = rawPath.trim();
  if (!trimmed) return false;
  if (/[\s"'<>\\;]/.test(trimmed)) return false;
  if (trimmed.includes("..")) return false;
  if (/^https:\/\//i.test(trimmed)) {
    return isSafeWebUrl(trimmed);
  }
  if (trimmed.includes(":") || trimmed.startsWith("/")) return false;
  return /^[a-zA-Z0-9_./-]+\.(png|svg|webp|jpe?g|ico)$/i.test(trimmed);
}

export function getDomain(url, { includePort = false } = {}) {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^www\./, "");
    return includePort && u.port ? `${host}:${u.port}` : host;
  } catch {
    return includePort ? String(url || "") : "";
  }
}

export function isLocalhostUrl(url) {
  try {
    const host = new URL(url).hostname;
    return host === "localhost" || host === "127.0.0.1" || host === "::1";
  } catch {
    return false;
  }
}

export function slugify(text) {
  return (
    String(text || "")
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/(^-|-$)/g, "") || `item-${Date.now()}`
  );
}

export function debounce(fn, delayMs = 140) {
  let timer = null;
  function debounced(...args) {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      fn(...args);
    }, delayMs);
  }
  debounced.cancel = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  };
  return debounced;
}

/**
 * Resolve o layout efetivo partilhado entre windowManager e workspacesView.
 */
export function resolveEffectiveLayout(layout = "auto", count = 1) {
  if (count <= 1) return "single";
  const normalized = VALID_LAYOUTS.has(layout) ? layout : "auto";
  if (normalized === "auto") {
    if (count === 2) return "split-50";
    if (count === 3) return "cols-3";
    return "grid-2x2";
  }
  if (normalized === "split-60-40" && count === 2) return "split-60-40";
  if (normalized === "cols-3") return "cols-3";
  if (normalized === "grid-2x2" || count >= 4) return "grid-2x2";
  return "split-50";
}

export function extractPromptVariables(content = "") {
  const matches = String(content).matchAll(/\{\{\s*([^{}\n]+?)\s*\}\}/g);
  const unique = [];
  const seen = new Set();
  for (const m of matches) {
    const key = m[1].trim();
    if (key && !seen.has(key)) {
      seen.add(key);
      unique.push(key);
    }
  }
  return unique;
}

export function formatPromptPreviewHtml(content = "") {
  const escaped = escapeHtml(content);
  return escaped.replace(
    /\{\{\s*([^{}\n]+?)\s*\}\}/g,
    '<span class="prompt-var-chip">{{$1}}</span>'
  );
}

/**
 * Substitui variáveis {{nome}} usando callback () => val para impedir
 * que sequências como "$&", "$$" ou "$1" corrompam código/texto inserido.
 */
export function substitutePromptVariables(content = "", valuesByName = new Map()) {
  let output = String(content);
  for (const [name, val] of valuesByName.entries()) {
    if (!val) continue;
    const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    output = output.replace(new RegExp(`\\{\\{\\s*${escapedName}\\s*\\}\\}`, "g"), () => val);
  }
  return output;
}

export function normalizeLayout(layout, fallback = "auto") {
  return VALID_LAYOUTS.has(layout) ? layout : fallback;
}

/**
 * Valida e higieniza um catálogo inteiro (importado ou carregado de localStorage).
 */
export function sanitizeCatalog(raw, { strict = false } = {}) {
  if (!raw || typeof raw !== "object") {
    throw new Error("Catálogo inválido: objeto JSON esperado.");
  }
  if (!Array.isArray(raw.categories) || !Array.isArray(raw.tools)) {
    throw new Error('JSON inválido: faltam os arrays obrigatórios "categories" e "tools".');
  }

  const seenCats = new Set();
  const categories = [];
  for (const c of raw.categories) {
    if (!c || typeof c !== "object") continue;
    const id = String(c.id || "").trim();
    const name = String(c.name || "").trim();
    if (!id || !name || seenCats.has(id)) continue;
    seenCats.add(id);
    categories.push({
      id,
      name,
      icon: typeof c.icon === "string" && c.icon.trim() ? c.icon.trim() : "folder",
    });
  }

  if (!categories.length) {
    throw new Error("JSON inválido: é necessária pelo menos uma categoria válida.");
  }

  const defaultCatId = categories[0].id;
  const seenTools = new Set();
  const tools = [];

  for (const t of raw.tools) {
    if (!t || typeof t !== "object") continue;
    const id = String(t.id || "").trim() || slugify(t.name);
    const name = String(t.name || "").trim();
    const url = String(t.url || "").trim();

    if (!id || !name || seenTools.has(id)) continue;
    if (!isSafeWebUrl(url)) {
      if (strict) {
        throw new Error(`Ferramenta "${name}" contém URL inválido ou não permitido (apenas http/https).`);
      }
      continue;
    }

    let protocolUrl;
    if (typeof t.protocolUrl === "string" && t.protocolUrl.trim()) {
      const candidate = t.protocolUrl.trim();
      if (isSafeDesktopProtocol(candidate)) {
        protocolUrl = candidate;
      } else if (strict) {
        throw new Error(`Protocolo não permitido em "${name}": ${candidate}`);
      }
    }

    let logo;
    if (typeof t.logo === "string" && t.logo.trim()) {
      const candidateLogo = t.logo.trim();
      if (isSafeAssetPath(candidateLogo)) {
        logo = candidateLogo;
      } else if (strict) {
        throw new Error(`Caminho de logotipo inválido em "${name}": ${candidateLogo}`);
      }
    }

    const tags = Array.isArray(t.tags)
      ? t.tags.map((tag) => String(tag || "").trim()).filter(Boolean).slice(0, 12)
      : [];

    seenTools.add(id);
    const cleanTool = {
      id,
      name,
      url,
      category: seenCats.has(t.category) ? t.category : defaultCatId,
      description: String(t.description || "").trim(),
      shortcut: typeof t.shortcut === "string" ? t.shortcut.trim() : "",
      color: sanitizeCssColor(t.color, "#2563eb"),
      bannerBg: sanitizeCssColor(t.bannerBg, "#f4f6fb"),
      pinned: Boolean(t.pinned),
      tags,
    };

    if (typeof t.icon === "string" && t.icon.trim()) cleanTool.icon = t.icon.trim();
    if (logo) cleanTool.logo = logo;
    if (protocolUrl) {
      cleanTool.protocolUrl = protocolUrl;
      cleanTool.isDesktopApp = true;
    } else if (t.isDesktopApp === false) {
      cleanTool.isDesktopApp = false;
    }

    tools.push(cleanTool);
  }

  const seenWs = new Set();
  const workspaces = [];
  for (const w of Array.isArray(raw.workspaces) ? raw.workspaces : []) {
    if (!w || typeof w !== "object") continue;
    const id = String(w.id || "").trim() || `ws-${slugify(w.name)}`;
    const name = String(w.name || "").trim();
    if (!id || !name || seenWs.has(id)) continue;
    const toolIds = Array.isArray(w.toolIds)
      ? Array.from(new Set(w.toolIds.map(String).filter((tid) => seenTools.has(tid))))
      : [];
    seenWs.add(id);
    workspaces.push({
      id,
      name,
      description: String(w.description || "").trim(),
      layout: normalizeLayout(w.layout, "auto"),
      toolIds,
    });
  }

  const seenPr = new Set();
  const prompts = [];
  for (const p of Array.isArray(raw.prompts) ? raw.prompts : []) {
    if (!p || typeof p !== "object") continue;
    const id = String(p.id || "").trim() || `pr-${slugify(p.title)}`;
    const title = String(p.title || "").trim();
    const content = String(p.content || "").trim();
    if (!id || !title || !content || seenPr.has(id)) continue;
    seenPr.add(id);
    const defaultToolId =
      typeof p.defaultToolId === "string" && seenTools.has(p.defaultToolId)
        ? p.defaultToolId
        : "";
    prompts.push({
      id,
      title,
      category: String(p.category || "Geral").trim() || "Geral",
      content,
      defaultToolId,
      pinned: Boolean(p.pinned),
    });
  }

  return {
    version: typeof raw.version === "string" && raw.version.trim() ? raw.version.trim() : "2.7.0",
    categories,
    tools,
    workspaces,
    prompts,
  };
}
