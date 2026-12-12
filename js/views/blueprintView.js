/**
 * Vista "Project Blueprint" (Default de projetos futuros):
 * Configurador modular à esquerda + Pré-visualização com orçamento de tokens à direita.
 */

import {
  getBlueprintState,
  estimateTokens,
  getTokenBudgetMeta,
  selectBlueprintProfile,
  toggleBlueprintModule,
  updateBlueprintMeta,
  hasCustomBlueprintBlocks,
  resetBlueprintToDefaults,
  compileKickoffPrompt,
  compileAgentsMd,
  compileSingleModulePrompt,
  generateBootstrapPython,
} from "../blueprint.js";
import { escapeHtml } from "../utils.js";
import { renderToolMiniLogo, bindLogoFallbacks } from "../brandIcons.js";

let resetConfirmTimer = null;

export function renderBlueprintView({
  root,
  titleEl,
  subtitleEl,
  tools,
  handlers,
}) {
  const bp = getBlueprintState();
  const sel = bp.selection;

  titleEl.textContent = "Project Blueprint";
  subtitleEl.textContent = "Base modular de preferências para novos projetos · otimizada para gastar poucos tokens.";

  if (!bp.profiles.length) {
    root.innerHTML = `
      <div class="empty-state">
        <span class="empty-state-icon" aria-hidden="true"><svg class="icon"><use href="#i-blueprint"></use></svg></span>
        <strong class="empty-state-title">Blueprint indisponível</strong>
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
  const selectedMods = new Set(sel.moduleIds || []);
  const coreTokens = estimateTokens(bp.core.content);

  const profileCardsHtml = bp.profiles
    .map((prof) => {
      const isSelected = prof.id === activeProfile.id;
      const tok = estimateTokens(prof.content);
      return `
        <div class="bp-profile-card${isSelected ? " active" : ""}" data-bp-profile="${escapeHtml(prof.id)}" role="button" tabindex="0">
          <div class="bp-profile-top">
            <span class="bp-profile-icon" aria-hidden="true"><svg class="icon"><use href="${escapeHtml(prof.icon || "#i-layers")}"></use></svg></span>
            <strong class="bp-profile-name">${escapeHtml(prof.name)}</strong>
            <span class="bp-tok-chip">~${tok} tok</span>
          </div>
          <p class="bp-profile-desc">${escapeHtml(prof.shortDesc)}</p>
          <div class="bp-profile-foot">
            <button type="button" class="bp-mini-link" data-bp-edit="${escapeHtml(prof.id)}" title="Editar regras deste perfil">Editar</button>
          </div>
        </div>
      `;
    })
    .join("");

  const modulesListHtml = bp.modules
    .map((mod) => {
      const checked = selectedMods.has(mod.id);
      const tok = estimateTokens(mod.content);
      return `
        <div class="bp-mod-row${checked ? " is-enabled" : ""}" data-bp-mod-row="${escapeHtml(mod.id)}">
          <label class="bp-mod-check">
            <input type="checkbox" data-bp-toggle-mod="${escapeHtml(mod.id)}" ${checked ? "checked" : ""} />
            <span class="bp-mod-copy">
              <span class="bp-mod-title-row">
                <strong>${escapeHtml(mod.name)}</strong>
                ${mod.code ? `<span class="bp-code-tag">${escapeHtml(mod.code)}</span>` : ""}
              </span>
              <small>${escapeHtml(mod.shortDesc)}</small>
            </span>
          </label>
          <div class="bp-mod-actions">
            <span class="bp-tok-chip">~${tok}</span>
            <button type="button" class="card-icon-btn" data-bp-copy-mod="${escapeHtml(mod.id)}" title="Copiar só este módulo (on-demand)" aria-label="Copiar módulo ${escapeHtml(mod.name)}">
              <svg class="icon"><use href="#i-copy"></use></svg>
            </button>
            <button type="button" class="card-icon-btn" data-bp-edit="${escapeHtml(mod.id)}" title="Editar módulo" aria-label="Editar módulo ${escapeHtml(mod.name)}">
              <svg class="icon"><use href="#i-edit"></use></svg>
            </button>
          </div>
        </div>
      `;
    })
    .join("");

  const toolOptionsHtml = [
    '<option value="">Apenas copiar (sem abrir ferramenta)</option>',
    ...candidateTools.map(
      (t) =>
        `<option value="${escapeHtml(t.id)}" ${t.id === resolvedToolId ? "selected" : ""}>${escapeHtml(t.name)}</option>`
    ),
  ].join("");

  const wrap = document.createElement("div");
  wrap.className = "bp-layout";
  wrap.innerHTML = `
    <div class="bp-config-col">
      <section class="bp-panel">
        <div class="bp-panel-head">
          <h2 class="bp-section-title">1. Novo Projeto (Opcional)</h2>
          <span class="field-hint">Injetado no topo do prompt e no script Bootstrap</span>
        </div>
        <div class="bp-meta-grid">
          <div class="field">
            <label for="bpProjectName">Nome do projeto</label>
            <input id="bpProjectName" type="text" value="${escapeHtml(sel.projectName)}" placeholder="Ex.: StudyTracker, Portfolio v2..." autocomplete="off" />
          </div>
          <div class="field">
            <label for="bpTargetTool">Abrir com ferramenta</label>
            <select id="bpTargetTool" class="control-select">${toolOptionsHtml}</select>
          </div>
        </div>
        <div class="field">
          <label for="bpProjectGoal">Objetivo curto (1–2 linhas)</label>
          <textarea id="bpProjectGoal" rows="2" placeholder="O que faz este projeto e qual o primeiro marco?">${escapeHtml(sel.projectGoal)}</textarea>
        </div>
      </section>

      <section class="bp-panel">
        <div class="bp-panel-head">
          <h2 class="bp-section-title">2. Perfil do Projeto</h2>
          <span class="field-hint">Ajusta persistência e ativa os módulos recomendados</span>
        </div>
        <div class="bp-profiles-grid">${profileCardsHtml}</div>
      </section>

      <section class="bp-panel">
        <div class="bp-panel-head">
          <h2 class="bp-section-title">3. Núcleo & Módulos</h2>
          ${
            hasCustomBlueprintBlocks()
              ? '<button type="button" class="bp-reset-btn" id="bpResetBtn">Repor padrão</button>'
              : '<span class="field-hint">Liga só o necessário para poupar tokens</span>'
          }
        </div>

        <div class="bp-core-banner">
          <div class="bp-core-copy">
            <div class="bp-mod-title-row">
              <strong>${escapeHtml(bp.core.name)}</strong>
              <span class="bp-code-tag">Sempre ativo</span>
              ${bp.core.code ? `<span class="bp-code-tag">${escapeHtml(bp.core.code)}</span>` : ""}
            </div>
            <small>${escapeHtml(bp.core.shortDesc)}</small>
          </div>
          <div class="bp-mod-actions">
            <span class="bp-tok-chip">~${coreTokens}</span>
            <button type="button" class="card-icon-btn" data-bp-edit="core" title="Editar Núcleo Universal" aria-label="Editar Núcleo Universal">
              <svg class="icon"><use href="#i-edit"></use></svg>
            </button>
          </div>
        </div>

        <div class="bp-mods-list">${modulesListHtml}</div>
      </section>
    </div>

    <aside class="bp-preview-col">
      <div class="bp-preview-card">
        <div class="bp-preview-top">
          <div class="seg-control bp-preview-tabs" role="tablist" aria-label="Formato de saída">
            <button type="button" role="tab" class="seg-btn${sel.previewTab === "kickoff" ? " active" : ""}" data-bp-tab="kickoff">Prompt Kickoff</button>
            <button type="button" role="tab" class="seg-btn${sel.previewTab === "agents" ? " active" : ""}" data-bp-tab="agents">AGENTS.md</button>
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
          <button type="button" class="btn btn-outline btn-sm" id="bpDownloadBootstrapBtn" title="Descarrega script Python que cria pasta, AGENTS.md, PROJECT_STATE.md, tokens.css e manage.py">
            <svg class="icon"><use href="#i-download"></use></svg>
            <span>Bootstrap (.py)</span>
          </button>
        </div>

        <p class="bp-workflow-tip">
          <strong>Fluxo económico:</strong> corre o <code>Bootstrap (.py)</code> para largar <code>AGENTS.md</code>, <code>PROJECT_STATE.md</code> e <code>tokens.css</code> no disco e cola o <em>Prompt Kickoff</em> no 1.º turno.
        </p>
      </div>
    </aside>
  `;

  root.appendChild(wrap);

  const nameInput = wrap.querySelector("#bpProjectName");
  const goalInput = wrap.querySelector("#bpProjectGoal");
  const toolSelect = wrap.querySelector("#bpTargetTool");
  const outputEl = wrap.querySelector("#bpPreviewOutput");
  const budgetPill = wrap.querySelector("#bpBudgetPill");
  const linesMeta = wrap.querySelector("#bpLinesMeta");
  const primaryBtn = wrap.querySelector("#bpPrimaryActionBtn");
  const copyOnlyBtn = wrap.querySelector("#bpCopyOnlyBtn");
  const downloadBtn = wrap.querySelector("#bpDownloadBootstrapBtn");

  const getCurrentCompiled = () => {
    const curSel = getBlueprintState().selection;
    return curSel.previewTab === "agents"
      ? compileAgentsMd(curSel)
      : compileKickoffPrompt(curSel);
  };

  const syncPreviewUi = () => {
    const curSel = getBlueprintState().selection;
    const text = getCurrentCompiled();
    const tokens = estimateTokens(text);
    const budget = getTokenBudgetMeta(tokens);
    const lines = text.split("\n").length;

    outputEl.textContent = text;
    budgetPill.className = `bp-budget-pill is-${budget.level}`;
    budgetPill.textContent = `~${tokens} tokens · ${budget.label}`;
    linesMeta.textContent = `${lines} linhas`;

    const chosenTool = tools.find((t) => t.id === (toolSelect.value || ""));
    if (curSel.previewTab === "agents") {
      primaryBtn.innerHTML = '<svg class="icon"><use href="#i-copy"></use></svg><span>Copiar AGENTS.md</span>';
    } else if (chosenTool) {
      primaryBtn.innerHTML = `${renderToolMiniLogo(chosenTool, 14, { framed: true })}<span>Copiar + ${escapeHtml(chosenTool.name)}</span><svg class="icon"><use href="#i-arrow-up-right"></use></svg>`;
      bindLogoFallbacks(primaryBtn);
    } else {
      primaryBtn.innerHTML = '<svg class="icon"><use href="#i-copy"></use></svg><span>Copiar Kickoff</span>';
    }
  };

  nameInput.addEventListener("input", () => {
    updateBlueprintMeta({ projectName: nameInput.value }, { silent: true });
    syncPreviewUi();
  });

  goalInput.addEventListener("input", () => {
    updateBlueprintMeta({ projectGoal: goalInput.value }, { silent: true });
    syncPreviewUi();
  });

  toolSelect.addEventListener("change", () => {
    updateBlueprintMeta({ targetToolId: toolSelect.value }, { silent: true });
    syncPreviewUi();
  });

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

  wrap.querySelectorAll("[data-bp-toggle-mod]").forEach((cb) => {
    cb.addEventListener("change", () => toggleBlueprintModule(cb.dataset.bpToggleMod));
  });

  wrap.querySelectorAll("[data-bp-copy-mod]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const mod = getBlueprintState().modules.find((m) => m.id === btn.dataset.bpCopyMod);
      if (!mod) return;
      await handlers.onCopyText(
        compileSingleModulePrompt(mod),
        `Módulo "${mod.name}" copiado (~${estimateTokens(mod.content)} tok).`
      );
    });
  });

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

  wrap.querySelectorAll("[data-bp-tab]").forEach((tabBtn) => {
    tabBtn.addEventListener("click", () => {
      updateBlueprintMeta({ previewTab: tabBtn.dataset.bpTab }, { silent: true });
      wrap.querySelectorAll("[data-bp-tab]").forEach((b) => {
        b.classList.toggle("active", b === tabBtn);
      });
      syncPreviewUi();
    });
  });

  primaryBtn.addEventListener("click", async () => {
    const curSel = getBlueprintState().selection;
    const text = getCurrentCompiled();
    const chosenTool = tools.find((t) => t.id === (toolSelect.value || ""));
    if (curSel.previewTab === "agents" || !chosenTool) {
      await handlers.onCopyText(
        text,
        curSel.previewTab === "agents" ? "AGENTS.md copiado." : "Prompt Kickoff copiado."
      );
    } else {
      await handlers.onCopyAndOpen(text, chosenTool);
    }
  });

  copyOnlyBtn.addEventListener("click", async () => {
    const curSel = getBlueprintState().selection;
    await handlers.onCopyText(
      getCurrentCompiled(),
      curSel.previewTab === "agents" ? "AGENTS.md copiado." : "Prompt Kickoff copiado."
    );
  });

  downloadBtn.addEventListener("click", () => {
    const { filename, content } = generateBootstrapPython(getBlueprintState().selection);
    handlers.onDownloadFile(filename, content);
  });

  const resetBtn = wrap.querySelector("#bpResetBtn");
  if (resetBtn) {
    resetBtn.addEventListener("click", () => {
      if (resetBtn.dataset.confirming === "1") {
        clearTimeout(resetConfirmTimer);
        resetBlueprintToDefaults();
        handlers.onToast("Blueprint reposta para os valores padrão.");
        return;
      }
      resetBtn.dataset.confirming = "1";
      resetBtn.textContent = "Confirmar reposição?";
      resetBtn.classList.add("is-confirming");
      resetConfirmTimer = setTimeout(() => {
        resetBtn.dataset.confirming = "0";
        resetBtn.textContent = "Repor padrão";
        resetBtn.classList.remove("is-confirming");
      }, 2800);
    });
  }

  syncPreviewUi();
}
