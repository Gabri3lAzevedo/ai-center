/**
 * Vista "Definições" (v4.6):
 * - Layout de 2 colunas com dimensões fixas (barra lateral de categorias à esquerda + painel fixo à direita).
 * - Atualizações in-place no DOM (zero perda de foco por teclado ao clicar em opções) e debounce de 180ms
 *   na gravação em localStorage do slider de colunas e color picker (flush imediato em change).
 * - Exporta SETTINGS_CATEGORIES para navegação direta via Command Palette (Ctrl+K) e atalho Ctrl+,.
 */

import {
  THEME_OPTIONS,
  ACCENT_OPTIONS,
  getPrefs,
  updatePrefs,
  persistCurrentPrefs,
  resetPrefs,
} from "../prefs.js";
import { APP_VERSION, LAYOUT_LABELS, escapeHtml, debounce } from "../utils.js";

let activeCategoryId = "themes";

const NAV_GROUPS = [
  {
    label: "Interface",
    items: [
      { id: "themes", label: "Temas & Cores", icon: "#i-palette", search: "tema escuro claro amoled accent cor cartoes medalhao" },
      { id: "appearance", label: "Aparência & Grelha", icon: "#i-grid", search: "densidade interface colunas largura cantos botoes pilula reto forma superficie plano elevado vidro destaque fixados borda badges paleta minimalista viva tipografia fonte letra" },
      { id: "features", label: "Funcionalidades", icon: "#i-zap", search: "descricoes tags hover botoes contadores laboratorio animacoes minimalista" },
    ],
  },
  {
    label: "Comportamento",
    items: [
      { id: "launcher", label: "Lançador & Navegação", icon: "#i-rocket", search: "pagina inicial janelas separadores layout barra superior topo contextual global toasts limpar pesquisa confirmar apagar" },
      { id: "chats", label: "All The Chats", icon: "#i-message-square", search: "chats gemini barra lateral sidebar saude contexto limiares rigoroso padrao estendido tokens" },
      { id: "shortcuts", label: "Atalhos", icon: "#i-terminal", search: "teclado ctrl k virgula barra numeros 1 9 0 alt setas esc" },
    ],
  },
  {
    label: "Sistema",
    items: [
      { id: "data", label: "Dados & Backup", icon: "#i-shield", search: "exportar importar backup completo catalog json repor fabrica cache" },
    ],
  },
];

export const SETTINGS_CATEGORIES = NAV_GROUPS.flatMap((g) => g.items);

function estimateLocalStorageKb() {
  try {
    let bytes = 0;
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (k && k.startsWith("ai_center_")) {
        const v = localStorage.getItem(k) || "";
        bytes += (k.length + v.length) * 2;
      }
    }
    return (bytes / 1024).toFixed(1);
  } catch {
    return "0.0";
  }
}

function renderSwitchRow({ icon, title, desc, prefKey, checked }) {
  return `
    <label class="settings-row is-clickable">
      <div class="settings-row-left">
        <span class="settings-row-icon" aria-hidden="true">
          <svg class="icon"><use href="${icon}"></use></svg>
        </span>
        <div class="settings-row-copy">
          <strong>${escapeHtml(title)}</strong>
          <small>${escapeHtml(desc)}</small>
        </div>
      </div>
      <div class="settings-row-control">
        <span class="pref-switch">
          <input type="checkbox" data-pref-toggle="${escapeHtml(prefKey)}" ${checked ? "checked" : ""} />
          <span class="pref-switch-track"></span>
        </span>
      </div>
    </label>
  `;
}

