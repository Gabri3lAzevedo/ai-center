/**
 * AI Center v8.1 — Novo "AI Lab" Live (Visual, Interativo & Menos Overwhelming)
 * - Hero "The One in the Lead" com anel SVG de pontuação, medalhão de logo e 5 mini-líderes clicáveis.
 * - Barra de Foco (Visão Geral | Leaderboard | Pareto | Evolução | Radar) para ver tudo ou focar 1 gráfico.
 * - Prevenção real de colisões nos rótulos do Pareto + tooltips interativos ao passar o rato / tocar.
 * - Destaque interativo (hover highlight) nas séries do Radar e da Evolução.
 */

import { escapeHtml, foldText } from "../utils.js";
import {
  getAiIntelState,
  refreshAiIntel,
  setLabMode,
  toggleCompareModelId,
  setCompareModelIds,
} from "../aiIntel.js";

const FOCUS_TABS = [
  { id: "overview", label: "Visão Geral" },
  { id: "leaderboard", label: "Leaderboard" },
  { id: "pareto", label: "Qualidade vs. Preço" },
  { id: "history", label: "Evolução" },
  { id: "radar", label: "Comparador Radar" },
];

const LEADERBOARD_TABS = [
  { id: "overall", label: "Global", getScore: (m) => m.composite_score },
  { id: "coding", label: "Coding", getScore: (m) => m.axes?.coding ?? null },
  { id: "agentic", label: "Agentic", getScore: (m) => m.axes?.agentic ?? null },
  { id: "reasoning", label: "Reasoning", getScore: (m) => m.axes?.reasoning ?? null },
  { id: "design_ui", label: "Design UI", getScore: (m) => m.axes?.design_ui ?? null },
  { id: "open_weight", label: "Open-Weight", getScore: (m) => (m.is_open_weight ? m.composite_score : null) },
];

const RADAR_AXES = [
  { key: "coding", label: "Coding" },
  { key: "overall_arena", label: "Arena" },
  { key: "agentic", label: "Agentic" },
  { key: "reasoning", label: "Reasoning" },
  { key: "design_ui", label: "Design UI" },
];

const viewUi = {
  focusTab: "overview",
  lbTab: "overall",
  lbSearch: "",
  lbOnlyMulti: true,
  lbExpandedId: null,
  scatterSelectedId: null,
};

function fmtPrice(val) {
  if (val === null || val === undefined || !Number.isFinite(Number(val))) return "—";
  const n = Number(val);
  if (n === 0) return "Free";
  if (n < 0.1) return `$${n.toFixed(3)}`;
  if (n < 10) return `$${n.toFixed(2)}`;
  return `$${n.toFixed(1)}`;
}

