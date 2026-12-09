const PREFS_KEY = "ai_center_prefs_v2";

export const THEMES = [
  { id: "dark", label: "Escuro", desc: "Ardósia padrão", isDark: true, swatches: ["#090b13", "#11141f", "#38bdf8"] },
  { id: "amoled", label: "Meia-Noite", desc: "Preto OLED puro", isDark: true, swatches: ["#000000", "#0b0c10", "#3b82f6"] },
  { id: "nord", label: "Nord", desc: "Azul ártico suave", isDark: true, swatches: ["#1e232e", "#252b38", "#88c0d0"] },
  { id: "dracula", label: "Drácula", desc: "Roxo clássico", isDark: true, swatches: ["#21222c", "#282a36", "#bd93f9"] },
  { id: "forest", label: "Floresta", desc: "Verde musgo", isDark: true, swatches: ["#101c17", "#162620", "#34d399"] },
  { id: "espresso", label: "Café", desc: "Espresso quente", isDark: true, swatches: ["#1d1612", "#271e19", "#f59e0b"] },
  { id: "light", label: "Claro Suave", desc: "Ardósia anti-brilho", isDark: false, swatches: ["#e3eaf6", "#f1f5fc", "#2563eb"] },
  { id: "sepia", label: "Sépia / Papel", desc: "Papel quente", isDark: false, swatches: ["#ebe2d0", "#f6efe0", "#b45309"] },
  { id: "mint", label: "Menta", desc: "Claro verde suave", isDark: false, swatches: ["#dfeee7", "#eff7f3", "#0d9488"] },
];

export const ACCENTS = [
  { id: "cyan", label: "Ciano", color: "#0ea5e9" },
  { id: "blue", label: "Azul", color: "#2563eb" },
  { id: "violet", label: "Violeta", color: "#7c3aed" },
  { id: "emerald", label: "Esmeralda", color: "#10b981" },
  { id: "amber", label: "Âmbar", color: "#d97706" },
  { id: "rose", label: "Rosa", color: "#e11d48" },
];

export const DEFAULT_PREFS = {
  theme: "dark",
  lastDarkTheme: "dark",
  lastLightTheme: "light",
  accent: "cyan",
  customAccent: "#0ea5e9",
  fontScale: "normal",
  fontFamily: "system",
  contentWidth: "normal",
  radius: "normal",
  reduceMotion: false,
  density: "comfortable",
  launchMode: "popup",
  defaultLayout: "auto",
  showDescriptions: true,
  showTags: true,
  sidebarCollapsed: false,
};

const listeners = new Set();
let currentPrefs = { ...DEFAULT_PREFS };
let activeModalTab = "appearance";

