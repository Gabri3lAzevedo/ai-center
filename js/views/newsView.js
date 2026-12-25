/**
 * AI Center v8.0 — Secção "Novidades IA" (js/views/newsView.js)
 * Feed automatizado 24/7 em inglês original (OpenRouter New Model Radar, Google DeepMind/AI,
 * OpenAI, Anthropic, Hugging Face, Ollama, Zed, llama.cpp e Hacker News filtrado).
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
  { id: "company_product", label: "Empresas & Produto" },
  { id: "open_source_local", label: "Open-Source / Local" },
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

const newsUi = {
  category: "all",
  company: "all",
  q: "",
  limit: 40,
};

function fmtTimeAgoEn(iso) {
  if (!iso) return "";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  const diffH = Math.max(0, Math.round((Date.now() - ms) / 3_600_000));
  if (diffH < 1) return "Just now";
  if (diffH < 24) return `${diffH}h ago`;
  const diffD = Math.round(diffH / 24);
  if (diffD === 1) return "Yesterday";
  if (diffD < 14) return `${diffD}d ago`;
  return new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

export function cleanupNewsView() {
  // Sem timers ativos
}

export function renderNewsView({ root, titleEl, subtitleEl, handlers = {} }) {
  const st = getAiIntelState();
  const feed = st.news;
  const items = Array.isArray(feed?.items) ? feed.items : [];
  const unreadCount = getUnreadNewsCount();

  titleEl.textContent = "Novidades IA";
  subtitleEl.textContent = feed
    ? `${items.length} notícias recentes · ${unreadCount} por ler`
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
        <p>${
          st.branchMissing
            ? 'Faz push da branch <code>main</code> e dispara o workflow <code>Update AI Center Live Intel</code> no GitHub Actions para preencher o feed 24/7.'
            : escapeHtml(st.error || "Tenta atualizar quando estiveres ligado à internet.")
        }</p>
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

  // Destaque "Novos Modelos" (últimos 8 detetados)
  const newModels = items.filter((it) => it.category === "new_model").slice(0, 8);

  // Empresas únicas para filtro dropdown
  const companies = Array.from(new Set(items.map((it) => it.company).filter(Boolean))).sort((a, b) =>
    a.localeCompare(b, "en")
  );

  // Filtragem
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

  root.innerHTML = `
    <div class="intel-shell">
      ${
        newModels.length && newsUi.category === "all" && !newsUi.q && newsUi.company === "all"
          ? `<section class="news-releases-strip">
               <div class="news-strip-head">
                 <span class="news-strip-kicker">
                   <svg class="icon"><use href="#i-zap"></use></svg>
                   <span>NOVOS MODELOS DETETADOS</span>
                 </span>
                 <button type="button" class="news-strip-more" data-news-cat="new_model">Ver todos (${catCounts.new_model || newModels.length}) →</button>
               </div>
               <div class="news-releases-track">
                 ${newModels
                   .map((m) => {
                     const safeUrl = isSafeWebUrl(m.url) ? m.url : "#";
                     const cleanTitle = String(m.title || "").replace(/^New Model:\s*/i, "");
                     return `
                     <a class="news-release-card" href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer" data-read-news="${escapeHtml(m.id)}">
                       <div class="news-release-top">
                         <span class="news-company-pill">${escapeHtml(m.company || "AI")}</span>
                         <span class="news-time-muted">${escapeHtml(fmtTimeAgoEn(m.published_at))}</span>
                       </div>
                       <strong class="news-release-title">${escapeHtml(cleanTitle)}</strong>
                       <span class="news-release-sub">${escapeHtml(m.summary || "")}</span>
                     </a>`;
                   })
                   .join("")}
               </div>
             </section>`
          : ""
      }

      <section class="news-controls-bar">
        <div class="news-search-row">
          <div class="search-input-wrap">
            <svg class="icon"><use href="#i-search"></use></svg>
            <input type="search" id="newsSearchInput" placeholder="Filter by model, company, topic..." value="${escapeHtml(newsUi.q)}" autocomplete="off" />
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

      <section class="news-feed-grid">
        ${
          visibleItems.length
            ? visibleItems
                .map((it) => {
                  const safeUrl = isSafeWebUrl(it.url) ? it.url : "";
                  const isRead = readSet.has(it.id);
                  const isSaved = savedSet.has(it.id);
                  const catLbl = CAT_BADGE_LABELS[it.category] || "AI News";
                  const relLinks = (it.related_sources || []).filter((r) => r && isSafeWebUrl(r.url));
                  return `
                  <article class="news-card${isRead ? " is-read" : ""}${it.category === "new_model" ? " is-model-launch" : ""}">
                    <div class="news-card-head">
                      <div class="news-card-badges">
                        ${!isRead ? `<span class="news-unread-dot" title="Por ler"></span>` : ""}
                        <span class="news-cat-badge is-${escapeHtml(it.category || "company_product")}">${escapeHtml(catLbl)}</span>
                        <span class="news-src-label">${escapeHtml(it.source_name || it.company || "")}</span>
                      </div>
                      <div class="news-card-right">
                        <span class="news-time-muted">${escapeHtml(fmtTimeAgoEn(it.published_at))}</span>
                        <button type="button" class="card-icon-btn${isSaved ? " pinned" : ""}" data-save-news="${escapeHtml(it.id)}" title="${isSaved ? "Remover dos guardados" : "Guardar notícia"}" aria-label="Guardar notícia">
                          <svg class="icon"><use href="${isSaved ? "#i-star-fill" : "#i-star"}"></use></svg>
                        </button>
                      </div>
                    </div>

                    ${
                      safeUrl
                        ? `<a class="news-card-title" href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer" data-read-news="${escapeHtml(it.id)}">${escapeHtml(it.title)}</a>`
                        : `<h3 class="news-card-title">${escapeHtml(it.title)}</h3>`
                    }

                    ${it.summary ? `<p class="news-card-summary">${escapeHtml(it.summary)}</p>` : ""}

                    <div class="news-card-foot">
                      <div class="news-entities">
                        ${(it.entities || [])
                          .slice(0, 4)
                          .map((ent) => `<span class="news-ent-pill">${escapeHtml(ent)}</span>`)
                          .join("")}
                      </div>
                      <div class="news-links">
                        ${relLinks
                          .map(
                            (rl) => `<a class="news-rel-link" href="${escapeHtml(rl.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(rl.name)} ↗</a>`
                          )
                          .join("")}
                        ${
                          safeUrl
                            ? `<a class="news-open-link" href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer" data-read-news="${escapeHtml(it.id)}">Read ↗</a>`
                            : ""
                        }
                      </div>
                    </div>
                  </article>`;
                })
                .join("")
            : `<p class="intel-empty-hint">Nenhuma notícia encontrada com os filtros atuais.</p>`
        }
      </section>

      ${
        filtered.length > visibleItems.length
          ? `<div class="news-load-more-wrap">
               <button type="button" class="btn btn-secondary btn-sm" id="newsLoadMoreBtn">Mostrar mais (${filtered.length - visibleItems.length} restantes)</button>
             </div>`
          : ""
      }
    </div>
  `;

  // Wire listeners
  root.querySelectorAll("[data-news-cat]").forEach((btn) => {
    btn.addEventListener("click", () => {
      newsUi.category = btn.dataset.newsCat || "all";
      newsUi.limit = 40;
      renderNewsView({ root, titleEl, subtitleEl, handlers });
    });
  });

  root.querySelector("#newsCompanySelect")?.addEventListener("change", (e) => {
    newsUi.company = e.target.value || "all";
    newsUi.limit = 40;
    renderNewsView({ root, titleEl, subtitleEl, handlers });
  });

  const inp = root.querySelector("#newsSearchInput");
  if (inp) {
    inp.addEventListener("input", () => {
      const pos = inp.selectionStart;
      newsUi.q = inp.value;
      newsUi.limit = 40;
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
    link.addEventListener("click", () => {
      markNewsRead(link.dataset.readNews);
    });
  });

  root.querySelector("#newsLoadMoreBtn")?.addEventListener("click", () => {
    newsUi.limit += 40;
    renderNewsView({ root, titleEl, subtitleEl, handlers });
  });
}
