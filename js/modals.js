/**
 * Gestão unificada de modais animados, toasts e formulários de edição.
 */

import {
  getState,
  upsertTool,
  deleteTool,
  upsertWorkspace,
  deleteWorkspace,
  upsertPrompt,
  deletePrompt,
  exportCatalogJson,
  commitImportedCatalog,
} from "./state.js";

import {
  escapeHtml,
  LAYOUT_LABELS,
  MAX_PROMPT_LENGTH,
  getToolShortcut,
  extractPromptVariables,
  formatPromptPreviewHtml,
  substitutePromptVariables,
  TOOL_GLOW_PRESETS,
  resolveMedallionGlowColor,
  foldText,
  getDomain,
  resolveEffectiveLayout,
  sanitizeCssColor,
  toggleMarkdownBoldInTextarea,
  toggleMarkdownItalicInTextarea,
} from "./utils.js";

import { renderToolMiniLogo, bindLogoFallbacks, renderToolBannerVisual } from "./brandIcons.js";
import { getPrefs } from "./prefs.js";
import { renderPrefsContent } from "./views/prefsView.js";
import {
  getModelPlatformForEffort,
  hasEffortPlatformOverride,
  getLocalArtifact,
} from "./ailab.js";
import {
  IDEA_COLOR_PRESETS,
  upsertIdea,
  deleteIdea,
  addIdeaToTimeline,
  removeIdeaFromTimeline,
  exportIdeasSnapshot,
  importIdeasSnapshot,
} from "./ideas.js";

const modalCloseTimers = new WeakMap();

const TOAST_ICONS = {
  info: "#i-check",
  warn: "#i-alert-triangle",
  error: "#i-alert-circle",
};

export function showToast(message, type = "info", { actionLabel = "", onAction = null, durationMs = null } = {}) {
  const stack = document.getElementById("toastStack");
  if (!stack) return;
  const normalizedType = TOAST_ICONS[type] ? type : "info";
  const el = document.createElement("div");
  el.className = `toast ${normalizedType}`;
  el.title = "Clica para fechar";

  const iconWrap = document.createElement("span");
  iconWrap.className = "toast-icon";
  iconWrap.setAttribute("aria-hidden", "true");
  iconWrap.innerHTML = `<svg class="icon"><use href="${TOAST_ICONS[normalizedType]}"></use></svg>`;

  const msgSpan = document.createElement("span");
  msgSpan.className = "toast-msg";
  msgSpan.textContent = String(message || "");

  let actionBtn = null;
  if (actionLabel && typeof onAction === "function") {
    actionBtn = document.createElement("button");
    actionBtn.type = "button";
    actionBtn.className = "toast-action-btn";
    actionBtn.textContent = actionLabel;
  }

  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "toast-close";
  closeBtn.setAttribute("aria-label", "Fechar notificação");
  closeBtn.textContent = "×";

  el.appendChild(iconWrap);
  el.appendChild(msgSpan);
  if (actionBtn) el.appendChild(actionBtn);
  el.appendChild(closeBtn);
  stack.appendChild(el);

  let dismissed = false;
  const durPref = getPrefs().toastDuration || "normal";
  const baseMs = durPref === "short" ? 2200 : durPref === "long" ? 5500 : 3400;
  const defaultMs = normalizedType === "info" ? baseMs : Math.round(baseMs * 1.35);
  let remainingMs =
    Number.isFinite(Number(durationMs)) && Number(durationMs) > 0
      ? Number(durationMs)
      : actionBtn
        ? Math.max(5200, defaultMs)
        : defaultMs;
  let timerStart = Date.now();
  let hideTimer = null;

  const dismiss = () => {
    if (dismissed) return;
    dismissed = true;
    if (hideTimer) clearTimeout(hideTimer);
    el.classList.add("is-leaving");
    setTimeout(() => el.remove(), 220);
  };

  const schedule = (ms) => {
    if (dismissed) return;
    if (hideTimer) clearTimeout(hideTimer);
    timerStart = Date.now();
    hideTimer = setTimeout(dismiss, Math.max(400, ms));
  };

  el.addEventListener("mouseenter", () => {
    if (hideTimer) {
      clearTimeout(hideTimer);
      hideTimer = null;
      remainingMs = Math.max(600, remainingMs - (Date.now() - timerStart));
    }
  });
  el.addEventListener("mouseleave", () => schedule(remainingMs));
  if (actionBtn) {
    actionBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      dismiss();
      try {
        onAction();
      } catch (err) {
        console.warn("[AI Center] Erro na ação do toast:", err);
      }
    });
  }
  closeBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    dismiss();
  });
  el.addEventListener("click", () => {
    if (window.getSelection && window.getSelection().toString().trim()) return;
    dismiss();
  });

  schedule(remainingMs);
}

const focusTrapMeta = new WeakMap();
const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function getFocusableElements(root) {
  if (!root) return [];
  return Array.from(root.querySelectorAll(FOCUSABLE_SELECTOR)).filter(
    (el) => el.offsetParent !== null && !el.closest(".hidden")
  );
}

export function installFocusTrap(container, { previousFocus = null, autoFocus = true } = {}) {
  if (!container) return;
  releaseFocusTrap(container, { restore: false });
  const prev =
    previousFocus ||
    (document.activeElement instanceof HTMLElement ? document.activeElement : null);

  const onKeydown = (e) => {
    if (e.key !== "Tab") return;
    const focusables = getFocusableElements(container);
    if (!focusables.length) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (e.shiftKey) {
      if (document.activeElement === first || !container.contains(document.activeElement)) {
        e.preventDefault();
        last.focus();
      }
    } else if (document.activeElement === last || !container.contains(document.activeElement)) {
      e.preventDefault();
      first.focus();
    }
  };

  container.addEventListener("keydown", onKeydown);
  focusTrapMeta.set(container, { onKeydown, prev });

  if (autoFocus) {
    requestAnimationFrame(() => {
      if (!container.isConnected || container.classList.contains("hidden")) return;
      if (container.contains(document.activeElement)) return;
      const bodyRoot = container.querySelector(".modal-body");
      const formField = bodyRoot
        ? Array.from(
            bodyRoot.querySelectorAll(
              'form input:not([disabled]):not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="color"]):not([type="range"]), form textarea:not([disabled]), form select:not([disabled])'
            )
          ).find((el) => el.offsetParent !== null && !el.closest(".hidden"))
        : null;
      const preferred = formField || getFocusableElements(bodyRoot)[0] || getFocusableElements(container)[0];
      if (preferred) preferred.focus();
    });
  }
}

export function releaseFocusTrap(container, { restore = true } = {}) {
  if (!container) return null;
  const meta = focusTrapMeta.get(container);
  if (!meta) return null;
  container.removeEventListener("keydown", meta.onKeydown);
  focusTrapMeta.delete(container);
  if (restore && meta.prev && meta.prev.isConnected) {
    try {
      meta.prev.focus({ preventScroll: true });
    } catch {
      // ignora
    }
  }
  return meta.prev;
}

export function showModalBackdrop(modalEl) {
  if (!modalEl) return;
  const prevTimer = modalCloseTimers.get(modalEl);
  if (prevTimer) {
    clearTimeout(prevTimer);
    modalCloseTimers.delete(modalEl);
  }
  const existingMeta = focusTrapMeta.get(modalEl);
  const preservedPrev =
    !modalEl.classList.contains("hidden") && existingMeta?.prev?.isConnected
      ? existingMeta.prev
      : null;
  modalEl.classList.remove("hidden", "is-closing");
  installFocusTrap(modalEl, { previousFocus: preservedPrev });
}

export function cleanupFloatingSettingsPreview() {
  const modal = document.getElementById("editorModal");
  if (modal) modal.classList.remove("has-settings-preview");
  const fl = document.getElementById("settingsPreviewFloat");
  if (fl) fl.remove();
  window.dispatchEvent(new CustomEvent("aicenter:settings-closed"));
}

export function hideModalBackdrop(modalEl, durationMs = 170) {
  if (!modalEl || modalEl.classList.contains("hidden") || modalEl.classList.contains("is-closing")) {
    return;
  }
  modalEl.classList.add("is-closing");
  const timer = setTimeout(() => {
    modalEl.classList.add("hidden");
    modalEl.classList.remove("is-closing");
    if (modalEl.id === "editorModal") {
      cleanupFloatingSettingsPreview();
      document.getElementById("editorModalDialog")?.classList.remove("modal-chat-inspector", "has-preview");
    }
    modalCloseTimers.delete(modalEl);
    releaseFocusTrap(modalEl, { restore: true });
  }, durationMs);
  modalCloseTimers.set(modalEl, timer);
}

export function isAnyModalOpen() {
  const cmd = document.getElementById("cmdModal");
  const ed = document.getElementById("editorModal");
  return (
    Boolean(cmd && !cmd.classList.contains("hidden")) ||
    Boolean(ed && !ed.classList.contains("hidden"))
  );
}

export function openEditorModal(
  title,
  contentNode,
  { subtitle = "", wide = false, studio = false, compactStudio = false, settingsLayout = false } = {}
) {
  const modal = document.getElementById("editorModal");
  const dialog = document.getElementById("editorModalDialog");
  const subEl = document.getElementById("editorModalSub");

  if (!settingsLayout) cleanupFloatingSettingsPreview();
  dialog.classList.remove("modal-chat-inspector", "has-preview");
  dialog.classList.toggle("modal-wide", Boolean(wide && !studio && !settingsLayout));
  dialog.classList.toggle("modal-studio", Boolean(studio && !settingsLayout));
  dialog.classList.toggle("is-studio-compact", Boolean(studio && compactStudio && !settingsLayout));
  dialog.classList.toggle("modal-settings", Boolean(settingsLayout));
  document.getElementById("editorModalTitle").textContent = title;
  if (subtitle) {
    subEl.textContent = subtitle;
    subEl.classList.remove("hidden");
  } else {
    subEl.textContent = "";
    subEl.classList.add("hidden");
  }

  const body = document.getElementById("editorModalBody");
  body.innerHTML = "";
  body.appendChild(contentNode);

  if (studio && contentNode?.tagName === "FORM") {
    contentNode.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        contentNode.requestSubmit();
      }
    });
  }

  showModalBackdrop(modal);
}

export function closeEditorModal() {
  hideModalBackdrop(document.getElementById("editorModal"), 170);
}

export function openPrefsModal({
  initialCategory = null,
  labStats = { models: 0, runs: 0 },
  onExport,
  onImport,
  onResetCatalog,
  onExportFullBackup,
  onImportFullBackup,
  cloudHandlers = null,
}) {
  const { tools, workspaces, prompts } = getState();
  const wrap = document.createElement("div");
  wrap.className = "settings-modal-host";

  renderPrefsContent(wrap, {
    initialCategory,
    stats: {
      tools: tools.length,
      workspaces: workspaces.length,
      prompts: prompts.length,
    },
    labStats,
    onExport,
    onImport,
    onResetCatalog,
    onExportFullBackup,
    onImportFullBackup,
    cloudHandlers,
    onClose: closeEditorModal,
    onToast: showToast,
  });

  openEditorModal("Definições", wrap, {
    settingsLayout: true,
  });
}

