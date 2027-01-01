/**
 * AI Center v8.5 — Secção "Novidades IA" (Pesquisa Não Destrutiva, PT-PT na UI & Focus Trap no Quick Reader)
 * - Mantém os títulos/resumos das notícias e vídeos no inglês original, uniformizando toda a interface em PT-PT.
 * - Pesquisa atualiza apenas #newsResultsHost (debounce 120ms) sem destruir o <input> nem interromper acentos PT-PT.
 * - Quick Reader e Video Preview usam installFocusTrap/releaseFocusTrap e ícone #i-close.
 */

import { escapeHtml, foldText, isSafeWebUrl, sanitizeCssColor } from "../utils.js";
import { installFocusTrap, releaseFocusTrap } from "../modals.js";
import { ensureTopbarLabSlot } from "./sidebarView.js";
import { extractPrimaryBrandFromNews, renderBrandMark } from "../providerIcons.js";
import {
  getAiIntelState,
  refreshAiIntel,
  toggleSavedNews,
  markNewsRead,
  markAllNewsRead,
  getUnreadNewsCount,
} from "../aiIntel.js";

const NEWS_CATEGORIES = [
  { id: "all", label: "Todas" },
  { id: "youtube", label: "Vídeos YouTube" },
  { id: "new_model", label: "Novos Modelos" },
  { id: "company_product", label: "Empresas" },
  { id: "open_source_local", label: "Open-Source" },
  { id: "dev_ides", label: "Dev & IDEs" },
  { id: "research", label: "Investigação" },
  { id: "saved", label: "Guardadas" },
];

const CAT_BADGE_LABELS = {
  new_model: "Novo Modelo",
  company_product: "Produto",
  open_source_local: "Open-Source",
  dev_ides: "Dev & IDEs",
  research: "Investigação",
};

/* AI_CENTER_V89_INTEL_PRO */
const YT_COLLAPSED_STORAGE_KEY = "ai_center_news_yt_collapsed_v1";

