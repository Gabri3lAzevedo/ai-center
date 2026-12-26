/**
 * Vista de Ferramentas: atalhos derivados (1–9, 0), contagem filtrada real,
 * empty-state acionável, drag-and-drop e seleção pontual.
 */

import { getPrefs } from "../prefs.js";
import {
  escapeHtml,
  foldText,
  formatInlineMarkdownHtml,
  getDomain,
  getToolShortcutByIndex,
  isLocalhostUrl,
  isSafeWebUrl,
  sanitizeCssColor,
  resolveMedallionGlowColor,
} from "../utils.js";
import { renderToolBannerVisual, bindLogoFallbacks } from "../brandIcons.js";
import { attachGridDragReorder, wasRecentlyDragged } from "../dragReorder.js";
import {
  addIdeaToTimeline,
  stepIdeaInTimeline,
  removeIdeaFromTimeline,
  togglePinIdea,
} from "../ideas.js";
import {
  renderIdeasTimelineSection,
  wireIdeasBacklogDropZone,
  endIdeaDrag,
} from "./ideasTimeline.js";

let activeDragCleanup = null;
let lastPinnedToolId = null;
let lastPinnedIdeaId = null;

export function cleanupToolsView() {
  if (typeof activeDragCleanup === "function") {
    activeDragCleanup();
    activeDragCleanup = null;
  }
  endIdeaDrag();
}

export function updateToolCardSelectionDom(toolId, isSelected) {
  const card = document.querySelector(`.tool-card[data-tool-id="${CSS.escape(toolId)}"]`);
  if (!card) return;
  card.classList.toggle("selected", isSelected);
  const checkbox = card.querySelector("input[type='checkbox']");
  if (checkbox) checkbox.checked = isSelected;
}

export function clearToolSelectionsDom() {
  document.querySelectorAll(".tool-card.selected").forEach((card) => {
    card.classList.remove("selected");
    const cb = card.querySelector("input[type='checkbox']");
    if (cb) cb.checked = false;
  });
}

function sortToolsList(list, sortMode) {
  const copy = [...list];
  if (sortMode === "pinned") {
    return copy.sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || a.name.localeCompare(b.name, "pt"));
  }
  if (sortMode === "az") {
    return copy.sort((a, b) => a.name.localeCompare(b.name, "pt"));
  }
  if (sortMode === "category") {
    return copy.sort((a, b) => (a.category || "").localeCompare(b.category || "") || a.name.localeCompare(b.name, "pt"));
  }
  return copy;
}

function createEmptyState({ iconHref, title, desc, ctaLabel, onCta }) {
  const box = document.createElement("div");
  box.className = "empty-state";
  box.innerHTML = `
    <span class="empty-state-icon" aria-hidden="true"><svg class="icon"><use href="${iconHref}"></use></svg></span>
    <strong class="empty-state-title">${escapeHtml(title)}</strong>
    <p class="empty-state-desc">${escapeHtml(desc)}</p>
    ${ctaLabel ? `<div class="empty-state-actions"><button type="button" class="btn btn-primary btn-sm" data-empty-cta>${escapeHtml(ctaLabel)}</button></div>` : ""}
  `;
  const btn = box.querySelector("[data-empty-cta]");
  if (btn && typeof onCta === "function") {
    btn.addEventListener("click", onCta);
  }
  return box;
}


