/**
 * AI Lab Stage (v4.10 — Fidelidade Desktop em Duelo & Palco):
 * - Palco Interativo Fullscreen ("Testar & Avaliar") com saída animada (.is-closing),
 *   navegação direta "‹ Anterior / Seguinte ›" (Alt+← / Alt+→) preservando Modo Cego, gaveta e viewport,
 *   focus trap + restauro de foco, evento "ailab:stage-closed" para suspender re-render da Arena em background,
 *   spinner animado no Auto-Runner D3 e zero handlers/estilos inline.
 * - Duelo Split-Screen 50/50 ("Comparar 2 Lado a Lado") com destaque no painel ativo em avaliação
 *   e atualização cirúrgica das pontuações sem recarregar os iframes.
 */

import {
  getLabState,
  getArenaConnectionInfo,
  getLocalArtifact,
  getRunForSlot,
  getBlindDisplayMap,
  toggleBlindMode,
  upsertLabRun,
  saveLocalArtifact,
  runDesafio3Tests,
  computeDesafio3SuggestedScores,
  computeRunMetrics,
  buildArenaSessions,
  formatBytesCompact,
  resolveArtifactPreviewUrl,
  resolveArtifactRawText,
  getArtifactExternalUrl,
  getModelPlatformForEffort,
  updateLabUi,
} from "../ailab.js";
import { installFocusTrap, releaseFocusTrap } from "../modals.js";
import { escapeHtml, sanitizeCssColor } from "../utils.js";

const STAGE_ID = "ailabFullscreenStage";
const STAGE_DESKTOP_MIN_W = 1440;
let stageCloseTimer = null;
let activeStageKeyHandler = null;
let activeStageResizeObserver = null;

function detachStageKeyHandler() {
  if (activeStageKeyHandler) {
    window.removeEventListener("keydown", activeStageKeyHandler);
    activeStageKeyHandler = null;
  }
}

function detachStageResizeObserver() {
  if (activeStageResizeObserver) {
    activeStageResizeObserver.disconnect();
    activeStageResizeObserver = null;
  }
}

/**
 * Mantém a largura lógica original (Desktop 1440px / 1920px, Tablet 900px ou Mobile 410px)
 * escalando suavemente o iframe ao espaço disponível sem disparar media queries de telemóvel
 * nem recarregar o HTML. Em jogos Canvas 16:9 (Desafio 2), trava o rácio 16:9 centrado.
 */
function applyScaledViewport(wrapEl, iframeEl, { targetWidth = 0, lockAspect16x9 = false } = {}) {
  if (!wrapEl || !iframeEl) return { scale: 1, width: 0, height: 0 };
  const rect = wrapEl.getBoundingClientRect();
  const cw = rect.width || wrapEl.clientWidth;
  const ch = rect.height || wrapEl.clientHeight;
  if (!cw || !ch) return { scale: 1, width: 0, height: 0 };

  if (!targetWidth || cw >= targetWidth) {
    wrapEl.classList.remove("is-scaled", "is-aspect-locked");
    iframeEl.style.width = "";
    iframeEl.style.height = "";
    iframeEl.style.transform = "";
    iframeEl.style.left = "";
    iframeEl.style.top = "";
    return { scale: 1, width: Math.round(cw), height: Math.round(ch) };
  }

  if (lockAspect16x9) {
    const virtualH = Math.round((targetWidth * 9) / 16);
    const scale = Math.min(cw / targetWidth, ch / virtualH);
    const renderedW = targetWidth * scale;
    const renderedH = virtualH * scale;
    const left = Math.max(0, Math.floor((cw - renderedW) / 2));
    const top = Math.max(0, Math.floor((ch - renderedH) / 2));
    wrapEl.classList.add("is-scaled", "is-aspect-locked");
    iframeEl.style.width = `${targetWidth}px`;
    iframeEl.style.height = `${virtualH}px`;
    iframeEl.style.left = `${left}px`;
    iframeEl.style.top = `${top}px`;
    iframeEl.style.transform = `scale(${scale.toFixed(4)})`;
    return { scale, width: targetWidth, height: virtualH };
  }

  const scale = cw / targetWidth;
  const virtualH = Math.max(640, Math.ceil(ch / scale));
  wrapEl.classList.add("is-scaled");
  wrapEl.classList.remove("is-aspect-locked");
  iframeEl.style.width = `${targetWidth}px`;
  iframeEl.style.height = `${virtualH}px`;
  iframeEl.style.left = "0px";
  iframeEl.style.top = "0px";
  iframeEl.style.transform = `scale(${scale.toFixed(4)})`;
  return { scale, width: targetWidth, height: virtualH };
}

function bindInlineImgFallbacks(root) {
  if (!root) return;
  root.querySelectorAll("img[data-hide-on-error]").forEach((img) => {
    if (img.dataset.errBound === "1") return;
    img.dataset.errBound = "1";
    img.addEventListener("error", () => {
      img.style.display = "none";
    });
  });
}

export function isArenaStageOpen() {
  const el = document.getElementById(STAGE_ID);
  return Boolean(el && !el.classList.contains("is-closing"));
}

export function closeArenaStage({ immediate = false, silent = false } = {}) {
  const existing = document.getElementById(STAGE_ID);
  if (!existing) return null;
  if (stageCloseTimer) {
    clearTimeout(stageCloseTimer);
    stageCloseTimer = null;
  }
  detachStageKeyHandler();
  detachStageResizeObserver();

  const finishClose = () => {
    const prevFocus = releaseFocusTrap(existing, { restore: !silent });
    existing.remove();
    document.body.classList.remove("lab-stage-open");
    if (!silent) {
      window.dispatchEvent(new CustomEvent("ailab:stage-closed"));
    }
    return prevFocus;
  };

  if (immediate || existing.classList.contains("is-closing")) {
    return finishClose();
  }
  existing.classList.add("is-closing");
  stageCloseTimer = setTimeout(() => {
    stageCloseTimer = null;
    finishClose();
  }, 165);
  return null;
}

