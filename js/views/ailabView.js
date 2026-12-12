/**
 * Vista "AI Lab" (v3.4):
 * - Rankings dinâmicos (Global + ranking individual para cada um dos 3 desafios)
 * - Comparador interativo (Radar SVG puro + barras por categoria + modo Effort)
 * - Hub dos 3 Desafios (Copiar Prompt, Abrir na Plataforma, Descarregar Ficheiros, Gabarito D3)
 */

import {
  getLabState,
  isLabLoaded,
  updateLabUi,
  setLabDetailOpen,
  setLabChecklistItem,
  toggleCompareModel,
  deleteLabRun,
  setRunOfficial,
  computeRunMetrics,
  getOfficialRun,
  buildGlobalRanking,
  buildChallengeRanking,
  getEffortBreakdown,
} from "../ailab.js";
import { escapeHtml, sanitizeCssColor } from "../utils.js";
import { renderToolMiniLogo, bindLogoFallbacks } from "../brandIcons.js";

const EFFORT_COLORS = {
  low: "#94a3b8",
  medium: "#38bdf8",
  high: "#a855f7",
  "extra-high": "#f97316",
};

function getPlatformMeta(platforms, id) {
  return platforms.find((p) => p.id === id) || { id, name: id, short: id, toolId: "" };
}

function getEffortLabel(levels, id) {
  return levels.find((e) => e.id === id)?.label || id;
}

function formatScore(n) {
  if (n === null || n === undefined) return "—";
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

function scoreToneClass(pct) {
  if (pct >= 82) return "tone-high";
  if (pct >= 62) return "tone-mid";
  return "tone-low";
}

function formatShortDate(iso) {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleDateString("pt-PT", { day: "2-digit", month: "short" });
  } catch {
    return "";
  }
}

/* ==================== PURE SVG RADAR CHART ==================== */
function renderRadarSvg({ axes, series }) {
  const size = 320;
  const cx = size / 2;
  const cy = size / 2;
  const radius = 104;
  const n = axes.length;
  if (n < 3) return "";

  const angleFor = (i) => -Math.PI / 2 + (i * 2 * Math.PI) / n;
  const pointFor = (i, ratio) => {
    const a = angleFor(i);
    return [cx + Math.cos(a) * radius * ratio, cy + Math.sin(a) * radius * ratio];
  };

  // Concentric rings (2, 4, 6, 8, 10)
  const rings = [0.2, 0.4, 0.6, 0.8, 1.0]
    .map((ratio) => {
      const pts = axes.map((_, i) => pointFor(i, ratio).map((v) => v.toFixed(1)).join(",")).join(" ");
      return `<polygon class="lab-radar-ring" points="${pts}" />`;
    })
    .join("");

  // Spokes + axis labels
  const spokes = axes
    .map((axis, i) => {
      const [x2, y2] = pointFor(i, 1);
      const [lx, ly] = pointFor(i, 1.24);
      const anchor = Math.abs(lx - cx) < 10 ? "middle" : lx > cx ? "start" : "end";
      const shortLabel = axis.label.length > 18 ? axis.label.slice(0, 17) + "…" : axis.label;
      return `
        <line class="lab-radar-spoke" x1="${cx}" y1="${cy}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" />
        <text class="lab-radar-label" x="${lx.toFixed(1)}" y="${(ly + 3).toFixed(1)}" text-anchor="${anchor}">${escapeHtml(shortLabel)}</text>
      `;
    })
    .join("");

  // Data polygons
  const polygons = series
    .map((s) => {
      const color = sanitizeCssColor(s.color, "#38bdf8");
      const pts = axes
        .map((axis, i) => {
          const val = Math.max(0, Math.min(axis.max, Number(s.values[axis.id] ?? 0)));
          return pointFor(i, val / axis.max);
        });
      const ptsStr = pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
      const dots = pts
        .map(([x, y]) => `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3.4" fill="${color}" />`)
        .join("");
      return `
        <g class="lab-radar-series">
          <polygon points="${ptsStr}" fill="${color}" fill-opacity="0.16" stroke="${color}" stroke-width="2.2" stroke-linejoin="round" />
          ${dots}
        </g>
      `;
    })
    .join("");

  return `
    <svg class="lab-radar-svg" viewBox="0 0 ${size} ${size}" role="img" aria-label="Gráfico radar de comparação">
      ${rings}
      ${spokes}
      ${polygons}
    </svg>
  `;
}

