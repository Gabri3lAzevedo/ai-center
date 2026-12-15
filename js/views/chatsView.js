/**
 * AI Center v5.0 "All The Chats" — Vista Principal + Inspetor de Chat/Linhagem (js/views/chatsView.js)
 */

import {
  getChatsState,
  updateChatsFilters,
  refreshChats,
  searchChatsFts,
  getChatDetail,
  updateChatThread,
  manageChatFolder,
  triggerPrivateChatBackup,
  requestChatRenewHandoff,
  requestBootFromCheckpoint,
  linkChatLineage,
  mergeChatsHandoff,
  deleteChatCheckpoint,
  summarizeChatOllama,
  indexChatEmbeddingsOllama,
} from "../chats.js";
import { escapeHtml, debounce } from "../utils.js";
import { showModalBackdrop, hideModalBackdrop } from "../modals.js";

function fmtTokens(n) {
  const v = Number(n || 0);
  if (v <= 0) return "0 tok";
  if (v < 1000) return `~${v} tok`;
  return `~${(v / 1000).toFixed(v >= 10000 ? 0 : 1)}k tok`;
}

function fmtRelativeDays(days) {
  const d = Number(days || 0);
  if (d <= 0) return "Hoje";
  if (d === 1) return "Ontem";
  if (d < 7) return `Há ${d}d`;
  if (d < 30) return `Há ${Math.floor(d / 7)} sem.`;
  return `Há ${Math.floor(d / 30)}m`;
}

export function renderChatSnippetHtml(raw) {
  const escaped = escapeHtml(raw || "");
  return escaped.split("[[").join("<mark>").split("]]").join("</mark>");
}

function healthLabel(h) {
  return { green: "Leve", amber: "Médio", red: "Pesado", unknown: "Sem turnos" }[h] || "—";
}

function renderMatchBadge(hit) {
  const src = hit.match_source || "";
  const pct = typeof hit.semantic_score === "number" ? ` ${Math.round(hit.semantic_score * 100)}%` : "";
  if (src === "hybrid") return `<span class="chat-match-badge is-hybrid" title="Correspondência exata FTS5 + similaridade semântica Ollama">Híbrido${pct}</span>`;
  if (src === "semantic") return `<span class="chat-match-badge is-semantic" title="Encontrado por significado via embeddings locais Ollama">Semântico${pct}</span>`;
  if (src.startsWith("turn:")) return '<span class="chat-match-badge">FTS5</span>';
  return '<span class="chat-match-badge">Título/Meta</span>';
}

function openEditorSurface(title, sub, bodyHtml, { wide = true } = {}) {
  const modal = document.getElementById("editorModal");
  const dialog = document.getElementById("editorModalDialog");
  const titleEl = document.getElementById("editorModalTitle");
  const subEl = document.getElementById("editorModalSub");
  const bodyEl = document.getElementById("editorModalBody");
  if (!modal || !bodyEl) return null;

  if (dialog) {
    dialog.classList.toggle("modal-wide", wide);
    dialog.classList.remove("modal-prefs", "modal-settings");
  }
  titleEl.textContent = title;
  if (sub) {
    subEl.textContent = sub;
    subEl.classList.remove("hidden");
  } else {
    subEl.textContent = "";
    subEl.classList.add("hidden");
  }
  bodyEl.innerHTML = bodyHtml;
  showModalBackdrop(modal);
  return bodyEl;
}

function closeEditorSurface() {
  hideModalBackdrop(document.getElementById("editorModal"), 160);
}

function openNewFolderModal(onToast) {
  const body = openEditorSurface(
    "Nova Pasta de Chats",
    "Cria uma pasta local personalizada para agrupar os teus tópicos.",
    `
      <form id="chatFolderForm" class="form-grid">
        <div class="field">
          <label for="cfName">Nome da pasta</label>
          <input id="cfName" type="text" required maxlength="50" placeholder="Ex.: Estágio, Projetos IA, Código..." />
        </div>
        <div class="field">
          <label for="cfColor">Cor identificadora</label>
          <div style="display:flex;align-items:center;gap:0.65rem;">
            <input id="cfColor" type="color" value="#38bdf8" style="width:44px;height:36px;padding:2px;cursor:pointer;" />
            <span class="field-hint">Usada na faixa lateral dos cartões desta pasta.</span>
          </div>
        </div>
        <div class="form-actions">
          <button type="button" class="btn btn-outline btn-sm" id="cfCancelBtn">Cancelar</button>
          <button type="submit" class="btn btn-primary btn-sm">Criar Pasta</button>
        </div>
      </form>
    `,
    { wide: false }
  );
  if (!body) return;

  body.querySelector("#cfCancelBtn")?.addEventListener("click", closeEditorSurface);
  body.querySelector("#chatFolderForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = body.querySelector("#cfName")?.value.trim();
    const color = body.querySelector("#cfColor")?.value || "#38bdf8";
    if (!name) return;
    try {
      await manageChatFolder({ action: "upsert", name, color });
      closeEditorSurface();
      onToast?.(`Pasta "${name}" criada.`);
    } catch (err) {
      onToast?.(err.message || "Erro ao criar pasta.", "error");
    }
  });
  body.querySelector("#cfName")?.focus();
}


