/**
 * Vista "Base de Projetos" (Blueprint v3.3):
 * - Linguagem simples e direta
 * - Ícones em todos os modos, perfis, peças e ações
 * - Dois modos: "Novo Projeto" (do zero) e "Atualizar Projeto" (aplicar peças em projetos antigos)
 */

import {
  getBlueprintState,
  estimateTokens,
  getTokenBudgetMeta,
  setBlueprintMode,
  selectBlueprintProfile,
  toggleBlueprintModule,
  applyUpdatePreset,
  updateBlueprintMeta,
  hasCustomBlueprintBlocks,
  resetBlueprintToDefaults,
  compileCurrentOutput,
  compileSingleModulePrompt,
  generateBootstrapPython,
} from "../blueprint.js";
import { escapeHtml } from "../utils.js";
import { renderToolMiniLogo, bindLogoFallbacks } from "../brandIcons.js";

let resetConfirmTimer = null;

function ensureTopbarBlueprintSlot() {
  let slot = document.getElementById("topbarBlueprintActions");
  if (slot) return slot;
  const topbar = document.querySelector(".topbar");
  if (!topbar) return null;
  slot = document.createElement("div");
  slot.id = "topbarBlueprintActions";
  slot.className = "topbar-view-actions hidden";
  const actionsWrap = document.getElementById("topbarActions");
  if (actionsWrap && actionsWrap.parentNode === topbar) {
    topbar.insertBefore(slot, actionsWrap.nextSibling);
  } else {
    topbar.appendChild(slot);
  }
  return slot;
}

export function cleanupBlueprintView() {
  const slot = document.getElementById("topbarBlueprintActions");
  if (slot) {
    slot.classList.add("hidden");
    slot.innerHTML = "";
  }
}

