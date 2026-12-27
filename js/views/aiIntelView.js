/**
 * AI Center v8.5 — AI Lab Live (Contraste Light/Dark, Radar Zoom Claro, Pesquisa Sem Pisca & ARIA)
 * - Mantém o layout exatamente como aprovado na v8.2–v8.4.
 * - Cores do Radar lidas de --chart-series-1..4 (calibradas para Dark e Light/Sepia/Mint).
 * - Mostra o valor mínimo (scaleMin) no centro do Radar Zoom para leitura imediata.
 * - Pesquisa da Leaderboard atualiza só a lista (#intelLbListHost) com debounce 120ms (sem partir acentos PT-PT).
 * - Títulos sem prefixos "1."/"2."/"3."/"4." quando a aba está focada + role="tab"/aria-selected.
 */

import { escapeHtml, foldText, sanitizeCssColor } from "../utils.js";
import { ensureTopbarLabSlot } from "./sidebarView.js";
import { renderBrandMark } from "../providerIcons.js";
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

const RADAR_SERIES_FALLBACK = ["#facc15", "#38bdf8", "#f43f5e", "#4ade80"];

function getThemeChartSeriesColors() {
  if (typeof document === "undefined" || typeof getComputedStyle !== "function") {
    return RADAR_SERIES_FALLBACK;
  }
  try {
    const cs = getComputedStyle(document.documentElement);
    return [1, 2, 3, 4].map((idx, i) => {
      const v = cs.getPropertyValue(`--chart-series-${idx}`).trim();
      return sanitizeCssColor(v, RADAR_SERIES_FALLBACK[i]);
    });
  } catch {
    return RADAR_SERIES_FALLBACK;
  }
}

const viewUi = {
  focusTab: "overview",
  lbTab: "overall",
  lbSearch: "",
  lbOnlyMulti: true,
  lbExpandedId: null,
  scatterSelectedId: null,
  scatterProviderFilter: "all",
  radarZoom: true,
};

let lbSearchTimer = null;