function openMergeChatsModal({ onOpenUrl, onToast }) {
  const st = getChatsState();
  const candidates = (st.threads || []).filter((t) => t.status !== "archived");
  if (candidates.length < 2) {
    onToast?.("Precisas de pelo menos 2 chats ativos para fundir.", "warn");
    return;
  }

  const listHtml = candidates
    .map(
      (t) => `
        <label class="chat-merge-item">
          <input type="checkbox" name="mergeChatId" value="${escapeHtml(t.id)}" />
          <div style="min-width:0;flex:1;">
            <div class="chat-merge-title">${escapeHtml(t.title)}</div>
            <div class="chat-merge-meta">v${t.generation} · ${t.turns_count}t${t.checkpoints_count ? ` · ${t.checkpoints_count} cp` : ""}</div>
          </div>
        </label>
      `
    )
    .join("");

  const body = openEditorSurface(
    "Fundir Chats num Novo Chat Limpo",
    "Seleciona 2 a 5 chats para consolidar checkpoints e contexto recente num único Prompt de Arranque.",
    `
      <form id="chatMergeForm" class="form-grid">
        <div class="field">
          <label>Chats a fundir (2 a 5)</label>
          <div class="chat-merge-list">${listHtml}</div>
        </div>
        <div class="form-row-2">
          <div class="field">
            <label for="cmTitle">Nome do tópico unificado (opcional)</label>
            <input id="cmTitle" type="text" maxlength="120" placeholder="Ex.: MAT · Preparação Exame Final" />
          </div>
          <div class="field">
            <label for="cmGoal">Foco / Próximo passo (opcional)</label>
            <input id="cmGoal" type="text" maxlength="400" placeholder="Ex.: Rever valores próprios e exercícios do Teste 3" />
          </div>
        </div>
        <div class="form-actions">
          <button type="button" class="btn btn-outline btn-sm" id="cmCancelBtn">Cancelar</button>
          <button type="button" class="btn btn-secondary btn-sm" id="cmCopyOnlyBtn">Gerar &amp; Copiar Prompt</button>
          <button type="submit" class="btn btn-primary btn-sm">Fundir &amp; Abrir Novo Chat ↗</button>
        </div>
      </form>
    `,
    { wide: true }
  );
  if (!body) return;

  const getSelectedIds = () =>
    Array.from(body.querySelectorAll('input[name="mergeChatId"]:checked')).map((el) => el.value);

  const runMerge = async (openInGemini) => {
    const ids = getSelectedIds();
    if (ids.length < 2 || ids.length > 5) {
      onToast?.("Seleciona entre 2 e 5 chats.", "warn");
      return;
    }
    const targetTitle = body.querySelector("#cmTitle")?.value.trim() || "";
    const customGoal = body.querySelector("#cmGoal")?.value.trim() || "";
    try {
      const res = await mergeChatsHandoff({
        chatIds: ids,
        targetTitle,
        customGoal,
        queueBoot: openInGemini,
      });
      try {
        await navigator.clipboard.writeText(res.boot_prompt);
      } catch {
        // ignora
      }
      closeEditorSurface();
      if (openInGemini) {
        onOpenUrl?.("https://gemini.google.com/app", res.target_title);
        onToast?.(`Fusão pronta ("${res.target_title}")! O Radar vai pré-preencher o novo chat (também copiado).`);
      } else {
        onToast?.(`Prompt fundido de ${ids.length} chats copiado para o clipboard.`);
      }
    } catch (err) {
      onToast?.(err.message || "Falha ao fundir chats.", "error");
    }
  };

  body.querySelector("#cmCancelBtn")?.addEventListener("click", closeEditorSurface);
  body.querySelector("#cmCopyOnlyBtn")?.addEventListener("click", () => runMerge(false));
  body.querySelector("#chatMergeForm")?.addEventListener("submit", (e) => {
    e.preventDefault();
    runMerge(true);
  });
}

async function triggerRenewFlow(chatId, chatTitle, { onOpenUrl, onToast }) {
  try {
    const res = await requestChatRenewHandoff(chatId);
    onOpenUrl?.(res.open_url, chatTitle);
    onToast?.(`Renovação agendada para "${chatTitle}". O Radar vai gerar o Checkpoint e abrir o vN+1.`);
  } catch (err) {
    onToast?.(err.message || "Falha ao agendar renovação.", "error");
  }
}