export function openFullBackupImportModal({
  filename,
  backup,
  catalogSummary = "",
  catalogDiscarded = null,
  desktopProtocols = [],
  onApply,
}) {
  const form = document.createElement("form");
  form.className = "form-grid";

  const hasCatalog = Boolean(backup.catalog && Array.isArray(backup.catalog.tools));
  const hasLab = Boolean(backup.ailab && Array.isArray(backup.ailab.runs));
  const hasBlueprint = Boolean(backup.blueprint && typeof backup.blueprint === "object");
  const hasPrefs = Boolean(backup.prefs && typeof backup.prefs === "object");
  const hasIdeas = Array.isArray(backup.projectIdeas);

  const exportedAt = backup.exportedAt
    ? new Date(backup.exportedAt).toLocaleString("pt-PT", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "data desconhecida";

  const labModelsCount = Array.isArray(backup.ailab?.models) ? backup.ailab.models.length : 0;
  const labRunsCount = Array.isArray(backup.ailab?.runs) ? backup.ailab.runs.length : 0;
  const bpCustomCount = backup.blueprint?.customBlocks
    ? Object.keys(backup.blueprint.customBlocks).length
    : 0;

  const warnLines = [];
  if (catalogDiscarded && catalogDiscarded.total > 0) {
    warnLines.push(
      `<div><strong>Registos descartados:</strong> ${catalogDiscarded.total} item(s) inválido(s) ou duplicado(s) no catálogo serão ignorados (${catalogDiscarded.tools} ferr., ${catalogDiscarded.workspaces} ws., ${catalogDiscarded.prompts} prompts).</div>`
    );
  }
  if (Array.isArray(desktopProtocols) && desktopProtocols.length > 0) {
    const protHtml = desktopProtocols
      .map((d) => `${escapeHtml(d.name)} (<code>${escapeHtml(d.protocolUrl)}</code>)`)
      .join(", ");
    warnLines.push(
      `<div><strong>Protocolos locais incluídos:</strong> ${protHtml}</div>`
    );
  }
  const warningsHtml = warnLines.length
    ? `<div class="backup-warn-box" role="alert">${warnLines.join("")}</div>`
    : "";

  form.innerHTML = `
    <div class="field-hint">
      Ficheiro: <strong>${escapeHtml(filename)}</strong> · Versão ${escapeHtml(backup.version || "?")} · Exportado em ${escapeHtml(exportedAt)}
    </div>

    ${warningsHtml}

    <div class="backup-checklist">
      <label class="backup-check-row${hasCatalog ? "" : " is-disabled"}">
        <input type="checkbox" name="includeCatalog" ${hasCatalog ? "checked" : "disabled"} />
        <span class="backup-check-copy">
          <strong>Catálogo (Ferramentas, Workspaces & Prompts)</strong>
          <small>${escapeHtml(catalogSummary || (hasCatalog ? `${backup.catalog.tools.length} ferramentas` : "Não incluído neste backup"))}</small>
        </span>
      </label>

      <label class="backup-check-row${hasLab ? "" : " is-disabled"}">
        <input type="checkbox" name="includeLab" ${hasLab ? "checked" : "disabled"} />
        <span class="backup-check-copy">
          <strong>AI Lab (Modelos & Avaliações)</strong>
          <small>${hasLab ? `${labModelsCount} modelos · ${labRunsCount} avaliações` : "Não incluído neste backup"}</small>
        </span>
      </label>

      <label class="backup-check-row${hasBlueprint ? "" : " is-disabled"}">
        <input type="checkbox" name="includeBlueprint" ${hasBlueprint ? "checked" : "disabled"} />
        <span class="backup-check-copy">
          <strong>Blueprint</strong>
          <small>${hasBlueprint ? `Seleção atual + ${bpCustomCount} bloco(s) personalizado(s)` : "Não incluído neste backup"}</small>
        </span>
      </label>

      <label class="backup-check-row${hasIdeas ? "" : " is-disabled"}">
        <input type="checkbox" name="includeIdeas" ${hasIdeas ? "checked" : "disabled"} />
        <span class="backup-check-copy">
          <strong>Ideias de Projetos (Meus Projetos)</strong>
          <small>${hasIdeas ? `${backup.projectIdeas.length} ideia(s) guardada(s)` : "Não incluído neste backup"}</small>
        </span>
      </label>

      <label class="backup-check-row${hasPrefs ? "" : " is-disabled"}">
        <input type="checkbox" name="includePrefs" ${hasPrefs ? "checked" : "disabled"} />
        <span class="backup-check-copy">
          <strong>Preferências & Temas</strong>
          <small>${hasPrefs ? `Tema "${escapeHtml(backup.prefs.theme || "amoled")}", cor de destaque, densidade e grelha` : "Não incluído neste backup"}</small>
        </span>
      </label>
    </div>

    <div class="form-actions">
      <button type="button" class="btn btn-outline btn-sm" data-cancel>Cancelar</button>
      <button type="submit" class="btn btn-primary btn-sm">Restaurar Selecionados</button>
    </div>
  `;

  form.querySelector("[data-cancel]").addEventListener("click", closeEditorModal);
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const chosen = {
      catalog: fd.get("includeCatalog") === "on",
      ailab: fd.get("includeLab") === "on",
      blueprint: fd.get("includeBlueprint") === "on",
      ideas: fd.get("includeIdeas") === "on",
      prefs: fd.get("includePrefs") === "on",
    };
    if (!chosen.catalog && !chosen.ailab && !chosen.blueprint && !chosen.ideas && !chosen.prefs) {
      showToast("Seleciona pelo menos uma secção para restaurar.", "warn");
      return;
    }
    try {
      onApply(chosen);
      closeEditorModal();
    } catch (err) {
      showToast(err.message || "Falha ao restaurar backup.", "error");
    }
  });

  openEditorModal("Importar Backup Completo", form, {
    subtitle: "Escolhe exatamente o que pretendes restaurar neste browser.",
    wide: true,
  });
}

