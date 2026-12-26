/**
 * AI Center v8.2 — Ícones Vetoriais de Marcas & Laboratórios de IA (js/providerIcons.js)
 * Garante 100% de cobertura visual com alto contraste em AMOLED (incluindo OpenAI, Qwen, Kimi,
 * GLM/Z.ai, Meta, Mistral, MiniMax, Tencent, Xiaomi, NVIDIA, Hugging Face, Ollama, llama.cpp e YouTube).
 */

import { escapeHtml, sanitizeCssColor } from "./utils.js";

export const PROVIDER_CATALOG = {
  openai: {
    name: "OpenAI",
    color: "#10a37f",
    svg: `<svg viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3.2a4.4 4.4 0 0 1 4.1 2.8 4.4 4.4 0 0 1 3.7 6.3 4.4 4.4 0 0 1-1.9 6.2 4.4 4.4 0 0 1-5.9 2.3 4.4 4.4 0 0 1-4.1-2.8 4.4 4.4 0 0 1-3.7-6.3 4.4 4.4 0 0 1 1.9-6.2A4.4 4.4 0 0 1 12 3.2Z"/><circle cx="12" cy="12" r="2.6"/></svg>`,
  },
  anthropic: {
    name: "Anthropic",
    color: "#d97757",
    logo: "assets/logos/claude.png",
    svg: `<svg viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="2" stroke-linecap="round"><path d="M12 3v18M3 12h18M5.6 5.6l12.8 12.8M18.4 5.6 5.6 18.4"/></svg>`,
  },
  google: {
    name: "Google",
    color: "#4285f4",
    logo: "assets/logos/gemini.png",
    svg: `<svg viewBox="0 0 24 24" fill="#60a5fa"><path d="M12 2.5C12.9 8.1 15.9 11.1 21.5 12c-5.6.9-8.6 3.9-9.5 9.5-.9-5.6-3.9-8.6-9.5-9.5 5.6-.9 8.6-3.9 9.5-9.5Z"/></svg>`,
  },
  deepseek: {
    name: "DeepSeek",
    color: "#4d6bfe",
    logo: "assets/logos/deepseek.png",
    svg: `<svg viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 13c2-5 7-7 13-6 2 .3 3 2 3 4 0 4-4 7-10 7-4 0-6-2-6-5Z"/><path d="M4 13c-1-1-1.5-2.8-1-4.2 1.2.4 2.4 1.2 3 2.2"/><circle cx="15.5" cy="10.5" r="1" fill="#ffffff"/></svg>`,
  },
  xai: {
    name: "xAI",
    color: "#e2e8f0",
    svg: `<svg viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="2.1" stroke-linecap="round"><path d="M5 19 19 5"/><path d="M14.5 5H19v4.5"/><path d="M6.2 7.2a7 7 0 1 0 10.6 9.1"/></svg>`,
  },
  meta: {
    name: "Meta",
    color: "#0668e1",
    svg: `<svg viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 14.5c0-3.2 2-6 4.2-6 1.9 0 3.2 1.7 4.3 3.5 1.1-1.8 2.4-3.5 4.3-3.5 2.2 0 4.2 2.8 4.2 6 0 2.1-1.2 3.5-3 3.5-1.9 0-3.2-1.8-5.5-5.3C9.7 16.2 8.4 18 6.5 18c-1.8 0-3-1.4-3-3.5Z"/></svg>`,
  },
  mistralai: {
    name: "Mistral AI",
    color: "#f97316",
    svg: `<svg viewBox="0 0 24 24" fill="none"><rect x="3" y="5" width="3.5" height="3.5" fill="#fde047"/><rect x="17.5" y="5" width="3.5" height="3.5" fill="#fde047"/><rect x="3" y="8.5" width="7" height="3.5" fill="#fb923c"/><rect x="14" y="8.5" width="7" height="3.5" fill="#fb923c"/><rect x="3" y="12" width="18" height="3.5" fill="#f97316"/><rect x="3" y="15.5" width="3.5" height="3.5" fill="#ea580c"/><rect x="10.2" y="15.5" width="3.6" height="3.5" fill="#ea580c"/><rect x="17.5" y="15.5" width="3.5" height="3.5" fill="#ea580c"/></svg>`,
  },
  qwen: {
    name: "Qwen",
    color: "#7c3aed",
    svg: `<svg viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12,3 19.5,7.4 19.5,16.6 12,21 4.5,16.6 4.5,7.4"/><circle cx="12" cy="11.5" r="3"/><path d="m14.2 13.8 3 3"/></svg>`,
  },
  moonshotai: {
    name: "Moonshot AI",
    color: "#06b6d4",
    svg: `<svg viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18.5 14.5A7.5 7.5 0 0 1 9.5 5.5a7.5 7.5 0 1 0 9 9Z"/><path d="M16 5l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8.8-2Z" fill="#ffffff" stroke="none"/></svg>`,
  },
  "z-ai": {
    name: "Z.ai",
    color: "#22c55e",
    svg: `<svg viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M6 6h12L6 18h12"/><circle cx="18.5" cy="18" r="1.2" fill="#4ade80" stroke="none"/></svg>`,
  },
  minimax: {
    name: "MiniMax",
    color: "#ec4899",
    svg: `<svg viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 17V7l4.2 6L12 8.5 15.8 13 20 7v10"/></svg>`,
  },
  xiaomi: {
    name: "Xiaomi",
    color: "#ff6900",
    svg: `<svg viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M5 17V8.5C5 7.7 5.7 7 6.5 7h6c1.4 0 2.5 1.1 2.5 2.5V17"/><path d="M10 17v-5"/><path d="M19 7v10"/></svg>`,
  },
  tencent: {
    name: "Tencent",
    color: "#38bdf8",
    svg: `<svg viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M5 7h14"/><path d="M12 7v11"/><ellipse cx="12" cy="13" rx="8" ry="3.4" stroke-opacity="0.7"/></svg>`,
  },
  "prime-intellect": {
    name: "Prime Intellect",
    color: "#a855f7",
    svg: `<svg viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 19V5h6a4 4 0 0 1 0 8H7"/><circle cx="17.5" cy="17.5" r="2"/></svg>`,
  },
  nvidia: {
    name: "NVIDIA",
    color: "#76b900",
    svg: `<svg viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="1.95" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12c3.2-4.6 7.4-6.2 12-5.2 2.8.6 5 2.4 6 5.2-2.4 4.2-6.6 6-11.4 5.2C6.8 16.7 4.4 14.8 3 12Z"/><circle cx="12.2" cy="12" r="2.7"/></svg>`,
  },
  huggingface: {
    name: "Hugging Face",
    color: "#f59e0b",
    svg: `<svg viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8"/><circle cx="9.2" cy="10.2" r="1" fill="#ffffff"/><circle cx="14.8" cy="10.2" r="1" fill="#ffffff"/><path d="M8.8 14.2c1 1.4 2.1 2 3.2 2s2.2-.6 3.2-2"/></svg>`,
  },
  ollama: {
    name: "Ollama",
    color: "#94a3b8",
    svg: `<svg viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M8 9V5.5c0-1 1.2-1.4 1.8-.6L11 6.8h2l1.2-1.9c.6-.8 1.8-.4 1.8.6V9a5.5 5.5 0 0 1 1.5 3.8V16a3 3 0 0 1-3 3h-5a3 3 0 0 1-3-3v-3.2A5.5 5.5 0 0 1 8 9Z"/><circle cx="10" cy="12" r="0.9" fill="#ffffff"/><circle cx="14" cy="12" r="0.9" fill="#ffffff"/></svg>`,
  },
  llamacpp: {
    name: "llama.cpp",
    color: "#22c55e",
    svg: `<svg viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="5 8 10 12 5 16"/><line x1="12" y1="16" x2="19" y2="16"/></svg>`,
  },
  zed: {
    name: "Zed",
    color: "#38bdf8",
    logo: "assets/logos/zed.png",
    svg: `<svg viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M5 6h14L5 18h14"/></svg>`,
  },
  youtube: {
    name: "YouTube",
    color: "#ef4444",
    svg: `<svg viewBox="0 0 24 24" fill="#ffffff"><polygon points="9.5,7.5 17.5,12 9.5,16.5"/></svg>`,
  },
  hackernews: {
    name: "Hacker News",
    color: "#ff6600",
    svg: `<svg viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M7 5l5 7 5-7"/><path d="M12 12v7"/></svg>`,
  },
  other: {
    name: "AI",
    color: "#64748b",
    svg: `<svg viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="m12 3 1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3Z"/></svg>`,
  },
};