function getEffortLabel(levels, id) {
  return levels.find((e) => e.id === id)?.label || id;
}

function renderEffortBars(effortId) {
  const level = effortId === "low" ? 1 : effortId === "medium" ? 2 : effortId === "high" ? 3 : 4;
  return `<span class="lab-signal-bars lv-${level}" aria-hidden="true"><i></i><i></i><i></i><i></i></span>`;
}

function getDisplayModelName(model, blindMap, blindMode) {
  if (blindMode) return blindMap.get(model.id)?.label || "Candidato ?";
  return model.name;
}

function renderModelBrandBadge(model, blindMap, blindMode) {
  if (blindMode) {
    const alias = blindMap.get(model.id) || { label: "Candidato ?", color: "#64748b" };
    return `
      <span class="lab-stage-model-badge is-blind">
        <span class="lab-model-dot" style="background:${alias.color}"></span>
        <strong>${escapeHtml(alias.label)}</strong>
      </span>
    `;
  }
  const color = sanitizeCssColor(model.color, "#38bdf8");
  const logoHtml = model.logo
    ? `<img class="lab-inline-logo" src="${escapeHtml(model.logo)}" alt="" data-hide-on-error="1" />`
    : `<span class="lab-model-dot" style="background:${color}"></span>`;
  return `
    <span class="lab-stage-model-badge">
      ${logoHtml}
      <strong>${escapeHtml(model.name)}</strong>
    </span>
  `;
}

function syncBlindButtonDom(btn, blindMode) {
  if (!btn) return;
  btn.classList.toggle("is-blind-active", blindMode);
  const useEl = btn.querySelector("use");
  if (useEl) useEl.setAttribute("href", blindMode ? "#i-eye" : "#i-eye-off");
  const spanEl = btn.querySelector("span");
  if (spanEl) spanEl.textContent = blindMode ? "Revelar" : "Modo Cego";
}

function mountRatingDrawer(drawerEl, { challenge, model, effortId, onSaved, onCloseDrawer, onToast }) {
  const lab = getLabState();
  const existingRun = getRunForSlot(model.id, challenge.id, effortId);
  const blindMap = getBlindDisplayMap();
  const blindMode = lab.ui.blindMode;

  const initialPlatform = existingRun?.platformId || getModelPlatformForEffort(model, effortId) || lab.platforms[0]?.id || "gemini-web";
  const platOpts = lab.platforms
    .map(
      (p) =>
        `<option value="${escapeHtml(p.id)}" ${p.id === initialPlatform ? "selected" : ""}>${escapeHtml(p.name)}</option>`
    )
    .join("");

  const effLabel = getEffortLabel(lab.effortLevels, effortId);
  const displayName = getDisplayModelName(model, blindMap, blindMode);
  const slotArtifact = getLocalArtifact(challenge.id, model.id, effortId);
  const d3Suggestion =
    challenge.id === "d3-forensics"
      ? computeDesafio3SuggestedScores(slotArtifact?.d3Result || null)
      : null;
  const useD3Prefill = Boolean(!existingRun && d3Suggestion);

  drawerEl.innerHTML = `
    <div class="lab-stage-drawer-head">
      <div>
        <div class="lab-stage-drawer-kicker">${escapeHtml(challenge.code)} · ${escapeHtml(effLabel)}</div>
        <h3 data-blind-drawer-title="${escapeHtml(model.id)}">Avaliar ${escapeHtml(displayName)}</h3>
      </div>
      <div class="lab-stage-drawer-score-row">
        <strong class="lab-stage-live-score" id="stageLiveScore">35 / 50 (70%)</strong>
        ${
          onCloseDrawer
            ? '<button type="button" class="icon-btn-xs" id="drawerCloseInlineBtn" title="Fechar gaveta" aria-label="Fechar gaveta">×</button>'
            : ""
        }
      </div>
    </div>

    <form class="lab-stage-form" id="stageRateForm">
      <div class="field">
        <label for="stagePlatformSel">Plataforma</label>
        <select id="stagePlatformSel" name="platformId">${platOpts}</select>
      </div>

      ${
        d3Suggestion
          ? `<div class="lab-d3-suggest-bar is-compact">
               <span><strong>D3 ${d3Suggestion.passed}/${d3Suggestion.total}</strong> · ${useD3Prefill ? "pré-preenchido" : "testes prontos"}</span>
               <button type="button" class="btn btn-outline btn-xs" id="stageApplyD3SuggestBtn">Aplicar sugestão</button>
             </div>`
          : ""
      }
      <div class="lab-sliders-stack" id="stageSliders">
        ${challenge.categories
          .map((cat) => {
            const val = existingRun
              ? Number(existingRun.scores?.[cat.id] ?? 7)
              : useD3Prefill
                ? Number(d3Suggestion.scores?.[cat.id] ?? 7)
                : 7;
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
          .join("")}
      </div>

      <div class="lab-toggles-inline">
        <label class="select-toggle">
          <input type="checkbox" name="firstTryOk" ${existingRun ? (existingRun.firstTryOk ? "checked" : "") : useD3Prefill ? (d3Suggestion.firstTryOk ? "checked" : "") : "checked"} />
          <span>À 1.ª sem erros</span>
        </label>
        <label class="select-toggle">
          <input type="checkbox" name="isOfficial" ${existingRun ? (existingRun.isOfficial ? "checked" : "") : "checked"} />
          <span>Oficial no Ranking</span>
        </label>
      </div>

      <div class="field">
        <label for="stageNotesInp">Notas</label>
        <textarea id="stageNotesInp" name="notes" rows="2" placeholder="Pontos fortes, bugs ou impressões...">${escapeHtml(existingRun?.notes || (useD3Prefill ? d3Suggestion.note : ""))}</textarea>
      </div>

      <button type="submit" class="btn btn-primary btn-sm btn-full">
        <svg class="icon"><use href="#i-check"></use></svg>
        <span>${existingRun ? "Atualizar Avaliação" : "Guardar Avaliação"}</span>
      </button>
    </form>
  `;

  drawerEl.querySelector("#drawerCloseInlineBtn")?.addEventListener("click", () => onCloseDrawer());

  const form = drawerEl.querySelector("#stageRateForm");
  form.querySelector("#stageApplyD3SuggestBtn")?.addEventListener("click", () => {
    if (!d3Suggestion) return;
    form.querySelectorAll("input[type='range']").forEach((inp) => {
      const v = d3Suggestion.scores?.[inp.dataset.catId];
      if (typeof v === "number") inp.value = String(v);
    });
    const ft = form.querySelector('input[name="firstTryOk"]');
    if (ft) ft.checked = Boolean(d3Suggestion.firstTryOk);
    const nt = form.querySelector("#stageNotesInp");
    if (nt) nt.value = d3Suggestion.note;
    syncTotal();
    onToast?.(`Sugestão aplicada (${d3Suggestion.passed}/${d3Suggestion.total} testes).`);
  });
  const liveScoreEl = drawerEl.querySelector("#stageLiveScore");

  const syncTotal = () => {
    let sum = 0;
    let count = 0;
    form.querySelectorAll("input[type='range']").forEach((inp) => {
      const v = Number(inp.value) || 0;
      sum += v;
      count += 1;
      inp.style.setProperty("--range-pct", `${v * 10}%`);
      const badge = form.querySelector(`[data-val-for="${inp.dataset.catId}"]`);
      if (badge) badge.textContent = `${Number.isInteger(v) ? v : v.toFixed(1)} / 10`;
    });
    const max = count * 10 || 50;
    const pct = Math.round((sum / max) * 1000) / 10;
    liveScoreEl.textContent = `${Number.isInteger(sum) ? sum : sum.toFixed(1)} / ${max} (${pct}%)`;
  };

  form.querySelectorAll("input[type='range']").forEach((inp) => inp.addEventListener("input", syncTotal));
  syncTotal();

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const scores = {};
    form.querySelectorAll("input[type='range']").forEach((inp) => {
      scores[inp.dataset.catId] = Number(inp.value) || 0;
    });
    const curState = getLabState();
    const curName = getDisplayModelName(model, getBlindDisplayMap(), curState.ui.blindMode);
    try {
      const saved = upsertLabRun({
        id: existingRun?.id,
        modelId: model.id,
        challengeId: challenge.id,
        platformId: String(fd.get("platformId")),
        effort: effortId,
        firstTryOk: fd.get("firstTryOk") === "on",
        isOfficial: fd.get("isOfficial") === "on",
        scores,
        notes: String(fd.get("notes") || "").trim(),
        createdAt: existingRun?.createdAt || new Date().toISOString(),
      });
      onToast(`Avaliação de ${curName} (${effLabel}) guardada!`);
      if (onSaved) onSaved(saved);
    } catch (err) {
      onToast(err.message || "Erro ao guardar avaliação.", "error");
    }
  });
}