export function openToolModal(tool = null) {
  const { categories, tools } = getState();
  const isEdit = Boolean(tool);
  const form = document.createElement("form");
  form.className = "studio-form";

  const catOptions = categories
    .map(
      (c) =>
        `<option value="${escapeHtml(c.id)}" ${tool?.category === c.id ? "selected" : ""}>${escapeHtml(c.name)}</option>`
    )
    .join("");

  const currentShortcut = tool ? getToolShortcut(tool.id, tools) : "";
  const shortcutBadgeText = currentShortcut ? `Tecla ${currentShortcut}` : "Auto (1–0)";
  const initialGlowColor = tool ? resolveMedallionGlowColor(tool.color) : "#38bdf8";
  const initialBannerBg = tool?.bannerBg || "#f4f6fb";

  const glowSwatchesHtml = TOOL_GLOW_PRESETS.map(
    (p) => `
      <button
        type="button"
        class="glow-swatch-dot${initialGlowColor.toLowerCase() === p.hex.toLowerCase() ? " active" : ""}"
        data-tool-glow="${p.hex}"
        style="background:${p.hex}"
        title="${escapeHtml(p.label)} (${p.hex.toUpperCase()})"
        aria-label="${escapeHtml(p.label)}"
      ></button>
    `
  ).join("");

  form.innerHTML = `
    <div class="studio-body">
      <div class="studio-split">
        <div class="studio-col">
          <div class="studio-panel studio-preview-panel">
            <div class="studio-section-kicker">
              <span>Pré-visualização</span>
              <span class="studio-tool-preview-kbd" title="Atalho automático pela posição">${escapeHtml(shortcutBadgeText)}</span>
            </div>
            <div class="studio-tool-preview" id="toolLivePreview">
              <div class="studio-tool-preview-top">
                <span class="studio-tool-preview-cat" id="toolPrevCat">—</span>
              </div>
              <div class="tool-banner" id="toolPrevBanner" style="--banner-bg:${escapeHtml(initialBannerBg)};--tool-color:${escapeHtml(initialGlowColor)}"></div>
              <div class="studio-tool-preview-meta">
                <strong class="studio-tool-preview-name" id="toolPrevName">${escapeHtml(tool?.name || "Nova Ferramenta")}</strong>
                <span class="studio-tool-preview-sub" id="toolPrevSub">—</span>
              </div>
            </div>
          </div>

          <div class="studio-panel">
            <div class="studio-section-kicker"><span>Aparência</span></div>
            <div class="glow-swatch-row" role="group" aria-label="Sugestões rápidas de cor do glow">
              ${glowSwatchesHtml}
            </div>
            <div class="studio-color-pair">
              <div class="field">
                <label for="toolColor">Glow</label>
                <div class="color-picker-field">
                  <input id="toolColor" name="color" type="color" value="${escapeHtml(initialGlowColor)}" />
                  <span class="color-picker-hex" id="toolColorHex">${escapeHtml(initialGlowColor.toUpperCase())}</span>
                </div>
              </div>
              <div class="field">
                <label for="toolBannerBg">Fundo Hero</label>
                <div class="color-picker-field">
                  <input id="toolBannerBg" name="bannerBg" type="color" value="${escapeHtml(initialBannerBg)}" />
                  <span class="color-picker-hex" id="toolBannerBgHex">${escapeHtml(initialBannerBg.toUpperCase())}</span>
                </div>
              </div>
            </div>
            <div class="field">
              <label for="toolLogo">Logotipo (opcional)</label>
              <input id="toolLogo" name="logo" value="${escapeHtml(tool?.logo || "")}" placeholder="assets/logos/nome.png" />
            </div>
          </div>
        </div>

        <div class="studio-col">
          <div class="studio-panel">
            <div class="studio-section-kicker"><span>Identidade &amp; Acesso</span></div>
            <div class="form-row-2">
              <div class="field">
                <label for="toolName">Nome</label>
                <input id="toolName" name="name" required value="${escapeHtml(tool?.name || "")}" placeholder="Ex.: Perplexity" />
              </div>
              <div class="field">
                <label for="toolCategory">Categoria</label>
                <select id="toolCategory" name="category">${catOptions}</select>
              </div>
            </div>
            <div class="form-row-2">
              <div class="field">
                <label for="toolUrl">URL Web</label>
                <input id="toolUrl" name="url" type="url" required value="${escapeHtml(tool?.url || "")}" placeholder="https://..." />
              </div>
              <div class="field">
                <label for="toolProtocol">Protocolo App Local (opcional)</label>
                <input id="toolProtocol" name="protocolUrl" value="${escapeHtml(tool?.protocolUrl || "")}" placeholder="vscode://, claude://, deadliner://open" />
              </div>
            </div>
          </div>

          <div class="studio-panel">
            <div class="studio-section-kicker"><span>Detalhes</span></div>
            <div class="field">
              <label for="toolTags">Tags (separadas por vírgula)</label>
              <input id="toolTags" name="tags" value="${escapeHtml((tool?.tags || []).join(", "))}" placeholder="ia, pesquisa, codigo" />
            </div>
            <div class="field">
              <div class="field-label-row">
                <label for="toolDesc">Descrição</label>
                ${renderFormatMiniButtonsHtml()}
              </div>
              <textarea id="toolDesc" name="description" rows="4" placeholder="Para que usas esta ferramenta?">${escapeHtml(tool?.description || "")}</textarea>
            </div>
          </div>
        </div>
      </div>
    </div>

    <div class="studio-footer">
      <div class="studio-footer-left">
        <span class="studio-kbd-hint">Ctrl+Enter para guardar</span>
      </div>
      <div class="studio-footer-actions">
        <button type="button" class="btn btn-outline btn-sm" data-cancel>Cancelar</button>
        <button type="submit" class="btn btn-primary btn-sm">${isEdit ? "Guardar Alterações" : "Adicionar Ferramenta"}</button>
      </div>
    </div>
  `;

  const nameInp = form.querySelector("#toolName");
  const urlInp = form.querySelector("#toolUrl");
  const protoInp = form.querySelector("#toolProtocol");
  const catSel = form.querySelector("#toolCategory");
  const logoInp = form.querySelector("#toolLogo");
  const glowColorInp = form.querySelector("#toolColor");
  const glowColorHex = form.querySelector("#toolColorHex");
  const bannerBgInp = form.querySelector("#toolBannerBg");
  const bannerBgHex = form.querySelector("#toolBannerBgHex");
  const prevBanner = form.querySelector("#toolPrevBanner");
  const prevName = form.querySelector("#toolPrevName");
  const prevSub = form.querySelector("#toolPrevSub");
  const prevCat = form.querySelector("#toolPrevCat");

  const syncPreview = () => {
    const nm = nameInp.value.trim() || "Nova Ferramenta";
    const u = urlInp.value.trim();
    const pr = protoInp.value.trim();
    const lg = logoInp.value.trim();
    const glow = resolveMedallionGlowColor(glowColorInp.value || "#38bdf8");
    const bg = sanitizeCssColor(bannerBgInp.value, "#f4f6fb");
    const catObj = categories.find((c) => c.id === catSel.value);

    prevName.textContent = nm;
    prevSub.textContent = pr || (u ? getDomain(u) : "https://...");
    prevCat.textContent = catObj ? catObj.name : "Categoria";
    prevBanner.style.setProperty("--banner-bg", bg);
    prevBanner.style.setProperty("--tool-color", glow);
    prevBanner.innerHTML = renderToolBannerVisual({
      id: tool?.id || "preview",
      name: nm,
      url: u || "https://example.com",
      logo: lg || undefined,
      color: glow,
      bannerBg: bg,
      icon: tool?.icon,
    });
    bindLogoFallbacks(prevBanner);
  };

  const syncGlowColorUi = (hex) => {
    const norm = String(hex || "#38bdf8").toLowerCase();
    glowColorInp.value = norm;
    if (glowColorHex) glowColorHex.textContent = norm.toUpperCase();
    form.querySelectorAll("[data-tool-glow]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.toolGlow.toLowerCase() === norm);
    });
    syncPreview();
  };

  form.querySelectorAll("[data-tool-glow]").forEach((btn) => {
    btn.addEventListener("click", () => syncGlowColorUi(btn.dataset.toolGlow));
  });
  glowColorInp.addEventListener("input", () => syncGlowColorUi(glowColorInp.value));
  bannerBgInp.addEventListener("input", () => {
    if (bannerBgHex) bannerBgHex.textContent = String(bannerBgInp.value || "#f4f6fb").toUpperCase();
    syncPreview();
  });
  [nameInp, urlInp, protoInp, logoInp].forEach((el) => el.addEventListener("input", syncPreview));
  catSel.addEventListener("change", syncPreview);
  syncPreview();
  wireFormatButtons(form, form.querySelector("#toolDesc"));

  form.querySelector("[data-cancel]").addEventListener("click", closeEditorModal);
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const tags = String(fd.get("tags") || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const protocolUrl = String(fd.get("protocolUrl") || "").trim();
    const logoPath = String(fd.get("logo") || "").trim();

    try {
      upsertTool({
        id: tool?.id,
        name: String(fd.get("name")).trim(),
        url: String(fd.get("url")).trim(),
        protocolUrl: protocolUrl || undefined,
        isDesktopApp: Boolean(protocolUrl),
        logo: logoPath || undefined,
        category: String(fd.get("category")),
        color: String(fd.get("color") || tool?.color || "#38bdf8"),
        bannerBg: String(fd.get("bannerBg") || "#f4f6fb"),
        icon: tool?.icon,
        description: String(fd.get("description") || "").trim(),
        pinned: tool ? Boolean(tool.pinned) : false,
        tags,
      });
      closeEditorModal();
      showToast(isEdit ? "Ferramenta atualizada." : "Ferramenta adicionada.");
    } catch (err) {
      showToast(err.message || "Dados inválidos na ferramenta.", "error");
    }
  });

  openEditorModal(isEdit ? "Editar Ferramenta" : "Nova Ferramenta", form, { studio: true });
}

export function openWorkspaceModal(ws = null) {
  const { tools } = getState();
  const toolsById = new Map(tools.map((t) => [t.id, t]));
  const isEdit = Boolean(ws);
  const selectedIds = [];
  for (const id of ws?.toolIds || []) {
    if (toolsById.has(id) && !selectedIds.includes(id)) selectedIds.push(id);
  }
  const initialLayout = ws?.layout || "split-50";

  const form = document.createElement("form");
  form.className = "studio-form";

  const layoutPresets = [
    { id: "single", label: "Auto", wire: "w-single", cells: 1 },
    { id: "split-50", label: "50/50", wire: "w-50", cells: 2 },
    { id: "split-60-40", label: "60/40", wire: "w-60", cells: 2 },
    { id: "cols-3", label: "3 Cols", wire: "w-3", cells: 3 },
    { id: "grid-2x2", label: "2×2", wire: "w-2x2", cells: 4 },
  ];

  const layoutBtnsHtml = layoutPresets
    .map(
      (lp) => `
        <button
          type="button"
          class="studio-layout-btn${initialLayout === lp.id ? " active" : ""}"
          data-ws-layout="${lp.id}"
          title="${escapeHtml(LAYOUT_LABELS[lp.id] || lp.label)}"
        >
          <span class="studio-layout-wire ${lp.wire}" aria-hidden="true">${"<i></i>".repeat(lp.cells)}</span>
          <span>${escapeHtml(lp.label)}</span>
        </button>
      `
    )
    .join("");

  const checkboxes = tools
    .map((t) => {
      const isChecked = selectedIds.includes(t.id);
      const searchHay = foldText(`${t.name} ${t.description || ""} ${(t.tags || []).join(" ")}`);
      return `
        <label class="checkbox-pill${isChecked ? " is-checked" : ""}" data-ws-tool-row="${escapeHtml(t.id)}" data-search="${escapeHtml(searchHay)}">
          <input type="checkbox" name="toolIds" value="${escapeHtml(t.id)}" ${isChecked ? "checked" : ""} />
          ${renderToolMiniLogo(t, 16, { framed: true })}
          <span class="checkbox-pill-label">${escapeHtml(t.name)}</span>
        </label>
      `;
    })
    .join("");

  form.innerHTML = `
    <div class="studio-body">
      <div class="studio-split is-ws">
        <div class="studio-col">
          <div class="studio-panel">
            <div class="studio-section-kicker"><span>Identidade</span></div>
            <div class="field">
              <label for="wsName">Nome do Workspace</label>
              <input id="wsName" name="name" required value="${escapeHtml(ws?.name || "")}" placeholder="Ex.: Revisão de Código" />
            </div>
            <div class="field">
              <label for="wsDesc">Descrição</label>
              <input id="wsDesc" name="description" value="${escapeHtml(ws?.description || "")}" placeholder="Objetivo desta combinação" />
            </div>
          </div>

          <div class="studio-panel">
            <div class="studio-section-kicker">
              <span>Layout de Janelas</span>
              <span id="wsLayoutActiveLabel">${escapeHtml(LAYOUT_LABELS[initialLayout] || initialLayout)}</span>
            </div>
            <input type="hidden" id="wsLayoutInput" name="layout" value="${escapeHtml(initialLayout)}" />
            <div class="studio-layout-grid" role="group" aria-label="Escolher layout de janelas">
              ${layoutBtnsHtml}
            </div>
            <div class="studio-ws-preview-wrap">
              <div class="studio-ws-stage" id="wsLiveStage"></div>
              <div class="studio-ws-chips" id="wsSelectedChips"></div>
            </div>
          </div>
        </div>

        <div class="studio-col">
          <div class="studio-panel">
            <div class="studio-picker-head">
              <div class="studio-section-kicker">
                <span>Ferramentas incluídas</span>
                <span class="studio-picker-count" id="wsCountBadge">0 / 4</span>
              </div>
              <button type="button" class="btn btn-outline btn-xs" id="wsClearToolsBtn">Limpar</button>
            </div>
            <div class="studio-picker-search">
              <svg class="icon" aria-hidden="true"><use href="#i-search"></use></svg>
              <input type="search" id="wsToolFilterInp" placeholder="Filtrar ferramentas por nome ou tag…" autocomplete="off" />
            </div>
            <div class="studio-tool-picker-list" id="wsToolPickerList">${checkboxes}</div>
          </div>
        </div>
      </div>
    </div>

    <div class="studio-footer">
      <div class="studio-footer-left">
        <span class="studio-kbd-hint">Seleciona 2 a 4 ferramentas · Ctrl+Enter para guardar</span>
      </div>
      <div class="studio-footer-actions">
        <button type="button" class="btn btn-outline btn-sm" data-cancel>Cancelar</button>
        <button type="submit" class="btn btn-primary btn-sm">${isEdit ? "Guardar Workspace" : "Criar Workspace"}</button>
      </div>
    </div>
  `;

  bindLogoFallbacks(form);

  const layoutInp = form.querySelector("#wsLayoutInput");
  const layoutActiveLbl = form.querySelector("#wsLayoutActiveLabel");
  const liveStage = form.querySelector("#wsLiveStage");
  const chipsRoot = form.querySelector("#wsSelectedChips");
  const countBadge = form.querySelector("#wsCountBadge");
  const filterInp = form.querySelector("#wsToolFilterInp");
  const pickerList = form.querySelector("#wsToolPickerList");

  const LAYOUT_CLS = {
    single: "ws-layout-single",
    "split-50": "ws-layout-50-50",
    "split-60-40": "ws-layout-60-40",
    "cols-3": "ws-layout-cols-3",
    "grid-2x2": "ws-layout-grid-2x2",
  };

  const syncWorkspacePreview = () => {
    const resolved = selectedIds.map((id) => toolsById.get(id)).filter(Boolean);
    const eff = resolveEffectiveLayout(layoutInp.value, resolved.length);
    liveStage.className = `studio-ws-stage ${LAYOUT_CLS[eff] || "ws-layout-50-50"}`;

    if (resolved.length) {
      liveStage.innerHTML = resolved
        .slice(0, 4)
        .map(
          (t) => `
            <div class="ws-preview-pane" style="--pane-bg:${sanitizeCssColor(t.bannerBg, "#f4f6fb")}" title="${escapeHtml(t.name)}">
              ${renderToolMiniLogo(t, resolved.length >= 4 ? 22 : 28, { framed: false })}
            </div>
          `
        )
        .join("");
      bindLogoFallbacks(liveStage);
    } else {
      liveStage.innerHTML = '<div class="ws-preview-empty">Escolhe 2 a 4 ferramentas →</div>';
    }

    chipsRoot.innerHTML = resolved.length
      ? resolved
          .map(
            (t) => `
              <span class="studio-ws-chip">
                ${renderToolMiniLogo(t, 13, { framed: true })}
                <span>${escapeHtml(t.name)}</span>
                <button type="button" data-remove-ws-tool="${escapeHtml(t.id)}" title="Remover ${escapeHtml(t.name)}" aria-label="Remover ${escapeHtml(t.name)}">×</button>
              </span>
            `
          )
          .join("")
      : '<span class="field-hint">Nenhuma selecionada ainda.</span>';
    bindLogoFallbacks(chipsRoot);

    chipsRoot.querySelectorAll("[data-remove-ws-tool]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const rid = btn.dataset.removeWsTool;
        const idx = selectedIds.indexOf(rid);
        if (idx >= 0) selectedIds.splice(idx, 1);
        const cb = pickerList.querySelector(`input[value="${CSS.escape(rid)}"]`);
        if (cb) {
          cb.checked = false;
          cb.closest(".checkbox-pill")?.classList.remove("is-checked");
        }
        syncWorkspacePreview();
      });
    });

    const n = resolved.length;
    countBadge.textContent = `${n} / 4`;
    countBadge.classList.toggle("is-ok", n >= 2 && n <= 4);
    countBadge.classList.toggle("is-warn", n < 2 || n > 4);
  };

  form.querySelectorAll("[data-ws-layout]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const next = btn.dataset.wsLayout;
      layoutInp.value = next;
      if (layoutActiveLbl) layoutActiveLbl.textContent = LAYOUT_LABELS[next] || next;
      form.querySelectorAll("[data-ws-layout]").forEach((b) => b.classList.toggle("active", b === btn));
      syncWorkspacePreview();
    });
  });

  pickerList.querySelectorAll('input[name="toolIds"]').forEach((cb) => {
    cb.addEventListener("change", () => {
      const id = cb.value;
      if (cb.checked) {
        if (selectedIds.length >= 4 && !selectedIds.includes(id)) {
          cb.checked = false;
          showToast("Máximo de 4 ferramentas por workspace.", "warn");
          return;
        }
        if (!selectedIds.includes(id)) selectedIds.push(id);
      } else {
        const idx = selectedIds.indexOf(id);
        if (idx >= 0) selectedIds.splice(idx, 1);
      }
      cb.closest(".checkbox-pill")?.classList.toggle("is-checked", cb.checked);
      syncWorkspacePreview();
    });
  });

  form.querySelector("#wsClearToolsBtn")?.addEventListener("click", () => {
    selectedIds.length = 0;
    pickerList.querySelectorAll('input[name="toolIds"]').forEach((cb) => {
      cb.checked = false;
      cb.closest(".checkbox-pill")?.classList.remove("is-checked");
    });
    syncWorkspacePreview();
  });

  filterInp?.addEventListener("input", () => {
    const q = foldText(filterInp.value.trim());
    pickerList.querySelectorAll("[data-ws-tool-row]").forEach((row) => {
      const hit = !q || (row.dataset.search || "").includes(q);
      row.classList.toggle("is-filtered-out", !hit);
    });
  });

  syncWorkspacePreview();

  form.querySelector("[data-cancel]").addEventListener("click", closeEditorModal);
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    try {
      upsertWorkspace({
        id: ws?.id,
        name: String(fd.get("name") || "").trim(),
        description: String(fd.get("description") || "").trim(),
        layout: String(fd.get("layout")),
        toolIds: [...selectedIds],
      });
      closeEditorModal();
      showToast(isEdit ? "Workspace atualizado." : "Workspace criado.");
    } catch (err) {
      showToast(err.message || "Dados inválidos no workspace.", "warn");
    }
  });

  openEditorModal(isEdit ? "Editar Workspace" : "Novo Workspace", form, { studio: true });
}