function formatBlueprintPreviewHtml(raw = "") {
  return String(raw)
    .split("\n")
    .map((line) => {
      const esc = escapeHtml(line);
      if (/^#{1,3}\s+/.test(line)) {
        return `<span class="bp-md-h">${esc}</span>`;
      }
      if (/^&gt;\s*/.test(esc)) {
        return `<span class="bp-md-quote">${esc}</span>`;
      }
      return esc.replace(/`([^`\n]+)`|\*\*([^*\n]+)\*\*/g, (_, code, bold) =>
        code !== undefined
          ? `<code class="bp-md-code">${code}</code>`
          : `<strong class="bp-md-b">${bold}</strong>`
      );
    })
    .join("\n");
}

export function renderBlueprintView({
  root,
  titleEl,
  subtitleEl,
  tools,
  handlers,
}) {
  const bp = getBlueprintState();
  const sel = bp.selection;
  const isUpdate = sel.mode === "update";

  titleEl.textContent = "Base de Projetos";
  subtitleEl.textContent = isUpdate
    ? "Escolhe apenas as peças que queres levar para um projeto antigo (ex.: Deadliner)."
    : "Escolhe o tipo de projeto e as peças que queres para começar rápido sem gastar muitos tokens.";

  if (!bp.profiles.length) {
    cleanupBlueprintView();
    root.innerHTML = `
      <div class="empty-state">
        <span class="empty-state-icon" aria-hidden="true"><svg class="icon"><use href="#i-blueprint"></use></svg></span>
        <strong class="empty-state-title">Base de Projetos indisponível</strong>
        <p class="empty-state-desc">Verifica se o ficheiro <code>data/blueprint.json</code> existe no projeto e recarrega.</p>
      </div>
    `;
    return;
  }

  const aiTools = tools.filter((t) => t.category === "llm" || t.category === "dev");
  const candidateTools = aiTools.length ? aiTools : tools;
  const resolvedToolId =
    sel.targetToolId && tools.some((t) => t.id === sel.targetToolId)
      ? sel.targetToolId
      : (tools.find((t) => t.id === "gemini" || t.id === "claude") || candidateTools[0])?.id || "";

  const activeProfile = bp.profiles.find((p) => p.id === sel.profileId) || bp.profiles[0];
  const activeModIds = new Set(isUpdate ? sel.updateModuleIds || [] : sel.moduleIds || []);

  const toolOptionsHtml = [
    '<option value="">Só copiar (não abrir ferramenta)</option>',
    ...candidateTools.map(
      (t) =>
        `<option value="${escapeHtml(t.id)}" ${t.id === resolvedToolId ? "selected" : ""}>${escapeHtml(t.name)}</option>`
    ),
  ].join("");

  const profileCardsHtml = bp.profiles
    .map((prof) => {
      const isSelected = prof.id === activeProfile.id;
      return `
        <div class="bp-profile-card${isSelected ? " active" : ""}" data-bp-profile="${escapeHtml(prof.id)}" role="button" tabindex="0">
          <div class="bp-profile-top">
            <span class="bp-profile-icon" aria-hidden="true"><svg class="icon"><use href="${escapeHtml(prof.icon || "#i-layers")}"></use></svg></span>
            <strong class="bp-profile-name">${escapeHtml(prof.name)}</strong>
            ${isSelected ? '<span class="bp-selected-dot" aria-hidden="true"><svg class="icon"><use href="#i-check"></use></svg></span>' : ""}
          </div>
          <p class="bp-profile-desc">${escapeHtml(prof.shortDesc)}</p>
          <div class="bp-profile-foot">
            <button type="button" class="bp-mini-link" data-bp-edit="${escapeHtml(prof.id)}" title="Personalizar regras deste tipo">
              <svg class="icon"><use href="#i-edit"></use></svg>
              <span>Editar</span>
            </button>
          </div>
        </div>
      `;
    })
    .join("");

  const modulesListHtml = bp.modules
    .map((mod) => {
      const checked = activeModIds.has(mod.id);
      const tok = estimateTokens(mod.content);
      return `
        <div class="bp-mod-row${checked ? " is-enabled" : ""}" data-bp-mod-row="${escapeHtml(mod.id)}">
          <label class="bp-mod-check">
            <input type="checkbox" data-bp-toggle-mod="${escapeHtml(mod.id)}" ${checked ? "checked" : ""} />
            <span class="bp-mod-icon" aria-hidden="true">
              <svg class="icon"><use href="${escapeHtml(mod.icon || "#i-layers")}"></use></svg>
            </span>
            <span class="bp-mod-copy">
              <strong>${escapeHtml(mod.name)}</strong>
              <small>${escapeHtml(mod.shortDesc)}</small>
            </span>
          </label>
          <div class="bp-mod-actions">
            <span class="bp-tok-chip" title="Peso aproximado no prompt">~${tok}</span>
            <button type="button" class="card-icon-btn" data-bp-copy-mod="${escapeHtml(mod.id)}" title="Copiar só esta peça para colar num chat" aria-label="Copiar peça ${escapeHtml(mod.name)}">
              <svg class="icon"><use href="#i-copy"></use></svg>
            </button>
            <button type="button" class="card-icon-btn" data-bp-edit="${escapeHtml(mod.id)}" title="Editar texto desta peça" aria-label="Editar peça ${escapeHtml(mod.name)}">
              <svg class="icon"><use href="#i-edit"></use></svg>
            </button>
          </div>
        </div>
      `;
    })
    .join("");

  const presetsHtml = (bp.updatePresets || [])
    .map((pr) => {
      const ids = pr.moduleIds || [];
      const isMatch =
        ids.length > 0 &&
        ids.length === activeModIds.size &&
        ids.every((id) => activeModIds.has(id));
      return `
        <button type="button" class="bp-preset-chip${isMatch ? " active" : ""}" data-bp-preset="${escapeHtml(pr.id)}">
          <svg class="icon"><use href="${escapeHtml(pr.icon || "#i-sparkles")}"></use></svg>
          <span>${escapeHtml(pr.label)}</span>
        </button>
      `;
    })
    .join("");

  const resetBtnHtml = hasCustomBlueprintBlocks()
    ? `<button type="button" class="bp-reset-btn" id="bpResetBtn">
         <svg class="icon"><use href="#i-refresh"></use></svg>
         <span>Repor padrão</span>
       </button>`
    : "";

  const leftSectionsHtml = isUpdate
    ? `
      <section class="bp-panel">
        <div class="bp-panel-head">
          <h2 class="bp-section-title">
            <svg class="icon"><use href="#i-folder"></use></svg>
            <span>1. Qual é o projeto?</span>
          </h2>
          <span class="field-hint">Opcional · ajuda a IA a adaptar ao projeto certo</span>
        </div>
        <div class="bp-meta-grid">
          <div class="field">
            <label for="bpUpdateProjectName">Nome do projeto antigo</label>
            <input id="bpUpdateProjectName" type="text" value="${escapeHtml(sel.updateProjectName)}" placeholder="Ex.: Deadliner, LTDIA Hub..." autocomplete="off" />
          </div>
          <div class="field">
            <label for="bpTargetTool">Abrir com</label>
            <select id="bpTargetTool" class="control-select">${toolOptionsHtml}</select>
          </div>
        </div>
        <div class="field">
          <label for="bpUpdateNotes">O que já existe ou queres manter? (opcional)</label>
          <textarea id="bpUpdateNotes" rows="2" placeholder="Ex.: Já tem 7 temas e quero passar para os 9 temas + animações sem mexer no resto...">${escapeHtml(sel.updateNotes)}</textarea>
        </div>
      </section>

      <section class="bp-panel">
        <div class="bp-panel-head">
          <h2 class="bp-section-title">
            <svg class="icon"><use href="#i-sliders"></use></svg>
            <span>2. O que queres adicionar?</span>
          </h2>
          ${resetBtnHtml || '<span class="field-hint">Marca 1 ou mais peças</span>'}
        </div>

        <div class="bp-presets-bar">
          ${presetsHtml}
          <button type="button" class="bp-preset-chip bp-preset-clear" id="bpClearUpdateModsBtn">
            <svg class="icon"><use href="#i-close"></use></svg>
            <span>Limpar</span>
          </button>
        </div>

        <div class="bp-mods-list">${modulesListHtml}</div>
      </section>
    `
    : `
      <section class="bp-panel">
        <div class="bp-panel-head">
          <h2 class="bp-section-title">
            <svg class="icon"><use href="#i-file-text"></use></svg>
            <span>1. Sobre o novo projeto</span>
          </h2>
          <span class="field-hint">Opcional · preenchido no prompt e no script inicial</span>
        </div>
        <div class="bp-meta-grid">
          <div class="field">
            <label for="bpProjectName">Nome do projeto</label>
            <input id="bpProjectName" type="text" value="${escapeHtml(sel.projectName)}" placeholder="Ex.: StudyTracker, Portfolio..." autocomplete="off" />
          </div>
          <div class="field">
            <label for="bpTargetTool">Abrir com</label>
            <select id="bpTargetTool" class="control-select">${toolOptionsHtml}</select>
          </div>
        </div>
        <div class="field">
          <label for="bpProjectGoal">O que vai fazer? (1–2 linhas)</label>
          <textarea id="bpProjectGoal" rows="2" placeholder="Ex.: App para organizar notas, prazos e resumos da faculdade...">${escapeHtml(sel.projectGoal)}</textarea>
        </div>
      </section>

      <section class="bp-panel">
        <div class="bp-panel-head">
          <h2 class="bp-section-title">
            <svg class="icon"><use href="#i-layers"></use></svg>
            <span>2. Tipo de projeto</span>
          </h2>
          <span class="field-hint">Escolhe as peças recomendadas automaticamente</span>
        </div>
        <div class="bp-profiles-grid">${profileCardsHtml}</div>
      </section>

      <section class="bp-panel">
        <div class="bp-panel-head">
          <h2 class="bp-section-title">
            <svg class="icon"><use href="#i-sliders"></use></svg>
            <span>3. Peças a incluir</span>
          </h2>
          ${resetBtnHtml || '<span class="field-hint">Desliga o que não precisares</span>'}
        </div>

        <div class="bp-core-banner">
          <div class="bp-core-left">
            <span class="bp-mod-icon is-core" aria-hidden="true">
              <svg class="icon"><use href="${escapeHtml(bp.core.icon || "#i-cpu")}"></use></svg>
            </span>
            <div class="bp-core-copy">
              <div class="bp-mod-title-row">
                <strong>${escapeHtml(bp.core.name)}</strong>
                <span class="bp-code-tag">Sempre ligada</span>
              </div>
              <small>${escapeHtml(bp.core.shortDesc)}</small>
            </div>
          </div>
          <div class="bp-mod-actions">
            <span class="bp-tok-chip">~${estimateTokens(bp.core.content)}</span>
            <button type="button" class="card-icon-btn" data-bp-edit="core" title="Editar Base Obrigatória" aria-label="Editar Base Obrigatória">
              <svg class="icon"><use href="#i-edit"></use></svg>
            </button>
          </div>
        </div>

        <div class="bp-mods-list">${modulesListHtml}</div>
      </section>
    `;

  const wrap = document.createElement("div");
  wrap.className = "bp-shell";
  wrap.innerHTML = `
    <div class="bp-mode-bar" role="tablist" aria-label="Modo da Base de Projetos">
      <button type="button" role="tab" class="bp-mode-btn${!isUpdate ? " active" : ""}" data-bp-mode="new" aria-selected="${!isUpdate}">
        <span class="bp-mode-icon" aria-hidden="true"><svg class="icon"><use href="#i-rocket"></use></svg></span>
        <span class="bp-mode-copy">
          <strong>Novo Projeto</strong>
          <small>Começar do zero com a tua base pronta</small>
        </span>
      </button>
      <button type="button" role="tab" class="bp-mode-btn${isUpdate ? " active" : ""}" data-bp-mode="update" aria-selected="${isUpdate}">
        <span class="bp-mode-icon" aria-hidden="true"><svg class="icon"><use href="#i-wrench"></use></svg></span>
        <span class="bp-mode-copy">
          <strong>Atualizar Projeto</strong>
          <small>Levar peças escolhidas para um projeto antigo</small>
        </span>
      </button>
    </div>

    <div class="bp-layout">
      <div class="bp-config-col">${leftSectionsHtml}</div>

      <aside class="bp-preview-col">
        <div class="bp-preview-card">
          <div class="bp-preview-top">
            <div class="seg-control bp-preview-tabs" role="tablist" aria-label="O que copiar">
              <button type="button" role="tab" class="seg-btn${sel.previewTab === "prompt" ? " active" : ""}" data-bp-tab="prompt">
                <svg class="icon"><use href="${isUpdate ? "#i-wrench" : "#i-sparkles"}"></use></svg>
                <span>${isUpdate ? "Prompt de Atualização" : "Prompt Inicial"}</span>
              </button>
              <button type="button" role="tab" class="seg-btn${sel.previewTab === "rules" ? " active" : ""}" data-bp-tab="rules">
                <svg class="icon"><use href="#i-book-open"></use></svg>
                <span>${isUpdate ? "Só as Regras" : "Ficheiro AGENTS.md"}</span>
              </button>
            </div>
            <div class="bp-budget-row">
              <span class="bp-budget-pill" id="bpBudgetPill"></span>
              <span class="bp-lines-meta" id="bpLinesMeta"></span>
            </div>
          </div>

          <pre class="bp-preview-output" id="bpPreviewOutput"></pre>

          <div class="bp-preview-actions">
            <button type="button" class="btn btn-primary btn-sm" id="bpPrimaryActionBtn"></button>
            <button type="button" class="btn btn-secondary btn-sm" id="bpCopyOnlyBtn">
              <svg class="icon"><use href="#i-copy"></use></svg>
              <span>Copiar</span>
            </button>
            ${
              !isUpdate
                ? `<button type="button" class="btn btn-outline btn-sm" id="bpDownloadBootstrapBtn" title="Descarrega script Python que cria a pasta, AGENTS.md, PROJECT_STATE.md, 9 temas e manage.py">
                     <svg class="icon"><use href="#i-download"></use></svg>
                     <span>Criar Pasta (.py)</span>
                   </button>`
                : ""
            }
          </div>

          <p class="bp-workflow-tip">
            ${
              isUpdate
                ? '<strong>Como usar:</strong> cola este prompt diretamente no chat do projeto antigo (ex.: <em>Deadliner</em>) — a IA aplica só as peças marcadas sem mexer no resto.'
                : '<strong>Como usar:</strong> corre primeiro <code>Criar Pasta (.py)</code> para gerar os ficheiros base no PC e depois cola o <em>Prompt Inicial</em> no 1.º turno da IA.'
            }
          </p>
        </div>
      </aside>
    </div>
  `;

  root.appendChild(wrap);

  // Topbar Global Contextual (#topbarBlueprintActions)
  const topbarBpSlot = ensureTopbarBlueprintSlot();
  if (topbarBpSlot) {
    topbarBpSlot.classList.remove("hidden");
    topbarBpSlot.innerHTML = `
      <button type="button" class="ac-btn is-sm is-primary" id="bpTopbarCopyBtn">
        <svg class="icon"><use href="#i-copy"></use></svg>
        <span>${isUpdate ? "Copiar Atualização" : "Copiar Prompt"}</span>
      </button>
      ${
        !isUpdate
          ? `<button type="button" class="ac-btn is-sm is-secondary" id="bpTopbarDownloadBtn" title="Descarrega script Python que cria a pasta, AGENTS.md, PROJECT_STATE.md, 9 temas e manage.py">
               <svg class="icon"><use href="#i-download"></use></svg>
               <span>Criar Pasta (.py)</span>
             </button>`
          : ""
      }
    `;
  }

  const toolSelect = wrap.querySelector("#bpTargetTool");
  const outputEl = wrap.querySelector("#bpPreviewOutput");
  const budgetPill = wrap.querySelector("#bpBudgetPill");
  const linesMeta = wrap.querySelector("#bpLinesMeta");
  const primaryBtn = wrap.querySelector("#bpPrimaryActionBtn");
  const copyOnlyBtn = wrap.querySelector("#bpCopyOnlyBtn");
  const downloadBtn = wrap.querySelector("#bpDownloadBootstrapBtn");
  const topbarCopyBtn = topbarBpSlot?.querySelector("#bpTopbarCopyBtn");
  const topbarDownloadBtn = topbarBpSlot?.querySelector("#bpTopbarDownloadBtn");

  const syncPreviewUi = () => {
    const curSel = getBlueprintState().selection;
    const text = compileCurrentOutput(curSel);
    const isEmpty = !text.trim();

    if (isEmpty) {
      outputEl.classList.add("is-empty");
      outputEl.textContent =
        'Marca pelo menos uma peça à esquerda (por exemplo "9 Temas & Design System" + "Animações Suaves") para gerar o prompt.';
      budgetPill.className = "bp-budget-pill is-muted";
      budgetPill.innerHTML = '<svg class="icon"><use href="#i-sliders"></use></svg><span>Nenhuma peça selecionada</span>';
      linesMeta.textContent = "0 linhas";
      primaryBtn.disabled = true;
      copyOnlyBtn.disabled = true;
      if (topbarCopyBtn) topbarCopyBtn.disabled = true;
      primaryBtn.innerHTML = '<svg class="icon"><use href="#i-copy"></use></svg><span>Escolhe peças</span>';
      return;
    }

    outputEl.classList.remove("is-empty");
    primaryBtn.disabled = false;
    copyOnlyBtn.disabled = false;
    if (topbarCopyBtn) topbarCopyBtn.disabled = false;

    const tokens = estimateTokens(text);
    const budget = getTokenBudgetMeta(tokens);
    const lines = text.split("\n").length;

    outputEl.innerHTML = formatBlueprintPreviewHtml(text);
    budgetPill.className = `bp-budget-pill is-${budget.level}`;
    budgetPill.innerHTML = `<svg class="icon"><use href="${budget.icon}"></use></svg><span>${budget.label} (~${tokens} tokens)</span>`;
    linesMeta.textContent = `${lines} linhas`;

    const chosenTool = tools.find((t) => t.id === (toolSelect?.value || ""));
    if (curSel.previewTab === "rules") {
      primaryBtn.innerHTML = `<svg class="icon"><use href="#i-copy"></use></svg><span>${curSel.mode === "update" ? "Copiar Regras" : "Copiar AGENTS.md"}</span>`;
    } else if (chosenTool) {
      primaryBtn.innerHTML = `${renderToolMiniLogo(chosenTool, 14, { framed: true })}<span>Copiar + ${escapeHtml(chosenTool.name)}</span><svg class="icon"><use href="#i-arrow-up-right"></use></svg>`;
      bindLogoFallbacks(primaryBtn);
    } else {
      primaryBtn.innerHTML = `<svg class="icon"><use href="#i-copy"></use></svg><span>${curSel.mode === "update" ? "Copiar Atualização" : "Copiar Prompt"}</span>`;
    }
  };

  // Mode switcher
  wrap.querySelectorAll("[data-bp-mode]").forEach((btn) => {
    btn.addEventListener("click", () => setBlueprintMode(btn.dataset.bpMode));
  });

  // Live text inputs (no DOM re-render while typing)
  const nameInput = wrap.querySelector("#bpProjectName");
  const goalInput = wrap.querySelector("#bpProjectGoal");
  const updNameInput = wrap.querySelector("#bpUpdateProjectName");
  const updNotesInput = wrap.querySelector("#bpUpdateNotes");

  if (nameInput) {
    nameInput.addEventListener("input", () => {
      updateBlueprintMeta({ projectName: nameInput.value }, { silent: true });
      syncPreviewUi();
    });
  }
  if (goalInput) {
    goalInput.addEventListener("input", () => {
      updateBlueprintMeta({ projectGoal: goalInput.value }, { silent: true });
      syncPreviewUi();
    });
  }
  if (updNameInput) {
    updNameInput.addEventListener("input", () => {
      updateBlueprintMeta({ updateProjectName: updNameInput.value }, { silent: true });
      syncPreviewUi();
    });
  }
  if (updNotesInput) {
    updNotesInput.addEventListener("input", () => {
      updateBlueprintMeta({ updateNotes: updNotesInput.value }, { silent: true });
      syncPreviewUi();
    });
  }
  if (toolSelect) {
    toolSelect.addEventListener("change", () => {
      updateBlueprintMeta({ targetToolId: toolSelect.value }, { silent: true });
      syncPreviewUi();
    });
  }

  // Profiles (Novo Projeto)
  wrap.querySelectorAll("[data-bp-profile]").forEach((card) => {
    const activate = () => selectBlueprintProfile(card.dataset.bpProfile);
    card.addEventListener("click", (e) => {
      if (e.target.closest("[data-bp-edit]")) return;
      activate();
    });
    card.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        activate();
      }
    });
  });

  // Quick presets (Atualizar Projeto)
  wrap.querySelectorAll("[data-bp-preset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const preset = (getBlueprintState().updatePresets || []).find((p) => p.id === btn.dataset.bpPreset);
      if (preset) applyUpdatePreset(preset.moduleIds || []);
    });
  });

  const clearUpdBtn = wrap.querySelector("#bpClearUpdateModsBtn");
  if (clearUpdBtn) {
    clearUpdBtn.addEventListener("click", () => applyUpdatePreset([]));
  }

  // Module toggles
  wrap.querySelectorAll("[data-bp-toggle-mod]").forEach((cb) => {
    cb.addEventListener("change", () => toggleBlueprintModule(cb.dataset.bpToggleMod));
  });

  // Single module quick copy
  wrap.querySelectorAll("[data-bp-copy-mod]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const mod = getBlueprintState().modules.find((m) => m.id === btn.dataset.bpCopyMod);
      if (!mod) return;
      const compiled = compileSingleModulePrompt(mod);
      await handlers.onCopyText(
        compiled,
        `Peça "${mod.name}" copiada (~${estimateTokens(compiled)} tokens).`
      );
    });
  });

  // Edit core/profile/module
  wrap.querySelectorAll("[data-bp-edit]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const id = btn.dataset.bpEdit;
      const cur = getBlueprintState();
      const block =
        id === "core"
          ? cur.core
          : cur.profiles.find((p) => p.id === id) || cur.modules.find((m) => m.id === id);
      if (block) handlers.onEditBlock(block);
    });
  });

  // Preview tab switch
  wrap.querySelectorAll("[data-bp-tab]").forEach((tabBtn) => {
    tabBtn.addEventListener("click", () => {
      updateBlueprintMeta({ previewTab: tabBtn.dataset.bpTab }, { silent: true });
      wrap.querySelectorAll("[data-bp-tab]").forEach((b) => {
        b.classList.toggle("active", b === tabBtn);
      });
      syncPreviewUi();
    });
  });

  // Primary CTA
  primaryBtn.addEventListener("click", async () => {
    const curSel = getBlueprintState().selection;
    const text = compileCurrentOutput(curSel);
    if (!text.trim()) return;
    const chosenTool = tools.find((t) => t.id === (toolSelect?.value || ""));
    if (curSel.previewTab === "rules" || !chosenTool) {
      await handlers.onCopyText(
        text,
        curSel.previewTab === "rules" ? "Regras copiadas." : "Prompt copiado."
      );
    } else {
      await handlers.onCopyAndOpen(text, chosenTool);
    }
  });

  // Copy only (rodapé + topbar)
  const handleCopyOnly = async () => {
    const curSel = getBlueprintState().selection;
    const text = compileCurrentOutput(curSel);
    if (!text.trim()) return;
    await handlers.onCopyText(
      text,
      curSel.previewTab === "rules" ? "Regras copiadas." : "Prompt copiado."
    );
  };
  copyOnlyBtn.addEventListener("click", handleCopyOnly);
  if (topbarCopyBtn) topbarCopyBtn.addEventListener("click", handleCopyOnly);

  // Download starter script (rodapé + topbar)
  if (downloadBtn) {
    const handleDownloadBootstrap = () => {
      const { filename, content } = generateBootstrapPython(getBlueprintState().selection);
      handlers.onDownloadFile(filename, content);
    };
    downloadBtn.addEventListener("click", handleDownloadBootstrap);
    if (topbarDownloadBtn) topbarDownloadBtn.addEventListener("click", handleDownloadBootstrap);
  }

  // 2-click inline reset
  const resetBtn = wrap.querySelector("#bpResetBtn");
  if (resetBtn) {
    resetBtn.addEventListener("click", () => {
      if (resetBtn.dataset.confirming === "1") {
        clearTimeout(resetConfirmTimer);
        resetBlueprintToDefaults();
        handlers.onToast("Base de Projetos reposta para os valores padrão.");
        return;
      }
      resetBtn.dataset.confirming = "1";
      resetBtn.innerHTML = '<svg class="icon"><use href="#i-alert-triangle"></use></svg><span>Confirmar?</span>';
      resetBtn.classList.add("is-confirming");
      resetConfirmTimer = setTimeout(() => {
        resetBtn.dataset.confirming = "0";
        resetBtn.innerHTML = '<svg class="icon"><use href="#i-refresh"></use></svg><span>Repor padrão</span>';
        resetBtn.classList.remove("is-confirming");
      }, 2800);
    });
  }

  syncPreviewUi();
}