export function subscribePrefs(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function notifyPrefs() {
  for (const fn of listeners) fn(currentPrefs);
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

export function loadPrefs() {
  let saved = {};
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (raw) saved = JSON.parse(raw) || {};
  } catch {
    saved = {};
  }
  currentPrefs = { ...DEFAULT_PREFS, ...saved };
  return currentPrefs;
}

export function applyPrefs(p = currentPrefs) {
  const meta = getThemeMeta(p.theme);
  const root = document.documentElement;

  root.classList.toggle("dark-mode", meta.isDark);
  root.setAttribute("data-theme", meta.id);

  if (p.accent === "custom" && /^#[0-9a-f]{6}$/i.test(p.customAccent || "")) {
    root.setAttribute("data-accent", "custom");
    root.style.setProperty("--accent", p.customAccent);
  } else {
    root.style.removeProperty("--accent");
    root.setAttribute("data-accent", getAccentMeta(p.accent).id);
  }

  root.setAttribute("data-density", p.density === "compact" ? "compact" : "comfortable");
  root.setAttribute("data-font-scale", p.fontScale || "normal");
  root.setAttribute("data-font-family", p.fontFamily || "system");
  root.setAttribute("data-width", p.contentWidth || "normal");
  root.setAttribute("data-radius", p.radius || "normal");
  root.setAttribute("data-motion", p.reduceMotion ? "reduced" : "normal");
  root.classList.toggle("sidebar-collapsed", Boolean(p.sidebarCollapsed));

  const tcMeta = document.querySelector('meta[name="theme-color"]');
  if (tcMeta) tcMeta.setAttribute("content", meta.swatches[0]);

  return p;
}

export function updatePrefs(patch) {
  const next = { ...currentPrefs, ...patch };
  const meta = getThemeMeta(next.theme);
  if (meta.isDark) next.lastDarkTheme = meta.id;
  else next.lastLightTheme = meta.id;

  currentPrefs = next;
  localStorage.setItem(PREFS_KEY, JSON.stringify(currentPrefs));
  applyPrefs(currentPrefs);
  notifyPrefs();
  return currentPrefs;
}

export function toggleDarkLight() {
  const isDark = getThemeMeta(currentPrefs.theme).isDark;
  const nextTheme = isDark
    ? getThemeMeta(currentPrefs.lastLightTheme).isDark
      ? "light"
      : currentPrefs.lastLightTheme
    : getThemeMeta(currentPrefs.lastDarkTheme).isDark
      ? currentPrefs.lastDarkTheme
      : "dark";
  return updatePrefs({ theme: nextTheme });
}

export function resetVisualPrefs() {
  const preservedLaunch = currentPrefs.launchMode;
  currentPrefs = { ...DEFAULT_PREFS, launchMode: preservedLaunch };
  localStorage.setItem(PREFS_KEY, JSON.stringify(currentPrefs));
  applyPrefs(currentPrefs);
  notifyPrefs();
  return currentPrefs;
}

function escapeHtml(str = "") {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildSeg(label, key, value, options) {
  return `
    <div class="prefs-section">
      <h4 class="prefs-title">${escapeHtml(label)}</h4>
      <div class="seg-control seg-cols-${options.length}">
        ${options
          .map(
            (opt) =>
              `<button type="button" class="seg-btn ${value === opt.id ? "active" : ""}" data-pref-key="${key}" data-pref-val="${opt.id}">${escapeHtml(opt.label)}</button>`
          )
          .join("")}
      </div>
    </div>
  `;
}

function buildToggleRow(key, title, desc, checked) {
  return `
    <label class="pref-toggle-row">
      <span class="pref-toggle-copy">
        <strong>${escapeHtml(title)}</strong>
        <small>${escapeHtml(desc)}</small>
      </span>
      <span class="pref-switch">
        <input type="checkbox" data-pref-toggle="${key}" ${checked ? "checked" : ""} />
        <span class="pref-switch-track" aria-hidden="true"></span>
      </span>
    </label>
  `;
}

export function renderPrefsContent(container, { stats, onExport, onImport, onResetCatalog, onToast }) {
  const p = getPrefs();
  const customHex = /^#[0-9a-f]{6}$/i.test(p.customAccent || "") ? p.customAccent : "#0ea5e9";

  let bodyHtml = "";

  if (activeModalTab === "appearance") {
    bodyHtml = `
      <div class="prefs-section">
        <h4 class="prefs-title">Tema visual</h4>
        <div class="theme-cards-grid">
          ${THEMES.map((t) => {
            const active = p.theme === t.id;
            const txtCol = t.isDark ? "#eef2ff" : "#131c2e";
            return `
              <button type="button" class="theme-card ${active ? "active" : ""}" data-pref-key="theme" data-pref-val="${t.id}">
                <span class="theme-preview" aria-hidden="true" style="--tp-page:${t.swatches[0]};--tp-surface:${t.swatches[1]};--tp-accent:${t.swatches[2]};--tp-text:${txtCol};">
                  <span class="theme-preview-sb"><i></i><i></i><i></i></span>
                  <span class="theme-preview-main">
                    <span class="theme-preview-top"><span class="theme-preview-title"></span><span class="theme-preview-pill"></span></span>
                    <span class="theme-preview-cards"><span></span><span></span></span>
                  </span>
                </span>
                <strong>${escapeHtml(t.label)}</strong>
                <small>${escapeHtml(t.desc)}</small>
              </button>
            `;
          }).join("")}
        </div>
      </div>

      <div class="prefs-section">
        <h4 class="prefs-title">Cor de destaque</h4>
        <div class="accent-pills">
          ${ACCENTS.map(
            (a) => `
              <button type="button" class="accent-pill ${p.accent === a.id ? "active" : ""}" data-pref-key="accent" data-pref-val="${a.id}">
                <span class="accent-dot" style="background:${a.color}"></span>
                <span>${escapeHtml(a.label)}</span>
              </button>
            `
          ).join("")}
          <label class="accent-pill accent-pill-custom ${p.accent === "custom" ? "active" : ""}" title="Escolher qualquer cor personalizada">
            <input id="prefCustomAccent" type="color" value="${escapeHtml(customHex)}" aria-label="Cor personalizada" />
            <span>Livre (${escapeHtml(customHex.toUpperCase())})</span>
          </label>
        </div>
      </div>

      <div class="prefs-grid-2">
        ${buildSeg("Tamanho do texto", "fontScale", p.fontScale, [
          { id: "small", label: "Pequeno" },
          { id: "normal", label: "Normal" },
          { id: "large", label: "Grande" },
        ])}
        ${buildSeg("Tipo de letra", "fontFamily", p.fontFamily, [
          { id: "system", label: "Inter" },
          { id: "serif", label: "Leitura" },
          { id: "mono", label: "Mono" },
        ])}
      </div>

      <div class="prefs-grid-2">
        ${buildSeg("Largura do conteúdo", "contentWidth", p.contentWidth, [
          { id: "normal", label: "Normal" },
          { id: "wide", label: "Larga" },
          { id: "full", label: "Total" },
        ])}
        ${buildSeg("Cantos dos cartões", "radius", p.radius, [
          { id: "sharp", label: "Nítidos" },
          { id: "normal", label: "Padrão" },
          { id: "round", label: "Suaves" },
        ])}
      </div>

      <div class="prefs-toggles">
        ${buildToggleRow("reduceMotion", "Reduzir animações", "Desativa transições e efeitos de movimento para resposta instantânea.", p.reduceMotion)}
      </div>
    `;
  } else if (activeModalTab === "workspace") {
    bodyHtml = `
      <div class="prefs-grid-2">
        ${buildSeg("Densidade dos cartões", "density", p.density, [
          { id: "comfortable", label: "Confortável" },
          { id: "compact", label: "Compacta" },
        ])}
        ${buildSeg("Modo de abertura", "launchMode", p.launchMode, [
          { id: "popup", label: "Janelas" },
          { id: "tab", label: "Separadores" },
        ])}
      </div>

      <div class="prefs-section">
        <h4 class="prefs-title">Layout padrão na seleção múltipla</h4>
        <select id="prefDefaultLayout" class="control-select">
          <option value="auto" ${p.defaultLayout === "auto" ? "selected" : ""}>Automático (adapta ao n.º de ferramentas)</option>
          <option value="split-50" ${p.defaultLayout === "split-50" ? "selected" : ""}>50% / 50%</option>
          <option value="split-60-40" ${p.defaultLayout === "split-60-40" ? "selected" : ""}>60% / 40%</option>
          <option value="cols-3" ${p.defaultLayout === "cols-3" ? "selected" : ""}>3 Colunas</option>
          <option value="grid-2x2" ${p.defaultLayout === "grid-2x2" ? "selected" : ""}>Grelha 2×2</option>
        </select>
      </div>

      <div class="prefs-toggles">
        ${buildToggleRow("showDescriptions", "Mostrar descrições nos cartões", "Desativa para grelhas ultra-densas quando tiveres dezenas de ferramentas.", p.showDescriptions)}
        ${buildToggleRow("showTags", "Mostrar tags nos cartões", "Mantém as tags pesquisáveis mesmo se as ocultares visualmente.", p.showTags)}
        ${buildToggleRow("sidebarCollapsed", "Barra lateral recolhida (modo carril)", "Maximiza a largura útil em ecrãs desktop.", p.sidebarCollapsed)}
      </div>
    `;
  } else {
    const themeMeta = getThemeMeta(p.theme);
    bodyHtml = `
      <div class="prefs-system-card">
        <div class="prefs-system-meta">
          <span>Tema: <strong>${escapeHtml(themeMeta.label)}</strong></span>
          <span>Destaque: <strong>${p.accent === "custom" ? escapeHtml(customHex.toUpperCase()) : escapeHtml(getAccentMeta(p.accent).label)}</strong></span>
          <span>Ferramentas: <strong>${stats.tools}</strong></span>
          <span>Workspaces: <strong>${stats.workspaces}</strong></span>
          <span>Prompts: <strong>${stats.prompts}</strong></span>
        </div>
        <p class="field-hint">As preferências visuais e edições na interface ficam guardadas no browser. Exporta o catalog.json para versionar no GitHub Pages.</p>
      </div>

      <div class="prefs-section">
        <h4 class="prefs-title">Sincronização de catálogo</h4>
        <div class="prefs-actions-row">
          <button type="button" id="prefExportBtn" class="btn btn-outline btn-sm">Exportar catalog.json</button>
          <button type="button" id="prefImportBtn" class="btn btn-outline btn-sm">Importar catalog.json</button>
        </div>
      </div>

      <div class="prefs-section">
        <h4 class="prefs-title">Reposição</h4>
        <div class="prefs-actions-row">
          <button type="button" id="prefResetVisualBtn" class="btn btn-outline btn-sm">Repor aspeto padrão</button>
          <button type="button" id="prefResetCatalogBtn" class="btn btn-danger-ghost btn-sm">Repor catálogo do repositório</button>
        </div>
      </div>
    `;
  }

  container.innerHTML = `
    <div class="prefs-stack">
      <div class="prefs-tabs" role="tablist">
        <button type="button" role="tab" class="prefs-tab-btn ${activeModalTab === "appearance" ? "active" : ""}" data-pref-tab="appearance">Aspeto</button>
        <button type="button" role="tab" class="prefs-tab-btn ${activeModalTab === "workspace" ? "active" : ""}" data-pref-tab="workspace">Interface & Janelas</button>
        <button type="button" role="tab" class="prefs-tab-btn ${activeModalTab === "system" ? "active" : ""}" data-pref-tab="system">Dados e Sistema</button>
      </div>
      <div class="prefs-panel-body">${bodyHtml}</div>
    </div>
  `;

  container.onclick = (e) => {
    const tabBtn = e.target.closest("[data-pref-tab]");
    if (tabBtn) {
      activeModalTab = tabBtn.dataset.prefTab;
      renderPrefsContent(container, { stats, onExport, onImport, onResetCatalog, onToast });
      return;
    }

    const segBtn = e.target.closest("[data-pref-key]");
    if (segBtn) {
      const key = segBtn.dataset.prefKey;
      const val = segBtn.dataset.prefVal;
      updatePrefs({ [key]: val });
      renderPrefsContent(container, { stats, onExport, onImport, onResetCatalog, onToast });
      return;
    }

    if (e.target.closest("#prefExportBtn")) {
      onExport();
      return;
    }

    if (e.target.closest("#prefImportBtn")) {
      onImport();
      return;
    }

    if (e.target.closest("#prefResetVisualBtn")) {
      resetVisualPrefs();
      renderPrefsContent(container, { stats, onExport, onImport, onResetCatalog, onToast });
      onToast("Preferências visuais repostas.");
      return;
    }

    if (e.target.closest("#prefResetCatalogBtn")) {
      onResetCatalog();
    }
  };

  container.onchange = (e) => {
    const toggle = e.target.closest("[data-pref-toggle]");
    if (toggle) {
      updatePrefs({ [toggle.dataset.prefToggle]: toggle.checked });
      return;
    }
    if (e.target.id === "prefDefaultLayout") {
      updatePrefs({ defaultLayout: e.target.value });
    }
  };

  const colorInput = container.querySelector("#prefCustomAccent");
  if (colorInput) {
    colorInput.addEventListener("input", (e) => {
      const hex = e.target.value;
      updatePrefs({ accent: "custom", customAccent: hex });
      const labelSpan = colorInput.parentElement?.querySelector("span");
      if (labelSpan) labelSpan.textContent = `Livre (${hex.toUpperCase()})`;
      container.querySelectorAll(".accent-pill").forEach((pill) => {
        pill.classList.toggle("active", pill.classList.contains("accent-pill-custom"));
      });
    });
  }
}