function fmtContext(ctx) {
  if (!ctx || !Number.isFinite(Number(ctx))) return "—";
  const n = Number(ctx);
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n % 1_000_000 === 0 ? 0 : 1)}M`;
  return `${Math.round(n / 1000)}k`;
}

function fmtRelativeIso(iso) {
  if (!iso) return "";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  const diffMin = Math.max(0, Math.round((Date.now() - ms) / 60000));
  if (diffMin < 2) return "agora mesmo";
  if (diffMin < 60) return `há ${diffMin}m`;
  const diffH = Math.round(diffMin / 60);
  if (diffH < 24) return `há ${diffH}h`;
  return new Date(ms).toLocaleDateString("pt-PT", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
}

function renderProviderMark(model, size = 18) {
  if (model?.logo) {
    return `<img class="intel-prov-logo" src="${escapeHtml(model.logo)}" alt="" width="${size}" height="${size}" loading="lazy" />`;
  }
  const color = escapeHtml(model?.color || "#94a3b8");
  const initial = escapeHtml(String(model?.provider_name || model?.name || "?").trim().slice(0, 1).toUpperCase());
  if (size >= 28) {
    return `<span class="intel-prov-monogram" style="--mono-col:${color};width:${size}px;height:${size}px">${initial}</span>`;
  }
  return `<span class="intel-prov-dot" style="background:${color}"></span>`;
}

function renderScoreGaugeSvg(scoreVal, color) {
  const score = Math.max(0, Math.min(100, Number(scoreVal || 0)));
  const r = 34;
  const circ = 2 * Math.PI * r;
  const dash = ((score / 100) * circ).toFixed(1);
  return `
    <div class="intel-gauge-wrap">
      <svg viewBox="0 0 88 88" class="intel-gauge-svg" aria-hidden="true">
        <circle cx="44" cy="44" r="${r}" class="intel-gauge-track" />
        <circle cx="44" cy="44" r="${r}" class="intel-gauge-fill" stroke="${escapeHtml(color || "var(--accent)")}" stroke-dasharray="${dash} ${circ.toFixed(1)}" transform="rotate(-90 44 44)" />
      </svg>
      <div class="intel-gauge-center">
        <strong>${score.toFixed(1)}</strong>
        <span>/100</span>
      </div>
    </div>
  `;
}

function renderDeltaChip(delta) {
  const n = Number(delta || 0);
  if (!n) return "";
  if (n > 0) return `<span class="intel-delta is-up" title="Subiu ${n} posição(ões) em 7d">▲ +${n}</span>`;
  return `<span class="intel-delta is-down" title="Desceu ${Math.abs(n)} posição(ões) em 7d">▼ ${n}</span>`;
}

function renderSourcesHealthStrip(health) {
  const defs = [
    { key: "openrouter_aa", label: "OpenRouter · AA" },
    { key: "livebench", label: "LiveBench 2.0" },
    { key: "lmarena", label: "LMArena" },
  ];
  return defs
    .map((d) => {
      const h = (health || {})[d.key] || {};
      const st = h.status === "ok" ? "ok" : h.status === "stale" ? "stale" : "err";
      const extra = h.release_date || h.publish_date || "";
      const tip = extra ? `${d.label}: ${st} (${extra})` : `${d.label}: ${st}`;
      return `<span class="intel-src-pill is-${st}" title="${escapeHtml(tip)}"><i class="intel-src-dot"></i>${escapeHtml(d.label)}</span>`;
    })
    .join("");
}

function renderHeroLead(bm) {
  const leaders = bm.leaders || {};
  const lead = leaders.overall;
  if (!lead) return "";

  const leadFull = (bm.models || []).find((m) => m.canonical_id === lead.canonical_id) || lead;
  const subLeaders = [
    { key: "coding", label: "Código", tab: "coding", data: leaders.coding },
    { key: "agentic", label: "Agêntico", tab: "agentic", data: leaders.agentic },
    { key: "reasoning", label: "Raciocínio", tab: "reasoning", data: leaders.reasoning },
    { key: "open_weight", label: "Open-Weight", tab: "open_weight", data: leaders.open_weight },
    { key: "best_value", label: "Valor ≤ $3", tab: "overall", data: leaders.best_value },
  ].filter((x) => x.data);

  return `
    <section class="intel-hero-card" style="--lead-color:${escapeHtml(lead.color || "var(--accent)")}">
      <div class="intel-hero-top">
        <div class="intel-hero-left">
          <div class="intel-hero-eyebrow">
            <span class="intel-crown-pill">
              <svg class="icon"><use href="#i-trophy"></use></svg>
              <span>THE ONE IN THE LEAD</span>
            </span>
            ${lead.effort_tier ? `<span class="intel-effort-pill">${escapeHtml(lead.effort_tier)}</span>` : ""}
            ${renderDeltaChip(lead.rank_delta_7d)}
          </div>
          <div class="intel-hero-title-row">
            <div class="intel-hero-medallion">${renderProviderMark(lead, 34)}</div>
            <div class="intel-hero-names">
              <h2 class="intel-hero-model">${escapeHtml(lead.name)}</h2>
              <span class="intel-hero-prov">${escapeHtml(lead.provider_name || lead.provider)} · ${escapeHtml(lead.sources_count || 0)}/3 fontes independentes</span>
            </div>
          </div>
          <div class="intel-hero-metrics">
            <span class="intel-meta-chip"><strong>${fmtPrice(lead.blended_per_1m)}</strong>/1M</span>
            <span class="intel-meta-chip">Ctx <strong>${fmtContext(lead.context_length)}</strong></span>
            ${leadFull.benchmarks?.lmarena?.text_elo ? `<span class="intel-meta-chip">Elo <strong>${Math.round(leadFull.benchmarks.lmarena.text_elo)}</strong></span>` : ""}
            ${leadFull.benchmarks?.livebench?.overall ? `<span class="intel-meta-chip">LB 2.0 <strong>${leadFull.benchmarks.livebench.overall}</strong></span>` : ""}
            ${leadFull.benchmarks?.artificial_analysis?.intelligence_index ? `<span class="intel-meta-chip">AA <strong>${leadFull.benchmarks.artificial_analysis.intelligence_index}</strong></span>` : ""}
          </div>
        </div>
        <div class="intel-hero-gauge-col">
          ${renderScoreGaugeSvg(lead.composite_score || lead.score, lead.color)}
          <span class="intel-hero-score-den">Índice Global</span>
        </div>
      </div>

      <div class="intel-subleaders-grid">
        ${subLeaders
          .map(
            (sl) => `
          <button type="button" class="intel-subleader-card" style="--sub-col:${escapeHtml(sl.data.color || "var(--accent)")}" data-jump-tab="${escapeHtml(sl.tab)}" data-focus-model="${escapeHtml(sl.data.canonical_id)}">
            <span class="intel-subleader-kicker">${escapeHtml(sl.label)}</span>
            <div class="intel-subleader-row">
              ${renderProviderMark(sl.data, 18)}
              <strong class="intel-subleader-name">${escapeHtml(sl.data.name)}</strong>
            </div>
            <div class="intel-subleader-foot">
              <span class="intel-subleader-score">${Number(sl.data.score || 0).toFixed(1)}</span>
              <span class="intel-subleader-price">${fmtPrice(sl.data.blended_per_1m)}/1M</span>
            </div>
          </button>`
          )
          .join("")}
      </div>
    </section>
  `;
}

function renderChart1Leaderboard(bm, compareSet, { focused = false } = {}) {
  const activeTab = LEADERBOARD_TABS.find((t) => t.id === viewUi.lbTab) || LEADERBOARD_TABS[0];
  const q = foldText(viewUi.lbSearch.trim());

  let list = (bm.models || [])
    .map((m) => ({ model: m, score: activeTab.getScore(m) }))
    .filter((x) => x.score !== null && x.score !== undefined);

  if (viewUi.lbOnlyMulti) {
    const multi = list.filter((x) => Number(x.model.sources_count || 0) >= 2);
    if (multi.length >= 5) list = multi;
  }
  if (q) {
    list = list.filter((x) => {
      const hay = foldText(`${x.model.name} ${x.model.provider_name} ${x.model.canonical_id}`);
      return hay.includes(q);
    });
  }
  list.sort((a, b) => b.score - a.score || (b.model.sources_count || 0) - (a.model.sources_count || 0));
  const limit = focused ? 40 : 7;
  const shown = list.slice(0, limit);
  const maxVal = shown.length ? Math.max(...shown.map((x) => x.score), 100) : 100;

  return `
    <article class="intel-chart-card${focused ? " is-focused" : ""}">
      <div class="intel-card-head">
        <div>
          <h3 class="intel-card-title">1. Leaderboard por Categoria</h3>
          <p class="intel-card-sub">${focused ? `${list.length} modelos ordenados · clica numa linha para ver métricas brutas` : `Top ${shown.length} em ${activeTab.label} · clica numa linha ou em + para o Radar`}</p>
        </div>
        <div class="intel-head-tools">
          <label class="intel-mini-toggle" title="Exigir pelo menos 2 fontes independentes">
            <input type="checkbox" id="intelLbOnlyMulti" ${viewUi.lbOnlyMulti ? "checked" : ""} />
            <span>≥2 fontes</span>
          </label>
          <button type="button" class="intel-expand-btn" data-set-focus="${focused ? "overview" : "leaderboard"}" title="${focused ? "Voltar à Visão Geral" : "Expandir Leaderboard"}">
            ${focused ? "↙ Geral" : "⤢"}
          </button>
        </div>
      </div>

      <div class="intel-lb-controls">
        <div class="intel-tabs-row" role="tablist">
          ${LEADERBOARD_TABS.map(
            (t) => `<button type="button" class="intel-tab-pill${t.id === activeTab.id ? " active" : ""}" data-lb-tab="${t.id}">${escapeHtml(t.label)}</button>`
          ).join("")}
        </div>
        ${
          focused || viewUi.lbSearch
            ? `<input type="search" class="intel-search-sm" id="intelLbSearch" placeholder="Filtrar modelo ou laboratório..." value="${escapeHtml(viewUi.lbSearch)}" autocomplete="off" />`
            : ""
        }
      </div>

      <div class="intel-lb-list${focused ? " is-tall" : ""}">
        ${
          shown.length
            ? shown
                .map((item, idx) => {
                  const m = item.model;
                  const pct = Math.max(8, Math.min(100, (item.score / maxVal) * 100));
                  const inCmp = compareSet.has(m.canonical_id);
                  const isExp = viewUi.lbExpandedId === m.canonical_id;
                  const lm = m.benchmarks?.lmarena;
                  const lb = m.benchmarks?.livebench;
                  const aa = m.benchmarks?.artificial_analysis;
                  return `
                  <div class="intel-lb-row${isExp ? " is-expanded" : ""}" data-lb-expand="${escapeHtml(m.canonical_id)}">
                    <div class="intel-lb-main">
                      <span class="intel-lb-rank${idx === 0 ? " is-gold" : idx === 1 ? " is-silver" : idx === 2 ? " is-bronze" : ""}">#${idx + 1}</span>
                      <div class="intel-lb-ident">
                        <div class="intel-lb-name-line">
                          ${renderProviderMark(m, 16)}
                          <strong class="intel-lb-name">${escapeHtml(m.name)}</strong>
                          ${m.is_open_weight ? `<span class="intel-ow-tag">Open</span>` : ""}
                        </div>
                        <div class="intel-lb-bar-track">
                          <div class="intel-lb-bar-fill" style="width:${pct.toFixed(1)}%;background:${escapeHtml(m.color || "var(--accent)")}"></div>
                        </div>
                      </div>
                      <div class="intel-lb-right">
                        <strong class="intel-lb-score">${Number(item.score).toFixed(1)}</strong>
                        <span class="intel-lb-meta">${fmtPrice(m.pricing?.blended_per_1m)}</span>
                      </div>
                      <button type="button" class="intel-cmp-btn${inCmp ? " is-active" : ""}" data-toggle-compare="${escapeHtml(m.canonical_id)}" title="${inCmp ? "Remover do Radar" : "Adicionar ao Radar (máx. 4)"}">
                        ${inCmp ? "✓" : "+"}
                      </button>
                    </div>
                    ${
                      isExp
                        ? `<div class="intel-lb-drawer">
                             <span><strong>Contexto:</strong> ${fmtContext(m.context_length)}</span>
                             <span><strong>In/Out:</strong> ${fmtPrice(m.pricing?.input_per_1m)} / ${fmtPrice(m.pricing?.output_per_1m)}</span>
                             ${lm?.text_elo ? `<span><strong>LMArena:</strong> ${lm.text_elo} (#${lm.text_rank || "?"})</span>` : ""}
                             ${lm?.webdev_elo ? `<span><strong>WebDev:</strong> ${lm.webdev_elo}</span>` : ""}
                             ${lm?.agent_score ? `<span><strong>Agent:</strong> ${lm.agent_score}%</span>` : ""}
                             ${lb?.overall ? `<span><strong>LB 2.0:</strong> ${lb.overall}</span>` : ""}
                             ${aa?.intelligence_index ? `<span><strong>AA:</strong> ${aa.intelligence_index} / ${aa.coding_agent_index ?? "—"}</span>` : ""}
                           </div>`
                        : ""
                    }
                  </div>`;
                })
                .join("")
            : `<p class="intel-empty-hint">Nenhum modelo corresponde ao filtro atual.</p>`
        }
      </div>

      ${
        !focused && list.length > shown.length
          ? `<button type="button" class="intel-card-more-btn" data-set-focus="leaderboard">Explorar todos os ${list.length} modelos →</button>`
          : ""
      }
    </article>
  `;
}

function selectNonOverlappingLabels(points, { maxLabels = 5, minDx = 68, minDy = 17 } = {}) {
  // Ordena por composite_score desc para priorizar os modelos de topo e evita sobreposição entre rótulos
  const sorted = [...points].sort((a, b) => b.score - a.score);
  const placed = [];
  for (const pt of sorted) {
    if (placed.length >= maxLabels) break;
    // Tenta 3 posições candidatas: cima-direita, cima-esquerda, baixo-direita
    const candidates = [
      { lx: pt.x + 8, ly: pt.y - 7, anchor: "start" },
      { lx: pt.x - 8, ly: pt.y - 7, anchor: "end" },
      { lx: pt.x + 8, ly: pt.y + 14, anchor: "start" },
    ];
    for (const c of candidates) {
      if (c.anchor === "start" && c.lx > 440) continue;
      if (c.anchor === "end" && c.lx < 110) continue;
      if (c.ly < 18 || c.ly > 260) continue;
      const collides = placed.some((p) => Math.abs(p.lx - c.lx) < minDx && Math.abs(p.ly - c.ly) < minDy);
      if (!collides) {
        placed.push({ ...pt, ...c });
        break;
      }
    }
  }
  return placed;
}

function renderChart2ParetoScatter(bm, { focused = false } = {}) {
  const models = (bm.models || []).filter(
    (m) =>
      m.composite_score !== null &&
      m.pricing?.blended_per_1m !== null &&
      Number(m.pricing?.blended_per_1m) > 0 &&
      Number(m.sources_count || 0) >= 2
  );
  const paretoSet = new Set(bm.pareto_frontier_ids || []);

  if (models.length < 3) {
    return `
      <article class="intel-chart-card">
        <div class="intel-card-head">
          <div>
            <h3 class="intel-card-title">2. Qualidade vs. Preço (Pareto)</h3>
            <p class="intel-card-sub">Aguardando modelos com preço e benchmarks múltiplos</p>
          </div>
        </div>
        <p class="intel-empty-hint">Sem dados de preço suficientes nesta recolha.</p>
      </article>
    `;
  }

  const W = 540;
  const H = focused ? 350 : 292;
  const padL = 42;
  const padR = 24;
  const padT = 22;
  const padB = 34;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const prices = models.map((m) => Number(m.pricing.blended_per_1m));
  const scores = models.map((m) => Number(m.composite_score));
  const minLogP = Math.log10(Math.max(0.05, Math.min(...prices) * 0.72));
  const maxLogP = Math.log10(Math.max(20, Math.max(...prices) * 1.35));
  const minS = Math.max(20, Math.floor((Math.min(...scores) - 5) / 10) * 10);
  const maxS = Math.min(100, Math.ceil((Math.max(...scores) + 4) / 5) * 5);

  const mapX = (p) => padL + ((Math.log10(Math.max(0.05, p)) - minLogP) / Math.max(0.01, maxLogP - minLogP)) * plotW;
  const mapY = (s) => padT + plotH - ((s - minS) / Math.max(1, maxS - minS)) * plotH;

  const paretoModels = models
    .filter((m) => paretoSet.has(m.canonical_id))
    .sort((a, b) => Number(a.pricing.blended_per_1m) - Number(b.pricing.blended_per_1m));
  const paretoPts = paretoModels.map((m) => ({
    id: m.canonical_id,
    name: m.name,
    score: Number(m.composite_score),
    x: mapX(Number(m.pricing.blended_per_1m)),
    y: mapY(Number(m.composite_score)),
  }));
  const paretoPolyline = paretoPts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
  const cleanLabels = selectNonOverlappingLabels(paretoPts, { maxLabels: focused ? 8 : 5 });

  const xTicks = [0.1, 0.5, 1, 3, 10, 30].filter((t) => Math.log10(t) >= minLogP - 0.05 && Math.log10(t) <= maxLogP + 0.05);
  const ySteps = 4;
  const yTicks = Array.from({ length: ySteps + 1 }, (_, i) => Math.round(minS + ((maxS - minS) * i) / ySteps));

  const selectedModel =
    models.find((m) => m.canonical_id === viewUi.scatterSelectedId) ||
    paretoModels[paretoModels.length - 1] ||
    models[0];

  return `
    <article class="intel-chart-card${focused ? " is-focused" : ""}">
      <div class="intel-card-head">
        <div>
          <h3 class="intel-card-title">2. Qualidade vs. Preço (Pareto)</h3>
          <p class="intel-card-sub">Passa o rato ou toca em qualquer ponto para inspecionar · linha = fronteira ótima</p>
        </div>
        <div class="intel-head-tools">
          <span class="intel-pareto-badge">${paretoModels.length} na fronteira</span>
          <button type="button" class="intel-expand-btn" data-set-focus="${focused ? "overview" : "pareto"}" title="${focused ? "Voltar à Visão Geral" : "Expandir Gráfico"}">
            ${focused ? "↙ Geral" : "⤢"}
          </button>
        </div>
      </div>

      <div class="intel-svg-box intel-scatter-wrap">
        <svg viewBox="0 0 ${W} ${H}" class="intel-chart-svg" role="img" aria-label="Gráfico Qualidade versus Preço">
          ${yTicks
            .map((yv) => {
              const y = mapY(yv).toFixed(1);
              return `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" class="intel-grid-line" />
                      <text x="${padL - 7}" y="${Number(y) + 3.5}" text-anchor="end" class="intel-axis-lbl">${yv}</text>`;
            })
            .join("")}
          ${xTicks
            .map((xv) => {
              const x = mapX(xv).toFixed(1);
              return `<line x1="${x}" y1="${padT}" x2="${x}" y2="${H - padB}" class="intel-grid-line" />
                      <text x="${x}" y="${H - padB + 16}" text-anchor="middle" class="intel-axis-lbl">$${xv}</text>`;
            })
            .join("")}
          <text x="${padL + plotW / 2}" y="${H - 4}" text-anchor="middle" class="intel-axis-title">Preço blended USD / 1M tokens (escala log)</text>

          ${paretoPts.length >= 2 ? `<polyline points="${paretoPolyline}" fill="none" class="intel-pareto-line" />` : ""}

          ${models
            .map((m) => {
              const x = mapX(Number(m.pricing.blended_per_1m)).toFixed(1);
              const y = mapY(Number(m.composite_score)).toFixed(1);
              const isPareto = paretoSet.has(m.canonical_id);
              const isSel = selectedModel && selectedModel.canonical_id === m.canonical_id;
              const r = isSel ? 7.2 : isPareto ? 5.8 : 4.2;
              return `
                <g class="intel-scatter-dot${isSel ? " is-selected" : ""}" data-scatter-id="${escapeHtml(m.canonical_id)}" data-scatter-name="${escapeHtml(m.name)}" data-scatter-score="${escapeHtml(m.composite_score)}" data-scatter-price="${escapeHtml(fmtPrice(m.pricing.blended_per_1m))}" data-scatter-ctx="${escapeHtml(fmtContext(m.context_length))}" data-scatter-pareto="${isPareto ? "1" : "0"}" tabindex="0">
                  <circle cx="${x}" cy="${y}" r="11" fill="transparent" />
                  <circle class="intel-dot-vis" cx="${x}" cy="${y}" r="${r}" fill="${escapeHtml(m.color || "#38bdf8")}" stroke="${isPareto || isSel ? "#ffffff" : "rgba(0,0,0,0.65)"}" stroke-width="${isSel ? 2.4 : isPareto ? 1.5 : 1}" opacity="${isPareto || isSel ? "1" : "0.72"}" />
                </g>`;
            })
            .join("")}

          ${cleanLabels
            .map(
              (lb) => `<text x="${lb.lx.toFixed(1)}" y="${lb.ly.toFixed(1)}" text-anchor="${lb.anchor}" class="intel-point-lbl">${escapeHtml(lb.name.slice(0, 17))}</text>`
            )
            .join("")}
        </svg>
        <div class="intel-float-tooltip hidden" id="intelScatterTooltip" role="status"></div>
      </div>

      ${
        selectedModel
          ? `<div class="intel-scatter-foot">
               <div class="intel-scatter-sel">
                 ${renderProviderMark(selectedModel, 18)}
                 <strong>${escapeHtml(selectedModel.name)}</strong>
                 ${paretoSet.has(selectedModel.canonical_id) ? `<span class="intel-pareto-tag">Pareto Ótimo</span>` : ""}
               </div>
               <div class="intel-scatter-vals">
                 <span>Índice <strong>${selectedModel.composite_score}</strong></span>
                 <span><strong>${fmtPrice(selectedModel.pricing?.blended_per_1m)}</strong>/1M</span>
                 <span>Ctx <strong>${fmtContext(selectedModel.context_length)}</strong></span>
                 <button type="button" class="btn btn-outline btn-xs" data-toggle-compare="${escapeHtml(selectedModel.canonical_id)}">+ Radar</button>
               </div>
             </div>`
          : ""
      }
    </article>
  `;
}

function renderChart3History(bm, history, { focused = false } = {}) {
  const snaps = Array.isArray(history?.snapshots) ? history.snapshots : [];
  const topProvs = ["anthropic", "openai", "google", "deepseek", "meta", "xai"];
  const provMetaMap = new Map();
  for (const m of bm.models || []) {
    if (!provMetaMap.has(m.provider)) {
      provMetaMap.set(m.provider, {
        name: m.provider_name || m.provider,
        color: m.color || "#94a3b8",
        logo: m.logo || null,
      });
    }
  }

  if (snaps.length < 2) {
    const latest = snaps[0]?.top_by_provider || {};
    const rows = Object.entries(latest)
      .map(([prov, info]) => ({
        prov,
        provName: provMetaMap.get(prov)?.name || prov,
        color: provMetaMap.get(prov)?.color || "#94a3b8",
        logo: provMetaMap.get(prov)?.logo || null,
        name: info?.name || info?.id || prov,
        score: Number(info?.score || 0),
      }))
      .filter((r) => r.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, focused ? 12 : 6);

    return `
      <article class="intel-chart-card${focused ? " is-focused" : ""}">
        <div class="intel-card-head">
          <div>
            <h3 class="intel-card-title">3. Evolução por Laboratório</h3>
            <p class="intel-card-sub">Dia 1 registado (${escapeHtml(snaps[0]?.date || "hoje")}) · o gráfico de linhas nasce automaticamente amanhã</p>
          </div>
          <div class="intel-head-tools">
            <span class="intel-hist-badge">1 snapshot</span>
            <button type="button" class="intel-expand-btn" data-set-focus="${focused ? "overview" : "history"}" title="${focused ? "Voltar à Visão Geral" : "Expandir"}">
              ${focused ? "↙ Geral" : "⤢"}
            </button>
          </div>
        </div>

        <div class="intel-prov-bars">
          ${rows
            .map(
              (r) => `
            <div class="intel-prov-bar-row">
              <div class="intel-prov-bar-head">
                <span class="intel-prov-bar-lbl">${renderProviderMark({ logo: r.logo, color: r.color, provider_name: r.provName }, 16)}<strong>${escapeHtml(r.provName)}</strong> <small>${escapeHtml(r.name)}</small></span>
                <strong class="intel-prov-bar-val">${r.score.toFixed(1)}</strong>
              </div>
              <div class="intel-lb-bar-track">
                <div class="intel-lb-bar-fill" style="width:${Math.min(100, r.score).toFixed(1)}%;background:${escapeHtml(r.color)}"></div>
              </div>
            </div>`
            )
            .join("")}
        </div>
      </article>
    `;
  }

  const W = 540;
  const H = focused ? 330 : 265;
  const padL = 38;
  const padR = 16;
  const padT = 18;
  const padB = 30;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const recentSnaps = snaps.slice(-60);
  const series = topProvs
    .map((prov) => {
      const pts = recentSnaps
        .map((s, idx) => {
          const val = s?.top_by_provider?.[prov]?.score;
          return val !== undefined && val !== null ? { idx, date: s.date, score: Number(val) } : null;
        })
        .filter(Boolean);
      return {
        prov,
        name: provMetaMap.get(prov)?.name || prov,
        color: provMetaMap.get(prov)?.color || "#94a3b8",
        pts,
      };
    })
    .filter((s) => s.pts.length >= 2);

  const allScores = series.flatMap((s) => s.pts.map((p) => p.score));
  const minS = Math.max(30, Math.floor((Math.min(...allScores, 60) - 5) / 10) * 10);
  const maxS = Math.min(100, Math.ceil((Math.max(...allScores, 95) + 3) / 5) * 5);

  const mapX = (idx) => padL + (idx / Math.max(1, recentSnaps.length - 1)) * plotW;
  const mapY = (sc) => padT + plotH - ((sc - minS) / Math.max(1, maxS - minS)) * plotH;
  const yTicks = [minS, Math.round((minS + maxS) / 2), maxS];

  return `
    <article class="intel-chart-card${focused ? " is-focused" : ""}">
      <div class="intel-card-head">
        <div>
          <h3 class="intel-card-title">3. Evolução dos Líderes</h3>
          <p class="intel-card-sub">Melhor modelo por laboratório nos últimos ${recentSnaps.length} snapshots diários</p>
        </div>
        <div class="intel-head-tools">
          <span class="intel-hist-badge">${recentSnaps.length} dias</span>
          <button type="button" class="intel-expand-btn" data-set-focus="${focused ? "overview" : "history"}">${focused ? "↙ Geral" : "⤢"}</button>
        </div>
      </div>

      <div class="intel-svg-box">
        <svg viewBox="0 0 ${W} ${H}" class="intel-chart-svg" role="img" aria-label="Evolução temporal dos líderes">
          ${yTicks
            .map((yv) => {
              const y = mapY(yv).toFixed(1);
              return `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" class="intel-grid-line" />
                      <text x="${padL - 7}" y="${Number(y) + 3.5}" text-anchor="end" class="intel-axis-lbl">${yv}</text>`;
            })
            .join("")}
          <text x="${padL}" y="${H - 8}" text-anchor="start" class="intel-axis-lbl">${escapeHtml(recentSnaps[0].date)}</text>
          <text x="${W - padR}" y="${H - 8}" text-anchor="end" class="intel-axis-lbl">${escapeHtml(recentSnaps[recentSnaps.length - 1].date)}</text>
          ${series
            .map((s) => {
              const poly = s.pts.map((p) => `${mapX(p.idx).toFixed(1)},${mapY(p.score).toFixed(1)}`).join(" ");
              const last = s.pts[s.pts.length - 1];
              return `
                <g class="intel-line-series" data-series-id="${escapeHtml(s.prov)}">
                  <polyline points="${poly}" fill="none" stroke="${escapeHtml(s.color)}" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round" />
                  <circle cx="${mapX(last.idx).toFixed(1)}" cy="${mapY(last.score).toFixed(1)}" r="4" fill="${escapeHtml(s.color)}" stroke="#000" stroke-width="1" />
                </g>`;
            })
            .join("")}
        </svg>
      </div>

      <div class="intel-legend-row">
        ${series
          .map(
            (s) => `<span class="intel-legend-item" data-highlight-series="${escapeHtml(s.prov)}"><i class="intel-prov-dot" style="background:${escapeHtml(s.color)}"></i>${escapeHtml(s.name)} <strong>${s.pts[s.pts.length - 1].score.toFixed(1)}</strong></span>`
          )
          .join("")}
      </div>
    </article>
  `;
}

function renderChart4Radar(bm, compareIds, { focused = false } = {}) {
  const allModels = bm.models || [];
  const multiModels = allModels.filter((m) => m.composite_score !== null && Number(m.sources_count || 0) >= 2);
  const pickerPool = (multiModels.length >= 6 ? multiModels : allModels).slice(0, focused ? 16 : 8);

  let selected = compareIds
    .map((id) => allModels.find((m) => m.canonical_id === id))
    .filter(Boolean);
  if (selected.length < 2) {
    selected = pickerPool.slice(0, 3);
  }
  const selectedSet = new Set(selected.map((m) => m.canonical_id));

  const cx = 180;
  const cy = 148;
  const maxR = 104;
  const nAxes = RADAR_AXES.length;
  const angleFor = (i) => -Math.PI / 2 + (i * 2 * Math.PI) / nAxes;
  const ptAt = (i, pct) => {
    const a = angleFor(i);
    const r = (Math.max(0, Math.min(100, pct)) / 100) * maxR;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  };

  const rings = [25, 50, 75, 100].map((lv) => {
    const pts = RADAR_AXES.map((_, i) => ptAt(i, lv).map((v) => v.toFixed(1)).join(",")).join(" ");
    return `<polygon points="${pts}" class="intel-radar-ring" />`;
  });

  const spokes = RADAR_AXES.map((ax, i) => {
    const [x2, y2] = ptAt(i, 100);
    const [lx, ly] = ptAt(i, 118);
    const anchor = lx < cx - 10 ? "end" : lx > cx + 10 ? "start" : "middle";
    return `<line x1="${cx}" y1="${cy}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" class="intel-radar-spoke" />
            <text x="${lx.toFixed(1)}" y="${(ly + 3.5).toFixed(1)}" text-anchor="${anchor}" class="intel-radar-lbl">${escapeHtml(ax.label)}</text>`;
  });

  const polygons = selected.map((m) => {
    const pts = RADAR_AXES.map((ax, i) => {
      const val = Number(m.axes?.[ax.key] ?? 0);
      return ptAt(i, val).map((v) => v.toFixed(1)).join(",");
    }).join(" ");
    const col = escapeHtml(m.color || "#38bdf8");
    return `<polygon class="intel-radar-poly" data-radar-poly="${escapeHtml(m.canonical_id)}" points="${pts}" fill="${col}" fill-opacity="0.16" stroke="${col}" stroke-width="2.2" stroke-linejoin="round" />`;
  });

  return `
    <article class="intel-chart-card${focused ? " is-focused" : ""}">
      <div class="intel-card-head">
        <div>
          <h3 class="intel-card-title">4. Comparador Multi-Benchmark</h3>
          <p class="intel-card-sub">Seleciona 2 a 4 modelos · passa o rato na tabela para destacar o polígono</p>
        </div>
        <div class="intel-head-tools">
          <button type="button" class="btn btn-outline btn-xs" id="intelRadarTop3Btn">Top 3</button>
          <button type="button" class="intel-expand-btn" data-set-focus="${focused ? "overview" : "radar"}">${focused ? "↙ Geral" : "⤢"}</button>
        </div>
      </div>

      <div class="intel-picker-chips">
        ${pickerPool
          .map(
            (m) => `
          <button type="button" class="intel-model-chip${selectedSet.has(m.canonical_id) ? " active" : ""}" style="--chip-col:${escapeHtml(m.color || "var(--accent)")}" data-toggle-compare="${escapeHtml(m.canonical_id)}">
            ${renderProviderMark(m, 14)}
            <span>${escapeHtml(m.name)}</span>
          </button>`
          )
          .join("")}
      </div>

      <div class="intel-radar-layout">
        <svg viewBox="0 0 360 296" class="intel-radar-svg" role="img" aria-label="Radar multi-benchmark">
          ${rings.join("")}
          ${spokes.join("")}
          ${polygons.join("")}
        </svg>

        <div class="intel-cmp-table-wrap">
          <table class="intel-cmp-table">
            <thead>
              <tr>
                <th>Modelo</th>
                <th>Global</th>
                <th>Elo</th>
                <th>LB 2.0</th>
                <th>$/1M</th>
              </tr>
            </thead>
            <tbody>
              ${selected
                .map(
                  (m) => `
                <tr data-highlight-radar="${escapeHtml(m.canonical_id)}">
                  <td><span class="intel-cmp-name">${renderProviderMark(m, 15)}${escapeHtml(m.name)}</span></td>
                  <td class="mono"><strong>${m.composite_score ?? "—"}</strong></td>
                  <td class="mono">${m.benchmarks?.lmarena?.text_elo ? Math.round(m.benchmarks.lmarena.text_elo) : "—"}</td>
                  <td class="mono">${m.benchmarks?.livebench?.overall ?? "—"}</td>
                  <td class="mono">${fmtPrice(m.pricing?.blended_per_1m)}</td>
                </tr>`
                )
                .join("")}
            </tbody>
          </table>
        </div>
      </div>
    </article>
  `;
}

export function cleanupAiIntelView() {
  // Sem timers ativos
}

export function renderAiIntelView({ root, titleEl, subtitleEl, handlers = {} }) {
  const st = getAiIntelState();
  const bm = st.benchmarks;
  const lead = bm?.leaders?.overall;

  titleEl.textContent = "AI Lab";
  subtitleEl.textContent = lead
    ? `Líder atual: ${lead.name} (${lead.composite_score}/100) · atualização ${fmtRelativeIso(bm.generated_at)}`
    : st.loading
      ? "A carregar benchmarks live do GitHub…"
      : "Painel ao vivo de benchmarks e líder atual";

  const labActionsSlot = document.getElementById("topbarLabActions");
  if (labActionsSlot) {
    labActionsSlot.classList.remove("hidden");
    labActionsSlot.innerHTML = `
      <button type="button" class="btn btn-secondary btn-xs" id="intelOpenNewsBtn" title="Ver Novidades e Lançamentos de IA">
        <svg class="icon"><use href="#i-sparkles"></use></svg>
        <span>Novidades</span>
      </button>
      <button type="button" class="btn btn-outline btn-xs" id="intelClassicModeBtn" title="Abrir o arquivo clássico do AI Lab (4 desafios locais)">
        <svg class="icon"><use href="#i-flask"></use></svg>
        <span>Arquivo Clássico</span>
      </button>
      <button type="button" class="btn btn-primary btn-xs" id="intelRefreshBtn"${st.loading ? " disabled" : ""}>
        <svg class="icon"><use href="#i-refresh"></use></svg>
        <span>${st.loading ? "A atualizar…" : "Atualizar"}</span>
      </button>
    `;
    labActionsSlot.querySelector("#intelOpenNewsBtn")?.addEventListener("click", () => handlers.onOpenNews?.());
    labActionsSlot.querySelector("#intelClassicModeBtn")?.addEventListener("click", () => setLabMode("classic"));
    labActionsSlot.querySelector("#intelRefreshBtn")?.addEventListener("click", async () => {
      const ok = await refreshAiIntel({ force: true });
      handlers.onToast?.(ok ? "Benchmarks e novidades atualizados!" : "Não foi possível obter dados novos.", ok ? "info" : "warn");
    });
  }

  if (!bm || !Array.isArray(bm.models) || !bm.models.length) {
    root.innerHTML = `
      <div class="intel-empty-state">
        <div class="intel-empty-icon"><svg class="icon"><use href="#i-trophy"></use></svg></div>
        <h2>${st.loading ? "A carregar AI Lab Live…" : "Branch live-data ainda sem snapshot"}</h2>
        <p>${escapeHtml(st.error || "Sem dados de benchmarks em cache ainda.")}</p>
        <div class="intel-empty-actions">
          <button type="button" class="btn btn-primary btn-sm" id="intelEmptyRetryBtn">Tentar novamente</button>
          <button type="button" class="btn btn-secondary btn-sm" id="intelEmptyClassicBtn">Abrir Arquivo Clássico</button>
        </div>
      </div>
    `;
    root.querySelector("#intelEmptyRetryBtn")?.addEventListener("click", () => refreshAiIntel({ force: true }));
    root.querySelector("#intelEmptyClassicBtn")?.addEventListener("click", () => setLabMode("classic"));
    return;
  }

  const compareIds = st.user?.compareIds || [];
  const compareSet = new Set(compareIds);
  const fTab = viewUi.focusTab;

  let chartsHtml = "";
  if (fTab === "leaderboard") {
    chartsHtml = `<section class="intel-charts-single">${renderChart1Leaderboard(bm, compareSet, { focused: true })}</section>`;
  } else if (fTab === "pareto") {
    chartsHtml = `<section class="intel-charts-single">${renderChart2ParetoScatter(bm, { focused: true })}</section>`;
  } else if (fTab === "history") {
    chartsHtml = `<section class="intel-charts-single">${renderChart3History(bm, st.history, { focused: true })}</section>`;
  } else if (fTab === "radar") {
    chartsHtml = `<section class="intel-charts-single">${renderChart4Radar(bm, compareIds, { focused: true })}</section>`;
  } else {
    chartsHtml = `
      <section class="intel-charts-grid">
        ${renderChart1Leaderboard(bm, compareSet)}
        ${renderChart2ParetoScatter(bm)}
        ${renderChart3History(bm, st.history)}
        ${renderChart4Radar(bm, compareIds)}
      </section>
    `;
  }

  root.innerHTML = `
    <div class="intel-shell">
      <div class="intel-health-bar">
        <div class="intel-health-pills">${renderSourcesHealthStrip(bm.sources_health)}</div>
        <span class="intel-health-meta">${bm.models.length} modelos · ${escapeHtml(fmtRelativeIso(bm.generated_at))}</span>
      </div>

      ${renderHeroLead(bm)}

      <nav class="intel-focus-bar" aria-label="Foco de gráficos">
        ${FOCUS_TABS.map(
          (t) => `<button type="button" class="intel-focus-pill${t.id === fTab ? " active" : ""}" data-set-focus="${t.id}">${escapeHtml(t.label)}</button>`
        ).join("")}
      </nav>

      ${chartsHtml}
    </div>
  `;

  // Wire Focus Switcher
  root.querySelectorAll("[data-set-focus]").forEach((btn) => {
    btn.addEventListener("click", () => {
      viewUi.focusTab = btn.dataset.setFocus || "overview";
      renderAiIntelView({ root, titleEl, subtitleEl, handlers });
    });
  });

  // Wire Hero Sub-leaders
  root.querySelectorAll("[data-jump-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const tab = btn.dataset.jumpTab;
      const focusId = btn.dataset.focusModel;
      if (tab) viewUi.lbTab = tab;
      if (focusId) viewUi.lbExpandedId = focusId;
      renderAiIntelView({ root, titleEl, subtitleEl, handlers });
    });
  });

  // Wire Leaderboard controls
  root.querySelectorAll("[data-lb-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      viewUi.lbTab = btn.dataset.lbTab || "overall";
      renderAiIntelView({ root, titleEl, subtitleEl, handlers });
    });
  });

  const lbMulti = root.querySelector("#intelLbOnlyMulti");
  if (lbMulti) {
    lbMulti.addEventListener("change", () => {
      viewUi.lbOnlyMulti = Boolean(lbMulti.checked);
      renderAiIntelView({ root, titleEl, subtitleEl, handlers });
    });
  }

  const lbSearch = root.querySelector("#intelLbSearch");
  if (lbSearch) {
    lbSearch.addEventListener("input", () => {
      const pos = lbSearch.selectionStart;
      viewUi.lbSearch = lbSearch.value;
      renderAiIntelView({ root, titleEl, subtitleEl, handlers });
      const nextInp = root.querySelector("#intelLbSearch");
      if (nextInp) {
        nextInp.focus({ preventScroll: true });
        if (typeof pos === "number") nextInp.setSelectionRange(pos, pos);
      }
    });
  }

  root.querySelectorAll("[data-toggle-compare]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      toggleCompareModelId(btn.dataset.toggleCompare);
    });
  });

  root.querySelectorAll("[data-lb-expand]").forEach((row) => {
    row.addEventListener("click", (e) => {
      if (e.target.closest("button, a, input")) return;
      const cid = row.dataset.lbExpand;
      viewUi.lbExpandedId = viewUi.lbExpandedId === cid ? null : cid;
      renderAiIntelView({ root, titleEl, subtitleEl, handlers });
    });
  });

  // Interactive Hover Tooltip + Click Selection on Scatter (no flicker on hover!)
  const scatterWrap = root.querySelector(".intel-scatter-wrap");
  const tooltipEl = root.querySelector("#intelScatterTooltip");
  if (scatterWrap && tooltipEl) {
    scatterWrap.querySelectorAll("[data-scatter-id]").forEach((dot) => {
      const showTip = (ev) => {
        const rect = scatterWrap.getBoundingClientRect();
        const x = (ev.clientX ? ev.clientX - rect.left : rect.width / 2);
        const y = (ev.clientY ? ev.clientY - rect.top : 36);
        const name = dot.dataset.scatterName || "";
        const score = dot.dataset.scatterScore || "";
        const price = dot.dataset.scatterPrice || "";
        const ctx = dot.dataset.scatterCtx || "";
        const isPar = dot.dataset.scatterPareto === "1";
        tooltipEl.innerHTML = `
          <strong>${escapeHtml(name)}</strong>${isPar ? ' <span class="intel-pareto-tag">Pareto</span>' : ""}
          <div class="intel-tip-meta">Índice <b>${escapeHtml(score)}</b> · <b>${escapeHtml(price)}</b>/1M · Ctx <b>${escapeHtml(ctx)}</b></div>
        `;
        tooltipEl.classList.remove("hidden");
        const clampedX = Math.max(12, Math.min(rect.width - 210, x + 12));
        const clampedY = Math.max(8, Math.min(rect.height - 62, y - 54));
        tooltipEl.style.transform = `translate3d(${clampedX}px, ${clampedY}px, 0)`;
      };
      dot.addEventListener("mouseenter", showTip);
      dot.addEventListener("mousemove", showTip);
      dot.addEventListener("mouseleave", () => tooltipEl.classList.add("hidden"));
      const selectDot = () => {
        viewUi.scatterSelectedId = dot.dataset.scatterId;
        renderAiIntelView({ root, titleEl, subtitleEl, handlers });
      };
      dot.addEventListener("click", selectDot);
      dot.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          selectDot();
        }
      });
    });
  }

  // Hover highlight on Radar polygons
  const radarSvg = root.querySelector(".intel-radar-svg");
  if (radarSvg) {
    root.querySelectorAll("[data-highlight-radar]").forEach((tr) => {
      const cid = tr.dataset.highlightRadar;
      tr.addEventListener("mouseenter", () => {
        radarSvg.querySelectorAll("[data-radar-poly]").forEach((poly) => {
          const isMatch = poly.dataset.radarPoly === cid;
          poly.style.opacity = isMatch ? "1" : "0.18";
          poly.setAttribute("stroke-width", isMatch ? "3" : "1.5");
        });
      });
      tr.addEventListener("mouseleave", () => {
        radarSvg.querySelectorAll("[data-radar-poly]").forEach((poly) => {
          poly.style.opacity = "";
          poly.setAttribute("stroke-width", "2.2");
        });
      });
    });
  }

  // Hover highlight on History lines
  root.querySelectorAll("[data-highlight-series]").forEach((leg) => {
    const pid = leg.dataset.highlightSeries;
    leg.addEventListener("mouseenter", () => {
      root.querySelectorAll("[data-series-id]").forEach((g) => {
        g.style.opacity = g.dataset.seriesId === pid ? "1" : "0.18";
      });
    });
    leg.addEventListener("mouseleave", () => {
      root.querySelectorAll("[data-series-id]").forEach((g) => {
        g.style.opacity = "";
      });
    });
  });

  root.querySelector("#intelRadarTop3Btn")?.addEventListener("click", () => {
    const top3 = (bm.models || [])
      .filter((m) => m.composite_score !== null && Number(m.sources_count || 0) >= 2)
      .slice(0, 3)
      .map((m) => m.canonical_id);
    if (top3.length >= 2) setCompareModelIds(top3);
  });
}
