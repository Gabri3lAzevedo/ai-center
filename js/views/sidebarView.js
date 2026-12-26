/**
 * Renderização da barra lateral, contadores O(N), tooltips do modo carril,
 * barra de janelas ativas e barra de seleção flutuante.
 */

import { getState } from "../state.js";
import { getIdeas } from "../ideas.js";
import { getPrefs } from "../prefs.js";
import { APP_VERSION, escapeHtml } from "../utils.js";
import { renderToolMiniLogo, bindLogoFallbacks } from "../brandIcons.js";

const CATEGORY_ICON_SYMBOLS = {
  sparkles: "#i-sparkles",
  layers: "#i-layers",
  "file-text": "#i-file-text",
  code: "#i-code",
  rocket: "#i-rocket",
  folder: "#i-folder",
  terminal: "#i-terminal",
  grid: "#i-grid",
  globe: "#i-globe",
};

let railTooltipsWired = false;

function resolveCategoryIconSymbol(cat) {
  if (cat?.icon && CATEGORY_ICON_SYMBOLS[cat.icon]) {
    return CATEGORY_ICON_SYMBOLS[cat.icon];
  }
  if (cat?.id === "projects") return "#i-rocket";
  return "#i-folder";
}

export function initRailTooltips() {
  if (railTooltipsWired) return;
  railTooltipsWired = true;

  const sidebar = document.getElementById("sidebar");
  const tooltip = document.getElementById("railTooltip");
  if (!sidebar || !tooltip) return;

  const selector = ".nav-item, .cmd-trigger, #themeToggleBtn, #openPrefsBtn, .sidebar-util-btn";
  let activeEl = null;

  const hideTooltip = () => {
    activeEl = null;
    tooltip.classList.remove("visible");
    tooltip.setAttribute("aria-hidden", "true");
  };

  const showTooltipFor = (target) => {
    if (
      !document.documentElement.classList.contains("sidebar-collapsed") ||
      window.innerWidth < 900
    ) {
      hideTooltip();
      return;
    }
    const label = target.dataset.tooltip || target.getAttribute("title") || target.getAttribute("aria-label");
    if (!label) {
      hideTooltip();
      return;
    }
    activeEl = target;
    tooltip.textContent = label;
    const rect = target.getBoundingClientRect();
    tooltip.style.left = `${Math.round(rect.right + 10)}px`;
    tooltip.style.top = `${Math.round(rect.top + rect.height / 2)}px`;
    tooltip.classList.add("visible");
    tooltip.setAttribute("aria-hidden", "false");
  };

  sidebar.addEventListener("pointerenter", (e) => {
    const el = e.target.closest?.(selector);
    if (el && sidebar.contains(el)) showTooltipFor(el);
  }, true);

  sidebar.addEventListener("pointerleave", (e) => {
    const el = e.target.closest?.(selector);
    if (el && el === activeEl) hideTooltip();
  }, true);

  sidebar.addEventListener("focusin", (e) => {
    const el = e.target.closest?.(selector);
    if (el && sidebar.contains(el)) showTooltipFor(el);
  });

  sidebar.addEventListener("focusout", hideTooltip);
  sidebar.addEventListener("click", hideTooltip);
  sidebar.querySelector(".sidebar-scroll")?.addEventListener("scroll", hideTooltip, { passive: true });
  window.addEventListener("resize", hideTooltip, { passive: true });
}

export function ensureTopbarLabSlot() {
  let slot = document.getElementById("topbarLabActions");
  if (slot) return slot;
  const topbar = document.querySelector(".topbar");
  if (!topbar) return null;
  slot = document.createElement("div");
  slot.id = "topbarLabActions";
  slot.className = "topbar-view-actions hidden";
  const actionsWrap = document.getElementById("topbarActions");
  if (actionsWrap && actionsWrap.parentNode === topbar) {
    topbar.insertBefore(slot, actionsWrap.nextSibling);
  } else {
    topbar.appendChild(slot);
  }
  return slot;
}

