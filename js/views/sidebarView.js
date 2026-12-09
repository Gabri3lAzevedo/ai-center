/**
 * Renderização da barra lateral, contadores O(N), barra de janelas ativas e barra de seleção.
 */

import { getState } from "../state.js";
import { getPrefs } from "../prefs.js";
import { escapeHtml } from "../utils.js";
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

function resolveCategoryIconSymbol(cat) {
  if (cat?.icon && CATEGORY_ICON_SYMBOLS[cat.icon]) {
    return CATEGORY_ICON_SYMBOLS[cat.icon];
  }
  if (cat?.id === "projects") return "#i-rocket";
  return "#i-folder";
}

export function syncTopbarPrimaryAction(currentView) {
  const btnTool = document.getElementById("newToolBtn");
  const btnWs = document.getElementById("newWorkspaceBtn");
  const btnPrompt = document.getElementById("newPromptBtn");
  if (!btnTool || !btnWs || !btnPrompt) return;

  const activeBtn =
    currentView === "workspaces"
      ? btnWs
      : currentView === "prompts"
        ? btnPrompt
        : btnTool;

  [btnTool, btnWs, btnPrompt].forEach((btn) => {
    const isPrimary = btn === activeBtn;
    btn.classList.toggle("btn-primary", isPrimary);
    btn.classList.toggle("btn-secondary", !isPrimary);
  });
}

export function syncVersionBadge(version) {
  const chip = document.querySelector(".version-chip");
  if (!chip || !version) return;
  const parts = String(version).split(".");
  const shortVer = parts.length >= 2 ? `v${parts[0]}.${parts[1]}` : `v${version}`;
  if (chip.textContent !== shortVer) chip.textContent = shortVer;
}

export function syncLaunchModeButtons() {
  const { launchMode } = getPrefs();
  document.querySelectorAll(".seg-btn[data-launch-mode]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.launchMode === launchMode);
  });
}

export function renderSidebar(currentView, onSelectView) {
  const { version, categories, tools, workspaces, prompts } = getState();

  syncVersionBadge(version);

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
    btn.classList.toggle("active", btn.dataset.view === currentView);
  });

  const catList = document.getElementById("categoryNavList");
  const frag = document.createDocumentFragment();
  categories.forEach((cat) => {
    const count = catCounts.get(cat.id) || 0;
    const iconHref = resolveCategoryIconSymbol(cat);
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `nav-item${currentView === `cat:${cat.id}` ? " active" : ""}`;
    btn.title = cat.name;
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

  if (selectedIds.size < 2) {
    bar.classList.add("hidden");
    return;
  }

  bar.classList.remove("hidden");
  countEl.textContent = `${selectedIds.size} selecionadas`;
}
