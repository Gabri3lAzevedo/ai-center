/**
 * Registo de logotipos vetoriais de alta definição para os cartões Hero.
 * Cada ferramenta tem um SVG nítido (zero pixelização) + fallback automático
 * para favicon de alta resolução / monograma em ferramentas personalizadas.
 */

const SVG_ICONS = {
  gemini: `
    <svg viewBox="0 0 64 64" width="76" height="76" aria-hidden="true">
      <defs>
        <linearGradient id="g-gemini" x1="12%" y1="12%" x2="88%" y2="88%">
          <stop offset="0%" stop-color="#f97316"/>
          <stop offset="32%" stop-color="#eab308"/>
          <stop offset="64%" stop-color="#38bdf8"/>
          <stop offset="100%" stop-color="#3b82f6"/>
        </linearGradient>
      </defs>
      <path fill="url(#g-gemini)" d="M32 6C34.2 21.8 42.2 29.8 58 32C42.2 34.2 34.2 42.2 32 58C29.8 42.2 21.8 34.2 6 32C21.8 29.8 29.8 21.8 32 6Z"/>
    </svg>
  `,

  aistudio: `
    <svg viewBox="0 0 64 64" width="76" height="76" aria-hidden="true">
      <defs>
        <linearGradient id="g-ais-1" x1="0%" y1="0%" x2="100%" y2="50%">
          <stop offset="0%" stop-color="#22c55e"/>
          <stop offset="100%" stop-color="#06b6d4"/>
        </linearGradient>
        <linearGradient id="g-ais-2" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#3b82f6"/>
          <stop offset="60%" stop-color="#6366f1"/>
          <stop offset="100%" stop-color="#ef4444"/>
        </linearGradient>
        <linearGradient id="g-ais-3" x1="0%" y1="50%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#f59e0b"/>
          <stop offset="100%" stop-color="#ef4444"/>
        </linearGradient>
      </defs>
      <path fill="url(#g-ais-1)" d="M22 12h22a8 8 0 0 1 0 16H22a8 8 0 0 1 0-16Z"/>
      <path fill="url(#g-ais-2)" d="M18 28c0-5 4-9 9-9h10c9 0 15 6 15 14s-6 14-15 14H23c-5 0-9-4-9-9 0-4 3-7 7-7h14c3 0 5-2 5-5s-2-5-5-5H25c-4 0-7 3-7 7Z" opacity="0.92"/>
      <path fill="url(#g-ais-3)" d="M20 36h22a8 8 0 0 1 0 16H20a8 8 0 0 1 0-16Z" opacity="0.92"/>
    </svg>
  `,

  claude: `
    <svg viewBox="0 0 64 64" width="76" height="76" aria-hidden="true">
      <g stroke="#d97757" stroke-width="5.2" stroke-linecap="round">
        <line x1="32" y1="9" x2="32" y2="55"/>
        <line x1="9" y1="32" x2="55" y2="32"/>
        <line x1="15.7" y1="15.7" x2="48.3" y2="48.3"/>
        <line x1="48.3" y1="15.7" x2="15.7" y2="48.3"/>
        <line x1="20.5" y1="11.5" x2="43.5" y2="52.5"/>
        <line x1="43.5" y1="11.5" x2="20.5" y2="52.5"/>
      </g>
      <circle cx="32" cy="32" r="5" fill="#d97757"/>
    </svg>
  `,

  chatgpt: `
    <svg viewBox="0 0 64 64" width="74" height="74" aria-hidden="true">
      <rect x="6" y="6" width="52" height="52" rx="14" fill="#10a37f"/>
      <g fill="none" stroke="#ffffff" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round">
        <path d="M32 17c4.5 0 8.2 3.4 8.5 7.8a8.5 8.5 0 0 1 5.6 11.4 8.5 8.5 0 0 1-3.2 10.6 8.5 8.5 0 0 1-11.2 2.4A8.5 8.5 0 0 1 20.5 44a8.5 8.5 0 0 1-1.9-11.8 8.5 8.5 0 0 1 5.2-10.2A8.5 8.5 0 0 1 32 17Z"/>
        <polygon points="32,26 37.2,29 37.2,35 32,38 26.8,35 26.8,29"/>
        <line x1="32" y1="26" x2="32" y2="17"/>
        <line x1="37.2" y1="29" x2="44.8" y2="24.5"/>
        <line x1="37.2" y1="35" x2="44.8" y2="39.5"/>
        <line x1="32" y1="38" x2="32" y2="47"/>
        <line x1="26.8" y1="35" x2="19.2" y2="39.5"/>
        <line x1="26.8" y1="29" x2="19.2" y2="24.5"/>
      </g>
    </svg>
  `,

  notebooklm: `
    <svg viewBox="0 0 64 64" width="76" height="76" aria-hidden="true">
      <g fill="none" stroke="#111827" stroke-width="4.5" stroke-linecap="round">
        <path d="M10 44c0-13.5 9.8-24 22-24s22 10.5 22 24"/>
        <path d="M17 44c0-9.6 6.8-17 15-17s15 7.4 15 17"/>
        <path d="M24 44c0-5.8 3.6-10 8-10s8 4.2 8 10"/>
      </g>
    </svg>
  `,

  flow: `
    <svg viewBox="0 0 64 64" width="74" height="74" aria-hidden="true">
      <defs>
        <linearGradient id="g-flow" x1="20%" y1="10%" x2="80%" y2="90%">
          <stop offset="0%" stop-color="#60a5fa"/>
          <stop offset="100%" stop-color="#2563eb"/>
        </linearGradient>
      </defs>
      <path d="M25 12h14v11l12.5 22.5A5 5 0 0 1 47.1 53H16.9a5 5 0 0 1-4.4-7.5L25 23V12Z" fill="none" stroke="url(#g-flow)" stroke-width="4" stroke-linejoin="round"/>
      <line x1="22" y1="12" x2="42" y2="12" stroke="#2563eb" stroke-width="4" stroke-linecap="round"/>
      <path d="M17.5 41c5-2.5 9.5 2.5 14.5 0s9.5-2.5 14.5 0l2.2 4.5a3 3 0 0 1-2.7 4.3H18a3 3 0 0 1-2.7-4.3l2.2-4.5Z" fill="url(#g-flow)" opacity="0.88"/>
    </svg>
  `,

  docs: `
    <svg viewBox="0 0 64 64" width="72" height="72" aria-hidden="true">
      <path d="M16 8h22l12 12v34a4 4 0 0 1-4 4H16a4 4 0 0 1-4-4V12a4 4 0 0 1 4-4Z" fill="#2563eb"/>
      <path d="M38 8v12h12L38 8Z" fill="#93c5fd"/>
      <g stroke="#ffffff" stroke-width="3.2" stroke-linecap="round">
        <line x1="21" y1="30" x2="43" y2="30"/>
        <line x1="21" y1="38" x2="43" y2="38"/>
        <line x1="21" y1="46" x2="35" y2="46"/>
      </g>
    </svg>
  `,

  sheets: `
    <svg viewBox="0 0 64 64" width="72" height="72" aria-hidden="true">
      <path d="M16 8h22l12 12v34a4 4 0 0 1-4 4H16a4 4 0 0 1-4-4V12a4 4 0 0 1 4-4Z" fill="#16a34a"/>
      <path d="M38 8v12h12L38 8Z" fill="#86efac"/>
      <rect x="20" y="29" width="24" height="19" rx="2" fill="none" stroke="#ffffff" stroke-width="2.8"/>
      <line x1="20" y1="36" x2="44" y2="36" stroke="#ffffff" stroke-width="2.6"/>
      <line x1="20" y1="42" x2="44" y2="42" stroke="#ffffff" stroke-width="2.6"/>
      <line x1="30" y1="29" x2="30" y2="48" stroke="#ffffff" stroke-width="2.6"/>
    </svg>
  `,

  slides: `
    <svg viewBox="0 0 64 64" width="72" height="72" aria-hidden="true">
      <path d="M16 8h22l12 12v34a4 4 0 0 1-4 4H16a4 4 0 0 1-4-4V12a4 4 0 0 1 4-4Z" fill="#eab308"/>
      <path d="M38 8v12h12L38 8Z" fill="#fef08a"/>
      <rect x="20" y="29" width="24" height="18" rx="2.5" fill="none" stroke="#ffffff" stroke-width="3"/>
      <rect x="24" y="34" width="16" height="8" rx="1.2" fill="#ffffff" opacity="0.92"/>
    </svg>
  `,

  drive: `
    <svg viewBox="0 0 64 64" width="74" height="74" aria-hidden="true">
      <path d="M23.5 11h17l15.5 27-8.5 15h-17l15.5-27-22.5-15Z" fill="#fbbc04"/>
      <path d="M23.5 11L8 38l8.5 15L32 26 23.5 11Z" fill="#34a853"/>
      <path d="M16.5 53h31l8.5-15h-31L16.5 53Z" fill="#4285f4"/>
      <polygon points="23.5,11 40.5,11 32,26" fill="#0f9d58" opacity="0.25"/>
    </svg>
  `,

  github: `
    <svg viewBox="0 0 64 64" width="72" height="72" aria-hidden="true">
      <path fill="#111827" fill-rule="evenodd" clip-rule="evenodd" d="M32 8C18.7 8 8 18.7 8 32c0 10.6 6.9 19.6 16.4 22.8 1.2.2 1.6-.5 1.6-1.1 0-.6 0-2.5 0-4.5-6.7 1.4-8.1-2.8-8.1-2.8-1.1-2.8-2.7-3.5-2.7-3.5-2.2-1.5.2-1.5.2-1.5 2.4.2 3.7 2.5 3.7 2.5 2.1 3.7 5.6 2.6 7 2 .2-1.6.8-2.6 1.5-3.2-5.3-.6-10.9-2.7-10.9-11.8 0-2.6.9-4.8 2.5-6.4-.2-.6-1.1-3.1.2-6.4 0 0 2-.6 6.6 2.5 1.9-.5 4-.8 6-.8s4.1.3 6 .8c4.6-3.1 6.6-2.5 6.6-2.5 1.3 3.3.5 5.8.2 6.4 1.5 1.7 2.5 3.8 2.5 6.4 0 9.2-5.6 11.2-11 11.8.9.7 1.6 2.2 1.6 4.4 0 3.2 0 5.8 0 6.6 0 .6.4 1.4 1.7 1.1C49.1 51.6 56 42.6 56 32 56 18.7 45.3 8 32 8Z"/>
    </svg>
  `,

  deepseek: `
    <svg viewBox="0 0 64 64" width="74" height="74" aria-hidden="true">
      <defs>
        <linearGradient id="g-ds" x1="10%" y1="15%" x2="90%" y2="85%">
          <stop offset="0%" stop-color="#60a5fa"/>
          <stop offset="100%" stop-color="#3b5bfd"/>
        </linearGradient>
      </defs>
      <path fill="url(#g-ds)" d="M48 22c-3-6-10-10-18-10-11 0-20 8.5-20 19.5C10 43.2 19.2 52 31.5 52c10.8 0 19.2-6.8 21.5-15.8.5-2-1.4-3.7-3.4-3-2.5.9-5.4 1.1-8.2.2 4.3-2.4 7.6-6.2 6.6-11.4Z"/>
      <circle cx="24" cy="29" r="3.2" fill="#ffffff"/>
      <path d="M47 16c3.5-2.5 7-1 8 1.5-3 1.2-5 3.2-6.5 5.5" fill="none" stroke="#3b5bfd" stroke-width="3.5" stroke-linecap="round"/>
    </svg>
  `,

  grok: `
    <svg viewBox="0 0 64 64" width="72" height="72" aria-hidden="true">
      <circle cx="32" cy="32" r="20" fill="none" stroke="#0f172a" stroke-width="5.5" stroke-dasharray="102 24" stroke-dashoffset="10" stroke-linecap="round"/>
      <line x1="15" y1="49" x2="51" y2="13" stroke="#0f172a" stroke-width="5.5" stroke-linecap="round"/>
    </svg>
  `,

  gamma: `
    <svg viewBox="0 0 64 64" width="74" height="74" aria-hidden="true">
      <defs>
        <linearGradient id="g-gamma" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#a855f7"/>
          <stop offset="55%" stop-color="#6366f1"/>
          <stop offset="100%" stop-color="#ec4899"/>
        </linearGradient>
      </defs>
      <rect x="10" y="12" width="44" height="12" rx="6" fill="url(#g-gamma)"/>
      <rect x="10" y="27" width="32" height="12" rx="6" fill="url(#g-gamma)" opacity="0.82"/>
      <rect x="10" y="42" width="20" height="10" rx="5" fill="url(#g-gamma)" opacity="0.64"/>
      <circle cx="46" cy="45" r="7" fill="#ec4899"/>
    </svg>
  `,

  antigravity: `
    <svg viewBox="0 0 64 64" width="76" height="76" aria-hidden="true">
      <defs>
        <linearGradient id="g-ag" x1="15%" y1="85%" x2="85%" y2="15%">
          <stop offset="0%" stop-color="#2563eb"/>
          <stop offset="50%" stop-color="#38bdf8"/>
          <stop offset="100%" stop-color="#34d399"/>
        </linearGradient>
      </defs>
      <path d="M16 50L30 14a2.2 2.2 0 0 1 4 0l14 36" fill="none" stroke="url(#g-ag)" stroke-width="6.5" stroke-linecap="round" stroke-linejoin="round"/>
      <ellipse cx="32" cy="36" rx="21" ry="7.5" transform="rotate(-14 32 36)" fill="none" stroke="#0f172a" stroke-width="3.2" opacity="0.85"/>
      <circle cx="49" cy="27" r="3.5" fill="#38bdf8"/>
    </svg>
  `,

  zed: `
    <svg viewBox="0 0 64 64" width="72" height="72" aria-hidden="true">
      <rect x="8" y="8" width="48" height="48" rx="12" fill="#0f172a"/>
      <path d="M20 21h24L20 43h24" fill="none" stroke="#38bdf8" stroke-width="5.2" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M15 27V15h12M49 37v12H37" fill="none" stroke="#60a5fa" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" opacity="0.7"/>
    </svg>
  `,
};

function getDomain(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

export function renderToolBannerVisual(tool) {
  if (tool.icon && SVG_ICONS[tool.icon]) {
    return SVG_ICONS[tool.icon];
  }

  const domain = getDomain(tool.url);
  const initials = (tool.name || "AI")
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0] || "")
    .join("")
    .toUpperCase();

  if (domain) {
    const src = `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=128`;
    return `
      <img class="banner-favicon" src="${src}" alt="" loading="lazy" />
      <span class="banner-fallback hidden" style="color:${tool.color || "#2563eb"}">${initials}</span>
    `;
  }

  return `<span class="banner-fallback" style="color:${tool.color || "#2563eb"}">${initials}</span>`;
}