function fmtPrice(val) {
  if (val === null || val === undefined || !Number.isFinite(Number(val))) return "—";
  const n = Number(val);
  if (n === 0) return "Grátis";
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

function renderScoreGaugeSvg(scoreVal, color) {
  const score = Math.max(0, Math.min(100, Number(scoreVal || 0)));
  const r = 34;
  const circ = 2 * Math.PI * r;
  const dash = ((score / 100) * circ).toFixed(1);
  const safeCol = sanitizeCssColor(color, "#f59e0b");
  return `
    <div class="intel-gauge-wrap">
      <svg viewBox="0 0 88 88" class="intel-gauge-svg" aria-hidden="true">
        <circle cx="44" cy="44" r="${r}" class="intel-gauge-track" />
        <circle cx="44" cy="44" r="${r}" class="intel-gauge-fill" stroke="${safeCol}" stroke-dasharray="${dash} ${circ.toFixed(1)}" transform="rotate(-90 44 44)" />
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

  const leadCol = sanitizeCssColor(lead.color, "#f59e0b");
  const leadFull = (bm.models || []).find((m) => m.canonical_id === lead.canonical_id) || lead;
  const subLeaders = [
    { key: "coding", label: "Código", tab: "coding", data: leaders.coding },
    { key: "agentic", label: "Agêntico", tab: "agentic", data: leaders.agentic },
    { key: "reasoning", label: "Raciocínio", tab: "reasoning", data: leaders.reasoning },
    { key: "open_weight", label: "Open-Weight", tab: "open_weight", data: leaders.open_weight },
    { key: "best_value", label: "Valor ≤ $3", tab: "overall", data: leaders.best_value },
  ].filter((x) => x.data);

  return `
    <section class="intel-hero-card" style="--lead-color:${leadCol}">
      <div class="intel-hero-top">
        <div class="intel-hero-left">
          <div class="intel-hero-eyebrow">
            <span class="intel-crown-pill">
              <svg class="icon"><use href="#i-trophy"></use></svg>
              <span>NA LIDERANÇA</span>
            </span>
            ${lead.effort_tier ? `<span class="intel-effort-pill">${escapeHtml(lead.effort_tier)}</span>` : ""}
            ${renderDeltaChip(lead.rank_delta_7d)}
          </div>
          <div class="intel-hero-title-row">
            <div class="intel-hero-medallion">${renderBrandMark(lead, { size: 40 })}</div>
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
          ${renderScoreGaugeSvg(lead.composite_score || lead.score, leadCol)}
          <span class="intel-hero-score-den">Índice Global</span>
        </div>
      </div>

      <div class="intel-subleaders-grid">
        ${subLeaders
          .map((sl) => {
            const subCol = sanitizeCssColor(sl.data.color, "#38bdf8");
            return `
          <button type="button" class="intel-subleader-card" style="--sub-col:${subCol}" data-jump-tab="${escapeHtml(sl.tab)}" data-focus-model="${escapeHtml(sl.data.canonical_id)}">
            <span class="intel-subleader-kicker">${escapeHtml(sl.label)}</span>
            <div class="intel-subleader-row">
              ${renderBrandMark(sl.data, { size: 22 })}
              <strong class="intel-subleader-name">${escapeHtml(sl.data.name)}</strong>
            </div>
            <div class="intel-subleader-foot">
              <span class="intel-subleader-score">${Number(sl.data.score || 0).toFixed(1)}</span>
              <span class="intel-subleader-price">${fmtPrice(sl.data.blended_per_1m)}/1M</span>
            </div>
          </button>`;
          })
          .join("")}
      </div>
    </section>
  `;
}

function buildLeaderboardRowsHtml(bm, compareSet, { focused = false } = {}) {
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
  const limit = focused ? 45 : 7;
  const shown = list.slice(0, limit);
  const maxVal = shown.length ? Math.max(...shown.map((x) => x.score), 100) : 100;

  const rowsHtml = shown.length
    ? shown
        .map((item, idx) => {
          const m = item.model;
          const mCol = sanitizeCssColor(m.color, "#38bdf8");
          const pctRatio = Math.max(0.1, Math.min(1, item.score / maxVal)).toFixed(3);
          const inCmp = compareSet.has(m.canonical_id);
          const isExp = viewUi.lbExpandedId === m.canonical_id;
          const lm = m.benchmarks?.lmarena;
          const lb = m.benchmarks?.livebench;
          const aa = m.benchmarks?.artificial_analysis;
          const podiumCls = idx === 0 ? " is-podium-1" : idx === 1 ? " is-podium-2" : idx === 2 ? " is-podium-3" : "";
          const axesPills = focused
            ? `<div class="intel-lb-axes-mini">
                 ${m.axes?.coding ? `<span>Cod <b>${Math.round(m.axes.coding)}</b></span>` : ""}
                 ${m.axes?.agentic ? `<span>Ag <b>${Math.round(m.axes.agentic)}</b></span>` : ""}
                 ${m.axes?.reasoning ? `<span>Rsn <b>${Math.round(m.axes.reasoning)}</b></span>` : ""}
                 ${m.context_length ? `<span>${fmtContext(m.context_length)}</span>` : ""}
               </div>`
            : "";
          return `
          <div class="intel-lb-row${podiumCls}${isExp ? " is-expanded" : ""}" style="--row-col:${mCol}" data-lb-expand="${escapeHtml(m.canonical_id)}">
            <div class="intel-lb-main">
              <span class="intel-lb-rank${idx === 0 ? " is-gold" : idx === 1 ? " is-silver" : idx === 2 ? " is-bronze" : ""}">${idx === 0 ? "1" : idx === 1 ? "2" : idx === 2 ? "3" : `#${idx + 1}`}</span>
              <div class="intel-lb-ident">
                <div class="intel-lb-name-line">
                  ${renderBrandMark(m, { size: 22 })}
                  <div class="intel-lb-name-wrap">
                    <strong class="intel-lb-name">${escapeHtml(m.name)}</strong>
                    <span class="intel-lb-prov-sub">${escapeHtml(m.provider_name || m.provider)}</span>
                  </div>
                  ${m.is_open_weight ? `<span class="intel-ow-tag">Open</span>` : ""}
                  ${axesPills}
                </div>
                <div class="intel-lb-bar-track">
                  <div class="intel-lb-bar-fill" style="transform:scaleX(${pctRatio});background:linear-gradient(90deg, color-mix(in srgb, ${mCol} 72%, #ffffff), ${mCol})"></div>
                </div>
              </div>
              <div class="intel-lb-right">
                <strong class="intel-lb-score">${Number(item.score).toFixed(1)}</strong>
                <span class="intel-lb-meta">${fmtPrice(m.pricing?.blended_per_1m)}</span>
              </div>
              <button type="button" class="intel-cmp-btn${inCmp ? " is-active" : ""}" data-toggle-compare="${escapeHtml(m.canonical_id)}" title="${inCmp ? "Remover do Radar" : "Adicionar ao Radar (máx. 4)"}" aria-label="${inCmp ? "Remover do Radar" : "Adicionar ao Radar"}">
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
    : `<p class="intel-empty-hint">Nenhum modelo corresponde ao filtro atual.</p>`;

  return { rowsHtml, total: list.length, shownCount: shown.length, activeTab };
}

function renderChart1Leaderboard(bm, compareSet, { focused = false } = {}) {
  const { rowsHtml, total, shownCount, activeTab } = buildLeaderboardRowsHtml(bm, compareSet, { focused });
  const titleText = focused ? "Leaderboard por Categoria" : "1. Leaderboard por Categoria";

  return `
    <article class="intel-chart-card${focused ? " is-focused" : ""}">
      <div class="intel-card-head">
        <div>
          <h3 class="intel-card-title">${titleText}</h3>
          <p class="intel-card-sub">${focused ? `${total} modelos ordenados · clica numa linha para ver detalhes brutos` : `Top ${shownCount} em ${activeTab.label} · clica numa linha ou em + para o Radar`}</p>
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
        <div class="intel-tabs-row" role="tablist" aria-label="Categorias da Leaderboard">
          ${LEADERBOARD_TABS.map(
            (t) => `<button type="button" role="tab" aria-selected="${t.id === activeTab.id ? "true" : "false"}" class="intel-tab-pill${t.id === activeTab.id ? " active" : ""}" data-lb-tab="${t.id}">${escapeHtml(t.label)}</button>`
          ).join("")}
        </div>
        ${
          focused || viewUi.lbSearch
            ? `<input type="search" class="intel-search-sm" id="intelLbSearch" placeholder="Filtrar modelo ou laboratório..." value="${escapeHtml(viewUi.lbSearch)}" autocomplete="off" />`
            : ""
        }
      </div>

      <div class="intel-lb-list${focused ? " is-tall" : ""}" id="intelLbListHost">
        ${rowsHtml}
      </div>

      ${
        !focused && total > shownCount
          ? `<button type="button" class="intel-card-more-btn" data-set-focus="leaderboard">Explorar todos os ${total} modelos →</button>`
          : ""
      }
    </article>
  `;
}

function placeCollisionFreeScatterLabels(paretoPts, allPts, { maxLabels = 5, W = 540, H = 300 } = {}) {
  const sorted = [...paretoPts].sort((a, b) => b.score - a.score);
  const placed = [];

  for (const pt of sorted) {
    if (placed.length >= maxLabels) break;
    /* AI_CENTER_V871_PARETO_RADAR */
    const text = pt.name.length > 22 ? `${pt.name.slice(0, 21)}…` : pt.name;
    const estW = Math.max(60, text.length * 5.45 + 14);
    const estH = 17;

    const candidates = [
      { bx: pt.x - estW - 10, by: pt.y - estH - 6 },
      { bx: pt.x + 12, by: pt.y - estH - 6 },
      { bx: pt.x + 12, by: pt.y + 8 },
      { bx: pt.x - estW - 10, by: pt.y + 8 },
    ];

    for (const c of candidates) {
      if (c.bx < 44 || c.bx + estW > W - 6 || c.by < 12 || c.by + estH > H - 38) continue;
      const boxCollide = placed.some(
        (p) => !(c.bx + estW + 6 < p.bx || c.bx > p.bx + p.estW + 6 || c.by + estH + 4 < p.by || c.by > p.by + p.estH + 4)
      );
      if (boxCollide) continue;
      const dotCollide = allPts.some(
        (d) => d.id !== pt.id && d.x >= c.bx - 4 && d.x <= c.bx + estW + 4 && d.y >= c.by - 4 && d.y <= c.by + estH + 4
      );
      if (dotCollide) continue;
      placed.push({ ...pt, text, bx: c.bx, by: c.by, estW, estH });
      break;
    }
  }
  return placed;
}

function renderChart2ParetoScatter(bm, { focused = false } = {}) {
  const titleText = focused ? "Qualidade vs. Preço (Pareto)" : "2. Qualidade vs. Preço (Pareto)";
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
            <h3 class="intel-card-title">${titleText}</h3>
            <p class="intel-card-sub">A aguardar modelos com preço e benchmarks múltiplos</p>
          </div>
        </div>
        <p class="intel-empty-hint">Sem dados de preço suficientes nesta recolha.</p>
      </article>
    `;
  }

  const W = 540;
  const H = focused ? 355 : 296;
  const padL = 42;
  const padR = 20;
  const padT = 18;
  const padB = 34;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const prices = models.map((m) => Number(m.pricing.blended_per_1m));
  const scores = models.map((m) => Number(m.composite_score));
  const minLogP = Math.log10(Math.max(0.05, Math.min(...prices) * 0.72));
  const maxLogP = Math.log10(Math.max(20, Math.max(...prices) * 1.4));
  const minS = Math.max(20, Math.floor((Math.min(...scores) - 4) / 10) * 10);
  const maxS = 100;
  const yStep = maxS - minS > 50 ? 20 : 10;
  const yTicks = [];
  for (let v = minS; v <= maxS; v += yStep) yTicks.push(v);

  const mapX = (p) => padL + ((Math.log10(Math.max(0.05, p)) - minLogP) / Math.max(0.01, maxLogP - minLogP)) * plotW;
  const mapY = (s) => padT + plotH - ((s - minS) / Math.max(1, maxS - minS)) * plotH;

  const allPts = models.map((m) => ({
    id: m.canonical_id,
    name: m.name,
    provider: m.provider,
    score: Number(m.composite_score),
    x: mapX(Number(m.pricing.blended_per_1m)),
    y: mapY(Number(m.composite_score)),
  }));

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
  const paretoArea =
    paretoPts.length >= 2
      ? `${paretoPolyline} ${paretoPts[paretoPts.length - 1].x.toFixed(1)},${(H - padB).toFixed(1)} ${paretoPts[0].x.toFixed(1)},${(H - padB).toFixed(1)}`
      : "";

  const cleanLabels = placeCollisionFreeScatterLabels(paretoPts, allPts, {
    maxLabels: focused ? 7 : 4,
    W,
    H,
  });

  const sweetRight = Math.min(W - padR, mapX(5));
  const sweetBottom = Math.min(H - padB, mapY(75));
  const showSweet = sweetRight > padL + 40 && sweetBottom > padT + 20;

  const xTicks = [0.1, 0.5, 1, 3, 10, 30].filter((t) => Math.log10(t) >= minLogP - 0.05 && Math.log10(t) <= maxLogP + 0.05);

  const provCounts = new Map();
  for (const m of models) {
    provCounts.set(m.provider, (provCounts.get(m.provider) || 0) + 1);
  }
  const filterProvs = ["anthropic", "openai", "google", "deepseek", "qwen", "moonshotai"].filter((p) => provCounts.has(p));

  const selectedModel =
    models.find((m) => m.canonical_id === viewUi.scatterSelectedId) ||
    paretoModels[paretoModels.length - 1] ||
    models[0];

  return `
    <article class="intel-chart-card${focused ? " is-focused" : ""}">
      <div class="intel-card-head">
        <div>
          <h3 class="intel-card-title">${titleText}</h3>
          <p class="intel-card-sub">Passa o rato num ponto para inspecionar · linha = fronteira ótima</p>
        </div>
        <div class="intel-head-tools">
          <span class="intel-pareto-badge">${paretoModels.length} na fronteira</span>
          <button type="button" class="intel-expand-btn" data-set-focus="${focused ? "overview" : "pareto"}" title="${focused ? "Voltar à Visão Geral" : "Expandir Gráfico"}">
            ${focused ? "↙ Geral" : "⤢"}
          </button>
        </div>
      </div>

      ${
        filterProvs.length
          ? `<div class="intel-scatter-filters">
               <button type="button" class="intel-mini-filter${viewUi.scatterProviderFilter === "all" ? " active" : ""}" data-scatter-prov="all">Todos</button>
               ${filterProvs
                 .map((p) => {
                   const sample = models.find((m) => m.provider === p);
                   return `<button type="button" class="intel-mini-filter${viewUi.scatterProviderFilter === p ? " active" : ""}" data-scatter-prov="${p}">${renderBrandMark(p, { size: 14, pill: false })}<span>${escapeHtml(sample?.provider_name || p)}</span></button>`;
                 })
                 .join("")}
             </div>`
          : ""
      }

      <div class="intel-svg-box intel-scatter-wrap">
        <svg viewBox="0 0 ${W} ${H}" class="intel-chart-svg" role="img" aria-label="Gráfico Qualidade versus Preço">
          <defs>
            <linearGradient id="paretoAreaGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="var(--accent)" stop-opacity="0.16" />
              <stop offset="100%" stop-color="var(--accent)" stop-opacity="0" />
            </linearGradient>
          </defs>

          ${
            showSweet
              ? `<rect x="${padL}" y="${padT}" width="${(sweetRight - padL).toFixed(1)}" height="${(sweetBottom - padT).toFixed(1)}" rx="6" class="intel-sweet-zone" />
                 <text x="${padL + 8}" y="${padT + 14}" class="intel-sweet-lbl">ZONA ÓTIMA (≥75 · ≤$5)</text>`
              : ""
          }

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

          ${paretoArea ? `<polygon points="${paretoArea}" fill="url(#paretoAreaGrad)" />` : ""}
          ${paretoPts.length >= 2 ? `<polyline points="${paretoPolyline}" fill="none" class="intel-pareto-line" />` : ""}

          ${models
            .map((m) => {
              const x = mapX(Number(m.pricing.blended_per_1m)).toFixed(1);
              const y = mapY(Number(m.composite_score)).toFixed(1);
              const isPareto = paretoSet.has(m.canonical_id);
              const isSel = selectedModel && selectedModel.canonical_id === m.canonical_id;
              const dimmed = viewUi.scatterProviderFilter !== "all" && m.provider !== viewUi.scatterProviderFilter;
              const r = isSel ? 7.4 : isPareto ? 5.8 : 4.3;
              const op = dimmed ? "0.14" : isPareto || isSel ? "1" : "0.78";
              const mCol = sanitizeCssColor(m.color, "#38bdf8");
              return `
                <g class="intel-scatter-dot${isSel ? " is-selected" : ""}" data-scatter-id="${escapeHtml(m.canonical_id)}" data-scatter-name="${escapeHtml(m.name)}" data-scatter-score="${escapeHtml(m.composite_score)}" data-scatter-price="${escapeHtml(fmtPrice(m.pricing.blended_per_1m))}" data-scatter-ctx="${escapeHtml(fmtContext(m.context_length))}" data-scatter-pareto="${isPareto ? "1" : "0"}" tabindex="0">
                  <circle cx="${x}" cy="${y}" r="11" fill="transparent" />
                  <circle class="intel-dot-vis" cx="${x}" cy="${y}" r="${r}" fill="${mCol}" stroke="${isPareto || isSel ? "var(--text-primary)" : "var(--bg-surface)"}" stroke-width="${isSel ? 2.4 : isPareto ? 1.5 : 1}" opacity="${op}" />
                </g>`;
            })
            .join("")}

          ${cleanLabels
            .map((lb) => {
              const anchorX = lb.bx + lb.estW < lb.x ? lb.bx + lb.estW : lb.bx;
              const anchorY = lb.by + lb.estH / 2;
              return `
                <g class="intel-label-pill">
                  <line x1="${lb.x.toFixed(1)}" y1="${lb.y.toFixed(1)}" x2="${anchorX.toFixed(1)}" y2="${anchorY.toFixed(1)}" class="intel-leader-line" />
                  <rect x="${lb.bx.toFixed(1)}" y="${lb.by.toFixed(1)}" width="${lb.estW.toFixed(1)}" height="${lb.estH}" rx="4" class="intel-pill-bg" />
                  <text x="${(lb.bx + lb.estW / 2).toFixed(1)}" y="${(lb.by + 11.5).toFixed(1)}" text-anchor="middle" class="intel-point-lbl">${escapeHtml(lb.text)}</text>
                </g>`;
            })
            .join("")}
        </svg>
        <div class="intel-float-tooltip hidden" id="intelScatterTooltip" role="status"></div>
      </div>

      ${
        selectedModel
          ? `<div class="intel-scatter-foot">
               <div class="intel-scatter-sel">
                 ${renderBrandMark(selectedModel, { size: 20 })}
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
  const topProvs = ["anthropic", "openai", "google", "deepseek", "qwen", "moonshotai", "meta", "xai"];
  const provMetaMap = new Map();
  for (const m of bm.models || []) {
    if (!provMetaMap.has(m.provider)) {
      provMetaMap.set(m.provider, {
        name: m.provider_name || m.provider,
        color: sanitizeCssColor(m.color, "#94a3b8"),
      });
    }
  }

  if (snaps.length < 2) {
    const titleText = focused ? "Evolução por Laboratório" : "3. Evolução por Laboratório";
    const latest = snaps[0]?.top_by_provider || {};
    const rows = Object.entries(latest)
      .map(([prov, info]) => ({
        prov,
        provName: provMetaMap.get(prov)?.name || prov,
        color: provMetaMap.get(prov)?.color || "#94a3b8",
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
            <h3 class="intel-card-title">${titleText}</h3>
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
                <span class="intel-prov-bar-lbl">${renderBrandMark(r.prov, { size: 20 })}<strong>${escapeHtml(r.provName)}</strong> <small>${escapeHtml(r.name)}</small></span>
                <strong class="intel-prov-bar-val">${r.score.toFixed(1)}</strong>
              </div>
              <div class="intel-lb-bar-track">
                <div class="intel-lb-bar-fill" style="transform:scaleX(${Math.min(1, r.score / 100).toFixed(3)});background:${r.color}"></div>
              </div>
            </div>`
            )
            .join("")}
        </div>
      </article>
    `;
  }

  const titleText = focused ? "Evolução dos Líderes" : "3. Evolução dos Líderes";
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
  const maxS = 100;

  const mapX = (idx) => padL + (idx / Math.max(1, recentSnaps.length - 1)) * plotW;
  const mapY = (sc) => padT + plotH - ((sc - minS) / Math.max(1, maxS - minS)) * plotH;
  const yTicks = [minS, Math.round((minS + maxS) / 2), maxS];

  return `
    <article class="intel-chart-card${focused ? " is-focused" : ""}">
      <div class="intel-card-head">
        <div>
          <h3 class="intel-card-title">${titleText}</h3>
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
                  <polyline points="${poly}" fill="none" stroke="${s.color}" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round" />
                  <circle cx="${mapX(last.idx).toFixed(1)}" cy="${mapY(last.score).toFixed(1)}" r="4" fill="${s.color}" stroke="var(--bg-surface)" stroke-width="1.2" />
                </g>`;
            })
            .join("")}
        </svg>
      </div>

      <div class="intel-legend-row">
        ${series
          .map(
            (s) => `<span class="intel-legend-item" data-highlight-series="${escapeHtml(s.prov)}">${renderBrandMark(s.prov, { size: 16, pill: false })}${escapeHtml(s.name)} <strong>${s.pts[s.pts.length - 1].score.toFixed(1)}</strong></span>`
          )
          .join("")}
      </div>
    </article>
  `;
}

