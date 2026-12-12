/**
 * Gestão pura de preferências visuais e comportamentais.
 * Persiste isDark, themeColor, accentContrast, densidade (3 níveis) e colunas (Auto ou 4–8).
 */

import { isValidHexColor, getContrastColor, normalizeLayout } from "./utils.js";

const PREFS_KEY = "ai_center_prefs_v21";
const VALID_DENSITIES = new Set(["comfortable", "compact", "ultra"]);

export const GRID_COLS_MIN = 4;
export const GRID_COLS_MAX = 8;

export const THEMES = [
  { id: "amoled", label: "Meia-Noite", desc: "Preto OLED puro", isDark: true, swatches: ["#000000", "#0b0d12", "#2563eb"] },
  { id: "dark", label: "Escuro", desc: "Ardósia padrão", isDark: true, swatches: ["#090b13", "#11141f", "#38bdf8"] },
  { id: "nord", label: "Nord", desc: "Azul ártico suave", isDark: true, swatches: ["#1e232e", "#252b38", "#88c0d0"] },
  { id: "dracula", label: "Drácula", desc: "Roxo clássico", isDark: true, swatches: ["#21222c", "#282a36", "#bd93f9"] },
  { id: "forest", label: "Floresta", desc: "Verde musgo", isDark: true, swatches: ["#101c17", "#162620", "#34d399"] },
  { id: "espresso", label: "Café", desc: "Espresso quente", isDark: true, swatches: ["#1d1612", "#271e19", "#f59e0b"] },
  { id: "light", label: "Claro Suave", desc: "Ardósia anti-brilho", isDark: false, swatches: ["#e3eaf6", "#f1f5fc", "#2563eb"] },
  { id: "sepia", label: "Sépia / Papel", desc: "Papel quente", isDark: false, swatches: ["#ebe2d0", "#f6efe0", "#b45309"] },
  { id: "mint", label: "Menta", desc: "Claro verde suave", isDark: false, swatches: ["#dfeee7", "#eff7f3", "#0d9488"] },
];

export const ACCENTS = [
  { id: "blue", label: "Azul", color: "#2563eb" },
  { id: "cyan", label: "Ciano", color: "#0ea5e9" },
  { id: "violet", label: "Violeta", color: "#7c3aed" },
  { id: "emerald", label: "Esmeralda", color: "#10b981" },
  { id: "amber", label: "Âmbar", color: "#d97706" },
  { id: "rose", label: "Rosa", color: "#e11d48" },
];

export const DEFAULT_PREFS = {
  theme: "amoled",
  isDark: true,
  themeColor: "#000000",
  accentContrast: "#ffffff",
  lastDarkTheme: "amoled",
  lastLightTheme: "light",
  accent: "blue",
  customAccent: "#2563eb",
  fontScale: "normal",
  fontFamily: "system",
  contentWidth: "wide",
  radius: "normal",
  reduceMotion: false,
  density: "comfortable",
  gridColumns: 0, // 0 = Automático; 4..8 = fixo por linha
  launchMode: "popup",
  defaultLayout: "auto",
  showDescriptions: true,
  showTags: true,
  sidebarCollapsed: false,
};

const listeners = new Set();
const storageErrorListeners = new Set();
let currentPrefs = { ...DEFAULT_PREFS };

export function subscribePrefs(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function onPrefsStorageError(fn) {
  storageErrorListeners.add(fn);
  return () => storageErrorListeners.delete(fn);
}

function notifyPrefs(changedKeys) {
  for (const fn of listeners) fn(currentPrefs, changedKeys);
}

function safeSavePrefs(prefs) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    return true;
  } catch (err) {
    console.warn("[AI Center] Falha ao guardar preferências:", err);
    for (const fn of storageErrorListeners) fn(err);
    return false;
  }
}

export function normalizeDensity(value) {
  return VALID_DENSITIES.has(value) ? value : DEFAULT_PREFS.density;
}

export function normalizeGridColumns(value) {
  const n = Number(value);
  if (Number.isInteger(n) && n >= GRID_COLS_MIN && n <= GRID_COLS_MAX) return n;
  return 0;
}

export function getThemeMeta(id) {
  return THEMES.find((t) => t.id === id) || THEMES[0];
}

export function getAccentMeta(id) {
  return ACCENTS.find((a) => a.id === id) || ACCENTS[0];
}

export function getPrefs() {
  return currentPrefs;
}

function resolveActiveAccentHex(prefs) {
  if (prefs.accent === "custom" && isValidHexColor(prefs.customAccent)) {
    return prefs.customAccent.trim();
  }
  return getAccentMeta(prefs.accent).color;
}