function renderThemesPane(prefs) {
  const themeCardsHtml = THEME_OPTIONS.map((t) => {
    const active = prefs.theme === t.id;
    return `
      <button
        type="button"
        class="theme-card${active ? " active" : ""}"
        data-pref-theme="${escapeHtml(t.id)}"
        style="--tp-page:${t.page};--tp-surface:${t.surface};--tp-text:${t.text};--tp-accent:${t.accent}"
      >
        <div class="theme-preview" aria-hidden="true">
          <div class="theme-preview-sb"><i></i><i></i><i></i></div>
          <div class="theme-preview-main">
            <div class="theme-preview-top">
              <span class="theme-preview-title"></span>
              <span class="theme-preview-pill"></span>
            </div>
            <div class="theme-preview-cards"><span></span><span></span></div>
          </div>
        </div>
        <strong>${escapeHtml(t.name)}</strong>
        <small>${escapeHtml(t.desc)}</small>
      </button>
    `;
  }).join("");

  const accentPillsHtml = ACCENT_OPTIONS.map(
    (a) => `
      <button type="button" class="accent-pill${prefs.accent === a.id ? " active" : ""}" data-pref-accent="${escapeHtml(a.id)}">
        <span class="accent-dot" style="background:${a.hex}"></span>
        <span>${escapeHtml(a.label)}</span>
      </button>
    `
  ).join("");

  const isLightTheme = !prefs.isDark;

  return `
    <section class="prefs-section">
      <span class="prefs-title">Tema Visual (9 opções)</span>
      <div class="theme-cards-grid">${themeCardsHtml}</div>
    </section>

    <section class="prefs-section">
      <span class="prefs-title">Cor de Destaque</span>
      <div class="accent-pills">
        ${accentPillsHtml}
        <label class="accent-pill accent-pill-custom${prefs.accent === "custom" ? " active" : ""}" title="Escolher cor livre">
          <input
            type="color"
            id="prefCustomAccent"
            aria-label="Cor de destaque personalizada"
            value="${escapeHtml(prefs.customAccent)}"
          />
          <span>Livre</span>
          <span class="accent-hex-code" id="prefCustomAccentHex">${escapeHtml(String(prefs.customAccent || "#2563eb").toUpperCase())}</span>
        </label>
      </div>
    </section>

    <section class="prefs-section${isLightTheme ? " is-inactive-hint" : ""}" id="prefBannerStyleSection">
      <div class="settings-title-row">
        <span class="prefs-title">Estilo dos Cartões em Modo Escuro</span>
        <span class="settings-context-badge${isLightTheme ? "" : " hidden"}" id="prefBannerLightBadge">Só em temas escuros</span>
      </div>
      <div class="seg-control seg-cols-3" role="group" aria-label="Estilo dos cartões em modo escuro">
        <button type="button" class="seg-btn${prefs.bannerStyle === "soft" ? " active" : ""}" data-pref-set="bannerStyle" data-val="soft">Suave</button>
        <button type="button" class="seg-btn${prefs.bannerStyle === "medallion" ? " active" : ""}" data-pref-set="bannerStyle" data-val="medallion">Medalhão AMOLED</button>
        <button type="button" class="seg-btn${prefs.bannerStyle === "vivid" ? " active" : ""}" data-pref-set="bannerStyle" data-val="vivid">Original</button>
      </div>
      <span class="field-hint">O modo <strong>Medalhão AMOLED</strong> escurece o fundo do banner mantendo uma cápsula clara atrás de cada logotipo (ideal para logos escuros como GitHub e ChatGPT).</span>

      <div class="prefs-subswitch-wrap${!prefs.isDark || prefs.bannerStyle !== "medallion" ? " is-inactive-hint" : ""}" id="prefMedallionGlowWrap">
        <div class="settings-title-row">
          <span class="prefs-subtitle">Brilho e Contorno do Medalhão</span>
          <span class="settings-context-badge${prefs.isDark && prefs.bannerStyle === "medallion" ? " hidden" : ""}" id="prefMedallionGlowBadge">Só em Medalhão AMOLED</span>
        </div>
        <div class="settings-list">
          ${renderSwitchRow({
            icon: "#i-sparkles",
            title: "Glow suave da cor da ferramenta",
            desc: "Adiciona um brilho subtil atrás do logotipo com a cor de cada ferramenta.",
            prefKey: "medallionGlow",
            checked: prefs.medallionGlow !== false,
          })}
          ${renderSwitchRow({
            icon: "#i-layout",
            title: "Contorno colorido no cartão",
            desc: "Tinge a borda do cartão com a cor da ferramenta (desliga para manter apenas o glow).",
            prefKey: "medallionBorder",
            checked: prefs.medallionBorder !== false,
          })}
        </div>
      </div>
    </section>
  `;
}