export async function openChatInspector(chatId, { folders, onOpenUrl, onToast, bannerNote = null }) {
  const loadingBody = openEditorSurface(
    "A carregar chat…",
    chatId,
    '<div class="empty-state" style="padding:1.5rem;">A ler SQLite local…</div>'
  );
  if (!loadingBody) return;

  let detail;
  try {
    detail = await getChatDetail(chatId, { limit: 120, offset: 0 });
  } catch (err) {
    loadingBody.innerHTML = `<div class="empty-state">Erro ao abrir detalhe: ${escapeHtml(err.message)}</div>`;
    return;
  }

  const th = detail.thread;
  const lineage = detail.lineage || [];
  const checkpoints = detail.checkpoints || [];
  const turns = detail.turns || [];
  const allFolders = folders && folders.length ? folders : getChatsState().folders;
  let newestFirst = true;

  const folderOptions = allFolders
    .map((f) => `<option value="${escapeHtml(f.id)}" ${f.id === th.folder_id ? "selected" : ""}>${escapeHtml(f.name)}</option>`)
    .join("");

  const statusOptions = [
    ["active", "Ativo"],
    ["paused", "Em Pausa"],
    ["renewed", "Renovado"],
    ["archived", "Arquivado"],
  ]
    .map(([val, lbl]) => `<option value="${val}" ${val === th.status ? "selected" : ""}>${lbl}</option>`)
    .join("");

  const lineageHtml =
    lineage.length > 1
      ? `
        <div class="field">
          <label>Linhagem (${lineage.length} gerações)</label>
          <div style="display:flex;flex-wrap:wrap;gap:0.4rem;">
            ${lineage
              .map(
                (g) => `
                  <button type="button" class="btn btn-xs ${g.id === th.id ? "btn-primary" : "btn-outline"}" data-inspect-gen="${escapeHtml(g.id)}">
                    v${g.generation} · ${escapeHtml(g.title.slice(0, 26))} (${g.turns_count}t)
                  </button>
                `
              )
              .join("")}
          </div>
        </div>
      `
      : "";

  const cpHtml = checkpoints.length
    ? `
        <div class="field">
          <label>Checkpoints Guardados (${checkpoints.length})</label>
          <div class="chat-turns-box" style="max-height:180px;">
            ${checkpoints
              .map(
                (cp) => `
                  <div class="chat-turn-item">
                    <div class="chat-turn-role">
                      <span>${escapeHtml(cp.source.toUpperCase())} · ${escapeHtml((cp.created_at || "").slice(0, 10))}</span>
                      ${cp.boot_prompt ? `
                        <div style="display:flex;gap:0.35rem;flex-wrap:wrap;">
                          <button type="button" class="btn btn-xs btn-outline" data-copy-boot="${cp.id}">Copiar Prompt</button>
                          <button type="button" class="btn btn-xs btn-primary" data-boot-cp="${cp.id}">Arrancar Novo Chat ↗</button>
                          <button type="button" class="btn btn-xs btn-danger-ghost" data-del-cp="${cp.id}" title="Apagar checkpoint">Apagar</button>
                        </div>` : `<button type="button" class="btn btn-xs btn-danger-ghost" data-del-cp="${cp.id}">Apagar</button>`}
                    </div>
                    <div class="chat-turn-body">${escapeHtml(cp.checkpoint_md || cp.boot_prompt)}</div>
                  </div>
                `
              )
              .join("")}
          </div>
        </div>
      `
    : "";

  const renderTurnsList = (desc) => {
    if (!turns.length) {
      return '<div class="empty-state" style="padding:1rem;">Ainda sem turnos capturados neste chat. Abre-o no Gemini e clica em "Importar histórico completo" na pílula do Radar.</div>';
    }
    const ordered = desc ? [...turns].reverse() : turns;
    return ordered
      .map(
        (t) => `
          <div class="chat-turn-item role-${escapeHtml(t.role)}">
            <div class="chat-turn-role">
              <span>${t.role === "user" ? "Tu" : "Gemini"}</span>
              <span>${t.char_count} chars</span>
            </div>
            <div class="chat-turn-body">${escapeHtml(t.content)}</div>
          </div>
        `
      )
      .join("");
  };

  const subtitleText =
    th.turns_count > 0
      ? `${th.platform.toUpperCase()} · v${th.generation} · ${th.turns_count} turnos (${fmtTokens(th.est_tokens)}) · ${th.is_complete_history ? "Histórico completo" : "Captura parcial"}`
      : `${th.platform.toUpperCase()} · v${th.generation} · Sem turnos indexados`;

  const body = openEditorSurface(
    th.title,
    subtitleText,
    `
      <div class="chat-detail-stack">
        <div style="display:flex;flex-wrap:wrap;gap:0.45rem;justify-content:space-between;align-items:center;">
          <div style="display:flex;gap:0.45rem;flex-wrap:wrap;">
            <button type="button" class="btn btn-primary btn-sm" id="cdOpenGeminiBtn">Abrir no Gemini ↗</button>
            <button type="button" class="btn btn-sm btn-renew-chat" id="cdRenewBtn">Renovar (v${th.generation} → v${th.generation + 1})</button>
            <button type="button" class="btn btn-sm btn-ollama-local" id="cdOllamaSummarizeBtn" title="Gerar Objetivo, Estado Atual, Decisões e Tags com Ollama local (0 tokens cloud)">Ficha Viva (Ollama)</button>
            <button type="button" class="btn btn-sm btn-ollama-local" id="cdOllamaHandoffBtn" title="Gerar Checkpoint + Prompt de Arranque offline via Ollama e abrir novo chat">Handoff Offline</button>
            <button type="button" class="btn btn-outline btn-sm" id="cdCopyUrlBtn">Copiar URL</button>
          </div>
          <button type="button" class="btn btn-danger-ghost btn-xs" id="cdDeleteBtn">Remover do índice local</button>
        </div>

        <div id="cdOllamaStatus" class="chat-ollama-banner${bannerNote ? ` is-${escapeHtml(bannerNote.kind || "ok")}` : " hidden"}">${bannerNote ? escapeHtml(bannerNote.text || "") : ""}</div>

        ${lineageHtml}
        ${!th.parent_chat_id ? (() => {
          const otherChats = (getChatsState().threads || []).filter((x) => x.id !== th.id);
          if (!otherChats.length) return "";
          const opts = otherChats.map((x) => `<option value="${escapeHtml(x.id)}">${escapeHtml(x.title)} (v${x.generation})</option>`).join("");
          return `
            <div class="chat-lineage-link-box">
              <span class="field-hint" style="font-weight:600;">Continuação de outro chat?</span>
              <select id="cdParentSelect" class="chat-folder-select" style="max-width:240px;">
                <option value="">Selecionar chat pai (v1)…</option>
                ${opts}
              </select>
              <button type="button" class="btn btn-outline btn-xs" id="cdLinkParentBtn">Ligar Linhagem</button>
            </div>
          `;
        })() : ""}

        <form id="chatDetailForm" class="form-grid">
          <div class="chat-detail-grid">
            <div class="field">
              <label for="cdTitle">Título</label>
              <input id="cdTitle" type="text" value="${escapeHtml(th.title)}" required />
            </div>
            <div class="field">
              <label for="cdFolder">Pasta</label>
              <select id="cdFolder">${folderOptions}</select>
            </div>
            <div class="field">
              <label for="cdStatus">Estado</label>
              <select id="cdStatus">${statusOptions}</select>
            </div>
          </div>

          <div class="form-row-2">
            <div class="field">
              <label for="cdSummary">Objetivo / Resumo</label>
              <textarea id="cdSummary" rows="2" placeholder="1–2 linhas sobre o que este chat resolve...">${escapeHtml(th.summary || "")}</textarea>
            </div>
            <div class="field">
              <label for="cdCurrentState">Estado Atual</label>
              <textarea id="cdCurrentState" rows="2" placeholder="Onde paraste exatamente neste tópico...">${escapeHtml(th.current_state || "")}</textarea>
            </div>
          </div>

          <div class="field">
            <label for="cdDecisions">Decisões Fechadas (1 por linha)</label>
            <textarea id="cdDecisions" rows="2" placeholder="Ex.: Usar SQLite WAL + FTS5&#10;Manter armazenamento fora do OneDrive">${escapeHtml((th.decisions || []).join("\n"))}</textarea>
          </div>

          <div class="form-row-2">
            <div class="field">
              <label for="cdTags">Tags (separadas por vírgula)</label>
              <input id="cdTags" type="text" value="${escapeHtml((th.tags || []).join(", "))}" placeholder="cachyos, limine, mat, supabase..." />
            </div>
            <div class="field">
              <label for="cdNotes">Notas / Pendências</label>
              <input id="cdNotes" type="text" value="${escapeHtml(th.notes || "")}" placeholder="O que falta fazer ou caminho local..." />
            </div>
          </div>

          <div class="form-actions">
            <button type="button" class="btn btn-outline btn-sm" id="cdCancelBtn">Fechar</button>
            <button type="submit" class="btn btn-primary btn-sm">Guardar Alterações</button>
          </div>
        </form>

        ${cpHtml}

        <div class="field">
          <div class="chat-turns-head">
            <label>Turnos Indexados (${turns.length} de ${th.turns_count})</label>
            ${turns.length > 1 ? '<button type="button" class="btn btn-outline btn-xs" id="cdToggleOrderBtn">Ordem: Mais recentes</button>' : ""}
          </div>
          <div class="chat-turns-box" id="cdTurnsBox">${renderTurnsList(newestFirst)}</div>
        </div>
      </div>
    `
  );

  if (!body) return;

  body.querySelector("#cdOpenGeminiBtn")?.addEventListener("click", () => {
    onOpenUrl?.(th.url, th.title);
  });
  body.querySelector("#cdRenewBtn")?.addEventListener("click", () => {
    closeEditorSurface();
    triggerRenewFlow(th.id, th.title, { onOpenUrl, onToast });
  });
  const setOllamaBanner = (kind, text) => {
    const box = body.querySelector("#cdOllamaStatus");
    if (!box) return;
    box.className = `chat-ollama-banner is-${kind}`;
    box.textContent = text;
  };

  body.querySelector("#cdOllamaSummarizeBtn")?.addEventListener("click", async (ev) => {
    const btn = ev.currentTarget;
    const otherBtn = body.querySelector("#cdOllamaHandoffBtn");
    btn.disabled = true;
    if (otherBtn) otherBtn.disabled = true;
    const prevTxt = btn.textContent;
    const started = Date.now();
    const updateTick = () => {
      const sec = Math.floor((Date.now() - started) / 1000);
      btn.textContent = `A resumir (${sec}s)…`;
      setOllamaBanner(
        "running",
        `Ollama local a gerar Ficha Viva (${sec}s)… Na 1.ª execução o modelo é carregado em RAM; as seguintes são bem mais rápidas.`
      );
    };
    updateTick();
    const timer = setInterval(updateTick, 1000);
    try {
      const res = await summarizeChatOllama({ chatId: th.id, alsoCheckpoint: false, queueBoot: false });
      clearInterval(timer);
      const t = res.thread || {};
      const msg = `Ficha Viva gerada em ${res.elapsedSec ?? "?"}s via ${res.model} (${(t.decisions || []).length} decisões, ${(t.tags || []).length} tags).`;
      onToast?.(msg);
      openChatInspector(th.id, {
        folders: allFolders,
        onOpenUrl,
        onToast,
        bannerNote: { kind: "ok", text: msg },
      });
    } catch (err) {
      clearInterval(timer);
      btn.disabled = false;
      if (otherBtn) otherBtn.disabled = false;
      btn.textContent = prevTxt;
      const errMsg =
        err?.name === "AbortError"
          ? "Timeout ao aguardar resposta do Ollama local (modelo demasiado lento em CPU)."
          : err?.message || "Falha ao resumir com Ollama.";
      setOllamaBanner("err", `Erro Ollama: ${errMsg}`);
      onToast?.(errMsg, "error");
    }
  });

  body.querySelector("#cdOllamaHandoffBtn")?.addEventListener("click", async (ev) => {
    const btn = ev.currentTarget;
    const otherBtn = body.querySelector("#cdOllamaSummarizeBtn");
    btn.disabled = true;
    if (otherBtn) otherBtn.disabled = true;
    const prevTxt = btn.textContent;
    const started = Date.now();
    const updateTick = () => {
      const sec = Math.floor((Date.now() - started) / 1000);
      btn.textContent = `Handoff (${sec}s)…`;
      setOllamaBanner(
        "running",
        `Ollama local a gerar Checkpoint + Prompt de Arranque offline (${sec}s)…`
      );
    };
    updateTick();
    const timer = setInterval(updateTick, 1000);
    try {
      const res = await summarizeChatOllama({ chatId: th.id, alsoCheckpoint: true, queueBoot: true });
      clearInterval(timer);
      try { await navigator.clipboard.writeText(res.boot_prompt || ""); } catch {}
      closeEditorSurface();
      onOpenUrl?.("https://gemini.google.com/app", th.title);
      onToast?.(`Checkpoint offline gerado em ${res.elapsedSec ?? "?"}s (${res.model})! Novo chat aberto.`);
    } catch (err) {
      clearInterval(timer);
      btn.disabled = false;
      if (otherBtn) otherBtn.disabled = false;
      btn.textContent = prevTxt;
      const errMsg =
        err?.name === "AbortError"
          ? "Timeout ao aguardar Handoff Offline do Ollama."
          : err?.message || "Falha ao gerar Handoff Offline.";
      setOllamaBanner("err", `Erro Ollama: ${errMsg}`);
      onToast?.(errMsg, "error");
    }
  });
  body.querySelector("#cdLinkParentBtn")?.addEventListener("click", async () => {
    const parentId = body.querySelector("#cdParentSelect")?.value;
    if (!parentId) {
      onToast?.("Escolhe primeiro o chat pai.", "warn");
      return;
    }
    try {
      await linkChatLineage({ parentChatId: parentId, childChatId: th.id });
      onToast?.("Linhagem ligada com sucesso!");
      openChatInspector(th.id, { folders: allFolders, onOpenUrl, onToast });
    } catch (err) {
      onToast?.(err.message || "Falha ao ligar linhagem.", "error");
    }
  });
  body.querySelectorAll("[data-boot-cp]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const cp = checkpoints.find((c) => String(c.id) === btn.dataset.bootCp);
      if (!cp?.boot_prompt) return;
      try {
        await requestBootFromCheckpoint({
          chatId: th.id,
          checkpointId: cp.id,
          bootPrompt: cp.boot_prompt,
          title: th.title,
        });
        try { await navigator.clipboard.writeText(cp.boot_prompt); } catch {}
        closeEditorSurface();
        onOpenUrl?.("https://gemini.google.com/app", th.title);
        onToast?.("Novo chat aberto — o Radar vai pré-preencher o Prompt de Arranque.");
      } catch (err) {
        onToast?.(err.message || "Falha ao preparar arranque.", "error");
      }
    });
  });
  body.querySelectorAll("[data-del-cp]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!confirm("Apagar este checkpoint do histórico local?")) return;
      try {
        await deleteChatCheckpoint(Number(btn.dataset.delCp));
        onToast?.("Checkpoint removido.");
        openChatInspector(th.id, { folders: allFolders, onOpenUrl, onToast });
      } catch (err) {
        onToast?.(err.message || "Falha ao apagar checkpoint.", "error");
      }
    });
  });
  body.querySelector("#cdCopyUrlBtn")?.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(th.url);
      onToast?.("URL do chat copiado.");
    } catch {
      onToast?.("Falha ao copiar URL.", "error");
    }
  });
  body.querySelector("#cdCancelBtn")?.addEventListener("click", closeEditorSurface);

  const toggleOrderBtn = body.querySelector("#cdToggleOrderBtn");
  const turnsBox = body.querySelector("#cdTurnsBox");
  toggleOrderBtn?.addEventListener("click", () => {
    newestFirst = !newestFirst;
    toggleOrderBtn.textContent = newestFirst ? "Ordem: Mais recentes" : "Ordem: Cronológica (início)";
    if (turnsBox) turnsBox.innerHTML = renderTurnsList(newestFirst);
  });

  body.querySelectorAll("[data-inspect-gen]").forEach((btn) => {
    btn.addEventListener("click", () => {
      openChatInspector(btn.dataset.inspectGen, { folders: allFolders, onOpenUrl, onToast });
    });
  });

  body.querySelectorAll("[data-copy-boot]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const cp = checkpoints.find((c) => String(c.id) === btn.dataset.copyBoot);
      if (!cp?.boot_prompt) return;
      try {
        await navigator.clipboard.writeText(cp.boot_prompt);
        onToast?.("Prompt de arranque copiado.");
      } catch {
        onToast?.("Falha ao copiar.", "error");
      }
    });
  });

  body.querySelector("#cdDeleteBtn")?.addEventListener("click", async () => {
    if (!confirm(`Remover "${th.title}" do índice local? (Não apaga o chat no Gemini Web.)`)) return;
    try {
      await updateChatThread({ chat_id: th.id, delete: true });
      closeEditorSurface();
      onToast?.("Chat removido do índice local.");
    } catch (err) {
      onToast?.(err.message || "Falha ao remover.", "error");
    }
  });

  body.querySelector("#chatDetailForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const title = body.querySelector("#cdTitle")?.value.trim();
    const folder_id = body.querySelector("#cdFolder")?.value;
    const status = body.querySelector("#cdStatus")?.value;
    const summary = body.querySelector("#cdSummary")?.value.trim();
    const current_state = body.querySelector("#cdCurrentState")?.value.trim();
    const decisions = (body.querySelector("#cdDecisions")?.value || "")
      .split("\n")
      .map((x) => x.replace(/^[-*•]\s*/, "").trim())
      .filter(Boolean);
    const notes = body.querySelector("#cdNotes")?.value.trim();
    const tags = (body.querySelector("#cdTags")?.value || "")
      .split(",")
      .map((x) => x.trim())
      .filter(Boolean);
    try {
      await updateChatThread({ chat_id: th.id, title, folder_id, status, summary, current_state, decisions, notes, tags });
      closeEditorSurface();
      onToast?.("Alterações guardadas.");
    } catch (err) {
      onToast?.(err.message || "Falha ao guardar.", "error");
    }
  });
}

