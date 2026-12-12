/**
 * Renderização da interface do modal de Preferências (separada do estado prefs.js).
 */

import {
  THEMES,
  ACCENTS,
  GRID_COLS_MIN,
  GRID_COLS_MAX,
  getPrefs,
  getThemeMeta,
  getAccentMeta,
  updatePrefs,
  persistCurrentPrefs,
  resetVisualPrefs,
} from "../prefs.js";
import { escapeHtml, isValidHexColor, debounce, LAYOUT_LABELS } from "../utils.js";

let activeModalTab = "appearance";

const persistLiveDebounced = debounce(() => persistCurrentPrefs(), 180);

const DENSITY_HINTS = {
  comfortable: "Banner amplo, descrição completa e tags visíveis.",
  compact: "Cartões mais curtos com banner reduzido e descrição numa linha.",
  ultra: "Grelha minimalista focada no logotipo — ações aparecem ao passar o rato.",
};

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

function computeRangePercent(val) {
  return Math.round(((val - GRID_COLS_MIN) / (GRID_COLS_MAX - GRID_COLS_MIN)) * 100);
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
    const layoutOptionsHtml = Object.entries(LAYOUT_LABELS)
      .map(([id, label]) => {
        const display = id === "auto" ? `${label} (adapta ao n.º de ferramentas)` : label;
        return `<option value="${escapeHtml(id)}" ${p.defaultLayout === id ? "selected" : ""}>${escapeHtml(display)}</option>`;
      })
      .join("");

    const isAutoCols = !p.gridColumns;
    const sliderVal = isAutoCols ? 5 : p.gridColumns;
    const rangePct = isAutoCols ? 0 : computeRangePercent(sliderVal);
    const ticks = Array.from(
      { length: GRID_COLS_MAX - GRID_COLS_MIN + 1 },
      (_, i) => GRID_COLS_MIN + i
    );

    bodyHtml = `
      <div class="prefs-section">
        <h4 class="prefs-title">Tamanho dos cartões</h4>
        <div class="seg-control seg-cols-3">
          <button type="button" class="seg-btn ${p.density === "comfortable" ? "active" : ""}" data-pref-key="density" data-pref-val="comfortable">Normal</button>
          <button type="button" class="seg-btn ${p.density === "compact" ? "active" : ""}" data-pref-key="density" data-pref-val="compact">Compacto</button>
          <button type="button" class="seg-btn ${p.density === "ultra" ? "active" : ""}" data-pref-key="density" data-pref-val="ultra">Super Compacto</button>
        </div>
        <p class="field-hint">${escapeHtml(DENSITY_HINTS[p.density] || DENSITY_HINTS.comfortable)}</p>
      </div>

      <div class="prefs-section">
        <div class="pref-range-header">
          <h4 class="prefs-title">Cartões por linha</h4>
          <div class="pref-range-meta">
            <span class="pref-range-badge" id="prefGridColsBadge">${isAutoCols ? "Automático" : `${sliderVal} por linha`}</span>
            <button type="button" id="prefGridColsAutoBtn" class="pref-auto-btn ${isAutoCols ? "active" : ""}" title="Voltar ao ajuste automático pelo tamanho do ecrã">Auto</button>
          </div>
        </div>
        <div class="pref-range-card${isAutoCols ? " is-auto" : ""}" id="prefGridColsCard">
          <input
            type="range"
            id="prefGridColsRange"
            class="pref-range-input"
            min="${GRID_COLS_MIN}"
            max="${GRID_COLS_MAX}"
            step="1"
            value="${sliderVal}"
            style="--range-pct:${rangePct}%"
            aria-label="Número de cartões por linha (4 a 8)"
          />
          <div class="pref-range-ticks" id="prefGridColsTicks">
            ${ticks
              .map(
                (n) =>
                  `<button type="button" class="pref-range-tick${!isAutoCols && sliderVal === n ? " active" : ""}" data-cols-tick="${n}">${n}</button>`
              )
              .join("")}
          </div>
        </div>
      </div>

      <div class="prefs-grid-2">
        ${buildSeg("Modo de abertura", "launchMode", p.launchMode, [
          { id: "popup", label: "Janelas" },
          { id: "tab", label: "Separadores" },
        ])}
        <div class="prefs-section">
          <h4 class="prefs-title">Layout seleção múltipla</h4>
          <select id="prefDefaultLayout" class="control-select">${layoutOptionsHtml}</select>
        </div>
      </div>

      <div class="prefs-toggles">
        ${buildToggleRow("showDescriptions", "Mostrar descrições nos cartões", "Aplicado nos modos Normal e Compacto.", p.showDescriptions)}
        ${buildToggleRow("showTags", "Mostrar tags nos cartões", "Mantém as tags pesquisáveis mesmo se as ocultares visualmente.", p.showTags)}
        ${buildToggleRow("sidebarCollapsed", "Barra lateral recolhida (modo carril)", "Maximiza a largura útil em ecrãs desktop.", p.sidebarCollapsed)}
      </div>
    `;
  } else {
    const themeMeta = getThemeMeta(p.theme);
    const densityLabels = { comfortable: "Normal", compact: "Compacto", ultra: "Super Compacto" };
    bodyHtml = `
      <div class="prefs-system-card">
        <div class="prefs-system-meta">
          <span>Tema: <strong>${escapeHtml(themeMeta.label)}</strong></span>
          <span>Destaque: <strong>${p.accent === "custom" ? escapeHtml(customHex.toUpperCase()) : escapeHtml(getAccentMeta(p.accent).label)}</strong></span>
          <span>Cartões: <strong>${escapeHtml(densityLabels[p.density] || "Normal")} · ${p.gridColumns ? `${p.gridColumns}/linha` : "Auto"}</strong></span>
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

  const syncColsSliderUi = (colsVal) => {
    const rangeEl = container.querySelector("#prefGridColsRange");
    const badgeEl = container.querySelector("#prefGridColsBadge");
    const autoBtn = container.querySelector("#prefGridColsAutoBtn");
    const cardEl = container.querySelector("#prefGridColsCard");
    if (!rangeEl || !badgeEl || !autoBtn || !cardEl) return;

    const isAuto = !colsVal;
    cardEl.classList.toggle("is-auto", isAuto);
    autoBtn.classList.toggle("active", isAuto);
    badgeEl.textContent = isAuto ? "Automático" : `${colsVal} por linha`;
    if (!isAuto) {
      rangeEl.value = String(colsVal);
      rangeEl.style.setProperty("--range-pct", `${computeRangePercent(colsVal)}%`);
    } else {
      rangeEl.style.setProperty("--range-pct", "0%");
    }
    container.querySelectorAll("[data-cols-tick]").forEach((t) => {
      t.classList.toggle("active", !isAuto && Number(t.dataset.colsTick) === colsVal);
    });
  };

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

    if (e.target.closest("#prefGridColsAutoBtn")) {
      persistLiveDebounced.cancel();
      updatePrefs({ gridColumns: 0 });
      syncColsSliderUi(0);
      return;
    }

    const tickBtn = e.target.closest("[data-cols-tick]");
    if (tickBtn) {
      const val = Number(tickBtn.dataset.colsTick);
      persistLiveDebounced.cancel();
      updatePrefs({ gridColumns: val });
      syncColsSliderUi(val);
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
      return;
    }
    if (e.target.id === "prefCustomAccent" || e.target.id === "prefGridColsRange") {
      persistLiveDebounced.cancel();
      persistCurrentPrefs();
    }
  };

  const rangeInput = container.querySelector("#prefGridColsRange");
  if (rangeInput) {
    const onRangeInteract = () => {
      const val = Number(rangeInput.value);
      updatePrefs({ gridColumns: val }, { persist: false });
      persistLiveDebounced();
      syncColsSliderUi(val);
    };
    rangeInput.addEventListener("input", onRangeInteract);
    // Permite ativar o valor atual ao clicar no track mesmo quando estava em "Auto"
    rangeInput.addEventListener("pointerdown", () => {
      if (!getPrefs().gridColumns) {
        const val = Number(rangeInput.value);
        updatePrefs({ gridColumns: val }, { persist: false });
        syncColsSliderUi(val);
      }
    });
  }

  const colorInput = container.querySelector("#prefCustomAccent");
  if (colorInput) {
    colorInput.addEventListener("input", (e) => {
      const hex = e.target.value;
      updatePrefs({ accent: "custom", customAccent: hex }, { persist: false });
      persistLiveDebounced();
      const labelSpan = colorInput.parentElement?.querySelector("span");
      if (labelSpan) labelSpan.textContent = `Livre (${hex.toUpperCase()})`;
      container.querySelectorAll(".accent-pill").forEach((pill) => {
        pill.classList.toggle("active", pill.classList.contains("accent-pill-custom"));
      });
    });
  }
}