function renderAppearancePane(prefs) {
  const isAutoCols = !prefs.gridColumns || prefs.gridColumns < 4;
  const sliderVal = isAutoCols ? 5 : prefs.gridColumns;
  const pct = ((sliderVal - 4) / 4) * 100;

  const ticksHtml = [4, 5, 6, 7, 8]
    .map(
      (n) =>
        `<button type="button" class="pref-range-tick${!isAutoCols && prefs.gridColumns === n ? " active" : ""}" data-pref-cols="${n}">${n}</button>`
    )
    .join("");

  return `
    <div class="prefs-grid-2">
      <section class="prefs-section">
        <span class="prefs-title">Densidade da Interface</span>
        <div class="seg-control seg-cols-3" role="group" aria-label="Densidade global da interface">
          <button type="button" class="seg-btn${prefs.uiDensity === "compact" ? " active" : ""}" data-pref-set="uiDensity" data-val="compact">Compacta</button>
          <button type="button" class="seg-btn${prefs.uiDensity === "comfortable" ? " active" : ""}" data-pref-set="uiDensity" data-val="comfortable">Confortável</button>
          <button type="button" class="seg-btn${prefs.uiDensity === "spacious" ? " active" : ""}" data-pref-set="uiDensity" data-val="spacious">Espaçosa</button>
        </div>
      </section>

      <section class="prefs-section">
        <span class="prefs-title">Densidade dos Cartões (Ferramentas)</span>
        <div class="seg-control seg-cols-3" role="group" aria-label="Densidade dos cartões de ferramentas">
          <button type="button" class="seg-btn${prefs.density === "comfortable" ? " active" : ""}" data-pref-set="density" data-val="comfortable">Confortável</button>
          <button type="button" class="seg-btn${prefs.density === "compact" ? " active" : ""}" data-pref-set="density" data-val="compact">Compacto</button>
          <button type="button" class="seg-btn${prefs.density === "ultra" ? " active" : ""}" data-pref-set="density" data-val="ultra">Super Compacto</button>
        </div>
      </section>
    </div>

    <div class="prefs-grid-2">
      <section class="prefs-section">
        <span class="prefs-title">Forma dos Botões e Controlos</span>
        <div class="seg-control seg-cols-3" role="group" aria-label="Forma dos botões e controlos">
          <button type="button" class="seg-btn${prefs.buttonShape === "rounded" ? " active" : ""}" data-pref-set="buttonShape" data-val="rounded">Arredondado</button>
          <button type="button" class="seg-btn${prefs.buttonShape === "pill" ? " active" : ""}" data-pref-set="buttonShape" data-val="pill">Pílula</button>
          <button type="button" class="seg-btn${prefs.buttonShape === "sharp" ? " active" : ""}" data-pref-set="buttonShape" data-val="sharp">Reto</button>
        </div>
      </section>

      <section class="prefs-section">
        <span class="prefs-title">Cantos dos Cartões</span>
        <div class="seg-control seg-cols-3" role="group" aria-label="Cantos dos cartões">
          <button type="button" class="seg-btn${prefs.cardRadius === "compact" ? " active" : ""}" data-pref-set="cardRadius" data-val="compact">Compacto</button>
          <button type="button" class="seg-btn${prefs.cardRadius === "balanced" ? " active" : ""}" data-pref-set="cardRadius" data-val="balanced">Equilibrado</button>
          <button type="button" class="seg-btn${prefs.cardRadius === "soft" ? " active" : ""}" data-pref-set="cardRadius" data-val="soft">Suave</button>
        </div>
      </section>
    </div>

    <div class="prefs-grid-2">
      <section class="prefs-section">
        <span class="prefs-title">Estilo de Superfície</span>
        <div class="seg-control seg-cols-3" role="group" aria-label="Estilo de superfície dos cartões">
          <button type="button" class="seg-btn${prefs.surfaceStyle === "flat" ? " active" : ""}" data-pref-set="surfaceStyle" data-val="flat">Plano</button>
          <button type="button" class="seg-btn${prefs.surfaceStyle === "elevated" ? " active" : ""}" data-pref-set="surfaceStyle" data-val="elevated">Elevado</button>
          <button type="button" class="seg-btn${prefs.surfaceStyle === "glass" ? " active" : ""}" data-pref-set="surfaceStyle" data-val="glass">Vidro</button>
        </div>
      </section>

      <section class="prefs-section">
        <span class="prefs-title">Paleta de Badges</span>
        <div class="seg-control" role="group" aria-label="Paleta de badges">
          <button type="button" class="seg-btn${prefs.badgePalette === "minimal" ? " active" : ""}" data-pref-set="badgePalette" data-val="minimal">Minimalista</button>
          <button type="button" class="seg-btn${prefs.badgePalette === "vivid" ? " active" : ""}" data-pref-set="badgePalette" data-val="vivid">Viva</button>
        </div>
      </section>
    </div>

    <section class="prefs-section">
      <div class="pref-range-header">
        <span class="prefs-title">Colunas por Linha (Desktop)</span>
        <div class="pref-range-meta">
          <span class="pref-range-badge" id="prefColsBadge">${isAutoCols ? "Automático" : `${prefs.gridColumns} colunas`}</span>
          <button type="button" class="pref-auto-btn${isAutoCols ? " active" : ""}" data-pref-cols="0">Auto</button>
        </div>
      </div>
      <div class="pref-range-card${isAutoCols ? " is-auto" : ""}" id="prefColsCard">
        <input
          type="range"
          class="pref-range-input"
          id="prefColsRange"
          min="4"
          max="8"
          step="1"
          value="${sliderVal}"
          style="--range-pct:${isAutoCols ? 0 : pct}%"
          aria-label="Colunas por linha"
        />
        <div class="pref-range-ticks">${ticksHtml}</div>
      </div>
    </section>

    <div class="prefs-grid-2">
      <section class="prefs-section">
        <span class="prefs-title">Largura da Área Principal</span>
        <div class="seg-control seg-cols-3">
          <button type="button" class="seg-btn${prefs.contentWidth === "normal" ? " active" : ""}" data-pref-set="contentWidth" data-val="normal">Normal</button>
          <button type="button" class="seg-btn${prefs.contentWidth === "wide" ? " active" : ""}" data-pref-set="contentWidth" data-val="wide">Larga</button>
          <button type="button" class="seg-btn${prefs.contentWidth === "full" ? " active" : ""}" data-pref-set="contentWidth" data-val="full">Total</button>
        </div>
      </section>

      <section class="prefs-section">
        <span class="prefs-title">Destaque de Itens Fixados</span>
        <div class="seg-control" role="group" aria-label="Destaque de itens fixados">
          <button type="button" class="seg-btn${prefs.pinnedHighlight === "star-only" ? " active" : ""}" data-pref-set="pinnedHighlight" data-val="star-only">Só Estrela</button>
          <button type="button" class="seg-btn${prefs.pinnedHighlight === "accent-border" ? " active" : ""}" data-pref-set="pinnedHighlight" data-val="accent-border">Borda Accent</button>
        </div>
      </section>
    </div>

    <div class="prefs-grid-2">
      <section class="prefs-section">
        <span class="prefs-title">Tipografia</span>
        <div class="seg-control seg-cols-3">
          <button type="button" class="seg-btn${prefs.fontFamily === "system" ? " active" : ""}" data-pref-set="fontFamily" data-val="system">Sans</button>
          <button type="button" class="seg-btn${prefs.fontFamily === "serif" ? " active" : ""}" data-pref-set="fontFamily" data-val="serif">Serif</button>
          <button type="button" class="seg-btn${prefs.fontFamily === "mono" ? " active" : ""}" data-pref-set="fontFamily" data-val="mono">Mono</button>
        </div>
      </section>

      <section class="prefs-section">
        <span class="prefs-title">Tamanho da Letra</span>
        <div class="seg-control seg-cols-3">
          <button type="button" class="seg-btn${prefs.fontScale === "small" ? " active" : ""}" data-pref-set="fontScale" data-val="small">Pequena</button>
          <button type="button" class="seg-btn${prefs.fontScale === "normal" ? " active" : ""}" data-pref-set="fontScale" data-val="normal">Normal</button>
          <button type="button" class="seg-btn${prefs.fontScale === "large" ? " active" : ""}" data-pref-set="fontScale" data-val="large">Grande</button>
        </div>
      </section>
    </div>
  `;
}

