/**
 * AI Center v4.1 · Local FS Bridge & Safe Preview Builder
 * 1. Permite ligar diretamente a pasta local "Desafios/" no Chrome (File System Access API)
 *    com persistência do FileSystemDirectoryHandle em IndexedDB — funciona em GitHub Pages (HTTPS)
 *    sem precisar de servidor local.
 * 2. Gera Blob URLs limpas para pré-visualização em <iframe> em HTTPS (zero Mixed Content)
 *    e injeta um interceptor transparente para "desafio1_dataset_sujo.json" no Desafio 1.
 */

const DB_NAME = "ai_center_fs_v1";
const STORE_NAME = "handles";
const HANDLE_KEY = "desafiosDir";

const LAB_CANONICAL_FILES = {
  "d1-web-visual": "datapulse.html",
  "d2-physics-game": "orbital_slingshot.html",
  "d3-forensics": "fix_forensics.py",
};

const EFFORT_ID_TO_FOLDER = {
  low: "Low",
  medium: "Medium",
  high: "High",
  "extra-high": "Extra High",
};

const previewBlobCache = new Map(); // slotKey -> { sig, url }

export function hasFileSystemAccessSupport() {
  return typeof window !== "undefined" && typeof window.showDirectoryPicker === "function";
}

function openHandlesDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB indisponível."));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("Erro ao abrir IndexedDB."));
  });
}

export async function saveDirectoryHandle(handle) {
  const db = await openHandlesDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).put(handle, HANDLE_KEY);
    tx.oncomplete = () => {
      db.close();
      resolve(true);
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error("Falha ao guardar pasta."));
    };
  });
}

export async function loadSavedDirectoryHandle() {
  try {
    const db = await openHandlesDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(HANDLE_KEY);
      req.onsuccess = () => {
        db.close();
        resolve(req.result || null);
      };
      req.onerror = () => {
        db.close();
        reject(req.error);
      };
    });
  } catch {
    return null;
  }
}

export async function clearSavedDirectoryHandle() {
  try {
    const db = await openHandlesDb();
    await new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).delete(HANDLE_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
    });
  } catch {
    // ignora
  }
}

export async function queryHandlePermission(handle, mode = "readwrite") {
  if (!handle || typeof handle.queryPermission !== "function") return "denied";
  try {
    return await handle.queryPermission({ mode });
  } catch {
    return "denied";
  }
}

export async function requestHandlePermission(handle, mode = "readwrite") {
  if (!handle || typeof handle.requestPermission !== "function") return "denied";
  try {
    return await handle.requestPermission({ mode });
  } catch {
    return "denied";
  }
}

