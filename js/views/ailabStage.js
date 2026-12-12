/**
 * AI Lab Stage (v4.2):
 * - Palco Interativo Fullscreen ("Testar & Avaliar") com suporte 100% nativo em GitHub Pages
 *   (via Ponte Local ou Pasta Chrome) e gaveta lateral de 5 sliders (0–10).
 * - Duelo Split-Screen 50/50 ("Comparar 2 Lado a Lado") sem Mixed Content.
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
  computeRunMetrics,
  formatBytesCompact,
  resolveArtifactPreviewUrl,
  resolveArtifactRawText,
  getArtifactExternalUrl,
} from "../ailab.js";
import { escapeHtml, sanitizeCssColor } from "../utils.js";

const STAGE_ID = "ailabFullscreenStage";

export function isArenaStageOpen() {
  return Boolean(document.getElementById(STAGE_ID));
}

export function closeArenaStage() {
  const existing = document.getElementById(STAGE_ID);
  if (existing) existing.remove();
  document.body.classList.remove("lab-stage-open");
}

function getEffortLabel(levels, id) {
  return levels.find((e) => e.id === id)?.label || id;
}

function renderEffortBars(effortId) {
  const level = effortId === "low" ? 1 : effortId === "medium" ? 2 : effortId === "high" ? 3 : 4;
  return `<span class="lab-signal-bars lv-${level}" aria-hidden="true"><i></i><i></i><i></i><i></i></span>`;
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
    ? `<img class="lab-inline-logo" src="${escapeHtml(model.logo)}" alt="" onerror="this.style.display='none'" />`
    : `<span class="lab-model-dot" style="background:${color}"></span>`;
  return `
    <span class="lab-stage-model-badge">
      ${logoHtml}
      <strong>${escapeHtml(model.name)}</strong>
    </span>
  `;
}

function mountRatingDrawer(drawerEl, { challenge, model, effortId, onSaved, onToast }) {
  const lab = getLabState();
  const existingRun = getRunForSlot(model.id, challenge.id, effortId);
  const blindMap = getBlindDisplayMap();
  const blindMode = lab.ui.blindMode;

  const initialPlatform = existingRun?.platformId || model.defaultPlatform || lab.platforms[0]?.id || "gemini-web";
  const platOpts = lab.platforms
    .map(
      (p) =>
        `<option value="${escapeHtml(p.id)}" ${p.id === initialPlatform ? "selected" : ""}>${escapeHtml(p.name)}</option>`
    )
    .join("");

  const effLabel = getEffortLabel(lab.effortLevels, effortId);
  const displayName = blindMode ? (blindMap.get(model.id)?.label || "Candidato") : model.name;

  drawerEl.innerHTML = `
    <div class="lab-stage-drawer-head">
      <div>
        <div class="lab-stage-drawer-kicker">${escapeHtml(challenge.code)} · ${escapeHtml(effLabel)}</div>
        <h3>Avaliar ${escapeHtml(displayName)}</h3>
      </div>
      <strong class="lab-stage-live-score" id="stageLiveScore">35 / 50 (70%)</strong>
    </div>

    <form class="lab-stage-form" id="stageRateForm">
      <div class="field">
        <label for="stagePlatformSel">Plataforma</label>
        <select id="stagePlatformSel" name="platformId">${platOpts}</select>
      </div>

      <div class="lab-sliders-stack" id="stageSliders">
        ${challenge.categories
          .map((cat) => {
            const val = existingRun ? Number(existingRun.scores?.[cat.id] ?? 7) : 7;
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
          <input type="checkbox" name="firstTryOk" ${existingRun ? (existingRun.firstTryOk ? "checked" : "") : "checked"} />
          <span>À 1.ª sem erros</span>
        </label>
        <label class="select-toggle">
          <input type="checkbox" name="isOfficial" ${existingRun ? (existingRun.isOfficial ? "checked" : "") : "checked"} />
          <span>Oficial no Ranking</span>
        </label>
      </div>

      <div class="field">
        <label for="stageNotesInp">Notas</label>
        <textarea id="stageNotesInp" name="notes" rows="2" placeholder="Pontos fortes, bugs ou impressões...">${escapeHtml(existingRun?.notes || "")}</textarea>
      </div>

      <button type="submit" class="btn btn-primary btn-sm btn-full">
        <svg class="icon"><use href="#i-check"></use></svg>
        <span>${existingRun ? "Atualizar Avaliação" : "Guardar Avaliação"}</span>
      </button>
    </form>
  `;

  const form = drawerEl.querySelector("#stageRateForm");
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
      onToast(`Avaliação de ${displayName} (${effLabel}) guardada!`);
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
    runBtn.innerHTML = '<svg class="icon"><use href="#i-refresh"></use></svg><span>A executar testes...</span>';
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
export function openArenaStageModal({ challengeId, modelId, effortId, onToast }) {
  closeArenaStage();
  const lab = getLabState();
  const challenge = lab.challenges.find((c) => c.id === challengeId);
  const model = lab.models.find((m) => m.id === modelId);
  const artifact = getLocalArtifact(challengeId, modelId, effortId);
  if (!challenge || !model || !artifact?.exists) {
    onToast("Ficheiro não encontrado para pré-visualização.", "warn");
    return;
  }

  let viewport = "desktop";
  let drawerOpen = true;
  const effLabel = getEffortLabel(lab.effortLevels, effortId);
  const isD3 = challenge.id === "d3-forensics" || artifact.kind === "python";
  const extUrl = getArtifactExternalUrl(challengeId, modelId, effortId);

  const overlay = document.createElement("div");
  overlay.id = STAGE_ID;
  overlay.className = "lab-stage-backdrop";
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");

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

  const renderChrome = () => {
    const st = getLabState();
    const blindMode = st.ui.blindMode;
    const blindMap = getBlindDisplayMap();
    const headerBrand = renderModelBrandBadge(model, blindMap, blindMode);

    overlay.innerHTML = `
      <div class="lab-stage-shell">
        <header class="lab-stage-topbar">
          <div class="lab-stage-title-group">
            ${headerBrand}
            <span class="lab-tag-chip is-effort">${renderEffortBars(effortId)} ${escapeHtml(effLabel)}</span>
            <span class="lab-tag-chip">${escapeHtml(challenge.code)} · ${escapeHtml(challenge.shortName)}</span>
            <span class="lab-stage-meta-pill">${formatBytesCompact(artifact.bytes)}${artifact.lines !== null && artifact.lines !== undefined ? ` · ${artifact.lines} ln` : ""}</span>
          </div>

          <div class="lab-stage-controls">
            ${
              !isD3
                ? `<div class="seg-control lab-vp-seg" role="group" aria-label="Tamanho do ecrã">
                     <button type="button" class="seg-btn${viewport === "desktop" ? " active" : ""}" data-vp="desktop" title="Desktop (100%)"><svg class="icon"><use href="#i-monitor"></use></svg></button>
                     <button type="button" class="seg-btn${viewport === "tablet" ? " active" : ""}" data-vp="tablet" title="Tablet (900px)"><svg class="icon"><use href="#i-tablet"></use></svg></button>
                     <button type="button" class="seg-btn${viewport === "mobile" ? " active" : ""}" data-vp="mobile" title="Telemóvel (410px)"><svg class="icon"><use href="#i-smartphone"></use></svg></button>
                   </div>
                   <button type="button" class="icon-btn" id="stageReloadBtn" title="Recarregar preview"><svg class="icon"><use href="#i-refresh"></use></svg></button>
                   <button type="button" class="icon-btn" id="stageOpenTabBtn" title="Abrir em separador novo"><svg class="icon"><use href="#i-arrow-up-right"></use></svg></button>`
                : ""
            }
            <button type="button" class="btn btn-secondary btn-xs${blindMode ? " is-blind-active" : ""}" id="stageBlindBtn" title="Alternar Modo Cego">
              <svg class="icon"><use href="${blindMode ? "#i-eye" : "#i-eye-off"}"></use></svg>
              <span>${blindMode ? "Revelar" : "Modo Cego"}</span>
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

    const mainPane = overlay.querySelector("#stageMainPane");
    const drawerEl = overlay.querySelector("#stageRatingDrawer");

    if (isD3) {
      renderD3StageContent(mainPane, { model, effortId, artifact, onToast });
    } else {
      loadIframe(false);
    }

    if (drawerOpen) {
      mountRatingDrawer(drawerEl, { challenge, model, effortId, onToast });
    }

    overlay.querySelector("#stageCloseBtn").addEventListener("click", closeArenaStage);
    overlay.querySelector("#stageBlindBtn").addEventListener("click", () => {
      toggleBlindMode();
      renderChrome();
    });
    overlay.querySelector("#stageToggleDrawerBtn").addEventListener("click", () => {
      drawerOpen = !drawerOpen;
      const bodyEl = overlay.querySelector(".lab-stage-body");
      bodyEl.classList.toggle("drawer-hidden", !drawerOpen);
      drawerEl.classList.toggle("hidden", !drawerOpen);
      overlay.querySelector("#stageToggleDrawerBtn span").textContent = drawerOpen
        ? "Esconder Notas"
        : "Avaliar (0–10)";
      if (drawerOpen && !drawerEl.children.length) {
        mountRatingDrawer(drawerEl, { challenge, model, effortId, onToast });
      }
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
  };

  renderChrome();
  document.body.classList.add("lab-stage-open");
  document.body.appendChild(overlay);
}

/* ==================== SPLIT-SCREEN 50/50 DUEL STAGE ==================== */
export function openArenaDuelModal({ slotA, slotB, onToast }) {
  closeArenaStage();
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

  const overlay = document.createElement("div");
  overlay.id = STAGE_ID;
  overlay.className = "lab-stage-backdrop";
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");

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

  const renderDuel = () => {
    const st = getLabState();
    const blindMode = st.ui.blindMode;
    const blindMap = getBlindDisplayMap();
    const effA = getEffortLabel(st.effortLevels, a.effortId);
    const effB = getEffortLabel(st.effortLevels, b.effortId);

    const runA = getRunForSlot(a.modelId, a.challengeId, a.effortId);
    const runB = getRunForSlot(b.modelId, b.challengeId, b.effortId);
    const metA = runA ? computeRunMetrics(runA, a.challenge) : null;
    const metB = runB ? computeRunMetrics(runB, b.challenge) : null;

    overlay.innerHTML = `
      <div class="lab-stage-shell is-duel">
        <header class="lab-stage-topbar">
          <div class="lab-stage-title-group">
            <span class="bp-code-tag">Duelo 50/50</span>
            ${renderModelBrandBadge(a.model, blindMap, blindMode)}
            <span class="lab-tag-chip is-effort">${escapeHtml(effA)}</span>
            <span class="field-hint">vs</span>
            ${renderModelBrandBadge(b.model, blindMap, blindMode)}
            <span class="lab-tag-chip is-effort">${escapeHtml(effB)}</span>
          </div>

          <div class="lab-stage-controls">
            <button type="button" class="btn btn-secondary btn-xs" id="duelReloadBothBtn">
              <svg class="icon"><use href="#i-refresh"></use></svg>
              <span>Recarregar Ambos</span>
            </button>
            <button type="button" class="btn btn-secondary btn-xs${blindMode ? " is-blind-active" : ""}" id="duelBlindBtn">
              <svg class="icon"><use href="${blindMode ? "#i-eye" : "#i-eye-off"}"></use></svg>
              <span>${blindMode ? "Revelar" : "Modo Cego"}</span>
            </button>
            <button type="button" class="icon-btn" id="duelCloseBtn" aria-label="Fechar duelo">
              <svg class="icon"><use href="#i-close"></use></svg>
            </button>
          </div>
        </header>

        <div class="lab-stage-body${activeRateSide ? "" : " drawer-hidden"}">
          <div class="lab-duel-grid">
            <section class="lab-duel-pane">
              <div class="lab-duel-pane-bar">
                <div class="lab-duel-pane-ident">
                  ${renderModelBrandBadge(a.model, blindMap, blindMode)}
                  <span class="lab-tag-chip is-effort">${renderEffortBars(a.effortId)} ${escapeHtml(effA)}</span>
                  ${metA ? `<span class="lab-score-pill">${metA.sum}/50</span>` : ""}
                </div>
                <div class="lab-duel-pane-actions">
                  <button type="button" class="btn btn-primary btn-xs" data-duel-rate="A">Avaliar</button>
                  <button type="button" class="icon-btn" data-duel-open-tab="A" title="Abrir em separador novo"><svg class="icon"><use href="#i-arrow-up-right"></use></svg></button>
                </div>
              </div>
              <iframe class="lab-stage-iframe" data-duel-iframe="A" sandbox="allow-scripts allow-same-origin allow-downloads allow-forms allow-pointer-lock" title="Candidato Esquerda"></iframe>
            </section>

            <section class="lab-duel-pane">
              <div class="lab-duel-pane-bar">
                <div class="lab-duel-pane-ident">
                  ${renderModelBrandBadge(b.model, blindMap, blindMode)}
                  <span class="lab-tag-chip is-effort">${renderEffortBars(b.effortId)} ${escapeHtml(effB)}</span>
                  ${metB ? `<span class="lab-score-pill">${metB.sum}/50</span>` : ""}
                </div>
                <div class="lab-duel-pane-actions">
                  <button type="button" class="btn btn-primary btn-xs" data-duel-rate="B">Avaliar</button>
                  <button type="button" class="icon-btn" data-duel-open-tab="B" title="Abrir em separador novo"><svg class="icon"><use href="#i-arrow-up-right"></use></svg></button>
                </div>
              </div>
              <iframe class="lab-stage-iframe" data-duel-iframe="B" sandbox="allow-scripts allow-same-origin allow-downloads allow-forms allow-pointer-lock" title="Candidato Direita"></iframe>
            </section>
          </div>

          <aside class="lab-stage-drawer${activeRateSide ? "" : " hidden"}" id="duelRatingDrawer"></aside>
        </div>
      </div>
    `;

    loadDuelIframes(false);

    const drawerEl = overlay.querySelector("#duelRatingDrawer");
    const openSideDrawer = (side) => {
      activeRateSide = side;
      const target = side === "A" ? a : b;
      overlay.querySelector(".lab-stage-body").classList.remove("drawer-hidden");
      drawerEl.classList.remove("hidden");
      mountRatingDrawer(drawerEl, {
        challenge: target.challenge,
        model: target.model,
        effortId: target.effortId,
        onToast,
        onSaved: () => {
          activeRateSide = null;
          renderDuel();
        },
      });
    };

    if (activeRateSide) openSideDrawer(activeRateSide);

    overlay.querySelector("#duelCloseBtn").addEventListener("click", closeArenaStage);
    overlay.querySelector("#duelBlindBtn").addEventListener("click", () => {
      toggleBlindMode();
      renderDuel();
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
  };

  renderDuel();
  document.body.classList.add("lab-stage-open");
  document.body.appendChild(overlay);
}
