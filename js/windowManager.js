import {
  isSafeWebUrl,
  isSafeDesktopProtocol,
  resolveEffectiveLayout,
} from "./utils.js";

const activeWindows = new Map();
const changeListeners = new Set();
let pollTimerId = null;

function stopPolling() {
  if (pollTimerId !== null) {
    clearInterval(pollTimerId);
    pollTimerId = null;
  }
}

function ensurePolling() {
  if (activeWindows.size === 0 || document.hidden) {
    stopPolling();
    return;
  }
  if (pollTimerId === null) {
    pollTimerId = setInterval(() => {
      if (pruneClosed()) emitChange({ skipPrune: true });
    }, 1500);
  }
}

document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    stopPolling();
  } else {
    if (pruneClosed()) emitChange({ skipPrune: true });
    ensurePolling();
  }
});

function emitChange({ skipPrune = false } = {}) {
  if (!skipPrune) pruneClosed();
  ensurePolling();
  const list = Array.from(activeWindows.values()).map((entry) => entry.tool);
  for (const fn of changeListeners) fn(list);
}

export function onWindowsChange(fn) {
  changeListeners.add(fn);
  return () => changeListeners.delete(fn);
}

export function pruneClosed() {
  let changed = false;
  for (const [id, entry] of activeWindows.entries()) {
    let isClosed = true;
    try {
      isClosed = !entry.ref || entry.ref.closed;
    } catch {
      isClosed = true;
    }
    if (isClosed) {
      activeWindows.delete(id);
      changed = true;
    }
  }
  if (activeWindows.size === 0) stopPolling();
  return changed;
}

export function untrackToolWindow(toolId) {
  if (activeWindows.delete(toolId)) {
    emitChange({ skipPrune: true });
  }
}

function getScreenBounds() {
  const left = typeof window.screen.availLeft === "number" ? window.screen.availLeft : 0;
  const top = typeof window.screen.availTop === "number" ? window.screen.availTop : 0;
  const width = window.screen.availWidth || window.innerWidth || 1280;
  const height = window.screen.availHeight || window.innerHeight || 800;
  return { left, top, width, height };
}

function computeRects(count, layout = "auto") {
  const s = getScreenBounds();
  const gap = 8;
  const effectiveLayout = resolveEffectiveLayout(layout, count);

  if (effectiveLayout === "single") {
    const w = Math.round(s.width * 0.78);
    const h = Math.round(s.height * 0.88);
    return [
      {
        left: Math.round(s.left + (s.width - w) / 2),
        top: Math.round(s.top + (s.height - h) / 2),
        width: w,
        height: h,
      },
    ];
  }

  if (effectiveLayout === "split-60-40" && count === 2) {
    const w1 = Math.floor((s.width - gap) * 0.6);
    const w2 = s.width - gap - w1;
    return [
      { left: s.left, top: s.top, width: w1, height: s.height },
      { left: s.left + w1 + gap, top: s.top, width: w2, height: s.height },
    ];
  }

  if (effectiveLayout === "grid-2x2") {
    const cols = 2;
    const rows = Math.ceil(count / 2);
    const cellW = Math.floor((s.width - gap * (cols - 1)) / cols);
    const cellH = Math.floor((s.height - gap * (rows - 1)) / rows);
    return Array.from({ length: count }, (_, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      return {
        left: s.left + col * (cellW + gap),
        top: s.top + row * (cellH + gap),
        width: cellW,
        height: cellH,
      };
    });
  }

  const colW = Math.floor((s.width - gap * (count - 1)) / count);
  return Array.from({ length: count }, (_, idx) => ({
    left: s.left + idx * (colW + gap),
    top: s.top,
    width: colW,
    height: s.height,
  }));
}

function buildFeatures(rect) {
  return [
    "popup=yes",
    `width=${Math.max(420, Math.round(rect.width))}`,
    `height=${Math.max(420, Math.round(rect.height))}`,
    `left=${Math.round(rect.left)}`,
    `top=${Math.round(rect.top)}`,
    "resizable=yes",
    "scrollbars=yes",
  ].join(",");
}