/* ==================== TAB 1: RANKINGS ==================== */
function renderRankingsTab(lab, container) {
  const { ui, challenges, platforms, effortLevels, runs } = lab;
  const globalRows = buildGlobalRanking({
    providerFilter: ui.providerFilter,
    platformFilter: ui.platformFilter,
    sortBy: ui.globalSort,
  });

  // Leaders for KPI strip
  const globalLeader = globalRows.find((r) => r.rank === 1) || null;
  const challengeLeaders = challenges.map((ch) => {
    const rows = buildChallengeRanking(ch.id, {
      providerFilter: ui.providerFilter,
      platformFilter: ui.platformFilter,
    });
    return { challenge: ch, leader: rows.find((r) => r.rank === 1) || null };
  });

  const kpiHtml = `
    <div class="lab-kpi-grid">
      <button type="button" class="lab-kpi-card${ui.rankingScope === "global" ? " is-active" : ""}" data-lab-scope="global">
        <div class="lab-kpi-head">
          <span class="lab-kpi-icon is-gold"><svg class="icon"><use href="#i-trophy"></use></svg></span>
          <span class="lab-kpi-label">Líder Global</span>
        </div>
        ${
          globalLeader
            ? `<div class="lab-kpi-value">
                 <span class="lab-model-dot" style="background:${sanitizeCssColor(globalLeader.model.color)}"></span>
                 <strong>${escapeHtml(globalLeader.model.name)}</strong>
               </div>
               <small class="lab-kpi-sub">${globalLeader.avgPct}% média · ${globalLeader.testedCount}/${globalLeader.totalChallenges} desafios</small>`
            : `<div class="lab-kpi-value"><strong>Por estrear</strong></div>
               <small class="lab-kpi-sub">${runs.length} avaliações registadas</small>`
        }
      </button>

      ${challengeLeaders
        .map(
          ({ challenge, leader }) => `
        <button type="button" class="lab-kpi-card${ui.rankingScope === challenge.id ? " is-active" : ""}" data-lab-scope="${escapeHtml(challenge.id)}">
          <div class="lab-kpi-head">
            <span class="lab-kpi-icon"><svg class="icon"><use href="${escapeHtml(challenge.icon)}"></use></svg></span>
            <span class="lab-kpi-label">${escapeHtml(challenge.code)} · ${escapeHtml(challenge.shortName)}</span>
          </div>
          ${
            leader
              ? `<div class="lab-kpi-value">
                   <span class="lab-model-dot" style="background:${sanitizeCssColor(leader.model.color)}"></span>
                   <strong>${escapeHtml(leader.model.name)}</strong>
                 </div>
                 <small class="lab-kpi-sub">${formatScore(leader.metrics.sum)} / 50 (${leader.metrics.pct}%)</small>`
              : `<div class="lab-kpi-value"><strong>Sem líder</strong></div>
                 <small class="lab-kpi-sub">Clica para ver ranking</small>`
          }
        </button>`
        )
        .join("")}
    </div>
  `;

  // Sub-filter bar (Scope pills + Provider + Platform + Sort)
  const scopePillsHtml = [
    `<button type="button" class="prompt-cat-pill${ui.rankingScope === "global" ? " active" : ""}" data-lab-scope="global">
       <svg class="icon"><use href="#i-trophy"></use></svg><span>Ranking Global</span>
     </button>`,
    ...challenges.map(
      (ch) => `
      <button type="button" class="prompt-cat-pill${ui.rankingScope === ch.id ? " active" : ""}" data-lab-scope="${escapeHtml(ch.id)}">
        <svg class="icon"><use href="${escapeHtml(ch.icon)}"></use></svg>
        <span>${escapeHtml(ch.code)} · ${escapeHtml(ch.shortName)}</span>
      </button>`
    ),
  ].join("");

  const controlsHtml = `
    <div class="lab-rank-toolbar">
      <div class="lab-scope-pills">${scopePillsHtml}</div>
      <div class="lab-rank-filters">
        <select id="labProviderFilter" class="control-select select-sm" aria-label="Filtrar por fornecedor">
          <option value="all" ${ui.providerFilter === "all" ? "selected" : ""}>Todos os modelos</option>
          <option value="Google" ${ui.providerFilter === "Google" ? "selected" : ""}>Google (Gemini)</option>
          <option value="Anthropic" ${ui.providerFilter === "Anthropic" ? "selected" : ""}>Anthropic (Claude)</option>
          <option value="other" ${ui.providerFilter === "other" ? "selected" : ""}>Outros</option>
        </select>
        <select id="labPlatformFilter" class="control-select select-sm" aria-label="Filtrar por plataforma">
          <option value="all" ${ui.platformFilter === "all" ? "selected" : ""}>Plataforma: Todas</option>
          ${platforms
            .map(
              (p) =>
                `<option value="${escapeHtml(p.id)}" ${ui.platformFilter === p.id ? "selected" : ""}>${escapeHtml(p.name)}</option>`
            )
            .join("")}
        </select>
        ${
          ui.rankingScope === "global"
            ? `<select id="labGlobalSort" class="control-select select-sm" aria-label="Ordenação global">
                 <option value="avg" ${ui.globalSort === "avg" ? "selected" : ""}>Ordenar: Média %</option>
                 <option value="total" ${ui.globalSort === "total" ? "selected" : ""}>Ordenar: Total /150</option>
               </select>`
            : ""
        }
      </div>
    </div>
  `;

  // Render rows depending on Global vs Specific Challenge
  let rowsHtml = "";
  if (ui.rankingScope === "global") {
    rowsHtml = globalRows
      .map((row) => renderGlobalModelRow(row, lab))
      .join("");
  } else {
    const ch = challenges.find((c) => c.id === ui.rankingScope);
    const chRows = buildChallengeRanking(ch.id, {
      providerFilter: ui.providerFilter,
      platformFilter: ui.platformFilter,
    });
    rowsHtml = chRows.map((row) => renderChallengeModelRow(row, ch, lab)).join("");
  }

  container.innerHTML = `
    ${kpiHtml}
    ${controlsHtml}
    <div class="lab-board-list">${rowsHtml || '<div class="empty-state"><strong class="empty-state-title">Nenhum modelo corresponde aos filtros.</strong></div>'}</div>
  `;
}

function renderRankMedal(rank) {
  if (!rank) return '<span class="lab-rank-num is-untested">—</span>';
  const cls = rank === 1 ? "is-gold" : rank === 2 ? "is-silver" : rank === 3 ? "is-bronze" : "";
  return `<span class="lab-rank-num ${cls}">#${rank}</span>`;
}

