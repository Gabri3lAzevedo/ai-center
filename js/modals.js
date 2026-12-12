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
} from "./state.js";

import {
  escapeHtml,
  LAYOUT_LABELS,
  MAX_PROMPT_LENGTH,
  getToolShortcut,
  extractPromptVariables,
  formatPromptPreviewHtml,
  substitutePromptVariables,
} from "./utils.js";

import { renderToolMiniLogo, bindLogoFallbacks } from "./brandIcons.js";
import { renderPrefsContent } from "./views/prefsView.js";

const modalCloseTimers = new WeakMap();

const TOAST_ICONS = {
  info: "#i-check",
  warn: "#i-alert-triangle",
  error: "#i-alert-circle",
};

export function showToast(message, type = "info") {
  const stack = document.getElementById("toastStack");
  if (!stack) return;
  const normalizedType = TOAST_ICONS[type] ? type : "info";
  const el = document.createElement("div");
  el.className = `toast ${normalizedType}`;

  const iconWrap = document.createElement("span");
  iconWrap.className = "toast-icon";
  iconWrap.setAttribute("aria-hidden", "true");
  iconWrap.innerHTML = `<svg class="icon"><use href="${TOAST_ICONS[normalizedType]}"></use></svg>`;

  const msgSpan = document.createElement("span");
  msgSpan.className = "toast-msg";
  msgSpan.textContent = String(message || "");

  el.appendChild(iconWrap);
  el.appendChild(msgSpan);
  stack.appendChild(el);

  setTimeout(() => {
    el.classList.add("is-leaving");
    setTimeout(() => el.remove(), 220);
  }, 3400);
}

export function showModalBackdrop(modalEl) {
  if (!modalEl) return;
  const prevTimer = modalCloseTimers.get(modalEl);
  if (prevTimer) {
    clearTimeout(prevTimer);
    modalCloseTimers.delete(modalEl);
  }
  modalEl.classList.remove("hidden", "is-closing");
}

export function hideModalBackdrop(modalEl, durationMs = 170) {
  if (!modalEl || modalEl.classList.contains("hidden") || modalEl.classList.contains("is-closing")) {
    return;
  }
  modalEl.classList.add("is-closing");
  const timer = setTimeout(() => {
    modalEl.classList.add("hidden");
    modalEl.classList.remove("is-closing");
    modalCloseTimers.delete(modalEl);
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

export function openEditorModal(title, contentNode, { subtitle = "", wide = false } = {}) {
  const modal = document.getElementById("editorModal");
  const dialog = document.getElementById("editorModalDialog");
  const subEl = document.getElementById("editorModalSub");

  dialog.classList.toggle("modal-wide", Boolean(wide));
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

export function openPrefsModal({ onExport, onImport, onResetCatalog }) {
  const { tools, workspaces, prompts } = getState();
  const wrap = document.createElement("div");
  renderPrefsContent(wrap, {
    stats: {
      tools: tools.length,
      workspaces: workspaces.length,
      prompts: prompts.length,
    },
    onExport,
    onImport,
    onResetCatalog,
    onToast: showToast,
  });
  openEditorModal("Preferências", wrap, {
    subtitle: "Temas visuais, cor de destaque, densidade e gestão de dados locais.",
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
    <div class="form-row-2">
      <div class="field">
        <label for="toolLogo">Caminho do logotipo (opcional)</label>
        <input id="toolLogo" name="logo" value="${escapeHtml(tool?.logo || "")}" placeholder="assets/logos/nome.png" />
      </div>
      <div class="field">
        <label for="toolBannerBg">Fundo do cartão (Hero)</label>
        <input id="toolBannerBg" name="bannerBg" type="color" value="${escapeHtml(tool?.bannerBg || "#f4f6fb")}" style="height:40px;padding:4px" />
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
        color: tool?.color || "#2563eb",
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

export function confirmDeleteTool(tool) {
  if (!confirm(`Remover "${tool.name}" do catálogo?`)) return false;
  deleteTool(tool.id);
  showToast(`"${tool.name}" removida.`);
  return true;
}

export function confirmDeleteWorkspace(ws) {
  if (!confirm(`Remover o workspace "${ws.name}"?`)) return false;
  deleteWorkspace(ws.id);
  showToast(`Workspace "${ws.name}" removido.`);
  return true;
}

export function confirmDeletePrompt(prompt) {
  if (!confirm(`Remover o prompt "${prompt.title}"?`)) return false;
  deletePrompt(prompt.id);
  showToast(`Prompt "${prompt.title}" removido.`);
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
    subtitle: "As alterações ficam guardadas localmente na tua Base de Projetos.",
    wide: true,
  });
}
