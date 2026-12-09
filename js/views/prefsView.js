/**
 * Renderização da interface do modal de Preferências (separada do estado prefs.js).
 */

import {
  THEMES,
  ACCENTS,
  getPrefs,
  getThemeMeta,
  getAccentMeta,
  updatePrefs,
  persistCurrentPrefs,
  resetVisualPrefs,
} from "../prefs.js";
import { escapeHtml, isValidHexColor, debounce } from "../utils.js";

let activeModalTab = "appearance";

const persistColorDebounced = debounce(() => persistCurrentPrefs(), 180);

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
  const customHex = isValidHexColor(p.customAccent) ? p.customAccent : "#2563eb";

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

    if (e.target.closest("#prefExportBtn")) { onExport(); return; }
    if (e.target.closest("#prefImportBtn")) { onImport(); return; }
    if (e.target.closest("#prefResetVisualBtn")) {
      resetVisualPrefs();
      renderPrefsContent(container, { stats, onExport, onImport, onResetCatalog, onToast });
      onToast("Preferências visuais repostas.");
      return;
    }
    if (e.target.closest("#prefResetCatalogBtn")) { onResetCatalog(); }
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
    if (e.target.id === "prefCustomAccent") {
      persistColorDebounced.cancel();
      persistCurrentPrefs();
    }
  };

  const colorInput = container.querySelector("#prefCustomAccent");
  if (colorInput) {
    colorInput.addEventListener("input", (e) => {
      const hex = e.target.value;
      updatePrefs({ accent: "custom", customAccent: hex }, { persist: false });
      persistColorDebounced();
      const labelSpan = colorInput.parentElement?.querySelector("span");
      if (labelSpan) labelSpan.textContent = `Livre (${hex.toUpperCase()})`;
      container.querySelectorAll(".accent-pill").forEach((pill) => {
        pill.classList.toggle("active", pill.classList.contains("accent-pill-custom"));
      });
    });
  }
}