function renderExpandedModelPanel(model, lab) {
  const { challenges, platforms, effortLevels, runs } = lab;
  const modelRuns = runs.filter((r) => r.modelId === model.id);

  if (!modelRuns.length) {
    return `
      <div class="lab-detail-drawer">
        <div class="lab-detail-empty">
          <span>Ainda não existem avaliações guardadas para <strong>${escapeHtml(model.name)}</strong>.</span>
          <button type="button" class="btn btn-primary btn-xs" data-lab-add-run="${escapeHtml(model.id)}">
            <svg class="icon"><use href="#i-plus"></use></svg>
            <span>Registar 1.ª avaliação</span>
          </button>
        </div>
      </div>
    `;
  }

  const sections = challenges
    .map((ch) => {
      const chRuns = modelRuns.filter((r) => r.challengeId === ch.id);
      const effortItems = getEffortBreakdown(model.id, ch.id);
      const hasMultiEffort = effortItems.length > 1;

      const effortStripHtml = hasMultiEffort
        ? `
          <div class="lab-effort-strip">
            <span class="lab-effort-title">Comparação de Effort:</span>
            ${effortItems
              .map(
                (item) => `
              <span class="lab-effort-pill${item.run.isOfficial ? " is-official" : ""}">
                <i style="background:${EFFORT_COLORS[item.effort.id] || "#38bdf8"}"></i>
                <strong>${escapeHtml(item.effort.label)}</strong>
                <span>${formatScore(item.metrics.sum)}/50</span>
              </span>`
              )
              .join("")}
          </div>`
        : "";

      const runsListHtml = chRuns.length
        ? chRuns
            .map((run) => {
              const m = computeRunMetrics(run, ch);
              const plat = getPlatformMeta(platforms, run.platformId);
              const eff = getEffortLabel(effortLevels, run.effort);
              return `
                <div class="lab-run-entry${run.isOfficial ? " is-official" : ""}">
                  <div class="lab-run-entry-top">
                    <div class="lab-run-meta-tags">
                      <span class="lab-score-pill ${scoreToneClass(m.pct)}">${formatScore(m.sum)} / 50 (${m.pct}%)</span>
                      <span class="lab-tag-chip">${escapeHtml(plat.short)}</span>
                      <span class="lab-tag-chip is-effort">${escapeHtml(eff)}</span>
                      ${run.firstTryOk ? '<span class="lab-tag-chip is-ok">À 1.ª</span>' : ""}
                      ${run.isOfficial ? '<span class="lab-tag-chip is-official-badge">Oficial</span>' : ""}
                      <span class="lab-date-muted">${formatShortDate(run.createdAt)}</span>
                    </div>
                    <div class="lab-run-entry-actions">
                      ${
                        !run.isOfficial
                          ? `<button type="button" class="bp-mini-link" data-lab-set-official="${escapeHtml(run.id)}" title="Usar esta avaliação no ranking principal">Tornar oficial</button>`
                          : ""
                      }
                      <button type="button" class="card-icon-btn" data-lab-edit-run="${escapeHtml(run.id)}" title="Editar avaliação">
                        <svg class="icon"><use href="#i-edit"></use></svg>
                      </button>
                      <button type="button" class="card-icon-btn danger" data-lab-del-run="${escapeHtml(run.id)}" title="Apagar avaliação (2 cliques)">
                        <svg class="icon"><use href="#i-trash"></use></svg>
                      </button>
                    </div>
                  </div>
                  <div class="lab-cat-mini-grid">
                    ${ch.categories
                      .map(
                        (cat) => `
                      <div class="lab-cat-mini-cell">
                        <span>${escapeHtml(cat.name)}</span>
                        <strong>${formatScore(run.scores[cat.id])}</strong>
                      </div>`
                      )
                      .join("")}
                  </div>
                  ${run.notes ? `<p class="lab-run-notes">${escapeHtml(run.notes)}</p>` : ""}
                </div>
              `;
            })
            .join("")
        : `<div class="lab-detail-missing">
             <span>Por testar neste desafio.</span>
             <button type="button" class="bp-mini-link" data-lab-add-run="${escapeHtml(model.id)}" data-lab-ch="${escapeHtml(ch.id)}">+ Avaliar agora</button>
           </div>`;

      return `
        <div class="lab-detail-challenge">
          <div class="lab-detail-ch-head">
            <span class="lab-detail-ch-title">
              <svg class="icon"><use href="${escapeHtml(ch.icon)}"></use></svg>
              <strong>${escapeHtml(ch.code)} · ${escapeHtml(ch.shortName)}</strong>
            </span>
            <button type="button" class="bp-mini-link" data-lab-add-run="${escapeHtml(model.id)}" data-lab-ch="${escapeHtml(ch.id)}">+ Novo teste / Effort</button>
          </div>
          ${effortStripHtml}
          <div class="lab-runs-stack">${runsListHtml}</div>
        </div>
      `;
    })
    .join("");

  return `
    <div class="lab-detail-drawer">
      <div class="lab-detail-header">
        <span class="field-hint">Histórico de testes e níveis de Effort de <strong>${escapeHtml(model.name)}</strong></span>
        <div class="lab-detail-header-actions">
          <button type="button" class="bp-mini-link" data-lab-compare-effort="${escapeHtml(model.id)}">
            <svg class="icon"><use href="#i-bar-chart"></use></svg>
            <span>Gráfico de Effort</span>
          </button>
          <button type="button" class="bp-mini-link" data-lab-edit-model="${escapeHtml(model.id)}">
            <svg class="icon"><use href="#i-edit"></use></svg>
            <span>Editar modelo</span>
          </button>
        </div>
      </div>
      <div class="lab-detail-grid">${sections}</div>
    </div>
  `;
}

function renderGlobalModelRow(row, lab) {
  const { model, rank, byChallenge, testedCount, totalChallenges, totalSum, maxPossible, avgPct, platformsUsed, effortsUsed } = row;
  const { challenges, platforms, effortLevels, ui } = lab;
  const isExpanded = ui.expandedModelId === model.id;
  const color = sanitizeCssColor(model.color, "#38bdf8");

  const challengeChips = challenges
    .map((ch) => {
      const entry = byChallenge[ch.id];
      if (!entry) {
        return `<button type="button" class="lab-ch-cell is-empty" data-lab-add-run="${escapeHtml(model.id)}" data-lab-ch="${escapeHtml(ch.id)}" title="Avaliar ${escapeHtml(model.name)} em ${escapeHtml(ch.code)}">
          <span>${escapeHtml(ch.code.replace("Desafio ", "D"))}</span>
          <strong>+</strong>
        </button>`;
      }
      return `<div class="lab-ch-cell ${scoreToneClass(entry.metrics.pct)}" title="${escapeHtml(ch.name)}: ${formatScore(entry.metrics.sum)}/50">
        <span>${escapeHtml(ch.code.replace("Desafio ", "D"))}</span>
        <strong>${formatScore(entry.metrics.sum)}</strong>
      </div>`;
    })
    .join("");

  const platTags = platformsUsed
    .map((pid) => `<span class="lab-tag-chip">${escapeHtml(getPlatformMeta(platforms, pid).short)}</span>`)
    .join("");
  const effTags = effortsUsed
    .map((eid) => `<span class="lab-tag-chip is-effort">${escapeHtml(getEffortLabel(effortLevels, eid))}</span>`)
    .join("");

  return `
    <article class="lab-row-card${isExpanded ? " is-expanded" : ""}${rank === 1 ? " is-leader" : ""}">
      <div class="lab-row-main" data-lab-expand="${escapeHtml(model.id)}" role="button" tabindex="0">
        ${renderRankMedal(rank)}

        <div class="lab-model-ident">
          <div class="lab-model-title-row">
            <span class="lab-model-dot" style="background:${color}"></span>
            <strong class="lab-model-name">${escapeHtml(model.name)}</strong>
            ${model.plan ? `<span class="lab-plan-badge">${escapeHtml(model.plan)}</span>` : ""}
          </div>
          <div class="lab-model-sub-row">
            <span class="lab-provider-text">${escapeHtml(model.provider)}</span>
            ${platTags}
            ${effTags}
          </div>
        </div>

        <div class="lab-ch-cells-group">${challengeChips}</div>

        <div class="lab-score-summary">
          ${
            avgPct !== null
              ? `<div class="lab-score-num-row">
                   <strong class="lab-score-pct ${scoreToneClass(avgPct)}">${avgPct}%</strong>
                   <small>${formatScore(totalSum)}/${testedCount * 50}</small>
                 </div>
                 <div class="lab-progress-track">
                   <div class="lab-progress-fill" style="width:${Math.min(100, avgPct)}%;background:${color}"></div>
                 </div>`
              : `<span class="lab-untested-label">Por testar (${testedCount}/${totalChallenges})</span>`
          }
        </div>

        <div class="lab-row-actions">
          <button type="button" class="btn btn-secondary btn-xs" data-lab-add-run="${escapeHtml(model.id)}" title="Registar avaliação para ${escapeHtml(model.name)}">
            <svg class="icon"><use href="#i-plus"></use></svg>
            <span>Avaliar</span>
          </button>
          <span class="lab-expand-chevron" aria-hidden="true">
            <svg class="icon"><use href="#i-chevron-down"></use></svg>
          </span>
        </div>
      </div>
      ${isExpanded ? renderExpandedModelPanel(model, lab) : ""}
    </article>
  `;
}

