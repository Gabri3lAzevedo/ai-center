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
} from "./utils.js";

import { renderToolMiniLogo, bindLogoFallbacks } from "./brandIcons.js";
import { getPrefs } from "./prefs.js";
import { renderPrefsContent } from "./views/prefsView.js";
import {
  getModelPlatformForEffort,
  hasEffortPlatformOverride,
  getLocalArtifact,
  computeDesafio3SuggestedScores,
} from "./ailab.js";
import {
  IDEA_COLOR_PRESETS,
  upsertIdea,
  deleteIdea,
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
  { subtitle = "", wide = false, settingsLayout = false } = {}
) {
  const modal = document.getElementById("editorModal");
  const dialog = document.getElementById("editorModalDialog");
  const subEl = document.getElementById("editorModalSub");

  if (!settingsLayout) cleanupFloatingSettingsPreview();
  dialog.classList.remove("modal-chat-inspector", "has-preview");
  dialog.classList.toggle("modal-wide", Boolean(wide && !settingsLayout));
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
  form.className = "form-grid";

  const catOptions = categories
    .map(
      (c) =>
        `<option value="${escapeHtml(c.id)}" ${tool?.category === c.id ? "selected" : ""}>${escapeHtml(c.name)}</option>`
    )
    .join("");

  const currentShortcut = tool ? getToolShortcut(tool.id, tools) : "";
  const autoShortcutInfo = currentShortcut
    ? `Tecla ${currentShortcut} (automático pela posição)`
    : "Automático nas 10 primeiras posições (1–9, 0)";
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
    <div class="field">
      <label for="toolName">Nome</label>
      <input id="toolName" name="name" required value="${escapeHtml(tool?.name || "")}" placeholder="Ex.: Perplexity" />
    </div>
    <div class="form-row-2">
      <div class="field">
        <label for="toolUrl">URL Web</label>
        <input id="toolUrl" name="url" type="url" required value="${escapeHtml(tool?.url || "")}" placeholder="https://..." />
      </div>
      <div class="field">
        <label for="toolProtocol">Protocolo App Local (opcional)</label>
        <input id="toolProtocol" name="protocolUrl" value="${escapeHtml(tool?.protocolUrl || "")}" placeholder="Ex.: vscode://, claude://, deadliner://open" />
      </div>
    </div>
    <div class="form-row-2">
      <div class="field">
        <label for="toolCategory">Categoria</label>
        <select id="toolCategory" name="category">${catOptions}</select>
      </div>
      <div class="field">
        <label>Atalho de teclado</label>
        <input type="text" value="${escapeHtml(autoShortcutInfo)}" disabled class="input-muted" />
      </div>
    </div>
    <div class="field">
      <label for="toolLogo">Caminho do logotipo (opcional)</label>
      <input id="toolLogo" name="logo" value="${escapeHtml(tool?.logo || "")}" placeholder="assets/logos/nome.png" />
    </div>
    <div class="form-row-2">
      <div class="field">
        <label for="toolColor">Cor do Glow (Medalhão)</label>
        <div class="color-picker-field">
          <input id="toolColor" name="color" type="color" value="${escapeHtml(initialGlowColor)}" />
          <span class="color-picker-hex" id="toolColorHex">${escapeHtml(initialGlowColor.toUpperCase())}</span>
        </div>
        <div class="glow-swatch-row" role="group" aria-label="Sugestões rápidas de cor do glow">
          ${glowSwatchesHtml}
        </div>
      </div>
      <div class="field">
        <label for="toolBannerBg">Fundo do cartão (Hero)</label>
        <div class="color-picker-field">
          <input id="toolBannerBg" name="bannerBg" type="color" value="${escapeHtml(initialBannerBg)}" />
          <span class="color-picker-hex" id="toolBannerBgHex">${escapeHtml(initialBannerBg.toUpperCase())}</span>
        </div>
      </div>
    </div>
    <div class="field">
      <label for="toolTags">Tags (separadas por vírgula)</label>
      <input id="toolTags" name="tags" value="${escapeHtml((tool?.tags || []).join(", "))}" placeholder="ia, pesquisa, codigo" />
    </div>
    <div class="field">
      <label for="toolDesc">Descrição</label>
      <textarea id="toolDesc" name="description" rows="2" placeholder="Para que usas esta ferramenta?">${escapeHtml(tool?.description || "")}</textarea>
    </div>
    <div class="form-actions">
      <button type="button" class="btn btn-outline btn-sm" data-cancel>Cancelar</button>
      <button type="submit" class="btn btn-primary btn-sm">${isEdit ? "Guardar Alterações" : "Adicionar Ferramenta"}</button>
    </div>
  `;

  const glowColorInp = form.querySelector("#toolColor");
  const glowColorHex = form.querySelector("#toolColorHex");
  const bannerBgInp = form.querySelector("#toolBannerBg");
  const bannerBgHex = form.querySelector("#toolBannerBgHex");

  const syncGlowColorUi = (hex) => {
    const norm = String(hex || "#38bdf8").toLowerCase();
    glowColorInp.value = norm;
    if (glowColorHex) glowColorHex.textContent = norm.toUpperCase();
    form.querySelectorAll("[data-tool-glow]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.toolGlow.toLowerCase() === norm);
    });
  };

  form.querySelectorAll("[data-tool-glow]").forEach((btn) => {
    btn.addEventListener("click", () => syncGlowColorUi(btn.dataset.toolGlow));
  });
  glowColorInp.addEventListener("input", () => syncGlowColorUi(glowColorInp.value));
  bannerBgInp.addEventListener("input", () => {
    if (bannerBgHex) bannerBgHex.textContent = String(bannerBgInp.value || "#f4f6fb").toUpperCase();
  });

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

  openEditorModal(isEdit ? "Editar Ferramenta" : "Nova Ferramenta", form);
}

export function openWorkspaceModal(ws = null) {
  const { tools } = getState();
  const isEdit = Boolean(ws);
  const selected = new Set(ws?.toolIds || []);
  const form = document.createElement("form");
  form.className = "form-grid";

  const checkboxes = tools
    .map(
      (t) => `
      <label class="checkbox-pill">
        <input type="checkbox" name="toolIds" value="${escapeHtml(t.id)}" ${selected.has(t.id) ? "checked" : ""} />
        ${renderToolMiniLogo(t, 16, { framed: true })}
        <span class="checkbox-pill-label">${escapeHtml(t.name)}</span>
      </label>
    `
    )
    .join("");

  const layoutOptions = Object.entries(LAYOUT_LABELS)
    .map(
      ([val, label]) =>
        `<option value="${val}" ${(ws?.layout || "split-50") === val ? "selected" : ""}>${label}</option>`
    )
    .join("");

  form.innerHTML = `
    <div class="field">
      <label for="wsName">Nome do Workspace</label>
      <input id="wsName" name="name" required value="${escapeHtml(ws?.name || "")}" placeholder="Ex.: Revisão de Código" />
    </div>
    <div class="field">
      <label for="wsDesc">Descrição</label>
      <input id="wsDesc" name="description" value="${escapeHtml(ws?.description || "")}" placeholder="Objetivo desta combinação" />
    </div>
    <div class="field">
      <label for="wsLayout">Layout de Janelas</label>
      <select id="wsLayout" name="layout">${layoutOptions}</select>
    </div>
    <div class="field">
      <label>Ferramentas incluídas (seleciona 2 a 4)</label>
      <div class="checkbox-list">${checkboxes}</div>
    </div>
    <div class="form-actions">
      <button type="button" class="btn btn-outline btn-sm" data-cancel>Cancelar</button>
      <button type="submit" class="btn btn-primary btn-sm">${isEdit ? "Guardar Workspace" : "Criar Workspace"}</button>
    </div>
  `;

  bindLogoFallbacks(form);
  form.querySelector("[data-cancel]").addEventListener("click", closeEditorModal);
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const toolIds = fd.getAll("toolIds").map(String);
    try {
      upsertWorkspace({
        id: ws?.id,
        name: String(fd.get("name") || "").trim(),
        description: String(fd.get("description") || "").trim(),
        layout: String(fd.get("layout")),
        toolIds,
      });
      closeEditorModal();
      showToast(isEdit ? "Workspace atualizado." : "Workspace criado.");
    } catch (err) {
      showToast(err.message || "Dados inválidos no workspace.", "warn");
    }
  });

  openEditorModal(isEdit ? "Editar Workspace" : "Novo Workspace", form, { wide: true });
}

export function openPromptModal(prompt = null) {
  const { tools, prompts } = getState();
  const isEdit = Boolean(prompt);
  const form = document.createElement("form");
  form.className = "form-grid";

  const existingCats = Array.from(
    new Set([
      "Análise",
      "Código",
      "Escrita",
      "Estudo",
      "Investigação",
      "Produtividade",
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

  form.innerHTML = `
    <div class="form-row-2">
      <div class="field">
        <label for="prTitle">Título</label>
        <input id="prTitle" name="title" required value="${escapeHtml(prompt?.title || "")}" placeholder="Ex.: Revisão crítica de código" />
      </div>
      <div class="field">
        <label for="prCat">Categoria</label>
        <input id="prCat" name="category" list="promptCatSuggestions" value="${escapeHtml(prompt?.category || "Geral")}" placeholder="Análise, Código..." />
        <datalist id="promptCatSuggestions">${catDatalist}</datalist>
      </div>
    </div>
    <div class="field">
      <label for="prTool">Ferramenta preferida</label>
      <select id="prTool" name="defaultToolId">${toolOptions}</select>
    </div>
    <div class="field">
      <div class="field-label-row">
        <label for="prContent">Texto do Prompt</label>
        <span class="field-hint" id="prVarHint">Usa {{variavel}} para campos preenchíveis</span>
      </div>
      <textarea id="prContent" name="content" rows="6" maxlength="${MAX_PROMPT_LENGTH}" required placeholder="Ex.: Analisa o seguinte {{codigo}} e identifica bugs críticos...">${escapeHtml(prompt?.content || "")}</textarea>
    </div>
    <label class="select-toggle">
      <input type="checkbox" name="pinned" ${prompt?.pinned ? "checked" : ""} />
      <span>Fixar este prompt no topo da biblioteca</span>
    </label>
    <div class="form-actions">
      <button type="button" class="btn btn-outline btn-sm" data-cancel>Cancelar</button>
      <button type="submit" class="btn btn-primary btn-sm">${isEdit ? "Guardar Prompt" : "Guardar Novo Prompt"}</button>
    </div>
  `;

  const contentInput = form.querySelector("#prContent");
  const varHint = form.querySelector("#prVarHint");
  const syncVarHint = () => {
    const vars = extractPromptVariables(contentInput.value);
    varHint.textContent = vars.length
      ? `Variáveis detetadas: ${vars.map((v) => `{{${v}}}`).join(", ")}`
      : "Usa {{variavel}} para campos preenchíveis";
  };
  contentInput.addEventListener("input", syncVarHint);
  syncVarHint();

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

  openEditorModal(isEdit ? "Editar Prompt" : "Novo Prompt", form, { wide: true });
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

export function confirmDeleteTool(tool) {
  const needsConfirm = getPrefs().confirmDeletes !== false;
  if (needsConfirm && !confirm(`Remover "${tool.name}" do catálogo?`)) return false;
  const prevCatalog = !needsConfirm ? JSON.parse(exportCatalogJson()) : null;
  deleteTool(tool.id);
  showToast(
    `"${tool.name}" removida.`,
    "info",
    prevCatalog ? buildUndoToastOptions(prevCatalog, `"${tool.name}" restaurada.`) : {}
  );
  return true;
}

export function confirmDeleteWorkspace(ws) {
  const needsConfirm = getPrefs().confirmDeletes !== false;
  if (needsConfirm && !confirm(`Remover o workspace "${ws.name}"?`)) return false;
  const prevCatalog = !needsConfirm ? JSON.parse(exportCatalogJson()) : null;
  deleteWorkspace(ws.id);
  showToast(
    `Workspace "${ws.name}" removido.`,
    "info",
    prevCatalog ? buildUndoToastOptions(prevCatalog, `Workspace "${ws.name}" restaurado.`) : {}
  );
  return true;
}

export function confirmDeletePrompt(prompt) {
  const needsConfirm = getPrefs().confirmDeletes !== false;
  if (needsConfirm && !confirm(`Remover o prompt "${prompt.title}"?`)) return false;
  const prevCatalog = !needsConfirm ? JSON.parse(exportCatalogJson()) : null;
  deletePrompt(prompt.id);
  showToast(
    `Prompt "${prompt.title}" removido.`,
    "info",
    prevCatalog ? buildUndoToastOptions(prevCatalog, `Prompt "${prompt.title}" restaurado.`) : {}
  );
  return true;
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
        <span class="field-hint" id="bpBlkTokHint"></span>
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
  form.className = "form-grid";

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
    <div class="form-row-2">
      <div class="field">
        <label for="labRunModel">Modelo avaliado</label>
        <select id="labRunModel" name="modelId">${modelOpts}</select>
      </div>
      <div class="field">
        <label for="labRunChallenge">Desafio</label>
        <select id="labRunChallenge" name="challengeId">${chOpts}</select>
      </div>
    </div>

    <div class="form-row-2">
      <div class="field">
        <label for="labRunPlatform">Onde foi testado</label>
        <select id="labRunPlatform" name="platformId">${platOpts}</select>
        <span class="field-hint hidden" id="labRunPlatHint"></span>
      </div>
      <div class="field">
        <label for="labRunEffort">Nível de Effort</label>
        <select id="labRunEffort" name="effort">${effOpts}</select>
      </div>
    </div>

    <div class="lab-live-total">
      <div>
        <div style="font-size:0.78rem;font-weight:650;color:var(--text-primary)">Pontuação Total</div>
        <div class="field-hint">0 Falhou · 4 Parcial · 7 Bom · 9 Excelente · 10 Impecável</div>
      </div>
      <strong id="labRunLiveScore">35 / 50 (70%)</strong>
    </div>

    <div class="lab-d3-suggest-bar hidden" id="labRunD3SuggestBar"></div>
    <div class="lab-sliders-stack" id="labRunSliders"></div>

    <div class="lab-toggles-inline">
      <label class="select-toggle">
        <input type="checkbox" name="firstTryOk" ${run ? (run.firstTryOk ? "checked" : "") : "checked"} />
        <span>Correu à 1.ª sem erros</span>
      </label>
      <label class="select-toggle">
        <input type="checkbox" name="isOfficial" ${run ? (run.isOfficial ? "checked" : "") : "checked"} />
        <span>Usar como avaliação Oficial no Ranking</span>
      </label>
    </div>

    <div class="field">
      <label for="labRunNotes">Observações (opcional)</label>
      <textarea id="labRunNotes" name="notes" rows="2" placeholder="O que impressionou ou o que falhou?">${escapeHtml(run?.notes || "")}</textarea>
    </div>

    <div class="form-actions">
      <button type="button" class="btn btn-outline btn-sm" data-cancel>Cancelar</button>
      <button type="submit" class="btn btn-primary btn-sm">${isEdit ? "Guardar Alterações" : "Guardar Avaliação"}</button>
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
  const firstTryCb = form.querySelector('input[name="firstTryOk"]');
  const notesTa = form.querySelector("#labRunNotes");

  const getCurrentD3Suggestion = () => {
    if (chSel.value !== "d3-forensics") return null;
    const art = getLocalArtifact("d3-forensics", modelSel.value, effortSel.value);
    return computeDesafio3SuggestedScores(art?.d3Result || null);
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
  };

  const renderSliders = () => {
    const ch = challenges.find((c) => c.id === chSel.value) || challenges[0];
    slidersRoot.innerHTML = ch.categories
      .map((cat) => {
        const val = run && run.challengeId === ch.id ? Number(run.scores?.[cat.id] ?? 7) : 7;
        return `
          <div class="lab-slider-card">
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
    wide: true,
  });
}

