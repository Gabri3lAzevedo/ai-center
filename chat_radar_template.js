// ==UserScript==
// @name         AI Center — Gemini Radar ("All The Chats")
// @namespace    https://gabri3lazevedo.github.io/ai-center/
// @version      7.3.0
// @description  Radar multi-plataforma (Gemini Web, ChatGPT e Claude) com memória local FTS5, Protocolo Renovar Chat (v1 -> v2) e renomeação automática no Gemini.
// @author       Gabriel Azevedo
// @match        https://gemini.google.com/*
// @match        https://chatgpt.com/*
// @match        https://claude.ai/*
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @connect      127.0.0.1
// @connect      localhost
// @run-at       document-idle
// @noframes
// ==/UserScript==

(function () {
  "use strict";

  const CONFIG = {
    version: "7.3.0",
    bridgeBase: "__BRIDGE_BASE__",
    token: "__BRIDGE_TOKEN__",
    aiCenterUrl: "https://gabri3lazevedo.github.io/ai-center/#chats",
    onlyPinned: true,
    pollIntervalMs: 3500,
    offlineRetryMs: 15000,
    sidebarMinResyncMs: 5 * 60 * 1000,
    maxImportCycles: 150,
    importStepDelayMs: 650,
    handoffTtlMs: 20 * 60 * 1000,
    requireNeonHighForRenew: true,
    targetModelLabel: "Neon",
    targetEffortLabel: "Alto",
  };

  // Guarda singleton partilhada via atributo DOM (impede instâncias duplicadas no mesmo separador)
  const INSTANCE_ID = `${CONFIG.version}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  function compareSemver(a, b) {
    const pa = String(a || "0").split(".").map((n) => parseInt(n, 10) || 0);
    const pb = String(b || "0").split(".").map((n) => parseInt(n, 10) || 0);
    for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
      const diff = (pa[i] || 0) - (pb[i] || 0);
      if (diff !== 0) return diff;
    }
    return 0;
  }
  try {
    const rootEl = document.documentElement;
    if (rootEl) {
      const prevVer = rootEl.getAttribute("data-aicenter-radar-ver") || "";
      if (prevVer && compareSemver(prevVer, CONFIG.version) >= 0) {
        console.warn(`[AI Center Radar] Instância duplicada ignorada (já ativa v${prevVer}).`);
        return;
      }
      rootEl.setAttribute("data-aicenter-radar-ver", CONFIG.version);
      rootEl.setAttribute("data-aicenter-radar-id", INSTANCE_ID);
    }
  } catch (_e) {}
  function isActiveRadarInstance() {
    try {
      const cur = document.documentElement?.getAttribute("data-aicenter-radar-id");
      return !cur || cur === INSTANCE_ID;
    } catch (_e) {
      return true;
    }
  }

  const RENEW_SENTINEL = "[AI CENTER · PROTOCOLO DE RENOVAÇÃO DE CHAT]";

  const HANDOFF_META_PROMPT = [
    RENEW_SENTINEL,
    "Este chat vai ser renovado numa conversa limpa (vN+1) com ZERO acesso a este histórico.",
    "Analisa TODA a conversa (da 1.ª à última mensagem) e responde ESTRITAMENTE com os dois blocos abaixo em Português de Portugal (PT-PT) direto e factual, sem texto fora das tags e sem alterar nem meter a negrito as tags entre parênteses retos.",
    "",
    "Regras de qualidade:",
    "- Prioriza densidade factual e fidelidade em vez de brevidade no [AICENTER_BOOT_PROMPT].",
    "- Preserva VERBATIM números, métricas, datas/prazos, nomes próprios, fórmulas, versões, caminhos, ficheiros, URLs e comandos exatos.",
    "- Inclui apenas o estado final válido (omite rascunhos/código obsoletos já substituídos, registando só o que foi descartado e porquê).",
    "- Nunca uses referências vagas ('como acima', 'os ficheiros habituais', 'etc.'). Adapta as secções ao domínio real do chat (técnico, académico ou pessoal) e omite itens não aplicáveis.",
    "",
    "[AICENTER_CHECKPOINT]",
    "OBJETIVO: <1 frase direta sobre o propósito do chat>",
    "ESTADO_ATUAL: <1 frase sobre onde parámos exatamente no último turno>",
    "DECISÕES:",
    "- <3 a 6 decisões/escolhas fechadas mais importantes, 1 linha cada>",
    "TAGS: <4 a 7 tags curtas separadas por vírgula>",
    "[/AICENTER_CHECKPOINT]",
    "",
    "[AICENTER_BOOT_PROMPT]",
    "Redige um dossiê autocontido pronto a colar num chat novo para retomar sem perda de memória, organizado em:",
    "1. Contexto, Objetivo e Regras (âmbito, idioma PT-PT, tom, restrições, critérios de avaliação ou setup relevante).",
    "2. Factos, Artefactos e Estado Consolidado (dados/números exatos, ficheiros, caminhos, versões, estruturas, modelos ou configurações atualmente em vigor).",
    "3. Decisões Fechadas e Motivos (escolhas definitivas tomadas ao longo de toda a conversa, do início ao fim).",
    "4. Descartado e Armadilhas (erros diagnosticados com causa raiz e abordagens rejeitadas a não repetir).",
    "5. Ponto Exato de Retoma (separando claramente o que já está concluído do que está pendente, o próximo passo imediato e quaisquer dados/snippets ativos necessários).",
    "Termina a instruir o novo chat a confirmar em 3–5 pontos que assimilou o contexto, sem inventar dados ausentes, e a perguntar ou propor a continuação do próximo passo.",
    "[/AICENTER_BOOT_PROMPT]",
  ].join("\n");

  const SELECTORS = {
    sidebarContainers: [
      "bard-sidenav",
      "side-navigation-content",
      "mat-sidenav",
      "[data-test-id='conversation-list']",
      "nav",
    ],
    sidebarLinks: "a[href*='/app/'], a[href*='/gem/']",
    sidebarConversationItems: "[data-test-id='conversation'], .conversation, [jslog*='c_']",
    conversationTitle: [
      "[data-test-id='conversation-title']",
      ".conversation-title",
    ],
    turnNodes: "user-query, model-response, [data-message-author-role='user'], [data-message-author-role='model']",
    userContent: [
      ".query-text",
      ".query-text-line",
      ".user-query-container",
      "[data-test-id='user-query-text']",
    ],
    modelContent: [
      "message-content",
      ".model-response-text",
      ".markdown",
      ".response-container-content",
    ],
    composerInputs: [
      "rich-textarea .ql-editor[contenteditable='true']",
      "div.ql-editor[contenteditable='true']",
      "rich-textarea [contenteditable='true']",
      "[role='textbox'][contenteditable='true']",
      "textarea[aria-label]",
    ],
    sendButtons: [
      "button.send-button:not([disabled])",
      "button.submit:not([disabled])",
      "button[data-test-id='send-button']:not([disabled])",
      "button[aria-label*='Enviar' i]:not([disabled])",
      "button[aria-label*='Send' i]:not([disabled])",
      "button[aria-label*='Submeter' i]:not([disabled])",
      "button[aria-label*='Submit' i]:not([disabled])",
      ".send-button-container button:not([disabled])",
    ],
    noiseInsideText: [
      "mat-icon",
      "svg",
      "button",
      "[role='button']",
      ".sr-only",
      ".cdk-visually-hidden",
      "model-thoughts",
      ".thoughts-container",
      "response-actions",
      "message-actions",
      "message-actions-bar",
      ".feedback-buttons",
      ".copy-button",
      "tts-control",
      "source-footnote",
    ].join(", "),
    streamingIndicators: [
      "button[aria-label*='Stop' i]",
      "button[aria-label*='Parar' i]",
      "mat-icon[fonticon='stop']",
      "mat-icon[data-mat-icon-name='stop']",
      ".stop-icon",
      "model-response[aria-busy='true']",
      ".response-streaming",
    ].join(", "),
    pinnedIndicators: [
      "mat-icon[fonticon='keep']",
      "mat-icon[data-mat-icon-name='keep']",
      "mat-icon[fonticon='push_pin']",
      "mat-icon[data-mat-icon-name='push_pin']",
      "[aria-label*='Desafixar' i]",
      "[aria-label*='Unpin' i]",
      "[data-test-id*='pinned' i]",
      ".pinned-icon",
    ].join(", "),
    scrollContainers: [
      "infinite-scroller[data-test-id='chat-history-container']",
      "[data-test-id='chat-history-container']",
      "infinite-scroller",
      "chat-window-content",
      ".chat-history",
    ],
  };

  const GENERIC_TITLES = new Set([
    "",
    "gemini",
    "google gemini",
    "novo chat",
    "nova conversa",
    "new chat",
    "sem título",
    "untitled",
  ]);

  const BAD_TITLE_RE = /^(?:conta\s+do\s+google|google\s+account|gemini\s+advanced|menu\s+principal)/i;
  const VERSION_SUFFIX_RE = /\s*(?:\(\s*v\d+\s*\)|\bv\d+)\s*$/i;

  const GM_PENDING_BOOT_KEY = "aicenter_pending_boot_v1";
  const SESSION_SPAWN_LINK_KEY = "aicenter_spawn_link_tab_v1";

  const state = {
    bridgeOk: null,
    lastHealthCheckAt: 0,
    pendingHandoffsCount: 0,
    globalStats: { threads: 0, pinnedThreads: 0, turns: 0, checkpoints: 0 },
    currentChatId: null,
    currentChatOpenedAt: Date.now(),
    currentChatPinned: null,
    currentChatCheckedBridge: false,
    currentTitle: "",
    currentThread: null,
    pinnedIds: new Set(),
    sidebarTitles: new Map(),
    lastSidebarSig: "",
    lastSidebarSyncAt: 0,
    sentTurnKeysByChat: new Map(),
    lastTailSig: "",
    tailStableCycles: 0,
    isImporting: false,
    abortImport: false,
    isSyncing: false,
    tickBusy: false,
    lastSyncedDomProbe: "",
    renewState: null,
    bootInjectedForId: null,
    activeSpawn: null,
    pendingRename: null, // { extId, targetTitle, attempts, lastTryAt }
    isRenaming: false,
    panelOpen: false,
    statusNote: "A ligar à ponte local…",
    lastDiag: { sidebarLinks: 0, pinnedFound: 0, domTurns: 0 },
  };

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function el(tag, attrs = null, children = null) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (k === "class") node.className = v;
        else if (k === "text") node.textContent = v;
        else if (k === "style") node.style.cssText = v;
        else node.setAttribute(k, v);
      }
    }
    if (children) {
      for (const ch of children) {
        if (typeof ch === "string") node.appendChild(document.createTextNode(ch));
        else if (ch) node.appendChild(ch);
      }
    }
    return node;
  }

  function quickFingerprint(str) {
    let h1 = 0x811c9dc5;
    let h2 = 0x01000193;
    for (let i = 0; i < str.length; i += 1) {
      const c = str.charCodeAt(i);
      h1 ^= c;
      h1 = Math.imul(h1, 0x01000193);
      h2 ^= c;
      h2 = Math.imul(h2, 0x85ebca6b);
    }
    return `${(h1 >>> 0).toString(16)}_${(h2 >>> 0).toString(16)}_${str.length}`;
  }

  function isValidTitle(raw) {
    const t = String(raw || "").trim();
    if (!t) return false;
    if (GENERIC_TITLES.has(t.toLowerCase())) return false;
    if (BAD_TITLE_RE.test(t)) return false;
    return true;
  }

  function computeVersionedTitle(parentTitle, nextGen) {
    const clean = String(parentTitle || "").trim();
    const base = clean.replace(VERSION_SUFFIX_RE, "").trim() || clean || "Chat";
    const gen = Math.max(2, Number(nextGen || 2));
    return `${base} (v${gen})`.slice(0, 220);
  }

  function isRenewBusy() {
    if (!state.renewState) return false;
    return (
      state.renewState.phase === "sending" ||
      state.renewState.phase === "awaiting_user_send" ||
      state.renewState.phase === "waiting_response" ||
      state.renewState.phase === "saving"
    );
  }

  function extractExternalIdFromUrl(href) {
    if (!href) return null;
    try {
      const u = new URL(href, location.origin);
      const m = u.pathname.match(/^(?:\/u\/\d+)?\/(?:app|gem\/[^/?#]+)\/([a-zA-Z0-9_-]{6,})\/?$/);
      if (m && m[1]) return m[1];
    } catch (_e) {
      return null;
    }
    return null;
  }

  function isNewChatLandingUrl() {
    const p = location.pathname.replace(/\/+$/, "");
    return p === "/app" || /^\/u\/\d+\/app$/.test(p);
  }

  function extractExternalIdFromJslog(node) {
    if (!node || !node.getAttribute) return null;
    const raw = node.getAttribute("jslog") || "";
    if (!raw) return null;
    const m = raw.match(/[\x22\x27]c_([a-zA-Z0-9_-]{8,})[\x22\x27]/) || raw.match(/\bc_([0-9a-fA-F]{10,})\b/);
    return m && m[1] ? m[1] : null;
  }

  function extractCleanText(targetEl, preserveBlocks = true) {
    if (!targetEl) return "";
    const clone = targetEl.cloneNode(true);
    try {
      clone.querySelectorAll(SELECTORS.noiseInsideText).forEach((n) => n.remove());
      if (preserveBlocks) {
        clone.querySelectorAll("br").forEach((br) => br.replaceWith("\n"));
        clone.querySelectorAll("p, div, li, pre, h1, h2, h3, h4, h5, h6, tr, blockquote").forEach((blk) => {
          blk.insertAdjacentText("beforebegin", "\n");
          blk.insertAdjacentText("afterend", "\n");
        });
      }
    } catch (_e) {}
    const raw = (clone.textContent || "").replace(/\u00a0/g, " ").replace(/\r\n/g, "\n");
    if (!preserveBlocks) {
      return raw.replace(/\s+/g, " ").trim();
    }
    return raw
      .split("\n")
      .map((line) => line.replace(/[ \t]+/g, " ").trimEnd())
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  function fmtTokens(n) {
    const val = Number(n || 0);
    if (val <= 0) return "0 tok";
    if (val < 1000) return `~${val} tok`;
    return `~${(val / 1000).toFixed(val >= 10000 ? 0 : 1)}k tok`;
  }

  function bridgeRequest(method, path, bodyObj = null, timeoutMs = 6000) {
    return new Promise((resolve, reject) => {
      const headers = {
        "X-AI-Center-Token": CONFIG.token,
        "X-AI-Center-Action": "chats-api",
      };
      let data = undefined;
      if (bodyObj !== null) {
        headers["Content-Type"] = "application/json";
        data = JSON.stringify(bodyObj);
      }
      GM_xmlhttpRequest({
        method,
        url: `${CONFIG.bridgeBase}${path}`,
        headers,
        data,
        timeout: timeoutMs,
        onload(resp) {
          let parsed = null;
          try {
            parsed = resp.responseText ? JSON.parse(resp.responseText) : {};
          } catch (_e) {
            parsed = { ok: false, raw: resp.responseText };
          }
          if (resp.status >= 200 && resp.status < 300) {
            resolve(parsed);
          } else {
            reject(new Error(`HTTP ${resp.status}: ${(parsed && parsed.error) || resp.statusText || "Erro"}`));
          }
        },
        onerror() {
          reject(new Error("Ponte local inacessível (127.0.0.1:8090)"));
        },
        ontimeout() {
          reject(new Error("Timeout na ponte local"));
        },
      });
    });
  }

  // =========================================================================
  // COMPOSITOR DO GEMINI & PARSER DE CHECKPOINT IMUNE A MARKDOWN
  // =========================================================================
  function findComposerInput() {
    for (const sel of SELECTORS.composerInputs) {
      const node = document.querySelector(sel);
      if (node && node.offsetParent !== null) return node;
    }
    for (const sel of SELECTORS.composerInputs) {
      const node = document.querySelector(sel);
      if (node) return node;
    }
    return null;
  }

  function setComposerText(inputEl, text) {
    if (!inputEl) return false;
    inputEl.focus();

    if (inputEl.tagName === "TEXTAREA" || inputEl.tagName === "INPUT") {
      const proto = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value");
      if (proto && proto.set) proto.set.call(inputEl, text);
      else inputEl.value = text;
      inputEl.dispatchEvent(new Event("input", { bubbles: true }));
      inputEl.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    }

    try {
      const sel = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(inputEl);
      sel.removeAllRanges();
      sel.addRange(range);
      document.execCommand("insertText", false, text);
    } catch (_e) {}

    const curText = (inputEl.textContent || "").trim();
    if (curText.length < Math.min(20, text.trim().length)) {
      inputEl.replaceChildren();
      const lines = text.split("\n");
      for (const line of lines) {
        const p = document.createElement("p");
        if (line) p.appendChild(document.createTextNode(line));
        else p.appendChild(document.createElement("br"));
        inputEl.appendChild(p);
      }
      inputEl.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }));
      inputEl.dispatchEvent(new Event("change", { bubbles: true }));
    }
    return (inputEl.textContent || "").trim().length >= Math.min(12, text.trim().length);
  }

  function isUsableButton(btn) {
    if (!btn) return false;
    if (btn.disabled || btn.getAttribute("aria-disabled") === "true") return false;
    const r = btn.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }

  function findSendButton(composerEl = null) {
    for (const sel of SELECTORS.sendButtons) {
      const btn = document.querySelector(sel);
      if (isUsableButton(btn)) return btn;
    }
    const iconSel = [
      "mat-icon[fonticon='send']",
      "mat-icon[data-mat-icon-name='send']",
      "mat-icon[fonticon='arrow_upward']",
      "mat-icon[data-mat-icon-name='arrow_upward']",
      "mat-icon[fonticon='north']",
      "mat-icon[data-mat-icon-name='north']",
    ].join(", ");
    for (const ic of document.querySelectorAll(iconSel)) {
      const btn = ic.closest("button");
      if (isUsableButton(btn)) return btn;
    }
    const comp = composerEl || findComposerInput();
    const area = comp && comp.closest("input-area-v2, .input-area-container, .input-area, form, fieldset");
    if (area) {
      let best = null;
      let bestRight = -1;
      for (const btn of area.querySelectorAll("button")) {
        if (!isUsableButton(btn)) continue;
        const lbl = `${btn.getAttribute("aria-label") || ""} ${btn.getAttribute("mattooltip") || ""}`.toLowerCase();
        if (lbl.includes("micro") || lbl.includes("voz") || lbl.includes("voice") || lbl.includes("stop") || lbl.includes("parar")) {
          continue;
        }
        const r = btn.getBoundingClientRect();
        if (r.right > bestRight) {
          bestRight = r.right;
          best = btn;
        }
      }
      if (best) return best;
    }
    return null;
  }


  // =========================================================================
  // GUARDA DE MODELO & EFFORT NO GEMINI WEB (EXIGE NEON ALTO · BLOQUEIA HYDROGEN/AUTO)
  // =========================================================================
  const MODEL_TRIGGER_TEXT_RE = /\b(?:neon|hydrogen|carbon|auto|autom[aá]tico|gemini\s*\d|pro|flash|ultra|thinking|racioc[ií]nio|fast|r[aá]pido|an[aá]lise\s+mais\s+detalhada)\b/i;
  const EFFORT_TRIGGER_TEXT_RE = /\b(?:extra\s*high|extra\s*alto|high|medium|low|alto|m[eé]dio|baixo|effort|esfor[cç]o|thinking\s*level|n[ií]vel\s+de\s+pensamento|muito\s+minucioso)\b/i;
  const THINKING_SUBMENU_RE = /(?:n[ií]vel\s+de\s+pensamento|thinking\s*level|effort|esfor[cç]o)/i;
  const NEON_RE = /\b(?:neon|4\s*neon|an[aá]lise\s+mais\s+detalhada)\b/i;
  const FORBIDDEN_MODEL_RE = /\b(?:hydrogen|4\s*hydrogen|carbon|auto|autom[aá]tico|flash|fast|r[aá]pido|tarefas\s+di[aá]rias)\b/i;
  const HIGH_EFFORT_RE = /\b(?:high|alto|muito\s+minucioso)\b/i;
  const NON_HIGH_EFFORT_RE = /\b(?:extra\s*high|extra\s*alto|low|baixo|medium|m[eé]dio|minimal|m[ií]nimo|none|off|r[aá]pido\s+e\s+eficiente|profundidade\s+equilibrada)\b/i;

  function normalizeModelLabelSpacing(raw) {
    return String(raw || "")
      .replace(/\u00a0/g, " ")
      // Separa spans colados pelo textContent (ex.: "NeonAlto" -> "Neon Alto", "HydrogenBaixo" -> "Hydrogen Baixo")
      .replace(/(neon|hydrogen|carbon)(extra\s*alto|extra\s*high|alto|m[eé]dio|baixo|high|medium|low)/gi, "$1 $2")
      .replace(/([a-zà-ÿ0-9])([A-ZÀ-Ý])/g, "$1 $2")
      .replace(/\s+/g, " ")
      .trim();
  }

  function extractSpacedButtonText(targetEl) {
    if (!targetEl) return "";
    const clone = targetEl.cloneNode(true);
    try {
      clone.querySelectorAll(SELECTORS.noiseInsideText).forEach((n) => n.remove());
      const parts = [];
      const walker = document.createTreeWalker(clone, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode())) {
        const chunk = (node.nodeValue || "").replace(/\u00a0/g, " ").trim();
        if (chunk) parts.push(chunk);
      }
      if (parts.length) {
        return normalizeModelLabelSpacing(parts.join(" "));
      }
    } catch (_e) {}
    return normalizeModelLabelSpacing(extractCleanText(targetEl, false));
  }

  function getButtonLabelInfo(btn) {
    if (!btn) return "";
    const parts = [
      extractSpacedButtonText(btn),
      btn.getAttribute("aria-label") || "",
      btn.getAttribute("mattooltip") || "",
      btn.getAttribute("data-test-id") || "",
    ]
      .map((s) => normalizeModelLabelSpacing(s))
      .filter(Boolean);
    return parts.join(" · ");
  }

  function isActualTriggerElement(node) {
    if (!node || !node.tagName) return false;
    const tag = node.tagName.toLowerCase();
    if (tag === "button") return true;
    const role = (node.getAttribute("role") || "").toLowerCase();
    if (role === "button" || role === "combobox") return true;
    const hp = (node.getAttribute("aria-haspopup") || "").toLowerCase();
    return hp === "menu" || hp === "listbox";
  }

  function collectModelAndEffortControls(composerEl = null) {
    const comp = composerEl || findComposerInput();
    const scopes = [];
    const area = comp && comp.closest("input-area-v2, .input-area-container, .input-area, fieldset, form, chat-window");
    if (area) scopes.push(area);
    for (const sel of [
      "bard-mode-switcher",
      "model-picker",
      "[data-test-id*='model' i]",
      "[data-test-id*='mode' i]",
      "[data-test-id*='effort' i]",
      "[data-test-id*='thinking' i]",
      "header",
      "top-bar-actions",
    ]) {
      document.querySelectorAll(sel).forEach((elNode) => scopes.push(elNode));
    }

    const seen = new Set();
    const modelButtons = [];
    const effortButtons = [];

    for (const sc of scopes) {
      const candidates = [];
      if (isActualTriggerElement(sc)) candidates.push(sc);
      sc.querySelectorAll("button, [role='button'], [role='combobox'], [aria-haspopup='menu'], [aria-haspopup='listbox']").forEach((b) => candidates.push(b));

      for (const btn of candidates) {
        if (seen.has(btn) || !isUsableButton(btn)) continue;
        if (btn.closest("#aicenter-radar-host")) continue;
        if (btn.closest(".cdk-overlay-container, [role='menu'], [role='listbox'], .mat-mdc-menu-panel")) continue;
        seen.add(btn);

        const rawTxt = extractSpacedButtonText(btn);
        // Um botão seletor de modelo/effort tem rótulo curto (ex.: "Neon Alto", "Automático", "4 Hydrogen")
        // Ignorar contentores gigantes que agregam o texto de várias opções de menu!
        if (!rawTxt || rawTxt.length > 44) continue;
        const fullInfo = getButtonLabelInfo(btn);
        if (btn.closest("bard-sidenav, side-navigation-content, mat-sidenav")) continue;
        if (/\b(?:enviar|send|micro|voice|voz|anexar|upload|attach|nova\s+conversa|new\s+chat|optimize|prompts)\b/i.test(fullInfo)) continue;

        const isModelLike =
          MODEL_TRIGGER_TEXT_RE.test(rawTxt) ||
          MODEL_TRIGGER_TEXT_RE.test(btn.getAttribute("aria-label") || "");

        const isEffortLike =
          EFFORT_TRIGGER_TEXT_RE.test(rawTxt) ||
          EFFORT_TRIGGER_TEXT_RE.test(btn.getAttribute("aria-label") || "");

        if (isModelLike) modelButtons.push({ el: btn, text: rawTxt, info: fullInfo });
        if (isEffortLike) effortButtons.push({ el: btn, text: rawTxt, info: fullInfo });
      }
    }
    return { modelButtons, effortButtons };
  }

  function inspectActiveModelState(composerEl = null) {
    const { modelButtons, effortButtons } = collectModelAndEffortControls(composerEl);
    const modelTexts = modelButtons.map((b) => b.text || b.info).filter(Boolean);
    const effortTexts = effortButtons.map((b) => b.text || b.info).filter(Boolean);
    const combined = normalizeModelLabelSpacing([...modelTexts, ...effortTexts].join(" | "));

    const hasNeon = NEON_RE.test(combined);
    const hasForbidden = FORBIDDEN_MODEL_RE.test(combined);
    const hasHigh = HIGH_EFFORT_RE.test(combined) && !NON_HIGH_EFFORT_RE.test(combined);
    const confirmedNeonHigh = hasNeon && hasHigh && !hasForbidden;

    let label = "Não detetado";
    if (modelTexts.length || effortTexts.length) {
      const uniq = Array.from(new Set([...modelTexts, ...effortTexts])).filter(Boolean);
      label = uniq.join(" · ").slice(0, 64);
    }

    return {
      confirmedNeonHigh,
      hasNeon,
      hasHigh,
      hasForbidden,
      label,
      modelButtons,
      effortButtons,
    };
  }

  function getOpenOverlayMenuItems() {
    const overlay = document.querySelector(".cdk-overlay-container") || document;
    const sels = [
      "[role='menuitem']",
      "[role='menuitemradio']",
      "[role='option']",
      "button.mat-mdc-menu-item",
      ".mat-mdc-menu-panel button",
      "mat-option",
      ".cdk-overlay-pane button",
      ".cdk-overlay-pane [role='button']",
    ].join(", ");
    const seen = new Set();
    const out = [];
    for (const node of overlay.querySelectorAll(sels)) {
      if (seen.has(node) || !isUsableButton(node)) continue;
      if (node.closest("#aicenter-radar-host")) continue;
      seen.add(node);
      const txt = extractSpacedButtonText(node);
      const info = getButtonLabelInfo(node);
      if (txt || info) out.push({ el: node, text: txt, info });
    }
    return out;
  }

  async function closeAnyOverlayMenu() {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true }));
    await sleep(160);
  }

  async function trySelectMenuOption(triggerBtn, matcherFn) {
    if (!triggerBtn || !isUsableButton(triggerBtn)) return false;
    triggerBtn.click();
    await sleep(340);
    const items = getOpenOverlayMenuItems();
    const target = items.find((it) => matcherFn(it.text || "", it.info || ""));
    if (target) {
      target.el.click();
      await sleep(380);
      return true;
    }
    await closeAnyOverlayMenu();
    return false;
  }

  async function trySelectAltoViaSubmenu(triggerBtn) {
    if (!triggerBtn || !isUsableButton(triggerBtn)) return false;
    triggerBtn.click();
    await sleep(340);

    const isAltoItem = (txt, info) => {
      const s = normalizeModelLabelSpacing(`${txt} ${info}`);
      return (
        HIGH_EFFORT_RE.test(s) &&
        !NON_HIGH_EFFORT_RE.test(s) &&
        !FORBIDDEN_MODEL_RE.test(s) &&
        !THINKING_SUBMENU_RE.test(s)
      );
    };

    // Caso 1: opção "Alto" / "Muito minucioso" já visível no menu principal
    let items = getOpenOverlayMenuItems();
    let directAlto = items.find((it) => isAltoItem(it.text, it.info));
    if (directAlto) {
      directAlto.el.click();
      await sleep(380);
      return true;
    }

    // Caso 2: submenu "Nível de pensamento >" -> "Alto / Muito minucioso"
    const subTrigger = items.find((it) => THINKING_SUBMENU_RE.test(`${it.text} ${it.info}`));
    if (subTrigger) {
      subTrigger.el.dispatchEvent(new MouseEvent("pointerenter", { bubbles: true }));
      subTrigger.el.dispatchEvent(new MouseEvent("mouseenter", { bubbles: true }));
      subTrigger.el.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
      subTrigger.el.click();
      await sleep(360);

      items = getOpenOverlayMenuItems();
      const altoOpt = items.find((it) => isAltoItem(it.text, it.info));
      if (altoOpt) {
        altoOpt.el.click();
        await sleep(400);
        return true;
      }
    }

    await closeAnyOverlayMenu();
    return false;
  }

  async function ensureNeonHighModel(composerEl = null) {
    let check = inspectActiveModelState(composerEl);
    if (check.confirmedNeonHigh) {
      return { ok: true, switched: false, state: check };
    }

    let switched = false;

    // 1. Selecionar "Análise mais detalhada / 4 Neon" no menu de modelos
    if (!check.hasNeon || check.hasForbidden) {
      for (const mBtn of check.modelButtons.slice(0, 3)) {
        const pickedNeon = await trySelectMenuOption(
          mBtn.el,
          (txt, info) => {
            const s = normalizeModelLabelSpacing(`${txt} ${info}`);
            return (
              NEON_RE.test(s) &&
              !FORBIDDEN_MODEL_RE.test(s) &&
              !THINKING_SUBMENU_RE.test(s)
            );
          }
        );
        if (pickedNeon) {
          switched = true;
          break;
        }
      }
      await sleep(320);
      check = inspectActiveModelState(composerEl);
      if (check.confirmedNeonHigh) {
        return { ok: true, switched, state: check };
      }
    }

    // 2. Selecionar "Alto / Muito minucioso" (diretamente ou via submenu "Nível de pensamento >")
    if (check.hasNeon && !check.hasHigh) {
      const triggers = Array.from(new Set([...check.modelButtons, ...check.effortButtons])).slice(0, 4);
      for (const tBtn of triggers) {
        const pickedAlto = await trySelectAltoViaSubmenu(tBtn.el);
        if (pickedAlto) {
          switched = true;
          break;
        }
      }
      await sleep(320);
      check = inspectActiveModelState(composerEl);
    }

    return { ok: check.confirmedNeonHigh, switched, state: check };
  }

  async function submitComposerPrompt(composerEl) {
    await sleep(350);
    const sendBtn = findSendButton(composerEl);
    if (sendBtn) {
      sendBtn.click();
      await sleep(450);
      const remaining = (composerEl.textContent || composerEl.value || "").trim();
      if (!remaining.includes(RENEW_SENTINEL)) return true;
    }
    try {
      composerEl.focus();
      composerEl.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true })
      );
      await sleep(450);
      const remaining = (composerEl.textContent || composerEl.value || "").trim();
      if (!remaining.includes(RENEW_SENTINEL)) return true;
    } catch (_e) {}
    return false;
  }

  function stripStrayDelimiters(text) {
    return String(text || "")
      .replace(/^\s*(?:[*_`]*\s*)?(?:\[\/?AICENTER_(?:CHECKPOINT|BOOT_PROMPT)\]|={1,5}\s*(?:END_)?AICENTER_(?:CHECKPOINT|BOOT_PROMPT)\s*={1,5})(?:\s*[*_`]*)\s*$/gim, "")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  function parseHandoffResponse(rawText, targetTitle = "") {
    const txt = String(rawText || "").trim();

    // Aceita [AICENTER_CHECKPOINT]...[/AICENTER_CHECKPOINT] OU legado ===AICENTER_CHECKPOINT=== (mesmo com 1-5 '=' ou **bold**)
    const cpMatch =
      txt.match(/\[AICENTER_CHECKPOINT\]([\s\S]*?)\[\/AICENTER_CHECKPOINT\]/i) ||
      txt.match(/={1,5}\s*AICENTER_CHECKPOINT\s*={1,5}([\s\S]*?)={1,5}\s*END_AICENTER_CHECKPOINT\s*={1,5}/i);

    const bootMatch =
      txt.match(/\[AICENTER_BOOT_PROMPT\]([\s\S]*?)\[\/AICENTER_BOOT_PROMPT\]/i) ||
      txt.match(/={1,5}\s*AICENTER_BOOT_PROMPT\s*={1,5}([\s\S]*?)={1,5}\s*END_AICENTER_BOOT_PROMPT\s*={1,5}/i);

    let checkpointMd = stripStrayDelimiters(cpMatch ? cpMatch[1] : "");
    let bootPrompt = stripStrayDelimiters(bootMatch ? bootMatch[1] : "");

    if (!bootPrompt && !checkpointMd) {
      const cleanedAll = stripStrayDelimiters(txt);
      checkpointMd = cleanedAll;
      bootPrompt = `Continua a nossa conversa anterior com base no resumo abaixo:\n\n${cleanedAll}\n\nConfirma de forma breve que assimilaste o contexto e qual o próximo passo.`;
    } else if (!bootPrompt && checkpointMd) {
      bootPrompt = `Continua a nossa conversa anterior com base neste checkpoint:\n\n${checkpointMd}\n\nConfirma brevemente e indica o próximo passo.`;
    } else if (bootPrompt && !checkpointMd) {
      checkpointMd = bootPrompt.slice(0, 12000);
    }

    // Incluir cabeçalho discreto com o título + emoji exatos (v2, v3...) no topo do Boot Prompt
    if (targetTitle && !bootPrompt.includes(targetTitle)) {
      bootPrompt = `[Continuação: ${targetTitle}]\n\n${bootPrompt}`;
    }

    const summaryObj = {};
    const objM = checkpointMd.match(/(?:^|\n)\s*(?:[-*•]\s*)?\*{0,2}OBJETIVO\*{0,2}\s*:\s*(.+)/i);
    if (objM) summaryObj.objective = objM[1].replace(/^\*+|\*+$/g, "").trim();
    const stM = checkpointMd.match(/(?:^|\n)\s*(?:[-*•]\s*)?\*{0,2}ESTADO_ATUAL\*{0,2}\s*:\s*(.+)/i);
    if (stM) summaryObj.current_state = stM[1].replace(/^\*+|\*+$/g, "").trim();
    const tagsM = checkpointMd.match(/(?:^|\n)\s*(?:[-*•]\s*)?\*{0,2}TAGS\*{0,2}\s*:\s*(.+)/i);
    if (tagsM) {
      summaryObj.tags = tagsM[1]
        .replace(/[*`]/g, "")
        .split(/[,;|]/)
        .map((x) => x.replace(/^#/, "").trim())
        .filter((x) => x && x.length <= 36)
        .slice(0, 10);
    }
    const decBlock = checkpointMd.match(/\*{0,2}DECIS[ÕO]ES\*{0,2}\s*:\s*([\s\S]*?)(?:\n\s*\*{0,2}[A-Z_ÇÕÃ]{4,}\*{0,2}\s*:|$)/i);
    if (decBlock) {
      const decs = decBlock[1]
        .split("\n")
        .map((l) => l.replace(/^\s*[-*•]\s*/, "").trim())
        .filter(Boolean)
        .slice(0, 10);
      if (decs.length) summaryObj.decisions = decs;
    }

    return { checkpointMd, bootPrompt, summaryObj, hasStructuredTags: Boolean(cpMatch || bootMatch) };
  }

  // =========================================================================
  // RENOMEAÇÃO AUTOMÁTICA (MODAL ABERTO, AUTO-PREFILL & SIDEBAR DO GEMINI)
  // =========================================================================
  function findSidebarRowForChat(extId) {
    if (!extId) return null;
    const direct =
      document.querySelector(`a[href*="/${extId}"]`) ||
      document.querySelector(`[jslog*="c_${extId}"]`);
    if (!direct) return null;
    return (
      direct.closest("[data-test-id='conversation'], .conversation, .conversation-items-container > *, li") ||
      direct
    );
  }

  function findRowMenuButton(row) {
    if (!row) return null;
    const scopes = [row, row.parentElement].filter(Boolean);
    const btnSelectors = [
      "button[data-test-id='actions-menu-button']",
      "button[aria-label*='Mais' i]",
      "button[aria-label*='More' i]",
      "button[aria-label*='Opções' i]",
      "button[aria-label*='Options' i]",
      "button[aria-label*='Menu' i]",
    ];
    for (const sc of scopes) {
      for (const sel of btnSelectors) {
        const b = sc.querySelector(sel);
        if (b) return b;
      }
      for (const ic of sc.querySelectorAll("mat-icon")) {
        const name = (ic.getAttribute("fonticon") || ic.getAttribute("data-mat-icon-name") || ic.textContent || "").trim().toLowerCase();
        if (name === "more_vert" || name === "more_horiz") {
          const b = ic.closest("button");
          if (b) return b;
        }
      }
    }
    return null;
  }

  function findRenameMenuItem() {
    const direct = document.querySelector("button[data-test-id='rename-button']");
    if (direct) return direct;
    const overlay = document.querySelector(".cdk-overlay-container") || document;
    for (const item of overlay.querySelectorAll("[role='menuitem'], button.mat-mdc-menu-item, .mat-mdc-menu-panel button")) {
      const txt = extractCleanText(item, false).toLowerCase();
      if (/^(?:mudar\s+o\s+nome|renomear|rename)\b/.test(txt)) return item;
      const ic = item.querySelector("mat-icon");
      if (ic) {
        const icName = (ic.getAttribute("fonticon") || ic.getAttribute("data-mat-icon-name") || ic.textContent || "").trim().toLowerCase();
        if (icName === "edit" || icName === "drive_file_rename_outline") return item;
      }
    }
    return null;
  }

  function setNativeInputValue(inputEl, value) {
    if (!inputEl) return false;
    inputEl.focus();
    const isTa = inputEl.tagName === "TEXTAREA";
    const proto = Object.getOwnPropertyDescriptor(
      isTa ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype,
      "value"
    );
    if (proto && proto.set) proto.set.call(inputEl, value);
    else inputEl.value = value;

    try {
      inputEl.dispatchEvent(
        new InputEvent("input", {
          bubbles: true,
          composed: true,
          inputType: "insertReplacementText",
          data: value,
        })
      );
    } catch (_e) {
      inputEl.dispatchEvent(new Event("input", { bubbles: true }));
    }
    inputEl.dispatchEvent(new Event("change", { bubbles: true }));
    inputEl.dispatchEvent(new KeyboardEvent("keyup", { key: "a", bubbles: true }));
    try {
      const len = String(value || "").length;
      inputEl.setSelectionRange(len, len);
    } catch (_e) {}
    return true;
  }

  function findOpenRenameDialog() {
    const dialogs = document.querySelectorAll("mat-dialog-container, cdk-dialog-container, [role='dialog']");
    for (const dialog of dialogs) {
      if (dialog.closest("#aicenter-radar-host")) continue;
      const rect = dialog.getBoundingClientRect();
      if (rect.width < 120 || rect.height < 60) continue;

      const directInput = dialog.querySelector("input[data-test-id='edit-title-input']");
      if (directInput) return { dialog, inputEl: directInput };

      const textInput = dialog.querySelector(
        "input[type='text'], input:not([type]):not([disabled]), input:not([type='hidden']):not([type='checkbox']):not([type='radio']):not([type='search']):not([type='file']):not([disabled])"
      );
      if (!textInput) continue;

      const dialogText = (dialog.textContent || "").slice(0, 400);
      if (/(?:renomear|mudar\s+o\s+nome|rename|edit\s+title)/i.test(dialogText)) {
        return { dialog, inputEl: textInput };
      }
    }
    const stray = document.querySelector("input[data-test-id='edit-title-input']");
    if (stray && stray.offsetParent !== null) {
      return {
        dialog: stray.closest("mat-dialog-container, cdk-dialog-container, [role='dialog']") || stray.parentElement,
        inputEl: stray,
      };
    }
    return null;
  }

  function findRenameDialogSaveButton(dialog) {
    if (!dialog) return null;
    const direct = dialog.querySelector("button[data-test-id='save-button'], button[type='submit']");
    if (direct && isUsableButton(direct)) return direct;
    for (const b of dialog.querySelectorAll("button")) {
      if (!isUsableButton(b)) continue;
      const lbl = extractCleanText(b, false).toLowerCase();
      if (/^(?:cancelar|cancel|fechar|close)$/.test(lbl)) continue;
      if (/^(?:mudar\s+o\s+nome|renomear|guardar|salvar|ok|confirmar|rename|save)$/.test(lbl)) {
        return b;
      }
    }
    return null;
  }

  async function applyRenameToOpenDialog(targetTitle, { autoSubmit = true } = {}) {
    const found = findOpenRenameDialog();
    if (!found || !found.inputEl) {
      return { ok: false, reason: "dialog_input_not_found" };
    }
    const { dialog, inputEl } = found;
    inputEl.dataset.aicenterPrefilled = "1";
    setNativeInputValue(inputEl, targetTitle);

    if (!autoSubmit) {
      return { ok: true, submitted: false };
    }

    await sleep(180);
    let saveBtn = findRenameDialogSaveButton(dialog);
    if (!saveBtn) {
      // Segundo tick para o Angular habilitar o botão após validação de formulário
      await sleep(160);
      saveBtn = findRenameDialogSaveButton(dialog);
    }

    if (saveBtn && isUsableButton(saveBtn)) {
      saveBtn.click();
    } else {
      inputEl.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true })
      );
      inputEl.dispatchEvent(
        new KeyboardEvent("keyup", { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true })
      );
    }

    await sleep(450);
    return { ok: true, submitted: true };
  }

  function computeSuggestedTitleForOpenDialog(currentVal) {
    const cur = String(currentVal || "").trim();
    if (!cur) return "";

    const mm = getTitleMismatchForCurrentChat();
    if (mm && mm.expected && mm.expected !== cur) {
      const curBase = cur.replace(VERSION_SUFFIX_RE, "").trim().toLowerCase();
      const expBase = mm.expected.replace(VERSION_SUFFIX_RE, "").trim().toLowerCase();
      if (cur === mm.sidebarNow || (curBase && curBase === expBase)) {
        return mm.expected;
      }
    }

    // Conversão prática universal para qualquer chat antigo aberto no modal: "Nome v2" -> "Nome (v2)"
    if (/\s+v(\d+)\s*$/i.test(cur)) {
      const converted = cur.replace(/\s+v(\d+)\s*$/i, " (v$1)").trim();
      if (converted && converted !== cur) return converted;
    }
    return "";
  }

  function autoPrefillOpenRenameDialog(retry = 0) {
    if (state.isRenaming) return false;
    const found = findOpenRenameDialog();
    if (!found || !found.inputEl) return false;

    const { inputEl } = found;
    if (inputEl.dataset.aicenterPrefilled === "1") return false;

    const curVal = String(inputEl.value || "").trim();
    if (!curVal && retry < 2) {
      setTimeout(() => autoPrefillOpenRenameDialog(retry + 1), 160);
      return false;
    }

    inputEl.dataset.aicenterPrefilled = "1";
    const suggested = computeSuggestedTitleForOpenDialog(curVal);
    if (!suggested || suggested === curVal) return false;

    setNativeInputValue(inputEl, suggested);
    state.statusNote = `Modal pré-preenchido com "${suggested}" — prime Enter para confirmar.`;
    renderUI();
    return true;
  }

  let renameDialogObserverInstalled = false;
  function installRenameModalObserver() {
    if (renameDialogObserverInstalled || typeof MutationObserver === "undefined") return;
    renameDialogObserverInstalled = true;

    let timer = null;
    const scheduleCheck = () => {
      if (state.isRenaming || timer !== null) return;
      timer = setTimeout(() => {
        timer = null;
        autoPrefillOpenRenameDialog(0);
      }, 140);
    };

    const obs = new MutationObserver((mutations) => {
      if (state.isRenaming) return;
      for (const m of mutations) {
        for (const node of m.addedNodes) {
          if (!node || node.nodeType !== 1) continue;
          const elNode = node;
          if (elNode.id === "aicenter-radar-host") continue;
          if (
            elNode.matches?.("mat-dialog-container, cdk-dialog-container, [role='dialog']") ||
            elNode.querySelector?.("mat-dialog-container, cdk-dialog-container, [role='dialog'], input[data-test-id='edit-title-input']")
          ) {
            scheduleCheck();
            return;
          }
        }
      }
    });

    try {
      obs.observe(document.body || document.documentElement, { childList: true, subtree: true });
    } catch (_e) {}
  }

  async function renameChatInGeminiSidebar(extId, targetTitle, { copyFallback = false } = {}) {
    if (!extId || !targetTitle || state.isRenaming) return { ok: false, reason: "busy" };

    // 1. Se o modal "Renomear esta conversa" já estiver aberto, escreve e submete diretamente (imune ao Superpower)
    const openDlg = findOpenRenameDialog();
    if (openDlg) {
      state.isRenaming = true;
      try {
        const applied = await applyRenameToOpenDialog(targetTitle, { autoSubmit: true });
        if (applied.ok) {
          state.sidebarTitles.set(extId, targetTitle);
          return { ok: true, already: false, via: "open_dialog" };
        }
        if (copyFallback) { try { await navigator.clipboard.writeText(targetTitle); } catch (_e) {} }
        return applied;
      } catch (_err) {
        return { ok: false, reason: "exception" };
      } finally {
        state.isRenaming = false;
      }
    }

    const row = findSidebarRowForChat(extId);
    if (!row) {
      if (copyFallback) {
        try { await navigator.clipboard.writeText(targetTitle); } catch (_e) {}
      }
      return { ok: false, reason: "row_not_visible" };
    }

    const currentSidebarTitle = extractConversationTitleFromRow(row);
    if (currentSidebarTitle === targetTitle) {
      state.sidebarTitles.set(extId, targetTitle);
      return { ok: true, already: true };
    }

    state.isRenaming = true;
    try {
      row.dispatchEvent(new MouseEvent("mouseenter", { bubbles: true }));
      row.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
      await sleep(140);

      const menuBtn = findRowMenuButton(row);
      if (!menuBtn) {
        if (copyFallback) { try { await navigator.clipboard.writeText(targetTitle); } catch (_e) {} }
        return { ok: false, reason: "menu_btn_not_found" };
      }

      menuBtn.click();
      await sleep(260);

      const renameItem = findRenameMenuItem();
      if (!renameItem) {
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        if (copyFallback) { try { await navigator.clipboard.writeText(targetTitle); } catch (_e) {} }
        return { ok: false, reason: "rename_item_not_found" };
      }

      renameItem.click();
      await sleep(280);

      const applied = await applyRenameToOpenDialog(targetTitle, { autoSubmit: true });
      if (!applied.ok) {
        if (copyFallback) { try { await navigator.clipboard.writeText(targetTitle); } catch (_e) {} }
        return applied;
      }

      state.sidebarTitles.set(extId, targetTitle);
      return { ok: true, already: false, via: "sidebar" };
    } catch (_err) {
      return { ok: false, reason: "exception" };
    } finally {
      state.isRenaming = false;
    }
  }

  // =========================================================================
  // SIDEBAR & TURNOS
  // =========================================================================
  function isElementPinned(itemEl) {
    const row = itemEl.closest("[data-test-id='conversation'], .conversation, .conversation-items-container > *, li") || itemEl.parentElement || itemEl;
    if (row.querySelector(SELECTORS.pinnedIndicators)) return true;
    const cls = `${itemEl.className || ""} ${row.className || ""}`.toLowerCase();
    if (cls.includes("pinned")) return true;
    const icons = row.querySelectorAll("mat-icon");
    for (const ic of icons) {
      const txt = (ic.textContent || "").trim().toLowerCase();
      if (txt === "keep" || txt === "push_pin") return true;
    }
    return false;
  }

  function extractConversationTitleFromRow(itemEl) {
    const titleEl = itemEl.querySelector(".conversation-title, [data-test-id='conversation-title'], .gds-label-l, .title");
    let title = extractCleanText(titleEl || itemEl, false).slice(0, 220);
    if (!isValidTitle(title)) {
      const aria = (itemEl.getAttribute("aria-label") || "").trim().slice(0, 220);
      if (isValidTitle(aria)) title = aria;
    }
    return isValidTitle(title) ? title : "";
  }

  function scanSidebarChats() {
    let root = null;
    for (const sel of SELECTORS.sidebarContainers) {
      const cand = document.querySelector(sel);
      if (
        cand &&
        (cand.querySelector(SELECTORS.sidebarLinks) || cand.querySelector(SELECTORS.sidebarConversationItems))
      ) {
        root = cand;
        break;
      }
    }
    const scope = root || document;
    const seen = new Map();

    for (const a of scope.querySelectorAll(SELECTORS.sidebarLinks)) {
      if (!root && a.closest("main, user-query, model-response")) continue;
      const extId = extractExternalIdFromUrl(a.href || a.getAttribute("href"));
      if (!extId || seen.has(extId)) continue;
      const title = extractConversationTitleFromRow(a) || "Novo chat";
      seen.set(extId, {
        external_id: extId,
        title,
        url: `https://gemini.google.com/app/${extId}`,
        pinned_in_gemini: isElementPinned(a),
      });
    }

    for (const item of scope.querySelectorAll(SELECTORS.sidebarConversationItems)) {
      if (!root && item.closest("main, user-query, model-response")) continue;
      const extId =
        extractExternalIdFromJslog(item) ||
        extractExternalIdFromJslog(item.parentElement) ||
        extractExternalIdFromUrl(item.getAttribute("href"));
      if (!extId || seen.has(extId)) continue;
      const title = extractConversationTitleFromRow(item) || "Novo chat";
      seen.set(extId, {
        external_id: extId,
        title,
        url: `https://gemini.google.com/app/${extId}`,
        pinned_in_gemini: isElementPinned(item),
      });
    }

    const allList = Array.from(seen.values());
    const pinnedList = allList.filter((c) => c.pinned_in_gemini);

    if (allList.length > 0) {
      state.pinnedIds = new Set(pinnedList.map((c) => c.external_id));
      for (const c of allList) {
        if (isValidTitle(c.title)) {
          state.sidebarTitles.set(c.external_id, c.title);
        }
      }
    }
    state.lastDiag.sidebarLinks = allList.length;
    state.lastDiag.pinnedFound = pinnedList.length;
    return CONFIG.onlyPinned ? pinnedList : allList;
  }

  function detectActiveTitle(extId, turns) {
    if (state.currentThread && isValidTitle(state.currentThread.title)) {
      return state.currentThread.title;
    }
    if (extId) {
      const cached = state.sidebarTitles.get(extId);
      if (isValidTitle(cached)) return cached;
      const sideEl = findSidebarRowForChat(extId);
      if (sideEl) {
        const t = extractConversationTitleFromRow(sideEl);
        if (isValidTitle(t)) return t;
      }
    }
    const docTitle = (document.title || "").replace(/\s*[-–|]\s*(?:Google\s+)?Gemini\s*$/i, "").trim();
    if (isValidTitle(docTitle)) return docTitle.slice(0, 220);
    for (const sel of SELECTORS.conversationTitle) {
      const node = document.querySelector(sel);
      if (node) {
        const t = extractCleanText(node, false);
        if (isValidTitle(t)) return t.slice(0, 220);
      }
    }
    const firstUser = turns.find((t) => t.role === "user" && t.content && !t.content.includes(RENEW_SENTINEL));
    if (firstUser) {
      const firstLine = firstUser.content.split("\n")[0].trim();
      if (isValidTitle(firstLine)) return firstLine.slice(0, 72);
    }
    return "";
  }

  function isStreamingActive() {
    const node = document.querySelector(SELECTORS.streamingIndicators);
    if (!node) return false;
    const rect = node.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function quickDomTurnsProbe() {
    const nodes = document.querySelectorAll(SELECTORS.turnNodes);
    const count = nodes.length;
    state.lastDiag.domTurns = count;
    if (!count) return { count: 0, probe: "0" };
    const last = nodes[count - 1];
    const tag = (last.tagName || "").toLowerCase();
    const raw = last.textContent || "";
    const tail = raw.slice(-96);
    const firstLen = (nodes[0].textContent || "").length;
    return { count, probe: `${count}|${firstLen}|${tag}|${raw.length}|${quickFingerprint(tail)}` };
  }

  function extractDomTurns() {
    const nodes = document.querySelectorAll(SELECTORS.turnNodes);
    const turns = [];
    let seq = 0;

    for (const node of nodes) {
      const tag = (node.tagName || "").toLowerCase();
      const attrRole = (node.getAttribute("data-message-author-role") || "").toLowerCase();
      let role = null;
      if (tag === "user-query" || attrRole === "user") role = "user";
      else if (tag === "model-response" || attrRole === "model") role = "model";
      if (!role) continue;

      if (node.parentElement && node.parentElement.closest(SELECTORS.turnNodes)) continue;

      const contentSelectors = role === "user" ? SELECTORS.userContent : SELECTORS.modelContent;
      let target = null;
      for (const s of contentSelectors) {
        const found = node.querySelector(s);
        if (found && (found.textContent || "").trim().length > 0) {
          target = found;
          break;
        }
      }
      const text = extractCleanText(target || node, true);
      if (!text) continue;
      turns.push({ role, content: text, seq_hint: seq });
      seq += 1;
    }
    state.lastDiag.domTurns = turns.length;
    return turns;
  }

  function findChatScrollContainer() {
    const firstTurn = document.querySelector(SELECTORS.turnNodes);
    if (firstTurn) {
      let cur = firstTurn.parentElement;
      while (cur && cur !== document.body && cur !== document.documentElement) {
        const st = window.getComputedStyle(cur);
        const oy = st.overflowY;
        if ((oy === "auto" || oy === "scroll" || oy === "overlay") && cur.scrollHeight > cur.clientHeight + 8) {
          return cur;
        }
        cur = cur.parentElement;
      }
    }
    for (const sel of SELECTORS.scrollContainers) {
      const node = document.querySelector(sel);
      if (node && node.scrollHeight > node.clientHeight + 8) return node;
    }
    if (firstTurn) {
      const fallback = firstTurn.closest("infinite-scroller, [data-test-id='chat-history-container'], chat-window-content, main");
      if (fallback) return fallback;
    }
    return document.scrollingElement || document.documentElement;
  }

  // =========================================================================
  // PROTOCOLO RENOVAR CHAT (vN -> vN+1 com emoji + renomeação automática)
  // =========================================================================
  function countRenewSentinelsInDom(turns) {
    let count = 0;
    for (const t of turns) {
      if (t.role === "user" && t.content.includes(RENEW_SENTINEL)) count += 1;
    }
    return count;
  }

  async function startRenewCurrentChat(sourceHandoffId = null, sourceTitleHint = "") {
    const extId = extractExternalIdFromUrl(location.href);
    if (!extId) {
      state.statusNote = "Abre primeiro um chat existente para renovar.";
      renderUI();
      return;
    }
    if (isRenewBusy()) {
      state.renewState = null;
      state.statusNote = "Renovação cancelada.";
      renderUI();
      return;
    }

    const composer = findComposerInput();
    if (!composer) {
      state.statusNote = "Caixa de texto do Gemini não encontrada.";
      renderUI();
      return;
    }

    if (!state.currentThread && state.bridgeOk) {
      await isChatTrackedOnBridge(extId);
    }

    const turnsBefore = extractDomTurns();
    const prevSentinels = countRenewSentinelsInDom(turnsBefore);
    const chatTitle =
      (isValidTitle(sourceTitleHint) && sourceTitleHint) ||
      (state.currentThread && isValidTitle(state.currentThread.title) && state.currentThread.title) ||
      detectActiveTitle(extId, turnsBefore) ||
      extId;
    const nextGen = (state.currentThread && Number(state.currentThread.generation || 1) + 1) || 2;
    const targetTitle = computeVersionedTitle(chatTitle, nextGen);

    const inserted = setComposerText(composer, HANDOFF_META_PROMPT);
    if (!inserted) {
      state.statusNote = "Não foi possível colar o Meta-Prompt no compositor.";
      renderUI();
      return;
    }

    if (sourceHandoffId) {
      bridgeRequest("POST", "/api/chats/handoff/consume", { handoff_id: sourceHandoffId, status: "consumed" }).catch(() => {});
    }

    state.renewState = {
      chatId: extId,
      title: chatTitle,
      targetTitle,
      nextGen,
      prevSentinelCount: prevSentinels,
      startedAt: Date.now(),
      readyAt: 0,
      phase: "sending",
      stableHits: 0,
      lastRespFp: "",
      bootPrompt: "",
      checkpointId: null,
      handoffId: null,
    };
    state.panelOpen = true;
    state.statusNote = `A verificar modelo Neon Alto antes de enviar ("${targetTitle}")…`;
    renderUI();

    let modelVerified = !CONFIG.requireNeonHighForRenew;
    let detectedLabel = "—";
    if (CONFIG.requireNeonHighForRenew) {
      const mRes = await ensureNeonHighModel(composer);
      modelVerified = Boolean(mRes && mRes.ok);
      detectedLabel = (mRes && mRes.state && mRes.state.label) || "Não detetado";
    }

    if (!modelVerified) {
      // Fail-closed: NUNCA envia silenciosamente em Hydrogen, Auto ou modelo por confirmar!
      state.renewState.phase = "awaiting_user_send";
      state.statusNote = `⚠️ Envio pausado (detetado: ${detectedLabel}). Seleciona Neon Alto e prime Enter — o Radar captura o checkpoint assim que responder.`;
      renderUI();
      return;
    }

    state.statusNote = `Neon Alto confirmado (${detectedLabel})! A enviar Meta-Prompt exaustivo…`;
    renderUI();

    const autoSent = await submitComposerPrompt(composer);
    if (autoSent) {
      state.renewState.phase = "waiting_response";
      state.statusNote = "Meta-Prompt enviado em Neon Alto! A aguardar resposta de Checkpoint…";
    } else {
      state.renewState.phase = "awaiting_user_send";
      state.statusNote = "Neon Alto pronto e Meta-Prompt colado! Clica em Enviar (↑) ou prime Enter.";
    }
    renderUI();
  }

  async function pollRenewalCompletion() {
    const rs = state.renewState;
    if (!rs || (rs.phase !== "waiting_response" && rs.phase !== "awaiting_user_send")) return;

    const extId = extractExternalIdFromUrl(location.href);
    if (extId !== rs.chatId) {
      state.renewState = null;
      renderUI();
      return;
    }
    if (Date.now() - rs.startedAt > 6 * 60 * 1000) {
      state.renewState = null;
      state.statusNote = "Timeout ao aguardar resposta de checkpoint.";
      renderUI();
      return;
    }

    const allNodes = Array.from(document.querySelectorAll(SELECTORS.turnNodes)).filter(
      (n) => !(n.parentElement && n.parentElement.closest(SELECTORS.turnNodes))
    );
    let sentinelCount = 0;
    let lastSentinelIdx = -1;
    for (let i = 0; i < allNodes.length; i += 1) {
      const tag = (allNodes[i].tagName || "").toLowerCase();
      const attrRole = (allNodes[i].getAttribute("data-message-author-role") || "").toLowerCase();
      if ((tag === "user-query" || attrRole === "user") && (allNodes[i].textContent || "").includes(RENEW_SENTINEL)) {
        sentinelCount += 1;
        lastSentinelIdx = i;
      }
    }

    if (sentinelCount <= rs.prevSentinelCount || lastSentinelIdx === -1) {
      return;
    }

    if (rs.phase === "awaiting_user_send") {
      rs.phase = "waiting_response";
      state.statusNote = "Meta-Prompt detetado! A aguardar resposta do Gemini…";
      renderUI();
    }

    let replyNode = null;
    for (let i = lastSentinelIdx + 1; i < allNodes.length; i += 1) {
      const tag = (allNodes[i].tagName || "").toLowerCase();
      const attrRole = (allNodes[i].getAttribute("data-message-author-role") || "").toLowerCase();
      if ((tag === "model-response" || attrRole === "model") && (allNodes[i].textContent || "").trim().length > 0) {
        replyNode = allNodes[i];
      }
    }
    if (!replyNode) return;

    let replyTarget = null;
    for (const s of SELECTORS.modelContent) {
      const found = replyNode.querySelector(s);
      if (found && (found.textContent || "").trim().length > 0) {
        replyTarget = found;
        break;
      }
    }
    const replyText = extractCleanText(replyTarget || replyNode, true);
    if (!replyText) return;
    const replyTurn = { role: "model", content: replyText };

    if (isStreamingActive()) {
      rs.stableHits = 0;
      state.statusNote = "Gemini a escrever Checkpoint + Prompt de Arranque…";
      renderUI();
      return;
    }

    const fp = quickFingerprint(replyTurn.content);
    if (fp !== rs.lastRespFp) {
      rs.lastRespFp = fp;
      rs.stableHits = 0;
      return;
    }
    rs.stableHits += 1;
    if (rs.stableHits < 2) {
      state.statusNote = "A confirmar conclusão do Checkpoint…";
      renderUI();
      return;
    }

    const rawNodeText = String(replyNode.textContent || "");
    const wasInterrupted = /(?:você\s+interrompeu\s+a\s+resposta|you\s+stopped\s+this\s+response|response\s+stopped)/i.test(rawNodeText);
    const parsed = parseHandoffResponse(replyTurn.content, rs.targetTitle);
    const looksLikeRefusal =
      !parsed.hasStructuredTags &&
      /(?:não\s+posso\s+ajudar\s+com\s+isso|sou\s+apenas\s+um\s+modelo\s+de\s+linguagem|i\s+can['’]t\s+help\s+with\s+that|i['’]m\s+just\s+a\s+language\s+model)/i.test(
        replyTurn.content
      );

    if (wasInterrupted || looksLikeRefusal || (!parsed.hasStructuredTags && replyTurn.content.length < 220)) {
      state.renewState = null;
      state.statusNote = wasInterrupted
        ? "Renovação cancelada (resposta interrompida — nenhum novo chat foi aberto)."
        : "Renovação abortada (o Gemini não devolveu um checkpoint válido).";
      renderUI();
      return;
    }

    rs.phase = "saving";
    state.statusNote = "Checkpoint concluído! A guardar na base local…";
    renderUI();

    try {
      const cpRes = await bridgeRequest("POST", "/api/chats/checkpoint", {
        platform: "gemini",
        chat_id: rs.chatId,
        source: "gemini",
        checkpoint_md: parsed.checkpointMd,
        boot_prompt: parsed.bootPrompt,
        summary_json: parsed.summaryObj,
      }, 10000);

      const bootReq = await bridgeRequest("POST", "/api/chats/handoff/request", {
        kind: "boot_new",
        source_chat_id: rs.chatId,
        source_title: rs.title,
        checkpoint_id: cpRes.checkpoint_id,
        boot_prompt: parsed.bootPrompt,
        extra: {
          parent_generation: (state.currentThread && state.currentThread.generation) || 1,
          target_title: rs.targetTitle,
        },
      }, 6000);

      const bootPayload = {
        handoff_id: bootReq.handoff_id,
        parent_chat_id: `gemini:${rs.chatId}`,
        parent_title: bootReq.source_title || rs.title,
        target_title: rs.targetTitle,
        checkpoint_id: cpRes.checkpoint_id,
        boot_prompt: parsed.bootPrompt,
        ts: Date.now(),
      };
      try {
        GM_setValue(GM_PENDING_BOOT_KEY, bootPayload);
      } catch (_e) {}

      rs.bootPrompt = parsed.bootPrompt;
      rs.checkpointId = cpRes.checkpoint_id;
      rs.handoffId = bootReq.handoff_id;
      rs.phase = "ready_to_open";
      rs.readyAt = Date.now();

      const win = rs.spawnedTab ? null : window.open("https://gemini.google.com/app", "_blank");
      rs.spawnedTab = true;
      if (win) {
        state.statusNote = `Checkpoint guardado! Novo chat "${rs.targetTitle}" aberto (revê e prime Enter).`;
      } else {
        state.statusNote = `Checkpoint guardado! Clica em "Abrir Novo Chat" abaixo.`;
      }
      await checkBridgeHealth();
      // Sincronizar logo os últimos turnos do chat v1 (incluindo o checkpoint)
      await syncActiveChatTurns(false, false);
    } catch (err) {
      rs.phase = "error";
      state.statusNote = `Erro ao guardar checkpoint: ${err.message}`;
    }
    renderUI();
  }

  async function processPendingAutoRename() {
    const pr = state.pendingRename;
    if (!pr || state.isRenaming) return;
    const extId = extractExternalIdFromUrl(location.href);
    if (extId !== pr.extId) {
      state.pendingRename = null;
      return;
    }
    if (pr.attempts >= 5) {
      state.pendingRename = null;
      renderUI();
      return;
    }
    if (Date.now() - pr.lastTryAt < 3000) return;

    pr.lastTryAt = Date.now();
    pr.attempts += 1;

    const res = await renameChatInGeminiSidebar(pr.extId, pr.targetTitle, { copyFallback: false });
    if (res.ok) {
      state.pendingRename = null;
      state.statusNote = `Chat renomeado no Gemini para "${pr.targetTitle}"!`;
      renderUI();
    }
  }

  async function checkPendingHandoffsFromBridge() {
    if (!state.bridgeOk) return;
    const extId = extractExternalIdFromUrl(location.href);

    if (isNewChatLandingUrl()) {
      let bootJob = null;
      try {
        const localBoot = GM_getValue(GM_PENDING_BOOT_KEY, null);
        if (localBoot && localBoot.boot_prompt && Date.now() - (localBoot.ts || 0) < CONFIG.handoffTtlMs) {
          bootJob = localBoot;
        }
      } catch (_e) {}

      if (!bootJob && state.pendingHandoffsCount > 0) {
        try {
          const res = await bridgeRequest("GET", "/api/chats/handoff/pending?for_new=1", null, 3000);
          if (res && res.handoffs && res.handoffs.length) {
            const h = res.handoffs[0];
            const nextGen = Number((h.extra && h.extra.parent_generation) || 1) + 1;
            bootJob = {
              handoff_id: h.id,
              parent_chat_id: h.source_chat_id,
              parent_title: h.source_title,
              target_title: (h.extra && h.extra.target_title) || computeVersionedTitle(h.source_title, nextGen),
              checkpoint_id: h.checkpoint_id,
              boot_prompt: h.boot_prompt,
              ts: Date.now(),
            };
          }
        } catch (_e) {}
      }

      if (bootJob && bootJob.handoff_id !== state.bootInjectedForId) {
        const composer = findComposerInput();
        if (composer) {
          const ok = setComposerText(composer, bootJob.boot_prompt);
          if (ok) {
            state.bootInjectedForId = bootJob.handoff_id;
            state.activeSpawn = {
              parent_chat_id: bootJob.parent_chat_id,
              parent_title: bootJob.parent_title,
              target_title: bootJob.target_title || "",
              checkpoint_id: bootJob.checkpoint_id,
              ts: Date.now(),
            };
            try {
              GM_deleteValue(GM_PENDING_BOOT_KEY);
              sessionStorage.setItem(SESSION_SPAWN_LINK_KEY, JSON.stringify(state.activeSpawn));
            } catch (_e) {}
            if (bootJob.handoff_id) {
              bridgeRequest("POST", "/api/chats/handoff/consume", {
                handoff_id: bootJob.handoff_id,
                status: "consumed",
              }).catch(() => {});
            }
            state.panelOpen = true;
            state.statusNote = `Prompt de arranque pronto (${bootJob.target_title || bootJob.parent_title || "Renovação"})! Revê e prime Enter.`;
            renderUI();
          }
        }
      }
      return;
    }

    if (extId) {
      let spawn = state.activeSpawn;
      if (!spawn) {
        try {
          const rawSpawn = sessionStorage.getItem(SESSION_SPAWN_LINK_KEY);
          const savedSpawn = rawSpawn ? JSON.parse(rawSpawn) : null;
          if (savedSpawn && Date.now() - (savedSpawn.ts || 0) < 10 * 60 * 1000) {
            spawn = savedSpawn;
          }
        } catch (_e) {}
      }
      if (spawn && spawn.parent_chat_id && spawn.parent_chat_id !== `gemini:${extId}`) {
        const turnCountNow = document.querySelectorAll(SELECTORS.turnNodes).length;
        if (turnCountNow <= 4) {
          const domTurns = extractDomTurns();
          try {
            const linkRes = await bridgeRequest("POST", "/api/chats/link-lineage", {
              platform: "gemini",
              parent_chat_id: spawn.parent_chat_id,
              child_chat_id: extId,
              force_title: spawn.target_title || undefined,
              child_url: `https://gemini.google.com/app/${extId}`,
              checkpoint_id: spawn.checkpoint_id,
            });
            state.activeSpawn = null;
            try { sessionStorage.removeItem(SESSION_SPAWN_LINK_KEY); } catch (_e) {}
            if (linkRes && linkRes.thread) {
              state.currentThread = linkRes.thread;
              state.currentTitle = linkRes.thread.title;
              state.currentChatPinned = true;
              // Agendar renomeação automática na sidebar do Gemini assim que o item aparecer
              state.pendingRename = {
                extId,
                targetTitle: linkRes.thread.title,
                attempts: 0,
                lastTryAt: Date.now() - 1000, // tenta após ~2s
              };
              state.statusNote = `Linhagem ligada (${linkRes.thread.title})! A aplicar nome na sidebar do Gemini…`;
              renderUI();
              await checkBridgeHealth();
            }
          } catch (_e) {}
        }
      }

      if (!isRenewBusy() && !state.isImporting && state.pendingHandoffsCount > 0) {
        const domTurnsLen = document.querySelectorAll(SELECTORS.turnNodes).length;
        const hydrated = domTurnsLen > 0 || Date.now() - state.currentChatOpenedAt >= 4000;
        if (!hydrated) return;

        try {
          const res = await bridgeRequest(
            "GET",
            `/api/chats/handoff/pending?chat_id=${encodeURIComponent(extId)}&kinds=renew_source,import_history`,
            null,
            3000
          );
          if (res && res.handoffs && res.handoffs.length) {
            const h = res.handoffs[0];
            if (h.kind !== "import_history" && h.kind !== "renew_source") return;
            if (h.kind === "renew_source" && !findComposerInput()) return;

            // Claim atómico (compare-and-swap no SQLite): apenas 1 separador/instância ganha o handoff!
            const claim = await bridgeRequest(
              "POST",
              "/api/chats/handoff/consume",
              { handoff_id: h.id, status: "consumed" },
              3000
            ).catch(() => null);
            if (!claim || Number(claim.updated || 0) <= 0) return;

            state.pendingHandoffsCount = Math.max(0, state.pendingHandoffsCount - 1);
            if (h.kind === "import_history") {
              state.currentChatPinned = true;
              await importFullHistory({ autoTriggered: true });
              return;
            }
            if (h.kind === "renew_source") {
              await startRenewCurrentChat(null, h.source_title || "");
            }
          }
        } catch (_e) {}
      }
    }
  }

  // =========================================================================
  // SINCRONIZAÇÃO COM A PONTE LOCAL
  // =========================================================================
  async function checkBridgeHealth() {
    state.lastHealthCheckAt = Date.now();
    try {
      const res = await bridgeRequest("GET", "/api/chats/health?ollama=0", null, 3000);
      state.bridgeOk = Boolean(res && res.ok);
      state.pendingHandoffsCount = Number((res && res.pendingHandoffs) || 0);
      if (res && res.stats) {
        state.globalStats = res.stats;
      }
      // Auto-limpar estado "ready_to_open" assim que o novo separador consumiu o handoff!
      if (
        state.renewState &&
        state.renewState.phase === "ready_to_open" &&
        state.pendingHandoffsCount === 0 &&
        Date.now() - (state.renewState.readyAt || 0) >= 4000
      ) {
        state.renewState = null;
        state.statusNote = "Renovação concluída e entregue ao novo chat.";
      } else if (state.bridgeOk && (state.statusNote.includes("A ligar") || state.statusNote.includes("offline"))) {
        state.statusNote = "Ponte local ligada (só afixados)";
      }
    } catch (_err) {
      state.bridgeOk = false;
      state.statusNote = "Ponte local offline (porta 8090)";
    }
    renderUI();
    return state.bridgeOk;
  }

  async function syncSidebarNow(force = false) {
    const elapsed = Date.now() - state.lastSidebarSyncAt;
    if (!force && state.lastSidebarSyncAt > 0 && elapsed < CONFIG.sidebarMinResyncMs) {
      return;
    }
    const chats = scanSidebarChats();
    if (!chats.length) {
      if (force) {
        state.statusNote = "Abre a barra lateral do Gemini para sincronizar os chats afixados";
        renderUI();
      }
      return;
    }
    const sig = chats.map((c) => `${c.external_id}|${c.title}|1`).join("\n");
    if (!force && sig === state.lastSidebarSig) {
      state.lastSidebarSyncAt = Date.now();
      return;
    }
    try {
      state.isSyncing = true;
      renderUI();
      const res = await bridgeRequest("POST", "/api/chats/sync-sidebar", {
        platform: "gemini",
        only_pinned: CONFIG.onlyPinned,
        full_sidebar: chats.length >= 3,
        chats,
      });
      state.bridgeOk = true;
      state.lastSidebarSig = sig;
      state.lastSidebarSyncAt = Date.now();
      const prunedNote = res.pruned ? ` · -${res.pruned} limpos` : "";
      if (!isRenewBusy()) {
        state.statusNote = `Afixados sincronizados (${res.totalReceived} chats · +${res.created} novos${prunedNote})`;
      }
      await checkBridgeHealth();
    } catch (err) {
      state.bridgeOk = false;
      state.statusNote = err.message;
    } finally {
      state.isSyncing = false;
      renderUI();
    }
  }

  async function isChatTrackedOnBridge(extId) {
    try {
      const det = await bridgeRequest("GET", `/api/chats/detail?id=${encodeURIComponent(extId)}&limit=1`, null, 2500);
      if (det && det.ok && det.thread) {
        state.currentThread = det.thread;
        return Boolean(det.thread.pinned_in_gemini || det.thread.pinned_in_hub || det.thread.parent_chat_id);
      }
    } catch (_e) {}
    return false;
  }

  function hasVisibleHistorySpinner(scroller) {
    const sel = "mat-progress-spinner, [role='progressbar'], .loading-spinner, .spinner, .loader";
    const scopes = [scroller, document.querySelector("chat-window, main")].filter(Boolean);
    for (const sc of scopes) {
      for (const elNode of sc.querySelectorAll(sel)) {
        if (elNode.closest("#aicenter-radar-host")) continue;
        const r = elNode.getBoundingClientRect();
        if (r.width >= 10 && r.height >= 10 && r.top >= -40 && r.top <= window.innerHeight * 0.65) {
          return true;
        }
      }
    }
    return false;
  }

  function buildTurnBatches(items, maxTurns = 60, maxChars = 1_400_000) {
    const batches = [];
    let cur = [];
    let curChars = 0;
    for (const item of items) {
      const len = (item.turn.content || "").length + 120;
      if (cur.length > 0 && (cur.length >= maxTurns || curChars + len > maxChars)) {
        batches.push(cur);
        cur = [];
        curChars = 0;
      }
      cur.push(item);
      curChars += len;
    }
    if (cur.length) batches.push(cur);
    return batches;
  }

  async function syncActiveChatTurns(forceAll = false, isCompleteHistory = false) {
    const extId = extractExternalIdFromUrl(location.href);
    if (!extId) {
      state.currentChatId = null;
      state.currentChatPinned = null;
      state.currentChatCheckedBridge = false;
      state.currentTitle = "";
      state.currentThread = null;
      renderUI();
      return null;
    }

    const chatChanged = extId !== state.currentChatId;
    if (chatChanged) {
      state.currentChatId = extId;
      state.currentChatOpenedAt = Date.now();
      state.currentChatPinned = null;
      state.currentChatCheckedBridge = false;
      state.currentThread = null;
      state.lastTailSig = "";
      state.lastSyncedDomProbe = "";
      state.tailStableCycles = 0;
    }

    if (!state.currentChatCheckedBridge && state.bridgeOk) {
      state.currentChatCheckedBridge = true;
      const tracked = await isChatTrackedOnBridge(extId);
      if (tracked) state.currentChatPinned = true;
    }

    let pinnedNow = state.pinnedIds.has(extId) ? true : null;
    if (pinnedNow === null) {
      const sideNode = findSidebarRowForChat(extId);
      if (sideNode && isElementPinned(sideNode)) pinnedNow = true;
    }
    if (pinnedNow === true) {
      state.currentChatPinned = true;
    }

    if (CONFIG.onlyPinned && !forceAll) {
      if (state.currentChatPinned !== true) {
        state.currentChatPinned = false;
        if (!isRenewBusy()) {
          state.statusNote = "Chat não afixado (ignorado · só afixados)";
        }
        renderUI();
        return null;
      }
    }

    // Guarda O(1) antes de clonar qualquer nó DOM (evita picos de CPU/GC no Chrome em chats longos!)
    const probeInfo = quickDomTurnsProbe();
    if (!probeInfo.count) {
      renderUI();
      return null;
    }

    if (!forceAll && isStreamingActive()) {
      state.tailStableCycles = 0;
      state.lastSyncedDomProbe = "";
      if (!isRenewBusy()) state.statusNote = "Gemini a gerar resposta…";
      renderUI();
      return null;
    }

    if (!forceAll && !isCompleteHistory && probeInfo.probe === state.lastSyncedDomProbe) {
      return null;
    }

    const turns = extractDomTurns();
    const title = detectActiveTitle(extId, turns);
    if (title) state.currentTitle = title;

    if (!turns.length) {
      renderUI();
      return null;
    }

    const lastTurn = turns[turns.length - 1];
    const tailSig = quickFingerprint(`${lastTurn.role}|${lastTurn.content}`);
    if (!forceAll) {
      if (tailSig !== state.lastTailSig) {
        state.lastTailSig = tailSig;
        state.tailStableCycles = 0;
        renderUI();
        return null;
      }
      state.tailStableCycles += 1;
      if (state.tailStableCycles < 1) {
        return null;
      }
    }

    let sentSet = state.sentTurnKeysByChat.get(extId);
    if (!sentSet) {
      sentSet = new Set();
      state.sentTurnKeysByChat.set(extId, sentSet);
      if (state.sentTurnKeysByChat.size > 12) {
        const oldestKey = state.sentTurnKeysByChat.keys().next().value;
        if (oldestKey && oldestKey !== extId) state.sentTurnKeysByChat.delete(oldestKey);
      }
    }

    const pending = [];
    for (const t of turns) {
      const key = quickFingerprint(`${t.role}|${t.content.replace(/\s+/g, " ").trim()}`);
      if (forceAll || !sentSet.has(key)) {
        pending.push({ turn: t, key });
      }
    }

    if (!pending.length && !isCompleteHistory) {
      state.lastSyncedDomProbe = probeInfo.probe;
      renderUI();
      return null;
    }

    try {
      state.isSyncing = true;
      renderUI();

      // Envio em lotes (~1.4 MB / 60 turnos) evita HTTP 413 e timeouts em chats gigantes (ex.: 4M+ tokens)
      const batches = pending.length ? buildTurnBatches(pending, 60, 1_400_000) : [[]];
      let totalInserted = 0;
      let totalSkipped = 0;
      let lastRes = null;
      let sentSoFar = 0;

      for (let bIdx = 0; bIdx < batches.length; bIdx += 1) {
        const batch = batches[bIdx];
        const isLastBatch = bIdx === batches.length - 1;
        if (batches.length > 1) {
          state.statusNote = `A gravar lote ${bIdx + 1}/${batches.length} (${sentSoFar}/${pending.length} turnos) no SQLite FTS5…`;
          renderUI();
        }
        const payload = {
          platform: "gemini",
          external_id: extId,
          title: state.currentTitle || undefined,
          url: `https://gemini.google.com/app/${extId}`,
          authoritative_seq: Boolean(forceAll || isCompleteHistory),
          is_complete_history: Boolean(isCompleteHistory && isLastBatch),
          turns: batch.map((p) => p.turn),
        };
        if (pinnedNow === true) payload.pinned_in_gemini = true;

        const res = await bridgeRequest("POST", "/api/chats/ingest-turns", payload, 25000);
        for (const p of batch) sentSet.add(p.key);
        sentSoFar += batch.length;
        totalInserted += Number((res && res.inserted) || 0);
        totalSkipped += Number((res && res.skipped) || 0);
        lastRes = res;
        if (res && res.thread) {
          state.currentThread = res.thread;
        }
      }

      state.lastSyncedDomProbe = probeInfo.probe;
      state.bridgeOk = true;
      const finalCount = (lastRes && lastRes.thread && lastRes.thread.turns_count) || turns.length;
      if (!isRenewBusy()) {
        if (isCompleteHistory) {
          state.statusNote =
            totalInserted > 0
              ? `Histórico completo importado (+${totalInserted} novos · ${finalCount} total)`
              : `Histórico completo confirmado (${finalCount} turnos)`;
          await checkBridgeHealth();
        } else if (totalInserted > 0) {
          state.statusNote = `Capturados +${totalInserted} turno(s) (${finalCount} total)`;
          await checkBridgeHealth();
        } else {
          state.statusNote = "Sincronizado com o AI Center";
        }
      }
      renderUI();
      return lastRes
        ? { ...lastRes, inserted: totalInserted, skipped: totalSkipped }
        : { ok: true, inserted: totalInserted, skipped: totalSkipped };
    } catch (err) {
      state.bridgeOk = false;
      state.statusNote = err.message;
      renderUI();
      return null;
    } finally {
      state.isSyncing = false;
      renderUI();
    }
  }

  async function importFullHistory({ autoTriggered = false } = {}) {
    if (state.isImporting) {
      if (autoTriggered) return;
      state.abortImport = true;
      state.statusNote = "A parar importação…";
      renderUI();
      return;
    }
    const extId = extractExternalIdFromUrl(location.href);
    if (!extId) {
      state.statusNote = "Abre primeiro um chat existente para importar.";
      renderUI();
      return;
    }

    state.isImporting = true;
    state.abortImport = false;
    if (autoTriggered) state.panelOpen = true;
    state.statusNote = autoTriggered
      ? "Auto-importação iniciada · a aguardar conversa…"
      : "A percorrer histórico até ao topo…";
    renderUI();

    try {
      // Aguardar hidratação inicial dos primeiros turnos (essencial ao abrir o separador via AI Center)
      let waitMs = 0;
      while (!state.abortImport && document.querySelectorAll(SELECTORS.turnNodes).length === 0 && waitMs < 6000) {
        if (extractExternalIdFromUrl(location.href) !== extId) {
          state.abortImport = true;
          break;
        }
        await sleep(300);
        waitMs += 300;
      }

      let scroller = findChatScrollContainer();
      let prevCount = document.querySelectorAll(SELECTORS.turnNodes).length;
      let prevHeight = scroller ? scroller.scrollHeight : 0;
      let stableHits = 0;
      let spinnerWaits = 0;
      let reachedTop = false;
      const maxCycles = Math.max(120, Number(CONFIG.maxImportCycles || 150));

      for (let cycle = 1; cycle <= maxCycles; cycle += 1) {
        if (state.abortImport) break;
        if (extractExternalIdFromUrl(location.href) !== extId) {
          state.abortImport = true;
          break;
        }

        // Re-resolver scroller dinamicamente caso o Angular tenha substituído o contentor durante a hidratação
        if (
          !scroller ||
          !scroller.isConnected ||
          scroller === document.scrollingElement ||
          scroller === document.documentElement
        ) {
          scroller = findChatScrollContainer();
        }

        if (scroller) {
          // Nudge quando já está no topo (scrollTop === 0) para acordar o lazy-load do <infinite-scroller>
          if (stableHits >= 1 && scroller.scrollTop <= 2 && scroller.scrollHeight > scroller.clientHeight + 20) {
            scroller.scrollTop = Math.min(220, Math.round(scroller.clientHeight * 0.25) || 180);
            await sleep(85);
          }
          scroller.scrollTop = 0;
          try {
            scroller.dispatchEvent(new Event("scroll", { bubbles: false }));
            scroller.dispatchEvent(new WheelEvent("wheel", { deltaY: -480, bubbles: true, cancelable: true }));
          } catch (_e) {}
        }

        state.statusNote = `A carregar histórico… ciclo ${cycle} (${prevCount} turnos)`;
        renderUI();

        const stepDelay = stableHits >= 1 ? 950 : Number(CONFIG.importStepDelayMs || 650);
        await sleep(stepDelay);

        const curCount = document.querySelectorAll(SELECTORS.turnNodes).length;
        const curHeight = scroller ? scroller.scrollHeight : 0;
        const spinnerActive = hasVisibleHistorySpinner(scroller);

        if (curCount > prevCount || Math.abs(curHeight - prevHeight) > 40) {
          stableHits = 0;
          spinnerWaits = 0;
          prevCount = curCount;
          prevHeight = curHeight;
        } else if (spinnerActive && spinnerWaits < 10) {
          spinnerWaits += 1;
          state.statusNote = `A aguardar carregamento do Gemini… (${curCount} turnos)`;
          renderUI();
        } else {
          stableHits += 1;
          if (stableHits >= 4) {
            reachedTop = true;
            break;
          }
        }
      }

      const completedCleanly = !state.abortImport && reachedTop && prevCount > 0;
      if (prevCount === 0) {
        state.statusNote = "Nenhum turno detetado neste chat.";
        renderUI();
        return;
      }

      state.statusNote = `A gravar e ordenar ${prevCount} turnos no SQLite FTS5…`;
      renderUI();
      const saveRes = await syncActiveChatTurns(true, completedCleanly);

      if (scroller && scroller.isConnected && !state.abortImport) {
        scroller.scrollTop = scroller.scrollHeight;
      }
      if (!completedCleanly && !state.abortImport && saveRes && saveRes.ok) {
        state.statusNote = `Importação parcial gravada (${prevCount} turnos · atingiu limite de ciclos).`;
      }
      await checkBridgeHealth();
    } finally {
      state.isImporting = false;
      state.abortImport = false;
      renderUI();
    }
  }

  // =========================================================================
  // INTERFACE EM SHADOW DOM (Topo Direito · DOM API puro)
  // =========================================================================
  const RADAR_CSS = `
    * { box-sizing: border-box; font-family: Inter, system-ui, -apple-system, sans-serif; }
    .wrap {
      position: fixed;
      right: 18px;
      top: 60px;
      pointer-events: auto;
      display: flex;
      flex-direction: column;
      align-items: flex-end;
      gap: 8px;
      user-select: none;
    }
    .wrap.open-up { flex-direction: column-reverse; }
    .pill {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      height: 32px;
      padding: 0 11px 0 9px;
      border-radius: 999px;
      background: rgba(8, 10, 16, 0.94);
      border: 1px solid rgba(255, 255, 255, 0.16);
      color: #f1f5f9;
      font-size: 11.5px;
      font-weight: 600;
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.5);
      backdrop-filter: blur(10px);
      cursor: pointer;
      transition: border-color 150ms ease, transform 150ms ease;
    }
    .pill:hover { border-color: rgba(56, 189, 248, 0.6); transform: translateY(-1px); }
    .dot {
      width: 8px; height: 8px; border-radius: 999px; flex-shrink: 0;
      background: #64748b;
      box-shadow: 0 0 8px currentColor;
    }
    .dot.ok { background: #22c55e; color: #22c55e; }
    .dot.busy { background: #f59e0b; color: #f59e0b; }
    .dot.err { background: #ef4444; color: #ef4444; }
    .dot.renew { background: #a855f7; color: #a855f7; }
    .pill-meta { color: #94a3b8; font-weight: 500; font-variant-numeric: tabular-nums; }
    .panel {
      width: 304px;
      border-radius: 14px;
      background: #090b10;
      border: 1px solid rgba(255, 255, 255, 0.14);
      color: #f1f5f9;
      padding: 12px;
      box-shadow: 0 16px 40px rgba(0, 0, 0, 0.72);
      display: none;
      flex-direction: column;
      gap: 10px;
    }
    .panel.open { display: flex; }
    .p-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .p-title { font-size: 12.5px; font-weight: 750; letter-spacing: -0.01em; display: flex; align-items: center; gap: 6px; }
    .badge {
      font-size: 10px; font-weight: 700; padding: 2px 6px; border-radius: 999px;
      background: rgba(56, 189, 248, 0.14); color: #38bdf8; border: 1px solid rgba(56, 189, 248, 0.28);
    }
    .close-btn {
      width: 24px; height: 24px; border-radius: 6px; border: 0;
      background: transparent; color: #94a3b8; cursor: pointer; display: grid; place-items: center;
    }
    .close-btn:hover { background: rgba(255, 255, 255, 0.08); color: #fff; }
    .card {
      background: #11141d; border: 1px solid rgba(255, 255, 255, 0.08);
      border-radius: 10px; padding: 8px 10px; display: flex; flex-direction: column; gap: 4px;
    }
    .row { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 11.5px; }
    .muted { color: #94a3b8; }
    .chat-name {
      font-size: 12px; font-weight: 650; color: #f8fafc;
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    }
    .health { font-size: 10.5px; font-weight: 700; padding: 1px 7px; border-radius: 999px; }
    .health.green { background: rgba(34, 197, 94, 0.16); color: #4ade80; }
    .health.amber { background: rgba(245, 158, 11, 0.16); color: #fbbf24; }
    .health.red { background: rgba(239, 68, 68, 0.16); color: #f87171; }
    .health.unknown { background: rgba(148, 163, 184, 0.16); color: #cbd5e1; }
    .actions { display: flex; flex-direction: column; gap: 6px; }
    .btn {
      width: 100%; min-height: 32px; padding: 5px 10px; border-radius: 8px;
      border: 1px solid rgba(255, 255, 255, 0.12);
      background: #161b26; color: #f1f5f9;
      font-size: 12px; font-weight: 600; cursor: pointer;
      display: inline-flex; align-items: center; justify-content: center; gap: 6px;
      transition: background 140ms ease, border-color 140ms ease;
      text-align: center;
    }
    .btn:hover { background: #1e2536; border-color: rgba(56, 189, 248, 0.45); }
    .btn.primary { background: #2563eb; border-color: #2563eb; color: #fff; }
    .btn.primary:hover { background: #1d4ed8; }
    .btn.renew { background: rgba(168, 85, 247, 0.2); border-color: rgba(168, 85, 247, 0.55); color: #e9d5ff; }
    .btn.renew:hover { background: rgba(168, 85, 247, 0.32); }
    .btn.amber { background: rgba(245, 158, 11, 0.18); border-color: rgba(245, 158, 11, 0.5); color: #fde68a; }
    .btn.amber:hover { background: rgba(245, 158, 11, 0.28); }
    .btn.success { background: #16a34a; border-color: #16a34a; color: #fff; }
    .btn.success:hover { background: #15803d; }
    .btn.danger { background: rgba(239, 68, 68, 0.16); border-color: rgba(239, 68, 68, 0.45); color: #fca5a5; }
    .hidden { display: none !important; }
    .status-line {
      font-size: 11px; color: #94a3b8; line-height: 1.38;
      border-top: 1px solid rgba(255, 255, 255, 0.08); padding-top: 7px;
    }
  `;

  let uiRefs = null;

  function applyWrapOrientation(wrap, topPx, rightPx) {
    const clampedTop = Math.max(8, Math.min(window.innerHeight - 46, topPx));
    const clampedRight = Math.max(8, Math.min(window.innerWidth - 140, rightPx));
    wrap.style.top = `${clampedTop}px`;
    wrap.style.right = `${clampedRight}px`;
    wrap.classList.toggle("open-up", clampedTop > window.innerHeight * 0.55);
  }

  function getTitleMismatchForCurrentChat() {
    if (!state.currentChatId || !state.currentThread || !state.currentThread.title) return null;
    if (!state.currentThread.title_locked && !state.currentThread.parent_chat_id) return null;
    const expected = state.currentThread.title;
    const row = findSidebarRowForChat(state.currentChatId);
    const sidebarNow = row ? extractConversationTitleFromRow(row) : (state.sidebarTitles.get(state.currentChatId) || "");
    if (sidebarNow && sidebarNow !== expected) {
      return { expected, sidebarNow };
    }
    return null;
  }

  function mountUI() {
    if (document.getElementById("aicenter-radar-host")) return;
    const host = el("div", {
      id: "aicenter-radar-host",
      style: "position:fixed;z-index:2147483000;pointer-events:none;inset:0;",
    });
    const shadow = host.attachShadow({ mode: "open" });

    const styleNode = document.createElement("style");
    styleNode.textContent = RADAR_CSS;
    shadow.appendChild(styleNode);

    const btnClose = el("button", { class: "close-btn", title: "Recolher", text: "✕" });
    const healthBadge = el("span", { class: "health unknown", text: "—" });
    const chatTitle = el("div", { class: "chat-name", text: "Nenhum chat aberto" });
    const chatMetrics = el("span", { text: "0 turnos" });
    const chatComplete = el("span", { text: "—" });
    const modelLine = el("span", { text: "Modelo: —" });
    const globalStats = el("strong", {
      style: "font-size:11.5px;font-variant-numeric:tabular-nums;",
      text: "0 chats · 0 turnos",
    });
    const diagLine = el("span", { text: "Sidebar recolhida · 0 turnos" });
    const btnOpenNewSpawn = el("button", { class: "btn success hidden", text: "Abrir Novo Chat (Prompt Pronto) ↗" });
    const btnApplyTitle = el("button", { class: "btn amber hidden", text: "Aplicar nome na sidebar" });
    const btnRenew = el("button", { class: "btn renew", text: "Renovar Chat (gerar v2)" });
    const btnImport = el("button", { class: "btn primary", text: "Importar histórico completo" });
    const btnSyncSidebar = el("button", { class: "btn", text: "Sincronizar afixados agora" });
    const btnOpenHub = el("button", { class: "btn", text: "Abrir All The Chats" });
    const statusLine = el("div", { class: "status-line", text: "A iniciar…" });

    const panel = el("div", { class: "panel" }, [
      el("div", { class: "p-head" }, [
        el("div", { class: "p-title" }, [
          el("span", { text: "All The Chats" }),
          el("span", { class: "badge", text: `v${CONFIG.version}` }),
        ]),
        btnClose,
      ]),
      el("div", { class: "card" }, [
        el("div", { class: "row" }, [el("span", { class: "muted", text: "Chat atual" }), healthBadge]),
        chatTitle,
        el("div", { class: "row muted", style: "font-size:11px;" }, [chatMetrics, chatComplete]),
        el("div", { class: "row muted", style: "font-size:10.5px;" }, [modelLine, el("span", { text: "Alvo: Neon Alto" })]),
      ]),
      el("div", { class: "card" }, [
        el("div", { class: "row" }, [el("span", { class: "muted", text: "Base local (FTS5)" }), globalStats]),
        el("div", { class: "row muted", style: "font-size:10.5px;" }, [diagLine, el("span", { text: "127.0.0.1:8090" })]),
      ]),
      el("div", { class: "actions" }, [btnOpenNewSpawn, btnApplyTitle, btnRenew, btnImport, btnSyncSidebar, btnOpenHub]),
      statusLine,
    ]);

    const dot = el("span", { class: "dot" });
    const pillMeta = el("span", { class: "pill-meta", text: "…" });
    const pill = el(
      "button",
      { class: "pill", title: "AI Center · All The Chats Radar (arrasta para mover)" },
      [dot, el("span", { text: "Radar" }), pillMeta]
    );

    const wrap = el("div", { class: "wrap" }, [pill, panel]);
    shadow.appendChild(wrap);
    (document.body || document.documentElement).appendChild(host);

    let initTop = 60;
    let initRight = 18;
    try {
      const savedPos = GM_getValue("radar_pos_v2", null);
      if (savedPos && typeof savedPos.top === "number" && typeof savedPos.right === "number") {
        initTop = savedPos.top;
        initRight = savedPos.right;
      }
    } catch (_e) {}
    applyWrapOrientation(wrap, initTop, initRight);

    let dragging = false;
    let moved = false;
    let startX = 0;
    let startY = 0;
    let startTop = initTop;
    let startRight = initRight;

    pill.addEventListener("pointerdown", (ev) => {
      if (ev.button !== 0) return;
      dragging = true;
      moved = false;
      startX = ev.clientX;
      startY = ev.clientY;
      startTop = parseFloat(wrap.style.top) || 60;
      startRight = parseFloat(wrap.style.right) || 18;
      pill.setPointerCapture(ev.pointerId);
    });
    pill.addEventListener("pointermove", (ev) => {
      if (!dragging) return;
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (Math.abs(dx) > 5 || Math.abs(dy) > 5) moved = true;
      if (!moved) return;
      applyWrapOrientation(wrap, startTop + dy, startRight - dx);
    });
    pill.addEventListener("pointerup", (ev) => {
      if (!dragging) return;
      dragging = false;
      try { pill.releasePointerCapture(ev.pointerId); } catch (_e) {}
      if (moved) {
        try {
          GM_setValue("radar_pos_v2", {
            top: parseFloat(wrap.style.top) || 60,
            right: parseFloat(wrap.style.right) || 18,
          });
        } catch (_e) {}
      } else {
        state.panelOpen = !state.panelOpen;
        if (state.panelOpen) checkBridgeHealth();
        renderUI();
      }
    });

    btnClose.addEventListener("click", () => {
      state.panelOpen = false;
      renderUI();
    });
    btnOpenNewSpawn.addEventListener("click", () => {
      window.open("https://gemini.google.com/app", "_blank");
    });
    btnApplyTitle.addEventListener("click", async () => {
      const mm = getTitleMismatchForCurrentChat();
      if (!mm || !state.currentChatId) return;
      state.statusNote = `A renomear para "${mm.expected}"…`;
      renderUI();
      const res = await renameChatInGeminiSidebar(state.currentChatId, mm.expected, { copyFallback: true });
      if (res.ok) {
        state.pendingRename = null;
        state.statusNote = `Renomeado no Gemini para "${mm.expected}"!`;
      } else if (res.reason === "row_not_visible") {
        state.statusNote = `Abre a sidebar para renomear (título "${mm.expected}" copiado para o clipboard).`;
      } else if (res.reason === "menu_btn_not_found" || res.reason === "rename_item_not_found") {
        state.statusNote = `Menu ⋮ não detetado (ex.: Superpower ativo). Abre "Renomear esta conversa" que o Radar preenche automaticamente (título copiado).`;
      } else {
        state.statusNote = `Não foi possível concluir a renomeação (${res.reason || "erro"}) — título "${mm.expected}" copiado.`;
      }
      renderUI();
    });
    btnRenew.addEventListener("click", () => startRenewCurrentChat(null, ""));
    btnSyncSidebar.addEventListener("click", () => syncSidebarNow(true));
    btnImport.addEventListener("click", () => importFullHistory());
    btnOpenHub.addEventListener("click", () => {
      window.open(CONFIG.aiCenterUrl, "_blank", "noopener");
    });

    uiRefs = {
      panel,
      dot,
      pillMeta,
      healthBadge,
      chatTitle,
      chatMetrics,
      chatComplete,
      modelLine,
      globalStats,
      diagLine,
      btnOpenNewSpawn,
      btnApplyTitle,
      btnRenew,
      btnImport,
      statusLine,
    };
    renderUI();
  }

  function renderUI() {
    if (!uiRefs) return;
    uiRefs.panel.classList.toggle("open", state.panelOpen);

    const busyRenew = isRenewBusy();
    let dotCls = "dot";
    if (busyRenew) dotCls += " renew";
    else if (state.isImporting || state.isSyncing) dotCls += " busy";
    else if (state.bridgeOk === true) dotCls += " ok";
    else if (state.bridgeOk === false) dotCls += " err";
    uiRefs.dot.className = dotCls;

    const shownChats = state.globalStats.pinnedThreads ?? state.globalStats.threads ?? 0;

    if (busyRenew) {
      uiRefs.pillMeta.textContent =
        state.renewState.phase === "awaiting_user_send" ? "Prime Enter…" : "A renovar…";
    } else if (state.isImporting) {
      uiRefs.pillMeta.textContent = "A importar…";
    } else if (state.bridgeOk === false) {
      uiRefs.pillMeta.textContent = "Offline";
    } else if (state.currentChatId && CONFIG.onlyPinned && state.currentChatPinned === false && !state.currentThread) {
      uiRefs.pillMeta.textContent = "Não afixado";
    } else if (state.currentThread) {
      uiRefs.pillMeta.textContent = `v${state.currentThread.generation || 1} · ${state.currentThread.turns_count}t · ${fmtTokens(state.currentThread.est_tokens)}`;
    } else if (state.currentChatId) {
      uiRefs.pillMeta.textContent = `${state.lastDiag.domTurns}t`;
    } else {
      uiRefs.pillMeta.textContent = `${shownChats} chats`;
    }

    if (state.currentChatId) {
      const th = state.currentThread;
      uiRefs.chatTitle.textContent = (th && th.title) || state.currentTitle || state.currentChatId;
      if (CONFIG.onlyPinned && state.currentChatPinned === false && !th) {
        uiRefs.healthBadge.className = "health unknown";
        uiRefs.healthBadge.textContent = "Ignorado";
        uiRefs.chatMetrics.textContent = "Chat temporário (não afixado)";
        uiRefs.chatComplete.textContent = "—";
      } else {
        const health = (th && th.context_health) || "unknown";
        const healthLabels = { green: "Leve", amber: "Médio", red: "Pesado", unknown: "Sem turnos" };
        uiRefs.healthBadge.className = `health ${health}`;
        uiRefs.healthBadge.textContent = healthLabels[health] || "—";
        uiRefs.chatMetrics.textContent = th
          ? `v${th.generation || 1} · ${th.turns_count} turnos · ${fmtTokens(th.est_tokens)}`
          : `${state.lastDiag.domTurns} turnos no DOM`;
        uiRefs.chatComplete.textContent = th && th.is_complete_history ? "Histórico completo" : "Captura parcial";
      }
    } else {
      uiRefs.chatTitle.textContent = state.activeSpawn
        ? `Novo chat pronto (${state.activeSpawn.target_title || state.activeSpawn.parent_title || "Checkpoint"})`
        : "Nenhum chat aberto";
      uiRefs.healthBadge.className = "health unknown";
      uiRefs.healthBadge.textContent = state.activeSpawn ? "Handoff" : "Standby";
      uiRefs.chatMetrics.textContent = state.activeSpawn ? "Revê o prompt e prime Enter" : "Abre um chat afixado";
      uiRefs.chatComplete.textContent = "—";
    }

    uiRefs.globalStats.textContent = `${shownChats} afixados · ${state.globalStats.turns || 0} turnos`;
    uiRefs.diagLine.textContent =
      state.lastDiag.sidebarLinks > 0
        ? `Sidebar: ${state.lastDiag.pinnedFound}/${state.lastDiag.sidebarLinks} pin · ${state.lastDiag.domTurns}t`
        : `Sidebar recolhida · ${state.lastDiag.domTurns} turnos`;

    const readySpawn = Boolean(state.renewState && state.renewState.phase === "ready_to_open");
    uiRefs.btnOpenNewSpawn.classList.toggle("hidden", !readySpawn);

    const mismatch = getTitleMismatchForCurrentChat();
    uiRefs.btnApplyTitle.classList.toggle("hidden", !mismatch);
    if (mismatch) {
      uiRefs.btnApplyTitle.textContent = `Renomear no Gemini: ${mismatch.expected.slice(0, 26)}`;
    }

    if (busyRenew) {
      uiRefs.btnRenew.textContent = "Cancelar renovação em curso";
      uiRefs.btnRenew.className = "btn danger";
    } else {
      const nextGen = (state.currentThread && Number(state.currentThread.generation || 1) + 1) || 2;
      uiRefs.btnRenew.textContent = state.currentChatId
        ? `Renovar Chat (gerar v${nextGen})`
        : "Renovar Chat (abre um chat primeiro)";
      uiRefs.btnRenew.className = "btn renew";
    }

    if (state.isImporting) {
      uiRefs.btnImport.textContent = "Parar importação";
      uiRefs.btnImport.className = "btn danger";
    } else {
      uiRefs.btnImport.textContent = "Importar histórico completo";
      uiRefs.btnImport.className = "btn primary";
    }

    if (uiRefs.modelLine) {
      const ms = inspectActiveModelState();
      uiRefs.modelLine.textContent = ms.confirmedNeonHigh
        ? `Modelo: Neon Alto ✓`
        : `Modelo: ${ms.label}`;
      uiRefs.modelLine.style.color = ms.confirmedNeonHigh ? "#4ade80" : (ms.hasForbidden ? "#fbbf24" : "#94a3b8");
    }
    uiRefs.statusLine.textContent = state.statusNote;
  }

  async function tick() {
    if (!isActiveRadarInstance()) return;
    if (document.hidden || state.isImporting || state.tickBusy) return;
    state.tickBusy = true;
    try {
      try {
        if (!document.getElementById("aicenter-radar-host")) mountUI();
      } catch (err) {
        console.error("[AI Center Radar] Erro ao montar UI:", err);
      }

      if (state.bridgeOk === null) {
        await checkBridgeHealth();
      } else if (state.bridgeOk === false) {
        if (Date.now() - state.lastHealthCheckAt >= CONFIG.offlineRetryMs) {
          await checkBridgeHealth();
        }
      }
      if (state.bridgeOk === false) return;

      const healthCadence = isRenewBusy() || state.pendingHandoffsCount > 0 || isNewChatLandingUrl() ? 2500 : 8000;
      if (Date.now() - state.lastHealthCheckAt >= healthCadence) {
        await checkBridgeHealth();
      }

      if (!isRenewBusy()) {
        await syncSidebarNow(false);
        await syncActiveChatTurns(false, false);
      }

      await checkPendingHandoffsFromBridge();
      await processPendingAutoRename();
      autoPrefillOpenRenameDialog(0);

      if (
        state.renewState &&
        (state.renewState.phase === "waiting_response" || state.renewState.phase === "awaiting_user_send")
      ) {
        await pollRenewalCompletion();
      }
    } finally {
      state.tickBusy = false;
    }
  }

  function bootstrap() {
    console.info(`[AI Center Radar] Iniciado v${CONFIG.version}`);
    installRenameModalObserver();
    try {
      mountUI();
    } catch (err) {
      console.error("[AI Center Radar] Erro inicial ao montar UI:", err);
    }

    checkBridgeHealth().then((ok) => {
      if (ok) {
        setTimeout(() => syncSidebarNow(false), 900);
        setTimeout(() => syncActiveChatTurns(false, false), 1400);
        setTimeout(() => checkPendingHandoffsFromBridge().catch(() => {}), 1800);
      }
    });

    setInterval(() => {
      tick().catch((err) => console.error("[AI Center Radar] tick:", err));
    }, CONFIG.pollIntervalMs);

    document.addEventListener("visibilitychange", () => {
      if (!document.hidden && !state.isImporting) {
        checkBridgeHealth().then((ok) => {
          if (ok) tick().catch(() => {});
        });
      }
    });
  }

  function detectActivePlatform() {
    const h = (location.hostname || "").toLowerCase();
    if (h === "gemini.google.com" || h.endsWith(".gemini.google.com")) return "gemini";
    if (h === "chatgpt.com" || h.endsWith(".chatgpt.com") || h === "chat.openai.com") return "chatgpt";
    if (h === "claude.ai" || h.endsWith(".claude.ai")) return "claude";
    return "gemini";
  }

  function bootstrapMultiPlatformRadar(platName) {
    const platLabel = platName === "chatgpt" ? "ChatGPT" : "Claude";
    console.info(`[AI Center Radar] Modo Multi-Plataforma (${platLabel}) v${CONFIG.version}`);

    const mp = {
      bridgeOk: null,
      lastHealthCheckAt: 0,
      globalStats: { threads: 0, pinnedThreads: 0, turns: 0, checkpoints: 0 },
      currentChatId: null,
      currentTracked: false,
      currentCheckedBridge: false,
      currentTitle: "",
      currentThread: null,
      sentTurnKeysByChat: new Map(),
      lastSyncedDomProbe: "",
      isSyncing: false,
      tickBusy: false,
      panelOpen: false,
      statusNote: `Ponte local pronta (${platLabel} · captura manual ou seguida)`,
      domTurns: 0,
    };

    function getExtId() {
      const p = location.pathname || "";
      if (platName === "chatgpt") {
        const m = p.match(/^\/(?:g\/[^/]+\/)?c\/([a-zA-Z0-9_-]{6,})/);
        return m ? m[1] : null;
      }
      if (platName === "claude") {
        const m = p.match(/^\/chat\/([a-zA-Z0-9_-]{6,})/);
        return m ? m[1] : null;
      }
      return null;
    }

    function getCanonicalUrl(extId) {
      if (platName === "chatgpt") return `https://chatgpt.com/c/${extId}`;
      if (platName === "claude") return `https://claude.ai/chat/${extId}`;
      return location.href;
    }

    function isMpStreaming() {
      if (platName === "chatgpt") {
        const stopBtn = document.querySelector(
          "button[data-testid='stop-button'], button[aria-label*='Stop' i], button[aria-label*='Parar' i]"
        );
        return Boolean(stopBtn && stopBtn.offsetParent !== null);
      }
      const claudeStop = document.querySelector(
        "[data-is-streaming='true'], button[aria-label*='Stop' i], button[aria-label*='Parar' i]"
      );
      return Boolean(
        claudeStop &&
          (claudeStop.getAttribute("data-is-streaming") === "true" || claudeStop.offsetParent !== null)
      );
    }

    function queryMpTurnNodes() {
      if (platName === "chatgpt") {
        const direct = document.querySelectorAll(
          "[data-message-author-role='user'], [data-message-author-role='assistant']"
        );
        if (direct.length) return Array.from(direct);
        return Array.from(document.querySelectorAll("article[data-testid^='conversation-turn']"));
      }
      const sel =
        "[data-testid='user-message'], [data-testid='chat-message-content'], .font-user-message, .font-claude-response, .font-claude-message";
      return Array.from(document.querySelectorAll(sel)).filter(
        (n) => !(n.parentElement && n.parentElement.closest(sel))
      );
    }

    function quickMpProbe() {
      const nodes = queryMpTurnNodes();
      mp.domTurns = nodes.length;
      if (!nodes.length) return { count: 0, probe: "0" };
      const last = nodes[nodes.length - 1];
      const raw = last.textContent || "";
      const firstLen = (nodes[0].textContent || "").length;
      return {
        count: nodes.length,
        probe: `${nodes.length}|${firstLen}|${raw.length}|${quickFingerprint(raw.slice(-96))}`,
      };
    }

    function extractMpTurns() {
      const nodes = queryMpTurnNodes();
      const out = [];
      let seq = 0;
      for (const node of nodes) {
        let role = null;
        if (platName === "chatgpt") {
          const ar = (node.getAttribute("data-message-author-role") || "").toLowerCase();
          if (ar === "user") role = "user";
          else if (ar === "assistant") role = "model";
          else {
            const inner = node.querySelector("[data-message-author-role]");
            const ir = (inner?.getAttribute("data-message-author-role") || "").toLowerCase();
            role = ir === "user" ? "user" : ir === "assistant" ? "model" : null;
          }
        } else {
          const tid = (node.getAttribute("data-testid") || "").toLowerCase();
          const cls = String(node.className || "").toLowerCase();
          role = tid === "user-message" || cls.includes("font-user-message") ? "user" : "model";
        }
        if (!role) continue;
        const text = extractCleanText(node, true);
        if (!text) continue;
        out.push({ role, content: text, seq_hint: seq });
        seq += 1;
      }
      mp.domTurns = out.length;
      return out;
    }

    function detectMpTitle(turns) {
      if (mp.currentThread && isValidTitle(mp.currentThread.title)) return mp.currentThread.title;
      const rawDoc = (document.title || "")
        .replace(/\s*[-–|]\s*(?:ChatGPT|Claude|Anthropic|OpenAI)\s*$/i, "")
        .trim();
      if (rawDoc && !/^(?:chatgpt|claude|new chat|novo chat)$/i.test(rawDoc)) {
        return rawDoc.slice(0, 220);
      }
      const firstUser = turns.find((t) => t.role === "user" && t.content);
      if (firstUser) {
        const line = firstUser.content.split("\n")[0].trim();
        if (line) return line.slice(0, 72);
      }
      return `${platLabel} Chat`;
    }

    let mpRefs = null;
    function renderMpUI() {
      if (!mpRefs) return;
      mpRefs.panel.classList.toggle("open", mp.panelOpen);
      let dotCls = "dot";
      if (mp.isSyncing) dotCls += " busy";
      else if (mp.bridgeOk === true) dotCls += " ok";
      else if (mp.bridgeOk === false) dotCls += " err";
      mpRefs.dot.className = dotCls;

      if (mp.bridgeOk === false) {
        mpRefs.pillMeta.textContent = "Offline";
      } else if (mp.currentThread) {
        mpRefs.pillMeta.textContent = `${platLabel} · ${mp.currentThread.turns_count}t · ${fmtTokens(mp.currentThread.est_tokens)}`;
      } else if (mp.currentChatId) {
        mpRefs.pillMeta.textContent = `${platLabel} · ${mp.domTurns}t`;
      } else {
        mpRefs.pillMeta.textContent = platLabel;
      }

      if (mp.currentChatId) {
        const th = mp.currentThread;
        mpRefs.chatTitle.textContent = (th && th.title) || mp.currentTitle || mp.currentChatId;
        const health = (th && th.context_health) || "unknown";
        const labels = {
          green: "Leve",
          amber: "Médio",
          red: "Pesado",
          unknown: mp.currentTracked ? "Seguido" : "Não seguido",
        };
        mpRefs.healthBadge.className = `health ${health}`;
        mpRefs.healthBadge.textContent = labels[health] || "—";
        mpRefs.chatMetrics.textContent = th
          ? `${platLabel} · ${th.turns_count} turnos · ${fmtTokens(th.est_tokens)}`
          : `${mp.domTurns} turnos no DOM`;
        mpRefs.btnCapture.textContent = mp.currentTracked
          ? "Sincronizar turnos agora"
          : `Capturar e seguir chat (${platLabel})`;
      } else {
        mpRefs.chatTitle.textContent = `Abre uma conversa no ${platLabel}`;
        mpRefs.healthBadge.className = "health unknown";
        mpRefs.healthBadge.textContent = "Standby";
        mpRefs.chatMetrics.textContent = "Nenhum chat aberto";
        mpRefs.btnCapture.textContent = "Abre um chat primeiro";
      }

      const shown = mp.globalStats.pinnedThreads ?? mp.globalStats.threads ?? 0;
      mpRefs.globalStats.textContent = `${shown} chats · ${mp.globalStats.turns || 0} turnos`;
      mpRefs.statusLine.textContent = mp.statusNote;
    }

    function mountMpUI() {
      if (document.getElementById("aicenter-radar-host")) return;
      const host = el("div", {
        id: "aicenter-radar-host",
        style: "position:fixed;z-index:2147483000;pointer-events:none;inset:0;",
      });
      const shadow = host.attachShadow({ mode: "open" });
      const styleNode = document.createElement("style");
      styleNode.textContent = RADAR_CSS;
      shadow.appendChild(styleNode);

      const btnClose = el("button", { class: "close-btn", title: "Recolher", text: "✕" });
      const healthBadge = el("span", { class: "health unknown", text: "Standby" });
      const chatTitle = el("div", { class: "chat-name", text: `Nenhum chat aberto (${platLabel})` });
      const chatMetrics = el("span", { text: "0 turnos" });
      const globalStats = el("strong", {
        style: "font-size:11.5px;font-variant-numeric:tabular-nums;",
        text: "0 chats · 0 turnos",
      });
      const btnCapture = el("button", {
        class: "btn primary",
        text: `Capturar e seguir chat (${platLabel})`,
      });
      const btnOpenHub = el("button", { class: "btn", text: "Abrir All The Chats" });
      const statusLine = el("div", { class: "status-line", text: mp.statusNote });

      const panel = el("div", { class: "panel" }, [
        el("div", { class: "p-head" }, [
          el("div", { class: "p-title" }, [
            el("span", { text: `All The Chats · ${platLabel}` }),
            el("span", { class: "badge", text: `v${CONFIG.version}` }),
          ]),
          btnClose,
        ]),
        el("div", { class: "card" }, [
          el("div", { class: "row" }, [el("span", { class: "muted", text: "Chat atual" }), healthBadge]),
          chatTitle,
          el("div", { class: "row muted", style: "font-size:11px;" }, [
            chatMetrics,
            el("span", { text: platLabel }),
          ]),
        ]),
        el("div", { class: "card" }, [
          el("div", { class: "row" }, [el("span", { class: "muted", text: "Base local (FTS5)" }), globalStats]),
        ]),
        el("div", { class: "actions" }, [btnCapture, btnOpenHub]),
        statusLine,
      ]);

      const dot = el("span", { class: "dot" });
      const pillMeta = el("span", { class: "pill-meta", text: platLabel });
      const pill = el("button", { class: "pill", title: `AI Center · Radar ${platLabel} (arrasta para mover)` }, [
        dot,
        el("span", { text: "Radar" }),
        pillMeta,
      ]);
      const wrap = el("div", { class: "wrap" }, [pill, panel]);
      shadow.appendChild(wrap);
      (document.body || document.documentElement).appendChild(host);

      let initTop = 60;
      let initRight = 18;
      try {
        const savedPos = GM_getValue("radar_pos_v2", null);
        if (savedPos && typeof savedPos.top === "number" && typeof savedPos.right === "number") {
          initTop = savedPos.top;
          initRight = savedPos.right;
        }
      } catch (_e) {}
      applyWrapOrientation(wrap, initTop, initRight);

      let dragging = false;
      let moved = false;
      let startX = 0;
      let startY = 0;
      let startTop = initTop;
      let startRight = initRight;

      pill.addEventListener("pointerdown", (ev) => {
        if (ev.button !== 0) return;
        dragging = true;
        moved = false;
        startX = ev.clientX;
        startY = ev.clientY;
        startTop = parseFloat(wrap.style.top) || 60;
        startRight = parseFloat(wrap.style.right) || 18;
        pill.setPointerCapture(ev.pointerId);
      });
      pill.addEventListener("pointermove", (ev) => {
        if (!dragging) return;
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        if (Math.abs(dx) > 5 || Math.abs(dy) > 5) moved = true;
        if (!moved) return;
        applyWrapOrientation(wrap, startTop + dy, startRight - dx);
      });
      pill.addEventListener("pointerup", (ev) => {
        if (!dragging) return;
        dragging = false;
        try { pill.releasePointerCapture(ev.pointerId); } catch (_e) {}
        if (moved) {
          try {
            GM_setValue("radar_pos_v2", {
              top: parseFloat(wrap.style.top) || 60,
              right: parseFloat(wrap.style.right) || 18,
            });
          } catch (_e) {}
        } else {
          mp.panelOpen = !mp.panelOpen;
          if (mp.panelOpen) checkMpHealth();
          renderMpUI();
        }
      });

      btnClose.addEventListener("click", () => {
        mp.panelOpen = false;
        renderMpUI();
      });
      btnCapture.addEventListener("click", () => syncMpTurns(true));
      btnOpenHub.addEventListener("click", () => {
        window.open(CONFIG.aiCenterUrl, "_blank", "noopener");
      });

      mpRefs = { panel, dot, pillMeta, healthBadge, chatTitle, chatMetrics, globalStats, btnCapture, statusLine };
      renderMpUI();
    }

    async function checkMpHealth() {
      mp.lastHealthCheckAt = Date.now();
      try {
        const res = await bridgeRequest("GET", "/api/chats/health?ollama=0", null, 3000);
        mp.bridgeOk = Boolean(res && res.ok);
        if (res && res.stats) mp.globalStats = res.stats;
      } catch (_e) {
        mp.bridgeOk = false;
        mp.statusNote = "Ponte local offline (porta 8090)";
      }
      renderMpUI();
      return mp.bridgeOk;
    }

    async function checkMpTracked(extId) {
      try {
        const det = await bridgeRequest(
          "GET",
          `/api/chats/detail?id=${encodeURIComponent(`${platName}:${extId}`)}&limit=1`,
          null,
          2500
        );
        if (det && det.ok && det.thread) {
          mp.currentThread = det.thread;
          return true;
        }
      } catch (_e) {}
      return false;
    }

    async function syncMpTurns(forceCapture = false) {
      const extId = getExtId();
      if (!extId) {
        mp.currentChatId = null;
        mp.currentTracked = false;
        mp.currentCheckedBridge = false;
        mp.currentThread = null;
        renderMpUI();
        return;
      }
      if (extId !== mp.currentChatId) {
        mp.currentChatId = extId;
        mp.currentTracked = false;
        mp.currentCheckedBridge = false;
        mp.currentThread = null;
        mp.lastSyncedDomProbe = "";
      }
      if (!mp.currentCheckedBridge && mp.bridgeOk) {
        mp.currentCheckedBridge = true;
        mp.currentTracked = await checkMpTracked(extId);
      }
      const probe = quickMpProbe();
      if (!probe.count) {
        if (forceCapture) mp.statusNote = "Nenhum turno visível na página.";
        renderMpUI();
        return;
      }
      if (!forceCapture && !mp.currentTracked) {
        renderMpUI();
        return;
      }
      if (!forceCapture && isMpStreaming()) {
        mp.lastSyncedDomProbe = "";
        mp.statusNote = `${platLabel} a gerar resposta…`;
        renderMpUI();
        return;
      }
      if (!forceCapture && probe.probe === mp.lastSyncedDomProbe) return;

      const turns = extractMpTurns();
      if (!turns.length) {
        renderMpUI();
        return;
      }
      const title = detectMpTitle(turns);
      mp.currentTitle = title;

      let sentSet = mp.sentTurnKeysByChat.get(extId);
      if (!sentSet) {
        sentSet = new Set();
        mp.sentTurnKeysByChat.set(extId, sentSet);
      }
      const pending = [];
      for (const t of turns) {
        const key = quickFingerprint(`${t.role}|${t.content.replace(/\s+/g, " ").trim()}`);
        if (forceCapture || !sentSet.has(key)) pending.push({ turn: t, key });
      }
      if (!pending.length) {
        mp.lastSyncedDomProbe = probe.probe;
        renderMpUI();
        return;
      }

      try {
        mp.isSyncing = true;
        renderMpUI();
        const res = await bridgeRequest(
          "POST",
          "/api/chats/ingest-turns",
          {
            platform: platName,
            external_id: extId,
            title,
            url: getCanonicalUrl(extId),
            pinned_in_gemini: true,
            is_complete_history: forceCapture,
            turns: pending.map((p) => p.turn),
          },
          15000
        );
        for (const p of pending) sentSet.add(p.key);
        mp.currentTracked = true;
        mp.lastSyncedDomProbe = probe.probe;
        mp.bridgeOk = true;
        if (res && res.thread) mp.currentThread = res.thread;
        mp.statusNote =
          res && res.inserted > 0
            ? `Capturados +${res.inserted} turno(s) (${res.thread.turns_count} total · ${platLabel})`
            : `Sincronizado com All The Chats (${platLabel})`;
        await checkMpHealth();
      } catch (err) {
        mp.bridgeOk = false;
        mp.statusNote = err.message;
      } finally {
        mp.isSyncing = false;
        renderMpUI();
      }
    }

    async function mpTick() {
      if (document.hidden || mp.tickBusy) return;
      mp.tickBusy = true;
      try {
        if (!document.getElementById("aicenter-radar-host")) mountMpUI();
        if (
          mp.bridgeOk === null ||
          (mp.bridgeOk === false && Date.now() - mp.lastHealthCheckAt >= CONFIG.offlineRetryMs)
        ) {
          await checkMpHealth();
        }
        if (mp.bridgeOk === false) return;
        if (Date.now() - mp.lastHealthCheckAt >= 12000) await checkMpHealth();
        await syncMpTurns(false);
      } finally {
        mp.tickBusy = false;
      }
    }

    mountMpUI();
    checkMpHealth().then((ok) => {
      if (ok) setTimeout(() => syncMpTurns(false), 1200);
    });
    setInterval(() => mpTick().catch(() => {}), CONFIG.pollIntervalMs);
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) checkMpHealth().then((ok) => ok && mpTick().catch(() => {}));
    });
  }

  const ACTIVE_PLATFORM = detectActivePlatform();
  if (ACTIVE_PLATFORM === "gemini") {
    bootstrap();
  } else {
    bootstrapMultiPlatformRadar(ACTIVE_PLATFORM);
  }
})();