const BRAND_MATCHERS = [
  ["openai", /\b(?:openai|chatgpt|gpt-?\d|gpt-?ada|codex|sora|o3|o4)\b/i],
  ["anthropic", /\b(?:anthropic|claude)\b/i],
  ["google", /\b(?:google|deepmind|gemini|gemma)\b/i],
  ["deepseek", /\bdeepseek\b/i],
  ["xai", /\b(?:xai|x\.ai|grok)\b/i],
  ["meta", /\b(?:meta(?:\s+ai)?|llama\s*\d|muse\s+(?:wonder|glimmer|spark))\b/i],
  ["mistralai", /\b(?:mistral|mixtral|codestral|devstral|magistral)\b/i],
  ["qwen", /\b(?:qwen|alibaba|qwq)\b/i],
  ["moonshotai", /\b(?:moonshot|kimi)\b/i],
  ["z-ai", /\b(?:z\.ai|z-ai|zhipu|glm-?\d)\b/i],
  ["minimax", /\bminimax\b/i],
  ["xiaomi", /\b(?:xiaomi|mimo)\b/i],
  ["tencent", /\b(?:tencent|hunyuan|hy4)\b/i],
  ["prime-intellect", /\b(?:prime\s*intellect|intellect-?\d)\b/i],
  ["nvidia", /\b(?:nvidia|jensen\s+huang|cuda|blackwell|rubin)\b/i],
  ["huggingface", /\bhugging\s*face\b/i],
  ["ollama", /\bollama\b/i],
  ["llamacpp", /\b(?:llama\.cpp|ggml|gguf)\b/i],
  ["zed", /\bzed\b/i],
];

