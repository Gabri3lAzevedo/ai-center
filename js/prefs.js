/**
 * AI Center v4.14 · Gestão de Preferências, 9 Temas & Sincronização entre Separadores
 * Preserva integralmente a chave "ai_center_prefs_v21" e os valores existentes.
 */

import { isValidHexColor, getContrastColor, normalizeLayout } from "./utils.js";

const PREFS_STORAGE_KEY = "ai_center_prefs_v21";

export const THEME_OPTIONS = [
  {
    id: "amoled",
    name: "Meia-Noite",
    desc: "Preto puro OLED",
    isDark: true,
    themeColor: "#000000",
    page: "#000000",
    surface: "#0b0d12",
    text: "#f8fafc",
    accent: "#2563eb",
  },
  {
    id: "dark",
    name: "Escuro Slate",
    desc: "Azul-noite suave",
    isDark: true,
    themeColor: "#090b13",
    page: "#090b13",
    surface: "#11141f",
    text: "#eef2ff",
    accent: "#38bdf8",
  },
  {
    id: "nord",
    name: "Nord",
    desc: "Cinza ártico frio",
    isDark: true,
    themeColor: "#1e232e",
    page: "#1e232e",
    surface: "#252b38",
    text: "#eceff4",
    accent: "#88c0d0",
  },
  {
    id: "dracula",
    name: "Dracula",
    desc: "Violeta contrastado",
    isDark: true,
    themeColor: "#21222c",
    page: "#21222c",
    surface: "#282a36",
    text: "#f8f8f2",
    accent: "#bd93f9",
  },
  {
    id: "forest",
    name: "Floresta",
    desc: "Verde profundo",
    isDark: true,
    themeColor: "#101c17",
    page: "#101c17",
    surface: "#162620",
    text: "#ecfdf5",
    accent: "#34d399",
  },
  {
    id: "espresso",
    name: "Espresso",
    desc: "Castanho quente",
    isDark: true,
    themeColor: "#1d1612",
    page: "#1d1612",
    surface: "#271e19",
    text: "#faf3ea",
    accent: "#f59e0b",
  },
  {
    id: "light",
    name: "Claro Suave",
    desc: "Anti-brilho AA",
    isDark: false,
    themeColor: "#e3eaf6",
    page: "#e3eaf6",
    surface: "#f1f5fc",
    text: "#131c2e",
    accent: "#2563eb",
  },
  {
    id: "sepia",
    name: "Sépia",
    desc: "Papel quente",
    isDark: false,
    themeColor: "#ebe2d0",
    page: "#ebe2d0",
    surface: "#f6efe0",
    text: "#2a2015",
    accent: "#b45309",
  },
  {
    id: "mint",
    name: "Menta",
    desc: "Verde-claro calmo",
    isDark: false,
    themeColor: "#dfeee7",
    page: "#dfeee7",
    surface: "#eff7f3",
    text: "#102a23",
    accent: "#0d9488",
  },
];

export const ACCENT_OPTIONS = [
  { id: "blue", label: "Azul", hex: "#2563eb" },
  { id: "cyan", label: "Ciano", hex: "#0ea5e9" },
  { id: "violet", label: "Violeta", hex: "#7c3aed" },
  { id: "emerald", label: "Esmeralda", hex: "#10b981" },
  { id: "amber", label: "Âmbar", hex: "#d97706" },
  { id: "rose", label: "Rosa", hex: "#e11d48" },
];

const THEME_MAP = new Map(THEME_OPTIONS.map((t) => [t.id, t]));
const ACCENT_MAP = new Map(ACCENT_OPTIONS.map((a) => [a.id, a]));

const VALID_DENSITIES = new Set(["comfortable", "compact", "ultra"]);
const VALID_UI_DENSITIES = new Set(["compact", "comfortable", "spacious"]);
const VALID_BUTTON_SHAPES = new Set(["rounded", "pill", "sharp"]);
const VALID_CARD_RADII = new Set(["compact", "balanced", "soft"]);
const VALID_SURFACE_STYLES = new Set(["flat", "elevated", "glass"]);
const VALID_PINNED_HIGHLIGHTS = new Set(["star-only", "accent-border"]);
const VALID_BADGE_PALETTES = new Set(["minimal", "vivid"]);
const VALID_TOPBAR_ACTION_MODES = new Set(["contextual", "global"]);
const VALID_CHATS_HEALTH_PRESETS = new Set(["standard", "strict", "extended"]);
const VALID_WIDTHS = new Set(["normal", "wide", "full"]);
const VALID_FONT_FAMILIES = new Set(["system", "serif", "mono"]);
const VALID_FONT_SCALES = new Set(["small", "normal", "large"]);
const VALID_RADII = new Set(["sharp", "normal", "round"]);
const VALID_BANNER_STYLES = new Set(["soft", "vivid", "medallion"]);
const VALID_START_VIEWS = new Set(["last", "all", "pinned", "workspaces", "chats", "prompts", "blueprint", "ailab"]);
const VALID_TOAST_DURATIONS = new Set(["short", "normal", "long"]);