function renderD3StageContent(paneEl, { model, effortId, artifact, onToast }) {
  const conn = getArenaConnectionInfo();
  const d3Res = artifact?.d3Result || null;
  const extUrl = getArtifactExternalUrl("d3-forensics", model.id, effortId);

  const checksHtml = d3Res?.checks?.length
    ? `
      <div class="lab-d3-checks-grid">
        ${d3Res.checks
          .map(
            (c) => `
          <div class="lab-d3-check-card ${c.passed ? "is-pass" : "is-fail"}">
            <div class="lab-d3-check-head">
              <svg class="icon"><use href="${c.passed ? "#i-check-circle" : "#i-alert-circle"}"></use></svg>
              <strong>${escapeHtml(c.label)}</strong>
            </div>
            <small>${escapeHtml(c.detail || "")}</small>
          </div>`
          )
          .join("")}
      </div>
    `
    : `<div class="lab-d3-placeholder">
         ${
           conn.canRunD3
             ? 'Clica em <strong>"Correr 8 Testes Forensics"</strong> para extrair o projeto quebrado para <code>/tmp</code>, aplicar o <code>fix_forensics.py</code> deste modelo (2x para testar idempotência) e validar os 8 bugs automaticamente.'
             : 'Para correr os 8 testes Python automaticamente a partir do GitHub Pages, ativa a Ponte Local uma vez no CachyOS com <code>python3 manage.py install-bridge</code>.'
         }
       </div>`;

  paneEl.innerHTML = `
    <div class="lab-d3-stage-wrap">
      <div class="lab-d3-stage-bar">
        <div class="lab-d3-summary">
          <strong>${escapeHtml(artifact?.filename || "fix_forensics.py")}</strong>
          <span>${formatBytesCompact(artifact?.bytes || 0)}${artifact?.lines ? ` · ${artifact.lines} linhas` : ""}</span>
          ${
            d3Res
              ? `<span class="lab-d3-score-badge ${d3Res.passedCount >= 7 ? "is-high" : d3Res.passedCount >= 4 ? "is-mid" : "is-low"}">
                   ${d3Res.passedCount} / ${d3Res.totalCount} passaram · ${d3Res.idempotent ? "Idempotente ✓" : "Não idempotente"}
                 </span>`
              : ""
          }
        </div>
        <button type="button" class="btn btn-primary btn-sm" id="stageRunD3Btn" ${conn.canRunD3 ? "" : "disabled"}>
          <svg class="icon"><use href="#i-play"></use></svg>
          <span>Correr 8 Testes Forensics</span>
        </button>
      </div>

      ${checksHtml}

      ${
        d3Res?.stderr
          ? `<details class="lab-details-box"><summary>Stderr / Avisos do script</summary><pre class="lab-prompt-pre">${escapeHtml(d3Res.stderr)}</pre></details>`
          : ""
      }

      <div class="lab-d3-code-box">
        <div class="lab-d3-code-head">
          <span>Código do Script (${escapeHtml(artifact?.filename || "fix_forensics.py")})</span>
          ${extUrl ? `<a class="bp-mini-link" href="${escapeHtml(extUrl)}" target="_blank" rel="noopener noreferrer">Abrir bruto ↗</a>` : ""}
        </div>
        <pre class="lab-d3-code-pre" id="stageD3CodePre">A carregar código...</pre>
      </div>
    </div>
  `;

  resolveArtifactRawText("d3-forensics", model.id, effortId)
    .then((txt) => {
      const pre = paneEl.querySelector("#stageD3CodePre");
      if (pre) pre.textContent = txt || "Ficheiro vazio.";
    })
    .catch(() => {});

  const runBtn = paneEl.querySelector("#stageRunD3Btn");
  runBtn?.addEventListener("click", async () => {
    runBtn.disabled = true;
    runBtn.innerHTML = '<svg class="icon is-spinning"><use href="#i-refresh"></use></svg><span>A executar testes...</span>';
    try {
      const res = await runDesafio3Tests(model.id, effortId);
      const refreshedArt = getLocalArtifact("d3-forensics", model.id, effortId);
      onToast(`Forensics concluído: ${res.passedCount}/${res.totalCount} testes passaram!`);
      renderD3StageContent(paneEl, { model, effortId, artifact: refreshedArt, onToast });
    } catch (err) {
      onToast(err.message || "Falha ao executar testes.", "error");
      runBtn.disabled = false;
      runBtn.innerHTML = '<svg class="icon"><use href="#i-play"></use></svg><span>Correr 8 Testes Forensics</span>';
    }
  });
}

