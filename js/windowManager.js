const activeWindows = new Map();
const changeListeners = new Set();

function emitChange() {
  pruneClosed();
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
    if (!entry.ref || entry.ref.closed) {
      activeWindows.delete(id);
      changed = true;
    }
  }
  return changed;
}

setInterval(() => {
  if (pruneClosed()) emitChange();
}, 1500);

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

  if (count <= 1) {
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

  let effectiveLayout = layout;
  if (effectiveLayout === "auto") {
    if (count === 2) effectiveLayout = "split-50";
    else if (count === 3) effectiveLayout = "cols-3";
    else effectiveLayout = "grid-2x2";
  }

  if (effectiveLayout === "split-60-40" && count === 2) {
    const w1 = Math.floor((s.width - gap) * 0.6);
    const w2 = s.width - gap - w1;
    return [
      { left: s.left, top: s.top, width: w1, height: s.height },
      { left: s.left + w1 + gap, top: s.top, width: w2, height: s.height },
    ];
  }

  if (effectiveLayout === "grid-2x2" || count >= 4) {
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
  const link = document.createElement("a");
  link.href = uri;
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  link.remove();
}

export function openTool(tool, { mode = "popup", rect = null, forceWeb = false } = {}) {
  pruneClosed();

  // Aplicações Desktop locais via protocolo URI (ex.: zed://, antigravity://)
  const targetUri = !forceWeb && tool.protocolUrl ? tool.protocolUrl : tool.url;
  const isCustomProtocol = Boolean(targetUri) && !/^https?:\/\//i.test(targetUri);

  if (isCustomProtocol) {
    launchProtocolUri(targetUri);
    return { ok: true, desktop: true, protocol: targetUri };
  }

  const existing = activeWindows.get(tool.id);
  if (existing && existing.ref && !existing.ref.closed) {
    try {
      if (rect && mode === "popup") {
        existing.ref.resizeTo(rect.width, rect.height);
        existing.ref.moveTo(rect.left, rect.top);
      }
      existing.ref.focus();
      emitChange();
      return { ok: true, reused: true };
    } catch {
      // cross-origin pode bloquear resizeTo/moveTo
    }
  }

  const targetName = `aicenter_${tool.id}`;
  let winRef = null;

  if (mode === "tab") {
    winRef = window.open(targetUri, targetName);
  } else {
    const finalRect = rect || computeRects(1)[0];
    winRef = window.open(targetUri, targetName, buildFeatures(finalRect));
  }

  if (!winRef) {
    return { ok: false, blocked: true };
  }

  activeWindows.set(tool.id, { tool, ref: winRef });
  emitChange();
  return { ok: true, reused: false };
}

export function launchGroup(tools, { layout = "auto", mode = "popup" } = {}) {
  if (!tools.length) return { opened: 0, blocked: 0, desktop: 0 };

  const webTools = tools.filter((t) => !t.protocolUrl && /^https?:\/\//i.test(t.url || ""));
  const desktopTools = tools.filter((t) => Boolean(t.protocolUrl) || !/^https?:\/\//i.test(t.url || ""));

  const rects = computeRects(webTools.length || 1, layout);
  let opened = 0;
  let blocked = 0;
  let desktop = 0;

  webTools.forEach((tool, idx) => {
    const res = openTool(tool, { mode, rect: rects[idx] });
    if (res.ok) opened += 1;
    else if (res.blocked) blocked += 1;
  });

  desktopTools.forEach((tool) => {
    const res = openTool(tool, { mode });
    if (res.ok) desktop += 1;
  });

  emitChange();
  return { opened, blocked, desktop };
}

export function focusToolWindow(toolId) {
  pruneClosed();
  const entry = activeWindows.get(toolId);
  if (!entry || !entry.ref || entry.ref.closed) {
    emitChange();
    return false;
  }
  entry.ref.focus();
  return true;
}

export function retileActiveWindows() {
  pruneClosed();
  const entries = Array.from(activeWindows.values());
  if (!entries.length) return 0;

  const rects = computeRects(entries.length, "auto");
  let moved = 0;
  entries.forEach((entry, idx) => {
    try {
      entry.ref.resizeTo(rects[idx].width, rects[idx].height);
      entry.ref.moveTo(rects[idx].left, rects[idx].top);
      entry.ref.focus();
      moved += 1;
    } catch {
      // ignora restrições do compositor (ex.: Wayland)
    }
  });
  return moved;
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
  emitChange();
  return closedCount;
}