function renderFeaturesPane(prefs) {
  return `
    <div class="settings-quick-bar">
      <button type="button" class="btn btn-secondary btn-xs" id="prefFeatAllOnBtn">Ativar Todas</button>
      <button type="button" class="btn btn-secondary btn-xs" id="prefFeatMinimalBtn">Modo Minimalista</button>
      <button type="button" class="btn btn-outline btn-xs" id="prefFeatDefaultBtn">Repor Padrão</button>
    </div>

    <div class="settings-list">
      ${renderSwitchRow({
        icon: "#i-file-text",
        title: "Descrições nos cartões",
        desc: "Mostra o resumo de cada ferramenta abaixo do logotipo (modos Confortável e Compacto).",
        prefKey: "showDescriptions",
        checked: prefs.showDescriptions,
      })}
      ${renderSwitchRow({
        icon: "#i-layers",
        title: "Tags nos cartões",
        desc: "Mostra as etiquetas rápidas de pesquisa nos cartões de Ferramentas e All The Chats.",
        prefKey: "showTags",
        checked: prefs.showTags,
      })}
      ${renderSwitchRow({
        icon: "#i-edit",
        title: "Esconder Editar/Apagar até passar o rato",
        desc: "Mantém o topo e rodapé dos cartões limpos em desktop; desliga para ter os botões sempre visíveis.",
        prefKey: "showHoverActions",
        checked: prefs.showHoverActions,
      })}
      ${renderSwitchRow({
        icon: "#i-bar-chart",
        title: "Contadores na barra lateral",
        desc: "Mostra o número de ferramentas, prompts, módulos e avaliações em cada item da barra esquerda.",
        prefKey: "showSidebarBadges",
        checked: prefs.showSidebarBadges,
      })}
      ${renderSwitchRow({
        icon: "#i-flask",
        title: "Secção Laboratório (Blueprint & AI Lab)",
        desc: "Desligar esconde o grupo Laboratório da barra lateral sem apagar nenhum dado (continua acessível por Ctrl+K).",
        prefKey: "showSidebarLab",
        checked: prefs.showSidebarLab,
      })}
      ${renderSwitchRow({
        icon: "#i-zap",
        title: "Reduzir animações",
        desc: "Desativa transições e animações de entrada para resposta visual instantânea.",
        prefKey: "reduceMotion",
        checked: prefs.reduceMotion,
      })}
    </div>
  `;
}

function renderLauncherPane(prefs) {
  const layoutOpts = Object.entries(LAYOUT_LABELS)
    .map(
      ([val, label]) =>
        `<option value="${escapeHtml(val)}" ${prefs.defaultLayout === val ? "selected" : ""}>${escapeHtml(label)}</option>`
    )
    .join("");

  const startViewOpts = [
    ["last", "Última vista usada"],
    ["all", "Ferramentas"],
    ["pinned", "Fixadas"],
    ["workspaces", "Workspaces Rápidos"],
    ["chats", "All The Chats"],
    ["prompts", "Biblioteca de Prompts"],
    ["blueprint", "Blueprint"],
    ["ailab", "AI Lab"],
  ]
    .map(
      ([val, label]) =>
        `<option value="${val}" ${prefs.startView === val ? "selected" : ""}>${label}</option>`
    )
    .join("");

  return `
    <div class="settings-list">
      <div class="settings-row">
        <div class="settings-row-left">
          <span class="settings-row-icon" aria-hidden="true"><svg class="icon"><use href="#i-grid"></use></svg></span>
          <div class="settings-row-copy">
            <strong>Página inicial ao abrir</strong>
            <small>Escolhe a vista que aparece por omissão quando abres o AI Center sem link direto (#hash).</small>
          </div>
        </div>
        <div class="settings-row-control">
          <select class="control-select select-sm" data-pref-select="startView" aria-label="Página inicial">${startViewOpts}</select>
        </div>
      </div>

      <div class="settings-row">
        <div class="settings-row-left">
          <span class="settings-row-icon" aria-hidden="true"><svg class="icon"><use href="#i-sliders"></use></svg></span>
          <div class="settings-row-copy">
            <strong>Ações da barra superior</strong>
            <small>Contextual mostra apenas o botão principal da vista atual no Catálogo; Global mantém sempre os 3 botões.</small>
          </div>
        </div>
        <div class="settings-row-control">
          <div class="seg-control settings-seg-md">
            <button type="button" class="seg-btn${prefs.topbarActionMode === "contextual" ? " active" : ""}" data-pref-set="topbarActionMode" data-val="contextual">Contextual</button>
            <button type="button" class="seg-btn${prefs.topbarActionMode === "global" ? " active" : ""}" data-pref-set="topbarActionMode" data-val="global">Global</button>
          </div>
        </div>
      </div>

      <div class="settings-row">
        <div class="settings-row-left">
          <span class="settings-row-icon" aria-hidden="true"><svg class="icon"><use href="#i-layout"></use></svg></span>
          <div class="settings-row-copy">
            <strong>Modo de abertura de ferramentas</strong>
            <small>Janelas posicionadas lado a lado (Tiling) ou separadores normais no Chrome.</small>
          </div>
        </div>
        <div class="settings-row-control">
          <div class="seg-control settings-seg-md">
            <button type="button" class="seg-btn${prefs.launchMode === "popup" ? " active" : ""}" data-pref-set="launchMode" data-val="popup">Janelas</button>
            <button type="button" class="seg-btn${prefs.launchMode === "tab" ? " active" : ""}" data-pref-set="launchMode" data-val="tab">Separadores</button>
          </div>
        </div>
      </div>

      <div class="settings-row">
        <div class="settings-row-left">
          <span class="settings-row-icon" aria-hidden="true"><svg class="icon"><use href="#i-columns"></use></svg></span>
          <div class="settings-row-copy">
            <strong>Layout padrão Multi-Janela</strong>
            <small>Disposição sugerida quando selecionas várias ferramentas para abrir em simultâneo.</small>
          </div>
        </div>
        <div class="settings-row-control">
          <select class="control-select select-sm" data-pref-select="defaultLayout" aria-label="Layout padrão">${layoutOpts}</select>
        </div>
      </div>

      <div class="settings-row">
        <div class="settings-row-left">
          <span class="settings-row-icon" aria-hidden="true"><svg class="icon"><use href="#i-clock"></use></svg></span>
          <div class="settings-row-copy">
            <strong>Duração das notificações (Toasts)</strong>
            <small>Tempo que os avisos ficam no canto inferior direito antes de desaparecerem.</small>
          </div>
        </div>
        <div class="settings-row-control">
          <div class="seg-control seg-cols-3 settings-seg-lg">
            <button type="button" class="seg-btn${prefs.toastDuration === "short" ? " active" : ""}" data-pref-set="toastDuration" data-val="short">Curta</button>
            <button type="button" class="seg-btn${prefs.toastDuration === "normal" ? " active" : ""}" data-pref-set="toastDuration" data-val="normal">Normal</button>
            <button type="button" class="seg-btn${prefs.toastDuration === "long" ? " active" : ""}" data-pref-set="toastDuration" data-val="long">Longa</button>
          </div>
        </div>
      </div>

      ${renderSwitchRow({
        icon: "#i-search",
        title: "Limpar pesquisa ao mudar de vista",
        desc: "Limpa automaticamente o campo de filtro quando trocas entre Ferramentas, Workspaces e Prompts.",
        prefKey: "clearSearchOnNav",
        checked: prefs.clearSearchOnNav,
      })}

      ${renderSwitchRow({
        icon: "#i-trash",
        title: "Pedir confirmação ao apagar",
        desc: "Desligado apaga de imediato mas mostra um botão \"Desfazer\" durante 5 segundos na notificação.",
        prefKey: "confirmDeletes",
        checked: prefs.confirmDeletes,
      })}
    </div>
  `;
}