function renderChallengeModelRow(row, challenge, lab) {
  const { model, rank, run, metrics, effortCount } = row;
  const { platforms, effortLevels, ui } = lab;
  const isExpanded = ui.expandedModelId === model.id;
  const color = sanitizeCssColor(model.color, "#38bdf8");

  const plat = run ? getPlatformMeta(platforms, run.platformId) : null;
  const eff = run ? getEffortLabel(effortLevels, run.effort) : null;

  const catBarsHtml = run
    ? `<div class="lab-inline-cats">
        ${challenge.categories
          .map((cat) => {
            const val = Number(run.scores[cat.id] || 0);
            return `
              <div class="lab-inline-cat" title="${escapeHtml(cat.name)}: ${formatScore(val)} / 10">
                <div class="lab-inline-cat-top">
                  <span>${escapeHtml(cat.name)}</span>
                  <strong>${formatScore(val)}</strong>
                </div>
                <div class="lab-mini-bar">
                  <div class="lab-mini-bar-fill" style="width:${val * 10}%;background:${color}"></div>
                </div>
              </div>`;
          })
          .join("")}
      </div>`
    : `<div class="lab-inline-empty">Ainda sem pontuação em ${escapeHtml(challenge.code)}.</div>`;

  return `
    <article class="lab-row-card is-challenge-row${isExpanded ? " is-expanded" : ""}${rank === 1 ? " is-leader" : ""}">
      <div class="lab-row-main" data-lab-expand="${escapeHtml(model.id)}" role="button" tabindex="0">
        ${renderRankMedal(rank)}

        <div class="lab-model-ident">
          <div class="lab-model-title-row">
            <span class="lab-model-dot" style="background:${color}"></span>
            <strong class="lab-model-name">${escapeHtml(model.name)}</strong>
            ${model.plan ? `<span class="lab-plan-badge">${escapeHtml(model.plan)}</span>` : ""}
          </div>
          <div class="lab-model-sub-row">
            ${plat ? `<span class="lab-tag-chip">${escapeHtml(plat.short)}</span>` : `<span class="lab-provider-text">${escapeHtml(model.provider)}</span>`}
            ${eff ? `<span class="lab-tag-chip is-effort">${escapeHtml(eff)}</span>` : ""}
            ${run?.firstTryOk ? '<span class="lab-tag-chip is-ok">À 1.ª</span>' : ""}
            ${effortCount > 1 ? `<span class="lab-tag-chip">+${effortCount - 1} effort</span>` : ""}
          </div>
        </div>

        ${catBarsHtml}

        <div class="lab-score-summary">
          ${
            metrics
              ? `<div class="lab-score-num-row">
                   <strong class="lab-score-pct ${scoreToneClass(metrics.pct)}">${formatScore(metrics.sum)}</strong>
                   <small>/ 50 (${metrics.pct}%)</small>
                 </div>
                 <div class="lab-progress-track">
                   <div class="lab-progress-fill" style="width:${Math.min(100, metrics.pct)}%;background:${color}"></div>
                 </div>`
              : `<span class="lab-untested-label">Por testar</span>`
          }
        </div>

        <div class="lab-row-actions">
          <button type="button" class="btn btn-secondary btn-xs" data-lab-add-run="${escapeHtml(model.id)}" data-lab-ch="${escapeHtml(challenge.id)}">
            <svg class="icon"><use href="#i-plus"></use></svg>
            <span>${run ? "Novo" : "Avaliar"}</span>
          </button>
          <span class="lab-expand-chevron" aria-hidden="true">
            <svg class="icon"><use href="#i-chevron-down"></use></svg>
          </span>
        </div>
      </div>
      ${isExpanded ? renderExpandedModelPanel(model, lab) : ""}
    </article>
  `;
}

