/**
 * Utilitários centrais de segurança, validação, formatação e layout.
 * Fonte única de verdade partilhada por todo o projeto.
 */

export const APP_VERSION = "7.12";
export const MAX_IMPORT_BYTES = 2 * 1024 * 1024; // 2 MB
export const MAX_PROMPT_LENGTH = 50_000;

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
  "opencode:",
  "freebuff:",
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

const SAFE_PROTOCOL_URI_RE = /^[a-z][a-z0-9+.-]*:\/\/(?:open\/?)?$/i;
const IMAGE_EXT_RE = /\.(png|svg|webp|jpe?g|ico)$/i;
const SAFE_RELATIVE_ASSET_RE = /^[a-zA-Z0-9_./-]+\.(png|svg|webp|jpe?g|ico)$/i;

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

/**
 * Normalização Unicode NFD sem diacríticos + lowercase para pesquisa PT-PT
 * insensível a acentos (ex.: "Álgebra" -> "algebra").
 */
export function foldText(raw = "") {
  if (!raw) return "";
  return String(raw)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

const _utf8Encoder = typeof TextEncoder !== "undefined" ? new TextEncoder() : null;

export function getUtf8ByteLength(str = "") {
  const s = String(str || "");
  if (_utf8Encoder) return _utf8Encoder.encode(s).length;
  return typeof Blob !== "undefined" ? new Blob([s]).size : s.length;
}

export function isValidHexColor(value) {
  return typeof value === "string" && /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(value.trim());
}

export function sanitizeCssColor(value, fallback = "#2563eb") {
  if (isValidHexColor(value)) return value.trim();
  return fallback;
}

/**
 * Calcula luminância relativa WCAG 2.1 (linearização sRGB real) de uma cor hex.
 */
export function getRelativeLuminance(hexColor) {
  if (!isValidHexColor(hexColor)) return null;
  let hex = hexColor.trim().slice(1);
  if (hex.length === 3) {
    hex = hex[0] + hex[0] + hex[1] + hex[1] + hex[2] + hex[2];
  }
  const r = parseInt(hex.slice(0, 2), 16) / 255;
  const g = parseInt(hex.slice(2, 4), 16) / 255;
  const b = parseInt(hex.slice(4, 6), 16) / 255;
  const lin = (c) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/**
 * Calcula a cor de texto com maior contraste WCAG (#ffffff vs #0b0d12)
 * sobre uma cor de fundo hexadecimal (ex.: --accent).
 */
export function getContrastColor(hexColor) {
  const lum = getRelativeLuminance(hexColor);
  if (lum === null) return "#ffffff";
  const contrastWhite = 1.05 / (lum + 0.05);
  const contrastDark = (lum + 0.05) / 0.0532; // #0b0d12 relative luminance ~0.0032
  return contrastDark > contrastWhite ? "#0b0d12" : "#ffffff";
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

/**
 * Permite apenas protocolos desktop na allowlist e sem deep-links com ações/query
 * (aceita apenas "esquema://" ou "esquema://open").
 */
export function isSafeDesktopProtocol(rawUri) {
  if (typeof rawUri !== "string") return false;
  const trimmed = rawUri.trim();
  if (!trimmed || !SAFE_PROTOCOL_URI_RE.test(trimmed)) return false;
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
    if (!isSafeWebUrl(trimmed)) return false;
    try {
      const u = new URL(trimmed);
      return IMAGE_EXT_RE.test(u.pathname);
    } catch {
      return false;
    }
  }
  if (trimmed.includes(":") || trimmed.startsWith("/")) return false;
  return SAFE_RELATIVE_ASSET_RE.test(trimmed);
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

export function generateUniqueId(prefix = "item") {
  const cleanPrefix = String(prefix || "item").replace(/[^a-z0-9_-]/gi, "") || "item";
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${cleanPrefix}-${crypto.randomUUID().slice(0, 8)}`;
  }
  const rand = Math.random().toString(36).slice(2, 8);
  return `${cleanPrefix}-${Date.now().toString(36)}-${rand}`;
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

export function getToolShortcutByIndex(index) {
  return index >= 0 && index < TOP_SHORTCUT_KEYS.length ? TOP_SHORTCUT_KEYS[index] : "";
}

export function getToolShortcut(toolId, tools = []) {
  const idx = tools.findIndex((t) => t.id === toolId);
  return getToolShortcutByIndex(idx);
}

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

const INLINE_BOLD_ITALIC_RE = /\*\*\*((?:[^*\n]|\*(?!\*\*))+?)\*\*\*/g;
const INLINE_BOLD_RE = /\*\*((?:[^*\n]|\*(?!\*))+?)\*\*/g;
const INLINE_ITALIC_RE = /(?<!\*)\*(?!\s|\*)((?:[^*\n]|(?<!\s)\*(?!\*))*?[^\s*])\*(?!\*)/g;

export function stripMarkdownInline(raw = "") {
  return String(raw ?? "")
    .replace(INLINE_BOLD_ITALIC_RE, "$1")
    .replace(INLINE_BOLD_RE, "$1")
    .replace(INLINE_ITALIC_RE, "$1");
}

export function stripMarkdownBold(raw = "") {
  return stripMarkdownInline(raw);
}

export function formatInlineMarkdownHtml(raw = "") {
  return escapeHtml(raw)
    .replace(INLINE_BOLD_ITALIC_RE, '<strong class="md-bold"><em class="md-italic">$1</em></strong>')
    .replace(INLINE_BOLD_RE, '<strong class="md-bold">$1</strong>')
    .replace(INLINE_ITALIC_RE, '<em class="md-italic">$1</em>');
}

export function formatInlineBoldHtml(raw = "") {
  return formatInlineMarkdownHtml(raw);
}

export function formatPromptPreviewHtml(content = "") {
  return formatInlineMarkdownHtml(content).replace(
    /\{\{\s*([^{}\n]+?)\s*\}\}/g,
    '<span class="prompt-var-chip">{{$1}}</span>'
  );
}

function replaceTextareaSlicePreservingUndo(ta, start, end, text, nextSelStart, nextSelEnd) {
  ta.focus();
  ta.setSelectionRange(start, end);
  let usedExec = false;
  try {
    usedExec = document.execCommand("insertText", false, text);
  } catch {
    usedExec = false;
  }
  if (!usedExec) {
    ta.setRangeText(text, start, end, "end");
    ta.dispatchEvent(new Event("input", { bubbles: true }));
  }
  ta.setSelectionRange(nextSelStart, nextSelEnd);
}

function hasExactOuterMarker(val, start, end, marker) {
  const mLen = marker.length;
  if (start < mLen || val.slice(start - mLen, start) !== marker || val.slice(end, end + mLen) !== marker) {
    return false;
  }
  if (marker === "*") {
    const before2 = val.slice(start - 2, start);
    const after2 = val.slice(end, end + 2);
    const before3 = val.slice(start - 3, start);
    const after3 = val.slice(end, end + 3);
    if (before2 === "**" && after2 === "**" && !(before3 === "***" && after3 === "***")) {
      return false;
    }
  }
  return true;
}

function unwrapSingleLineMarker(core, marker) {
  const mLen = marker.length;
  if (!core.startsWith(marker) || !core.endsWith(marker) || core.length <= mLen * 2) return null;
  if (marker === "*" && core.startsWith("**") && core.endsWith("**") && !(core.startsWith("***") && core.endsWith("***"))) {
    return null;
  }
  return core.slice(mLen, core.length - mLen);
}

export function toggleMarkdownWrapInTextarea(ta, marker = "**") {
  if (!ta || ta.readOnly || ta.disabled) return false;
  const m = marker === "*" ? "*" : "**";
  const mLen = m.length;
  const emptyPair = m + m;
  const val = ta.value || "";
  let start = ta.selectionStart ?? 0;
  let end = ta.selectionEnd ?? start;

  if (start === end && hasExactOuterMarker(val, start, end, m)) {
    replaceTextareaSlicePreservingUndo(ta, start - mLen, end + mLen, "", start - mLen, start - mLen);
    return true;
  }
  if (start === end) {
    const isWordChar = (ch) => Boolean(ch) && /[\p{L}\p{N}_-]/u.test(ch);
    let ws = start;
    let we = end;
    while (ws > 0 && isWordChar(val[ws - 1])) ws -= 1;
    while (we < val.length && isWordChar(val[we])) we += 1;
    if (ws < we) {
      start = ws;
      end = we;
    } else {
      replaceTextareaSlicePreservingUndo(ta, start, end, emptyPair, start + mLen, start + mLen);
      return true;
    }
  }

  const selected = val.slice(start, end);
  if (selected.includes("\n")) {
    const lines = selected.split("\n");
    const nonEmpty = lines.filter((l) => l.trim().length > 0);
    const allWrapped =
      nonEmpty.length > 0 &&
      nonEmpty.every((l) => unwrapSingleLineMarker(l.trim(), m) !== null);
    const nextBlock = lines
      .map((line) => {
        if (!line.trim()) return line;
        const [, lead, core, trail] = line.match(/^(\s*)([\s\S]*?)(\s*)$/);
        const unwrapped = unwrapSingleLineMarker(core, m);
        if (allWrapped) return `${lead}${unwrapped ?? core}${trail}`;
        if (unwrapped !== null) return line;
        return `${lead}${m}${core}${m}${trail}`;
      })
      .join("\n");
    replaceTextareaSlicePreservingUndo(ta, start, end, nextBlock, start, start + nextBlock.length);
    return true;
  }

  if (hasExactOuterMarker(val, start, end, m)) {
    replaceTextareaSlicePreservingUndo(ta, start - mLen, end + mLen, selected, start - mLen, end - mLen);
    return true;
  }

  const [, lead, core, trail] = selected.match(/^(\s*)([\s\S]*?)(\s*)$/);
  if (!core) {
    replaceTextareaSlicePreservingUndo(ta, start, end, emptyPair, start + mLen, start + mLen);
    return true;
  }

  const unwrapped = unwrapSingleLineMarker(core, m);
  if (unwrapped !== null) {
    const innerStart = start + lead.length;
    replaceTextareaSlicePreservingUndo(
      ta,
      start,
      end,
      `${lead}${unwrapped}${trail}`,
      innerStart,
      innerStart + unwrapped.length
    );
    return true;
  }

  const innerStart = start + lead.length + mLen;
  replaceTextareaSlicePreservingUndo(
    ta,
    start,
    end,
    `${lead}${m}${core}${m}${trail}`,
    innerStart,
    innerStart + core.length
  );
  return true;
}

export function toggleMarkdownBoldInTextarea(ta) {
  return toggleMarkdownWrapInTextarea(ta, "**");
}

export function toggleMarkdownItalicInTextarea(ta) {
  return toggleMarkdownWrapInTextarea(ta, "*");
}

let markdownShortcutsBound = false;

export function initMarkdownFormatShortcuts() {
  if (markdownShortcutsBound || typeof document === "undefined") return;
  markdownShortcutsBound = true;
  document.addEventListener("keydown", (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
    const key = String(e.key || "").toLowerCase();
    if (key !== "b" && key !== "i") return;
    if (!(e.target instanceof HTMLTextAreaElement)) return;
    if (e.target.dataset.mdBold === "off" || e.target.dataset.mdFormat === "off") return;
    e.preventDefault();
    toggleMarkdownWrapInTextarea(e.target, key === "b" ? "**" : "*");
  });
}

export function initMarkdownBoldShortcut() {
  initMarkdownFormatShortcuts();
}

/**
 * Substituição em passagem única: impede que valores com {{outra}} ou padrões "$"
 * sejam reprocessados ou corrompidos.
 */
export function substitutePromptVariables(content = "", valuesByName = new Map()) {
  return String(content).replace(/\{\{\s*([^{}\n]+?)\s*\}\}/g, (match, rawName) => {
    const val = valuesByName.get(rawName.trim());
    return val ? val : match;
  });
}

export function normalizeLayout(layout, fallback = "auto") {
  return VALID_LAYOUTS.has(layout) ? layout : fallback;
}

/**
 * Validação centralizada de uma ferramenta (usada por sanitizeCatalog e upsertTool).
 * Não persiste o campo derivado "shortcut".
 */
export function validateTool(
  raw,
  { validCategoryIds, defaultCategoryId = "llm", strict = false, existingTool = null } = {}
) {
  if (!raw || typeof raw !== "object") {
    if (strict) throw new Error("Ferramenta inválida.");
    return null;
  }

  const name = String(raw.name || "").trim();
  const url = String(raw.url || "").trim();

  if (!name) {
    if (strict) throw new Error("Nome da ferramenta é obrigatório.");
    return null;
  }

  if (!isSafeWebUrl(url)) {
    if (strict) {
      throw new Error(`Ferramenta "${name}" contém URL inválido (apenas http:// ou https://).`);
    }
    return null;
  }

  let protocolUrl;
  if (typeof raw.protocolUrl === "string" && raw.protocolUrl.trim()) {
    const candidate = raw.protocolUrl.trim();
    if (isSafeDesktopProtocol(candidate)) {
      protocolUrl = candidate;
    } else if (strict) {
      throw new Error(
        `Protocolo não permitido em "${name}": "${candidate}" (apenas "esquema://" ou "esquema://open").`
      );
    }
  }

  let logo;
  if (typeof raw.logo === "string" && raw.logo.trim()) {
    const candidateLogo = raw.logo.trim();
    if (isSafeAssetPath(candidateLogo)) {
      logo = candidateLogo;
    } else if (strict) {
      throw new Error(`Caminho de logotipo inválido em "${name}": "${candidateLogo}".`);
    }
  }

  const tags = Array.isArray(raw.tags)
    ? raw.tags.map((tag) => String(tag || "").trim()).filter(Boolean).slice(0, 12)
    : [];

  const category =
    validCategoryIds && validCategoryIds.has(raw.category) ? raw.category : defaultCategoryId;

  const id =
    existingTool?.id ||
    (typeof raw.id === "string" && raw.id.trim()) ||
    generateUniqueId(slugify(name));

  const cleanTool = {
    id,
    name,
    url,
    category,
    description: String(raw.description || "").trim(),
    color: sanitizeCssColor(raw.color, existingTool?.color || "#2563eb"),
    bannerBg: sanitizeCssColor(raw.bannerBg, existingTool?.bannerBg || "#f4f6fb"),
    pinned: raw.pinned !== undefined ? Boolean(raw.pinned) : Boolean(existingTool?.pinned),
    tags,
  };

  const iconVal = typeof raw.icon === "string" && raw.icon.trim() ? raw.icon.trim() : existingTool?.icon;
  if (iconVal) cleanTool.icon = iconVal;

  if (logo) cleanTool.logo = logo;

  if (protocolUrl) {
    cleanTool.protocolUrl = protocolUrl;
    cleanTool.isDesktopApp = true;
  } else if (raw.isDesktopApp === false) {
    cleanTool.isDesktopApp = false;
  }

  if (raw.customLogo === true) {
    cleanTool.customLogo = true;
  }

  return cleanTool;
}

/**
 * Valida e higieniza um catálogo inteiro, devolvendo { catalog, discarded }.
 */
export function sanitizeCatalog(raw, { strict = false } = {}) {
  if (!raw || typeof raw !== "object") {
    throw new Error("Catálogo inválido: objeto JSON esperado.");
  }
  if (!Array.isArray(raw.categories) || !Array.isArray(raw.tools)) {
    throw new Error('JSON inválido: faltam os arrays obrigatórios "categories" e "tools".');
  }

  const discarded = {
    categories: 0,
    tools: 0,
    workspaces: 0,
    prompts: 0,
    total: 0,
  };

  const seenCats = new Set();
  const categories = [];
  for (const c of raw.categories) {
    if (!c || typeof c !== "object") {
      discarded.categories += 1;
      continue;
    }
    const id = String(c.id || "").trim();
    const name = String(c.name || "").trim();
    if (!id || !name || seenCats.has(id)) {
      discarded.categories += 1;
      continue;
    }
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
    const clean = validateTool(t, {
      validCategoryIds: seenCats,
      defaultCategoryId: defaultCatId,
      strict,
    });
    if (!clean || seenTools.has(clean.id)) {
      discarded.tools += 1;
      continue;
    }
    seenTools.add(clean.id);
    tools.push(clean);
  }

  const seenWs = new Set();
  const workspaces = [];
  for (const w of Array.isArray(raw.workspaces) ? raw.workspaces : []) {
    if (!w || typeof w !== "object") {
      discarded.workspaces += 1;
      continue;
    }
    const name = String(w.name || "").trim();
    const id = String(w.id || "").trim() || `ws-${slugify(name)}`;
    const toolIds = Array.isArray(w.toolIds)
      ? Array.from(new Set(w.toolIds.map(String).filter((tid) => seenTools.has(tid))))
      : [];
    if (!id || !name || seenWs.has(id) || !toolIds.length) {
      discarded.workspaces += 1;
      continue;
    }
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
    if (!p || typeof p !== "object") {
      discarded.prompts += 1;
      continue;
    }
    const title = String(p.title || "").trim();
    const content = String(p.content || "").trim();
    const id = String(p.id || "").trim() || `pr-${slugify(title)}`;
    if (!id || !title || !content || content.length > MAX_PROMPT_LENGTH || seenPr.has(id)) {
      discarded.prompts += 1;
      continue;
    }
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

  discarded.total =
    discarded.categories + discarded.tools + discarded.workspaces + discarded.prompts;

  return {
    catalog: {
      version:
        typeof raw.version === "string" && raw.version.trim() ? raw.version.trim() : APP_VERSION,
      categories,
      tools,
      workspaces,
      prompts,
    },
    discarded,
  };
}


export const TOOL_GLOW_PRESETS = [
  { id: "silver", label: "Prata / Neutro", hex: "#cbd5e1" },
  { id: "blue", label: "Azul", hex: "#4285f4" },
  { id: "cyan", label: "Ciano", hex: "#22a7f2" },
  { id: "violet", label: "Indigo / Violeta", hex: "#6366f1" },
  { id: "green", label: "Verde", hex: "#22c55e" },
  { id: "amber", label: "Âmbar", hex: "#f59e0b" },
  { id: "terracotta", label: "Terracota", hex: "#d97757" },
  { id: "rose", label: "Rosa", hex: "#f472b6" },
];

const RECOMMENDED_GLOW_BY_KEY = {
  gemini: "#4285f4",
  "gemini web": "#4285f4",
  deadliner: "#f59e0b",
  tasks: "#f59e0b",
  "ltdia-hub": "#3b82f6",
  "ltdia hub": "#3b82f6",
  aistudio: "#cbd5e1",
  "google ai studio": "#cbd5e1",
  docs: "#4285f4",
  "google-docs": "#4285f4",
  "google docs": "#4285f4",
  notebooklm: "#cbd5e1",
  flow: "#f472b6",
  "google-flow": "#f472b6",
  "google flow": "#f472b6",
  drive: "#34a853",
  "google-drive": "#34a853",
  "google drive": "#34a853",
  antigravity: "#4285f4",
  "antigravity ide": "#4285f4",
  github: "#cbd5e1",
  zed: "#cbd5e1",
  claude: "#d97757",
  "claude-desktop": "#d97757",
  "claude desktop": "#d97757",
  chatgpt: "#cbd5e1",
  sheets: "#22c55e",
  "google-sheets": "#22c55e",
  "google sheets": "#22c55e",
  grok: "#cbd5e1",
  deepseek: "#4d6bfe",
  gamma: "#6366f1",
  slides: "#fbbc04",
  "google-slides": "#fbbc04",
  "google slides": "#fbbc04",
  vscode: "#22a7f2",
  "vs code": "#22a7f2",
  capcut: "#cbd5e1",
  "capcut web": "#cbd5e1",
  supabase: "#3ecf8e",
  "supabase dashboard": "#3ecf8e",
};

export function getRecommendedToolGlowColor(tool) {
  if (!tool || typeof tool !== "object") return null;
  const idKey = String(tool.id || "").trim().toLowerCase();
  if (idKey && RECOMMENDED_GLOW_BY_KEY[idKey]) {
    return RECOMMENDED_GLOW_BY_KEY[idKey];
  }
  const nameKey = String(tool.name || "").trim().toLowerCase();
  if (nameKey && RECOMMENDED_GLOW_BY_KEY[nameKey]) {
    return RECOMMENDED_GLOW_BY_KEY[nameKey];
  }
  return null;
}

/**
 * Calcula luminância relativa WCAG (com linearização sRGB real) para garantir
 * que marcas escuras (#000000, #111827, #1e293b) não desapareçam no fundo AMOLED.
 */
export function resolveMedallionGlowColor(rawHex) {
  const clean = sanitizeCssColor(rawHex, "#cbd5e1");
  const lum = getRelativeLuminance(clean);
  if (lum === null || lum < 0.045) return "#cbd5e1";
  return clean;
}