function readYtCollapsedPref() {
  try {
    return localStorage.getItem(YT_COLLAPSED_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function writeYtCollapsedPref(val) {
  try {
    localStorage.setItem(YT_COLLAPSED_STORAGE_KEY, val ? "1" : "0");
  } catch {
    // ignora
  }
}

const newsUi = {
  category: "all",
  company: "all",
  ytChannel: "all",
  ytCollapsed: readYtCollapsedPref(),
  signalMode: "highlights",
  q: "",
  limit: 36,
  readerId: null,
  readerVideoId: null,
};

let lastRenderCtx = null;
let newsSearchTimer = null;
let trappedModalEl = null;

function safeHttpsImageUrl(rawUrl) {
  if (!isSafeWebUrl(rawUrl)) return "";
  try {
    const u = new URL(String(rawUrl));
    return u.protocol === "https:" ? u.href : "";
  } catch {
    return "";
  }
}

function isHighlightItem(it) {
  if (!it || typeof it !== "object") return false;
  if (typeof it.is_highlight === "boolean") return it.is_highlight;
  if (it.source_id === "gh_llamacpp") return false;
  if (it.source_id === "hacker_news") {
    const pts = Number(it.hn_points || it.meta?.points || 0);
    return pts >= 350;
  }
  return true;
}

function parseEpoch(iso) {
  const ms = Date.parse(String(iso || ""));
  return Number.isFinite(ms) ? ms : 0;
}

function fmtRelativeLabel(iso) {
  const ms = parseEpoch(iso);
  if (!ms) return "";
  const diffMin = Math.max(0, Math.round((Date.now() - ms) / 60000));
  if (diffMin < 60) return `há ${Math.max(1, diffMin)}m`;
  const diffH = Math.floor(diffMin / 60);
  if (diffH < 24) return `há ${diffH}h`;
  const d = new Date(ms);
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startItem = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const dayDiff = Math.round((startToday - startItem) / 86400000);
  if (dayDiff === 1) return "Ontem";
  if (dayDiff < 7) return `há ${dayDiff}d`;
  return d.toLocaleDateString("pt-PT", { day: "2-digit", month: "short" });
}

function fmtViews(n) {
  const v = Number(n || 0);
  if (!v) return "";
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M visualizações`;
  if (v >= 1000) return `${Math.round(v / 1000)}k visualizações`;
  return `${v} visualizações`;
}

function getDateBucket(iso) {
  const ms = parseEpoch(iso);
  if (!ms) return { key: "older", label: "Mais antigas" };
  const d = new Date(ms);
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startItem = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const dayDiff = Math.round((startToday - startItem) / 86400000);
  if (dayDiff <= 0) return { key: "today", label: "Hoje" };
  if (dayDiff === 1) return { key: "yesterday", label: "Ontem" };
  if (dayDiff <= 7) return { key: "week", label: "Últimos 7 dias" };
  return { key: "older", label: "Este mês" };
}

function resolveVisualChips(it, brand) {
  let bigLabel = brand.name || it.company || it.source_name || "IA";
  const subChips = [];

  if (it.category === "new_model" && it.meta) {
    if (it.meta.context_length) {
      const ctx = Number(it.meta.context_length);
      subChips.push(
        ctx >= 1_000_000
          ? `${(ctx / 1_000_000).toFixed(ctx % 1_000_000 === 0 ? 0 : 1)}M ctx`
          : `${Math.round(ctx / 1000)}k ctx`
      );
    }
    if (it.meta.blended_per_1m !== null && it.meta.blended_per_1m !== undefined) {
      subChips.push(
        `$${Number(it.meta.blended_per_1m) < 0.1 ? Number(it.meta.blended_per_1m).toFixed(3) : Number(it.meta.blended_per_1m).toFixed(2)}/1M`
      );
    }
    if (it.meta.is_open_weight) subChips.push("Open-Weight");
  } else if (it.source_id === "hacker_news") {
    const pts = it.meta?.points ?? it.hn_points;
    const cmts = it.meta?.comments ?? it.hn_comments;
    if (pts) subChips.push(`▲ ${pts} pts`);
    if (cmts) subChips.push(`${cmts} comentários`);
  } else if (it.meta?.tag) {
    bigLabel = `${brand.name} ${it.meta.tag}`;
  }
  return { bigLabel, subChips };
}

function renderCardCover(it) {
  const brand = extractPrimaryBrandFromNews(it);
  const safeCol = sanitizeCssColor(brand.color, "#38bdf8");
  const { bigLabel, subChips } = resolveVisualChips(it, brand);
  const catLbl = CAT_BADGE_LABELS[it.category] || "Notícia IA";
  const timeLbl = fmtRelativeLabel(it.published_at);
  const imgUrl = safeHttpsImageUrl(it.image_url);

  const fallbackPoster = `
    <div class="news-poster-fallback" style="--poster-col:${safeCol}">
      <div class="news-poster-center">
        <div class="news-poster-logo-wrap">${renderBrandMark(brand.key, { size: 46 })}</div>
        <span class="news-poster-brand">${escapeHtml(bigLabel)}</span>
        ${
          subChips.length
            ? `<div class="news-poster-chips">${subChips.map((c) => `<span>${escapeHtml(c)}</span>`).join("")}</div>`
            : ""
        }
      </div>
    </div>
  `;

  return `
    <div class="news-v-cover" style="--poster-col:${safeCol}">
      ${fallbackPoster}
      ${
        imgUrl
          ? `<img class="news-v-photo" src="${escapeHtml(imgUrl)}" alt="" loading="lazy" referrerpolicy="no-referrer" />`
          : ""
      }
      <div class="news-v-cover-top">
        <span class="news-cat-badge is-${escapeHtml(it.category || "company_product")}">${escapeHtml(catLbl)}</span>
        <span class="news-v-time-pill">${escapeHtml(timeLbl)}</span>
      </div>
    </div>
  `;
}

function renderYoutubeCard(v) {
  const safeUrl = isSafeWebUrl(v.url) ? v.url : "#";
  const thumb = safeHttpsImageUrl(v.thumbnail);
  const models = Array.isArray(v.models_mentioned) ? v.models_mentioned.slice(0, 3) : [];
  const viewsLbl = fmtViews(v.views);

  return `
    <article class="yt-v-card" data-open-video="${escapeHtml(v.id)}">
      <div class="yt-v-thumb-wrap">
        ${thumb ? `<img class="yt-v-thumb" src="${escapeHtml(thumb)}" alt="" loading="lazy" referrerpolicy="no-referrer" />` : ""}
        <div class="yt-v-play-overlay" aria-hidden="true"><span>▶</span></div>
        <div class="yt-v-badges-top">
          <span class="yt-channel-pill">${escapeHtml(v.channel_name || "YouTube")}</span>
          <span class="news-v-time-pill">${escapeHtml(fmtRelativeLabel(v.published_at))}</span>
        </div>
      </div>
      <div class="yt-v-body">
        <h4 class="yt-v-title">${escapeHtml(v.title)}</h4>
        ${
          models.length
            ? `<div class="yt-models-row">${models.map((m) => `<span class="yt-model-chip">${escapeHtml(m)}</span>`).join("")}</div>`
            : ""
        }
        <p class="yt-v-summary">${escapeHtml(v.summary || "")}</p>
        <div class="yt-v-foot">
          <span class="yt-views-txt">${escapeHtml(viewsLbl || v.channel_handle || "")}</span>
          <a class="news-open-link" href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer" data-stop-card="1">Ver ↗</a>
        </div>
      </div>
    </article>
  `;
}

function renderYoutubeShowcase(videos, { fullGrid = false } = {}) {
  const filtered = videos.filter((v) => newsUi.ytChannel === "all" || v.channel_id === newsUi.ytChannel);
  const shown = fullGrid ? filtered : filtered.slice(0, 6);

  if (!videos.length) {
    return fullGrid
      ? `<div class="intel-empty-state">
           <div class="intel-empty-icon">${renderBrandMark("youtube", { size: 32 })}</div>
           <h2>Vídeos YouTube ainda por sincronizar</h2>
           <p>Corre o workflow <code>Update AI Center Live Intel</code> no GitHub Actions para carregar automaticamente os vídeos de <strong>WorldofAI</strong> e <strong>AI Search</strong>.</p>
         </div>`
      : "";
  }

  if (fullGrid) {
    return `
      <section class="yt-showcase-section is-full">
        <div class="yt-showcase-head">
          <div class="yt-showcase-title-group">
            ${renderBrandMark("youtube", { size: 22 })}
            <div>
              <h3>Vídeos IA · WorldofAI &amp; AI Search</h3>
              <p>Últimos vídeos analisados com modelos mencionados e resumo do conteúdo</p>
            </div>
          </div>
          <div class="yt-channel-filters">
            <button type="button" class="intel-mini-filter${newsUi.ytChannel === "all" ? " active" : ""}" data-yt-ch="all">Ambos (${videos.length})</button>
            <button type="button" class="intel-mini-filter${newsUi.ytChannel === "yt_worldofai" ? " active" : ""}" data-yt-ch="yt_worldofai">WorldofAI</button>
            <button type="button" class="intel-mini-filter${newsUi.ytChannel === "yt_aisearch" ? " active" : ""}" data-yt-ch="yt_aisearch">AI Search</button>
          </div>
        </div>

        <div class="yt-vertical-grid">
          ${shown.map(renderYoutubeCard).join("")}
        </div>
      </section>
    `;
  }

  const collapsed = Boolean(newsUi.ytCollapsed);
  return `
    <div class="yt-collapsible-shell${collapsed ? " is-collapsed" : ""}" id="ytCollapsibleShell">
      <div class="yt-collapsed-dock-row">
        <button type="button" class="yt-restore-pill" id="ytExpandBtn" aria-expanded="${collapsed ? "false" : "true"}" title="Expandir vídeos YouTube">
          ${renderBrandMark("youtube", { size: 17, pill: false })}
          <span>Vídeos YouTube</span>
          <span class="yt-restore-count">${videos.length}</span>
          <span class="yt-restore-arrow" aria-hidden="true">←</span>
        </button>
      </div>

      <div class="yt-expand-anim-wrap" aria-hidden="${collapsed ? "true" : "false"}">
        <div class="yt-expand-anim-inner">
          <section class="yt-showcase-section">
            <div class="yt-showcase-head">
              <div class="yt-showcase-title-group">
                ${renderBrandMark("youtube", { size: 22 })}
                <div>
                  <h3>Vídeos IA · WorldofAI &amp; AI Search</h3>
                  <p>Últimos vídeos analisados com modelos mencionados e resumo do conteúdo</p>
                </div>
              </div>
              <div class="yt-channel-filters">
                <button type="button" class="intel-mini-filter${newsUi.ytChannel === "all" ? " active" : ""}" data-yt-ch="all">Ambos (${videos.length})</button>
                <button type="button" class="intel-mini-filter${newsUi.ytChannel === "yt_worldofai" ? " active" : ""}" data-yt-ch="yt_worldofai">WorldofAI</button>
                <button type="button" class="intel-mini-filter${newsUi.ytChannel === "yt_aisearch" ? " active" : ""}" data-yt-ch="yt_aisearch">AI Search</button>
                ${
                  videos.length > shown.length
                    ? `<button type="button" class="news-strip-more" data-news-cat="youtube">Ver todos (${videos.length}) →</button>`
                    : ""
                }
                <button type="button" class="yt-collapse-btn" id="ytCollapseBtn" aria-expanded="${collapsed ? "false" : "true"}" title="Recolher faixa do YouTube para ver melhor as novidades">
                  <span>Recolher</span>
                  <span class="yt-collapse-arrow" aria-hidden="true">→</span>
                </button>
              </div>
            </div>

            <div class="yt-horizontal-track">
              ${shown.map(renderYoutubeCard).join("")}
            </div>
          </section>
        </div>
      </div>
    </div>
  `;
}

function renderQuickReaderModal(item, { isSaved }) {
  if (!item) return "";
  const safeUrl = isSafeWebUrl(item.url) ? item.url : "";
  const relLinks = (item.related_sources || []).filter((r) => r && isSafeWebUrl(r.url));
  const fullDate = parseEpoch(item.published_at)
    ? new Date(parseEpoch(item.published_at)).toLocaleString("pt-PT", {
        weekday: "short",
        day: "2-digit",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "";

  return `
    <div class="news-reader-backdrop" id="newsReaderBackdrop" role="dialog" aria-modal="true" aria-label="Leitura rápida">
      <div class="news-reader-dialog">
        <button type="button" class="news-reader-close" id="newsReaderCloseBtn" aria-label="Fechar">
          <svg class="icon"><use href="#i-close"></use></svg>
        </button>
        <div class="news-reader-cover-wrap">
          ${renderCardCover(item)}
        </div>
        <div class="news-reader-body">
          <div class="news-reader-meta">
            <strong>${escapeHtml(item.source_name || item.company || "")}</strong>
            <span>·</span>
            <span>${escapeHtml(fullDate)}</span>
            ${item.hn_points ? `<span>·</span><span>▲ ${Number(item.hn_points)} pts HN</span>` : ""}
          </div>
          <h2 class="news-reader-title">${escapeHtml(item.title)}</h2>
          <p class="news-reader-summary">${escapeHtml(item.summary || "Abre o artigo original para ler o anúncio completo.")}</p>
          ${
            (item.entities || []).length
              ? `<div class="news-entities">${item.entities.map((e) => `<span class="news-ent-pill">${escapeHtml(e)}</span>`).join("")}</div>`
              : ""
          }
          <div class="news-reader-actions">
            <button type="button" class="btn btn-secondary btn-sm" data-save-news="${escapeHtml(item.id)}">
              <svg class="icon"><use href="${isSaved ? "#i-star-fill" : "#i-star"}"></use></svg>
              <span>${isSaved ? "Guardada" : "Guardar"}</span>
            </button>
            ${relLinks
              .map(
                (rl) => `<a class="btn btn-outline btn-sm" href="${escapeHtml(rl.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(rl.name)} ↗</a>`
              )
              .join("")}
            ${
              safeUrl
                ? `<a class="btn btn-primary btn-sm" href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer" data-read-news="${escapeHtml(item.id)}">Ler artigo completo ↗</a>`
                : ""
            }
          </div>
        </div>
      </div>
    </div>
  `;
}

function renderVideoPreviewModal(v) {
  if (!v) return "";
  const safeUrl = isSafeWebUrl(v.url) ? v.url : "";
  const thumb = safeHttpsImageUrl(v.thumbnail);
  const chapters = Array.isArray(v.chapters) ? v.chapters : [];
  const models = Array.isArray(v.models_mentioned) ? v.models_mentioned : [];

  return `
    <div class="news-reader-backdrop" id="newsReaderBackdrop" role="dialog" aria-modal="true" aria-label="Resumo do vídeo">
      <div class="news-reader-dialog">
        <button type="button" class="news-reader-close" id="newsReaderCloseBtn" aria-label="Fechar">
          <svg class="icon"><use href="#i-close"></use></svg>
        </button>
        <div class="news-reader-cover-wrap">
          <div class="yt-v-thumb-wrap is-modal">
            ${thumb ? `<img class="yt-v-thumb" src="${escapeHtml(thumb)}" alt="" referrerpolicy="no-referrer" />` : ""}
            <div class="yt-v-badges-top">
              <span class="yt-channel-pill">${escapeHtml(v.channel_name || "YouTube")}</span>
              <span class="news-v-time-pill">${escapeHtml(fmtRelativeLabel(v.published_at))}</span>
            </div>
          </div>
        </div>
        <div class="news-reader-body">
          <div class="news-reader-meta">
            <strong>${escapeHtml(v.channel_name)}</strong>
            <span>·</span>
            <span>${escapeHtml(v.channel_handle || "")}</span>
            ${v.views ? `<span>·</span><span>${escapeHtml(fmtViews(v.views))}</span>` : ""}
          </div>
          <h2 class="news-reader-title">${escapeHtml(v.title)}</h2>
          ${
            models.length
              ? `<div class="yt-models-row">${models.map((m) => `<span class="yt-model-chip">${escapeHtml(m)}</span>`).join("")}</div>`
              : ""
          }
          <p class="news-reader-summary">${escapeHtml(v.summary || "")}</p>
          ${
            chapters.length
              ? `<div class="yt-chapters-box">
                   <span class="yt-chapters-kicker">Tópicos / Capítulos no Vídeo</span>
                   <ul class="yt-chapters-list">
                     ${chapters.map((c) => `<li><code>${escapeHtml(c.time)}</code><span>${escapeHtml(c.label)}</span></li>`).join("")}
                   </ul>
                 </div>`
              : ""
          }
          <div class="news-reader-actions">
            ${
              safeUrl
                ? `<a class="btn btn-primary btn-sm" href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer">Ver no YouTube ↗</a>`
                : ""
            }
          </div>
        </div>
      </div>
    </div>
  `;
}

function releaseActiveTrap(restore = true) {
  if (trappedModalEl) {
    releaseFocusTrap(trappedModalEl, { restore });
    trappedModalEl = null;
  }
}

export function isNewsReaderOpen() {
  return Boolean(newsUi.readerId || newsUi.readerVideoId);
}

export function closeNewsReaderModal() {
  if (!isNewsReaderOpen()) return false;
  releaseActiveTrap(true);
  newsUi.readerId = null;
  newsUi.readerVideoId = null;
  if (lastRenderCtx) {
    renderNewsView(lastRenderCtx);
  }
  return true;
}

export function cleanupNewsView() {
  if (newsSearchTimer) {
    clearTimeout(newsSearchTimer);
    newsSearchTimer = null;
  }
  releaseActiveTrap(false);
  newsUi.readerId = null;
  newsUi.readerVideoId = null;
  lastRenderCtx = null;
}

function buildNewsResultsHtml({ items, ytVideos, readSet, savedSet }) {
  const qFold = foldText(newsUi.q.trim());
  const isYoutubeOnly = newsUi.category === "youtube";
  const applyHighlightsFilter =
    newsUi.category === "all" && newsUi.signalMode === "highlights" && !qFold && newsUi.company === "all";

  const filteredVideos = qFold
    ? ytVideos.filter((v) =>
        foldText(`${v.title} ${v.summary} ${v.channel_name} ${(v.models_mentioned || []).join(" ")}`).includes(qFold)
      )
    : ytVideos;

  const filtered = isYoutubeOnly
    ? []
    : items.filter((it) => {
        if (applyHighlightsFilter && !isHighlightItem(it)) return false;
        if (newsUi.category === "saved") {
          if (!savedSet.has(it.id)) return false;
        } else if (newsUi.category !== "all" && it.category !== newsUi.category) {
          return false;
        }
        if (newsUi.company !== "all" && it.company !== newsUi.company) return false;
        if (qFold) {
          const hay = foldText(`${it.title} ${it.summary} ${it.company} ${it.source_name} ${(it.entities || []).join(" ")}`);
          if (!hay.includes(qFold)) return false;
        }
        return true;
      });

  const visibleItems = filtered.slice(0, newsUi.limit);
  const dateGroups = [];
  const groupMap = new Map();
  for (const it of visibleItems) {
    const b = getDateBucket(it.published_at);
    let grp = groupMap.get(b.key);
    if (!grp) {
      grp = { key: b.key, label: b.label, items: [] };
      groupMap.set(b.key, grp);
      dateGroups.push(grp);
    }
    grp.items.push(it);
  }

  const ytHtml = isYoutubeOnly
    ? renderYoutubeShowcase(filteredVideos, { fullGrid: true })
    : newsUi.category === "all" && newsUi.company === "all" && !newsUi.q
      ? renderYoutubeShowcase(filteredVideos, { fullGrid: false })
      : "";

  const feedHtml = isYoutubeOnly
    ? ""
    : dateGroups.length
      ? dateGroups
          .map(
            (grp) => `
          <section class="news-date-section">
            <div class="news-date-head">
              <h3>${escapeHtml(grp.label)}</h3>
              <span class="news-date-count">${grp.items.length}</span>
            </div>
            <div class="news-vertical-grid">
              ${grp.items
                .map((it) => {
                  const safeUrl = isSafeWebUrl(it.url) ? it.url : "";
                  const isRead = readSet.has(it.id);
                  const isSaved = savedSet.has(it.id);
                  const brand = extractPrimaryBrandFromNews(it);
                  const relLinks = (it.related_sources || []).filter((r) => r && isSafeWebUrl(r.url));
                  const hnPts = it.hn_points || it.meta?.points;
                  return `
                  <article class="news-v-card${isRead ? " is-read" : ""}${it.category === "new_model" ? " is-model-launch" : ""}" data-open-reader="${escapeHtml(it.id)}">
                    ${renderCardCover(it)}
                    <div class="news-v-body">
                      <div class="news-v-source-row">
                        <span class="news-v-source-name">
                          ${!isRead ? `<i class="news-unread-dot"></i>` : ""}
                          ${renderBrandMark(brand.key, { size: 15, pill: false })}
                          <span>${escapeHtml(it.source_name || it.company || "")}</span>
                          ${hnPts ? `<span class="news-hn-chip" title="Pontos no Hacker News">▲ ${Number(hnPts)}</span>` : ""}
                        </span>
                        <button type="button" class="card-icon-btn${isSaved ? " pinned" : ""}" data-save-news="${escapeHtml(it.id)}" title="${isSaved ? "Remover dos guardados" : "Guardar notícia"}" aria-label="Guardar notícia">
                          <svg class="icon"><use href="${isSaved ? "#i-star-fill" : "#i-star"}"></use></svg>
                        </button>
                      </div>

                      <h4 class="news-v-title">${escapeHtml(it.title)}</h4>
                      ${it.summary ? `<p class="news-v-summary">${escapeHtml(it.summary)}</p>` : ""}

                      <div class="news-v-foot">
                        <div class="news-entities">
                          ${(it.entities || [])
                            .slice(0, 2)
                            .map((ent) => `<span class="news-ent-pill">${escapeHtml(ent)}</span>`)
                            .join("")}
                        </div>
                        <div class="news-links">
                          ${
                            relLinks[0]
                              ? `<a class="news-rel-link" href="${escapeHtml(relLinks[0].url)}" target="_blank" rel="noopener noreferrer" data-stop-card="1">${escapeHtml(relLinks[0].name)} ↗</a>`
                              : ""
                          }
                          ${
                            safeUrl
                              ? `<a class="news-open-link" href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer" data-read-news="${escapeHtml(it.id)}" data-stop-card="1">Ler ↗</a>`
                              : ""
                          }
                        </div>
                      </div>
                    </div>
                  </article>`;
                })
                .join("")}
            </div>
          </section>`
          )
          .join("")
      : `<p class="intel-empty-hint">Nenhuma notícia encontrada com os filtros atuais.</p>`;

  const moreHtml =
    !isYoutubeOnly && filtered.length > visibleItems.length
      ? `<div class="news-load-more-wrap">
           <button type="button" class="btn btn-secondary btn-sm" id="newsLoadMoreBtn">Mostrar mais (${filtered.length - visibleItems.length} restantes)</button>
         </div>`
      : "";

  return `${ytHtml}${feedHtml}${moreHtml}`;
}

function wireNewsResultsListeners(resultsHost, { root, titleEl, subtitleEl, handlers }) {
  if (!resultsHost) return;
  resultsHost.querySelectorAll(".news-v-photo").forEach((img) => {
    img.addEventListener("error", () => img.remove());
  });
  resultsHost.querySelectorAll("[data-news-cat]").forEach((btn) => {
    btn.addEventListener("click", () => {
      newsUi.category = btn.dataset.newsCat || "all";
      newsUi.limit = 36;
      renderNewsView({ root, titleEl, subtitleEl, handlers });
    });
  });
  const ytShell = resultsHost.querySelector("#ytCollapsibleShell");
  if (ytShell) {
    const expandWrap = ytShell.querySelector(".yt-expand-anim-wrap");
    const collapseBtn = ytShell.querySelector("#ytCollapseBtn");
    const expandBtn = ytShell.querySelector("#ytExpandBtn");
    const setYtCollapsed = (nextCollapsed) => {
      newsUi.ytCollapsed = Boolean(nextCollapsed);
      writeYtCollapsedPref(newsUi.ytCollapsed);
      ytShell.classList.toggle("is-collapsed", newsUi.ytCollapsed);
      expandWrap?.setAttribute("aria-hidden", newsUi.ytCollapsed ? "true" : "false");
      collapseBtn?.setAttribute("aria-expanded", newsUi.ytCollapsed ? "false" : "true");
      expandBtn?.setAttribute("aria-expanded", newsUi.ytCollapsed ? "false" : "true");
    };
    collapseBtn?.addEventListener("click", () => setYtCollapsed(true));
    expandBtn?.addEventListener("click", () => setYtCollapsed(false));
  }
  resultsHost.querySelectorAll("[data-yt-ch]").forEach((btn) => {
    btn.addEventListener("click", () => {
      newsUi.ytChannel = btn.dataset.ytCh || "all";
      renderNewsView({ root, titleEl, subtitleEl, handlers });
    });
  });
  resultsHost.querySelectorAll("[data-save-news]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const saved = toggleSavedNews(btn.dataset.saveNews);
      handlers.onToast?.(saved ? "Notícia guardada." : "Notícia removida dos guardados.");
    });
  });
  resultsHost.querySelectorAll("[data-read-news]").forEach((link) => {
    link.addEventListener("click", (e) => {
      e.stopPropagation();
      markNewsRead(link.dataset.readNews);
    });
  });
  resultsHost.querySelectorAll("[data-stop-card]").forEach((a) => {
    a.addEventListener("click", (e) => e.stopPropagation());
  });
  resultsHost.querySelectorAll("[data-open-reader]").forEach((card) => {
    card.addEventListener("click", (e) => {
      if (e.target.closest("a, button")) return;
      const nid = card.dataset.openReader;
      newsUi.readerId = nid;
      newsUi.readerVideoId = null;
      markNewsRead(nid);
      renderNewsView({ root, titleEl, subtitleEl, handlers });
    });
  });
  resultsHost.querySelectorAll("[data-open-video]").forEach((card) => {
    card.addEventListener("click", (e) => {
      if (e.target.closest("a, button")) return;
      newsUi.readerVideoId = card.dataset.openVideo;
      newsUi.readerId = null;
      renderNewsView({ root, titleEl, subtitleEl, handlers });
    });
  });
  resultsHost.querySelector("#newsLoadMoreBtn")?.addEventListener("click", () => {
    newsUi.limit += 36;
    renderNewsView({ root, titleEl, subtitleEl, handlers });
  });
}

export function renderNewsView({ root, titleEl, subtitleEl, handlers = {} }) {
  lastRenderCtx = { root, titleEl, subtitleEl, handlers };
  releaseActiveTrap(false);

  const st = getAiIntelState();
  const feed = st.news;
  const rawItems = Array.isArray(feed?.items) ? feed.items : [];
  const items = [...rawItems].sort((a, b) => parseEpoch(b.published_at) - parseEpoch(a.published_at));
  const highlightItems = items.filter(isHighlightItem);
  const ytVideos = Array.isArray(feed?.youtube_videos)
    ? [...feed.youtube_videos].sort((a, b) => parseEpoch(b.published_at) - parseEpoch(a.published_at))
    : [];
  const unreadCount = getUnreadNewsCount();

  titleEl.textContent = "Novidades IA";
  subtitleEl.textContent = feed
    ? `${highlightItems.length} destaques · ${ytVideos.length} vídeos YouTube · ${unreadCount} por ler`
    : st.loading
      ? "A carregar feed de novidades…"
      : "Lançamentos de modelos, vídeos YouTube e laboratórios";

  const labActionsSlot = ensureTopbarLabSlot();
  if (labActionsSlot) {
    labActionsSlot.classList.remove("hidden");
    labActionsSlot.innerHTML = `
      ${
        unreadCount > 0
          ? `<button type="button" class="btn btn-secondary btn-xs" id="newsMarkAllReadBtn">
               <svg class="icon"><use href="#i-check"></use></svg>
               <span>Marcar lidas</span>
             </button>`
          : ""
      }
      <button type="button" class="btn btn-primary btn-xs" id="newsRefreshBtn"${st.loading ? " disabled" : ""}>
        <svg class="icon"><use href="#i-refresh"></use></svg>
        <span>${st.loading ? "A atualizar…" : "Atualizar"}</span>
      </button>
    `;
    labActionsSlot.querySelector("#newsMarkAllReadBtn")?.addEventListener("click", () => {
      markAllNewsRead();
      handlers.onToast?.("Todas as novidades marcadas como lidas.");
    });
    labActionsSlot.querySelector("#newsRefreshBtn")?.addEventListener("click", async () => {
      const ok = await refreshAiIntel({ force: true });
      handlers.onToast?.(ok ? "Feed de novidades e vídeos atualizado!" : "Sem novidades novas neste momento.", ok ? "info" : "warn");
    });
  }

  if (!feed || (!items.length && !ytVideos.length)) {
    root.innerHTML = `
      <div class="intel-empty-state">
        <div class="intel-empty-icon"><svg class="icon"><use href="#i-sparkles"></use></svg></div>
        <h2>${st.loading ? "A carregar Novidades IA…" : "Sem novidades na branch live-data ainda"}</h2>
        <p>${escapeHtml(st.error || "Tenta atualizar quando estiveres ligado à internet.")}</p>
        <div class="intel-empty-actions">
          <button type="button" class="btn btn-primary btn-sm" id="newsEmptyRetryBtn">Tentar novamente</button>
        </div>
      </div>
    `;
    root.querySelector("#newsEmptyRetryBtn")?.addEventListener("click", () => refreshAiIntel({ force: true }));
    return;
  }

  const readSet = new Set(st.user?.readNewsIds || []);
  const savedSet = new Set(st.user?.savedNewsIds || []);
  const companies = Array.from(new Set(items.map((it) => it.company).filter((c) => c && c !== "Community"))).sort((a, b) =>
    a.localeCompare(b, "en")
  );
  const catCounts = feed.category_counts || {};
  const isYoutubeOnly = newsUi.category === "youtube";

  const activeReaderItem = newsUi.readerId ? items.find((x) => x.id === newsUi.readerId) || null : null;
  const activeReaderVideo = newsUi.readerVideoId ? ytVideos.find((x) => x.id === newsUi.readerVideoId) || null : null;

  root.innerHTML = `
    <div class="intel-shell">
      <section class="news-controls-bar">
        <div class="news-search-row">
          <div class="search-input-wrap">
            <svg class="icon"><use href="#i-search"></use></svg>
            <input type="search" id="newsSearchInput" placeholder="Pesquisar modelos, empresas, vídeos, temas..." value="${escapeHtml(newsUi.q)}" autocomplete="off" />
          </div>
          ${
            !isYoutubeOnly
              ? `<div class="news-signal-seg" role="group" aria-label="Nível de curadoria">
                   <button type="button" class="news-signal-btn${newsUi.signalMode === "highlights" ? " active" : ""}" aria-pressed="${newsUi.signalMode === "highlights" ? "true" : "false"}" data-signal-mode="highlights" title="Apenas lançamentos, blogs oficiais e artigos de alto impacto">Destaques (${highlightItems.length})</button>
                   <button type="button" class="news-signal-btn${newsUi.signalMode === "all" ? " active" : ""}" aria-pressed="${newsUi.signalMode === "all" ? "true" : "false"}" data-signal-mode="all" title="Mostrar todas as entradas recolhidas">Tudo (${items.length})</button>
                 </div>
                 <select id="newsCompanySelect" class="control-select" aria-label="Filtrar por empresa">
                   <option value="all">Todas as empresas (${companies.length})</option>
                   ${companies
                     .map((c) => `<option value="${escapeHtml(c)}" ${newsUi.company === c ? "selected" : ""}>${escapeHtml(c)}</option>`)
                     .join("")}
                 </select>`
              : ""
          }
        </div>

        <div class="news-cats-row" role="tablist" aria-label="Categorias de notícias">
          ${NEWS_CATEGORIES.map((c) => {
            const cnt =
              c.id === "all"
                ? newsUi.signalMode === "highlights"
                  ? highlightItems.length
                  : items.length
                : c.id === "youtube"
                  ? ytVideos.length
                  : c.id === "saved"
                    ? savedSet.size
                    : catCounts[c.id] || 0;
            const active = newsUi.category === c.id;
            return `<button type="button" role="tab" aria-selected="${active ? "true" : "false"}" class="intel-tab-pill${active ? " active" : ""}" data-news-cat="${c.id}">
              <span>${escapeHtml(c.label)}</span>
              <span class="news-tab-cnt">${cnt}</span>
            </button>`;
          }).join("")}
        </div>
      </section>

      <div class="news-results-host" id="newsResultsHost">
        ${buildNewsResultsHtml({ items, ytVideos, readSet, savedSet })}
      </div>

      ${activeReaderItem ? renderQuickReaderModal(activeReaderItem, { isSaved: savedSet.has(activeReaderItem.id) }) : ""}
      ${!activeReaderItem && activeReaderVideo ? renderVideoPreviewModal(activeReaderVideo) : ""}
    </div>
  `;

  const resultsHost = root.querySelector("#newsResultsHost");
  wireNewsResultsListeners(resultsHost, { root, titleEl, subtitleEl, handlers });

  root.querySelectorAll(".news-controls-bar [data-signal-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      newsUi.signalMode = btn.dataset.signalMode === "all" ? "all" : "highlights";
      newsUi.limit = 36;
      renderNewsView({ root, titleEl, subtitleEl, handlers });
    });
  });

  root.querySelectorAll(".news-controls-bar [data-news-cat]").forEach((btn) => {
    btn.addEventListener("click", () => {
      newsUi.category = btn.dataset.newsCat || "all";
      newsUi.limit = 36;
      renderNewsView({ root, titleEl, subtitleEl, handlers });
    });
  });

  root.querySelector("#newsCompanySelect")?.addEventListener("change", (e) => {
    newsUi.company = e.target.value || "all";
    newsUi.limit = 36;
    renderNewsView({ root, titleEl, subtitleEl, handlers });
  });

  // Pesquisa não destrutiva: atualiza apenas #newsResultsHost (sem destruir <input> nem interromper acentos PT-PT)
  const inp = root.querySelector("#newsSearchInput");
  if (inp && resultsHost) {
    inp.addEventListener("input", () => {
      newsUi.q = inp.value;
      newsUi.limit = 36;
      if (newsSearchTimer) clearTimeout(newsSearchTimer);
      newsSearchTimer = setTimeout(() => {
        newsSearchTimer = null;
        resultsHost.innerHTML = buildNewsResultsHtml({ items, ytVideos, readSet, savedSet });
        wireNewsResultsListeners(resultsHost, { root, titleEl, subtitleEl, handlers });
      }, 120);
    });
  }

  // Modal Quick Reader / Vídeo com Focus Trap acessível
  const modalBackdrop = root.querySelector("#newsReaderBackdrop");
  if (modalBackdrop) {
    trappedModalEl = modalBackdrop;
    installFocusTrap(modalBackdrop, { autoFocus: true });
    modalBackdrop.querySelectorAll(".news-v-photo").forEach((img) => {
      img.addEventListener("error", () => img.remove());
    });
    modalBackdrop.querySelectorAll("[data-save-news]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const saved = toggleSavedNews(btn.dataset.saveNews);
        handlers.onToast?.(saved ? "Notícia guardada." : "Notícia removida dos guardados.");
      });
    });
    modalBackdrop.querySelectorAll("[data-read-news]").forEach((link) => {
      link.addEventListener("click", (e) => {
        e.stopPropagation();
        markNewsRead(link.dataset.readNews);
      });
    });
    modalBackdrop.querySelector("#newsReaderCloseBtn")?.addEventListener("click", () => closeNewsReaderModal());
    modalBackdrop.addEventListener("click", (e) => {
      if (e.target.id === "newsReaderBackdrop") closeNewsReaderModal();
    });
  }
}