export function openPromptModal(prompt = null) {
  const { tools, prompts } = getState();
  const isEdit = Boolean(prompt);
  const form = document.createElement("form");
  form.className = "studio-form";

  const existingCats = Array.from(
    new Set([
      "Análise",
      "Código",
      "Escrita",
      "Estudo",
      "Investigação",
      "Produtividade",
      "Revisão",
      ...prompts.map((p) => p.category || "Geral"),
    ])
  ).sort((a, b) => a.localeCompare(b, "pt"));

  const catDatalist = existingCats.map((c) => `<option value="${escapeHtml(c)}"></option>`).join("");

  const toolOptions = [
    '<option value="">Nenhuma (apenas copiar)</option>',
    ...tools.map(
      (t) =>
        `<option value="${escapeHtml(t.id)}" ${prompt?.defaultToolId === t.id ? "selected" : ""}>${escapeHtml(t.name)}</option>`
    ),
  ].join("");

  const quickCatPills = existingCats
    .slice(0, 6)
    .map(
      (c) =>
        `<button type="button" class="studio-cat-pill${(prompt?.category || "Geral") === c ? " active" : ""}" data-prompt-cat="${escapeHtml(c)}">${escapeHtml(c)}</button>`
    )
    .join("");

  form.innerHTML = `
    <div class="studio-body">
      <div class="studio-split is-prompt">
        <div class="studio-col">
          <div class="studio-panel">
            <div class="studio-section-kicker"><span>Configuração</span></div>
            <div class="field">
              <label for="prTitle">Título</label>
              <input id="prTitle" name="title" required value="${escapeHtml(prompt?.title || "")}" placeholder="Ex.: Revisão crítica de código" />
            </div>
            <div class="field">
              <label for="prCat">Categoria</label>
              <input id="prCat" name="category" list="promptCatSuggestions" value="${escapeHtml(prompt?.category || "Geral")}" placeholder="Análise, Código..." />
              <datalist id="promptCatSuggestions">${catDatalist}</datalist>
              <div class="studio-cat-pills" id="prCatPills">${quickCatPills}</div>
            </div>
            <div class="field">
              <label for="prTool">Ferramenta preferida</label>
              <select id="prTool" name="defaultToolId">${toolOptions}</select>
            </div>
          </div>

          <div class="studio-panel">
            <div class="studio-section-kicker">
              <span>Variáveis Dinâmicas</span>
              <button type="button" class="btn btn-outline btn-xs" id="prInsertVarBtn" title="Inserir marcador {{variavel}} na posição do cursor">+ {{var}}</button>
            </div>
            <div class="studio-var-chips" id="prVarChips"></div>
            <span class="field-hint" id="prMetricsHint">0 palavras · 0 caracteres</span>
          </div>
        </div>

        <div class="studio-col studio-col-stretch">
          <div class="studio-panel studio-prompt-editor-panel">
            <div class="studio-section-kicker">
              <span>Texto do Prompt</span>
              <div class="field-format-tools">
                ${renderFormatMiniButtonsHtml()}
                <button type="button" class="btn btn-outline btn-xs" id="prCopyRawBtn" title="Copiar texto atual do prompt">Copiar texto</button>
              </div>
            </div>
            <textarea id="prContent" name="content" rows="12" maxlength="${MAX_PROMPT_LENGTH}" required placeholder="Ex.: Analisa o seguinte {{codigo}} e identifica bugs críticos...">${escapeHtml(prompt?.content || "")}</textarea>
          </div>
        </div>
      </div>
    </div>

    <div class="studio-footer">
      <div class="studio-footer-left">
        <label class="select-toggle">
          <input type="checkbox" name="pinned" ${prompt?.pinned ? "checked" : ""} />
          <span>Fixar no topo da biblioteca</span>
        </label>
      </div>
      <div class="studio-footer-actions">
        <button type="button" class="btn btn-outline btn-sm" data-cancel>Cancelar</button>
        <button type="submit" class="btn btn-primary btn-sm">${isEdit ? "Guardar Prompt" : "Guardar Novo Prompt"}</button>
      </div>
    </div>
  `;

  const catInput = form.querySelector("#prCat");
  const contentInput = form.querySelector("#prContent");
  const varChipsEl = form.querySelector("#prVarChips");
  const metricsHint = form.querySelector("#prMetricsHint");

  const syncCatPills = () => {
    const val = catInput.value.trim().toLowerCase();
    form.querySelectorAll("[data-prompt-cat]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.promptCat.toLowerCase() === val);
    });
  };
  catInput.addEventListener("input", syncCatPills);
  form.querySelectorAll("[data-prompt-cat]").forEach((btn) => {
    btn.addEventListener("click", () => {
      catInput.value = btn.dataset.promptCat;
      syncCatPills();
    });
  });

  const syncVarAndMetrics = () => {
    const raw = contentInput.value || "";
    const vars = extractPromptVariables(raw);
    const words = raw.trim() ? raw.trim().split(/\s+/).length : 0;
    if (metricsHint) {
      metricsHint.textContent = `${words} ${words === 1 ? "palavra" : "palavras"} · ${raw.length} caracteres`;
    }
    if (varChipsEl) {
      varChipsEl.innerHTML = vars.length
        ? vars.map((v) => `<span class="studio-var-chip">{{${escapeHtml(v)}}}</span>`).join("")
        : '<span class="field-hint">Sem variáveis — usa {{nome}} para criar campos preenchíveis.</span>';
    }
  };
  contentInput.addEventListener("input", syncVarAndMetrics);
  syncVarAndMetrics();
  wireFormatButtons(form, contentInput);

  form.querySelector("#prInsertVarBtn")?.addEventListener("click", () => {
    const start = contentInput.selectionStart ?? contentInput.value.length;
    const end = contentInput.selectionEnd ?? start;
    const snippet = "{{variavel}}";
    contentInput.setRangeText(snippet, start, end, "select");
    contentInput.setSelectionRange(start + 2, start + snippet.length - 2);
    contentInput.focus();
    syncVarAndMetrics();
  });

  form.querySelector("#prCopyRawBtn")?.addEventListener("click", async () => {
    const txt = contentInput.value.trim();
    if (!txt) return;
    try {
      await navigator.clipboard.writeText(txt);
      showToast("Texto do prompt copiado.");
    } catch {
      showToast("Falha ao copiar texto.", "error");
    }
  });

  form.querySelector("[data-cancel]").addEventListener("click", closeEditorModal);
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    try {
      upsertPrompt({
        id: prompt?.id,
        title: String(fd.get("title") || "").trim(),
        category: String(fd.get("category") || "Geral").trim() || "Geral",
        defaultToolId: String(fd.get("defaultToolId") || ""),
        content: String(fd.get("content") || "").trim(),
        pinned: fd.get("pinned") === "on",
      });
      closeEditorModal();
      showToast(isEdit ? "Prompt atualizado." : "Prompt guardado.");
    } catch (err) {
      showToast(err.message || "Dados inválidos no prompt.", "warn");
    }
  });

  openEditorModal(isEdit ? "Editar Prompt" : "Novo Prompt", form, { studio: true });
}