let debouncedFtsRunner = null;

export function renderChatsView({ root, titleEl, subtitleEl, handlers }) {
  const st = getChatsState();
  const { onOpenUrl, onToast } = handlers || {};

  const prevActive = document.activeElement;
  const keepSearchFocus = Boolean(prevActive && prevActive.id === "chatsSearchInput");
  const selStart = keepSearchFocus ? prevActive.selectionStart : null;
  const selEnd = keepSearchFocus ? prevActive.selectionEnd : null;

  const f = st.filters;

  titleEl.textContent = "All The Chats";
  subtitleEl.textContent =
    st.bridgeOnline === true
      ? `Memória local privada (SQLite FTS5) · ${st.counts.pinnedInGemini} chats afixados no Gemini${f.pinnedOnly ? "" : ` · ${st.counts.total} no total`}`
      : "Gestão local e privada dos teus chats do Gemini Web";

  if (st.bridgeOnline === false) {
    root.innerHTML = `
      <div class="chats-offline-card">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:0.75rem;flex-wrap:wrap;">
          <h2 style="font-size:1.1rem;font-weight:750;">Ponte Local Privada Indisponível</h2>
          <span class="chats-bridge-pill is-offline"><span class="chats-bridge-dot"></span>Offline</span>
        </div>
        <p style="font-size:0.88rem;color:var(--text-secondary);line-height:1.55;">
          Por privacidade, os teus chats nunca são enviados para o GitHub Pages — residem apenas em
          <code>~/.local/share/ai-center/chat_os.db</code> e são servidos localmente em <code>127.0.0.1:8090</code>.
        </p>
        <p style="font-size:0.83rem;color:var(--text-muted);line-height:1.5;">
          No teu CachyOS, confirma que o serviço está ativo com:
          <code>systemctl --user restart ai-center-bridge.service</code>
        </p>
        <div style="display:flex;gap:0.55rem;flex-wrap:wrap;margin-top:0.25rem;">
          <button type="button" class="btn btn-primary btn-sm" id="chatsRetryBridgeBtn">Tentar ligar novamente</button>
        </div>
      </div>
    `;
    root.querySelector("#chatsRetryBridgeBtn")?.addEventListener("click", async () => {
      const ok = await refreshChats({ includeOllama: true });
      if (!ok) onToast?.("Ponte local ainda não responde em 127.0.0.1:8090.", "warn");
    });
    return;
  }

  const foldersMap = new Map(st.folders.map((fld) => [fld.id, fld]));
  const totalInFolders = st.folders.reduce((acc, fld) => acc + Number(fld.count || 0), 0);

  const folderPillsHtml = [
    `<button type="button" class="chats-folder-pill${f.folder === "all" ? " active" : ""}" data-folder="all" style="--folder-color:var(--accent)">
      <span class="chats-folder-dot"></span>
      <span>Todas</span>
      <span class="chats-folder-count">${totalInFolders}</span>
    </button>`,
    ...st.folders.map(
      (fld) => `
        <button type="button" class="chats-folder-pill${f.folder === fld.id ? " active" : ""}" data-folder="${escapeHtml(fld.id)}" style="--folder-color:${escapeHtml(fld.color || "#38bdf8")}">
          <span class="chats-folder-dot"></span>
          <span>${escapeHtml(fld.name)}</span>
          <span class="chats-folder-count">${fld.count || 0}</span>
        </button>
      `
    ),
  ].join("");

  const ftsActive = Boolean(f.q && f.q.trim().length >= 2);
  let ftsBlockHtml = "";
  if (ftsActive) {
    if (st.ftsLoading) {
      ftsBlockHtml = `
        <section class="chats-fts-section">
          <div class="chats-fts-head"><span>Pesquisa Full-Text (SQLite FTS5)</span><span>A pesquisar…</span></div>
        </section>
      `;
    } else if (st.ftsResults.length) {
      ftsBlockHtml = `
        <section class="chats-fts-section">
          <div class="chats-fts-head">
            <span>${st.ftsSemanticUsed ? "Pesquisa Híbrida (FTS5 + Semântica Ollama)" : "Resultados dentro dos chats (FTS5)"}</span>
            <span>${st.ftsResults.length} correspondência(s)</span>
          </div>
          <div class="chats-fts-list">
            ${st.ftsResults
              .map((hit) => {
                const fld = foldersMap.get(hit.folder_id);
                return `
                  <div class="chats-fts-hit">
                    <div class="chats-fts-hit-main">
                      <div class="chats-fts-hit-title">
                        <span>${escapeHtml(hit.title)}</span>
                        <span class="chat-gen-badge">v${hit.generation}</span>
                        ${renderMatchBadge(hit)}
                        ${fld ? `<span class="chat-tag">${escapeHtml(fld.name)}</span>` : ""}
                      </div>
                      <div class="chats-fts-snippet">${renderChatSnippetHtml(hit.snippet)}</div>
                    </div>
                    <div class="chats-fts-actions">
                      <button type="button" class="btn btn-outline btn-xs" data-fts-inspect="${escapeHtml(hit.chat_id)}">Inspecionar</button>
                      <button type="button" class="btn btn-primary btn-xs" data-fts-open="${escapeHtml(hit.url)}" data-fts-title="${escapeHtml(hit.title)}">Abrir ↗</button>
                    </div>
                  </div>
                `;
              })
              .join("")}
          </div>
        </section>
      `;
    }
  }

  const cardsHtml = st.threads.length
    ? st.threads
        .map((th) => {
          const fld = foldersMap.get(th.folder_id);
          const folderColor = fld?.color || "#38bdf8";
          const hasTurns = th.turns_count > 0;
          const completenessTxt = th.is_complete_history ? "Completo" : "Parcial";
          const folderSelectOpts = st.folders
            .map(
              (opt) =>
                `<option value="${escapeHtml(opt.id)}" ${opt.id === th.folder_id ? "selected" : ""}>${escapeHtml(opt.name)}</option>`
            )
            .join("");

          const gens = Array.isArray(th.generations) ? th.generations : [];
          const lineageStrip =
            gens.length > 1
              ? `
                <div class="chat-card-lineage-strip">
                  <span>Linhagem:</span>
                  ${gens
                    .map(
                      (g) =>
                        `<button type="button" class="chat-gen-link" data-inspect-id="${escapeHtml(g.id)}" title="${escapeHtml(g.title)}">v${g.generation}${g.status === "renewed" ? " ✓" : ""}</button>`
                    )
                    .join(" → ")}
                </div>
              `
              : "";

          const tagsHtml =
            th.tags && th.tags.length
              ? `<div class="chat-card-tags">${th.tags
                  .slice(0, 5)
                  .map((tag) => `<span class="chat-tag">#${escapeHtml(tag)}</span>`)
                  .join("")}</div>`
              : "";

          const metricsHtml = hasTurns
            ? `
                <span class="chat-pill health-${escapeHtml(th.context_health)}" title="Estimativa baseada nos turnos capturados (${completenessTxt})">
                  ${healthLabel(th.context_health)} · ${th.turns_count}t · ${fmtTokens(th.est_tokens)}
                </span>
                <span class="chat-pill act-${escapeHtml(th.activity_bucket)}">${fmtRelativeDays(th.days_since_activity)}</span>
                <span class="chat-pill">${completenessTxt}</span>
              `
            : `
                <span class="chat-pill health-unknown" title="Abre o chat no Gemini para capturar o histórico">Sem turnos</span>
                <span class="chat-pill act-${escapeHtml(th.activity_bucket)}">${fmtRelativeDays(th.days_since_activity)}</span>
              `;

          return `
            <article class="chat-card is-${escapeHtml(th.status)}" style="--chat-folder-color:${escapeHtml(folderColor)}">
              <div class="chat-card-head">
                <div class="chat-card-title-wrap">
                  <div class="chat-card-title">${escapeHtml(th.title)}</div>
                  <div class="chat-card-meta-badges">
                    <span class="chat-gen-badge">v${th.generation}</span>
                    ${!f.pinnedOnly && th.pinned_in_gemini ? '<span class="chat-status-badge is-pin-gem">Pin Gemini</span>' : ""}
                    ${th.status === "renewed" ? '<span class="chat-status-badge is-renewed">Renovado</span>' : ""}
                    ${th.status === "archived" ? '<span class="chat-status-badge">Arquivado</span>' : ""}
                  </div>
                </div>
                <button type="button" class="chat-card-star${th.pinned_in_hub ? " is-pinned" : ""}" data-pin-hub="${escapeHtml(th.id)}" data-pin-val="${th.pinned_in_hub ? "1" : "0"}" title="${th.pinned_in_hub ? "Remover destaque no AI Center" : "Destacar no topo do AI Center"}">
                  <svg class="icon"><use href="${th.pinned_in_hub ? "#i-star-fill" : "#i-star"}"></use></svg>
                </button>
              </div>

              <div class="chat-metrics-row">${metricsHtml}</div>

              ${th.summary || th.current_state || th.notes ? `<p class="chat-card-summary">${escapeHtml(th.summary || th.current_state || th.notes)}</p>` : ""}
              ${tagsHtml}
              ${lineageStrip}

              <div class="chat-card-footer">
                <select class="chat-folder-select" data-move-folder="${escapeHtml(th.id)}" aria-label="Mover pasta">
                  ${folderSelectOpts}
                </select>
                <div class="chat-card-btns">
                  ${th.status === "active" ? `<button type="button" class="btn btn-xs btn-renew-chat${th.context_health === "amber" || th.context_health === "red" ? " is-urgent" : ""}" data-renew-id="${escapeHtml(th.id)}" data-renew-title="${escapeHtml(th.title)}" title="Renovar chat (Checkpoint -> v${th.generation + 1})">Renovar</button>` : ""}
                  <button type="button" class="btn btn-outline btn-xs" data-inspect-id="${escapeHtml(th.id)}">Inspecionar</button>
                  <button type="button" class="btn btn-primary btn-xs" data-open-url="${escapeHtml(th.url)}" data-open-title="${escapeHtml(th.title)}">Abrir ↗</button>
                </div>
              </div>
            </article>
          `;
        })
        .join("")
    : `<div class="empty-state" style="padding:2rem;">
        ${st.loading ? "A carregar chats locais…" : "Nenhum chat encontrado com estes filtros. Abre o Gemini Web com o Radar ativo para sincronizar os chats afixados."}
       </div>`;

  root.innerHTML = `
    <div class="chats-view">
      <section class="chats-hero-bar">
        <div class="chats-hero-left">
          <span class="chats-bridge-pill is-online"><span class="chats-bridge-dot"></span>Ponte Local · FTS5</span>
          <span class="chats-stat-chip"><strong>${st.counts.pinnedInGemini}</strong> afixados</span>
          <span class="chats-stat-chip${st.counts.heavy > 0 ? " is-warn" : ""}"><strong>${st.counts.heavy}</strong> pesados</span>
          ${st.ollama?.reachable
            ? `<span class="chats-stat-chip" title="Modelos: ${escapeHtml(st.ollama.chatModel || "—")} · ${escapeHtml(st.ollama.embedModel || "—")}">Ollama OK · <strong>${st.embeddingsCount || 0}</strong> vetores</span>`
            : '<span class="chats-stat-chip" title="Inicia o Ollama para ativar pesquisa semântica e Ficha Viva">Ollama Offline</span>'}
        </div>
        <div class="chats-hero-actions">
          ${st.ollama?.reachable ? `<button type="button" class="btn btn-xs btn-ollama-local" id="chatsIndexEmbedBtn" ${st.indexingEmbeddings ? "disabled" : ""}>${st.indexingEmbeddings ? "A indexar vetores…" : "Indexar Vetores"}</button>` : ""}
          <button type="button" class="btn btn-xs btn-renew-chat" id="chatsMergeBtn">Fundir Chats</button>
          <button type="button" class="btn btn-outline btn-xs" id="chatsAddFolderBtn">+ Pasta</button>
          <button type="button" class="btn btn-outline btn-xs" id="chatsBackupBtn">Backup JSON</button>
          <button type="button" class="btn btn-secondary btn-xs" id="chatsRefreshBtn">Atualizar</button>
        </div>
      </section>

      <section class="chats-folders-bar" aria-label="Pastas de chats">${folderPillsHtml}</section>

      <section class="chats-controls-bar">
        <div class="chats-search-wrap">
          <svg class="icon"><use href="#i-search"></use></svg>
          <input
            type="search"
            id="chatsSearchInput"
            class="chats-search-input"
            value="${escapeHtml(f.q || "")}"
            placeholder="Pesquisar em títulos, tags, notas e todo o texto dos chats (FTS5)…"
            autocomplete="off"
          />
          ${f.q ? '<button type="button" class="chats-search-clear" id="chatsSearchClearBtn" title="Limpar">×</button>' : ""}
        </div>

        <div class="chats-filter-group">
          <button type="button" class="chats-chip-btn${f.pinnedOnly ? " active" : ""}" id="chatsPinnedOnlyBtn" title="Mostrar apenas chats afixados no Gemini">Só afixados</button>
          <button type="button" class="chats-chip-btn${f.activity === "active" ? " active" : ""}" data-act-filter="active">Ativos &lt;7d</button>
          <button type="button" class="chats-chip-btn${f.activity === "paused" ? " active" : ""}" data-act-filter="paused">Pausa 7–30d</button>
          <button type="button" class="chats-chip-btn${f.activity === "dormant" ? " active" : ""}" data-act-filter="dormant">Adormecidos</button>
          <button type="button" class="chats-chip-btn${f.health === "heavy" ? " active" : ""}" id="chatsHeavyBtn">Pesados</button>
          <select id="chatsStatusSelect" class="control-select" style="height:34px;font-size:0.78rem;" aria-label="Filtrar estado">
            <option value="active" ${f.status === "active" ? "selected" : ""}>Estado: Ativos</option>
            <option value="all" ${f.status === "all" ? "selected" : ""}>Estado: Todos</option>
            <option value="renewed" ${f.status === "renewed" ? "selected" : ""}>Estado: Renovados</option>
            <option value="archived" ${f.status === "archived" ? "selected" : ""}>Estado: Arquivados</option>
          </select>
          <button type="button" class="chats-chip-btn${f.grouped ? " active" : ""}" id="chatsGroupedBtn" title="Agrupar gerações v1 → v2 num só cartão">Linhagens</button>
        </div>
      </section>

      ${ftsBlockHtml}

      <section class="chats-grid" aria-label="Lista de chats">${cardsHtml}</section>
    </div>
  `;

  if (keepSearchFocus) {
    const nextSearch = root.querySelector("#chatsSearchInput");
    if (nextSearch) {
      nextSearch.focus();
      if (selStart !== null && selEnd !== null) {
        try {
          nextSearch.setSelectionRange(selStart, selEnd);
        } catch {
          // ignora
        }
      }
    }
  }

  root.querySelector("#chatsRefreshBtn")?.addEventListener("click", async () => {
    const ok = await refreshChats({ includeOllama: true });
    if (ok) onToast?.("Lista de chats atualizada.");
  });

  root.querySelector("#chatsBackupBtn")?.addEventListener("click", async () => {
    try {
      const res = await triggerPrivateChatBackup();
      onToast?.(`Backup privado guardado (${res.threads} chats, ${res.turns} turnos).`);
    } catch (err) {
      onToast?.(err.message || "Erro ao criar backup.", "error");
    }
  });

  root.querySelector("#chatsIndexEmbedBtn")?.addEventListener("click", async () => {
    try {
      const res = await indexChatEmbeddingsOllama({ force: false });
      onToast?.(`Vetores atualizados (${res.model}): +${res.indexed} indexados, ${res.skipped} já em cache.`);
    } catch (err) {
      onToast?.(err.message || "Falha ao indexar vetores no Ollama.", "error");
    }
  });

  root.querySelector("#chatsMergeBtn")?.addEventListener("click", () => {
    openMergeChatsModal({ onOpenUrl, onToast });
  });

  root.querySelector("#chatsAddFolderBtn")?.addEventListener("click", () => {
    openNewFolderModal(onToast);
  });

  root.querySelector("#chatsPinnedOnlyBtn")?.addEventListener("click", () => {
    updateChatsFilters({ pinnedOnly: !f.pinnedOnly }, { silent: true });
    refreshChats({ includeOllama: false });
  });

  root.querySelectorAll(".chats-folder-pill[data-folder]").forEach((btn) => {
    btn.addEventListener("click", () => {
      updateChatsFilters({ folder: btn.dataset.folder }, { silent: true });
      refreshChats({ includeOllama: false });
    });
  });

  root.querySelectorAll("[data-act-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = btn.dataset.actFilter;
      updateChatsFilters({ activity: f.activity === target ? "all" : target }, { silent: true });
      refreshChats({ includeOllama: false });
    });
  });

  root.querySelector("#chatsHeavyBtn")?.addEventListener("click", () => {
    updateChatsFilters({ health: f.health === "heavy" ? "all" : "heavy" }, { silent: true });
    refreshChats({ includeOllama: false });
  });

  root.querySelector("#chatsStatusSelect")?.addEventListener("change", (e) => {
    updateChatsFilters({ status: e.target.value }, { silent: true });
    refreshChats({ includeOllama: false });
  });

  root.querySelector("#chatsGroupedBtn")?.addEventListener("click", () => {
    updateChatsFilters({ grouped: !f.grouped }, { silent: true });
    refreshChats({ includeOllama: false });
  });

  if (!debouncedFtsRunner) {
    debouncedFtsRunner = debounce((val) => {
      refreshChats({ includeOllama: false });
      searchChatsFts(val, 15);
    }, 180);
  }

  const searchEl = root.querySelector("#chatsSearchInput");
  searchEl?.addEventListener("input", (e) => {
    const val = e.target.value;
    updateChatsFilters({ q: val }, { silent: true });
    debouncedFtsRunner(val);
  });

  root.querySelector("#chatsSearchClearBtn")?.addEventListener("click", () => {
    updateChatsFilters({ q: "" }, { silent: true });
    searchChatsFts("", 0);
    refreshChats({ includeOllama: false });
  });

  root.querySelectorAll("[data-pin-hub]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const next = btn.dataset.pinVal !== "1";
      try {
        await updateChatThread({ chat_id: btn.dataset.pinHub, pinned_in_hub: next });
      } catch (err) {
        onToast?.(err.message || "Falha ao fixar.", "error");
      }
    });
  });

  root.querySelectorAll("[data-move-folder]").forEach((sel) => {
    sel.addEventListener("change", async () => {
      try {
        await updateChatThread({ chat_id: sel.dataset.moveFolder, folder_id: sel.value });
        onToast?.("Pasta atualizada.");
      } catch (err) {
        onToast?.(err.message || "Falha ao mover pasta.", "error");
      }
    });
  });

  root.querySelectorAll("[data-renew-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      triggerRenewFlow(btn.dataset.renewId, btn.dataset.renewTitle, { onOpenUrl, onToast });
    });
  });

  root.querySelectorAll("[data-inspect-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      openChatInspector(btn.dataset.inspectId, { folders: st.folders, onOpenUrl, onToast });
    });
  });

  root.querySelectorAll("[data-fts-inspect]").forEach((btn) => {
    btn.addEventListener("click", () => {
      openChatInspector(btn.dataset.ftsInspect, { folders: st.folders, onOpenUrl, onToast });
    });
  });

  root.querySelectorAll("[data-open-url]").forEach((btn) => {
    btn.addEventListener("click", () => {
      onOpenUrl?.(btn.dataset.openUrl, btn.dataset.openTitle);
    });
  });

  root.querySelectorAll("[data-fts-open]").forEach((btn) => {
    btn.addEventListener("click", () => {
      onOpenUrl?.(btn.dataset.ftsOpen, btn.dataset.ftsTitle);
    });
  });
}
