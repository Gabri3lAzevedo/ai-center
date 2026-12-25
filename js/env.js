/**
 * AI Center v7.14 — Helpers Partilhados de Ambiente, Timestamps & Hashing (js/env.js)
 * Elimina duplicação entre chats.js, remoteSync.js e windowManager.js.
 */

export function isLocalBridgeHost() {
  if (typeof window === "undefined") return false;
  const h = window.location.hostname.toLowerCase();
  return h === "127.0.0.1" || h === "localhost" || h === "::1" || h.endsWith(".ts.net");
}

export function isMobileViewport() {
  if (typeof window === "undefined") return false;
  return Boolean(
    window.innerWidth <= 899 || window.matchMedia?.("(pointer: coarse)")?.matches
  );
}

export function isMobileRemoteClient() {
  if (typeof window === "undefined" || isLocalBridgeHost()) return false;
  return isMobileViewport();
}

export function toEpochMs(isoOrNum) {
  if (typeof isoOrNum === "number" && Number.isFinite(isoOrNum)) return isoOrNum;
  if (!isoOrNum) return 0;
  const ms = Date.parse(String(isoOrNum).trim());
  return Number.isFinite(ms) ? ms : 0;
}

export function fnv1aHash(str) {
  const s = String(str ?? "");
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}