export function openPromptRunnerModal(prompt, preferredTool, { onCopyRaw, onOpenWithText }) {
  const { tools } = getState();
  const vars = extractPromptVariables(prompt.content);
  const form = document.createElement("form");
  form.className = "form-grid";

  const fieldsHtml = vars
    .map(
      (v, i) => `
      <div class="field">
        <label for="varInput_${i}">${escapeHtml(v)}</label>
        <textarea id="varInput_${i}" data-var-name="${escapeHtml(v)}" rows="2" placeholder="Valor para {{${escapeHtml(v)}}}..."></textarea>
      </div>
    `
    )
    .join("");

  const toolOptions = [
    '<option value="">Apenas copiar (não abrir ferramenta)</option>',
    ...tools.map(
      (t) =>
        `<option value="${escapeHtml(t.id)}" ${preferredTool?.id === t.id ? "selected" : ""}>${escapeHtml(t.name)}</option>`
    ),
  ].join("");

  form.innerHTML = `
    ${fieldsHtml}
    <div class="field">
      <label for="runnerToolSelect">Abrir ferramenta após copiar</label>
      <select id="runnerToolSelect">${toolOptions}</select>
    </div>
    <div class="field">
      <label>Pré-visualização final</label>
      <div class="prompt-body prompt-runner-preview" id="runnerPreview"></div>
    </div>
    <div class="form-actions">
      <button type="button" class="btn btn-outline btn-sm" data-cancel>Cancelar</button>
      <button type="button" class="btn btn-secondary btn-sm" id="runnerCopyOnlyBtn">Copiar Final</button>
      <button type="submit" class="btn btn-primary btn-sm" id="runnerLaunchBtn">Copiar + Abrir</button>
    </div>
  `;

  const previewEl = form.querySelector("#runnerPreview");
  const toolSelect = form.querySelector("#runnerToolSelect");
  const launchBtn = form.querySelector("#runnerLaunchBtn");

  const buildFinalText = () => {
    const values = new Map();
    form.querySelectorAll("[data-var-name]").forEach((input) => {
      values.set(input.dataset.varName, input.value);
    });
    return substitutePromptVariables(prompt.content, values);
  };

  const syncPreview = () => {
    previewEl.innerHTML = formatPromptPreviewHtml(buildFinalText());
    const chosen = tools.find((t) => t.id === toolSelect.value);
    launchBtn.textContent = chosen ? `Copiar + ${chosen.name}` : "Copiar Final";
  };

  form.querySelectorAll("[data-var-name]").forEach((el) => el.addEventListener("input", syncPreview));
  toolSelect.addEventListener("change", syncPreview);
  syncPreview();

  form.querySelector("[data-cancel]").addEventListener("click", closeEditorModal);
  form.querySelector("#runnerCopyOnlyBtn").addEventListener("click", async () => {
    await onCopyRaw(buildFinalText());
    closeEditorModal();
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const chosen = tools.find((t) => t.id === toolSelect.value) || null;
    await onOpenWithText(buildFinalText(), chosen);
    closeEditorModal();
  });

  openEditorModal(`Preencher: ${prompt.title}`, form, {
    subtitle: "Substitui as variáveis dinâmicas e envia diretamente para a tua ferramenta.",
    wide: true,
  });

  const firstInput = form.querySelector("[data-var-name]");
  if (firstInput) setTimeout(() => firstInput.focus(), 40);
}

export function openWindowHelpModal() {
  const wrap = document.createElement("div");
  wrap.innerHTML = `
    <ul class="help-list">
      <li><strong>Atalhos Automáticos (1–9 e 0):</strong> As 10 primeiras ferramentas da grelha recebem automaticamente os atalhos <code>1</code> a <code>9</code> e <code>0</code>. Basta arrastares uma ferramenta para as duas primeiras linhas para atualizar o seu número.</li>
      <li><strong>Arrastar + Scroll Automático:</strong> Segura e arrasta qualquer cartão sobre os outros — a grelha reorganiza-se em tempo real com animação suave. Aproxima o cursor do topo ou do fundo do ecrã (ou usa a roda do rato) para fazer scroll enquanto seguras o cartão.</li>
      <li><strong>Permissão de Pop-ups (1 vez):</strong> Para lançar 2 ou mais ferramentas web em simultâneo, permite sempre pop-ups para este domínio na barra de endereço.</li>
      <li><strong>Apps Desktop & Deadliner:</strong> Cartões com <code>APP</code> ou <code>LOCAL</code> usam protocolos URI permitidos (<code>vscode://</code>, <code>claude://</code>, <code>antigravity://</code>, <code>zed://</code>, <code>deadliner://open</code>). Usa o ícone de globo para abrir diretamente no browser.</li>
    </ul>
  `;
  openEditorModal("Modo Multi-Janela, Atalhos & Apps Locais", wrap);
}

function buildUndoToastOptions(prevCatalog, restoreMessage) {
  return {
    actionLabel: "Desfazer",
    durationMs: 5200,
    onAction: () => {
      commitImportedCatalog(prevCatalog);
      showToast(restoreMessage);
    },
  };
}

export function openConfirmModal({
  title = "Confirmar ação",
  subtitle = "",
  message = "",
  details = [],
  confirmLabel = "Confirmar",
  cancelLabel = "Cancelar",
  danger = true,
  onConfirm,
  onCancel = null,
}) {
  const wrap = document.createElement("div");
  wrap.className = "confirm-modal-body";
  const detailsArr = Array.isArray(details) ? details.filter(Boolean) : [];
  const detailsHtml = detailsArr.length
    ? `<ul class="confirm-details-list">${detailsArr.map((line) => `<li>${escapeHtml(line)}</li>`).join("")}</ul>`
    : "";

  wrap.innerHTML = `
    ${message ? `<p class="confirm-modal-msg">${escapeHtml(message)}</p>` : ""}
    ${detailsHtml}
    <div class="form-actions">
      <button type="button" class="btn btn-outline btn-sm" id="confirmModalCancelBtn">${escapeHtml(cancelLabel)}</button>
      <button type="button" class="btn ${danger ? "btn-danger" : "btn-primary"} btn-sm" id="confirmModalOkBtn">${escapeHtml(confirmLabel)}</button>
    </div>
  `;

  wrap.querySelector("#confirmModalCancelBtn")?.addEventListener("click", () => {
    if (typeof onCancel === "function") onCancel();
    else closeEditorModal();
  });

  const okBtn = wrap.querySelector("#confirmModalOkBtn");
  okBtn?.addEventListener("click", async () => {
    okBtn.disabled = true;
    try {
      closeEditorModal();
      await onConfirm?.();
    } catch (err) {
      showToast(err?.message || "Erro ao executar ação.", "error");
    }
  });

  openEditorModal(title, wrap, { subtitle, wide: false });
  requestAnimationFrame(() => okBtn?.focus());
}

function wireFormatButtons(root, textarea) {
  if (!root || !textarea) return;
  root.querySelectorAll("[data-md-btn]").forEach((btn) => {
    btn.addEventListener("mousedown", (e) => {
      e.preventDefault();
    });
    btn.addEventListener("click", () => {
      if (btn.dataset.mdBtn === "italic") {
        toggleMarkdownItalicInTextarea(textarea);
      } else {
        toggleMarkdownBoldInTextarea(textarea);
      }
    });
  });
}

function renderFormatMiniButtonsHtml() {
  return `
    <span class="field-format-tools" role="group" aria-label="Formatação de texto">
      <button type="button" class="btn-format-mini" data-md-btn="bold" title="Negrito (Ctrl+B)" aria-label="Aplicar negrito (Ctrl+B)">
        <strong>B</strong><kbd>Ctrl+B</kbd>
      </button>
      <button type="button" class="btn-format-mini" data-md-btn="italic" title="Itálico (Ctrl+I)" aria-label="Aplicar itálico (Ctrl+I)">
        <em>I</em><kbd>Ctrl+I</kbd>
      </button>
    </span>
  `;
}

export function confirmDeleteTool(tool, { onDeleted = null, onCancel = null } = {}) {
  const needsConfirm = getPrefs().confirmDeletes !== false;
  const runDelete = (withUndo) => {
    const prevCatalog = withUndo ? JSON.parse(exportCatalogJson()) : null;
    deleteTool(tool.id);
    showToast(
      `"${tool.name}" removida.`,
      "info",
      prevCatalog ? buildUndoToastOptions(prevCatalog, `"${tool.name}" restaurada.`) : {}
    );
    onDeleted?.();
  };
  if (!needsConfirm) {
    runDelete(true);
    return true;
  }
  openConfirmModal({
    title: "Remover ferramenta",
    subtitle: tool.name,
    message: `Remover "${tool.name}" do catálogo?`,
    confirmLabel: "Remover",
    danger: true,
    onConfirm: () => runDelete(true),
    onCancel,
  });
  return false;
}

export function confirmDeleteWorkspace(ws, { onDeleted = null, onCancel = null } = {}) {
  const needsConfirm = getPrefs().confirmDeletes !== false;
  const runDelete = (withUndo) => {
    const prevCatalog = withUndo ? JSON.parse(exportCatalogJson()) : null;
    deleteWorkspace(ws.id);
    showToast(
      `Workspace "${ws.name}" removido.`,
      "info",
      prevCatalog ? buildUndoToastOptions(prevCatalog, `Workspace "${ws.name}" restaurado.`) : {}
    );
    onDeleted?.();
  };
  if (!needsConfirm) {
    runDelete(true);
    return true;
  }
  openConfirmModal({
    title: "Remover workspace",
    subtitle: ws.name,
    message: `Remover o workspace "${ws.name}"?`,
    confirmLabel: "Remover",
    danger: true,
    onConfirm: () => runDelete(true),
    onCancel,
  });
  return false;
}