function renderChart4Radar(bm, compareIds, { focused = false } = {}) {
  const titleText = focused ? "Comparador Multi-Benchmark" : "4. Comparador Multi-Benchmark";
  const allModels = bm.models || [];
  const multiModels = allModels.filter((m) => m.composite_score !== null && Number(m.sources_count || 0) >= 2);
  const pickerPool = (multiModels.length >= 6 ? multiModels : allModels).slice(0, focused ? 16 : 8);

  let selected = compareIds
    .map((id) => allModels.find((m) => m.canonical_id === id))
    .filter(Boolean);
  if (selected.length < 2) {
    selected = pickerPool.slice(0, 3);
  }
  const seriesPalette = getThemeChartSeriesColors();
  const selectedColorMap = new Map(selected.map((m, idx) => [m.canonical_id, seriesPalette[idx % seriesPalette.length]]));

  const axisVals = [];
  for (const m of selected) {
    for (const ax of RADAR_AXES) {
      const v = m.axes?.[ax.key];
      if (v !== null && v !== undefined && Number.isFinite(Number(v))) axisVals.push(Number(v));
    }
  }
  const minVal = axisVals.length ? Math.min(...axisVals) : 0;
  const zoomFloor = Math.min(80, Math.max(0, Math.floor((minVal - 6) / 5) * 5));
  const scaleMin = viewUi.radarZoom && zoomFloor >= 20 ? zoomFloor : 0;
  const scaleMax = 100;

  const cx = 180;
  const cy = 152;
  const maxR = 98;
  const nAxes = RADAR_AXES.length;
  const angleFor = (i) => -Math.PI / 2 + (i * 2 * Math.PI) / nAxes;
  const ptAt = (i, rawScore) => {
    const a = angleFor(i);
    const normPct = Math.max(0.08, Math.min(1, (rawScore - scaleMin) / Math.max(1, scaleMax - scaleMin)));
    const r = normPct * maxR;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  };

  const ringFracs = [0.25, 0.5, 0.75, 1.0];
  const rings = ringFracs.map((f) => {
    const ringScore = scaleMin + (scaleMax - scaleMin) * f;
    const pts = RADAR_AXES.map((_, i) => ptAt(i, ringScore).map((v) => v.toFixed(1)).join(",")).join(" ");
    const [tx, ty] = ptAt(0, ringScore);
    const tickDx = f === 1.0 ? 8 : 5;
    const tickDy = f === 1.0 ? 9 : 3.5;
    return `<polygon points="${pts}" class="intel-radar-ring" />
            <text x="${(tx + tickDx).toFixed(1)}" y="${(ty + tickDy).toFixed(1)}" class="intel-radar-tick">${Math.round(ringScore)}</text>`;
  });

  const spokes = RADAR_AXES.map((ax, i) => {
    const [x2, y2] = ptAt(i, scaleMax);
    const lblPad = i === 0 ? 22 : 18;
    const [lx, ly] = [cx + (maxR + lblPad) * Math.cos(angleFor(i)), cy + (maxR + lblPad) * Math.sin(angleFor(i))];
    const anchor = lx < cx - 10 ? "end" : lx > cx + 10 ? "start" : "middle";
    return `<line x1="${cx}" y1="${cy}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" class="intel-radar-spoke" />
            <text x="${lx.toFixed(1)}" y="${(ly + 3.5).toFixed(1)}" text-anchor="${anchor}" class="intel-radar-lbl">${escapeHtml(ax.label)}</text>`;
  });

  const polygons = selected.map((m) => {
    const col = selectedColorMap.get(m.canonical_id) || seriesPalette[1];
    const coords = RADAR_AXES.map((ax, i) => {
      const val = Number(m.axes?.[ax.key] ?? scaleMin);
      return ptAt(i, val);
    });
    const pts = coords.map((c) => c.map((v) => v.toFixed(1)).join(",")).join(" ");
    const dots = coords.map((c) => `<circle cx="${c[0].toFixed(1)}" cy="${c[1].toFixed(1)}" r="3.2" fill="${col}" stroke="var(--bg-surface)" stroke-width="1.2" />`).join("");
    return `<g class="intel-radar-poly" data-radar-poly="${escapeHtml(m.canonical_id)}">
              <polygon points="${pts}" fill="${col}" fill-opacity="0.14" stroke="${col}" stroke-width="2.3" stroke-linejoin="round" />
              ${dots}
            </g>`;
  });

  const axisWinners = RADAR_AXES.map((ax) => {
    const ranked = selected
      .map((m) => ({ m, val: m.axes?.[ax.key] }))
      .filter((x) => x.val !== null && x.val !== undefined)
      .sort((a, b) => Number(b.val) - Number(a.val));
    if (!ranked.length) return null;
    const win = ranked[0];
    const diff = ranked.length > 1 ? Number(win.val) - Number(ranked[1].val) : 0;
    return {
      label: ax.label,
      winnerName: win.m.name,
      color: selectedColorMap.get(win.m.canonical_id) || seriesPalette[1],
      val: Number(win.val),
      diff,
    };
  }).filter(Boolean);

  return `
    <article class="intel-chart-card${focused ? " is-focused" : ""}">
      <div class="intel-card-head">
        <div>
          <h3 class="intel-card-title">${titleText}</h3>
          <p class="intel-card-sub">Escala ${scaleMin > 0 ? `ampliada (${scaleMin}–100) para destacar diferenças reais` : "completa (0–100)"} · 4 cores distintas</p>
        </div>
        <div class="intel-head-tools">
          <button type="button" class="btn btn-outline btn-xs${viewUi.radarZoom ? " is-zoom-on" : ""}" id="intelRadarZoomBtn" title="Alternar entre escala ampliada e 0–100">${viewUi.radarZoom ? `Zoom ${scaleMin}–100` : "0–100"}</button>
          <button type="button" class="btn btn-outline btn-xs" id="intelRadarTop3Btn">Top 3</button>
          <button type="button" class="intel-expand-btn" data-set-focus="${focused ? "overview" : "radar"}">${focused ? "↙ Geral" : "⤢"}</button>
        </div>
      </div>

      <div class="intel-picker-chips">
        ${pickerPool
          .map((m) => {
            const seriesCol = selectedColorMap.get(m.canonical_id);
            const active = Boolean(seriesCol);
            const chipCol = sanitizeCssColor(seriesCol || m.color, "#38bdf8");
            return `
          <button type="button" class="intel-model-chip${active ? " active" : ""}" style="--chip-col:${chipCol}" data-toggle-compare="${escapeHtml(m.canonical_id)}">
            ${active ? `<i class="intel-series-swatch" style="background:${chipCol}"></i>` : renderBrandMark(m, { size: 15, pill: false })}
            <span>${escapeHtml(m.name)}</span>
          </button>`;
          })
          .join("")}
      </div>

      <div class="intel-radar-layout">
        <svg viewBox="0 0 360 296" class="intel-radar-svg" role="img" aria-label="Radar multi-benchmark">
          ${rings.join("")}
          ${spokes.join("")}
          ${polygons.join("")}
          ${scaleMin > 0 ? `<text x="${cx}" y="${cy + 3.5}" text-anchor="middle" class="intel-radar-origin">${scaleMin}</text>` : ""}
        </svg>

        <div class="intel-radar-side">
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
                  .map((m) => {
                    const scol = selectedColorMap.get(m.canonical_id);
                    return `
                  <tr data-highlight-radar="${escapeHtml(m.canonical_id)}">
                    <td><span class="intel-cmp-name"><i class="intel-series-swatch" style="background:${scol}"></i>${renderBrandMark(m, { size: 16, pill: false })}${escapeHtml(m.name)}</span></td>
                    <td class="mono"><strong>${m.composite_score ?? "—"}</strong></td>
                    <td class="mono">${m.benchmarks?.lmarena?.text_elo ? Math.round(m.benchmarks.lmarena.text_elo) : "—"}</td>
                    <td class="mono">${m.benchmarks?.livebench?.overall ?? "—"}</td>
                    <td class="mono">${fmtPrice(m.pricing?.blended_per_1m)}</td>
                  </tr>`;
                  })
                  .join("")}
              </tbody>
            </table>
          </div>

          <div class="intel-axis-winners">
            ${axisWinners
              .map(
                (w) => `
              <div class="intel-axis-win-chip">
                <span class="intel-aw-axis">${escapeHtml(w.label)}</span>
                <span class="intel-aw-model"><i class="intel-series-swatch" style="background:${w.color}"></i>${escapeHtml(w.winnerName)}</span>
                <strong class="intel-aw-val">${w.val.toFixed(1)}${w.diff >= 0.5 ? ` <small>+${w.diff.toFixed(1)}</small>` : ""}</strong>
              </div>`
              )
              .join("")}
          </div>
        </div>
      </div>
    </article>
  `;
}