export function launchProtocolUri(uri) {
  if (!isSafeDesktopProtocol(uri)) {
    return false;
  }
  const link = document.createElement("a");
  link.href = uri;
  link.rel = "noopener noreferrer";
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  link.remove();
  return true;
}

function isMobileOrTouchViewport() {
  if (typeof window === "undefined") return false;
  return Boolean(
    window.innerWidth <= 899 ||
    window.matchMedia?.("(pointer: coarse)")?.matches
  );
}

export function openTool(tool, { mode = "popup", rect = null, forceWeb = false, silent = false } = {}) {
  if (!silent) pruneClosed();
  const isMobile = isMobileOrTouchViewport();

  if (!forceWeb && tool.protocolUrl && !(isMobile && isSafeWebUrl(tool.url))) {
    if (!isSafeDesktopProtocol(tool.protocolUrl)) {
      return { ok: false, invalidUrl: true, protocol: tool.protocolUrl };
    }
    launchProtocolUri(tool.protocolUrl);
    return { ok: true, desktop: true, protocol: tool.protocolUrl };
  }

  const targetUri = tool.url;
  if (!isSafeWebUrl(targetUri)) {
    return { ok: false, invalidUrl: true };
  }

  const existing = activeWindows.get(tool.id);
  if (existing && existing.ref && !existing.ref.closed) {
    try {
      existing.ref.focus();
    } catch {
      // ignora restrição de foco
    }
    existing.tool = tool;
    if (!silent) emitChange({ skipPrune: true });
    return { ok: true, reused: true };
  }

  const targetName = isMobile ? "_blank" : `aicenter_${tool.id}`;
  let winRef = null;

  if (mode === "tab" || isMobile) {
    winRef = window.open(targetUri, targetName, isMobile ? "noopener,noreferrer" : undefined);
  } else {
    const finalRect = rect || computeRects(1)[0];
    winRef = window.open(targetUri, targetName, buildFeatures(finalRect));
  }

  if (!winRef) {
    return { ok: false, blocked: true };
  }

  try {
    winRef.opener = null;
  } catch {
    // ignora se já navegou para cross-origin
  }

  activeWindows.set(tool.id, { tool, ref: winRef });
  if (!silent) emitChange({ skipPrune: true });
  return { ok: true, reused: false };
}

export function launchGroup(tools, { layout = "auto", mode = "popup" } = {}) {
  if (!tools.length) return { opened: 0, blocked: 0, desktop: 0, invalid: 0 };
  pruneClosed();

  const webTools = [];
  const desktopTools = [];
  let invalid = 0;

  for (const t of tools) {
    if (t.protocolUrl) {
      desktopTools.push(t);
    } else if (isSafeWebUrl(t.url)) {
      webTools.push(t);
    } else {
      invalid += 1;
    }
  }

  const rects = computeRects(webTools.length || 1, layout);
  let opened = 0;
  let blocked = 0;
  let desktop = 0;

  webTools.forEach((tool, idx) => {
    const res = openTool(tool, { mode, rect: rects[idx], silent: true });
    if (res.ok) opened += 1;
    else if (res.blocked) blocked += 1;
    else if (res.invalidUrl) invalid += 1;
  });

  desktopTools.forEach((tool) => {
    const res = openTool(tool, { mode, silent: true });
    if (res.ok) desktop += 1;
    else if (res.invalidUrl) invalid += 1;
  });

  emitChange({ skipPrune: true });
  return { opened, blocked, desktop, invalid };
}

export function focusToolWindow(toolId) {
  pruneClosed();
  const entry = activeWindows.get(toolId);
  if (!entry || !entry.ref || entry.ref.closed) {
    emitChange({ skipPrune: true });
    return false;
  }
  try {
    entry.ref.focus();
  } catch {
    // ignora
  }
  return true;
}

export function closeAllWindows() {
  pruneClosed();
  let closedCount = 0;
  for (const entry of activeWindows.values()) {
    try {
      entry.ref.close();
      closedCount += 1;
    } catch {
      // ignora
    }
  }
  activeWindows.clear();
  emitChange({ skipPrune: true });
  return closedCount;
}