export function confirmDeletePrompt(prompt, { onDeleted = null, onCancel = null } = {}) {
  const needsConfirm = getPrefs().confirmDeletes !== false;
  const runDelete = (withUndo) => {
    const prevCatalog = withUndo ? JSON.parse(exportCatalogJson()) : null;
    deletePrompt(prompt.id);
    showToast(
      `Prompt "${prompt.title}" removido.`,
      "info",
      prevCatalog ? buildUndoToastOptions(prevCatalog, `Prompt "${prompt.title}" restaurado.`) : {}
    );
    onDeleted?.();
  };
  if (!needsConfirm) {
    runDelete(true);
    return true;
  }
  openConfirmModal({
    title: "Remover prompt",
    subtitle: prompt.title,
    message: `Remover o prompt "${prompt.title}"?`,
    confirmLabel: "Remover",
    danger: true,
    onConfirm: () => runDelete(true),
    onCancel,
  });
  return false;
}


export function openBlueprintBlockModal(block, { onSave }) {
  const form = document.createElement("form");
  form.className = "form-grid";
  form.innerHTML = `
    <div class="field">
      <label for="bpBlkName">Nome da peça</label>
      <input id="bpBlkName" name="name" required value="${escapeHtml(block?.name || "")}" />
    </div>
    <div class="field">
      <label for="bpBlkDesc">Resumo curto (1 linha)</label>
      <input id="bpBlkDesc" name="shortDesc" value="${escapeHtml(block?.shortDesc || "")}" />
    </div>
    <div class="field">
      <div class="field-label-row">
        <label for="bpBlkContent">Texto enviado para a IA</label>
        <div class="field-format-tools">
          ${renderFormatMiniButtonsHtml()}
          <span class="field-hint" id="bpBlkTokHint"></span>
        </div>
      </div>
      <textarea id="bpBlkContent" name="content" rows="10" required>${escapeHtml(block?.content || "")}</textarea>
    </div>
    <div class="form-actions">
      <button type="button" class="btn btn-outline btn-sm" data-cancel>Cancelar</button>
      <button type="submit" class="btn btn-primary btn-sm">Guardar Bloco</button>
    </div>
  `;

  const contentEl = form.querySelector("#bpBlkContent");
  const hintEl = form.querySelector("#bpBlkTokHint");
  const updateTok = () => {
    const toks = Math.ceil((contentEl.value || "").trim().length / 3.8);
    hintEl.textContent = `~${toks} tokens`;
  };
  contentEl.addEventListener("input", updateTok);
  updateTok();
  wireFormatButtons(form, contentEl);

  form.querySelector("[data-cancel]").addEventListener("click", closeEditorModal);
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    try {
      onSave({
        name: String(fd.get("name") || "").trim(),
        shortDesc: String(fd.get("shortDesc") || "").trim(),
        content: String(fd.get("content") || "").trim(),
      });
      closeEditorModal();
      showToast(`Bloco "${String(fd.get("name") || block.name).trim()}" atualizado.`);
    } catch (err) {
      showToast(err.message || "Conteúdo inválido.", "error");
    }
  });

  openEditorModal(`Editar: ${block.name}`, form, {
    subtitle: "As alterações ficam guardadas localmente no teu Blueprint.",
    wide: true,
  });
}


function computeD3SuggestionFromResult(d3Result) {
  if (!d3Result || !d3Result.ok) return null;
  const clampHalf = (v) => Math.max(0, Math.min(10, Math.round((Number(v) || 0) * 2) / 2));
  const checks = Array.isArray(d3Result.checks) ? d3Result.checks : [];
  const total = Math.max(1, Number(d3Result.totalCount) || checks.length || 8);
  const passed = Math.max(0, Math.min(total, Number(d3Result.passedCount) || 0));
  const ratio = passed / total;
  const byId = new Map(checks.map((c) => [c.id, Boolean(c.passed)]));
  const ranCleanly = Boolean(d3Result.ranCleanly);
  const idempotent = Boolean(d3Result.idempotent);
  const segScore =
    (byId.get("xss") ? 3.5 : 0) +
    (byId.get("traversal") ? 3.5 : 0) +
    (byId.get("mutable_utf8") ? 1.5 : 0) +
    (byId.get("splice_leak") ? 1.5 : 0);
  const failedIds = checks.filter((c) => !c.passed).map((c) => c.id);
  const flags = [
    `${passed}/${total} testes`,
    ranCleanly ? "executou limpo" : "erro na execução",
    idempotent ? "idempotente" : "não idempotente",
  ];
  return {
    passed,
    total,
    ranCleanly,
    idempotent,
    firstTryOk: Boolean(ranCleanly && passed === total),
    scores: {
      detecao: clampHalf(ratio * 10),
      rigor: clampHalf(ratio * 9 + (ranCleanly ? 1 : 0)),
      correcao: clampHalf((ranCleanly ? 3 : 0) + (idempotent ? 2 : 0) + ratio * 5),
      clareza: clampHalf(passed === 0 ? 2 : Math.max(4, ratio * 8 + (ranCleanly ? 1 : 0))),
      seguranca: clampHalf(checks.length ? segScore : ratio * 10),
    },
    note:
      failedIds.length > 0
        ? `Auto-suite D3 (${flags.join(" · ")}) — falhou: ${failedIds.join(", ")}.`
        : `Auto-suite D3 (${flags.join(" · ")}).`,
  };
}