export function resolveBrandKey(rawKey, fallbackText = "") {
  const s = String(rawKey || "").trim().toLowerCase();
  if (s && PROVIDER_CATALOG[s]) return s;
  const hay = `${s} ${fallbackText || ""}`.trim();
  for (const [key, re] of BRAND_MATCHERS) {
    if (re.test(hay)) return key;
  }
  if (s.includes("hacker news") || s === "community") return "hackernews";
  return "other";
}

export function getBrandMeta(rawKey, fallbackText = "") {
  const key = resolveBrandKey(rawKey, fallbackText);
  return { key, ...(PROVIDER_CATALOG[key] || PROVIDER_CATALOG.other) };
}

export function extractPrimaryBrandFromNews(item) {
  if (!item || typeof item !== "object") return getBrandMeta("other");
  if (item.meta?.provider && PROVIDER_CATALOG[item.meta.provider]) {
    return getBrandMeta(item.meta.provider);
  }
  const comp = String(item.company || "").trim();
  if (comp && comp.toLowerCase() !== "community") {
    const byComp = resolveBrandKey(comp);
    if (byComp !== "other") return getBrandMeta(byComp);
  }
  for (const ent of item.entities || []) {
    const k = resolveBrandKey(ent);
    if (k !== "other") return getBrandMeta(k);
  }
  const byTitle = resolveBrandKey("", `${item.title || ""} ${item.summary || ""}`);
  if (byTitle !== "other") return getBrandMeta(byTitle);
  if (item.source_id === "hacker_news") return getBrandMeta("hackernews");
  return getBrandMeta("other");
}

/**
 * Renderiza um badge de marca com contraste impecável em fundo AMOLED.
 * - Usa PNG local quando já é luminoso (gemini, claude, deepseek, zed).
 * - Usa SVG vetorial nítido com fundo de cor da marca para todos os restantes (OpenAI, Qwen, Kimi, Z.ai, Meta, Mistral, NVIDIA, etc.).
 */
export function renderBrandMark(input, { size = 20, pill = true } = {}) {
  const meta =
    typeof input === "string"
      ? getBrandMeta(input)
      : getBrandMeta(input?.provider || input?.company || "", input?.name || input?.title || "");

  const color = sanitizeCssColor(input?.color || meta.color, "#64748b");
  const radius = Math.max(5, Math.round(size * 0.28));

  // Usar PNG local apenas nos que têm alto contraste em escuro (não usar chatgpt.png preto nem grok.png escuro)
  const safePng =
    meta.logo && !meta.logo.includes("chatgpt.png") && !meta.logo.includes("grok.png")
      ? meta.logo
      : null;

  if (safePng) {
    return `<span class="intel-brand-badge${pill ? "" : " is-bare"}" style="--brand-col:${color};width:${size}px;height:${size}px;border-radius:${radius}px" title="${escapeHtml(meta.name)}"><img src="${escapeHtml(safePng)}" alt="" width="${Math.round(size * 0.74)}" height="${Math.round(size * 0.74)}" loading="lazy" /></span>`;
  }

  return `<span class="intel-brand-badge is-svg${pill ? "" : " is-bare"}" style="--brand-col:${color};width:${size}px;height:${size}px;border-radius:${radius}px" title="${escapeHtml(meta.name)}">${meta.svg}</span>`;
}