export function syncTopbarPrimaryAction(currentView) {
  const actionsWrap = document.getElementById("topbarActions");
  const chatsActionsWrap = document.getElementById("topbarChatsActions");
  const labActionsWrap = document.getElementById("topbarLabActions");
  const bpActionsWrap = document.getElementById("topbarBlueprintActions");
  const btnTool = document.getElementById("newToolBtn");
  const btnWs = document.getElementById("newWorkspaceBtn");
  const btnPrompt = document.getElementById("newPromptBtn");
  const btnIdea = document.getElementById("newIdeaBtn");
  if (!btnTool || !btnWs || !btnPrompt) return;

  const isChats = currentView === "chats";
  const isLab = currentView === "ailab" || currentView === "news";
  const isBp = currentView === "blueprint";
  const isLabOrBlueprint = isBp || isLab || isChats;
  if (actionsWrap) {
    actionsWrap.classList.toggle("hidden", isLabOrBlueprint);
  }
  if (chatsActionsWrap) {
    chatsActionsWrap.classList.toggle("hidden", !isChats);
    if (!isChats) chatsActionsWrap.innerHTML = "";
  }
  if (labActionsWrap) {
    labActionsWrap.classList.toggle("hidden", !isLab);
    if (!isLab) labActionsWrap.innerHTML = "";
  }
  if (bpActionsWrap) {
    bpActionsWrap.classList.toggle("hidden", !isBp);
    if (!isBp) bpActionsWrap.innerHTML = "";
  }
  if (btnIdea) {
    btnIdea.classList.toggle("hidden", currentView !== "cat:projects");
  }
  if (isLabOrBlueprint) return;

  const activeBtn =
    currentView === "workspaces"
      ? btnWs
      : currentView === "prompts"
        ? btnPrompt
        : btnTool;

  const isContextual = (getPrefs().topbarActionMode || "contextual") === "contextual";

  [btnTool, btnWs, btnPrompt].forEach((btn) => {
    const isPrimary = btn === activeBtn;
    btn.classList.toggle("hidden", isContextual && !isPrimary);
    btn.classList.toggle("btn-primary", isPrimary);
    btn.classList.toggle("btn-secondary", !isPrimary);
  });
}

export function syncVersionBadge(version) {
  const chip = document.querySelector(".version-chip");
  if (!chip || !version) return;
  const fullVer = `v${String(version).trim().replace(/^v/i, "")}`;
  if (chip.textContent !== fullVer) chip.textContent = fullVer;
}

// === CHAT_OS_V50_SB_START ===
export function syncChatsNavBadge(count, online = true) {
  const badge = document.getElementById("countChats");
  const hasCount = Number(count || 0) > 0;
  if (badge) badge.textContent = online || hasCount ? String(count ?? 0) : "—";
  const mBadge = document.getElementById("mobileCountChats");
  if (mBadge) {
    if (hasCount) {
      mBadge.textContent = count > 99 ? "99+" : String(count);
      mBadge.classList.remove("hidden");
    } else {
      mBadge.classList.add("hidden");
    }
  }
}
// === CHAT_OS_V50_SB_END ===
export function syncLabNavBadge(val) {
  const badge = document.getElementById("countAiLab");
  if (badge) badge.textContent = String(val ?? 0);
}

export function syncNewsNavBadge(count) {
  const n = Number(count ?? 0) || 0;
  const badge = document.getElementById("countNews");
  if (badge) badge.textContent = String(n);
  const mobDot = document.getElementById("mobileMenuNewsDot");
  if (mobDot) mobDot.classList.toggle("hidden", n <= 0);
}

export function syncBlueprintNavBadge(activeModuleCount) {
  const badge = document.getElementById("countBlueprint");
  if (badge) badge.textContent = String(activeModuleCount);
}

export function syncLaunchModeButtons() {
  const { launchMode } = getPrefs();
  document.querySelectorAll(".seg-btn[data-launch-mode]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.launchMode === launchMode);
  });
}

