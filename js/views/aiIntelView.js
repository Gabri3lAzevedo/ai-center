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

/* AI_CENTER_V89_INTEL_PRO */
const HISTORY_RANGES = [7, 30, 90];

const PENDING_MODEL_NAME_RE =
  /\b(Grok[-\s]?\d+(?:\.\d+)?|GPT[-\s]?\d+(?:\.\d+)?(?:[-\s]?(?:Astra|Sol|Cyber|Mini|Pro|Turbo))?|Claude\s+(?:Opus|Sonnet|Haiku|Fable)\s*\d+(?:\.\d+)?|Gemini\s*(?:\d+(?:\.\d+)?(?:\s+(?:Neon|Carbon|Argon|Hydrogen|Helium|Gallium|Silicon|Pro|Flash|Ultra))?|Pro\s+Next|Helium)|DeepSeek[-\s]?[VR]\d+(?:\.\d+)?(?:[-\s]?(?:Pro|Flash|Lite))?|Qwen[-\s]?\d+(?:\.\d+)?(?:[-\s]?(?:Max|Plus|Coder|Flash))?|Llama[-\s]?\d+(?:\.\d+)?|Mistral[-\s]?\d+(?:\.\d+)?|Kimi[-\s]?K\d+(?:\.\d+)?|GLM[-\s]?\d+(?:\.\d+)?|MiniMax[-\s]?M\d+(?:\.\d+)?|Muse\s+(?:Wonder|Glimmer|Spark)(?:\s*\d+(?:\.\d+)?)?)\b/gi;

const PENDING_PROVIDER_RULES = [
  { re: /^grok/i, key: "xai", name: "xAI", color: "#e2e8f0" },
  { re: /^gpt/i, key: "openai", name: "OpenAI", color: "#10a37f" },
  { re: /^claude/i, key: "anthropic", name: "Anthropic", color: "#d97757" },
  { re: /^gemini/i, key: "google", name: "Google", color: "#4285f4" },
  { re: /^deepseek/i, key: "deepseek", name: "DeepSeek", color: "#4d6bfe" },
  { re: /^qwen/i, key: "qwen", name: "Qwen", color: "#7c3aed" },
  { re: /^llama|^muse/i, key: "meta", name: "Meta", color: "#0668e1" },
  { re: /^mistral/i, key: "mistralai", name: "Mistral AI", color: "#f97316" },
  { re: /^kimi/i, key: "moonshotai", name: "Moonshot AI", color: "#06b6d4" },
  { re: /^glm/i, key: "z-ai", name: "Z.ai", color: "#22c55e" },
  { re: /^minimax/i, key: "minimax", name: "MiniMax", color: "#ec4899" },
];

const viewUi = {
  focusTab: "overview",
  lbTab: "overall",
  lbSearch: "",
  lbOnlyMulti: true,
  lbExpandedId: null,
  scatterSelectedId: null,
  scatterProviderFilter: "all",
  radarZoom: true,
  historyRange: 30,
  globalSearch: "",
  spotlightId: null,
};

let lbSearchTimer = null;

function normModelKey(raw) {
  return foldText(String(raw || "")).replace(/[^a-z0-9]+/g, "");
}

function inferProviderMeta(modelName) {
  for (const r of PENDING_PROVIDER_RULES) {
    if (r.re.test(modelName)) return r;
  }
  return { key: "other", name: "Laboratório", color: "#94a3b8" };
}

function findRelatedNewsAndVideos(modelName, news) {
  const key = normModelKey(modelName);
  const qFold = foldText(String(modelName || "").trim());
  if (!key || !news) return { articles: [], videos: [] };

  const matchText = (txt) => {
    const f = foldText(txt || "");
    if (!f) return false;
    if (f.includes(qFold)) return true;
    return key.length >= 5 && normModelKey(f).includes(key);
  };

  const articles = (Array.isArray(news.items) ? news.items : [])
    .filter((it) => matchText(`${it.title || ""} ${it.summary || ""}`))
    .slice(0, 4);

  const videos = (Array.isArray(news.youtube_videos) ? news.youtube_videos : [])
    .filter((v) => {
      const mList = Array.isArray(v.models_mentioned) ? v.models_mentioned.join(" ") : "";
      return matchText(`${v.title || ""} ${mList} ${v.summary || ""}`);
    })
    .slice(0, 4);

  return { articles, videos };
}