function sanitizeSeg(text) {
  return String(text || "").replace(/[\\/:*?"<>|]+/g, "").trim();
}

async function getSubDirSafe(parentHandle, name, create = false) {
  try {
    return await parentHandle.getDirectoryHandle(name, { create });
  } catch {
    return null;
  }
}

async function resolveDesafiosRootHandle(pickedHandle) {
  // Permite escolher quer a pasta "Desafios/" diretamente quer a pasta raiz "AI Center/"
  const sub = await getSubDirSafe(pickedHandle, "Desafios", false);
  return sub || pickedHandle;
}

export function extractCodeFromPasteClient(rawText, challengeId) {
  const text = String(rawText || "").replace(/\r\n/g, "\n").trim();
  if (!text) return "";
  if (challengeId === "d3-forensics") {
    if (
      text.startsWith("#!/") ||
      text.startsWith("import ") ||
      text.startsWith("from ") ||
      text.startsWith('"""')
    ) {
      return text + "\n";
    }
    const matches = Array.from(text.matchAll(/```(?:python|py)?\s*\n([\s\S]*?)```/gi));
    if (matches.length) {
      const best = matches.map((m) => m[1].trim()).sort((a, b) => b.length - a.length)[0];
      if (best) return best + "\n";
    }
    return text + "\n";
  }

  const low = text.trimStart().toLowerCase();
  if (low.startsWith("<!doctype") || low.startsWith("<html")) {
    return text + "\n";
  }
  const matches = Array.from(text.matchAll(/```(?:html|htm)?\s*\n([\s\S]*?)```/gi));
  if (matches.length) {
    const blocks = matches.map((m) => m[1].trim()).filter(Boolean);
    const htmlBlocks = blocks.filter((b) => /<html|<!doctype/i.test(b));
    const best = (htmlBlocks.length ? htmlBlocks : blocks).sort((a, b) => b.length - a.length)[0];
    if (best) return best + "\n";
  }
  return text + "\n";
}

export async function scanDirectoryHandle(pickedHandle, { challenges = [], models = [], effortLevels = [] }) {
  const rootHandle = await resolveDesafiosRootHandle(pickedHandle);
  const artifacts = {};
  const efforts = effortLevels.length
    ? effortLevels
    : [
        { id: "low", label: "Low" },
        { id: "medium", label: "Medium" },
        { id: "high", label: "High" },
        { id: "extra-high", label: "Extra High" },
      ];

  for (const ch of challenges) {
    const chId = String(ch.id || "");
    const chCode = sanitizeSeg(ch.code || chId);
    const chDir = await getSubDirSafe(rootHandle, chCode, false);
    if (!chDir) continue;

    const canonical = (LAB_CANONICAL_FILES[chId] || "").toLowerCase();
    const wantedExts = chId === "d3-forensics" ? [".py"] : [".html", ".htm"];

    for (const mdl of models) {
      const mId = String(mdl.id || "");
      const mName = sanitizeSeg(mdl.name || "");
      if (!mId || !mName) continue;
      const mDir = await getSubDirSafe(chDir, mName, false);
      if (!mDir) continue;

      for (const eff of efforts) {
        const effId = String(eff.id || "");
        const effFolder = EFFORT_ID_TO_FOLDER[effId] || sanitizeSeg(eff.label || "");
        const slotDir = await getSubDirSafe(mDir, effFolder, false);
        if (!slotDir) continue;

        const fileEntries = [];
        for await (const [name, entry] of slotDir.entries()) {
          if (entry.kind === "file" && !name.startsWith(".") && name !== ".labmeta.json") {
            fileEntries.push({ name, handle: entry });
          }
        }
        if (!fileEntries.length) continue;

        let chosen =
          fileEntries.find((f) => f.name.toLowerCase() === canonical) ||
          (chId !== "d3-forensics"
            ? fileEntries.find((f) => f.name.toLowerCase() === "index.html")
            : null) ||
          fileEntries.find((f) => wantedExts.some((ext) => f.name.toLowerCase().endsWith(ext))) ||
          fileEntries[0];

        const file = await chosen.handle.getFile();
        const textContent = await file.text();
        const ext = chosen.name.includes(".") ? "." + chosen.name.split(".").pop().toLowerCase() : "";
        const key = `${chId}::${mId}::${effId}`;

        artifacts[key] = {
          exists: true,
          challengeId: chId,
          modelId: mId,
          effortId: effId,
          filename: chosen.name,
          relUrl: "",
          bytes: file.size,
          lines: textContent ? textContent.split(/\r?\n/).length : 0,
          ext,
          kind: ext === ".py" ? "python" : "html",
          extraFilesCount: Math.max(0, fileEntries.length - 1),
          modifiedAt: new Date(file.lastModified).toISOString(),
          source: "fs-api",
          textContent,
        };
      }
    }
  }

  return artifacts;
}

export async function writeSlotFileViaHandle(
  pickedHandle,
  { challengeId, challengeCode, modelName, effortId, content, mode = "paste" }
) {
  const rootHandle = await resolveDesafiosRootHandle(pickedHandle);
  const chDir = await getSubDirSafe(rootHandle, sanitizeSeg(challengeCode), true);
  const mDir = await getSubDirSafe(chDir, sanitizeSeg(modelName), true);
  const effFolder = EFFORT_ID_TO_FOLDER[effortId] || "High";
  const slotDir = await getSubDirSafe(mDir, effFolder, true);

  const canonical = LAB_CANONICAL_FILES[challengeId] || "output.html";
  const finalText =
    mode === "paste"
      ? extractCodeFromPasteClient(content, challengeId)
      : String(content || "").replace(/\r\n/g, "\n");

  if (!finalText.trim()) {
    throw new Error("Conteúdo vazio.");
  }

  const fileHandle = await slotDir.getFileHandle(canonical, { create: true });
  const writable = await fileHandle.createWritable();
  await writable.write(finalText);
  await writable.close();

  return {
    ok: true,
    savedAs: canonical,
    bytes: new Blob([finalText]).size,
  };
}

export async function deleteSlotFileViaHandle(
  pickedHandle,
  { challengeId, challengeCode, modelName, effortId, filename }
) {
  const rootHandle = await resolveDesafiosRootHandle(pickedHandle);
  const chDir = await getSubDirSafe(rootHandle, sanitizeSeg(challengeCode), false);
  const mDir = chDir ? await getSubDirSafe(chDir, sanitizeSeg(modelName), false) : null;
  const effFolder = EFFORT_ID_TO_FOLDER[effortId] || "High";
  const slotDir = mDir ? await getSubDirSafe(mDir, effFolder, false) : null;
  if (!slotDir) return false;
  const targetName = filename || LAB_CANONICAL_FILES[challengeId] || "output.html";
  try {
    await slotDir.removeEntry(targetName);
    return true;
  } catch {
    return false;
  }
}

/* ==================== SAFE BLOB PREVIEW BUILDER (HTTPS / GIT PAGES) ==================== */
function decodeBase64Utf8(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    bytes[i] = bin.charCodeAt(i);
  }
  return new TextDecoder("utf-8").decode(bytes);
}

function injectDatasetFetchShim(rawHtml, challenge) {
  if (!challenge || challenge.id !== "d1-web-visual" || !challenge.attachment?.inlineBase64) {
    return rawHtml;
  }
  let datasetJson = "";
  try {
    datasetJson = decodeBase64Utf8(challenge.attachment.inlineBase64);
    JSON.parse(datasetJson);
  } catch {
    return rawHtml;
  }

  // Escapa </ para nunca quebrar a tag <script>
  const safeJsonLiteral = datasetJson.replace(/<\//g, "<\\/");
  const shim = `<script>(function(){try{var __d1=${safeJsonLiteral};var __of=window.fetch?window.fetch.bind(window):null;window.fetch=function(input,init){var u=typeof input==="string"?input:(input&&input.url?input.url:"");if(u&&u.indexOf("desafio1_dataset_sujo.json")!==-1){return Promise.resolve(new Response(JSON.stringify(__d1),{status:200,headers:{"Content-Type":"application/json; charset=utf-8"}}));}return __of?__of(input,init):Promise.reject(new Error("fetch"));};}catch(e){}})();</script>`;

  if (/<head[^>]*>/i.test(rawHtml)) {
    return rawHtml.replace(/<head([^>]*)>/i, `<head$1>${shim}`);
  }
  return shim + rawHtml;
}

export function buildPreviewBlobUrl(slotKey, rawHtml, challenge, signature = "") {
  const sig = `${signature}::${rawHtml.length}`;
  const cached = previewBlobCache.get(slotKey);
  if (cached && cached.sig === sig) {
    return cached.url;
  }
  if (cached?.url) {
    try {
      URL.revokeObjectURL(cached.url);
    } catch {
      // ignora
    }
  }
  const patchedHtml = injectDatasetFetchShim(rawHtml, challenge);
  const blob = new Blob([patchedHtml], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  previewBlobCache.set(slotKey, { sig, url });
  return url;
}

export function revokeAllPreviewUrls() {
  for (const entry of previewBlobCache.values()) {
    try {
      URL.revokeObjectURL(entry.url);
    } catch {
      // ignora
    }
  }
  previewBlobCache.clear();
}