/* ==================== TAB 2: COMPARE (MODELS & EFFORT) ==================== */
function renderCompareTab(lab, container) {
  const { ui, models, challenges } = lab;
  const isEffortMode = ui.compareMode === "effort";

  const modeBarHtml = `
    <div class="lab-cmp-toolbar">
      <div class="seg-control lab-cmp-mode-seg" role="tablist">
        <button type="button" role="tab" class="seg-btn${!isEffortMode ? " active" : ""}" data-lab-cmp-mode="models">
          Modelos lado a lado
        </button>
        <button type="button" role="tab" class="seg-btn${isEffortMode ? " active" : ""}" data-lab-cmp-mode="effort">
          Níveis de Effort (mesmo modelo)
        </button>
      </div>

      ${
        !isEffortMode
          ? `<div class="lab-scope-pills">
               <button type="button" class="prompt-cat-pill${ui.compareScope === "global" ? " active" : ""}" data-lab-cmp-scope="global">Global (3 Desafios)</button>
               ${challenges
                 .map(
                   (ch) => `
                 <button type="button" class="prompt-cat-pill${ui.compareScope === ch.id ? " active" : ""}" data-lab-cmp-scope="${escapeHtml(ch.id)}">
                   <svg class="icon"><use href="${escapeHtml(ch.icon)}"></use></svg>
                   <span>${escapeHtml(ch.code)} · ${escapeHtml(ch.shortName)}</span>
                 </button>`
                 )
                 .join("")}
             </div>`
          : `<div class="lab-rank-filters">
               <select id="labEffortModelSelect" class="control-select select-sm" aria-label="Escolher modelo">
                 ${models
                   .map(
                     (m) =>
                       `<option value="${escapeHtml(m.id)}" ${ui.compareEffortModelId === m.id ? "selected" : ""}>${escapeHtml(m.name)}${m.plan ? ` (${escapeHtml(m.plan)})` : ""}</option>`
                   )
                   .join("")}
               </select>
               <select id="labEffortChallengeSelect" class="control-select select-sm" aria-label="Escolher desafio">
                 ${challenges
                   .map(
                     (ch) =>
                       `<option value="${escapeHtml(ch.id)}" ${ui.compareEffortChallengeId === ch.id ? "selected" : ""}>${escapeHtml(ch.code)} · ${escapeHtml(ch.shortName)}</option>`
                   )
                   .join("")}
               </select>
             </div>`
      }
    </div>
  `;

  if (isEffortMode) {
    const model = models.find((m) => m.id === ui.compareEffortModelId) || models[0];
    const ch = challenges.find((c) => c.id === ui.compareEffortChallengeId) || challenges[0];
    const breakdown = model && ch ? getEffortBreakdown(model.id, ch.id) : [];

    if (!breakdown.length) {
      container.innerHTML = `
        ${modeBarHtml}
        <div class="empty-state">
          <span class="empty-state-icon"><svg class="icon"><use href="#i-bar-chart"></use></svg></span>
          <strong class="empty-state-title">Sem testes de Effort para ${escapeHtml(model?.name || "este modelo")}</strong>
          <p class="empty-state-desc">Regista 2 ou mais avaliações em níveis de Effort diferentes (ex.: Medium vs High vs Extra High) para comparar o ganho real.</p>
          <div class="empty-state-actions">
            <button type="button" class="btn btn-primary btn-sm" data-lab-add-run="${escapeHtml(model?.id || "")}" data-lab-ch="${escapeHtml(ch?.id || "")}">
              + Registar Avaliação
            </button>
          </div>
        </div>
      `;
      return;
    }

    const axes = ch.categories.map((c) => ({ id: c.id, label: c.name, max: 10 }));
    const series = breakdown.map((item) => ({
      id: item.effort.id,
      label: `${item.effort.label} (${formatScore(item.metrics.sum)}/50)`,
      color: EFFORT_COLORS[item.effort.id] || "#38bdf8",
      total: item.metrics.sum,
      pct: item.metrics.pct,
      values: item.run.scores,
    }));

    container.innerHTML = `
      ${modeBarHtml}
      ${renderComparisonCanvas({
        title: `${model.name} · ${ch.code} (${ch.shortName})`,
        axes,
        series,
      })}
    `;
    return;
  }

  // Model-vs-Model comparison
  const selectedIds = new Set(ui.compareModelIds || []);
  const modelPickerHtml = `
    <div class="lab-model-picker">
      <span class="field-hint">Seleciona 2 a 4 modelos para comparar:</span>
      <div class="lab-picker-pills">
        ${models
          .map((m) => {
            const active = selectedIds.has(m.id);
            const col = sanitizeCssColor(m.color, "#38bdf8");
            return `
              <button type="button" class="lab-picker-chip${active ? " active" : ""}" data-lab-cmp-toggle="${escapeHtml(m.id)}" style="--chip-color:${col}">
                <span class="lab-model-dot" style="background:${col}"></span>
                <span>${escapeHtml(m.name)}</span>
                ${m.plan ? `<small>${escapeHtml(m.plan)}</small>` : ""}
              </button>`;
          })
          .join("")}
      </div>
    </div>
  `;

  const chosenModels = models.filter((m) => selectedIds.has(m.id));
  let axes = [];
  let series = [];
  let title = "";

  if (ui.compareScope === "global") {
    title = "Comparação Global (3 Desafios · escala 0–50)";
    axes = challenges.map((ch) => ({ id: ch.id, label: `${ch.code} · ${ch.shortName}`, max: 50 }));
    series = chosenModels.map((m) => {
      const values = {};
      let sum = 0;
      let count = 0;
      for (const ch of challenges) {
        const run = getOfficialRun(m.id, ch.id);
        const pts = run ? computeRunMetrics(run, ch).sum : 0;
        values[ch.id] = pts;
        if (run) {
          sum += pts;
          count += 1;
        }
      }
      const pct = count ? Math.round((sum / (count * 50)) * 1000) / 10 : 0;
      return {
        id: m.id,
        label: m.name,
        subLabel: count ? `${pct}% (${formatScore(sum)}/${count * 50})` : "Por testar",
        color: m.color,
        total: sum,
        pct,
        hasData: count > 0,
        values,
      };
    });
  } else {
    const ch = challenges.find((c) => c.id === ui.compareScope) || challenges[0];
    title = `${ch.code} · ${ch.name}`;
    axes = ch.categories.map((c) => ({ id: c.id, label: c.name, max: 10 }));
    series = chosenModels.map((m) => {
      const run = getOfficialRun(m.id, ch.id);
      const metrics = run ? computeRunMetrics(run, ch) : null;
      return {
        id: m.id,
        label: m.name,
        subLabel: metrics ? `${formatScore(metrics.sum)}/50 (${metrics.pct}%)` : "Por testar",
        color: m.color,
        total: metrics ? metrics.sum : 0,
        pct: metrics ? metrics.pct : 0,
        hasData: Boolean(run),
        values: run ? run.scores : {},
      };
    });
  }

  const anyData = series.some((s) => s.hasData);

  container.innerHTML = `
    ${modeBarHtml}
    ${modelPickerHtml}
    ${
      anyData
        ? renderComparisonCanvas({ title, axes, series })
        : `<div class="empty-state">
             <span class="empty-state-icon"><svg class="icon"><use href="#i-bar-chart"></use></svg></span>
             <strong class="empty-state-title">Sem avaliações nos modelos selecionados</strong>
             <p class="empty-state-desc">Corre um dos 3 desafios no Neon, Hydrogen ou Claude e regista as notas para ver o gráfico radar e as barras comparativas em tempo real.</p>
             <div class="empty-state-actions">
               <button type="button" class="btn btn-primary btn-sm" data-lab-add-run="">+ Registar 1.ª Avaliação</button>
             </div>
           </div>`
    }
  `;
}