export const DEFAULT_PREFS = {
  theme: "amoled",
  lastDarkTheme: "amoled",
  lastLightTheme: "light",
  isDark: true,
  themeColor: "#000000",
  accent: "blue",
  customAccent: "#2563eb",
  accentContrast: "#ffffff",
  bannerStyle: "soft",
  medallionGlow: true,
  medallionBorder: true,
  density: "comfortable",
  uiDensity: "comfortable",
  buttonShape: "rounded",
  cardRadius: "balanced",
  surfaceStyle: "elevated",
  pinnedHighlight: "star-only",
  badgePalette: "minimal",
  topbarActionMode: "contextual",
  gridColumns: 0, // 0 = Automático, ou 4–8
  contentWidth: "wide",
  fontFamily: "system",
  fontScale: "normal",
  radius: "normal",
  reduceMotion: false,
  sidebarCollapsed: false,
  launchMode: "popup",
  defaultLayout: "auto",
  startView: "last",
  showDescriptions: true,
  showTags: true,
  showShortcuts: true,
  showHoverActions: true,
  showSidebarBadges: true,
  showSidebarLab: true,
  showSidebarChats: true,
  chatsHealthPreset: "standard",
  confirmDeletes: true,
  clearSearchOnNav: false,
  toastDuration: "normal",
};

let currentPrefs = { ...DEFAULT_PREFS };
const listeners = new Set();
const storageErrorListeners = new Set();

export function onPrefsStorageError(fn) {
  storageErrorListeners.add(fn);
  return () => storageErrorListeners.delete(fn);
}

