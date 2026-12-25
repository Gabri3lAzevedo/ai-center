/**
 * AI Center v8.1 — Secção "Novidades IA" (Cartões Verticais Visuais, Ordem Cronológica & Quick Reader)
 * - Grelha editorial de retângulos verticais agrupados por data ("Hoje", "Ontem", "Últimos 7 dias", "Mais antigas").
 * - Capa visual 16:10 em 100% dos cartões: imagem real (RSS / og:image) com fallback automático para poster AMOLED
 *   de marca (logo, gradiente, specs de novo modelo, tag de release ou pontos HN).
 * - Quick Reader modal de 1 toque para ler facilmente sem poluição antes de abrir o artigo completo.
 */

import { escapeHtml, foldText, isSafeWebUrl } from "../utils.js";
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
  { id: "new_model", label: "Novos Modelos" },
  { id: "company_product", label: "Empresas" },
  { id: "open_source_local", label: "Open-Source" },
  { id: "dev_ides", label: "Dev & IDEs" },
  { id: "research", label: "Investigação" },
  { id: "saved", label: "Guardadas" },
];

const CAT_BADGE_LABELS = {
  new_model: "New Model",
  company_product: "Product",
  open_source_local: "Open-Source",
  dev_ides: "Dev & IDEs",
  research: "Research",
};

const COMPANY_THEME = {
  "Google DeepMind": { color: "#4285f4", logo: "assets/logos/gemini.png" },
  Google: { color: "#4285f4", logo: "assets/logos/gemini.png" },
  OpenAI: { color: "#10a37f", logo: "assets/logos/chatgpt.png" },
  Anthropic: { color: "#d97757", logo: "assets/logos/claude.png" },
  DeepSeek: { color: "#4d6bfe", logo: "assets/logos/deepseek.png" },
  xAI: { color: "#cbd5e1", logo: "assets/logos/grok.png" },
  Meta: { color: "#0668e1", logo: null },
  "Mistral AI": { color: "#f97316", logo: null },
  Qwen: { color: "#7c3aed", logo: null },
  "Moonshot AI": { color: "#06b6d4", logo: null },
  "Z.ai": { color: "#22c55e", logo: null },
  MiniMax: { color: "#ec4899", logo: null },
  Tencent: { color: "#38bdf8", logo: null },
  "Hugging Face": { color: "#f59e0b", logo: null },
  Ollama: { color: "#e2e8f0", logo: null },
  Zed: { color: "#38bdf8", logo: "assets/logos/zed.png" },
  "ggml-org": { color: "#22c55e", logo: null },
  Community: { color: "#ff6600", logo: null },
};

const newsUi = {
  category: "all",
  company: "all",
  q: "",
  limit: 36,
  readerId: null,
};

function parseEpoch(iso) {
  const ms = Date.parse(String(iso || ""));
  return Number.isFinite(ms) ? ms : 0;
}