function sortIdeasList(list, sortMode) {
  const copy = [...list];
  if (sortMode === "pinned") {
    return copy.sort(
      (a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || a.title.localeCompare(b.title, "pt")
    );
  }
  if (sortMode === "az") {
    return copy.sort((a, b) => a.title.localeCompare(b.title, "pt"));
  }
  return copy;
}

function createIdeaCard(
  idea,
  { index, visibleIdeaIds = [], onOpenIdea, onEditIdea, onDeleteIdea, onPinIdea, onMoveIdeaStep, onAddToTimeline }
) {
  const card = document.createElement("article");
  card.className = `idea-card${idea.pinned ? " is-pinned" : ""}`;
  card.dataset.ideaId = idea.id;
  card.draggable = true;
  card.style.setProperty("--i", String(index));

  const ideaColor = sanitizeCssColor(idea.color, "#2563eb");
  const glowColor = resolveMedallionGlowColor(ideaColor);
  card.style.setProperty("--idea-color", ideaColor);
  card.style.setProperty("--tool-color", glowColor);

  const isJustPinnedIdea = Boolean(idea.pinned && lastPinnedIdeaId === idea.id);
  if (isJustPinnedIdea) lastPinnedIdeaId = null;
  const pinClass = idea.pinned ? `card-icon-btn pinned${isJustPinnedIdea ? " is-star-pop" : ""}` : "card-icon-btn";
  const dateLabel = idea.updatedAt || idea.createdAt
    ? new Date(idea.updatedAt || idea.createdAt).toLocaleDateString("pt-PT", {
        day: "2-digit",
        month: "short",
      })
    : "Ideia";

  card.innerHTML = `
    <div class="tool-card-top">
      <div class="tool-title-wrap">
        <div class="tool-name-row">
          <h3 class="tool-name" title="${escapeHtml(idea.title)}">${escapeHtml(idea.title)}</h3>
        </div>
        <div class="tool-domain">Nota de projeto</div>
      </div>
      <div class="tool-top-actions">
        <button type="button" class="${pinClass}" data-idea-action="pin" title="${idea.pinned ? "Desafixar ideia" : "Fixar ideia"}" aria-label="Fixar ideia">
          <svg class="icon"><use href="${idea.pinned ? "#i-star-fill" : "#i-star"}"></use></svg>
        </button>
        <button type="button" class="card-icon-btn" data-idea-action="edit" title="Editar ideia" aria-label="Editar ideia">
          <svg class="icon"><use href="#i-edit"></use></svg>
        </button>
      </div>
    </div>

    <div class="idea-banner" data-idea-action="open" role="button" tabindex="0" title="Abrir e editar ideia: ${escapeHtml(idea.title)} (arrasta ou usa Shift+Setas para reordenar)">
      <div class="idea-banner-head" aria-hidden="true">
        <span class="idea-banner-badge">
          <svg class="icon"><use href="#i-lightbulb"></use></svg>
          <span>Ideia</span>
        </span>
      </div>
      <p class="idea-banner-text">${formatInlineMarkdownHtml(idea.description || "Sem descrição.")}</p>
    </div>

    <div class="tool-card-footer">
      <span class="idea-date-foot">${escapeHtml(dateLabel)}</span>
      <div class="card-btn-group">
        <button type="button" class="idea-add-tl-btn" data-idea-action="add-tl" title="Adicionar à Timeline de execução" aria-label="Adicionar à Timeline">+ Timeline</button>
        <button type="button" class="card-icon-btn danger" data-idea-action="delete" title="Remover ideia" aria-label="Remover ideia">
          <svg class="icon"><use href="#i-trash"></use></svg>
        </button>
        <button type="button" class="btn btn-secondary btn-xs" data-idea-action="open-btn">
          <span>Ver / Editar</span>
        </button>
      </div>
    </div>
  `;

  const openHandler = () => {
    if (wasRecentlyDragged()) return;
    if (onOpenIdea) onOpenIdea(idea);
  };
  const banner = card.querySelector("[data-idea-action='open']");
  banner.addEventListener("click", openHandler);
  banner.addEventListener("keydown", (e) => {
    if (e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowUp")) {
      e.preventDefault();
      if (typeof onMoveIdeaStep === "function") onMoveIdeaStep(idea.id, -1, visibleIdeaIds);
      return;
    }
    if (e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && (e.key === "ArrowRight" || e.key === "ArrowDown")) {
      e.preventDefault();
      if (typeof onMoveIdeaStep === "function") onMoveIdeaStep(idea.id, 1, visibleIdeaIds);
      return;
    }
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      openHandler();
    }
  });
  card.querySelector("[data-idea-action='open-btn']").addEventListener("click", openHandler);
  card.querySelector("[data-idea-action='pin']").addEventListener("click", (e) => {
    e.stopPropagation();
    if (!idea.pinned) lastPinnedIdeaId = idea.id;
    if (onPinIdea) onPinIdea(idea.id);
  });
  card.querySelector("[data-idea-action='edit']").addEventListener("click", (e) => {
    e.stopPropagation();
    if (onEditIdea) onEditIdea(idea);
  });
  card.querySelector("[data-idea-action='add-tl']").addEventListener("click", (e) => {
    e.stopPropagation();
    if (onAddToTimeline) onAddToTimeline(idea.id);
  });
  card.querySelector("[data-idea-action='delete']").addEventListener("click", (e) => {
    e.stopPropagation();
    if (onDeleteIdea) onDeleteIdea(idea);
  });

  return card;
}