export function cleanupAiIntelView() {
  if (lbSearchTimer) {
    clearTimeout(lbSearchTimer);
    lbSearchTimer = null;
  }
}

function wireLeaderboardListListeners(listHost, { root, titleEl, subtitleEl, handlers }) {
  if (!listHost) return;
  listHost.querySelectorAll("[data-toggle-compare]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      toggleCompareModelId(btn.dataset.toggleCompare);
    });
  });
  listHost.querySelectorAll("[data-lb-expand]").forEach((row) => {
    row.addEventListener("click", (e) => {
      if (e.target.closest("button, a, input")) return;
      const cid = row.dataset.lbExpand;
      viewUi.lbExpandedId = viewUi.lbExpandedId === cid ? null : cid;
      renderAiIntelView({ root, titleEl, subtitleEl, handlers });
    });
  });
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

  const labActionsSlot = ensureTopbarLabSlot();
  if (labActionsSlot) {
    labActionsSlot.classList.remove("hidden");
    labActionsSlot.innerHTML = `
      <button type="button" class="btn btn-secondary btn-xs" id="intelOpenNewsBtn" title="Ver Novidades e Vídeos de IA">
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
          (t) => `<button type="button" class="intel-focus-pill${t.id === fTab ? " active" : ""}" aria-pressed="${t.id === fTab ? "true" : "false"}" data-set-focus="${t.id}">${escapeHtml(t.label)}</button>`
        ).join("")}
      </nav>

      ${chartsHtml}
    </div>
  `;

  root.querySelectorAll("[data-set-focus]").forEach((btn) => {
    btn.addEventListener("click", () => {
      viewUi.focusTab = btn.dataset.setFocus || "overview";
      renderAiIntelView({ root, titleEl, subtitleEl, handlers });
    });
  });

  root.querySelectorAll("[data-jump-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const tab = btn.dataset.jumpTab;
      const focusId = btn.dataset.focusModel;
      if (tab) viewUi.lbTab = tab;
      if (focusId) viewUi.lbExpandedId = focusId;
      renderAiIntelView({ root, titleEl, subtitleEl, handlers });
    });
  });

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

  // Pesquisa não destrutiva na Leaderboard (debounce 120ms, sem destruir <input>)
  const lbSearch = root.querySelector("#intelLbSearch");
  const lbListHost = root.querySelector("#intelLbListHost");
  if (lbSearch && lbListHost) {
    lbSearch.addEventListener("input", () => {
      viewUi.lbSearch = lbSearch.value;
      if (lbSearchTimer) clearTimeout(lbSearchTimer);
      lbSearchTimer = setTimeout(() => {
        lbSearchTimer = null;
        const { rowsHtml } = buildLeaderboardRowsHtml(bm, compareSet, { focused: fTab === "leaderboard" });
        lbListHost.innerHTML = rowsHtml;
        wireLeaderboardListListeners(lbListHost, { root, titleEl, subtitleEl, handlers });
      }, 120);
    });
  }

  wireLeaderboardListListeners(lbListHost, { root, titleEl, subtitleEl, handlers });

  // Botões + Radar fora da lista (ex.: footer do Pareto e picker chips do Radar)
  root.querySelectorAll("[data-toggle-compare]").forEach((btn) => {
    if (lbListHost && lbListHost.contains(btn)) return;
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      toggleCompareModelId(btn.dataset.toggleCompare);
    });
  });

  root.querySelectorAll("[data-scatter-prov]").forEach((btn) => {
    btn.addEventListener("click", () => {
      viewUi.scatterProviderFilter = btn.dataset.scatterProv || "all";
      renderAiIntelView({ root, titleEl, subtitleEl, handlers });
    });
  });

  const scatterWrap = root.querySelector(".intel-scatter-wrap");
  const tooltipEl = root.querySelector("#intelScatterTooltip");
  if (scatterWrap && tooltipEl) {
    scatterWrap.querySelectorAll("[data-scatter-id]").forEach((dot) => {
      const showTip = (ev) => {
        const rect = scatterWrap.getBoundingClientRect();
        const x = Number.isFinite(ev.clientX) ? ev.clientX - rect.left : rect.width / 2;
        const y = Number.isFinite(ev.clientY) ? ev.clientY - rect.top : 36;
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
        const tipW = tooltipEl.offsetWidth || 200;
        const tipH = tooltipEl.offsetHeight || 54;
        const clampedX = Math.max(8, Math.min(rect.width - tipW - 8, x + 12));
        const clampedY = Math.max(8, Math.min(rect.height - tipH - 8, y - tipH - 8));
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

  const radarSvg = root.querySelector(".intel-radar-svg");
  if (radarSvg) {
    root.querySelectorAll("[data-highlight-radar]").forEach((tr) => {
      const cid = tr.dataset.highlightRadar;
      tr.addEventListener("mouseenter", () => {
        radarSvg.querySelectorAll("[data-radar-poly]").forEach((poly) => {
          poly.style.opacity = poly.dataset.radarPoly === cid ? "1" : "0.14";
        });
      });
      tr.addEventListener("mouseleave", () => {
        radarSvg.querySelectorAll("[data-radar-poly]").forEach((poly) => {
          poly.style.opacity = "";
        });
      });
    });
  }

  root.querySelectorAll("[data-highlight-series]").forEach((leg) => {
    const pid = leg.dataset.highlightSeries;
    leg.addEventListener("mouseenter", () => {
      root.querySelectorAll("[data-series-id]").forEach((g) => {
        g.style.opacity = g.dataset.seriesId === pid ? "1" : "0.16";
      });
    });
    leg.addEventListener("mouseleave", () => {
      root.querySelectorAll("[data-series-id]").forEach((g) => {
        g.style.opacity = "";
      });
    });
  });

  root.querySelector("#intelRadarZoomBtn")?.addEventListener("click", () => {
    viewUi.radarZoom = !viewUi.radarZoom;
    renderAiIntelView({ root, titleEl, subtitleEl, handlers });
  });

  root.querySelector("#intelRadarTop3Btn")?.addEventListener("click", () => {
    const top3 = (bm.models || [])
      .filter((m) => m.composite_score !== null && Number(m.sources_count || 0) >= 2)
      .slice(0, 3)
      .map((m) => m.canonical_id);
    if (top3.length >= 2) setCompareModelIds(top3);
  });
}