function renderComparisonCanvas({ title, axes, series }) {
  const legendHtml = series
    .map(
      (s) => `
      <div class="lab-legend-item">
        <span class="lab-model-dot" style="background:${sanitizeCssColor(s.color, "#38bdf8")}"></span>
        <strong>${escapeHtml(s.label)}</strong>
        ${s.subLabel ? `<small>${escapeHtml(s.subLabel)}</small>` : ""}
      </div>`
    )
    .join("");

  const barsHtml = axes
    .map((axis) => {
      const vals = series.map((s) => ({
        ...s,
        val: Number(s.values?.[axis.id] ?? 0),
      }));
      const sorted = [...vals].sort((a, b) => b.val - a.val);
      const topVal = sorted[0]?.val || 0;
      const gap = sorted.length >= 2 ? Math.round((sorted[0].val - sorted[1].val) * 10) / 10 : 0;

      return `
        <div class="lab-cmp-cat-card">
          <div class="lab-cmp-cat-head">
            <strong>${escapeHtml(axis.label)}</strong>
            ${
              topVal > 0 && gap > 0
                ? `<span class="lab-delta-badge">${escapeHtml(sorted[0].label)} +${formatScore(gap)}</span>`
                : topVal > 0 && sorted.length >= 2
                  ? '<span class="lab-delta-badge is-tie">Empate</span>'
                  : ""
            }
          </div>
          <div class="lab-cmp-bars-stack">
            ${vals
              .map((item) => {
                const pct = Math.min(100, (item.val / axis.max) * 100);
                const isWinner = topVal > 0 && item.val === topVal;
                const col = sanitizeCssColor(item.color, "#38bdf8");
                return `
                  <div class="lab-cmp-bar-row${isWinner ? " is-winner" : ""}">
                    <span class="lab-cmp-bar-name">${escapeHtml(item.label)}</span>
                    <div class="lab-cmp-bar-track">
                      <div class="lab-cmp-bar-fill" style="width:${pct}%;background:${col}"></div>
                    </div>
                    <strong class="lab-cmp-bar-val">${formatScore(item.val)}</strong>
                  </div>`;
              })
              .join("")}
          </div>
        </div>
      `;
    })
    .join("");

  return `
    <div class="lab-cmp-grid">
      <section class="bp-panel lab-radar-panel">
        <div class="bp-panel-head">
          <h2 class="bp-section-title">
            <svg class="icon"><use href="#i-bar-chart"></use></svg>
            <span>${escapeHtml(title)}</span>
          </h2>
        </div>
        <div class="lab-radar-wrap">${renderRadarSvg({ axes, series })}</div>
        <div class="lab-legend-row">${legendHtml}</div>
      </section>

      <section class="bp-panel lab-bars-panel">
        <div class="bp-panel-head">
          <h2 class="bp-section-title">
            <svg class="icon"><use href="#i-sliders"></use></svg>
            <span>Detalhe por Categoria</span>
          </h2>
          <span class="field-hint">Destaque automático do vencedor em cada métrica</span>
        </div>
        <div class="lab-cmp-cats-list">${barsHtml}</div>
      </section>
    </div>
  `;
}

/* ==================== TAB 3: CHALLENGES & PROMPTS ==================== */
function renderChallengesTab(lab, tools, container) {
  const { challenges, platforms, ui } = lab;
  const openDetailsSet = new Set(ui.openDetails || []);
  const checkState = ui.checklistState || {};
  const activePlat = getPlatformMeta(platforms, ui.launchPlatformId);
  const linkedTool = tools.find((t) => t.id === activePlat.toolId) || null;

  const platformBarHtml = `
    <div class="lab-ch-topbar">
      <div class="lab-ch-topbar-copy">
        <strong>Protocolo One-Shot:</strong>
        <span>envia o prompt (+ ficheiro anexo quando existir) numa conversa nova, sem mensagens de correção, e pontua o resultado.</span>
      </div>
      <div class="lab-ch-platform-pick">
        <label for="labLaunchPlatform">Abrir prompt em:</label>
        <select id="labLaunchPlatform" class="control-select select-sm">
          ${platforms
            .map(
              (p) =>
                `<option value="${escapeHtml(p.id)}" ${p.id === activePlat.id ? "selected" : ""}>${escapeHtml(p.name)}</option>`
            )
            .join("")}
        </select>
      </div>
    </div>
  `;

  const cardsHtml = challenges
    .map((ch) => {
      const rows = buildChallengeRanking(ch.id);
      const leader = rows.find((r) => r.rank === 1) || null;
      const testedCount = rows.filter((r) => r.run).length;

      const catsHtml = ch.categories
        .map(
          (cat, i) => `
          <div class="lab-crit-pill" title="${escapeHtml(cat.hint)}">
            <span class="lab-crit-num">${i + 1}</span>
            <strong>${escapeHtml(cat.name)}</strong>
            <small>${escapeHtml(cat.hint)}</small>
          </div>`
        )
        .join("");

      const checklistKey = `checklist:${ch.id}`;
      const checklistOpen = openDetailsSet.has(checklistKey) ? " open" : "";
      const checklistHtml = Array.isArray(ch.checklist) && ch.checklist.length
        ? `
          <details class="lab-details-box" data-lab-detail="${escapeHtml(checklistKey)}"${checklistOpen}>
            <summary>
              <svg class="icon"><use href="#i-shield"></use></svg>
              <span>Gabarito de Correção (${ch.checklist.length} falhas escondidas — não enviar à IA)</span>
            </summary>
            <div class="lab-checklist-body">
              ${ch.checklist
                .map(
                  (item, idx) => {
                    const ckKey = `${ch.id}:${idx}`;
                    const isChecked = checkState[ckKey] ? " checked" : "";
                    return `
                <label class="lab-check-item">
                  <input type="checkbox" data-lab-check="${escapeHtml(ckKey)}"${isChecked} />
                  <span>${escapeHtml(item)}</span>
                </label>`;
                  }
                )
                .join("")}
            </div>
          </details>`
        : "";

      return `
        <article class="lab-challenge-card">
          <div class="lab-ch-card-head">
            <div class="lab-ch-title-wrap">
              <span class="lab-ch-icon-box" aria-hidden="true">
                <svg class="icon"><use href="${escapeHtml(ch.icon)}"></use></svg>
              </span>
              <div>
                <div class="lab-ch-badge-row">
                  <span class="bp-code-tag">${escapeHtml(ch.code)}</span>
                  <span class="field-hint">${escapeHtml(ch.pillar)}</span>
                </div>
                <h2 class="lab-ch-title">${escapeHtml(ch.name)}</h2>
              </div>
            </div>

            <div class="lab-ch-leader-box">
              ${
                leader
                  ? `<span class="lab-leader-pill">
                       <svg class="icon"><use href="#i-trophy"></use></svg>
                       <span>${escapeHtml(leader.model.name)} · ${formatScore(leader.metrics.sum)}/50</span>
                     </span>`
                  : '<span class="bp-tok-chip">0 modelos avaliados</span>'
              }
              ${testedCount > 0 ? `<small class="field-hint">${testedCount} avaliado(s)</small>` : ""}
            </div>
          </div>

          <p class="lab-ch-desc">${escapeHtml(ch.description)}</p>

          <div class="lab-crit-grid">${catsHtml}</div>

          <div class="lab-ch-actions">
            ${
              linkedTool
                ? `<button type="button" class="btn btn-primary btn-sm" data-lab-copy-open="${escapeHtml(ch.id)}">
                     ${renderToolMiniLogo(linkedTool, 14, { framed: true })}
                     <span>Copiar Prompt + ${escapeHtml(activePlat.short)}</span>
                     <svg class="icon"><use href="#i-arrow-up-right"></use></svg>
                   </button>`
                : ""
            }
            <button type="button" class="btn btn-secondary btn-sm" data-lab-copy-prompt="${escapeHtml(ch.id)}">
              <svg class="icon"><use href="#i-copy"></use></svg>
              <span>Copiar Prompt</span>
            </button>
            ${
              ch.attachment
                ? `<button type="button" class="btn btn-outline btn-sm" data-lab-download-att="${escapeHtml(ch.id)}">
                     <svg class="icon"><use href="#i-paperclip"></use></svg>
                     <span>${escapeHtml(ch.attachment.label)}</span>
                   </button>`
                : `<span class="lab-no-attach-badge">
                     <svg class="icon"><use href="#i-zap"></use></svg>
                     <span>100% Procedural · Zero anexos</span>
                   </span>`
            }
            <button type="button" class="btn btn-outline btn-sm" data-lab-open-folder="${escapeHtml(ch.code)}" title="Abrir pasta Desafios/${escapeHtml(ch.code)}">
              <svg class="icon"><use href="#i-folder"></use></svg>
              <span>Abrir Pasta</span>
            </button>
            <button type="button" class="btn btn-outline btn-sm lab-rate-btn" data-lab-add-run="" data-lab-ch="${escapeHtml(ch.id)}">
              <svg class="icon"><use href="#i-plus"></use></svg>
              <span>Registar Nota</span>
            </button>
          </div>

          <details class="lab-details-box" data-lab-detail="prompt:${escapeHtml(ch.id)}"${openDetailsSet.has(`prompt:${ch.id}`) ? " open" : ""}>
            <summary>
              <svg class="icon"><use href="#i-file-text"></use></svg>
              <span>Ver Prompt Completo (${ch.prompt.split("\n").length} linhas)</span>
            </summary>
            <pre class="lab-prompt-pre">${escapeHtml(ch.prompt)}</pre>
          </details>

          ${checklistHtml}
        </article>
      `;
    })
    .join("");

  container.innerHTML = `
    ${platformBarHtml}
    <div class="lab-challenges-stack">${cardsHtml}</div>
  `;
  bindLogoFallbacks(container);
}