function fmtRelativeLabel(iso) {
  const ms = parseEpoch(iso);
  if (!ms) return "";
  const diffMin = Math.max(0, Math.round((Date.now() - ms) / 60000));
  if (diffMin < 60) return `${Math.max(1, diffMin)}m ago`;
  const diffH = Math.floor(diffMin / 60);
  if (diffH < 24) return `${diffH}h ago`;
  const d = new Date(ms);
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startItem = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const dayDiff = Math.round((startToday - startItem) / 86400000);
  if (dayDiff === 1) return "Yesterday";
  if (dayDiff < 7) return `${dayDiff}d ago`;
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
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

function resolveVisualMeta(it) {
  const theme = COMPANY_THEME[it.company] || {};
  const color = it.meta?.color || theme.color || "#38bdf8";
  const logo = it.meta?.logo || theme.logo || null;
  let bigLabel = it.company || it.source_name || "AI";
  let subChips = [];

  if (it.category === "new_model" && it.meta) {
    if (it.meta.context_length) {
      const ctx = Number(it.meta.context_length);
      subChips.push(ctx >= 1_000_000 ? `${(ctx / 1_000_000).toFixed(ctx % 1_000_000 === 0 ? 0 : 1)}M ctx` : `${Math.round(ctx / 1000)}k ctx`);
    }
    if (it.meta.blended_per_1m !== null && it.meta.blended_per_1m !== undefined) {
      subChips.push(`$${Number(it.meta.blended_per_1m) < 0.1 ? Number(it.meta.blended_per_1m).toFixed(3) : Number(it.meta.blended_per_1m).toFixed(2)}/1M`);
    }
    if (it.meta.is_open_weight) subChips.push("Open-Weight");
  } else if (it.source_id === "hacker_news") {
    const pts = it.meta?.points ?? it.hn_points;
    const cmts = it.meta?.comments ?? it.hn_comments;
    bigLabel = it.meta?.domain || "Hacker News";
    if (pts) subChips.push(`▲ ${pts} pts`);
    if (cmts) subChips.push(`${cmts} comments`);
  } else if (it.meta?.tag) {
    bigLabel = it.meta.tag;
    if (it.meta.repo) subChips.push(it.meta.repo);
  }

  return { color, logo, bigLabel, subChips };
}

function renderCardCover(it) {
  const vis = resolveVisualMeta(it);
  const catLbl = CAT_BADGE_LABELS[it.category] || "AI News";
  const timeLbl = fmtRelativeLabel(it.published_at);
  const imgUrl = isSafeWebUrl(it.image_url) ? it.image_url : "";

  const fallbackPoster = `
    <div class="news-poster-fallback" style="--poster-col:${escapeHtml(vis.color)}">
      <div class="news-poster-glow"></div>
      <div class="news-poster-center">
        ${
          vis.logo
            ? `<div class="news-poster-logo-box"><img src="${escapeHtml(vis.logo)}" alt="" width="34" height="34" loading="lazy" /></div>`
            : `<span class="news-poster-monogram">${escapeHtml(String(it.company || "AI").slice(0, 2).toUpperCase())}</span>`
        }
        <span class="news-poster-brand">${escapeHtml(vis.bigLabel)}</span>
        ${
          vis.subChips.length
            ? `<div class="news-poster-chips">${vis.subChips.map((c) => `<span>${escapeHtml(c)}</span>`).join("")}</div>`
            : ""
        }
      </div>
    </div>
  `;

  return `
    <div class="news-v-cover" style="--poster-col:${escapeHtml(vis.color)}">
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

function renderQuickReaderModal(item, { isSaved }) {
  if (!item) return "";
  const safeUrl = isSafeWebUrl(item.url) ? item.url : "";
  const relLinks = (item.related_sources || []).filter((r) => r && isSafeWebUrl(r.url));
  const fullDate = parseEpoch(item.published_at)
    ? new Date(parseEpoch(item.published_at)).toLocaleString("en-US", {
        weekday: "short",
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "";

  return `
    <div class="news-reader-backdrop" id="newsReaderBackdrop" role="dialog" aria-modal="true" aria-label="Leitura rápida">
      <div class="news-reader-dialog">
        <button type="button" class="news-reader-close" id="newsReaderCloseBtn" aria-label="Fechar">✕</button>
        <div class="news-reader-cover-wrap">
          ${renderCardCover(item)}
        </div>
        <div class="news-reader-body">
          <div class="news-reader-meta">
            <strong>${escapeHtml(item.source_name || item.company || "")}</strong>
            <span>·</span>
            <span>${escapeHtml(fullDate)}</span>
          </div>
          <h2 class="news-reader-title">${escapeHtml(item.title)}</h2>
          <p class="news-reader-summary">${escapeHtml(item.summary || "Open the original source to read the full announcement.")}</p>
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
                ? `<a class="btn btn-primary btn-sm" href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer" data-read-news="${escapeHtml(item.id)}">Read full article ↗</a>`
                : ""
            }
          </div>
        </div>
      </div>
    </div>
  `;
}

export function cleanupNewsView() {
  newsUi.readerId = null;
}

export function renderNewsView({ root, titleEl, subtitleEl, handlers = {} }) {
  const st = getAiIntelState();
  const feed = st.news;
  const rawItems = Array.isArray(feed?.items) ? feed.items : [];
  // Garantir ordenação estritamente cronológica no cliente (mesmo em cache anterior à v8.1)
  const items = [...rawItems].sort((a, b) => parseEpoch(b.published_at) - parseEpoch(a.published_at));
  const unreadCount = getUnreadNewsCount();

  titleEl.textContent = "Novidades IA";
  subtitleEl.textContent = feed
    ? `${items.length} notícias por ordem cronológica · ${unreadCount} por ler`
    : st.loading
      ? "A carregar feed de novidades…"
      : "Lançamentos de modelos, laboratórios e ecossistema dev";

  const labActionsSlot = document.getElementById("topbarLabActions");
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
      handlers.onToast?.(ok ? "Feed de novidades atualizado!" : "Sem novidades novas neste momento.", ok ? "info" : "warn");
    });
  }

  if (!feed || !items.length) {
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

  const companies = Array.from(new Set(items.map((it) => it.company).filter(Boolean))).sort((a, b) =>
    a.localeCompare(b, "en")
  );

  const qFold = foldText(newsUi.q.trim());
  const filtered = items.filter((it) => {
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
  const catCounts = feed.category_counts || {};

  // Agrupar em secções de data mantendo a ordem estritamente cronológica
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

  const activeReaderItem = newsUi.readerId ? items.find((x) => x.id === newsUi.readerId) || null : null;

  root.innerHTML = `
    <div class="intel-shell">
      <section class="news-controls-bar">
        <div class="news-search-row">
          <div class="search-input-wrap">
            <svg class="icon"><use href="#i-search"></use></svg>
            <input type="search" id="newsSearchInput" placeholder="Search models, companies, topics..." value="${escapeHtml(newsUi.q)}" autocomplete="off" />
          </div>
          <select id="newsCompanySelect" class="control-select" aria-label="Filtrar por empresa">
            <option value="all">Todas as fontes (${companies.length})</option>
            ${companies
              .map((c) => `<option value="${escapeHtml(c)}" ${newsUi.company === c ? "selected" : ""}>${escapeHtml(c)}</option>`)
              .join("")}
          </select>
        </div>

        <div class="news-cats-row" role="tablist">
          ${NEWS_CATEGORIES.map((c) => {
            const cnt =
              c.id === "all"
                ? items.length
                : c.id === "saved"
                  ? savedSet.size
                  : catCounts[c.id] || 0;
            return `<button type="button" class="intel-tab-pill${newsUi.category === c.id ? " active" : ""}" data-news-cat="${c.id}">
              <span>${escapeHtml(c.label)}</span>
              <span class="news-tab-cnt">${cnt}</span>
            </button>`;
          }).join("")}
        </div>
      </section>

      ${
        dateGroups.length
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
                      const relLinks = (it.related_sources || []).filter((r) => r && isSafeWebUrl(r.url));
                      return `
                      <article class="news-v-card${isRead ? " is-read" : ""}${it.category === "new_model" ? " is-model-launch" : ""}" data-open-reader="${escapeHtml(it.id)}">
                        ${renderCardCover(it)}
                        <div class="news-v-body">
                          <div class="news-v-source-row">
                            <span class="news-v-source-name">${!isRead ? `<i class="news-unread-dot"></i>` : ""}${escapeHtml(it.source_name || it.company || "")}</span>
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
                                  ? `<a class="news-open-link" href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer" data-read-news="${escapeHtml(it.id)}" data-stop-card="1">Read ↗</a>`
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
          : `<p class="intel-empty-hint">Nenhuma notícia encontrada com os filtros atuais.</p>`
      }

      ${
        filtered.length > visibleItems.length
          ? `<div class="news-load-more-wrap">
               <button type="button" class="btn btn-secondary btn-sm" id="newsLoadMoreBtn">Mostrar mais (${filtered.length - visibleItems.length} restantes)</button>
             </div>`
          : ""
      }

      ${activeReaderItem ? renderQuickReaderModal(activeReaderItem, { isSaved: savedSet.has(activeReaderItem.id) }) : ""}
    </div>
  `;

  // Esconder imagem quebrada automaticamente para mostrar o Poster Visual de marca por baixo
  root.querySelectorAll(".news-v-photo").forEach((img) => {
    img.addEventListener("error", () => {
      img.remove();
    });
  });

  // Wire filters
  root.querySelectorAll("[data-news-cat]").forEach((btn) => {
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

  const inp = root.querySelector("#newsSearchInput");
  if (inp) {
    inp.addEventListener("input", () => {
      const pos = inp.selectionStart;
      newsUi.q = inp.value;
      newsUi.limit = 36;
      renderNewsView({ root, titleEl, subtitleEl, handlers });
      const nextInp = root.querySelector("#newsSearchInput");
      if (nextInp) {
        nextInp.focus({ preventScroll: true });
        if (typeof pos === "number") nextInp.setSelectionRange(pos, pos);
      }
    });
  }

  root.querySelectorAll("[data-save-news]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const saved = toggleSavedNews(btn.dataset.saveNews);
      handlers.onToast?.(saved ? "Notícia guardada." : "Notícia removida dos guardados.");
    });
  });

  root.querySelectorAll("[data-read-news]").forEach((link) => {
    link.addEventListener("click", (e) => {
      e.stopPropagation();
      markNewsRead(link.dataset.readNews);
    });
  });

  root.querySelectorAll("[data-stop-card]").forEach((a) => {
    a.addEventListener("click", (e) => e.stopPropagation());
  });

  // Abrir Quick Reader ao clicar no cartão vertical
  root.querySelectorAll("[data-open-reader]").forEach((card) => {
    card.addEventListener("click", (e) => {
      if (e.target.closest("a, button")) return;
      const nid = card.dataset.openReader;
      newsUi.readerId = nid;
      markNewsRead(nid);
      renderNewsView({ root, titleEl, subtitleEl, handlers });
    });
  });

  // Fechar Quick Reader
  const closeReader = () => {
    newsUi.readerId = null;
    renderNewsView({ root, titleEl, subtitleEl, handlers });
  };
  root.querySelector("#newsReaderCloseBtn")?.addEventListener("click", closeReader);
  root.querySelector("#newsReaderBackdrop")?.addEventListener("click", (e) => {
    if (e.target.id === "newsReaderBackdrop") closeReader();
  });

  root.querySelector("#newsLoadMoreBtn")?.addEventListener("click", () => {
    newsUi.limit += 36;
    renderNewsView({ root, titleEl, subtitleEl, handlers });
  });
}