function extractPendingFrontierModels(bm, news) {
  const items = Array.isArray(news?.items) ? news.items : [];
  if (!items.length) return [];

  const knownKeys = new Set();
  for (const m of bm?.models || []) {
    knownKeys.add(normModelKey(m.name));
    knownKeys.add(normModelKey(String(m.canonical_id || "").split("/").pop()));
  }

  const cutoffMs = Date.now() - 21 * 86400 * 1000;
  const seen = new Map();

  for (const it of items) {
    if (!it || typeof it !== "object") continue;
    const pubMs = Date.parse(String(it.published_at || ""));
    if (Number.isFinite(pubMs) && pubMs < cutoffMs) continue;
    const title = String(it.title || "").trim();
    const summary = String(it.summary || "").trim();
    const isLaunchish =
      it.category === "new_model" ||
      /\b(?:new\s+(?:frontier\s+|flagship\s+|ai\s+)?model|frontier\s+model|introducing|announcing|launches|released|closed\s+beta|early\s+access)\b/i.test(
        `${title} ${summary}`
      );
    if (!isLaunchish) continue;

    const hits = title.match(PENDING_MODEL_NAME_RE) || [];
    for (const rawHit of hits) {
      const cleanName = rawHit.replace(/\s+/g, " ").trim();
      const key = normModelKey(cleanName);
      if (!key || key.length < 4 || knownKeys.has(key)) continue;
      const existing = seen.get(key);
      const rankScore = (it.category === "new_model" ? 10 : 0) + Number(it.importance_score || 0) + Number(it.hn_points || 0) / 100;
      if (!existing || rankScore > existing._rank) {
        const prov = inferProviderMeta(cleanName);
        const rel = findRelatedNewsAndVideos(cleanName, news);
        seen.set(key, {
          id: `pending:${key}`,
          isPending: true,
          name: cleanName,
          provider: prov.key,
          provider_name: prov.name,
          color: prov.color,
          published_at: it.published_at || "",
          source_name: it.source_name || it.company || "",
          url: it.url || "",
          summary: summary || title,
          newsItem: it,
          articles: rel.articles,
          videos: rel.videos,
          _rank: rankScore,
        });
      }
    }
  }

  return Array.from(seen.values())
    .sort((a, b) => Date.parse(b.published_at || 0) - Date.parse(a.published_at || 0))
    .slice(0, 6);
}

function computeModelCategoryRanks(bm, canonicalId) {
  const models = bm?.models || [];
  const ranks = {};
  for (const tab of LEADERBOARD_TABS) {
    const eligible = models
      .map((m) => ({ id: m.canonical_id, score: tab.getScore(m), sc: Number(m.sources_count || 0) }))
      .filter((x) => x.score !== null && x.score !== undefined)
      .sort((a, b) => b.score - a.score || b.sc - a.sc);
    const idx = eligible.findIndex((x) => x.id === canonicalId);
    if (idx >= 0) {
      ranks[tab.id] = { rank: idx + 1, total: eligible.length, score: Number(eligible[idx].score) };
    }
  }
  return ranks;
}

function renderPendingModelsStrip(pendingModels) {
  if (!pendingModels.length) return "";
  return `
    <section class="intel-pending-strip" aria-label="Modelos recém-anunciados a aguardar benchmarks">
      <div class="intel-pending-head">
        <span class="intel-pending-kicker">
          <svg class="icon"><use href="#i-sparkles"></use></svg>
          <span>RECÉM-ANUNCIADOS · A AGUARDAR BENCHMARKS PÚBLICOS</span>
        </span>
        <span class="intel-pending-hint">Monitorizados automaticamente (OpenRouter · LiveBench · LMArena)</span>
      </div>
      <div class="intel-pending-chips">
        ${pendingModels
          .map((pm) => {
            const active = viewUi.spotlightId === pm.id;
            const col = sanitizeCssColor(pm.color, "#94a3b8");
            return `
              <button type="button" class="intel-pending-chip${active ? " active" : ""}" style="--pend-col:${col}" data-select-spotlight="${escapeHtml(pm.id)}">
                ${renderBrandMark(pm.provider, { size: 16, pill: false })}
                <strong>${escapeHtml(pm.name)}</strong>
                <span class="intel-pending-tag">Sem benchmarks</span>
                ${pm.videos.length ? `<span class="intel-pending-vid">${pm.videos.length} vídeo${pm.videos.length > 1 ? "s" : ""}</span>` : ""}
              </button>`;
          })
          .join("")}
      </div>
    </section>
  `;
}