function createToolCard(
  tool,
  { index, shortcutKey, isSelected, onOpen, onOpenWeb, onToggleSelect, onEdit, onDelete, onPin }
) {
  const prefs = getPrefs();
  const card = document.createElement("article");
  card.className = `tool-card${isSelected ? " selected" : ""}${tool.pinned ? " is-pinned" : ""}`;
  card.dataset.toolId = tool.id;
  card.style.setProperty("--i", String(index));

  const domainStr = getDomain(tool.url, { includePort: true });
  const domain = tool.isDesktopApp && tool.protocolUrl
    ? `${domainStr} · ${tool.protocolUrl}`
    : domainStr;

  const bannerBg = sanitizeCssColor(tool.bannerBg, "#f4f6fb");
  const toolGlowColor = resolveMedallionGlowColor(tool.color);

  const allTags = Array.isArray(tool.tags) ? tool.tags : [];
  const extraTags = allTags.slice(2);
  const tagsHtml =
    prefs.showTags && allTags.length
      ? `<div class="tool-tags">${allTags
          .slice(0, 2)
          .map((tag) => `<span class="tag-pill">${escapeHtml(tag)}</span>`)
          .join("")}${extraTags.length ? `<span class="tag-pill is-more" title="${escapeHtml(extraTags.join(", "))}">+${extraTags.length}</span>` : ""}</div>`
      : "";

  const descHtml = prefs.showDescriptions
    ? `<p class="tool-desc">${formatInlineMarkdownHtml(tool.description || "Sem descrição.")}</p>`
    : "";

  const shortcutHtml = shortcutKey
    ? `<kbd class="shortcut-kbd" title="Atalho de teclado (${escapeHtml(shortcutKey)})">${escapeHtml(shortcutKey)}</kbd>`
    : "";

  const badgeLabel = isLocalhostUrl(tool.url) ? "Local" : "App";
  const desktopBadge = tool.isDesktopApp
    ? `<span class="desktop-pill" title="Lançado via protocolo local (${escapeHtml(tool.protocolUrl || "URI")})">${badgeLabel}</span>`
    : "";
  const ultraAppBadge = tool.isDesktopApp
    ? `<span class="ultra-app-badge" title="App local (${escapeHtml(tool.protocolUrl || badgeLabel)})" aria-hidden="true"><svg class="icon"><use href="#i-monitor"></use></svg></span>`
    : "";

  const safeHref = isSafeWebUrl(tool.url) ? tool.url : "";
  const webFallbackBtn = tool.isDesktopApp && tool.protocolUrl && safeHref
    ? `<a class="card-icon-btn" href="${escapeHtml(safeHref)}" target="_blank" rel="noopener noreferrer" draggable="false" data-action="open-web" title="Abrir diretamente no browser (${escapeHtml(domainStr)})" aria-label="Abrir no browser">
         <svg class="icon"><use href="#i-globe"></use></svg>
       </a>`
    : "";

  const isJustPinnedTool = Boolean(tool.pinned && lastPinnedToolId === tool.id);
  if (isJustPinnedTool) lastPinnedToolId = null;
  const pinClass = tool.pinned ? `card-icon-btn pinned${isJustPinnedTool ? " is-star-pop" : ""}` : "card-icon-btn";

  card.innerHTML = `
    <div class="tool-card-top">
      <div class="tool-title-wrap">
        <div class="tool-name-row">
          <h3 class="tool-name">${escapeHtml(tool.name)}</h3>
          ${desktopBadge}
        </div>
        <div class="tool-domain" title="${escapeHtml(domain)}">${escapeHtml(domain)}</div>
      </div>
      <div class="tool-top-actions">
        ${shortcutHtml}
        <button type="button" class="${pinClass}" data-action="pin" title="${tool.pinned ? "Desafixar ferramenta" : "Fixar ferramenta"}" aria-label="Fixar ferramenta">
          <svg class="icon"><use href="${tool.pinned ? "#i-star-fill" : "#i-star"}"></use></svg>
        </button>
      </div>
    </div>

    ${
      safeHref
        ? `<a class="tool-banner" href="${escapeHtml(safeHref)}" target="_blank" rel="noopener noreferrer" draggable="false" style="--banner-bg:${bannerBg};--tool-color:${toolGlowColor}" data-action="banner-open" title="Abrir ${escapeHtml(tool.name)} (clique do meio abre em novo separador · arrasta para reordenar)">
             ${renderToolBannerVisual(tool)}
             ${ultraAppBadge}
           </a>`
        : `<div class="tool-banner" style="--banner-bg:${bannerBg};--tool-color:${toolGlowColor}" data-action="banner-open" role="button" tabindex="0" title="Abrir ${escapeHtml(tool.name)} (arrasta para reordenar)">
             ${renderToolBannerVisual(tool)}
             ${ultraAppBadge}
           </div>`
    }

    ${descHtml}
    ${tagsHtml}

    <div class="tool-card-footer">
      <label class="select-toggle" title="Selecionar 2 ou mais ferramentas para abrir lado a lado">
        <input type="checkbox" ${isSelected ? "checked" : ""} />
        <span>Multi</span>
      </label>
      <div class="card-btn-group">
        ${webFallbackBtn}
        <button type="button" class="card-icon-btn" data-action="edit" title="Editar ferramenta" aria-label="Editar ferramenta">
          <svg class="icon"><use href="#i-edit"></use></svg>
        </button>
        <button type="button" class="card-icon-btn danger" data-action="delete" title="Remover ferramenta" aria-label="Remover ferramenta">
          <svg class="icon"><use href="#i-trash"></use></svg>
        </button>
        ${
          safeHref
            ? `<a class="btn btn-primary btn-xs" href="${escapeHtml(safeHref)}" target="_blank" rel="noopener noreferrer" draggable="false" data-action="open">
                 <span>Abrir</span>
                 <svg class="icon"><use href="#i-arrow-up-right"></use></svg>
               </a>`
            : `<button type="button" class="btn btn-primary btn-xs" data-action="open">
                 <span>Abrir</span>
                 <svg class="icon"><use href="#i-arrow-up-right"></use></svg>
               </button>`
        }
      </div>
    </div>
  `;

  const banner = card.querySelector("[data-action='banner-open']");
  banner.addEventListener("click", (e) => {
    if (wasRecentlyDragged()) {
      e.preventDefault();
      return;
    }
    if (safeHref && (e.ctrlKey || e.metaKey || e.shiftKey)) return;
    e.preventDefault();
    onOpen(tool);
  });
  banner.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onOpen(tool);
    }
  });

  const openEl = card.querySelector("[data-action='open']");
  openEl.addEventListener("click", (e) => {
    if (safeHref && (e.ctrlKey || e.metaKey || e.shiftKey)) return;
    e.preventDefault();
    onOpen(tool);
  });

  const webBtn = card.querySelector("[data-action='open-web']");
  if (webBtn) {
    webBtn.addEventListener("click", (e) => {
      if (safeHref && (e.ctrlKey || e.metaKey || e.shiftKey)) return;
      e.preventDefault();
      onOpenWeb(tool);
    });
  }

  // Em telemóvel (App Tile), tocar em qualquer parte não-botão do cartão abre logo a ferramenta
  card.addEventListener("click", (e) => {
    if (window.innerWidth > 899) return;
    if (e.target.closest("a, button, input, label")) return;
    if (wasRecentlyDragged()) return;
    onOpen(tool);
  });

  // Middle-click (scroll) em qualquer outra zona do cartão (título/margem) abre também em novo separador
  if (safeHref) {
    card.addEventListener("mousedown", (e) => {
      if (e.button === 1 && !e.target.closest("a[href], button, input, label")) {
        e.preventDefault();
      }
    });
    card.addEventListener("auxclick", (e) => {
      if (e.button !== 1) return;
      if (e.target.closest("a[href], button, input, label")) return;
      e.preventDefault();
      window.open(safeHref, "_blank", "noopener,noreferrer");
    });
  }
  card.querySelector("[data-action='pin']").addEventListener("click", () => {
    if (!tool.pinned) lastPinnedToolId = tool.id;
    onPin(tool.id);
  });
  card.querySelector("[data-action='edit']").addEventListener("click", () => onEdit(tool));
  card.querySelector("[data-action='delete']").addEventListener("click", () => onDelete(tool));
  card.querySelector("input[type='checkbox']").addEventListener("change", () => onToggleSelect(tool.id));

  return card;
}