function renderChatsPane(prefs) {
  return `
    <div class="settings-list">
      ${renderSwitchRow({
        icon: "#i-message-square",
        title: 'Mostrar "All The Chats" na barra lateral',
        desc: "Desligar esconde o item All The Chats da barra esquerda sem apagar nenhum dado local (continua acessível por Ctrl+K).",
        prefKey: "showSidebarChats",
        checked: prefs.showSidebarChats !== false,
      })}
    </div>

    <section class="prefs-section">
      <span class="prefs-title">Limiares de Saúde de Contexto</span>
      <div class="seg-control seg-cols-3" role="group" aria-label="Preset de saúde de contexto de All The Chats">
        <button type="button" class="seg-btn${prefs.chatsHealthPreset === "standard" ? " active" : ""}" data-pref-set="chatsHealthPreset" data-val="standard">Padrão</button>
        <button type="button" class="seg-btn${prefs.chatsHealthPreset === "strict" ? " active" : ""}" data-pref-set="chatsHealthPreset" data-val="strict">Rigoroso</button>
        <button type="button" class="seg-btn${prefs.chatsHealthPreset === "extended" ? " active" : ""}" data-pref-set="chatsHealthPreset" data-val="extended">Estendido</button>
      </div>
      <span class="field-hint">Define a sensibilidade visual dos avisos de contexto longo: <strong>Rigoroso</strong> (80k / 220k), <strong>Padrão</strong> (150k / 400k) ou <strong>Estendido</strong> (250k / 650k tokens).</span>
    </section>
  `;
}

function renderShortcutsPane(prefs) {
  return `
    <div class="settings-list">
      ${renderSwitchRow({
        icon: "#i-terminal",
        title: "Atalhos numéricos 1–9 e 0 nos cartões",
        desc: "Permite abrir as 10 primeiras ferramentas com uma tecla e mostra o número no canto de cada cartão.",
        prefKey: "showShortcuts",
        checked: prefs.showShortcuts,
      })}
    </div>

    <section class="prefs-section">
      <span class="prefs-title">Guia de Atalhos do AI Center</span>
      <div class="settings-shortcuts-list">
        <div class="settings-shortcut-item">
          <span>Abrir pesquisa rápida e comandos (Command Palette)</span>
          <span class="settings-shortcut-keys"><kbd>Ctrl</kbd><kbd>K</kbd></span>
        </div>
        <div class="settings-shortcut-item">
          <span>Abrir janela de Definições</span>
          <span class="settings-shortcut-keys"><kbd>Ctrl</kbd><kbd>,</kbd></span>
        </div>
        <div class="settings-shortcut-item">
          <span>Focar barra de filtro da vista atual</span>
          <span class="settings-shortcut-keys"><kbd>/</kbd></span>
        </div>
        <div class="settings-shortcut-item">
          <span>Lançar rapidamente as 10 primeiras ferramentas</span>
          <span class="settings-shortcut-keys"><kbd>1</kbd> … <kbd>9</kbd> <kbd>0</kbd></span>
        </div>
        <div class="settings-shortcut-item">
          <span>Navegar entre builds dentro do Palco Fullscreen (AI Lab)</span>
          <span class="settings-shortcut-keys"><kbd>Alt</kbd><kbd>←</kbd> / <kbd>Alt</kbd><kbd>→</kbd></span>
        </div>
        <div class="settings-shortcut-item">
          <span>Fechar modal, Palco Fullscreen ou barra lateral mobile</span>
          <span class="settings-shortcut-keys"><kbd>Esc</kbd></span>
        </div>
      </div>
    </section>
  `;
}