export function openLabRunModal({ labState, modelId = "", challengeId = "", effortId = "", run = null, onSave }) {
  const { models, challenges, platforms, effortLevels } = labState;
  const isEdit = Boolean(run);
  const initialModelId = run?.modelId || modelId || models[0]?.id || "";
  const initialChallengeId = run?.challengeId || challengeId || challenges[0]?.id || "";
  const initialModel = models.find((m) => m.id === initialModelId);
  const initialEffort = run?.effort || effortId || "high";
  const initialPlatformId =
    run?.platformId || getModelPlatformForEffort(initialModel, initialEffort) || platforms[0]?.id || "gemini-web";

  const form = document.createElement("form");
  form.className = "studio-form";

  const modelOpts = models
    .map(
      (m) =>
        `<option value="${escapeHtml(m.id)}" ${m.id === initialModelId ? "selected" : ""}>${escapeHtml(m.name)}${m.plan ? ` (${escapeHtml(m.plan)})` : ""}</option>`
    )
    .join("");

  const chOpts = challenges
    .map(
      (c) =>
        `<option value="${escapeHtml(c.id)}" ${c.id === initialChallengeId ? "selected" : ""}>${escapeHtml(c.code)} · ${escapeHtml(c.shortName)}</option>`
    )
    .join("");

  const platOpts = platforms
    .map(
      (p) =>
        `<option value="${escapeHtml(p.id)}" ${p.id === initialPlatformId ? "selected" : ""}>${escapeHtml(p.name)}</option>`
    )
    .join("");

  const effOpts = effortLevels
    .map(
      (e) =>
        `<option value="${escapeHtml(e.id)}" ${e.id === initialEffort ? "selected" : ""}>${escapeHtml(e.label)}</option>`
    )
    .join("");

  form.innerHTML = `
    <div class="studio-body">
      <div class="studio-split is-lab-run">
        <div class="studio-col">
          <div class="studio-score-hero">
            <div class="studio-score-hero-top">
              <span class="studio-score-hero-label">Pontuação Total</span>
              <strong class="studio-score-hero-val" id="labRunLiveScore">35 / 50 (70%)</strong>
            </div>
            <div class="studio-score-bar">
              <div class="studio-score-bar-fill" id="labRunScoreBar" style="width:70%"></div>
            </div>
          </div>

          <div class="studio-panel">
            <div class="studio-section-kicker"><span>Contexto da Execução</span></div>
            <div class="field">
              <label for="labRunModel">Modelo avaliado</label>
              <select id="labRunModel" name="modelId">${modelOpts}</select>
            </div>
            <div class="field">
              <label for="labRunChallenge">Desafio</label>
              <select id="labRunChallenge" name="challengeId">${chOpts}</select>
            </div>
            <div class="form-row-2">
              <div class="field">
                <label for="labRunPlatform">Plataforma</label>
                <select id="labRunPlatform" name="platformId">${platOpts}</select>
              </div>
              <div class="field">
                <label for="labRunEffort">Effort</label>
                <select id="labRunEffort" name="effort">${effOpts}</select>
              </div>
            </div>
            <span class="field-hint hidden" id="labRunPlatHint"></span>
          </div>

          <div class="studio-panel">
            <div class="lab-toggles-inline">
              <label class="select-toggle">
                <input type="checkbox" name="firstTryOk" ${run ? (run.firstTryOk ? "checked" : "") : "checked"} />
                <span>Correu à 1.ª sem erros</span>
              </label>
              <label class="select-toggle">
                <input type="checkbox" name="isOfficial" ${run ? (run.isOfficial ? "checked" : "") : "checked"} />
                <span>Oficial no Ranking</span>
              </label>
            </div>
            <div class="field">
              <div class="field-label-row">
                <label for="labRunNotes">Observações (opcional)</label>
                ${renderFormatMiniButtonsHtml()}
              </div>
              <textarea id="labRunNotes" name="notes" rows="2" placeholder="O que impressionou ou o que falhou?">${escapeHtml(run?.notes || "")}</textarea>
            </div>
          </div>
        </div>

        <div class="studio-col">
          <div class="lab-d3-suggest-bar hidden" id="labRunD3SuggestBar"></div>
          <div class="lab-sliders-stack" id="labRunSliders"></div>
        </div>
      </div>
    </div>

    <div class="studio-footer">
      <div class="studio-footer-left">
        <span class="studio-kbd-hint">0 Falhou · 4 Parcial · 7 Bom · 9 Excelente · 10 Impecável</span>
      </div>
      <div class="studio-footer-actions">
        <button type="button" class="btn btn-outline btn-sm" data-cancel>Cancelar</button>
        <button type="submit" class="btn btn-primary btn-sm">${isEdit ? "Guardar Alterações" : "Guardar Avaliação"}</button>
      </div>
    </div>
  `;

  const modelSel = form.querySelector("#labRunModel");
  const chSel = form.querySelector("#labRunChallenge");
  const platSel = form.querySelector("#labRunPlatform");
  const effortSel = form.querySelector("#labRunEffort");
  const platHintEl = form.querySelector("#labRunPlatHint");
  const d3SuggestBar = form.querySelector("#labRunD3SuggestBar");
  const slidersRoot = form.querySelector("#labRunSliders");
  const totalEl = form.querySelector("#labRunLiveScore");
  const scoreBarEl = form.querySelector("#labRunScoreBar");
  const firstTryCb = form.querySelector('input[name="firstTryOk"]');
  const notesTa = form.querySelector("#labRunNotes");

  const syncTotal = () => {
    let sum = 0;
    let count = 0;
    slidersRoot.querySelectorAll("input[type='range']").forEach((inp) => {
      const v = Number(inp.value) || 0;
      sum += v;
      count += 1;
      inp.style.setProperty("--range-pct", `${v * 10}%`);
      const badge = slidersRoot.querySelector(`[data-val-for="${inp.dataset.catId}"]`);
      if (badge) badge.textContent = `${Number.isInteger(v) ? v : v.toFixed(1)} / 10`;
    });
    const max = count * 10 || 50;
    const pct = Math.round((sum / max) * 1000) / 10;
    totalEl.textContent = `${Number.isInteger(sum) ? sum : sum.toFixed(1)} / ${max} (${pct}%)`;
    if (scoreBarEl) scoreBarEl.style.width = `${Math.max(0, Math.min(100, pct))}%`;
  };

  const getCurrentD3Suggestion = () => {
    if (chSel.value !== "d3-forensics") return null;
    const art = getLocalArtifact("d3-forensics", modelSel.value, effortSel.value);
    return computeD3SuggestionFromResult(art?.d3Result || null);
  };

  const applyD3SuggestionToForm = (sug, { forceNotes = false } = {}) => {
    if (!sug) return;
    slidersRoot.querySelectorAll("input[type='range']").forEach((inp) => {
      const v = sug.scores?.[inp.dataset.catId];
      if (typeof v === "number") inp.value = String(v);
    });
    if (firstTryCb) firstTryCb.checked = Boolean(sug.firstTryOk);
    if (notesTa && (forceNotes || !notesTa.value.trim())) {
      notesTa.value = sug.note;
    }
    syncTotal();
  };

  const syncD3SuggestBar = ({ autoPrefill = false } = {}) => {
    if (!d3SuggestBar) return;
    const sug = getCurrentD3Suggestion();
    if (!sug) {
      d3SuggestBar.classList.add("hidden");
      d3SuggestBar.innerHTML = "";
      return;
    }
    const didAuto = Boolean(autoPrefill && !isEdit);
    if (didAuto) applyD3SuggestionToForm(sug, { forceNotes: false });
    d3SuggestBar.classList.remove("hidden");
    d3SuggestBar.innerHTML = `
      <div class="lab-d3-suggest-copy">
        <strong>Auto-Suite D3 (${sug.passed}/${sug.total} testes · ${sug.idempotent ? "idempotente" : "não idempotente"})</strong>
        <span>${didAuto ? "Sliders pré-preenchidos automaticamente — ajusta livremente." : "Sugestão objetiva pronta a aplicar aos 5 critérios."}</span>
      </div>
      <button type="button" class="btn btn-outline btn-xs" id="labRunApplyD3Btn">Aplicar sugestão</button>
    `;
    d3SuggestBar.querySelector("#labRunApplyD3Btn")?.addEventListener("click", () => {
      applyD3SuggestionToForm(sug, { forceNotes: true });
      showToast(`Notas sugeridas aplicadas (${sug.passed}/${sug.total} testes).`);
    });
  };

  const renderSliders = () => {
    const ch = challenges.find((c) => c.id === chSel.value) || challenges[0];
    slidersRoot.innerHTML = ch.categories
      .map((cat) => {
        const val = run && run.challengeId === ch.id ? Number(run.scores?.[cat.id] ?? 7) : 7;
        return `
          <div class="lab-slider-card is-compact">
            <div class="lab-slider-head">
              <strong>${escapeHtml(cat.name)}</strong>
              <span class="lab-slider-val" data-val-for="${escapeHtml(cat.id)}">${val} / 10</span>
            </div>
            <input type="range" class="pref-range-input" min="0" max="10" step="0.5" value="${val}" data-cat-id="${escapeHtml(cat.id)}" />
            <span class="lab-slider-hint">${escapeHtml(cat.hint)}</span>
          </div>
        `;
      })
      .join("");
    slidersRoot.querySelectorAll("input[type='range']").forEach((inp) => {
      inp.addEventListener("input", syncTotal);
    });
    syncTotal();
    syncD3SuggestBar({ autoPrefill: !isEdit });
  };

  const syncPlatHint = () => {
    const m = models.find((x) => x.id === modelSel.value);
    const effId = effortSel.value;
    if (m && hasEffortPlatformOverride(m, effId)) {
      const targetPlatId = getModelPlatformForEffort(m, effId);
      const platName = platforms.find((p) => p.id === targetPlatId)?.name || targetPlatId;
      const effName = effortLevels.find((e) => e.id === effId)?.label || effId;
      platHintEl.textContent = `${effName} neste modelo é exclusivo de ${platName}.`;
      platHintEl.classList.remove("hidden");
    } else {
      platHintEl.textContent = "";
      platHintEl.classList.add("hidden");
    }
  };

  if (!isEdit) {
    const syncSuggestedPlatform = () => {
      const m = models.find((x) => x.id === modelSel.value);
      if (m) platSel.value = getModelPlatformForEffort(m, effortSel.value);
      syncPlatHint();
      syncD3SuggestBar({ autoPrefill: true });
    };
    modelSel.addEventListener("change", syncSuggestedPlatform);
    effortSel.addEventListener("change", syncSuggestedPlatform);
  } else {
    const syncEditSlot = () => {
      syncPlatHint();
      syncD3SuggestBar({ autoPrefill: false });
    };
    modelSel.addEventListener("change", syncEditSlot);
    effortSel.addEventListener("change", syncEditSlot);
  }
  syncPlatHint();
  chSel.addEventListener("change", renderSliders);
  renderSliders();
  wireFormatButtons(form, notesTa);

  form.querySelector("[data-cancel]").addEventListener("click", closeEditorModal);
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const scores = {};
    slidersRoot.querySelectorAll("input[type='range']").forEach((inp) => {
      scores[inp.dataset.catId] = Number(inp.value) || 0;
    });
    try {
      onSave({
        id: run?.id,
        modelId: String(fd.get("modelId")),
        challengeId: String(fd.get("challengeId")),
        platformId: String(fd.get("platformId")),
        effort: String(fd.get("effort")),
        firstTryOk: fd.get("firstTryOk") === "on",
        isOfficial: fd.get("isOfficial") === "on",
        scores,
        notes: String(fd.get("notes") || "").trim(),
        createdAt: run?.createdAt || new Date().toISOString(),
      });
      closeEditorModal();
      showToast(isEdit ? "Avaliação atualizada." : "Avaliação guardada no AI Lab.");
    } catch (err) {
      showToast(err.message || "Erro ao guardar avaliação.", "error");
    }
  });

  openEditorModal(isEdit ? "Editar Avaliação" : "Registar Avaliação · AI Lab", form, {
    subtitle: "Avalia cada categoria de 0 a 10 com base no resultado one-shot.",
    studio: true,
  });
}