/* ==================== MAIN AI LAB ENTRYPOINT ==================== */
export function renderAiLabView({ root, titleEl, subtitleEl, tools, handlers }) {
  const lab = getLabState();
  const { ui, challenges, models, runs } = lab;

  titleEl.textContent = "AI Lab";
  subtitleEl.textContent = `Benchmark pessoal one-shot · ${models.length} modelos · ${challenges.length} desafios · ${runs.length} avaliações.`;

  if (!challenges.length) {
    root.innerHTML = isLabLoaded()
      ? `
        <div class="empty-state">
          <span class="empty-state-icon"><svg class="icon"><use href="#i-flask"></use></svg></span>
          <strong class="empty-state-title">AI Lab indisponível</strong>
          <p class="empty-state-desc">Verifica se o ficheiro <code>data/ailab.json</code> existe no projeto e recarrega.</p>
        </div>
      `
      : `
        <div class="empty-state">
          <span class="empty-state-icon"><svg class="icon"><use href="#i-flask"></use></svg></span>
          <strong class="empty-state-title">A carregar AI Lab...</strong>
          <p class="empty-state-desc">A preparar desafios, modelos e avaliações guardadas.</p>
        </div>
      `;
    return;
  }

  const shell = document.createElement("div");
  shell.className = "lab-shell";
  shell.innerHTML = `
    <div class="lab-top-nav">
      <div class="lab-main-tabs" role="tablist" aria-label="Secções do AI Lab">
        <button type="button" role="tab" class="lab-tab-btn${ui.tab === "rankings" ? " active" : ""}" data-lab-tab="rankings">
          <svg class="icon"><use href="#i-trophy"></use></svg>
          <span>Rankings</span>
          <span class="lab-tab-count">${runs.length}</span>
        </button>
        <button type="button" role="tab" class="lab-tab-btn${ui.tab === "compare" ? " active" : ""}" data-lab-tab="compare">
          <svg class="icon"><use href="#i-bar-chart"></use></svg>
          <span>Comparar</span>
        </button>
        <button type="button" role="tab" class="lab-tab-btn${ui.tab === "challenges" ? " active" : ""}" data-lab-tab="challenges">
          <svg class="icon"><use href="#i-flask"></use></svg>
          <span>Os 3 Desafios</span>
          <span class="lab-tab-count">${challenges.length}</span>
        </button>
      </div>

      <div class="lab-top-actions">
        <button type="button" class="btn btn-secondary btn-sm" id="labOpenDesafiosBtn" title="Abrir pasta local Desafios no explorador de ficheiros">
          <svg class="icon"><use href="#i-folder"></use></svg>
          <span>Pasta Desafios</span>
        </button>
        <button type="button" class="btn btn-primary btn-sm" id="labNewRunBtn">
          <svg class="icon"><use href="#i-plus"></use></svg>
          <span>Avaliar Modelo</span>
        </button>
        <button type="button" class="btn btn-secondary btn-sm" id="labNewModelBtn">
          <svg class="icon"><use href="#i-cpu"></use></svg>
          <span>+ Modelo</span>
        </button>
        <button type="button" class="icon-btn" id="labExportBtn" title="Exportar dados do AI Lab (.json)" aria-label="Exportar AI Lab">
          <svg class="icon"><use href="#i-download"></use></svg>
        </button>
        <button type="button" class="icon-btn" id="labImportBtn" title="Importar dados do AI Lab (.json)" aria-label="Importar AI Lab">
          <svg class="icon"><use href="#i-upload"></use></svg>
        </button>
      </div>
    </div>

    <div class="lab-tab-body" id="labTabBody"></div>
  `;

  root.appendChild(shell);
  const bodyEl = shell.querySelector("#labTabBody");

  if (ui.tab === "rankings") renderRankingsTab(lab, bodyEl);
  else if (ui.tab === "compare") renderCompareTab(lab, bodyEl);
  else renderChallengesTab(lab, tools, bodyEl);

  // Wire top-level navigation & action buttons
  shell.querySelectorAll("[data-lab-tab]").forEach((btn) => {
    btn.addEventListener("click", () => updateLabUi({ tab: btn.dataset.labTab }));
  });
  shell.querySelector("#labOpenDesafiosBtn").addEventListener("click", () => handlers.onOpenDesafiosFolder(""));
  shell.querySelector("#labNewRunBtn").addEventListener("click", () => handlers.onOpenRunModal({}));
  shell.querySelector("#labNewModelBtn").addEventListener("click", () => handlers.onOpenModelModal(null));
  shell.querySelector("#labExportBtn").addEventListener("click", handlers.onExportLab);
  shell.querySelector("#labImportBtn").addEventListener("click", handlers.onImportLab);

  // Event delegation inside tab body
  bodyEl.addEventListener("click", async (e) => {
    const scopeBtn = e.target.closest("[data-lab-scope]");
    if (scopeBtn) {
      updateLabUi({ rankingScope: scopeBtn.dataset.labScope });
      return;
    }

    const addRunBtn = e.target.closest("[data-lab-add-run]");
    if (addRunBtn) {
      e.stopPropagation();
      handlers.onOpenRunModal({
        modelId: addRunBtn.dataset.labAddRun || undefined,
        challengeId: addRunBtn.dataset.labCh || (ui.rankingScope !== "global" ? ui.rankingScope : undefined),
      });
      return;
    }

    const editRunBtn = e.target.closest("[data-lab-edit-run]");
    if (editRunBtn) {
      e.stopPropagation();
      const run = getLabState().runs.find((r) => r.id === editRunBtn.dataset.labEditRun);
      if (run) handlers.onOpenRunModal({ run });
      return;
    }

    const delRunBtn = e.target.closest("[data-lab-del-run]");
    if (delRunBtn) {
      e.stopPropagation();
      if (delRunBtn.dataset.confirming === "1") {
        deleteLabRun(delRunBtn.dataset.labDelRun);
        handlers.onToast("Avaliação removida.");
        return;
      }
      delRunBtn.dataset.confirming = "1";
      delRunBtn.classList.add("is-confirming");
      delRunBtn.innerHTML = '<svg class="icon"><use href="#i-check"></use></svg>';
      delRunBtn.title = "Clica novamente para confirmar remoção";
      setTimeout(() => {
        if (delRunBtn.isConnected) {
          delRunBtn.dataset.confirming = "0";
          delRunBtn.classList.remove("is-confirming");
          delRunBtn.innerHTML = '<svg class="icon"><use href="#i-trash"></use></svg>';
          delRunBtn.title = "Apagar avaliação (2 cliques)";
        }
      }, 2600);
      return;
    }

    const officialBtn = e.target.closest("[data-lab-set-official]");
    if (officialBtn) {
      e.stopPropagation();
      setRunOfficial(officialBtn.dataset.labSetOfficial);
      handlers.onToast("Avaliação definida como Oficial no ranking.");
      return;
    }

    const editModelBtn = e.target.closest("[data-lab-edit-model]");
    if (editModelBtn) {
      e.stopPropagation();
      const model = getLabState().models.find((m) => m.id === editModelBtn.dataset.labEditModel);
      if (model) handlers.onOpenModelModal(model);
      return;
    }

    const cmpEffortBtn = e.target.closest("[data-lab-compare-effort]");
    if (cmpEffortBtn) {
      e.stopPropagation();
      updateLabUi({
        tab: "compare",
        compareMode: "effort",
        compareEffortModelId: cmpEffortBtn.dataset.labCompareEffort,
      });
      return;
    }

    const expandRow = e.target.closest("[data-lab-expand]");
    if (expandRow) {
      const mid = expandRow.dataset.labExpand;
      updateLabUi({ expandedModelId: getLabState().ui.expandedModelId === mid ? null : mid });
      return;
    }

    const cmpModeBtn = e.target.closest("[data-lab-cmp-mode]");
    if (cmpModeBtn) {
      updateLabUi({ compareMode: cmpModeBtn.dataset.labCmpMode });
      return;
    }

    const cmpScopeBtn = e.target.closest("[data-lab-cmp-scope]");
    if (cmpScopeBtn) {
      updateLabUi({ compareScope: cmpScopeBtn.dataset.labCmpScope });
      return;
    }

    const cmpToggleBtn = e.target.closest("[data-lab-cmp-toggle]");
    if (cmpToggleBtn) {
      toggleCompareModel(cmpToggleBtn.dataset.labCmpToggle);
      return;
    }

    const copyPromptBtn = e.target.closest("[data-lab-copy-prompt]");
    if (copyPromptBtn) {
      const ch = getLabState().challenges.find((c) => c.id === copyPromptBtn.dataset.labCopyPrompt);
      if (ch) {
        await handlers.onCopyText(ch.prompt, `Prompt do ${ch.code} (${ch.shortName}) copiado.`);
      }
      return;
    }

    const openFolderBtn = e.target.closest("[data-lab-open-folder]");
    if (openFolderBtn) {
      await handlers.onOpenDesafiosFolder(openFolderBtn.dataset.labOpenFolder || "");
      return;
    }

    const downloadAttBtn = e.target.closest("[data-lab-download-att]");
    if (downloadAttBtn) {
      await handlers.onDownloadAttachment(downloadAttBtn.dataset.labDownloadAtt);
      return;
    }

    const copyOpenBtn = e.target.closest("[data-lab-copy-open]");
    if (copyOpenBtn) {
      const st = getLabState();
      const ch = st.challenges.find((c) => c.id === copyOpenBtn.dataset.labCopyOpen);
      const plat = getPlatformMeta(st.platforms, st.ui.launchPlatformId);
      const tool = tools.find((t) => t.id === plat.toolId);
      if (ch && tool) {
        await handlers.onCopyAndOpen(ch.prompt, tool, ch.code);
      }
    }
  });

  // Keyboard accessibility on expandable rows
  bodyEl.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    const expandRow = e.target.closest("[data-lab-expand]");
    if (expandRow && e.target === expandRow) {
      e.preventDefault();
      const mid = expandRow.dataset.labExpand;
      updateLabUi({ expandedModelId: getLabState().ui.expandedModelId === mid ? null : mid });
    }
  });

  // Persist open <details> sub-menus across refresh (toggle does not bubble -> capture=true)
  bodyEl.addEventListener(
    "toggle",
    (e) => {
      const det = e.target;
      if (det instanceof HTMLDetailsElement && det.dataset.labDetail) {
        setLabDetailOpen(det.dataset.labDetail, det.open);
      }
    },
    true
  );

  // Select & checklist change handlers
  bodyEl.addEventListener("change", (e) => {
    const checkKey = e.target?.dataset?.labCheck;
    if (checkKey) {
      setLabChecklistItem(checkKey, e.target.checked);
      return;
    }
    const id = e.target.id;
    if (id === "labProviderFilter") updateLabUi({ providerFilter: e.target.value });
    else if (id === "labPlatformFilter") updateLabUi({ platformFilter: e.target.value });
    else if (id === "labGlobalSort") updateLabUi({ globalSort: e.target.value });
    else if (id === "labEffortModelSelect") updateLabUi({ compareEffortModelId: e.target.value });
    else if (id === "labEffortChallengeSelect") updateLabUi({ compareEffortChallengeId: e.target.value });
    else if (id === "labLaunchPlatform") updateLabUi({ launchPlatformId: e.target.value });
  });
}