function renderDataPane({ stats, labStats, storageKb, onExportFullBackup, onImportFullBackup }) {
  return `
    <div class="settings-stats-grid">
      <div class="settings-stat-box">
        <strong>${stats.tools}</strong>
        <span>Ferramentas</span>
      </div>
      <div class="settings-stat-box">
        <strong>${stats.workspaces + stats.prompts}</strong>
        <span>WS & Prompts</span>
      </div>
      <div class="settings-stat-box">
        <strong>${labStats.runs}</strong>
        <span>Avaliações Lab</span>
      </div>
      <div class="settings-stat-box">
        <strong>${storageKb} KB</strong>
        <span>Cache Local</span>
      </div>
    </div>

    ${
      onExportFullBackup || onImportFullBackup
        ? `<div class="settings-card-group is-featured">
             <div class="settings-card-head">
               <div>
                 <strong>Backup Completo Unificado (.json)</strong>
                 <small>Guarda ou restaura num único ficheiro: Catálogo, AI Lab (${labStats.models} modelos · ${labStats.runs} avaliações), Blueprint e Definições/Temas.</small>
               </div>
             </div>
             <div class="prefs-actions-row">
               ${
                 onExportFullBackup
                   ? '<button type="button" class="btn btn-primary btn-xs" id="prefsExportFullBtn"><svg class="icon"><use href="#i-download"></use></svg><span>Exportar Tudo</span></button>'
                   : ""
               }
               ${
                 onImportFullBackup
                   ? '<button type="button" class="btn btn-secondary btn-xs" id="prefsImportFullBtn"><svg class="icon"><use href="#i-upload"></use></svg><span>Importar Backup</span></button>'
                   : ""
               }
             </div>
           </div>`
        : ""
    }

    <div class="settings-card-group">
      <div class="settings-card-head">
        <div>
          <strong>Catálogo (data/catalog.json)</strong>
          <small>Exporta apenas ferramentas, workspaces e prompts para sincronizar com o repositório GitHub.</small>
        </div>
      </div>
      <div class="prefs-actions-row">
        <button type="button" class="btn btn-secondary btn-xs" id="prefsExportCatBtn">
          <svg class="icon"><use href="#i-download"></use></svg>
          <span>Exportar catalog.json</span>
        </button>
        <button type="button" class="btn btn-secondary btn-xs" id="prefsImportCatBtn">
          <svg class="icon"><use href="#i-upload"></use></svg>
          <span>Importar JSON</span>
        </button>
        <button type="button" class="btn btn-danger-ghost btn-xs" id="prefsResetCatBtn">
          <svg class="icon"><use href="#i-refresh"></use></svg>
          <span>Repor Catálogo Original</span>
        </button>
      </div>
    </div>

    <div class="settings-card-group">
      <div class="settings-card-head">
        <div>
          <strong>Definições & Versão</strong>
          <small>AI Center v${escapeHtml(APP_VERSION)} · Repor definições restaura temas, grelha e switches sem apagar o catálogo nem o AI Lab.</small>
        </div>
      </div>
      <div class="prefs-actions-row">
        <button type="button" class="btn btn-outline btn-xs" id="prefsResetAllBtn">
          <svg class="icon"><use href="#i-undo"></use></svg>
          <span>Repor Definições de Fábrica</span>
        </button>
      </div>
    </div>
  `;
}

