/**
 * AI Center v8.5 — Ícones Oficiais de Marcas & Laboratórios de IA (js/providerIcons.js)
 * - Logotipos oficiais locais (assets/logos/*.png e assets/providers/*.svg, origem: Lobe Icons MIT)
 *   para marcas coloridas e PNGs de alto contraste.
 * - SVGs vetoriais oficiais em currentColor (Lobe Icons MIT / Simple Icons) para marcas monocromáticas
 *   (OpenAI, Qwen, Grok/xAI, Kimi, Z.ai, Ollama, Xiaomi, YouTube, Hacker News).
 * - Sanitiza cores CSS via sanitizeCssColor().
 */

import { escapeHtml, sanitizeCssColor } from "./utils.js";

export const PROVIDER_CATALOG = {
  openai: {
    name: "OpenAI",
    color: "#10a37f",
    svg: `<svg viewBox="0 0 24 24" fill="currentColor" fill-rule="evenodd" aria-hidden="true"><path d="M9.205 8.658v-2.26c0-.19.072-.333.238-.428l4.543-2.616c.619-.357 1.356-.523 2.117-.523 2.854 0 4.662 2.212 4.662 4.566 0 .167 0 .357-.024.547l-4.71-2.759a.797.797 0 00-.856 0l-5.97 3.473zm10.609 8.8V12.06c0-.333-.143-.57-.429-.737l-5.97-3.473 1.95-1.118a.433.433 0 01.476 0l4.543 2.617c1.309.76 2.189 2.378 2.189 3.948 0 1.808-1.07 3.473-2.76 4.163zM7.802 12.703l-1.95-1.142c-.167-.095-.239-.238-.239-.428V5.899c0-2.545 1.95-4.472 4.591-4.472 1 0 1.927.333 2.712.928L8.23 5.067c-.285.166-.428.404-.428.737v6.898zM12 15.128l-2.795-1.57v-3.33L12 8.658l2.795 1.57v3.33L12 15.128zm1.796 7.23c-1 0-1.927-.332-2.712-.927l4.686-2.712c.285-.166.428-.404.428-.737v-6.898l1.974 1.142c.167.095.238.238.238.428v5.233c0 2.545-1.974 4.472-4.614 4.472zm-5.637-5.303l-4.544-2.617c-1.308-.761-2.188-2.378-2.188-3.948A4.482 4.482 0 014.21 6.327v5.423c0 .333.143.571.428.738l5.947 3.449-1.95 1.118a.432.432 0 01-.476 0zm-.262 3.9c-2.688 0-4.662-2.021-4.662-4.519 0-.19.024-.38.047-.57l4.686 2.71c.286.167.571.167.856 0l5.97-3.448v2.26c0 .19-.07.333-.237.428l-4.543 2.616c-.619.357-1.356.523-2.117.523zm5.899 2.83a5.947 5.947 0 005.827-4.756C22.287 18.339 24 15.84 24 13.296c0-1.665-.713-3.282-1.998-4.448.119-.5.19-.999.19-1.498 0-3.401-2.759-5.947-5.946-5.947-.642 0-1.26.095-1.88.31A5.962 5.962 0 0010.205 0a5.947 5.947 0 00-5.827 4.757C1.713 5.447 0 7.945 0 10.49c0 1.666.713 3.283 1.998 4.448-.119.5-.19 1-.19 1.499 0 3.401 2.759 5.946 5.946 5.946.642 0 1.26-.095 1.88-.309a5.96 5.96 0 004.162 1.713z"></path></svg>`,
  },
  anthropic: {
    name: "Anthropic",
    color: "#d97757",
    logo: "assets/logos/claude.png",
    svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 3v18M3 12h18M5.6 5.6l12.8 12.8M18.4 5.6 5.6 18.4"/></svg>`,
  },
  google: {
    name: "Google",
    color: "#4285f4",
    logo: "assets/logos/gemini.png",
    svg: `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2.5C12.9 8.1 15.9 11.1 21.5 12c-5.6.9-8.6 3.9-9.5 9.5-.9-5.6-3.9-8.6-9.5-9.5 5.6-.9 8.6-3.9 9.5-9.5Z"/></svg>`,
  },
  deepseek: {
    name: "DeepSeek",
    color: "#4d6bfe",
    logo: "assets/logos/deepseek.png",
    svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 13c2-5 7-7 13-6 2 .3 3 2 3 4 0 4-4 7-10 7-4 0-6-2-6-5Z"/><path d="M4 13c-1-1-1.5-2.8-1-4.2 1.2.4 2.4 1.2 3 2.2"/><circle cx="15.5" cy="10.5" r="1" fill="currentColor"/></svg>`,
  },
  xai: {
    name: "xAI",
    color: "#475569",
    svg: `<svg viewBox="0 0 24 24" fill="currentColor" fill-rule="evenodd" aria-hidden="true"><path d="M9.27 15.29l7.978-5.897c.391-.29.95-.177 1.137.272.98 2.369.542 5.215-1.41 7.169-1.951 1.954-4.667 2.382-7.149 1.406l-2.711 1.257c3.889 2.661 8.611 2.003 11.562-.953 2.341-2.344 3.066-5.539 2.388-8.42l.006.007c-.983-4.232.242-5.924 2.75-9.383.06-.082.12-.164.179-.248l-3.301 3.305v-.01L9.267 15.292M7.623 16.723c-2.792-2.67-2.31-6.801.071-9.184 1.761-1.763 4.647-2.483 7.166-1.425l2.705-1.25a7.808 7.808 0 00-1.829-1A8.975 8.975 0 005.984 5.83c-2.533 2.536-3.33 6.436-1.962 9.764 1.022 2.487-.653 4.246-2.34 6.022-.599.63-1.199 1.259-1.682 1.925l7.62-6.815"></path></svg>`,
  },
  meta: {
    name: "Meta",
    color: "#0668e1",
    logo: "assets/providers/meta.svg",
    svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 14.5c0-3.2 2-6 4.2-6 1.9 0 3.2 1.7 4.3 3.5 1.1-1.8 2.4-3.5 4.3-3.5 2.2 0 4.2 2.8 4.2 6 0 2.1-1.2 3.5-3 3.5-1.9 0-3.2-1.8-5.5-5.3C9.7 16.2 8.4 18 6.5 18c-1.8 0-3-1.4-3-3.5Z"/></svg>`,
  },
  mistralai: {
    name: "Mistral AI",
    color: "#f97316",
    logo: "assets/providers/mistralai.svg",
    svg: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="3" y="5" width="3.5" height="3.5" fill="#eab308"/><rect x="17.5" y="5" width="3.5" height="3.5" fill="#eab308"/><rect x="3" y="8.5" width="7" height="3.5" fill="#fb923c"/><rect x="14" y="8.5" width="7" height="3.5" fill="#fb923c"/><rect x="3" y="12" width="18" height="3.5" fill="#f97316"/><rect x="3" y="15.5" width="3.5" height="3.5" fill="#ea580c"/><rect x="10.2" y="15.5" width="3.6" height="3.5" fill="#ea580c"/><rect x="17.5" y="15.5" width="3.5" height="3.5" fill="#ea580c"/></svg>`,
  },
  qwen: {
    name: "Qwen",
    color: "#615ced",
    svg: `<svg viewBox="0 0 24 24" fill="currentColor" fill-rule="evenodd" aria-hidden="true"><path d="M19.713 2.825h-5.907c0-.251-.066-.503-.196-.728L12.819.728A1.46 1.46 0 0 0 11.559 0h-1.58c-.52 0-1 .275-1.26.728l-2.42 4.19a1.45 1.45 0 0 0 0 1.453l.791 1.37c.26.448.74.727 1.26.727h11.36c.52 0 1-.275 1.26-.728l.79-1.37a1.45 1.45 0 0 0 0-1.451l-.79-1.37a1.46 1.46 0 0 0-1.26-.728zM.195 9.905l2.951 5.115a1.46 1.46 0 0 0-.531.531l-.791 1.37a1.45 1.45 0 0 0 0 1.452l.79 1.37c.26.448.74.727 1.26.727h4.84c.52 0 1-.275 1.26-.728l.79-1.37a1.45 1.45 0 0 0 0-1.451L5.086 7.083a1.46 1.46 0 0 0-1.26-.728h-1.58c-.52 0-1 .276-1.26.728l-.79 1.37a1.45 1.45 0 0 0 0 1.452m15.888 13.367 2.951-5.115c.217.125.469.196.728.196h1.582c.52 0 1-.275 1.26-.728l.79-1.37a1.45 1.45 0 0 0 0-1.451l-2.42-4.191a1.46 1.46 0 0 0-1.259-.728h-1.582c-.52 0-1 .276-1.259.728l-5.678 9.838a1.45 1.45 0 0 0 0 1.452l.79 1.37c.26.448.74.727 1.26.727h1.582c.52 0 1-.275 1.26-.728z"></path></svg>`,
  },
  moonshotai: {
    name: "Moonshot AI",
    color: "#0891b2",
    svg: `<svg viewBox="0 0 24 24" fill="currentColor" fill-rule="evenodd" aria-hidden="true"><path d="M21.846 0a1.923 1.923 0 110 3.846H20.15a.226.226 0 01-.227-.226V1.923C19.923.861 20.784 0 21.846 0z"></path><path d="M11.065 11.199l7.257-7.2c.137-.136.06-.41-.116-.41H14.3a.164.164 0 00-.117.051l-7.82 7.756c-.122.12-.302.013-.302-.179V3.82c0-.127-.083-.23-.185-.23H3.186c-.103 0-.186.103-.186.23V19.77c0 .128.083.23.186.23h2.69c.103 0 .186-.102.186-.23v-3.25c0-.069.025-.135.069-.178l2.424-2.406a.158.158 0 01.205-.023l6.484 4.772a7.677 7.677 0 003.453 1.283c.108.012.2-.095.2-.23v-3.06c0-.117-.07-.212-.164-.227a5.028 5.028 0 01-2.027-.807l-5.613-4.064c-.117-.078-.132-.279-.028-.381z"></path></svg>`,
  },
  "z-ai": {
    name: "Z.ai",
    color: "#16a34a",
    svg: `<svg viewBox="0 0 24 24" fill="currentColor" fill-rule="evenodd" aria-hidden="true"><path d="M12.105 2L9.927 4.953H.653L2.83 2h9.276zM23.254 19.048L21.078 22h-9.242l2.174-2.952h9.244zM24 2L9.264 22H0L14.736 2H24z"></path></svg>`,
  },
  minimax: {
    name: "MiniMax",
    color: "#db2777",
    logo: "assets/providers/minimax.svg",
    svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 17V7l4.2 6L12 8.5 15.8 13 20 7v10"/></svg>`,
  },
  xiaomi: {
    name: "Xiaomi",
    color: "#ea580c",
    svg: `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 0C8.016 0 4.756.255 2.493 2.516.23 4.776 0 8.033 0 12.012c0 3.98.23 7.235 2.494 9.497C4.757 23.77 8.017 24 12 24c3.983 0 7.243-.23 9.506-2.491C23.77 19.247 24 15.99 24 12.012c0-3.984-.233-7.243-2.502-9.504C19.234.252 15.978 0 12 0zM4.906 7.405h5.624c1.47 0 3.007.068 3.764.827.746.746.827 2.233.83 3.676v4.54a.15.15 0 0 1-.152.147h-1.947a.15.15 0 0 1-.152-.148V11.83c-.002-.806-.048-1.634-.464-2.051-.358-.36-1.026-.441-1.72-.458H7.158a.15.15 0 0 0-.151.147v6.98a.15.15 0 0 1-.152.148H4.906a.15.15 0 0 1-.15-.148V7.554a.15.15 0 0 1 .15-.149zm12.131 0h1.949a.15.15 0 0 1 .15.15v8.892a.15.15 0 0 1-.15.148h-1.949a.15.15 0 0 1-.151-.148V7.554a.15.15 0 0 1 .151-.149zM8.92 10.948h2.046c.083 0 .15.066.15.147v5.352a.15.15 0 0 1-.15.148H8.92a.15.15 0 0 1-.152-.148v-5.352a.15.15 0 0 1 .152-.147Z"/></svg>`,
  },
  tencent: {
    name: "Tencent",
    color: "#0284c7",
    logo: "assets/providers/tencent.svg",
    svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 7h14"/><path d="M12 7v11"/><ellipse cx="12" cy="13" rx="8" ry="3.4" stroke-opacity="0.7"/></svg>`,
  },
  "prime-intellect": {
    name: "Prime Intellect",
    color: "#9333ea",
    svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 19V5h6a4 4 0 0 1 0 8H7"/><circle cx="17.5" cy="17.5" r="2"/></svg>`,
  },
  nvidia: {
    name: "NVIDIA",
    color: "#65a30d",
    logo: "assets/providers/nvidia.svg",
    svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.95" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12c3.2-4.6 7.4-6.2 12-5.2 2.8.6 5 2.4 6 5.2-2.4 4.2-6.6 6-11.4 5.2C6.8 16.7 4.4 14.8 3 12Z"/><circle cx="12.2" cy="12" r="2.7"/></svg>`,
  },
  huggingface: {
    name: "Hugging Face",
    color: "#d97706",
    logo: "assets/providers/huggingface.svg",
    svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8"/><circle cx="9.2" cy="10.2" r="1" fill="currentColor"/><circle cx="14.8" cy="10.2" r="1" fill="currentColor"/><path d="M8.8 14.2c1 1.4 2.1 2 3.2 2s2.2-.6 3.2-2"/></svg>`,
  },
  ollama: {
    name: "Ollama",
    color: "#64748b",
    svg: `<svg viewBox="0 0 24 24" fill="currentColor" fill-rule="evenodd" aria-hidden="true"><path d="M7.905 1.09c.216.085.411.225.588.41.295.306.544.744.734 1.263.191.522.315 1.1.362 1.68a5.054 5.054 0 012.049-.636l.051-.004c.87-.07 1.73.087 2.48.474.101.053.2.11.297.17.05-.569.172-1.134.36-1.644.19-.52.439-.957.733-1.264a1.67 1.67 0 01.589-.41c.257-.1.53-.118.796-.042.401.114.745.368 1.016.737.248.337.434.769.561 1.287.23.934.27 2.163.115 3.645l.053.04.026.019c.757.576 1.284 1.397 1.563 2.35.435 1.487.216 3.155-.534 4.088l-.018.021.002.003c.417.762.67 1.567.724 2.4l.002.03c.064 1.065-.2 2.137-.814 3.19l-.007.01.01.024c.472 1.157.62 2.322.438 3.486l-.006.039a.651.651 0 01-.747.536.648.648 0 01-.54-.742c.167-1.033.01-2.069-.48-3.123a.643.643 0 01.04-.617l.004-.006c.604-.924.854-1.83.8-2.72-.046-.779-.325-1.544-.8-2.273a.644.644 0 01.18-.886l.009-.006c.243-.159.467-.565.58-1.12a4.229 4.229 0 00-.095-1.974c-.205-.7-.58-1.284-1.105-1.683-.595-.454-1.383-.673-2.38-.61a.653.653 0 01-.632-.371c-.314-.665-.772-1.141-1.343-1.436a3.288 3.288 0 00-1.772-.332c-1.245.099-2.343.801-2.67 1.686a.652.652 0 01-.61.425c-1.067.002-1.893.252-2.497.703-.522.39-.878.935-1.066 1.588a4.07 4.07 0 00-.068 1.886c.112.558.331 1.02.582 1.269l.008.007c.212.207.257.53.109.785-.36.622-.629 1.549-.673 2.44-.05 1.018.186 1.902.719 2.536l.016.019a.643.643 0 01.095.69c-.576 1.236-.753 2.252-.562 3.052a.652.652 0 01-1.269.298c-.243-1.018-.078-2.184.473-3.498l.014-.035-.008-.012a4.339 4.339 0 01-.598-1.309l-.005-.019a5.764 5.764 0 01-.177-1.785c.044-.91.278-1.842.622-2.59l.012-.026-.002-.002c-.293-.418-.51-.953-.63-1.545l-.005-.024a5.352 5.352 0 01.093-2.49c.262-.915.777-1.701 1.536-2.269.06-.045.123-.09.186-.132-.159-1.493-.119-2.73.112-3.67.127-.518.314-.95.562-1.287.27-.368.614-.622 1.015-.737.266-.076.54-.059.797.042zm4.116 9.09c.936 0 1.8.313 2.446.855.63.527 1.005 1.235 1.005 1.94 0 .888-.406 1.58-1.133 2.022-.62.375-1.451.557-2.403.557-1.009 0-1.871-.259-2.493-.734-.617-.47-.963-1.13-.963-1.845 0-.707.398-1.417 1.056-1.946.668-.537 1.55-.849 2.485-.849zm0 .896a3.07 3.07 0 00-1.916.65c-.461.37-.722.835-.722 1.25 0 .428.21.829.61 1.134.455.347 1.124.548 1.943.548.799 0 1.473-.147 1.932-.426.463-.28.7-.686.7-1.257 0-.423-.246-.89-.683-1.256-.484-.405-1.14-.643-1.864-.643zm.662 1.21l.004.004c.12.151.095.37-.056.49l-.292.23v.446a.375.375 0 01-.376.373.375.375 0 01-.376-.373v-.46l-.271-.218a.347.347 0 01-.052-.49.353.353 0 01.494-.051l.215.172.22-.174a.353.353 0 01.49.051zm-5.04-1.919c.478 0 .867.39.867.871a.87.87 0 01-.868.871.87.87 0 01-.867-.87.87.87 0 01.867-.872zm8.706 0c.48 0 .868.39.868.871a.87.87 0 01-.868.871.87.87 0 01-.867-.87.87.87 0 01.867-.872zM7.44 2.3l-.003.002a.659.659 0 00-.285.238l-.005.006c-.138.189-.258.467-.348.832-.17.692-.216 1.631-.124 2.782.43-.128.899-.208 1.404-.237l.01-.001.019-.034c.046-.082.095-.161.148-.239.123-.771.022-1.692-.253-2.444-.134-.364-.297-.65-.453-.813a.628.628 0 00-.107-.09L7.44 2.3zm9.174.04l-.002.001a.628.628 0 00-.107.09c-.156.163-.32.45-.453.814-.29.794-.387 1.776-.23 2.572l.058.097.008.014h.03a5.184 5.184 0 011.466.212c.086-1.124.038-2.043-.128-2.722-.09-.365-.21-.643-.349-.832l-.004-.006a.659.659 0 00-.285-.239h-.004z"></path></svg>`,
  },
  llamacpp: {
    name: "llama.cpp",
    color: "#16a34a",
    svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="5 8 10 12 5 16"/><line x1="12" y1="16" x2="19" y2="16"/></svg>`,
  },
  zed: {
    name: "Zed",
    color: "#0284c7",
    logo: "assets/logos/zed.png",
    svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 6h14L5 18h14"/></svg>`,
  },
  youtube: {
    name: "YouTube",
    color: "#dc2626",
    svg: `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z"/></svg>`,
  },
  hackernews: {
    name: "Hacker News",
    color: "#ea580c",
    svg: `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M5.5 4h2.7l3.8 7.5L15.8 4h2.7l-5.3 9.7V20h-2.4v-6.3L5.5 4Z"/></svg>`,
  },
  other: {
    name: "AI",
    color: "#64748b",
    svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m12 3 1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3Z"/></svg>`,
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

export function renderBrandMark(input, { size = 20, pill = true } = {}) {
  const meta =
    typeof input === "string"
      ? getBrandMeta(input)
      : getBrandMeta(input?.provider || input?.company || "", input?.name || input?.title || "");

  const color = sanitizeCssColor(input?.color || meta.color, "#64748b");
  const radius = Math.max(5, Math.round(size * 0.28));

  const safeLogo =
    meta.logo && !meta.logo.includes("chatgpt.png") && !meta.logo.includes("grok.png")
      ? meta.logo
      : null;

  if (safeLogo) {
    return `<span class="intel-brand-badge${pill ? "" : " is-bare"}" style="--brand-col:${color};width:${size}px;height:${size}px;border-radius:${radius}px" title="${escapeHtml(meta.name)}"><img src="${escapeHtml(safeLogo)}" alt="" width="${Math.round(size * 0.74)}" height="${Math.round(size * 0.74)}" loading="lazy" /></span>`;
  }

  return `<span class="intel-brand-badge is-svg${pill ? "" : " is-bare"}" style="--brand-col:${color};width:${size}px;height:${size}px;border-radius:${radius}px" title="${escapeHtml(meta.name)}">${meta.svg}</span>`;
}