export function openLabModelModal({ labState, model = null, onSave, onDelete }) {
  const { platforms } = labState;
  const isEdit = Boolean(model);
  const form = document.createElement("form");
  form.className = "form-grid";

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
    <div class="form-row-2">
      <div class="field">
        <label for="labMdlName">Nome do modelo</label>
        <input id="labMdlName" name="name" required value="${escapeHtml(model?.name || "")}" placeholder="Ex.: Gemini 4 Neon, Claude Opus 5.5, GPT-6.2..." />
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
        <label for="labMdlPlat">Plataforma habitual</label>
        <select id="labMdlPlat" name="defaultPlatform">${platOpts}</select>
      </div>
    </div>
    <div class="form-row-2">
      <div class="field">
        <label for="labMdlExtraHighPlat">Plataforma para Extra High</label>
        <select id="labMdlExtraHighPlat" name="extraHighPlatform">${extraHighPlatOpts}</select>
      </div>
      <div class="field">
        <label for="labMdlColor">Cor no gráfico Radar e Rankings</label>
        <input id="labMdlColor" name="color" type="color" value="${escapeHtml(model?.color || "#38bdf8")}" style="height:40px;padding:4px" />
      </div>
    </div>
    <div class="form-actions">
      ${
        isEdit
          ? '<button type="button" class="btn btn-danger-ghost btn-sm" id="labDelModelBtn" style="margin-right:auto">Apagar Modelo</button>'
          : ""
      }
      <button type="button" class="btn btn-outline btn-sm" data-cancel>Cancelar</button>
      <button type="submit" class="btn btn-primary btn-sm">${isEdit ? "Guardar Modelo" : "Adicionar Modelo"}</button>
    </div>
  `;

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

  openEditorModal(isEdit ? `Editar Modelo: ${model.name}` : "Novo Modelo · AI Lab", form);
}


export function confirmDeleteIdea(idea) {
  if (!idea) return false;
  const needsConfirm = getPrefs().confirmDeletes !== false;
  if (needsConfirm && !confirm(`Remover a ideia "${idea.title}"?`)) return false;
  const prevIdeas = !needsConfirm ? exportIdeasSnapshot() : null;
  deleteIdea(idea.id);
  showToast(
    `Ideia "${idea.title}" removida.`,
    "info",
    prevIdeas
      ? {
          actionLabel: "Desfazer",
          durationMs: 5200,
          onAction: () => {
            importIdeasSnapshot(prevIdeas);
            showToast(`Ideia "${idea.title}" restaurada.`);
          },
        }
      : {}
  );
  return true;
}

export function openIdeaModal(idea = null) {
  const isEdit = Boolean(idea);
  const initialColor = idea?.color || "#2563eb";
  const form = document.createElement("form");
  form.className = "form-grid";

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
        <span class="field-hint">Aparece diretamente no interior do cartão</span>
      </div>
      <textarea
        id="ideaDesc"
        name="description"
        rows="7"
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

    <label class="select-toggle">
      <input type="checkbox" name="pinned" ${idea?.pinned ? "checked" : ""} />
      <span>Fixar esta ideia no início da lista</span>
    </label>

    <div class="form-actions">
      ${
        isEdit
          ? `<button type="button" class="btn btn-danger-ghost btn-sm" id="ideaDeleteBtn" style="margin-right:auto">Apagar</button>
             <button type="button" class="btn btn-outline btn-sm" id="ideaCopyBtn">Copiar</button>`
          : ""
      }
      <button type="button" class="btn btn-outline btn-sm" data-cancel>Cancelar</button>
      <button type="submit" class="btn btn-primary btn-sm">${isEdit ? "Guardar Ideia" : "Guardar Nova Ideia"}</button>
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

  form.querySelector("[data-cancel]").addEventListener("click", closeEditorModal);

  const copyBtn = form.querySelector("#ideaCopyBtn");
  if (copyBtn) {
    copyBtn.addEventListener("click", async () => {
      const title = form.querySelector("#ideaTitle").value.trim();
      const desc = form.querySelector("#ideaDesc").value.trim();
      try {
        await navigator.clipboard.writeText(`${title}

${desc}`);
        showToast("Ideia copiada para o clipboard.");
      } catch {
        showToast("Não foi possível copiar para o clipboard.", "error");
      }
    });
  }

  const delBtn = form.querySelector("#ideaDeleteBtn");
  if (delBtn && idea) {
    delBtn.addEventListener("click", () => {
      if (confirmDeleteIdea(idea)) {
        closeEditorModal();
      }
    });
  }

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    try {
      upsertIdea({
        id: idea?.id,
        title: String(fd.get("title") || "").trim(),
        description: String(fd.get("description") || "").trim(),
        color: String(fd.get("color") || initialColor),
        pinned: fd.get("pinned") === "on",
      });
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
    wide: true,
  });

  const titleEl = form.querySelector("#ideaTitle");
  if (titleEl && !isEdit) setTimeout(() => titleEl.focus(), 40);
}