export function renderPrefsContent(
  container,
  {
    initialCategory = null,
    stats = { tools: 0, workspaces: 0, prompts: 0 },
    labStats = { models: 0, runs: 0 },
    onExport,
    onImport,
    onResetCatalog,
    onExportFullBackup,
    onImportFullBackup,
    onClose,
    onToast,
  }
) {
  if (initialCategory && SETTINGS_CATEGORIES.some((c) => c.id === initialCategory)) {
    activeCategoryId = initialCategory;
  }

  const navGroupsHtml = NAV_GROUPS.map(
    (grp) => `
      <div class="settings-nav-group">
        <div class="settings-nav-group-label">${escapeHtml(grp.label)}</div>
        ${grp.items
          .map(
            (item) => `
          <button
            type="button"
            class="settings-nav-btn${item.id === activeCategoryId ? " active" : ""}"
            data-settings-cat="${escapeHtml(item.id)}"
          >
            <svg class="icon"><use href="${item.icon}"></use></svg>
            <span class="settings-nav-label">${escapeHtml(item.label)}</span>
            <svg class="icon settings-nav-arrow" aria-hidden="true"><use href="#i-arrow-right"></use></svg>
          </button>`
          )
          .join("")}
      </div>
    `
  ).join("");

  container.innerHTML = `
    <div class="settings-shell">
      <aside class="settings-nav" aria-label="Categorias de definições">
        <div class="settings-nav-head">
          <svg class="icon"><use href="#i-settings"></use></svg>
          <span>Definições</span>
        </div>
        <div class="settings-nav-body">${navGroupsHtml}</div>
      </aside>

      <section class="settings-main">
        <header class="settings-main-head">
          <div class="settings-main-title" id="settingsPaneTitle"></div>
          <button type="button" class="icon-btn" id="settingsCloseBtn" aria-label="Fechar definições" title="Fechar (Esc)">
            <svg class="icon"><use href="#i-close"></use></svg>
          </button>
        </header>
        <div class="settings-main-body" id="settingsPaneBody"></div>
      </section>
    </div>
  `;

  const titleEl = container.querySelector("#settingsPaneTitle");
  const bodyEl = container.querySelector("#settingsPaneBody");
  const navBtns = container.querySelectorAll("[data-settings-cat]");

  const debouncedPersist = debounce(() => persistCurrentPrefs(), 180);

  container.querySelector("#settingsCloseBtn")?.addEventListener("click", () => {
    debouncedPersist.cancel();
    persistCurrentPrefs();
    if (onClose) onClose();
  });

  // Sincronização cirúrgica no DOM sem destruir o foco do teclado
  const syncActivePaneDom = () => {
    const prefs = getPrefs();

    bodyEl.querySelectorAll("[data-pref-theme]").forEach((b) => {
      b.classList.toggle("active", b.dataset.prefTheme === prefs.theme);
    });

    bodyEl.querySelectorAll("[data-pref-accent]").forEach((b) => {
      b.classList.toggle("active", b.dataset.prefAccent === prefs.accent);
    });
    const customAccentPill = bodyEl.querySelector(".accent-pill-custom");
    if (customAccentPill) {
      customAccentPill.classList.toggle("active", prefs.accent === "custom");
    }
    const hexSpan = bodyEl.querySelector("#prefCustomAccentHex");
    if (hexSpan) {
      hexSpan.textContent = String(prefs.customAccent || "#2563eb").toUpperCase();
    }

    const bannerSection = bodyEl.querySelector("#prefBannerStyleSection");
    if (bannerSection) {
      bannerSection.classList.toggle("is-inactive-hint", !prefs.isDark);
    }
    const bannerBadge = bodyEl.querySelector("#prefBannerLightBadge");
    if (bannerBadge) {
      bannerBadge.classList.toggle("hidden", Boolean(prefs.isDark));
    }
    const glowActive = Boolean(prefs.isDark && prefs.bannerStyle === "medallion");
    const glowWrap = bodyEl.querySelector("#prefMedallionGlowWrap");
    if (glowWrap) {
      glowWrap.classList.toggle("is-inactive-hint", !glowActive);
    }
    const glowBadge = bodyEl.querySelector("#prefMedallionGlowBadge");
    if (glowBadge) {
      glowBadge.classList.toggle("hidden", glowActive);
    }

    bodyEl.querySelectorAll("[data-pref-set]").forEach((b) => {
      b.classList.toggle("active", String(prefs[b.dataset.prefSet]) === b.dataset.val);
    });

    const isAutoCols = !prefs.gridColumns || prefs.gridColumns < 4;
    const sliderVal = isAutoCols ? 5 : prefs.gridColumns;
    const pct = ((sliderVal - 4) / 4) * 100;
    const rangeInp = bodyEl.querySelector("#prefColsRange");
    if (rangeInp) {
      rangeInp.value = String(sliderVal);
      rangeInp.style.setProperty("--range-pct", `${isAutoCols ? 0 : pct}%`);
    }
    const colsBadge = bodyEl.querySelector("#prefColsBadge");
    if (colsBadge) {
      colsBadge.textContent = isAutoCols ? "Automático" : `${prefs.gridColumns} colunas`;
    }
    bodyEl.querySelector("#prefColsCard")?.classList.toggle("is-auto", isAutoCols);
    bodyEl.querySelectorAll("[data-pref-cols]").forEach((b) => {
      const target = Number(b.dataset.prefCols);
      b.classList.toggle("active", target === 0 ? isAutoCols : !isAutoCols && prefs.gridColumns === target);
    });

    bodyEl.querySelectorAll("[data-pref-toggle]").forEach((inp) => {
      inp.checked = Boolean(prefs[inp.dataset.prefToggle]);
    });

    bodyEl.querySelectorAll("[data-pref-select]").forEach((sel) => {
      sel.value = String(prefs[sel.dataset.prefSelect] ?? "");
    });
  };

  const renderActivePane = ({ preserveScroll = false } = {}) => {
    const prevScroll = preserveScroll ? bodyEl.scrollTop : 0;
    const prefs = getPrefs();
    const cat = SETTINGS_CATEGORIES.find((c) => c.id === activeCategoryId) || SETTINGS_CATEGORIES[0];

    titleEl.innerHTML = `<svg class="icon"><use href="${cat.icon}"></use></svg><span>${escapeHtml(cat.label)}</span>`;
    navBtns.forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.settingsCat === activeCategoryId);
    });

    if (activeCategoryId === "themes") {
      bodyEl.innerHTML = renderThemesPane(prefs);
    } else if (activeCategoryId === "appearance") {
      bodyEl.innerHTML = renderAppearancePane(prefs);
    } else if (activeCategoryId === "features") {
      bodyEl.innerHTML = renderFeaturesPane(prefs);
    } else if (activeCategoryId === "launcher") {
      bodyEl.innerHTML = renderLauncherPane(prefs);
    } else if (activeCategoryId === "chats") {
      bodyEl.innerHTML = renderChatsPane(prefs);
    } else if (activeCategoryId === "shortcuts") {
      bodyEl.innerHTML = renderShortcutsPane(prefs);
    } else {
      bodyEl.innerHTML = renderDataPane({
        stats,
        labStats,
        storageKb: estimateLocalStorageKb(),
        onExportFullBackup,
        onImportFullBackup,
      });
    }

    bodyEl.scrollTop = preserveScroll ? prevScroll : 0;
  };

  navBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      const nextId = btn.dataset.settingsCat;
      if (nextId === activeCategoryId) return;
      activeCategoryId = nextId;
      renderActivePane({ preserveScroll: false });
    });
  });

  // Delegated click handlers inside right pane (atualização in-place -> foco preservado!)
  bodyEl.addEventListener("click", (e) => {
    const themeBtn = e.target.closest("[data-pref-theme]");
    if (themeBtn) {
      updatePrefs({ theme: themeBtn.dataset.prefTheme });
      syncActivePaneDom();
      return;
    }

    const accentBtn = e.target.closest("[data-pref-accent]");
    if (accentBtn) {
      updatePrefs({ accent: accentBtn.dataset.prefAccent });
      syncActivePaneDom();
      return;
    }

    const setBtn = e.target.closest("[data-pref-set]");
    if (setBtn) {
      updatePrefs({ [setBtn.dataset.prefSet]: setBtn.dataset.val });
      syncActivePaneDom();
      return;
    }

    const colsBtn = e.target.closest("[data-pref-cols]");
    if (colsBtn) {
      updatePrefs({ gridColumns: Number(colsBtn.dataset.prefCols) });
      syncActivePaneDom();
      return;
    }

    if (e.target.closest("#prefFeatAllOnBtn")) {
      updatePrefs({
        showDescriptions: true,
        showTags: true,
        showHoverActions: false,
        showSidebarBadges: true,
        showSidebarLab: true,
        showSidebarChats: true,
        reduceMotion: false,
      });
      syncActivePaneDom();
      if (onToast) onToast("Todas as funcionalidades visuais ativadas.");
      return;
    }

    if (e.target.closest("#prefFeatMinimalBtn")) {
      updatePrefs({
        showDescriptions: false,
        showTags: false,
        showHoverActions: true,
        showSidebarBadges: false,
      });
      syncActivePaneDom();
      if (onToast) onToast("Modo Minimalista aplicado.");
      return;
    }

    if (e.target.closest("#prefFeatDefaultBtn")) {
      updatePrefs({
        showDescriptions: true,
        showTags: true,
        showHoverActions: true,
        showSidebarBadges: true,
        showSidebarLab: true,
        showSidebarChats: true,
        reduceMotion: false,
      });
      syncActivePaneDom();
      if (onToast) onToast("Funcionalidades repostas para o padrão.");
      return;
    }

    if (e.target.closest("#prefsExportFullBtn") && onExportFullBackup) {
      onExportFullBackup();
      return;
    }

    if (e.target.closest("#prefsImportFullBtn") && onImportFullBackup) {
      onImportFullBackup();
      return;
    }

    if (e.target.closest("#prefsExportCatBtn") && onExport) {
      onExport();
      return;
    }

    if (e.target.closest("#prefsImportCatBtn") && onImport) {
      onImport();
      return;
    }

    if (e.target.closest("#prefsResetCatBtn") && onResetCatalog) {
      onResetCatalog();
      return;
    }

    const resetPrefsBtn = e.target.closest("#prefsResetAllBtn");
    if (resetPrefsBtn) {
      if (resetPrefsBtn.dataset.confirming === "1") {
        resetPrefs();
        syncActivePaneDom();
        if (onToast) onToast("Definições repostas para os valores de fábrica.");
        return;
      }
      resetPrefsBtn.dataset.confirming = "1";
      resetPrefsBtn.classList.add("btn-danger-ghost");
      resetPrefsBtn.innerHTML = '<svg class="icon"><use href="#i-alert-triangle"></use></svg><span>Clica novamente para confirmar</span>';
      setTimeout(() => {
        if (resetPrefsBtn.isConnected) {
          resetPrefsBtn.dataset.confirming = "0";
          resetPrefsBtn.classList.remove("btn-danger-ghost");
          resetPrefsBtn.innerHTML = '<svg class="icon"><use href="#i-undo"></use></svg><span>Repor Definições de Fábrica</span>';
        }
      }, 2800);
    }
  });

  // Live preview sem escrita síncrona em localStorage (debounced 180ms + flush no change)
  bodyEl.addEventListener("input", (e) => {
    if (e.target.id === "prefCustomAccent") {
      updatePrefs({ accent: "custom", customAccent: e.target.value }, { persist: false });
      syncActivePaneDom();
      debouncedPersist();
      return;
    }

    if (e.target.id === "prefColsRange") {
      const val = Number(e.target.value);
      updatePrefs({ gridColumns: val }, { persist: false });
      syncActivePaneDom();
      debouncedPersist();
    }
  });

  bodyEl.addEventListener("change", (e) => {
    if (e.target.id === "prefCustomAccent" || e.target.id === "prefColsRange") {
      debouncedPersist.cancel();
      persistCurrentPrefs();
      return;
    }

    const toggleKey = e.target.dataset?.prefToggle;
    if (toggleKey) {
      updatePrefs({ [toggleKey]: e.target.checked });
      return;
    }

    const selectKey = e.target.dataset?.prefSelect;
    if (selectKey) {
      updatePrefs({ [selectKey]: e.target.value });
    }
  });

  renderActivePane({ preserveScroll: false });
}