export function subscribePrefs(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function notify(changedKeys) {
  const snap = getPrefs();
  for (const fn of listeners) fn(snap, changedKeys);
}

function normalizePrefs(raw) {
  const src = raw && typeof raw === "object" ? raw : {};

  const theme = THEME_MAP.has(src.theme) ? src.theme : DEFAULT_PREFS.theme;
  const themeMeta = THEME_MAP.get(theme);
  const lastDarkTheme =
    THEME_MAP.has(src.lastDarkTheme) && THEME_MAP.get(src.lastDarkTheme).isDark
      ? src.lastDarkTheme
      : themeMeta.isDark
        ? theme
        : DEFAULT_PREFS.lastDarkTheme;
  const lastLightTheme =
    THEME_MAP.has(src.lastLightTheme) && !THEME_MAP.get(src.lastLightTheme).isDark
      ? src.lastLightTheme
      : !themeMeta.isDark
        ? theme
        : DEFAULT_PREFS.lastLightTheme;

  const accent =
    src.accent === "custom" || ACCENT_MAP.has(src.accent) ? src.accent : DEFAULT_PREFS.accent;
  const customAccent = isValidHexColor(src.customAccent)
    ? src.customAccent.trim()
    : DEFAULT_PREFS.customAccent;

  const effectiveAccentHex =
    accent === "custom" ? customAccent : (ACCENT_MAP.get(accent)?.hex || "#2563eb");
  const accentContrast = getContrastColor(effectiveAccentHex);

  const rawCols = Number(src.gridColumns);
  const gridColumns =
    Number.isInteger(rawCols) && rawCols >= 4 && rawCols <= 8 ? rawCols : 0;

  return {
    theme,
    lastDarkTheme,
    lastLightTheme,
    isDark: themeMeta.isDark,
    themeColor: themeMeta.themeColor,
    accent,
    customAccent,
    accentContrast,
    bannerStyle: VALID_BANNER_STYLES.has(src.bannerStyle) ? src.bannerStyle : DEFAULT_PREFS.bannerStyle,
    medallionGlow: src.medallionGlow !== undefined ? Boolean(src.medallionGlow) : true,
    medallionBorder: src.medallionBorder !== undefined ? Boolean(src.medallionBorder) : true,
    density: VALID_DENSITIES.has(src.density) ? src.density : DEFAULT_PREFS.density,
    uiDensity: VALID_UI_DENSITIES.has(src.uiDensity) ? src.uiDensity : DEFAULT_PREFS.uiDensity,
    buttonShape: VALID_BUTTON_SHAPES.has(src.buttonShape) ? src.buttonShape : DEFAULT_PREFS.buttonShape,
    cardRadius: VALID_CARD_RADII.has(src.cardRadius) ? src.cardRadius : DEFAULT_PREFS.cardRadius,
    surfaceStyle: VALID_SURFACE_STYLES.has(src.surfaceStyle) ? src.surfaceStyle : DEFAULT_PREFS.surfaceStyle,
    pinnedHighlight: VALID_PINNED_HIGHLIGHTS.has(src.pinnedHighlight) ? src.pinnedHighlight : DEFAULT_PREFS.pinnedHighlight,
    badgePalette: VALID_BADGE_PALETTES.has(src.badgePalette) ? src.badgePalette : DEFAULT_PREFS.badgePalette,
    topbarActionMode: VALID_TOPBAR_ACTION_MODES.has(src.topbarActionMode) ? src.topbarActionMode : DEFAULT_PREFS.topbarActionMode,
    gridColumns,
    contentWidth: VALID_WIDTHS.has(src.contentWidth) ? src.contentWidth : DEFAULT_PREFS.contentWidth,
    fontFamily: VALID_FONT_FAMILIES.has(src.fontFamily) ? src.fontFamily : DEFAULT_PREFS.fontFamily,
    fontScale: VALID_FONT_SCALES.has(src.fontScale) ? src.fontScale : DEFAULT_PREFS.fontScale,
    radius: VALID_RADII.has(src.radius) ? src.radius : DEFAULT_PREFS.radius,
    reduceMotion: Boolean(src.reduceMotion),
    sidebarCollapsed: Boolean(src.sidebarCollapsed),
    launchMode: src.launchMode === "tab" ? "tab" : "popup",
    defaultLayout: normalizeLayout(src.defaultLayout, "auto"),
    startView: VALID_START_VIEWS.has(src.startView) ? src.startView : DEFAULT_PREFS.startView,
    showDescriptions: src.showDescriptions !== undefined ? Boolean(src.showDescriptions) : true,
    showTags: src.showTags !== undefined ? Boolean(src.showTags) : true,
    showShortcuts: src.showShortcuts !== undefined ? Boolean(src.showShortcuts) : true,
    showHoverActions: src.showHoverActions !== undefined ? Boolean(src.showHoverActions) : true,
    showSidebarBadges: src.showSidebarBadges !== undefined ? Boolean(src.showSidebarBadges) : true,
    showSidebarLab: src.showSidebarLab !== undefined ? Boolean(src.showSidebarLab) : true,
    showSidebarChats: src.showSidebarChats !== undefined ? Boolean(src.showSidebarChats) : true,
    chatsHealthPreset: VALID_CHATS_HEALTH_PRESETS.has(src.chatsHealthPreset)
      ? src.chatsHealthPreset
      : DEFAULT_PREFS.chatsHealthPreset,
    confirmDeletes: src.confirmDeletes !== undefined ? Boolean(src.confirmDeletes) : true,
    clearSearchOnNav: Boolean(src.clearSearchOnNav),
    toastDuration: VALID_TOAST_DURATIONS.has(src.toastDuration) ? src.toastDuration : "normal",
  };
}

function savePrefs(prefs) {
  try {
    localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs));
    return true;
  } catch (err) {
    console.warn("[AI Center] Falha ao guardar preferências em localStorage:", err);
    for (const fn of storageErrorListeners) fn(err);
    return false;
  }
}

export function loadPrefs() {
  try {
    const raw = localStorage.getItem(PREFS_STORAGE_KEY);
    if (raw) {
      currentPrefs = normalizePrefs(JSON.parse(raw));
      return getPrefs();
    }
  } catch {
    // fallback para defaults
  }
  currentPrefs = { ...DEFAULT_PREFS };
  return getPrefs();
}

export function getPrefs() {
  return { ...currentPrefs };
}