/* ==================== SINGLE INTERACTIVE STAGE (TESTAR & AVALIAR) ==================== */
export function openArenaStageModal({
  challengeId,
  modelId,
  effortId,
  onToast,
  preserveState = null,
}) {
  const carriedPrevFocus =
    preserveState?.previousFocus ||
    closeArenaStage({ immediate: true, silent: true }) ||
    (document.activeElement instanceof HTMLElement ? document.activeElement : null);

  if (preserveState) {
    closeArenaStage({ immediate: true, silent: true });
  }

  const lab = getLabState();
  const challenge = lab.challenges.find((c) => c.id === challengeId);
  const model = lab.models.find((m) => m.id === modelId);
  const artifact = getLocalArtifact(challengeId, modelId, effortId);
  if (!challenge || !model || !artifact?.exists) {
    onToast("Ficheiro não encontrado para pré-visualização.", "warn");
    return;
  }

  let viewport = preserveState?.viewport || "desktop";
  let drawerOpen = preserveState?.drawerOpen !== undefined ? preserveState.drawerOpen : true;

  let populatedSlots = buildArenaSessions(challengeId, {
    providerFilter: lab.ui.arenaProviderFilter,
    effortFilter: lab.ui.arenaEffortFilter,
  }).filter((s) => s.artifact?.exists);
  let currentIdx = populatedSlots.findIndex(
    (s) => s.model.id === modelId && s.effort.id === effortId
  );
  if (currentIdx < 0) {
    populatedSlots = buildArenaSessions(challengeId).filter((s) => s.artifact?.exists);
    currentIdx = populatedSlots.findIndex(
      (s) => s.model.id === modelId && s.effort.id === effortId
    );
  }
  const hasMultipleSlots = populatedSlots.length > 1 && currentIdx >= 0;

  const effLabel = getEffortLabel(lab.effortLevels, effortId);
  const isD3 = challenge.id === "d3-forensics" || artifact.kind === "python";
  const extUrl = getArtifactExternalUrl(challengeId, modelId, effortId);

  const overlay = document.createElement("div");
  overlay.id = STAGE_ID;
  overlay.className = "lab-stage-backdrop";
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");

  const blindModeInit = lab.ui.blindMode;
  const blindMapInit = getBlindDisplayMap();

  const navGroupHtml = hasMultipleSlots
    ? `<div class="lab-stage-nav-group" role="group" aria-label="Navegar entre builds deste desafio">
         <button type="button" class="icon-btn" id="stagePrevBtn" title="Build anterior (Alt+←)" aria-label="Build anterior">
           <svg class="icon icon-flip"><use href="#i-chevron-right"></use></svg>
         </button>
         <span class="lab-stage-nav-counter" title="Posição neste desafio">${currentIdx + 1} / ${populatedSlots.length}</span>
         <button type="button" class="icon-btn" id="stageNextBtn" title="Build seguinte (Alt+→)" aria-label="Build seguinte">
           <svg class="icon"><use href="#i-chevron-right"></use></svg>
         </button>
       </div>`
    : "";

  overlay.innerHTML = `
    <div class="lab-stage-shell">
      <header class="lab-stage-topbar">
        <div class="lab-stage-title-group">
          ${navGroupHtml}
          <span data-blind-badge-slot="main">${renderModelBrandBadge(model, blindMapInit, blindModeInit)}</span>
          <span class="lab-tag-chip is-effort">${renderEffortBars(effortId)} ${escapeHtml(effLabel)}</span>
          <span class="lab-tag-chip">${escapeHtml(challenge.code)} · ${escapeHtml(challenge.shortName)}</span>
          <span class="lab-stage-meta-pill">${formatBytesCompact(artifact.bytes)}${artifact.lines !== null && artifact.lines !== undefined ? ` · ${artifact.lines} ln` : ""}</span>
        </div>

        <div class="lab-stage-controls">
          ${
            !isD3
              ? `<span class="lab-scale-badge hidden" id="stageScaleBadge" title="Largura lógica preservada e escala visual"></span>
                 <div class="seg-control lab-vp-seg" role="group" aria-label="Tamanho do ecrã">
                   <button type="button" class="seg-btn${viewport === "desktop" ? " active" : ""}" data-vp="desktop" title="Desktop original (mín. 1440px)"><svg class="icon"><use href="#i-monitor"></use></svg></button>
                   <button type="button" class="seg-btn${viewport === "tablet" ? " active" : ""}" data-vp="tablet" title="Tablet (900px)"><svg class="icon"><use href="#i-tablet"></use></svg></button>
                   <button type="button" class="seg-btn${viewport === "mobile" ? " active" : ""}" data-vp="mobile" title="Telemóvel (410px)"><svg class="icon"><use href="#i-smartphone"></use></svg></button>
                 </div>
                 <button type="button" class="icon-btn" id="stageReloadBtn" title="Recarregar preview"><svg class="icon"><use href="#i-refresh"></use></svg></button>
                 <button type="button" class="icon-btn" id="stageOpenTabBtn" title="Abrir em separador novo"><svg class="icon"><use href="#i-arrow-up-right"></use></svg></button>`
              : ""
          }
          <button type="button" class="btn btn-secondary btn-xs${blindModeInit ? " is-blind-active" : ""}" id="stageBlindBtn" title="Alternar Modo Cego (sem reiniciar preview)">
            <svg class="icon"><use href="${blindModeInit ? "#i-eye" : "#i-eye-off"}"></use></svg>
            <span>${blindModeInit ? "Revelar" : "Modo Cego"}</span>
          </button>
          <button type="button" class="btn btn-secondary btn-xs" id="stageToggleDrawerBtn">
            <svg class="icon"><use href="#i-sliders"></use></svg>
            <span>${drawerOpen ? "Esconder Notas" : "Avaliar (0–10)"}</span>
          </button>
          <button type="button" class="icon-btn" id="stageDeleteArtBtn" title="Apagar ficheiro deste slot (2 cliques)">
            <svg class="icon"><use href="#i-trash"></use></svg>
          </button>
          <button type="button" class="icon-btn" id="stageCloseBtn" aria-label="Fechar palco">
            <svg class="icon"><use href="#i-close"></use></svg>
          </button>
        </div>
      </header>

      <div class="lab-stage-body${drawerOpen ? "" : " drawer-hidden"}">
        <div class="lab-stage-viewport-wrap vp-${viewport}" id="stageMainPane">
          ${
            isD3
              ? ""
              : `<iframe
                   id="stageLiveIframe"
                   class="lab-stage-iframe"
                   sandbox="allow-scripts allow-same-origin allow-downloads allow-forms allow-pointer-lock"
                   title="Preview ao vivo"
                 ></iframe>`
          }
        </div>
        <aside class="lab-stage-drawer${drawerOpen ? "" : " hidden"}" id="stageRatingDrawer"></aside>
      </div>
    </div>
  `;

  bindInlineImgFallbacks(overlay);

  const mainPane = overlay.querySelector("#stageMainPane");
  const drawerEl = overlay.querySelector("#stageRatingDrawer");

  const loadIframe = async (forceFresh = false) => {
    const ifr = overlay.querySelector("#stageLiveIframe");
    if (!ifr) return;
    try {
      const src = await resolveArtifactPreviewUrl(challengeId, modelId, effortId, { forceFresh });
      if (src && ifr.isConnected) ifr.src = src;
    } catch (err) {
      onToast(err.message || "Erro ao carregar preview.", "error");
    }
  };

  const navigateBy = (delta) => {
    if (!hasMultipleSlots) return;
    const nextIdx = (currentIdx + delta + populatedSlots.length) % populatedSlots.length;
    const next = populatedSlots[nextIdx];
    openArenaStageModal({
      challengeId,
      modelId: next.model.id,
      effortId: next.effort.id,
      onToast,
      preserveState: {
        viewport,
        drawerOpen,
        previousFocus: carriedPrevFocus,
      },
    });
  };

  // Atualiza apenas badges, título da gaveta e botão — nunca recarrega o iframe nem limpa os sliders!
  const syncBlindDom = () => {
    const blindMode = getLabState().ui.blindMode;
    const blindMap = getBlindDisplayMap();
    const badgeSlot = overlay.querySelector('[data-blind-badge-slot="main"]');
    if (badgeSlot) {
      badgeSlot.innerHTML = renderModelBrandBadge(model, blindMap, blindMode);
      bindInlineImgFallbacks(badgeSlot);
    }
    const titleEl = drawerEl.querySelector("[data-blind-drawer-title]");
    if (titleEl) titleEl.textContent = `Avaliar ${getDisplayModelName(model, blindMap, blindMode)}`;
    syncBlindButtonDom(overlay.querySelector("#stageBlindBtn"), blindMode);
  };

  if (isD3) {
    renderD3StageContent(mainPane, { model, effortId, artifact, onToast });
  } else {
    loadIframe(false);
  }
  mountRatingDrawer(drawerEl, { challenge, model, effortId, onToast });

  overlay.querySelector("#stagePrevBtn")?.addEventListener("click", () => navigateBy(-1));
  overlay.querySelector("#stageNextBtn")?.addEventListener("click", () => navigateBy(1));

  if (hasMultipleSlots) {
    activeStageKeyHandler = (e) => {
      if (!isArenaStageOpen() || !e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        navigateBy(-1);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        navigateBy(1);
      }
    };
    window.addEventListener("keydown", activeStageKeyHandler);
  }

  overlay.querySelector("#stageCloseBtn").addEventListener("click", () => closeArenaStage());
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) closeArenaStage();
  });

  overlay.querySelector("#stageBlindBtn").addEventListener("click", () => {
    toggleBlindMode();
    syncBlindDom();
  });

  const stageIframe = overlay.querySelector("#stageLiveIframe");
  const stageScaleBadge = overlay.querySelector("#stageScaleBadge");
  const isGameStage = challenge.id === "d2-physics-game";

  const syncStageViewportScale = () => {
    if (isD3 || !stageIframe) return;
    const targetW =
      viewport === "desktop" ? STAGE_DESKTOP_MIN_W : viewport === "tablet" ? 900 : 410;
    const lock16x9 = isGameStage && viewport === "desktop";
    const info = applyScaledViewport(mainPane, stageIframe, {
      targetWidth: targetW,
      lockAspect16x9: lock16x9,
    });
    if (stageScaleBadge) {
      if (info.scale < 0.995) {
        stageScaleBadge.textContent = `${info.width}px · ${Math.round(info.scale * 100)}%`;
        stageScaleBadge.classList.remove("hidden");
      } else {
        stageScaleBadge.textContent = "";
        stageScaleBadge.classList.add("hidden");
      }
    }
  };

  overlay.querySelector("#stageToggleDrawerBtn").addEventListener("click", () => {
    drawerOpen = !drawerOpen;
    overlay.querySelector(".lab-stage-body").classList.toggle("drawer-hidden", !drawerOpen);
    drawerEl.classList.toggle("hidden", !drawerOpen);
    overlay.querySelector("#stageToggleDrawerBtn span").textContent = drawerOpen
      ? "Esconder Notas"
      : "Avaliar (0–10)";
    requestAnimationFrame(syncStageViewportScale);
  });

  overlay.querySelector("#stageReloadBtn")?.addEventListener("click", () => loadIframe(true));
  overlay.querySelector("#stageOpenTabBtn")?.addEventListener("click", async () => {
    const targetUrl = extUrl || (await resolveArtifactPreviewUrl(challengeId, modelId, effortId));
    if (targetUrl) window.open(targetUrl, "_blank", "noopener,noreferrer");
  });

  overlay.querySelectorAll("[data-vp]").forEach((btn) => {
    btn.addEventListener("click", () => {
      viewport = btn.dataset.vp;
      overlay.querySelectorAll("[data-vp]").forEach((b) => b.classList.toggle("active", b === btn));
      mainPane.className = `lab-stage-viewport-wrap vp-${viewport}`;
      requestAnimationFrame(syncStageViewportScale);
    });
  });

  const delBtn = overlay.querySelector("#stageDeleteArtBtn");
  delBtn?.addEventListener("click", async () => {
    if (delBtn.dataset.confirming === "1") {
      try {
        await saveLocalArtifact({ mode: "delete", challengeId, modelId, effortId });
        onToast("Ficheiro removido do slot.");
        closeArenaStage();
      } catch (err) {
        onToast(err.message || "Falha ao remover.", "error");
      }
      return;
    }
    delBtn.dataset.confirming = "1";
    delBtn.classList.add("btn-danger-ghost");
    delBtn.innerHTML = '<svg class="icon"><use href="#i-check"></use></svg>';
    delBtn.title = "Clica novamente para apagar o ficheiro";
    setTimeout(() => {
      if (delBtn.isConnected) {
        delBtn.dataset.confirming = "0";
        delBtn.classList.remove("btn-danger-ghost");
        delBtn.innerHTML = '<svg class="icon"><use href="#i-trash"></use></svg>';
      }
    }, 2500);
  });

  document.body.classList.add("lab-stage-open");
  document.body.appendChild(overlay);
  if (!isD3 && stageIframe) {
    requestAnimationFrame(syncStageViewportScale);
    if (typeof ResizeObserver !== "undefined") {
      activeStageResizeObserver = new ResizeObserver(() => syncStageViewportScale());
      activeStageResizeObserver.observe(mainPane);
    }
  }
  installFocusTrap(overlay, { previousFocus: carriedPrevFocus });
}