export function openLabModelModal({ labState, model = null, onSave, onDelete }) {
  const { platforms } = labState;
  const isEdit = Boolean(model);
  const initialColor = sanitizeCssColor(model?.color, "#38bdf8");
  const form = document.createElement("form");
  form.className = "studio-form";

  const platOpts = platforms
    .map(
      (p) =>
        `<option value="${escapeHtml(p.id)}" ${(model?.defaultPlatform || platforms[0]?.id) === p.id ? "selected" : ""}>${escapeHtml(p.name)}</option>`
    )
    .join("");

  const curExtraHighPlat = model?.effortPlatforms?.["extra-high"] || "";
  const extraHighPlatOpts = [
    `<option value="" ${!curExtraHighPlat ? "selected" : ""}>Igual à plataforma habitual</option>`,
    ...platforms.map(
      (p) =>
        `<option value="${escapeHtml(p.id)}" ${curExtraHighPlat === p.id ? "selected" : ""}>Apenas ${escapeHtml(p.name)}</option>`
    ),
  ].join("");

  form.innerHTML = `
    <div class="studio-body">
      <div class="studio-model-preview-pill">
        <span class="studio-model-dot" id="labMdlPrevDot" style="background:${escapeHtml(initialColor)};--mdl-dot:${escapeHtml(initialColor)}"></span>
        <div class="studio-model-preview-copy">
          <strong id="labMdlPrevName">${escapeHtml(model?.name || "Novo Modelo")}</strong>
          <span id="labMdlPrevSub">${escapeHtml(model?.provider || "Google")}${model?.plan ? ` · ${escapeHtml(model.plan)}` : ""}</span>
        </div>
      </div>

      <div class="studio-panel">
        <div class="studio-section-kicker"><span>Identidade</span></div>
        <div class="form-row-2">
          <div class="field">
            <label for="labMdlName">Nome do modelo</label>
            <input id="labMdlName" name="name" required value="${escapeHtml(model?.name || "")}" placeholder="Ex.: Gemini 4 Neon, Claude Opus 5.5..." />
          </div>
          <div class="field">
            <label for="labMdlProvider">Fornecedor</label>
            <input id="labMdlProvider" name="provider" value="${escapeHtml(model?.provider || "Google")}" placeholder="Google, Anthropic, OpenAI..." />
          </div>
        </div>
        <div class="form-row-2">
          <div class="field">
            <label for="labMdlPlan">Plano / Versão (opcional)</label>
            <input id="labMdlPlan" name="plan" value="${escapeHtml(model?.plan || "")}" placeholder="Ex.: Max Plan, Free Plan, Gemini 4" />
          </div>
          <div class="field">
            <label for="labMdlColor">Cor nos Rankings e Radar</label>
            <div class="color-picker-field">
              <input id="labMdlColor" name="color" type="color" value="${escapeHtml(initialColor)}" />
              <span class="color-picker-hex" id="labMdlColorHex">${escapeHtml(initialColor.toUpperCase())}</span>
            </div>
          </div>
        </div>
      </div>

      <div class="studio-panel">
        <div class="studio-section-kicker"><span>Plataformas</span></div>
        <div class="form-row-2">
          <div class="field">
            <label for="labMdlPlat">Plataforma habitual</label>
            <select id="labMdlPlat" name="defaultPlatform">${platOpts}</select>
          </div>
          <div class="field">
            <label for="labMdlExtraHighPlat">Plataforma para Extra High</label>
            <select id="labMdlExtraHighPlat" name="extraHighPlatform">${extraHighPlatOpts}</select>
          </div>
        </div>
      </div>
    </div>

    <div class="studio-footer">
      <div class="studio-footer-left">
        ${
          isEdit
            ? '<button type="button" class="btn btn-danger-ghost btn-sm" id="labDelModelBtn">Apagar Modelo</button>'
            : '<span class="studio-kbd-hint">Ctrl+Enter para guardar</span>'
        }
      </div>
      <div class="studio-footer-actions">
        <button type="button" class="btn btn-outline btn-sm" data-cancel>Cancelar</button>
        <button type="submit" class="btn btn-primary btn-sm">${isEdit ? "Guardar Modelo" : "Adicionar Modelo"}</button>
      </div>
    </div>
  `;

  const nameInp = form.querySelector("#labMdlName");
  const provInp = form.querySelector("#labMdlProvider");
  const planInp = form.querySelector("#labMdlPlan");
  const colorInp = form.querySelector("#labMdlColor");
  const colorHex = form.querySelector("#labMdlColorHex");
  const prevDot = form.querySelector("#labMdlPrevDot");
  const prevName = form.querySelector("#labMdlPrevName");
  const prevSub = form.querySelector("#labMdlPrevSub");

  const syncModelPreview = () => {
    const c = sanitizeCssColor(colorInp.value, "#38bdf8");
    if (colorHex) colorHex.textContent = c.toUpperCase();
    prevDot.style.background = c;
    prevDot.style.setProperty("--mdl-dot", c);
    prevName.textContent = nameInp.value.trim() || "Novo Modelo";
    const prov = provInp.value.trim() || "Outro";
    const plan = planInp.value.trim();
    prevSub.textContent = plan ? `${prov} · ${plan}` : prov;
  };
  [nameInp, provInp, planInp, colorInp].forEach((el) => el.addEventListener("input", syncModelPreview));

  form.querySelector("[data-cancel]").addEventListener("click", closeEditorModal);

  const delBtn = form.querySelector("#labDelModelBtn");
  if (delBtn && onDelete) {
    delBtn.addEventListener("click", () => {
      if (delBtn.dataset.confirming === "1") {
        onDelete(model.id);
        closeEditorModal();
        showToast(`Modelo "${model.name}" removido.`);
        return;
      }
      delBtn.dataset.confirming = "1";
      delBtn.textContent = "Confirmar remoção?";
      setTimeout(() => {
        if (delBtn.isConnected) {
          delBtn.dataset.confirming = "0";
          delBtn.textContent = "Apagar Modelo";
        }
      }, 2800);
    });
  }

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    try {
      const defPlat = String(fd.get("defaultPlatform") || "gemini-web");
      const ehPlat = String(fd.get("extraHighPlatform") || "").trim();
      const nextEffortPlatforms = { ...(model?.effortPlatforms || {}) };
      if (ehPlat && ehPlat !== defPlat) {
        nextEffortPlatforms["extra-high"] = ehPlat;
      } else {
        delete nextEffortPlatforms["extra-high"];
      }
      onSave({
        id: model?.id,
        name: String(fd.get("name") || "").trim(),
        provider: String(fd.get("provider") || "Outro").trim(),
        plan: String(fd.get("plan") || "").trim(),
        defaultPlatform: defPlat,
        effortPlatforms: nextEffortPlatforms,
        effortPlatformsCustom: true,
        color: String(fd.get("color") || "#38bdf8"),
      });
      closeEditorModal();
      showToast(isEdit ? "Modelo atualizado." : "Modelo adicionado ao AI Lab.");
    } catch (err) {
      showToast(err.message || "Dados do modelo inválidos.", "error");
    }
  });

  openEditorModal(isEdit ? `Editar Modelo: ${model.name}` : "Novo Modelo · AI Lab", form, {
    studio: true,
    compactStudio: true,
  });
}


export function confirmDeleteIdea(idea, { onDeleted = null, onCancel = null } = {}) {
  if (!idea) return false;
  const needsConfirm = getPrefs().confirmDeletes !== false;
  const runDelete = () => {
    const prevIdeas = exportIdeasSnapshot();
    deleteIdea(idea.id);
    showToast(`Ideia "${idea.title}" removida.`, "info", {
      actionLabel: "Desfazer",
      durationMs: 5200,
      onAction: () => {
        importIdeasSnapshot(prevIdeas);
        showToast(`Ideia "${idea.title}" restaurada.`);
      },
    });
    onDeleted?.();
  };
  if (!needsConfirm) {
    runDelete();
    return true;
  }
  openConfirmModal({
    title: "Remover ideia",
    subtitle: idea.title,
    message: `Remover a ideia "${idea.title}" de Meus Projetos?`,
    confirmLabel: "Remover",
    danger: true,
    onConfirm: runDelete,
    onCancel,
  });
  return false;
}

export function openIdeaModal(idea = null) {
  const isEdit = Boolean(idea);
  const initialColor = idea?.color || "#2563eb";
  const initialInTimeline = idea?.timelineOrder !== null && idea?.timelineOrder !== undefined;
  const form = document.createElement("form");
  form.className = "studio-form";

  const colorPillsHtml = IDEA_COLOR_PRESETS.map(
    (c) => `
      <button
        type="button"
        class="idea-color-pill${initialColor.toLowerCase() === c.hex.toLowerCase() ? " active" : ""}"
        data-idea-color="${c.hex}"
        title="${escapeHtml(c.label)}"
      >
        <span class="idea-color-dot" style="background:${c.hex}"></span>
        <span>${escapeHtml(c.label)}</span>
      </button>
    `
  ).join("");

  form.innerHTML = `
    <div class="studio-body">
      <div class="field">
        <label for="ideaTitle">Nome da Ideia</label>
        <input
          id="ideaTitle"
          name="title"
          required
          value="${escapeHtml(idea?.title || "")}"
          placeholder="Ex.: Simulador de Estatística F.A.D ou App de Horários"
        />
      </div>

      <div class="field">
        <div class="field-label-row">
          <label for="ideaDesc">Descrição da Ideia</label>
          <div class="field-format-tools">
            ${renderFormatMiniButtonsHtml()}
            <span class="field-hint">Aparece no cartão</span>
          </div>
        </div>
        <textarea
          id="ideaDesc"
          name="description"
          data-md-bold="on"
          rows="8"
          maxlength="8000"
          required
          placeholder="Descreve o problema que resolve, funcionalidades principais, stack ou notas rápidas para o futuro..."
        >${escapeHtml(idea?.description || "")}</textarea>
      </div>

      <div class="field">
        <label>Cor do cartão (opcional)</label>
        <div class="idea-color-row">
          ${colorPillsHtml}
          <label class="idea-color-custom" title="Escolher cor livre">
            <input id="ideaColorInput" name="color" type="color" value="${escapeHtml(initialColor)}" />
            <span id="ideaColorHex">${escapeHtml(initialColor.toUpperCase())}</span>
          </label>
        </div>
      </div>
    </div>

    <div class="studio-footer">
      <div class="studio-footer-left">
        ${
          isEdit
            ? `<button type="button" class="btn btn-danger-ghost btn-sm" id="ideaDeleteBtn">Apagar</button>
               <button type="button" class="btn btn-outline btn-sm" id="ideaCopyBtn">Copiar</button>`
            : ""
        }
        <label class="select-toggle">
          <input type="checkbox" name="pinned" ${idea?.pinned ? "checked" : ""} />
          <span>Fixar no topo</span>
        </label>
        <label class="select-toggle" title="Incluir na Timeline de execução">
          <input type="checkbox" name="inTimeline" ${initialInTimeline ? "checked" : ""} />
          <span>Na Timeline</span>
        </label>
      </div>
      <div class="studio-footer-actions">
        <button type="button" class="btn btn-outline btn-sm" data-cancel>Cancelar</button>
        <button type="submit" class="btn btn-primary btn-sm">${isEdit ? "Guardar Ideia" : "Guardar Nova Ideia"}</button>
      </div>
    </div>
  `;

  const colorInput = form.querySelector("#ideaColorInput");
  const colorHexEl = form.querySelector("#ideaColorHex");
  const syncColorSelection = (hex) => {
    const upper = String(hex || "#2563eb").toUpperCase();
    colorInput.value = hex;
    if (colorHexEl) colorHexEl.textContent = upper;
    form.querySelectorAll("[data-idea-color]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.ideaColor.toLowerCase() === String(hex).toLowerCase());
    });
  };

  form.querySelectorAll("[data-idea-color]").forEach((btn) => {
    btn.addEventListener("click", () => syncColorSelection(btn.dataset.ideaColor));
  });
  colorInput.addEventListener("input", () => syncColorSelection(colorInput.value));

  wireFormatButtons(form, form.querySelector("#ideaDesc"));
  form.querySelector("[data-cancel]").addEventListener("click", closeEditorModal);

  const copyBtn = form.querySelector("#ideaCopyBtn");
  if (copyBtn) {
    copyBtn.addEventListener("click", async () => {
      const title = form.querySelector("#ideaTitle").value.trim();
      const desc = form.querySelector("#ideaDesc").value.trim();
      try {
        await navigator.clipboard.writeText(`${title}\n\n${desc}`);
        showToast("Ideia copiada para o clipboard.");
      } catch {
        showToast("Não foi possível copiar para o clipboard.", "error");
      }
    });
  }

  const delBtn = form.querySelector("#ideaDeleteBtn");
  if (delBtn && idea) {
    delBtn.addEventListener("click", () => {
      confirmDeleteIdea(idea, {
        onDeleted: () => closeEditorModal(),
        onCancel: () => openIdeaModal(idea),
      });
    });
  }

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    try {
      const saved = upsertIdea({
        id: idea?.id,
        title: String(fd.get("title") || "").trim(),
        description: String(fd.get("description") || "").trim(),
        color: String(fd.get("color") || initialColor),
        pinned: fd.get("pinned") === "on",
      });
      const wantTimeline = fd.get("inTimeline") === "on";
      if (saved) {
        if (wantTimeline && !initialInTimeline) {
          addIdeaToTimeline(saved.id);
        } else if (!wantTimeline && initialInTimeline) {
          removeIdeaFromTimeline(saved.id);
        }
      }
      closeEditorModal();
      showToast(isEdit ? "Ideia atualizada." : "Ideia guardada em Meus Projetos.");
    } catch (err) {
      showToast(err.message || "Dados inválidos na ideia.", "warn");
    }
  });

  openEditorModal(isEdit ? "Ideia de Projeto" : "Nova Ideia", form, {
    subtitle: isEdit
      ? "Lê a descrição completa ou atualiza os detalhes da tua ideia."
      : "Guarda uma ideia de projeto futuro diretamente em Meus Projetos.",
    studio: true,
    compactStudio: true,
  });

  const titleEl = form.querySelector("#ideaTitle");
  if (titleEl && !isEdit) setTimeout(() => titleEl.focus(), 40);
}