function enrichThemeMetadata(prefs) {
  const meta = getThemeMeta(prefs.theme);
  const accentHex = resolveActiveAccentHex(prefs);
  return {
    ...prefs,
    theme: meta.id,
    isDark: meta.isDark,
    themeColor: meta.swatches[0],
    accentContrast: getContrastColor(accentHex),
    density: normalizeDensity(prefs.density),
    gridColumns: normalizeGridColumns(prefs.gridColumns),
  };
}

export function loadPrefs() {
  let saved = {};
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (raw) saved = JSON.parse(raw) || {};
  } catch {
    saved = {};
  }
  currentPrefs = enrichThemeMetadata({
    ...DEFAULT_PREFS,
    ...saved,
    defaultLayout: normalizeLayout(saved.defaultLayout, DEFAULT_PREFS.defaultLayout),
  });
  return currentPrefs;
}

export function applyPrefs(p = currentPrefs) {
  const meta = getThemeMeta(p.theme);
  const root = document.documentElement;
  const accentHex = resolveActiveAccentHex(p);
  const contrastCol = getContrastColor(accentHex);
  const density = normalizeDensity(p.density);
  const cols = normalizeGridColumns(p.gridColumns);

  root.classList.toggle("dark-mode", meta.isDark);
  root.setAttribute("data-theme", meta.id);

  if (p.accent === "custom" && isValidHexColor(p.customAccent)) {
    root.setAttribute("data-accent", "custom");
    root.style.setProperty("--accent", accentHex);
  } else {
    root.style.removeProperty("--accent");
    root.setAttribute("data-accent", getAccentMeta(p.accent).id);
  }
  root.style.setProperty("--accent-contrast", contrastCol);

  root.setAttribute("data-density", density);
  root.setAttribute("data-grid-cols", cols ? String(cols) : "auto");
  root.setAttribute("data-font-scale", p.fontScale || "normal");
  root.setAttribute("data-font-family", p.fontFamily || "system");
  root.setAttribute("data-width", p.contentWidth || "wide");
  root.setAttribute("data-radius", p.radius || "normal");
  root.setAttribute("data-motion", p.reduceMotion ? "reduced" : "normal");
  root.classList.toggle("sidebar-collapsed", Boolean(p.sidebarCollapsed));

  const tcMeta = document.querySelector('meta[name="theme-color"]');
  if (tcMeta) tcMeta.setAttribute("content", meta.swatches[0]);

  return p;
}

export function updatePrefs(patch, { persist = true } = {}) {
  const next = enrichThemeMetadata({ ...currentPrefs, ...patch });
  if (next.isDark) next.lastDarkTheme = next.theme;
  else next.lastLightTheme = next.theme;

  const changedKeys = new Set();
  for (const key of Object.keys(next)) {
    if (next[key] !== currentPrefs[key]) changedKeys.add(key);
  }

  currentPrefs = next;
  if (persist) safeSavePrefs(currentPrefs);
  applyPrefs(currentPrefs);
  if (changedKeys.size > 0) notifyPrefs(changedKeys);
  return currentPrefs;
}

export function persistCurrentPrefs() {
  return safeSavePrefs(currentPrefs);
}

export function toggleDarkLight() {
  const currentlyDark = getThemeMeta(currentPrefs.theme).isDark;
  if (currentlyDark) {
    const candidate = getThemeMeta(currentPrefs.lastLightTheme);
    return updatePrefs({ theme: candidate.isDark ? "light" : candidate.id });
  }
  const candidate = getThemeMeta(currentPrefs.lastDarkTheme);
  return updatePrefs({ theme: candidate.isDark ? candidate.id : "amoled" });
}

export function resetVisualPrefs() {
  const preservedLaunch = currentPrefs.launchMode;
  const next = enrichThemeMetadata({ ...DEFAULT_PREFS, launchMode: preservedLaunch });
  const changedKeys = new Set(Object.keys(next));
  currentPrefs = next;
  safeSavePrefs(currentPrefs);
  applyPrefs(currentPrefs);
  notifyPrefs(changedKeys);
  return currentPrefs;
}

if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key !== PREFS_KEY) return;
    const prev = currentPrefs;
    const next = loadPrefs();
    const changedKeys = new Set();
    for (const key of Object.keys(next)) {
      if (next[key] !== prev[key]) changedKeys.add(key);
    }
    applyPrefs(next);
    if (changedKeys.size > 0) notifyPrefs(changedKeys);
  });
}