export function applyPrefs(prefs = currentPrefs) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;

  root.classList.toggle("dark-mode", Boolean(prefs.isDark));
  root.setAttribute("data-theme", prefs.theme);
  root.setAttribute("data-accent", prefs.accent);
  root.setAttribute("data-width", prefs.contentWidth);
  root.setAttribute("data-density", prefs.density === "ultra" ? "ultra" : (prefs.uiDensity || prefs.density || "comfortable"));
  root.setAttribute("data-ui-density", prefs.uiDensity || "comfortable");
  root.setAttribute("data-btn-shape", prefs.buttonShape || "rounded");
  root.setAttribute("data-card-radius", prefs.cardRadius || "balanced");
  root.setAttribute("data-surface-style", prefs.surfaceStyle || "elevated");
  root.setAttribute("data-pinned-highlight", prefs.pinnedHighlight || "star-only");
  root.setAttribute("data-badge-palette", prefs.badgePalette || "minimal");
  root.setAttribute("data-font-family", prefs.fontFamily);
  root.setAttribute("data-font-scale", prefs.fontScale);
  root.setAttribute("data-radius", prefs.radius);
  root.setAttribute("data-banner-style", prefs.bannerStyle || "soft");
  if (prefs.medallionGlow) root.setAttribute("data-medallion-glow", "true");
  else root.removeAttribute("data-medallion-glow");

  if (prefs.medallionBorder) root.setAttribute("data-medallion-border", "true");
  else root.removeAttribute("data-medallion-border");

  if (prefs.gridColumns >= 4 && prefs.gridColumns <= 8) {
    root.setAttribute("data-grid-cols", String(prefs.gridColumns));
  } else {
    root.removeAttribute("data-grid-cols");
  }

  if (prefs.accent === "custom" && isValidHexColor(prefs.customAccent)) {
    root.style.setProperty("--accent", prefs.customAccent);
  } else {
    root.style.removeProperty("--accent");
  }
  root.style.setProperty("--accent-contrast", prefs.accentContrast || "#ffffff");

  if (prefs.reduceMotion) root.setAttribute("data-motion", "reduced");
  else root.removeAttribute("data-motion");

  if (prefs.showShortcuts === false) root.setAttribute("data-show-shortcuts", "false");
  else root.removeAttribute("data-show-shortcuts");

  if (prefs.showHoverActions === false) root.setAttribute("data-hover-actions", "false");
  else root.removeAttribute("data-hover-actions");

  if (prefs.showSidebarBadges === false) root.setAttribute("data-sidebar-badges", "false");
  else root.removeAttribute("data-sidebar-badges");

  if (prefs.showSidebarLab === false) root.setAttribute("data-sidebar-lab", "false");
  else root.removeAttribute("data-sidebar-lab");

  if (prefs.showSidebarChats === false) root.setAttribute("data-sidebar-chats", "false");
  else root.removeAttribute("data-sidebar-chats");

  root.classList.toggle("sidebar-collapsed", Boolean(prefs.sidebarCollapsed));

  const tcMeta = document.querySelector('meta[name="theme-color"]');
  if (tcMeta && isValidHexColor(prefs.themeColor)) {
    tcMeta.setAttribute("content", prefs.themeColor);
  }
}

export function persistCurrentPrefs(changedKeys = null) {
  const ok = savePrefs(currentPrefs);
  if (changedKeys && changedKeys.size > 0) {
    notify(changedKeys);
  }
  return ok;
}

export function updatePrefs(patch = {}, { persist = true } = {}) {
  const prev = currentPrefs;
  const merged = { ...prev, ...patch };
  if (patch.theme && THEME_MAP.has(patch.theme)) {
    const meta = THEME_MAP.get(patch.theme);
    if (meta.isDark) merged.lastDarkTheme = patch.theme;
    else merged.lastLightTheme = patch.theme;
  }
  const next = normalizePrefs(merged);
  const changedKeys = new Set();
  for (const k of Object.keys(next)) {
    if (prev[k] !== next[k]) changedKeys.add(k);
  }
  currentPrefs = next;
  applyPrefs(currentPrefs);
  if (persist) {
    savePrefs(currentPrefs);
    if (changedKeys.size > 0) {
      notify(changedKeys);
    }
  }
  return getPrefs();
}

export function resetPrefs() {
  const prev = currentPrefs;
  const next = normalizePrefs(DEFAULT_PREFS);
  const changedKeys = new Set();
  for (const k of Object.keys(next)) {
    if (prev[k] !== next[k]) changedKeys.add(k);
  }
  currentPrefs = next;
  applyPrefs(currentPrefs);
  savePrefs(currentPrefs);
  notify(changedKeys);
  return getPrefs();
}

export function toggleDarkLight() {
  const targetTheme = currentPrefs.isDark
    ? currentPrefs.lastLightTheme || "light"
    : currentPrefs.lastDarkTheme || "amoled";
  return updatePrefs({ theme: targetTheme });
}

if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key !== PREFS_STORAGE_KEY || !event.newValue) return;
    try {
      const prev = currentPrefs;
      const next = normalizePrefs(JSON.parse(event.newValue));
      const changedKeys = new Set();
      for (const k of Object.keys(next)) {
        if (prev[k] !== next[k]) changedKeys.add(k);
      }
      currentPrefs = next;
      applyPrefs(currentPrefs);
      if (changedKeys.size > 0) notify(changedKeys);
    } catch {
      // ignora
    }
  });
}