export function renderSidebar(currentView, onSelectView) {
  const { version, categories, tools, workspaces, prompts } = getState();

  syncVersionBadge(APP_VERSION);

  let pinnedCount = 0;
  const catCounts = new Map();
  for (const t of tools) {
    if (t.pinned) pinnedCount += 1;
    catCounts.set(t.category, (catCounts.get(t.category) || 0) + 1);
  }

  document.getElementById("countAll").textContent = String(tools.length);
  document.getElementById("countPinned").textContent = String(pinnedCount);
  document.getElementById("countWorkspaces").textContent = String(workspaces.length);
  document.getElementById("countPrompts").textContent = String(prompts.length);

  document.querySelectorAll(".nav-item[data-view]").forEach((btn) => {
    const isActive = btn.dataset.view === currentView;
    btn.classList.toggle("active", isActive);
    if (isActive) btn.setAttribute("aria-current", "page");
    else btn.removeAttribute("aria-current");
  });
  document.querySelectorAll(".mobile-nav-btn[data-mobile-view]").forEach((btn) => {
    const isActive = btn.dataset.mobileView === currentView;
    btn.classList.toggle("active", isActive);
    if (isActive) btn.setAttribute("aria-current", "page");
    else btn.removeAttribute("aria-current");
  });

  const catList = document.getElementById("categoryNavList");
  const frag = document.createDocumentFragment();
  const ideasCount = getIdeas().length;
  categories.forEach((cat) => {
    const count = (catCounts.get(cat.id) || 0) + (cat.id === "projects" ? ideasCount : 0);
    const iconHref = resolveCategoryIconSymbol(cat);
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `nav-item${currentView === `cat:${cat.id}` ? " active" : ""}`;
    btn.dataset.tooltip = `${cat.name} (${count})`;
    btn.setAttribute("aria-label", cat.name);
    btn.innerHTML = `
      <svg class="icon nav-icon"><use href="${iconHref}"></use></svg>
      <span class="nav-item-text">${escapeHtml(cat.name)}</span>
      <span class="nav-count">${count}</span>
    `;
    btn.addEventListener("click", () => onSelectView(`cat:${cat.id}`));
    frag.appendChild(btn);
  });
  catList.innerHTML = "";
  catList.appendChild(frag);

  const catSelect = document.getElementById("categoryFilterSelect");
  if (catSelect) {
    const prevVal = catSelect.value;
    catSelect.innerHTML = [
      '<option value="all">Categoria: Todas</option>',
      ...categories.map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`),
    ].join("");
    catSelect.value = categories.some((c) => c.id === prevVal) ? prevVal : "all";
  }

  syncLaunchModeButtons();
}

export function renderActiveWindows(activeTools, { onFocus }) {
  const bar = document.getElementById("activeWindowsBar");
  const label = document.getElementById("activeWindowsLabel");
  const chips = document.getElementById("activeWindowsChips");

  if (!activeTools.length) {
    bar.classList.add("hidden");
    chips.innerHTML = "";
    return;
  }

  bar.classList.remove("hidden");
  label.textContent =
    activeTools.length === 1 ? "1 janela ativa" : `${activeTools.length} janelas ativas`;

  const frag = document.createDocumentFragment();
  activeTools.forEach((tool) => {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "win-chip";
    chip.innerHTML = `${renderToolMiniLogo(tool, 14, { framed: true })}<span>${escapeHtml(tool.name)}</span>`;
    chip.title = `Focar janela de ${tool.name}`;
    chip.addEventListener("click", () => onFocus(tool.id));
    frag.appendChild(chip);
  });
  chips.innerHTML = "";
  chips.appendChild(frag);
  bindLogoFallbacks(chips);
}

export function renderSelectionBar(selectedIds) {
  const bar = document.getElementById("selectionBar");
  const countEl = document.getElementById("selectionCount");
  const hintEl = document.getElementById("selectionHint");
  const launchBtn = document.getElementById("launchSelectedBtn");
  const layoutSel = document.getElementById("adhocLayoutSelect");

  const count = selectedIds.size;
  document.body.classList.toggle("has-multi-selection", count > 0);

  if (count < 1) {
    bar.classList.add("hidden");
    return;
  }

  bar.classList.remove("hidden");
  const canLaunch = count >= 2;
  countEl.textContent = count === 1 ? "1 selecionada" : `${count} selecionadas`;
  if (hintEl) {
    hintEl.textContent = canLaunch
      ? "Escolhe o layout para abrir estas ferramentas em simultâneo:"
      : "Escolhe mais 1 ferramenta para abrir lado a lado.";
  }
  if (launchBtn) launchBtn.disabled = !canLaunch;
  if (layoutSel) layoutSel.disabled = !canLaunch;
}