export function renderToolsView({
  root,
  titleEl,
  subtitleEl,
  searchInput,
  currentView,
  query,
  categoryFilter,
  sortMode,
  selectedIds,
  animate,
  categories,
  tools,
  ideas = [],
  handlers,
}) {
  cleanupToolsView();
  if (searchInput) searchInput.placeholder = "Filtrar por nome, domínio, categoria ou tag...";

  const shortcutById = new Map();
  tools.slice(0, 10).forEach((t, idx) => {
    shortcutById.set(t.id, getToolShortcutByIndex(idx));
  });

  const q = foldText(query.trim());
  const matchesTool = (t) => {
    if (!q) return true;
    return (
      foldText(t.name).includes(q) ||
      foldText(t.description).includes(q) ||
      foldText(t.url).includes(q) ||
      (t.tags || []).some((tag) => foldText(tag).includes(q))
    );
  };

  // Base da vista (antes dos filtros de pesquisa/categoria inline)
  let viewBaseTools = tools;
  if (currentView === "pinned") {
    titleEl.textContent = "Fixadas";
    viewBaseTools = tools.filter((t) => t.pinned);
  } else if (currentView.startsWith("cat:")) {
    const catId = currentView.slice(4);
    const cat = categories.find((c) => c.id === catId);
    titleEl.textContent = cat ? cat.name : "Categoria";
    viewBaseTools = tools.filter((t) => t.category === catId);
  } else {
    titleEl.textContent = "Ferramentas";
  }

  const hasFilter =
    Boolean(q) ||
    (currentView === "all" && Boolean(categoryFilter) && categoryFilter !== "all");

  const isProjectsView = currentView === "cat:projects";
  const baseIdeas = isProjectsView && Array.isArray(ideas) ? ideas : [];
  const matchesIdea = (idea) => {
    if (!q) return true;
    return (
      foldText(idea.title).includes(q) ||
      foldText(idea.description).includes(q)
    );
  };

  let filteredTools = viewBaseTools.filter(matchesTool);
  if (currentView === "all" && categoryFilter && categoryFilter !== "all") {
    filteredTools = filteredTools.filter((t) => t.category === categoryFilter);
  }
  filteredTools = sortToolsList(filteredTools, sortMode);

  const filteredIdeas = isProjectsView ? sortIdeasList(baseIdeas.filter(matchesIdea), sortMode) : [];

  const totalInView = viewBaseTools.length;
  const shownCount = filteredTools.length;
  const noun = totalInView === 1 ? "ferramenta" : "ferramentas";
  const totalIdeas = baseIdeas.length;
  const ideasNoun = totalIdeas === 1 ? "ideia" : "ideias";

  if (hasFilter) {
    if (isProjectsView && totalIdeas > 0) {
      subtitleEl.textContent = `${shownCount} de ${totalInView} ${noun} · ${filteredIdeas.length} de ${totalIdeas} ${ideasNoun}`;
    } else {
      subtitleEl.textContent = `${shownCount} de ${totalInView} ${noun}`;
    }
  } else if (currentView === "pinned") {
    subtitleEl.textContent = `${totalInView} ${totalInView === 1 ? "ferramenta fixada" : "ferramentas fixadas"}`;
  } else if (isProjectsView) {
    subtitleEl.textContent = totalIdeas > 0
      ? `${totalInView} ${noun} · ${totalIdeas} ${ideasNoun} nesta categoria`
      : `${totalInView} ${noun} nesta categoria`;
  } else if (currentView.startsWith("cat:")) {
    subtitleEl.textContent = `${totalInView} ${noun} nesta categoria`;
  } else {
    subtitleEl.textContent = `${totalInView} ${noun} · atalhos 1–0 no topo`;
  }

  if (!filteredTools.length && !filteredIdeas.length) {
    if (hasFilter) {
      root.appendChild(
        createEmptyState({
          iconHref: "#i-search",
          title: "Sem resultados para o filtro atual",
          desc: isProjectsView
            ? "Nenhum projeto ou ideia corresponde à pesquisa atual."
            : "Nenhuma ferramenta corresponde à pesquisa ou categoria selecionada.",
          ctaLabel: "Limpar filtros",
          onCta: handlers.onClearFilters,
        })
      );
    } else if (currentView === "pinned") {
      root.appendChild(
        createEmptyState({
          iconHref: "#i-star",
          title: "Nenhuma ferramenta fixada",
          desc: "Usa a estrela num cartão para manter aqui as tuas ferramentas prioritárias.",
          ctaLabel: "Ver todas as ferramentas",
          onCta: handlers.onGoAllTools,
        })
      );
    } else if (isProjectsView) {
      root.appendChild(
        createEmptyState({
          iconHref: "#i-lightbulb",
          title: "Ainda sem projetos nem ideias",
          desc: "Regista ideias de futuros projetos com + Ideia ou adiciona um projeto existente.",
          ctaLabel: "+ Ideia",
          onCta: handlers.onCreateIdea || handlers.onCreateNew,
        })
      );
    } else {
      root.appendChild(
        createEmptyState({
          iconHref: "#i-grid",
          title: "Sem ferramentas nesta vista",
          desc: "Adiciona uma nova ferramenta web ou aplicação local ao teu catálogo.",
          ctaLabel: "+ Ferramenta",
          onCta: handlers.onCreateNew,
        })
      );
    }
    return;
  }

  if (isProjectsView) {
    const stack = document.createElement("div");
    stack.className = "projects-sections-stack";
    const cleanups = [];

    if (filteredTools.length > 0) {
      const sec = document.createElement("section");
      sec.className = "projects-section";
      sec.innerHTML = `
        <div class="projects-section-head">
          <h2 class="projects-section-title">Projetos</h2>
          <span class="projects-section-count">${filteredTools.length}</span>
        </div>
      `;
      const toolsGrid = document.createElement("div");
      toolsGrid.className = `cards-grid${animate ? " cards-stagger" : ""}`;
      const tFrag = document.createDocumentFragment();
      filteredTools.forEach((tool, idx) =>
        tFrag.appendChild(
          createToolCard(tool, {
            index: idx,
            shortcutKey: shortcutById.get(tool.id) || "",
            isSelected: selectedIds.has(tool.id),
            ...handlers,
          })
        )
      );
      toolsGrid.appendChild(tFrag);
      bindLogoFallbacks(toolsGrid);
      sec.appendChild(toolsGrid);
      stack.appendChild(sec);
      if (filteredTools.length >= 2) {
        cleanups.push(
          attachGridDragReorder(toolsGrid, {
            cardSelector: ".tool-card",
            idKey: "toolId",
            liveShortcuts: false,
            onCommitOrder: (ids) => handlers.onCommitOrder(ids),
          })
        );
      }
    }

    const timelineIdeas = filteredIdeas
      .filter((idea) => idea.timelineOrder !== null && idea.timelineOrder !== undefined)
      .sort((a, b) => a.timelineOrder - b.timelineOrder);
    const backlogIdeas = filteredIdeas.filter(
      (idea) => idea.timelineOrder === null || idea.timelineOrder === undefined
    );

    stack.appendChild(
      renderIdeasTimelineSection({
        timelineIdeas,
        backlogCount: backlogIdeas.length,
        isFiltered: Boolean(q),
        handlers: {
          onPin: (id) => togglePinIdea(id),
          onInsertAt: (id, pos) => addIdeaToTimeline(id, pos),
          onStep: (id, delta) => stepIdeaInTimeline(id, delta),
          onRemove: (id) => removeIdeaFromTimeline(id),
          onOpenIdea: (idea) => handlers.onEditIdea?.(idea),
        },
      })
    );

    if (backlogIdeas.length > 0 || timelineIdeas.length > 0) {
      const sec = document.createElement("section");
      sec.className = "projects-section";
      const hint =
        backlogIdeas.length >= 2
          ? "Arrasta para a Timeline ou usa Shift+Setas para reordenar"
          : timelineIdeas.length > 0
            ? "Arrasta da Timeline para aqui para devolver ao banco"
            : "";
      sec.innerHTML = `
        <div class="projects-section-head">
          <h2 class="projects-section-title">Ideias</h2>
          <span class="projects-section-count">${backlogIdeas.length}</span>
          ${hint ? `<span class="projects-section-hint">${hint}</span>` : ""}
        </div>
      `;

      if (backlogIdeas.length > 0) {
        const ideasGrid = document.createElement("div");
        ideasGrid.className = `cards-grid${animate ? " cards-stagger" : ""}`;
        ideasGrid.dataset.ideasGrid = "true";
        const visibleIdeaIds = backlogIdeas.map((item) => item.id);
        const iFrag = document.createDocumentFragment();
        backlogIdeas.forEach((idea, i) =>
          iFrag.appendChild(
            createIdeaCard(idea, {
              index: i,
              visibleIdeaIds,
              onOpenIdea: handlers.onOpenIdea,
              onEditIdea: handlers.onEditIdea,
              onDeleteIdea: handlers.onDeleteIdea,
              onPinIdea: handlers.onPinIdea,
              onMoveIdeaStep: handlers.onMoveIdeaStep,
              onAddToTimeline: (id) => addIdeaToTimeline(id),
            })
          )
        );
        ideasGrid.appendChild(iFrag);
        sec.appendChild(ideasGrid);
        if (backlogIdeas.length >= 2 && typeof handlers.onCommitIdeaOrder === "function") {
          cleanups.push(
            attachGridDragReorder(ideasGrid, {
              cardSelector: ".idea-card",
              idKey: "ideaId",
              ignoreSelector: "button, input, label, a, select, textarea",
              liveShortcuts: false,
              onCommitOrder: (ids) => handlers.onCommitIdeaOrder(ids),
            })
          );
        }
      } else {
        const emptyDrop = document.createElement("div");
        emptyDrop.className = "ideas-tl-stage is-empty";
        emptyDrop.innerHTML = `
          <div class="ideas-tl-empty-dropzone">
            <div class="ideas-tl-empty-copy">
              <span>Todas as ideias estão na Timeline — arrasta um cartão para aqui para devolver ao banco</span>
            </div>
          </div>
        `;
        sec.appendChild(emptyDrop);
      }

      wireIdeasBacklogDropZone(sec, {
        onRemoveFromTimeline: (id) => removeIdeaFromTimeline(id),
      });
      stack.appendChild(sec);
    }

    root.appendChild(stack);
    activeDragCleanup = () => {
      cleanups.forEach((fn) => fn());
    };
    return;
  }

  const grid = document.createElement("div");
  grid.className = `cards-grid${animate ? " cards-stagger" : ""}`;
  const frag = document.createDocumentFragment();
  filteredTools.forEach((tool, idx) =>
    frag.appendChild(
      createToolCard(tool, {
        index: idx,
        shortcutKey: shortcutById.get(tool.id) || "",
        isSelected: selectedIds.has(tool.id),
        ...handlers,
      })
    )
  );
  grid.appendChild(frag);
  bindLogoFallbacks(grid);
  root.appendChild(grid);

  const isLiveTopShortcuts =
    currentView === "all" && !q && (!categoryFilter || categoryFilter === "all") && sortMode === "default";

  activeDragCleanup = attachGridDragReorder(grid, {
    cardSelector: ".tool-card",
    idKey: "toolId",
    liveShortcuts: isLiveTopShortcuts,
    onCommitOrder: (finalOrderedIds) => handlers.onCommitOrder(finalOrderedIds),
  });
}