/* ==================== SPLIT-SCREEN 50/50 DUEL STAGE ==================== */
export function openArenaDuelModal({ slotA, slotB, onToast }) {
  const prevFocus =
    closeArenaStage({ immediate: true, silent: true }) ||
    (document.activeElement instanceof HTMLElement ? document.activeElement : null);

  const lab = getLabState();
  const resolveSlot = (s) => {
    const challenge = lab.challenges.find((c) => c.id === s.challengeId);
    const model = lab.models.find((m) => m.id === s.modelId);
    const artifact = getLocalArtifact(s.challengeId, s.modelId, s.effortId);
    const run = getRunForSlot(s.modelId, s.challengeId, s.effortId);
    const metrics = run && challenge ? computeRunMetrics(run, challenge) : null;
    return { ...s, challenge, model, artifact, run, metrics };
  };

  const a = resolveSlot(slotA);
  const b = resolveSlot(slotB);
  if (!a.artifact?.exists || !b.artifact?.exists) {
    onToast("Seleciona 2 cartões com ficheiro para o duelo 50/50.", "warn");
    return;
  }

  let activeRateSide = null;
  let duelVpMode = ["desktop-1440", "desktop-1920", "native"].includes(lab.ui.duelViewportMode)
    ? lab.ui.duelViewportMode
    : "desktop-1440";
  const isGameDuel = a.challengeId === "d2-physics-game" || b.challengeId === "d2-physics-game";

  const overlay = document.createElement("div");
  overlay.id = STAGE_ID;
  overlay.className = "lab-stage-backdrop";
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");

  const blindModeInit = lab.ui.blindMode;
  const blindMapInit = getBlindDisplayMap();
  const effA = getEffortLabel(lab.effortLevels, a.effortId);
  const effB = getEffortLabel(lab.effortLevels, b.effortId);

  const scorePillHtml = (sideObj) => {
    const run = getRunForSlot(sideObj.modelId, sideObj.challengeId, sideObj.effortId);
    const met = run ? computeRunMetrics(run, sideObj.challenge) : null;
    return met ? `<span class="lab-score-pill">${met.sum}/50</span>` : "";
  };

  overlay.innerHTML = `
    <div class="lab-stage-shell is-duel">
      <header class="lab-stage-topbar">
        <div class="lab-stage-title-group">
          <span class="bp-code-tag">Duelo 50/50</span>
          <span data-blind-duel="A">${renderModelBrandBadge(a.model, blindMapInit, blindModeInit)}</span>
          <span class="lab-tag-chip is-effort">${escapeHtml(effA)}</span>
          <span class="field-hint">vs</span>
          <span data-blind-duel="B">${renderModelBrandBadge(b.model, blindMapInit, blindModeInit)}</span>
          <span class="lab-tag-chip is-effort">${escapeHtml(effB)}</span>
        </div>

        <div class="lab-stage-controls">
          <span class="lab-scale-badge" id="duelScaleBadge" title="Resolução Desktop mantida dentro de cada painel do duelo"></span>
          <div class="seg-control lab-duel-vp-seg" role="group" aria-label="Formato do HTML no duelo">
            <button type="button" class="seg-btn${duelVpMode === "desktop-1440" ? " active" : ""}" data-duel-vp-mode="desktop-1440" title="Mantém formato Desktop original (1440px) escalado ao painel">1440px</button>
            <button type="button" class="seg-btn${duelVpMode === "desktop-1920" ? " active" : ""}" data-duel-vp-mode="desktop-1920" title="Mantém formato Full HD (1920px) escalado ao painel">1920px</button>
            <button type="button" class="seg-btn${duelVpMode === "native" ? " active" : ""}" data-duel-vp-mode="native" title="Sem escala (largura real do painel 50/50)">1:1</button>
          </div>
          <button type="button" class="btn btn-secondary btn-xs" id="duelReloadBothBtn">
            <svg class="icon"><use href="#i-refresh"></use></svg>
            <span>Recarregar Ambos</span>
          </button>
          <button type="button" class="btn btn-secondary btn-xs${blindModeInit ? " is-blind-active" : ""}" id="duelBlindBtn" title="Alternar Modo Cego (sem reiniciar iframes)">
            <svg class="icon"><use href="${blindModeInit ? "#i-eye" : "#i-eye-off"}"></use></svg>
            <span>${blindModeInit ? "Revelar" : "Modo Cego"}</span>
          </button>
          <button type="button" class="icon-btn" id="duelCloseBtn" aria-label="Fechar duelo">
            <svg class="icon"><use href="#i-close"></use></svg>
          </button>
        </div>
      </header>

      <div class="lab-stage-body drawer-hidden">
        <div class="lab-duel-grid">
          <section class="lab-duel-pane" data-duel-pane="A">
            <div class="lab-duel-pane-bar">
              <div class="lab-duel-pane-ident">
                <span data-blind-duel="A">${renderModelBrandBadge(a.model, blindMapInit, blindModeInit)}</span>
                <span class="lab-tag-chip is-effort">${renderEffortBars(a.effortId)} ${escapeHtml(effA)}</span>
                <span data-duel-score="A">${scorePillHtml(a)}</span>
              </div>
              <div class="lab-duel-pane-actions">
                <button type="button" class="btn btn-primary btn-xs" data-duel-rate="A">Avaliar</button>
                <button type="button" class="icon-btn" data-duel-open-tab="A" title="Abrir em separador novo"><svg class="icon"><use href="#i-arrow-up-right"></use></svg></button>
              </div>
            </div>
            <div class="lab-scaled-viewport" data-duel-vp="A">
              <iframe class="lab-stage-iframe" data-duel-iframe="A" sandbox="allow-scripts allow-same-origin allow-downloads allow-forms allow-pointer-lock" title="Candidato Esquerda"></iframe>
            </div>
          </section>

          <section class="lab-duel-pane" data-duel-pane="B">
            <div class="lab-duel-pane-bar">
              <div class="lab-duel-pane-ident">
                <span data-blind-duel="B">${renderModelBrandBadge(b.model, blindMapInit, blindModeInit)}</span>
                <span class="lab-tag-chip is-effort">${renderEffortBars(b.effortId)} ${escapeHtml(effB)}</span>
                <span data-duel-score="B">${scorePillHtml(b)}</span>
              </div>
              <div class="lab-duel-pane-actions">
                <button type="button" class="btn btn-primary btn-xs" data-duel-rate="B">Avaliar</button>
                <button type="button" class="icon-btn" data-duel-open-tab="B" title="Abrir em separador novo"><svg class="icon"><use href="#i-arrow-up-right"></use></svg></button>
              </div>
            </div>
            <div class="lab-scaled-viewport" data-duel-vp="B">
              <iframe class="lab-stage-iframe" data-duel-iframe="B" sandbox="allow-scripts allow-same-origin allow-downloads allow-forms allow-pointer-lock" title="Candidato Direita"></iframe>
            </div>
          </section>
        </div>

        <aside class="lab-stage-drawer hidden" id="duelRatingDrawer"></aside>
      </div>
    </div>
  `;

  bindInlineImgFallbacks(overlay);

  const bodyEl = overlay.querySelector(".lab-stage-body");
  const drawerEl = overlay.querySelector("#duelRatingDrawer");
  const vpWrapA = overlay.querySelector('[data-duel-vp="A"]');
  const vpWrapB = overlay.querySelector('[data-duel-vp="B"]');
  const iframeA = overlay.querySelector('[data-duel-iframe="A"]');
  const iframeB = overlay.querySelector('[data-duel-iframe="B"]');
  const duelScaleBadge = overlay.querySelector("#duelScaleBadge");

  const syncDuelViewportScale = () => {
    const targetW =
      duelVpMode === "desktop-1920" ? 1920 : duelVpMode === "desktop-1440" ? 1440 : 0;
    const lock16x9 = isGameDuel && targetW > 0;
    const infoA = applyScaledViewport(vpWrapA, iframeA, { targetWidth: targetW, lockAspect16x9: lock16x9 });
    applyScaledViewport(vpWrapB, iframeB, { targetWidth: targetW, lockAspect16x9: lock16x9 });
    if (duelScaleBadge) {
      if (targetW > 0 && infoA.scale < 0.995) {
        duelScaleBadge.textContent = `${targetW}px · ${Math.round(infoA.scale * 100)}%`;
      } else {
        duelScaleBadge.textContent = `1:1 · ${infoA.width || "?"}px`;
      }
    }
  };

  const loadDuelIframes = async (forceFresh = false) => {
    const ia = overlay.querySelector('[data-duel-iframe="A"]');
    const ib = overlay.querySelector('[data-duel-iframe="B"]');
    const [urlA, urlB] = await Promise.all([
      resolveArtifactPreviewUrl(a.challengeId, a.modelId, a.effortId, { forceFresh }).catch(() => ""),
      resolveArtifactPreviewUrl(b.challengeId, b.modelId, b.effortId, { forceFresh }).catch(() => ""),
    ]);
    if (ia && ia.isConnected && urlA) ia.src = urlA;
    if (ib && ib.isConnected && urlB) ib.src = urlB;
  };

  const syncActivePaneHighlight = () => {
    overlay.querySelectorAll("[data-duel-pane]").forEach((pane) => {
      pane.classList.toggle("is-rating-active", pane.dataset.duelPane === activeRateSide);
    });
  };

  const closeDuelDrawer = () => {
    activeRateSide = null;
    bodyEl.classList.add("drawer-hidden");
    drawerEl.classList.add("hidden");
    syncActivePaneHighlight();
    requestAnimationFrame(syncDuelViewportScale);
  };

  const syncDuelBlindDom = () => {
    const blindMode = getLabState().ui.blindMode;
    const blindMap = getBlindDisplayMap();
    overlay.querySelectorAll('[data-blind-duel="A"]').forEach((el) => {
      el.innerHTML = renderModelBrandBadge(a.model, blindMap, blindMode);
      bindInlineImgFallbacks(el);
    });
    overlay.querySelectorAll('[data-blind-duel="B"]').forEach((el) => {
      el.innerHTML = renderModelBrandBadge(b.model, blindMap, blindMode);
      bindInlineImgFallbacks(el);
    });
    const drawerTitle = drawerEl.querySelector("[data-blind-drawer-title]");
    if (drawerTitle && activeRateSide) {
      const targetModel = activeRateSide === "A" ? a.model : b.model;
      drawerTitle.textContent = `Avaliar ${getDisplayModelName(targetModel, blindMap, blindMode)}`;
    }
    syncBlindButtonDom(overlay.querySelector("#duelBlindBtn"), blindMode);
  };

  const openSideDrawer = (side) => {
    if (activeRateSide === side && !drawerEl.classList.contains("hidden")) {
      closeDuelDrawer();
      return;
    }
    activeRateSide = side;
    const target = side === "A" ? a : b;
    bodyEl.classList.remove("drawer-hidden");
    drawerEl.classList.remove("hidden");
    syncActivePaneHighlight();
    requestAnimationFrame(syncDuelViewportScale);
    mountRatingDrawer(drawerEl, {
      challenge: target.challenge,
      model: target.model,
      effortId: target.effortId,
      onToast,
      onCloseDrawer: closeDuelDrawer,
      onSaved: () => {
        const pillSlot = overlay.querySelector(`[data-duel-score="${side}"]`);
        if (pillSlot) pillSlot.innerHTML = scorePillHtml(target);
        closeDuelDrawer();
      },
    });
  };

  loadDuelIframes(false);

  overlay.querySelector("#duelCloseBtn").addEventListener("click", () => closeArenaStage());
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) closeArenaStage();
  });
  overlay.querySelector("#duelBlindBtn").addEventListener("click", () => {
    toggleBlindMode();
    syncDuelBlindDom();
  });
  overlay.querySelectorAll("[data-duel-vp-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      duelVpMode = btn.dataset.duelVpMode;
      updateLabUi({ duelViewportMode: duelVpMode }, { silent: true });
      overlay.querySelectorAll("[data-duel-vp-mode]").forEach((b) => b.classList.toggle("active", b === btn));
      syncDuelViewportScale();
    });
  });

  overlay.querySelector("#duelReloadBothBtn").addEventListener("click", () => loadDuelIframes(true));
  overlay.querySelectorAll("[data-duel-rate]").forEach((btn) => {
    btn.addEventListener("click", () => openSideDrawer(btn.dataset.duelRate));
  });
  overlay.querySelectorAll("[data-duel-open-tab]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const t = btn.dataset.duelOpenTab === "A" ? a : b;
      const url =
        getArtifactExternalUrl(t.challengeId, t.modelId, t.effortId) ||
        (await resolveArtifactPreviewUrl(t.challengeId, t.modelId, t.effortId));
      if (url) window.open(url, "_blank", "noopener,noreferrer");
    });
  });

  document.body.classList.add("lab-stage-open");
  document.body.appendChild(overlay);
  requestAnimationFrame(syncDuelViewportScale);
  if (typeof ResizeObserver !== "undefined") {
    activeStageResizeObserver = new ResizeObserver(() => syncDuelViewportScale());
    if (vpWrapA) activeStageResizeObserver.observe(vpWrapA);
    if (vpWrapB) activeStageResizeObserver.observe(vpWrapB);
  }
  installFocusTrap(overlay, { previousFocus: prevFocus });
}