function renderSpotlightPanel(bm, history, news, compareSet, pendingModels) {
  if (!viewUi.spotlightId) return "";
  const pending = pendingModels.find((p) => p.id === viewUi.spotlightId) || null;

  if (pending) {
    const col = sanitizeCssColor(pending.color, "#e2e8f0");
    return `
      <section class="intel-spotlight-card is-pending" style="--spot-col:${col}" id="intelSpotlightCard">
        <div class="intel-spot-head">
          <div class="intel-spot-ident">
            ${renderBrandMark(pending.provider, { size: 36 })}
            <div>
              <div class="intel-spot-title-row">
                <h3>${escapeHtml(pending.name)}</h3>
                <span class="intel-spot-badge is-pending">Recém-anunciado · A aguardar benchmarks</span>
              </div>
              <p class="intel-spot-sub">${escapeHtml(pending.provider_name)} · Detetado em Novidades (${escapeHtml(fmtRelativeIso(pending.published_at) || "recente")}) · Ainda sem API pública no OpenRouter / LiveBench / LMArena</p>
            </div>
          </div>
          <div class="intel-spot-actions">
            <button type="button" class="btn btn-outline btn-xs" data-spot-filter-prov="${escapeHtml(pending.provider_name)}">Ver ${escapeHtml(pending.provider_name)} na Leaderboard</button>
            <button type="button" class="intel-expand-btn" id="intelSpotlightCloseBtn" aria-label="Fechar Raio-X" title="Fechar Raio-X">✕</button>
          </div>
        </div>

        <p class="intel-spot-desc">${escapeHtml(pending.summary || "")}</p>

        <div class="intel-spot-grid">
          <div class="intel-spot-box">
            <span class="intel-spot-kicker">Estado nos Gráficos do AI Lab</span>
            <ul class="intel-spot-checklist">
              <li><strong>Leaderboard:</strong> A aguardar entrada em OpenRouter, LiveBench 2.0 ou LMArena.</li>
              <li><strong>Qualidade vs. Preço (Pareto):</strong> Sem preço público por 1M tokens ainda.</li>
              <li><strong>Evolução &amp; Radar:</strong> Entrará automaticamente na recolha de 3h assim que sair da beta fechada.</li>
            </ul>
          </div>

          <div class="intel-spot-box">
            <span class="intel-spot-kicker">Onde já aparece no AI Center (${pending.articles.length} notícia${pending.articles.length !== 1 ? "s" : ""} · ${pending.videos.length} vídeo${pending.videos.length !== 1 ? "s" : ""})</span>
            <div class="intel-spot-links">
              ${pending.articles
                .map(
                  (a) => `<a class="intel-spot-link" href="${escapeHtml(a.url)}" target="_blank" rel="noopener noreferrer"><span class="intel-spot-link-tag">Notícia</span><span>${escapeHtml(a.title)}</span><small>${escapeHtml(a.source_name || "")} ↗</small></a>`
                )
                .join("")}
              ${pending.videos
                .map(
                  (v) => `<a class="intel-spot-link is-yt" href="${escapeHtml(v.url)}" target="_blank" rel="noopener noreferrer"><span class="intel-spot-link-tag is-yt">YouTube</span><span>${escapeHtml(v.title)}</span><small>${escapeHtml(v.channel_name || "")} ↗</small></a>`
                )
                .join("")}
              ${!pending.articles.length && !pending.videos.length ? '<span class="intel-spot-muted">Sem links adicionais indexados.</span>' : ""}
            </div>
          </div>
        </div>
      </section>
    `;
  }

  const m = (bm?.models || []).find((x) => x.canonical_id === viewUi.spotlightId);
  if (!m) return "";

  const col = sanitizeCssColor(m.color, "#38bdf8");
  const ranks = computeModelCategoryRanks(bm, m.canonical_id);
  const paretoSet = new Set(bm.pareto_frontier_ids || []);
  const onPareto = paretoSet.has(m.canonical_id);
  const hasParetoCoords =
    m.composite_score !== null &&
    m.pricing?.blended_per_1m !== null &&
    Number(m.pricing?.blended_per_1m) > 0 &&
    Number(m.sources_count || 0) >= 2;
  const inSweetZone =
    hasParetoCoords && Number(m.composite_score) >= 75 && Number(m.pricing.blended_per_1m) <= 5;
  const inRadar = compareSet.has(m.canonical_id);

  const snaps = Array.isArray(history?.snapshots) ? history.snapshots : [];
  const lastSnap = snaps.length ? snaps[snaps.length - 1] : null;
  const isLabLeaderNow = lastSnap?.top_by_provider?.[m.provider]?.id === m.canonical_id;
  const daysAsLabLeader = snaps.filter((s) => s?.top_by_provider?.[m.provider]?.id === m.canonical_id).length;

  const lm = m.benchmarks?.lmarena;
  const lb = m.benchmarks?.livebench;
  const aa = m.benchmarks?.artificial_analysis;
  const rel = findRelatedNewsAndVideos(m.name, news);

  return `
    <section class="intel-spotlight-card" style="--spot-col:${col}" id="intelSpotlightCard">
      <div class="intel-spot-head">
        <div class="intel-spot-ident">
          ${renderBrandMark(m, { size: 36 })}
          <div>
            <div class="intel-spot-title-row">
              <h3>${escapeHtml(m.name)}</h3>
              ${ranks.overall ? `<span class="intel-spot-badge">#${ranks.overall.rank} Global · ${Number(m.composite_score).toFixed(1)}/100</span>` : ""}
              ${onPareto ? `<span class="intel-pareto-tag">Pareto Ótimo</span>` : ""}
              ${m.is_open_weight ? `<span class="intel-ow-tag">Open-Weight</span>` : ""}
            </div>
            <p class="intel-spot-sub">${escapeHtml(m.provider_name || m.provider)} · ${m.sources_count || 0}/3 fontes · ${fmtPrice(m.pricing?.blended_per_1m)}/1M · Ctx ${fmtContext(m.context_length)}${m.release_date ? ` · Lançado ${escapeHtml(m.release_date)}` : ""}</p>
          </div>
        </div>
        <div class="intel-spot-actions">
          <button type="button" class="btn btn-outline btn-xs${inRadar ? " is-zoom-on" : ""}" data-toggle-compare="${escapeHtml(m.canonical_id)}">${inRadar ? "✓ No Radar" : "+ Radar"}</button>
          <button type="button" class="btn btn-outline btn-xs" data-spot-jump="leaderboard">Leaderboard</button>
          ${hasParetoCoords ? `<button type="button" class="btn btn-outline btn-xs" data-spot-jump="pareto">Pareto</button>` : ""}
          <button type="button" class="btn btn-outline btn-xs" data-spot-jump="history">Evolução</button>
          <button type="button" class="intel-expand-btn" id="intelSpotlightCloseBtn" aria-label="Fechar Raio-X" title="Fechar Raio-X">✕</button>
        </div>
      </div>

      <div class="intel-spot-grid">
        <div class="intel-spot-box">
          <span class="intel-spot-kicker">Posição nas Leaderboards</span>
          <div class="intel-spot-ranks">
            ${LEADERBOARD_TABS.map((t) => {
              const r = ranks[t.id];
              if (!r) return "";
              return `<button type="button" class="intel-spot-rank-pill" data-spot-lb-tab="${t.id}"><span>${escapeHtml(t.label)}</span><strong>#${r.rank}</strong><small>${r.score.toFixed(1)}</small></button>`;
            }).join("")}
          </div>
        </div>

        <div class="intel-spot-box">
          <span class="intel-spot-kicker">Benchmarks Brutos &amp; Presença nos Gráficos</span>
          <div class="intel-spot-metrics">
            <span><strong>In / Out:</strong> ${fmtPrice(m.pricing?.input_per_1m)} / ${fmtPrice(m.pricing?.output_per_1m)}</span>
            ${lm?.text_elo ? `<span><strong>LMArena:</strong> ${lm.text_elo} (#${lm.text_rank || "?"})</span>` : ""}
            ${lm?.webdev_elo ? `<span><strong>WebDev:</strong> ${lm.webdev_elo}</span>` : ""}
            ${lm?.agent_score ? `<span><strong>Agent:</strong> ${lm.agent_score}%</span>` : ""}
            ${lb?.overall ? `<span><strong>LiveBench 2.0:</strong> ${lb.overall}</span>` : ""}
            ${aa?.intelligence_index ? `<span><strong>AA:</strong> ${aa.intelligence_index} / ${aa.coding_agent_index ?? "—"}</span>` : ""}
            <span><strong>Pareto:</strong> ${onPareto ? "Na Fronteira Ótima" : inSweetZone ? "Na Zona Ótima (≥75 · ≤$5)" : hasParetoCoords ? "Visível no gráfico" : "Sem preço/fontes suficientes"}</span>
            <span><strong>Evolução (${escapeHtml(m.provider_name)}):</strong> ${isLabLeaderNow ? `Líder atual do lab (${daysAsLabLeader}d no histórico)` : daysAsLabLeader > 0 ? `Liderou o lab durante ${daysAsLabLeader}d` : `Abaixo do líder atual de ${escapeHtml(m.provider_name)}`}</span>
          </div>
        </div>

        ${
          rel.articles.length || rel.videos.length
            ? `<div class="intel-spot-box intel-spot-box-wide">
                 <span class="intel-spot-kicker">Novidades &amp; Vídeos YouTube Relacionados (${rel.articles.length + rel.videos.length})</span>
                 <div class="intel-spot-links">
                   ${rel.articles
                     .map(
                       (a) => `<a class="intel-spot-link" href="${escapeHtml(a.url)}" target="_blank" rel="noopener noreferrer"><span class="intel-spot-link-tag">Notícia</span><span>${escapeHtml(a.title)}</span><small>${escapeHtml(a.source_name || "")} ↗</small></a>`
                     )
                     .join("")}
                   ${rel.videos
                     .map(
                       (v) => `<a class="intel-spot-link is-yt" href="${escapeHtml(v.url)}" target="_blank" rel="noopener noreferrer"><span class="intel-spot-link-tag is-yt">YouTube</span><span>${escapeHtml(v.title)}</span><small>${escapeHtml(v.channel_name || "")} ↗</small></a>`
                     )
                     .join("")}
                 </div>
               </div>`
            : ""
        }
      </div>
    </section>
  `;
}

function buildGlobalSearchDropdownHtml(query, bm, pendingModels) {
  const q = foldText(String(query || "").trim());
  const matches = [];

  for (const pm of pendingModels) {
    const hay = foldText(`${pm.name} ${pm.provider_name} ${pm.provider}`);
    if (!q || hay.includes(q)) {
      matches.push({
        id: pm.id,
        name: pm.name,
        provider: pm.provider,
        providerName: pm.provider_name,
        badge: "Recém-anunciado",
        isPending: true,
        score: -1,
      });
    }
  }

  for (const m of bm?.models || []) {
    const hay = foldText(`${m.name} ${m.provider_name} ${m.canonical_id}`);
    if (!q || hay.includes(q)) {
      matches.push({
        id: m.canonical_id,
        name: m.name,
        provider: m,
        providerName: m.provider_name || m.provider,
        badge: m.rank ? `#${m.rank} · ${Number(m.composite_score || 0).toFixed(1)}` : "Sem score",
        isPending: false,
        score: Number(m.composite_score || 0),
      });
    }
  }

  if (!matches.length) {
    return `<div class="intel-gsearch-empty">Nenhum modelo encontrado para "${escapeHtml(query)}".</div>`;
  }

  return matches
    .slice(0, 10)
    .map(
      (item, idx) => `
      <button type="button" class="intel-gsearch-item${idx === 0 ? " is-first" : ""}" data-select-spotlight="${escapeHtml(item.id)}">
        <span class="intel-gsearch-left">
          ${renderBrandMark(item.provider, { size: 18, pill: false })}
          <strong>${escapeHtml(item.name)}</strong>
          <small>${escapeHtml(item.providerName)}</small>
        </span>
        <span class="intel-gsearch-badge${item.isPending ? " is-pending" : ""}">${escapeHtml(item.badge)}</span>
      </button>`
    )
    .join("");
}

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
  const shown = list.slice(0, limit).map((item, idx) => ({ ...item, realRank: idx + 1 }));
  if (viewUi.spotlightId && !shown.some((x) => x.model.canonical_id === viewUi.spotlightId)) {
    const spotIdx = list.findIndex((x) => x.model.canonical_id === viewUi.spotlightId);
    if (spotIdx >= 0) {
      shown.push({ ...list[spotIdx], realRank: spotIdx + 1 });
    }
  }
  const maxVal = shown.length ? Math.max(...shown.map((x) => x.score), 100) : 100;

  const rowsHtml = shown.length
    ? shown
        .map((item) => {
          const m = item.model;
          const rankIdx = item.realRank - 1;
          const mCol = sanitizeCssColor(m.color, "#38bdf8");
          const pctRatio = Math.max(0.1, Math.min(1, item.score / maxVal)).toFixed(3);
          const inCmp = compareSet.has(m.canonical_id);
          const isExp = viewUi.lbExpandedId === m.canonical_id;
          const isSpot = viewUi.spotlightId === m.canonical_id;
          const lm = m.benchmarks?.lmarena;
          const lb = m.benchmarks?.livebench;
          const aa = m.benchmarks?.artificial_analysis;
          const podiumCls = rankIdx === 0 ? " is-podium-1" : rankIdx === 1 ? " is-podium-2" : rankIdx === 2 ? " is-podium-3" : "";
          const axesPills = focused
            ? `<div class="intel-lb-axes-mini">
                 ${m.axes?.coding ? `<span>Cod <b>${Math.round(m.axes.coding)}</b></span>` : ""}
                 ${m.axes?.agentic ? `<span>Ag <b>${Math.round(m.axes.agentic)}</b></span>` : ""}
                 ${m.axes?.reasoning ? `<span>Rsn <b>${Math.round(m.axes.reasoning)}</b></span>` : ""}
                 ${m.context_length ? `<span>${fmtContext(m.context_length)}</span>` : ""}
               </div>`
            : "";
          return `
          <div class="intel-lb-row${podiumCls}${isExp ? " is-expanded" : ""}${isSpot ? " is-spotlight" : ""}" style="--row-col:${mCol}" data-lb-expand="${escapeHtml(m.canonical_id)}">
            <div class="intel-lb-main">
              <span class="intel-lb-rank${rankIdx === 0 ? " is-gold" : rankIdx === 1 ? " is-silver" : rankIdx === 2 ? " is-bronze" : ""}">${rankIdx === 0 ? "1" : rankIdx === 1 ? "2" : rankIdx === 2 ? "3" : `#${rankIdx + 1}`}</span>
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

  const spotlightScatterPt = viewUi.spotlightId ? allPts.find((p) => p.id === viewUi.spotlightId) || null : null;
  const labelSeeds = spotlightScatterPt && !paretoPts.some((p) => p.id === spotlightScatterPt.id)
    ? [spotlightScatterPt, ...paretoPts]
    : paretoPts;
  const cleanLabels = placeCollisionFreeScatterLabels(labelSeeds, allPts, {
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
  const filterProvs = ["anthropic", "openai", "google", "deepseek", "qwen", "moonshotai", "xai"].filter((p) => provCounts.has(p));

  const selectedModel =
    (viewUi.spotlightId ? models.find((m) => m.canonical_id === viewUi.spotlightId) : null) ||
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
              const isSpot = viewUi.spotlightId === m.canonical_id;
              const isSel = selectedModel && selectedModel.canonical_id === m.canonical_id;
              const dimmed = !isSpot && viewUi.scatterProviderFilter !== "all" && m.provider !== viewUi.scatterProviderFilter;
              const r = isSpot ? 8.2 : isSel ? 7.4 : isPareto ? 5.8 : 4.3;
              const op = dimmed ? "0.14" : isPareto || isSel || isSpot ? "1" : "0.78";
              const mCol = sanitizeCssColor(m.color, "#38bdf8");
              return `
                <g class="intel-scatter-dot${isSel ? " is-selected" : ""}${isSpot ? " is-spotlight" : ""}" data-scatter-id="${escapeHtml(m.canonical_id)}" data-scatter-name="${escapeHtml(m.name)}" data-scatter-score="${escapeHtml(m.composite_score)}" data-scatter-price="${escapeHtml(fmtPrice(m.pricing.blended_per_1m))}" data-scatter-ctx="${escapeHtml(fmtContext(m.context_length))}" data-scatter-pareto="${isPareto ? "1" : "0"}" tabindex="0">
                  <circle cx="${x}" cy="${y}" r="11" fill="transparent" />
                  ${isSpot ? `<circle class="intel-spotlight-ring" cx="${x}" cy="${y}" r="12.5" fill="none" stroke="${mCol}" stroke-width="2" />` : ""}
                  <circle class="intel-dot-vis" cx="${x}" cy="${y}" r="${r}" fill="${mCol}" stroke="${isPareto || isSel || isSpot ? "var(--text-primary)" : "var(--bg-surface)"}" stroke-width="${isSpot ? 2.8 : isSel ? 2.4 : isPareto ? 1.5 : 1}" opacity="${op}" />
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

  const rangeDays = HISTORY_RANGES.includes(Number(viewUi.historyRange)) ? Number(viewUi.historyRange) : 30;
  const recentSnaps = snaps.slice(-rangeDays);
  const estCount = recentSnaps.filter((s) => Boolean(s?.estimated)).length;
  const liveCount = recentSnaps.length - estCount;
  const firstLiveIdx = estCount > 0 ? recentSnaps.findIndex((s) => !s?.estimated) : -1;

  const spotModel = viewUi.spotlightId
    ? (bm.models || []).find((m) => m.canonical_id === viewUi.spotlightId)
    : null;
  const spotProv = spotModel?.provider || (viewUi.spotlightId?.startsWith("pending:") ? inferProviderMeta(viewUi.spotlightId.slice(8)).key : null);

  const series = topProvs
    .map((prov) => {
      const pts = recentSnaps
        .map((s, idx) => {
          const val = s?.top_by_provider?.[prov]?.score;
          return val !== undefined && val !== null ? { idx, date: s.date, score: Number(val) } : null;
        })
        .filter(Boolean);
      const firstScore = pts.length ? pts[0].score : 0;
      const lastScore = pts.length ? pts[pts.length - 1].score : 0;
      return {
        prov,
        name: provMetaMap.get(prov)?.name || prov,
        color: provMetaMap.get(prov)?.color || "#94a3b8",
        pts,
        delta: Number((lastScore - firstScore).toFixed(1)),
      };
    })
    .filter((s) => s.pts.length >= 2);

  const allScores = series.flatMap((s) => s.pts.map((p) => p.score));
  const minS = Math.max(30, Math.floor((Math.min(...allScores, 60) - 5) / 10) * 10);
  const maxS = 100;

  const mapX = (idx) => padL + (idx / Math.max(1, recentSnaps.length - 1)) * plotW;
  const mapY = (sc) => padT + plotH - ((sc - minS) / Math.max(1, maxS - minS)) * plotH;
  const yTicks = [minS, Math.round((minS + maxS) / 2), maxS];
  const midIdx = Math.floor((recentSnaps.length - 1) / 2);

  const subDesc =
    estCount > 0
      ? `Últimos ${recentSnaps.length} dias (${liveCount} ao vivo · ${estCount} reconstruídos por data de lançamento)`
      : `Melhor modelo por laboratório nos últimos ${recentSnaps.length} dias (snapshots ao vivo)`;

  return `
    <article class="intel-chart-card${focused ? " is-focused" : ""}">
      <div class="intel-card-head">
        <div>
          <h3 class="intel-card-title">${titleText}</h3>
          <p class="intel-card-sub">${escapeHtml(subDesc)}</p>
        </div>
        <div class="intel-head-tools">
          <div class="intel-range-seg" role="group" aria-label="Janela temporal da evolução">
            ${HISTORY_RANGES.map(
              (d) => `<button type="button" class="intel-range-btn${rangeDays === d ? " active" : ""}" aria-pressed="${rangeDays === d ? "true" : "false"}" data-hist-range="${d}">${d}d</button>`
            ).join("")}
          </div>
          <button type="button" class="intel-expand-btn" data-set-focus="${focused ? "overview" : "history"}">${focused ? "↙ Geral" : "⤢"}</button>
        </div>
      </div>

      <div class="intel-svg-box">
        <svg viewBox="0 0 ${W} ${H}" class="intel-chart-svg" role="img" aria-label="Evolução temporal dos líderes">
          ${
            firstLiveIdx > 0
              ? `<rect x="${padL}" y="${padT}" width="${(mapX(firstLiveIdx) - padL).toFixed(1)}" height="${plotH}" class="intel-hist-est-zone" />
                 <line x1="${mapX(firstLiveIdx).toFixed(1)}" y1="${padT}" x2="${mapX(firstLiveIdx).toFixed(1)}" y2="${H - padB}" class="intel-hist-live-divider" />
                 <text x="${(mapX(firstLiveIdx) + 4).toFixed(1)}" y="${padT + 10}" class="intel-hist-live-lbl">Ao vivo →</text>`
              : ""
          }
          ${yTicks
            .map((yv) => {
              const y = mapY(yv).toFixed(1);
              return `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" class="intel-grid-line" />
                      <text x="${padL - 7}" y="${Number(y) + 3.5}" text-anchor="end" class="intel-axis-lbl">${yv}</text>`;
            })
            .join("")}
          <text x="${padL}" y="${H - 8}" text-anchor="start" class="intel-axis-lbl">${escapeHtml(recentSnaps[0].date)}</text>
          ${recentSnaps.length >= 14 ? `<text x="${mapX(midIdx).toFixed(1)}" y="${H - 8}" text-anchor="middle" class="intel-axis-lbl">${escapeHtml(recentSnaps[midIdx].date)}</text>` : ""}
          <text x="${W - padR}" y="${H - 8}" text-anchor="end" class="intel-axis-lbl">${escapeHtml(recentSnaps[recentSnaps.length - 1].date)}</text>
          ${series
            .map((s) => {
              const poly = s.pts.map((p) => `${mapX(p.idx).toFixed(1)},${mapY(p.score).toFixed(1)}`).join(" ");
              const last = s.pts[s.pts.length - 1];
              const isSpotSeries = spotProv && s.prov === spotProv;
              const sw = isSpotSeries ? "3.4" : "2.4";
              const op = spotProv && !isSpotSeries ? "0.28" : "1";
              return `
                <g class="intel-line-series${isSpotSeries ? " is-spotlight" : ""}" data-series-id="${escapeHtml(s.prov)}" style="opacity:${op}">
                  <polyline points="${poly}" fill="none" stroke="${s.color}" stroke-width="${sw}" stroke-linejoin="round" stroke-linecap="round" />
                  <circle cx="${mapX(last.idx).toFixed(1)}" cy="${mapY(last.score).toFixed(1)}" r="${isSpotSeries ? "5" : "4"}" fill="${s.color}" stroke="var(--bg-surface)" stroke-width="1.3" />
                </g>`;
            })
            .join("")}
        </svg>
      </div>

      <div class="intel-legend-row">
        ${series
          .map((s) => {
            const isSpotSeries = spotProv && s.prov === spotProv;
            const dTag =
              Math.abs(s.delta) >= 0.1
                ? ` <em class="intel-hist-delta ${s.delta > 0 ? "is-up" : "is-down"}">${s.delta > 0 ? "+" : ""}${s.delta.toFixed(1)}</em>`
                : "";
            return `<span class="intel-legend-item${isSpotSeries ? " is-spotlight" : ""}" data-highlight-series="${escapeHtml(s.prov)}">${renderBrandMark(s.prov, { size: 16, pill: false })}${escapeHtml(s.name)} <strong>${s.pts[s.pts.length - 1].score.toFixed(1)}</strong>${dTag}</span>`;
          })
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
  const pendingModels = extractPendingFrontierModels(bm, st.news);
  const activeSpotlightObj = viewUi.spotlightId
    ? pendingModels.find((p) => p.id === viewUi.spotlightId) ||
      (bm.models || []).find((m) => m.canonical_id === viewUi.spotlightId) ||
      null
    : null;
  if (viewUi.spotlightId && !activeSpotlightObj) {
    viewUi.spotlightId = null;
  }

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
        <span class="intel-health-meta">${bm.models.length} modelos${pendingModels.length ? ` · +${pendingModels.length} anunciado${pendingModels.length > 1 ? "s" : ""}` : ""} · ${escapeHtml(fmtRelativeIso(bm.generated_at))}</span>
      </div>

      ${renderHeroLead(bm)}

      ${renderPendingModelsStrip(pendingModels)}

      <nav class="intel-focus-bar" aria-label="Foco de gráficos e pesquisa global de modelos">
        <div class="intel-focus-pills-group">
          ${FOCUS_TABS.map(
            (t) => `<button type="button" class="intel-focus-pill${t.id === fTab ? " active" : ""}" aria-pressed="${t.id === fTab ? "true" : "false"}" data-set-focus="${t.id}">${escapeHtml(t.label)}</button>`
          ).join("")}
        </div>
        <div class="intel-gsearch-wrap" id="intelGlobalSearchWrap">
          <svg class="icon intel-gsearch-ico" aria-hidden="true"><use href="#i-search"></use></svg>
          <input
            type="search"
            class="intel-gsearch-input"
            id="intelGlobalModelSearch"
            placeholder="Raio-X de modelo (ex.: Grok 5, Opus, Gemini)..."
            value="${escapeHtml(viewUi.globalSearch)}"
            autocomplete="off"
            aria-label="Pesquisar modelo em todo o AI Lab"
          />
          ${
            viewUi.globalSearch || viewUi.spotlightId
              ? `<button type="button" class="intel-gsearch-clear" id="intelGlobalSearchClear" aria-label="Limpar pesquisa" title="Limpar">✕</button>`
              : ""
          }
          <div class="intel-gsearch-dropdown hidden" id="intelGlobalModelDropdown" role="listbox"></div>
        </div>
      </nav>

      ${renderSpotlightPanel(bm, st.history, st.news, compareSet, pendingModels)}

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

  // Seletor 7d / 30d / 90d na Evolução dos Líderes
  root.querySelectorAll("[data-hist-range]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const d = Number(btn.dataset.histRange);
      if (HISTORY_RANGES.includes(d) && viewUi.historyRange !== d) {
        viewUi.historyRange = d;
        renderAiIntelView({ root, titleEl, subtitleEl, handlers });
      }
    });
  });

  // Seleção de Raio-X (faixa recém-anunciados + barra global)
  const applySpotlightSelection = (spotId) => {
    const target =
      pendingModels.find((p) => p.id === spotId) ||
      (bm.models || []).find((m) => m.canonical_id === spotId) ||
      null;
    if (!target) return;
    viewUi.spotlightId = spotId;
    viewUi.globalSearch = target.name || "";
    if (!target.isPending) {
      viewUi.scatterSelectedId = target.canonical_id;
      viewUi.lbExpandedId = target.canonical_id;
    }
    renderAiIntelView({ root, titleEl, subtitleEl, handlers });
  };

  root.querySelectorAll("[data-select-spotlight]").forEach((btn) => {
    btn.addEventListener("click", () => applySpotlightSelection(btn.dataset.selectSpotlight));
  });

  const gWrap = root.querySelector("#intelGlobalSearchWrap");
  const gInp = root.querySelector("#intelGlobalModelSearch");
  const gDrop = root.querySelector("#intelGlobalModelDropdown");
  if (gWrap && gInp && gDrop) {
    const openDrop = () => {
      gDrop.innerHTML = buildGlobalSearchDropdownHtml(gInp.value, bm, pendingModels);
      gDrop.classList.remove("hidden");
      gDrop.querySelectorAll("[data-select-spotlight]").forEach((btn) => {
        btn.addEventListener("mousedown", (e) => {
          e.preventDefault();
          applySpotlightSelection(btn.dataset.selectSpotlight);
        });
      });
    };
    gInp.addEventListener("focus", openDrop);
    gInp.addEventListener("input", () => {
      viewUi.globalSearch = gInp.value;
      openDrop();
    });
    gInp.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        gDrop.classList.add("hidden");
        gInp.blur();
      } else if (e.key === "Enter") {
        const first = gDrop.querySelector("[data-select-spotlight]");
        if (first) {
          e.preventDefault();
          applySpotlightSelection(first.dataset.selectSpotlight);
        }
      }
    });
    gInp.addEventListener("blur", () => {
      setTimeout(() => gDrop.classList.add("hidden"), 120);
    });
  }

  const clearSpotlight = () => {
    viewUi.spotlightId = null;
    viewUi.globalSearch = "";
    renderAiIntelView({ root, titleEl, subtitleEl, handlers });
  };
  root.querySelector("#intelGlobalSearchClear")?.addEventListener("click", clearSpotlight);
  root.querySelector("#intelSpotlightCloseBtn")?.addEventListener("click", clearSpotlight);

  root.querySelectorAll("[data-spot-jump]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const targetTab = btn.dataset.spotJump;
      if (targetTab === "leaderboard" && activeSpotlightObj && !activeSpotlightObj.isPending) {
        viewUi.lbSearch = activeSpotlightObj.name || "";
        viewUi.lbExpandedId = activeSpotlightObj.canonical_id;
      }
      if (targetTab) {
        viewUi.focusTab = targetTab;
        renderAiIntelView({ root, titleEl, subtitleEl, handlers });
      }
    });
  });

  root.querySelectorAll("[data-spot-lb-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      viewUi.lbTab = btn.dataset.spotLbTab || "overall";
      viewUi.focusTab = "leaderboard";
      if (activeSpotlightObj && !activeSpotlightObj.isPending) {
        viewUi.lbSearch = "";
        viewUi.lbExpandedId = activeSpotlightObj.canonical_id;
      }
      renderAiIntelView({ root, titleEl, subtitleEl, handlers });
    });
  });

  root.querySelectorAll("[data-spot-filter-prov]").forEach((btn) => {
    btn.addEventListener("click", () => {
      viewUi.lbSearch = btn.dataset.spotFilterProv || "";
      viewUi.focusTab = "leaderboard";
      renderAiIntelView({ root, titleEl, subtitleEl, handlers });
    });
  });
}
