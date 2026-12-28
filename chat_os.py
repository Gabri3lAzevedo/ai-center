#!/usr/bin/env python3
"""
AI Center v8.7 "All The Chats" — Motor Local de Memória, Índice FTS5 e Linhagem (chat_os.py)
- Armazenamento estritamente privado em XDG (~/.local/share/ai-center/chat_os.db), fora do OneDrive e do Git.
- Autenticação local por token em ~/.config/ai-center/bridge.token (chmod 600).
- Zero dependências externas (100% stdlib Python + SQLite3 WAL + FTS5).
"""

from __future__ import annotations

from collections import Counter, OrderedDict
import unicodedata
import hashlib
import hmac
import json
import math
import os
import struct
import platform
import re
import secrets
import socket
import sqlite3
import subprocess
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

CHAT_OS_VERSION = "8.7"
SCHEMA_VERSION = "4"
VALID_STATUSES = {"active", "paused", "renewed", "archived"}
VALID_PLATFORMS = {"gemini", "claude", "chatgpt", "other"}
VALID_ROLES = {"user", "model", "system"}
VALID_CHECKPOINT_SOURCES = {"gemini", "ollama", "manual", "merge"}
SAFE_FOLDER_ID_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,47}$")
HEX_COLOR_RE = re.compile(r"^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$")

DEFAULT_FOLDERS: list[tuple[str, str, str, str, int]] = [
    ("iscte", "ISCTE / UCs", "graduation-cap", "#38bdf8", 10),
    ("projetos", "Projetos", "layers", "#a855f7", 20),
    ("sistema", "Sistema & PC", "terminal", "#10b981", 30),
    ("pessoal", "Pessoal", "compass", "#f59e0b", 40),
    ("utilitarios", "Utilitários", "sparkles", "#94a3b8", 50),
]

AUTO_FOLDER_RULES: list[tuple[str, re.Pattern[str]]] = [
    (
        "projetos",
        re.compile(
            r"\b(?:ai\s*center|ltdia\s*hub|deadlin(?:er|es)|tasks\s*dashboard|folderlauncher|violentmonkey|userscripts?)\b",
            re.IGNORECASE,
        ),
    ),
    (
        "sistema",
        re.compile(
            r"\b(?:linux|cachyos|arch\s*linux|pc|windows|kde|wayland|fish\s*shell|limine|btrfs|snapper|rclone|onedrive|ollama|chrome|dual[\s-]?boot)\b",
            re.IGNORECASE,
        ),
    ),
    (
        "iscte",
        re.compile(
            r"\b(?:mat(?:em[aá]tica)?|f\.?\s*a\.?\s*d\.?|an[aá]lise\s+de\s+dados|prog(?:rama[cç][aã]o)?|tot|trabalho,?\s*organiza[cç][oõ]es|aptt|apresenta[cç][oõ]es\s+em\s+p[uú]blico|tdia|iscte|design\s+thinking|bolsas|hor[aá]rios|trabalho\s+acad[eé]mico|aula\s+invertida|teste\s*\d+|exame)\b",
            re.IGNORECASE,
        ),
    ),
    (
        "pessoal",
        re.compile(
            r"\b(?:escuteiros|caminheiros|escola\s+de\s+condu[cç][aã]o|bom\s+condutor|gmail|gin[aá]sio|viagem|madeira|cabo\s+verde)\b",
            re.IGNORECASE,
        ),
    ),
]

GENERIC_TITLES = {"", "novo chat", "new chat", "gemini", "sem título", "untitled"}

_WRITE_LOCK = threading.RLock()
_EMBED_CACHE_LOCK = threading.RLock()
_INIT_DONE_PATHS: set[str] = set()
_TOKEN_CACHE: dict[str, Any] = {"path": "", "mtime_ns": -1, "token": ""}
_SUMMARIZE_LOCK = threading.Lock()
_SUMMARIZE_IN_FLIGHT: set[str] = set()
_AUTO_BACKUP_LOCK = threading.Lock()
_AUTO_SUMMARIZE_SEM = threading.Semaphore(1)
_AUTO_SUMMARIZE_LAST_ATTEMPT: dict[str, float] = {}
RENEW_SENTINEL_TEXT = "[AI CENTER · PROTOCOLO DE RENOVAÇÃO DE CHAT]"
_QUERY_EMBED_CACHE: OrderedDict[tuple[str, str], tuple[float, ...]] = OrderedDict()
_QUERY_EMBED_CACHE_MAX = 48

OLLAMA_PREF_CHAT_MODELS = (
    "llama3.1:8b",
    "llama3.1:latest",
    "llama3.1",
    "llama3.2",
    "qwen2.5:7b",
    "qwen2.5",
    "mistral",
    "gemma",
)
LLAMACPP_PREF_CHAT_MODELS = (
    "minicpm5-15b-a2.5b-abliterated",
    "minicpm5",
    "qwen3.6-35b-a3b",
)
OLLAMA_PREF_EMBED_MODELS = (
    "nomic-embed-text:latest",
    "nomic-embed-text",
    "mxbai-embed-large",
    "all-minilm",
    "bge-",
)


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def parse_iso_utc(raw: str | None) -> datetime | None:
    if not raw:
        return None
    try:
        s = raw.strip()
        if s.endswith("Z"):
            s = s[:-1] + "+00:00"
        dt = datetime.fromisoformat(s)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc)
    except Exception:
        return None


def _ensure_private_dir(path: Path) -> Path:
    path.mkdir(parents=True, exist_ok=True)
    if platform.system() != "Windows":
        try:
            os.chmod(path, 0o700)
        except OSError:
            pass
    return path


def _chmod_private_file(path: Path) -> None:
    if platform.system() != "Windows":
        try:
            os.chmod(path, 0o600)
        except OSError:
            pass


def get_xdg_data_dir() -> Path:
    if platform.system() == "Windows":
        base = Path(os.environ.get("LOCALAPPDATA", str(Path.home()))) / "AI-Center"
    else:
        base = Path(os.environ.get("XDG_DATA_HOME", str(Path.home() / ".local" / "share"))) / "ai-center"
    return _ensure_private_dir(base)


def get_xdg_config_dir() -> Path:
    if platform.system() == "Windows":
        base = Path(os.environ.get("APPDATA", str(Path.home()))) / "AI-Center"
    else:
        base = Path(os.environ.get("XDG_CONFIG_HOME", str(Path.home() / ".config"))) / "ai-center"
    return _ensure_private_dir(base)


def get_db_path() -> Path:
    override = os.environ.get("AI_CENTER_CHAT_DB", "").strip()
    if override:
        p = Path(override).expanduser().resolve()
        _ensure_private_dir(p.parent)
        return p
    return get_xdg_data_dir() / "chat_os.db"


def get_token_path() -> Path:
    override = os.environ.get("AI_CENTER_BRIDGE_TOKEN_PATH", "").strip()
    if override:
        p = Path(override).expanduser().resolve()
        _ensure_private_dir(p.parent)
        return p
    return get_xdg_config_dir() / "bridge.token"


def get_backups_dir() -> Path:
    return _ensure_private_dir(get_db_path().parent / "backups")


def get_radar_script_path() -> Path:
    return get_db_path().parent / "ai-center-gemini-radar.user.js"


def _atomic_write_private(path: Path, data: bytes) -> None:
    _ensure_private_dir(path.parent)
    fd, tmp_name = tempfile.mkstemp(prefix=f".{path.name}.", suffix=".tmp", dir=str(path.parent))
    tmp_path = Path(tmp_name)
    try:
        with os.fdopen(fd, "wb") as fh:
            fh.write(data)
            fh.flush()
            os.fsync(fh.fileno())
        _chmod_private_file(tmp_path)
        os.replace(str(tmp_path), str(path))
        _chmod_private_file(path)
    except Exception:
        tmp_path.unlink(missing_ok=True)
        raise


def get_or_create_bridge_token() -> str:
    tpath = get_token_path()
    path_str = str(tpath)
    try:
        st = tpath.stat()
        if _TOKEN_CACHE["path"] == path_str and _TOKEN_CACHE["mtime_ns"] == st.st_mtime_ns and _TOKEN_CACHE["token"]:
            return _TOKEN_CACHE["token"]
    except OSError:
        st = None

    with _WRITE_LOCK:
        if tpath.is_file():
            existing = tpath.read_text(encoding="utf-8", errors="ignore").strip()
            if len(existing) >= 24:
                _chmod_private_file(tpath)
                try:
                    _TOKEN_CACHE.update({"path": path_str, "mtime_ns": tpath.stat().st_mtime_ns, "token": existing})
                except OSError:
                    pass
                return existing
        token = secrets.token_urlsafe(32)
        _atomic_write_private(tpath, (token + "\n").encode("utf-8"))
        try:
            _TOKEN_CACHE.update({"path": path_str, "mtime_ns": tpath.stat().st_mtime_ns, "token": token})
        except OSError:
            pass
        return token


def verify_bridge_token(candidate: str | None) -> bool:
    if not candidate:
        return False
    expected = get_or_create_bridge_token()
    return hmac.compare_digest(candidate.strip(), expected)


def _default_platform_url(plat: str, ext_id: str) -> str:
    if plat == "gemini":
        return f"https://gemini.google.com/app/{ext_id}"
    if plat == "chatgpt":
        return f"https://chatgpt.com/c/{ext_id}"
    if plat == "claude":
        return f"https://claude.ai/chat/{ext_id}"
    return ""


def _sanitize_http_url(raw: str | None, fallback: str = "") -> str:
    """Aceita apenas URLs http:// ou https:// com host válido (bloqueia javascript:, data:, file:, etc.)."""
    s = re.sub(r"[\x00-\x1f\x7f]+", "", str(raw or "")).strip()[:512]
    if s:
        try:
            u = urllib.parse.urlsplit(s)
            if u.scheme.lower() in ("http", "https") and bool(u.netloc):
                return s
        except Exception:
            pass
    fb = re.sub(r"[\x00-\x1f\x7f]+", "", str(fallback or "")).strip()[:512]
    if fb:
        try:
            u = urllib.parse.urlsplit(fb)
            if u.scheme.lower() in ("http", "https") and bool(u.netloc):
                return fb
        except Exception:
            pass
    return ""


def _prune_old_handoffs(conn: sqlite3.Connection, now_dt: datetime | None = None) -> int:
    """Remove handoffs já finalizados (expired/consumed/superseded/cancelled) com mais de 24h."""
    cutoff = (
        ((now_dt or datetime.now(timezone.utc)) - timedelta(hours=24))
        .replace(microsecond=0)
        .isoformat()
        .replace("+00:00", "Z")
    )
    cur = conn.execute(
        "DELETE FROM pending_handoffs WHERE status != 'pending' AND created_at < ?",
        (cutoff,),
    )
    return int(cur.rowcount or 0)


def _fold_text(raw: str | None) -> str:
    """Normalização Unicode NFKD sem diacríticos + casefold (ex.: 'Análise' -> 'analise')."""
    if not raw:
        return ""
    decomposed = unicodedata.normalize("NFKD", raw)
    return "".join(ch for ch in decomposed if not unicodedata.combining(ch)).casefold()


def normalize_chat_id(raw_id: str, platform_name: str = "gemini") -> tuple[str, str, str]:
    plat = (platform_name or "gemini").strip().lower()
    if plat not in VALID_PLATFORMS:
        plat = "gemini"
    raw = (raw_id or "").strip()
    if ":" in raw:
        maybe_plat, rest = raw.split(":", 1)
        if maybe_plat.lower() in VALID_PLATFORMS and rest.strip():
            plat = maybe_plat.lower()
            raw = rest.strip()
    # Allow alphanumeric, hyphens, underscores (Gemini IDs are hex/base64-url strings)
    ext_id = re.sub(r"[^a-zA-Z0-9._-]", "", raw)[:128]
    if not ext_id:
        raise ValueError("external_id / chat_id inválido ou vazio.")
    return f"{plat}:{ext_id}", plat, ext_id


def auto_classify_folder(title: str) -> str:
    clean = (title or "").strip()
    if not clean:
        return "utilitarios"
    for folder_id, pattern in AUTO_FOLDER_RULES:
        if pattern.search(clean):
            return folder_id
    return "utilitarios"


VERSION_SUFFIX_RE = re.compile(r"\s*(?:\(\s*v\d+\s*\)|\bv\d+)\s*$", re.IGNORECASE)


def compute_versioned_title(parent_title: str, next_gen: int) -> str:
    """Preserva emoji e nome base do chat pai, aplicando o sufixo exato (v2), (v3), ..."""
    clean = (parent_title or "").strip()
    base = VERSION_SUFFIX_RE.sub("", clean).strip()
    if not base:
        base = clean or "Chat"
    gen = max(2, int(next_gen or 2))
    return f"{base} (v{gen})"[:240]


def compute_turn_hash(chat_id: str, role: str, content: str) -> str:
    norm = re.sub(r"\s+", " ", (content or "").strip())
    payload = f"{chat_id}|{role}|{norm}".encode("utf-8")
    return hashlib.sha256(payload).hexdigest()


def _connect() -> sqlite3.Connection:
    db_path = get_db_path()
    conn = sqlite3.connect(str(db_path), timeout=10.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA synchronous = NORMAL")
    conn.execute("PRAGMA busy_timeout = 5000")
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA recursive_triggers = ON")
    return conn


def init_db(force: bool = False) -> Path:
    db_path = get_db_path()
    key = str(db_path)
    if not force and key in _INIT_DONE_PATHS and db_path.is_file():
        return db_path
    with _WRITE_LOCK:
        if not force and key in _INIT_DONE_PATHS and db_path.is_file():
            return db_path
        conn = _connect()
        try:
            conn.execute("PRAGMA journal_mode = WAL")
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS meta (
                    key TEXT PRIMARY KEY,
                    value TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS folders (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    icon TEXT NOT NULL DEFAULT 'folder',
                    color TEXT NOT NULL DEFAULT '#38bdf8',
                    sort_order INTEGER NOT NULL DEFAULT 100,
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS chat_threads (
                    id TEXT PRIMARY KEY,
                    platform TEXT NOT NULL DEFAULT 'gemini',
                    external_id TEXT NOT NULL,
                    title TEXT NOT NULL,
                    title_locked INTEGER NOT NULL DEFAULT 0,
                    url TEXT NOT NULL,
                    folder_id TEXT NOT NULL DEFAULT 'utilitarios' REFERENCES folders(id),
                    folder_locked INTEGER NOT NULL DEFAULT 0,
                    status TEXT NOT NULL DEFAULT 'active',
                    lineage_root_id TEXT NOT NULL,
                    parent_chat_id TEXT,
                    generation INTEGER NOT NULL DEFAULT 1,
                    pinned_in_gemini INTEGER NOT NULL DEFAULT 0,
                    pinned_in_hub INTEGER NOT NULL DEFAULT 0,
                    sort_order INTEGER NOT NULL DEFAULT 0,
                    summary TEXT NOT NULL DEFAULT '',
                    current_state TEXT NOT NULL DEFAULT '',
                    decisions_json TEXT NOT NULL DEFAULT '[]',
                    tags_json TEXT NOT NULL DEFAULT '[]',
                    notes TEXT NOT NULL DEFAULT '',
                    linked_tool_id TEXT NOT NULL DEFAULT '',
                    linked_local_path TEXT NOT NULL DEFAULT '',
                    turns_count INTEGER NOT NULL DEFAULT 0,
                    total_chars INTEGER NOT NULL DEFAULT 0,
                    est_tokens INTEGER NOT NULL DEFAULT 0,
                    is_complete_history INTEGER NOT NULL DEFAULT 0,
                    first_seen_at TEXT NOT NULL,
                    last_activity_at TEXT NOT NULL,
                    last_synced_at TEXT NOT NULL,
                    last_summarized_at TEXT,
                    UNIQUE(platform, external_id)
                );

                CREATE INDEX IF NOT EXISTS idx_threads_folder ON chat_threads(folder_id);
                CREATE INDEX IF NOT EXISTS idx_threads_lineage ON chat_threads(lineage_root_id);
                CREATE INDEX IF NOT EXISTS idx_threads_last_act ON chat_threads(last_activity_at DESC);

                CREATE TABLE IF NOT EXISTS chat_turns (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    chat_id TEXT NOT NULL REFERENCES chat_threads(id) ON DELETE CASCADE,
                    turn_hash TEXT NOT NULL,
                    role TEXT NOT NULL,
                    seq_hint INTEGER NOT NULL DEFAULT 0,
                    content TEXT NOT NULL,
                    char_count INTEGER NOT NULL DEFAULT 0,
                    captured_at TEXT NOT NULL,
                    UNIQUE(chat_id, turn_hash)
                );

                CREATE INDEX IF NOT EXISTS idx_turns_chat_seq ON chat_turns(chat_id, seq_hint, id);

                CREATE VIRTUAL TABLE IF NOT EXISTS chat_turns_fts USING fts5(
                    content,
                    chat_id UNINDEXED,
                    role UNINDEXED,
                    content='chat_turns',
                    content_rowid='id',
                    tokenize="unicode61 remove_diacritics 2"
                );

                CREATE TRIGGER IF NOT EXISTS trg_chat_turns_ai AFTER INSERT ON chat_turns BEGIN
                    INSERT INTO chat_turns_fts(rowid, content, chat_id, role)
                    VALUES (new.id, new.content, new.chat_id, new.role);
                END;

                CREATE TRIGGER IF NOT EXISTS trg_chat_turns_ad AFTER DELETE ON chat_turns BEGIN
                    INSERT INTO chat_turns_fts(chat_turns_fts, rowid, content, chat_id, role)
                    VALUES ('delete', old.id, old.content, old.chat_id, old.role);
                END;

                CREATE TRIGGER IF NOT EXISTS trg_chat_turns_au AFTER UPDATE OF content, role ON chat_turns BEGIN
                    INSERT INTO chat_turns_fts(chat_turns_fts, rowid, content, chat_id, role)
                    VALUES ('delete', old.id, old.content, old.chat_id, old.role);
                    INSERT INTO chat_turns_fts(rowid, content, chat_id, role)
                    VALUES (new.id, new.content, new.chat_id, new.role);
                END;

                CREATE TABLE IF NOT EXISTS chat_checkpoints (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    chat_id TEXT NOT NULL REFERENCES chat_threads(id) ON DELETE CASCADE,
                    child_chat_id TEXT,
                    source TEXT NOT NULL DEFAULT 'gemini',
                    checkpoint_md TEXT NOT NULL DEFAULT '',
                    boot_prompt TEXT NOT NULL DEFAULT '',
                    summary_json TEXT NOT NULL DEFAULT '{}',
                    created_at TEXT NOT NULL
                );

                CREATE INDEX IF NOT EXISTS idx_checkpoints_chat ON chat_checkpoints(chat_id, created_at DESC);

                CREATE TABLE IF NOT EXISTS chat_embeddings (
                    chat_id TEXT PRIMARY KEY REFERENCES chat_threads(id) ON DELETE CASCADE,
                    model TEXT NOT NULL,
                    dim INTEGER NOT NULL,
                    vector_blob BLOB NOT NULL,
                    source_hash TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS pending_handoffs (
                    id TEXT PRIMARY KEY,
                    kind TEXT NOT NULL,
                    source_chat_id TEXT,
                    source_title TEXT NOT NULL DEFAULT '',
                    checkpoint_id INTEGER,
                    boot_prompt TEXT NOT NULL DEFAULT '',
                    extra_json TEXT NOT NULL DEFAULT '{}',
                    status TEXT NOT NULL DEFAULT 'pending',
                    created_at TEXT NOT NULL,
                    expires_at TEXT NOT NULL
                );

                CREATE INDEX IF NOT EXISTS idx_handoffs_status ON pending_handoffs(status, created_at DESC);

                CREATE TABLE IF NOT EXISTS chat_lifetime_ledger (
                    chat_id TEXT PRIMARY KEY,
                    platform TEXT NOT NULL DEFAULT 'gemini',
                    title TEXT NOT NULL DEFAULT '',
                    max_turns INTEGER NOT NULL DEFAULT 0,
                    max_chars INTEGER NOT NULL DEFAULT 0,
                    max_tokens INTEGER NOT NULL DEFAULT 0,
                    updated_at TEXT NOT NULL
                );

                CREATE INDEX IF NOT EXISTS idx_lifetime_platform ON chat_lifetime_ledger(platform);
                """
            )
            cols = {r["name"] for r in conn.execute("PRAGMA table_info(chat_threads)").fetchall()}
            if "title_locked" not in cols:
                conn.execute("ALTER TABLE chat_threads ADD COLUMN title_locked INTEGER NOT NULL DEFAULT 0")
            if "sort_order" not in cols:
                conn.execute("ALTER TABLE chat_threads ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0")
            lt_cols = {r["name"] for r in conn.execute("PRAGMA table_info(chat_lifetime_ledger)").fetchall()}
            if "title" not in lt_cols:
                conn.execute("ALTER TABLE chat_lifetime_ledger ADD COLUMN title TEXT NOT NULL DEFAULT ''")
            now = utc_now_iso()
            conn.execute(
                "INSERT OR REPLACE INTO meta(key, value) VALUES ('schema_version', ?)",
                (SCHEMA_VERSION,),
            )
            conn.execute(
                "INSERT OR IGNORE INTO meta(key, value) VALUES ('created_at', ?)",
                (now,),
            )
            for fid, fname, ficon, fcolor, forder in DEFAULT_FOLDERS:
                conn.execute(
                    """
                    INSERT OR IGNORE INTO folders(id, name, icon, color, sort_order, created_at)
                    VALUES (?, ?, ?, ?, ?, ?)
                    """,
                    (fid, fname, ficon, fcolor, forder, now),
                )
            _sync_lifetime_ledger_from_db_in_tx(conn, now)
            seeded_row = conn.execute(
                "SELECT value FROM meta WHERE key = 'lifetime_backups_seeded_v2'"
            ).fetchone()
            if seeded_row is None:
                _seed_lifetime_ledger_from_backups_in_tx(conn, now)
                conn.execute(
                    "INSERT OR REPLACE INTO meta(key, value) VALUES ('lifetime_backups_seeded_v2', '1')"
                )
            conn.commit()
        finally:
            conn.close()
        _chmod_private_file(db_path)
        get_or_create_bridge_token()
        _INIT_DONE_PATHS.add(key)
        return db_path


def _record_chat_lifetime_in_tx(
    conn: sqlite3.Connection,
    chat_id: str,
    platform: str,
    turns_count: int,
    total_chars: int,
    est_tokens: int,
    now: str,
    title: str = "",
) -> None:
    """Regista high-water mark monotónico + título por chat_id (nunca decresce nem duplica)."""
    t_cnt = max(0, int(turns_count or 0))
    c_cnt = max(0, int(total_chars or 0))
    tok_cnt = max(0, int(est_tokens or 0))
    if tok_cnt == 0 and c_cnt > 0:
        tok_cnt = max(1, c_cnt // 4)
    if t_cnt == 0 and c_cnt == 0 and tok_cnt == 0:
        return
    plat = (platform or "gemini").strip().lower()
    if plat not in VALID_PLATFORMS:
        plat = "gemini"
    clean_title = str(title or "").strip()[:240]
    if clean_title.lower() in GENERIC_TITLES:
        clean_title = ""
    conn.execute(
        """
        INSERT INTO chat_lifetime_ledger (chat_id, platform, title, max_turns, max_chars, max_tokens, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(chat_id) DO UPDATE SET
            platform = excluded.platform,
            title = CASE
                WHEN excluded.title != '' THEN excluded.title
                ELSE chat_lifetime_ledger.title
            END,
            max_turns = MAX(chat_lifetime_ledger.max_turns, excluded.max_turns),
            max_chars = MAX(chat_lifetime_ledger.max_chars, excluded.max_chars),
            max_tokens = MAX(chat_lifetime_ledger.max_tokens, excluded.max_tokens),
            updated_at = excluded.updated_at
        """,
        (chat_id, plat, clean_title, t_cnt, c_cnt, tok_cnt, now),
    )


def _sync_lifetime_ledger_from_db_in_tx(conn: sqlite3.Connection, now: str) -> None:
    """Sincroniza todos os chats atuais (incluindo títulos) para o ledger monotónico."""
    conn.execute(
        """
        INSERT INTO chat_lifetime_ledger (chat_id, platform, title, max_turns, max_chars, max_tokens, updated_at)
        SELECT id, platform, title, MAX(0, turns_count), MAX(0, total_chars), MAX(0, est_tokens), ?
        FROM chat_threads
        WHERE turns_count > 0 OR total_chars > 0 OR est_tokens > 0
        ON CONFLICT(chat_id) DO UPDATE SET
            platform = excluded.platform,
            title = CASE
                WHEN excluded.title != '' AND LOWER(excluded.title) NOT IN ('novo chat', 'new chat', 'gemini', 'untitled') THEN excluded.title
                WHEN chat_lifetime_ledger.title = '' THEN excluded.title
                ELSE chat_lifetime_ledger.title
            END,
            max_turns = MAX(chat_lifetime_ledger.max_turns, excluded.max_turns),
            max_chars = MAX(chat_lifetime_ledger.max_chars, excluded.max_chars),
            max_tokens = MAX(chat_lifetime_ledger.max_tokens, excluded.max_tokens),
            updated_at = excluded.updated_at
        """,
        (now,),
    )


def _seed_lifetime_ledger_from_backups_in_tx(conn: sqlite3.Connection, now: str) -> int:
    """Recupera histórico e títulos de chats já apagados a partir de backups privados JSON existentes."""
    recovered = 0
    bdir = get_backups_dir()
    if not bdir.is_dir():
        return 0
    for p in sorted(bdir.glob("chat_os_backup_*.json")):
        try:
            if p.stat().st_size > 64 * 1024 * 1024:
                continue
            raw_data = json.loads(p.read_text(encoding="utf-8"))
        except Exception:
            continue
        if not isinstance(raw_data, dict):
            continue
        for entry in (raw_data.get("lifetime_ledger") if isinstance(raw_data.get("lifetime_ledger"), list) else []):
            if not isinstance(entry, dict):
                continue
            raw_cid = str(entry.get("chat_id") or "").strip()
            if not raw_cid:
                continue
            try:
                cid, plat, _ = normalize_chat_id(raw_cid, str(entry.get("platform") or "gemini"))
            except ValueError:
                continue
            _record_chat_lifetime_in_tx(
                conn,
                cid,
                plat,
                int(entry.get("max_turns") or 0),
                int(entry.get("max_chars") or 0),
                int(entry.get("max_tokens") or 0),
                str(entry.get("updated_at") or now),
                title=str(entry.get("title") or ""),
            )
            recovered += 1
        for t in (raw_data.get("threads") if isinstance(raw_data.get("threads"), list) else []):
            if not isinstance(t, dict):
                continue
            raw_cid = str(t.get("id") or t.get("external_id") or "").strip()
            if not raw_cid:
                continue
            try:
                cid, plat, _ = normalize_chat_id(raw_cid, str(t.get("platform") or "gemini"))
            except ValueError:
                continue
            turns_c = int(t.get("turns_count") or 0)
            chars_c = int(t.get("total_chars") or 0)
            tok_c = int(t.get("est_tokens") or 0)
            if turns_c > 0 or chars_c > 0 or tok_c > 0:
                _record_chat_lifetime_in_tx(
                    conn,
                    cid,
                    plat,
                    turns_c,
                    chars_c,
                    tok_c,
                    now,
                    title=str(t.get("title") or ""),
                )
                recovered += 1
    return recovered


def get_lifetime_stats(conn: sqlite3.Connection | None = None, platform: str = "gemini", top_n: int = 5) -> dict[str, Any]:
    """Devolve o consumo global acumulado (turnos + tokens) e o Top N All-Time (incluindo chats apagados)."""
    close_after = conn is None
    if conn is None:
        init_db()
        conn = _connect()
    try:
        plat_filter = (platform or "gemini").strip().lower()
        top_limit = max(1, min(int(top_n or 5), 20))
        if plat_filter and plat_filter != "all":
            row = conn.execute(
                """
                SELECT COUNT(*) AS chats,
                       COALESCE(SUM(max_turns), 0) AS turns,
                       COALESCE(SUM(max_chars), 0) AS chars,
                       COALESCE(SUM(max_tokens), 0) AS tokens
                FROM chat_lifetime_ledger
                WHERE platform = ?
                """,
                (plat_filter,),
            ).fetchone()
            deleted_cnt = conn.execute(
                """
                SELECT COUNT(*)
                FROM chat_lifetime_ledger l
                LEFT JOIN chat_threads t ON t.id = l.chat_id
                WHERE l.platform = ? AND t.id IS NULL
                """,
                (plat_filter,),
            ).fetchone()[0]
            top_rows = conn.execute(
                """
                SELECT l.chat_id, l.platform,
                       COALESCE(NULLIF(t.title, ''), NULLIF(l.title, ''), l.chat_id) AS title,
                       l.max_turns, l.max_chars, l.max_tokens,
                       CASE WHEN t.id IS NULL THEN 1 ELSE 0 END AS is_deleted,
                       COALESCE(t.status, 'deleted') AS status
                FROM chat_lifetime_ledger l
                LEFT JOIN chat_threads t ON t.id = l.chat_id
                WHERE l.platform = ? AND (l.max_tokens > 0 OR l.max_turns > 0)
                ORDER BY l.max_tokens DESC, l.max_turns DESC
                LIMIT ?
                """,
                (plat_filter, top_limit),
            ).fetchall()
        else:
            row = conn.execute(
                """
                SELECT COUNT(*) AS chats,
                       COALESCE(SUM(max_turns), 0) AS turns,
                       COALESCE(SUM(max_chars), 0) AS chars,
                       COALESCE(SUM(max_tokens), 0) AS tokens
                FROM chat_lifetime_ledger
                """
            ).fetchone()
            deleted_cnt = conn.execute(
                """
                SELECT COUNT(*)
                FROM chat_lifetime_ledger l
                LEFT JOIN chat_threads t ON t.id = l.chat_id
                WHERE t.id IS NULL
                """
            ).fetchone()[0]
            top_rows = conn.execute(
                """
                SELECT l.chat_id, l.platform,
                       COALESCE(NULLIF(t.title, ''), NULLIF(l.title, ''), l.chat_id) AS title,
                       l.max_turns, l.max_chars, l.max_tokens,
                       CASE WHEN t.id IS NULL THEN 1 ELSE 0 END AS is_deleted,
                       COALESCE(t.status, 'deleted') AS status
                FROM chat_lifetime_ledger l
                LEFT JOIN chat_threads t ON t.id = l.chat_id
                WHERE l.max_tokens > 0 OR l.max_turns > 0
                ORDER BY l.max_tokens DESC, l.max_turns DESC
                LIMIT ?
                """,
                (top_limit,),
            ).fetchall()
    finally:
        if close_after:
            conn.close()

    top_chats = [
        {
            "chat_id": r["chat_id"],
            "platform": r["platform"],
            "title": r["title"],
            "turns": int(r["max_turns"] or 0),
            "chars": int(r["max_chars"] or 0),
            "tokens": int(r["max_tokens"] or 0),
            "deleted": bool(r["is_deleted"]),
            "status": r["status"],
        }
        for r in top_rows
    ]

    return {
        "platform": plat_filter or "all",
        "turns": int(row["turns"] or 0),
        "chars": int(row["chars"] or 0),
        "tokens": int(row["tokens"] or 0),
        "chats": int(row["chats"] or 0),
        "deletedChats": int(deleted_cnt or 0),
        "topChats": top_chats,
    }

def _parse_json_list(raw: str | None) -> list[Any]:
    try:
        val = json.loads(raw or "[]")
        return val if isinstance(val, list) else []
    except Exception:
        return []


def _parse_json_dict(raw: str | None) -> dict[str, Any]:
    try:
        val = json.loads(raw or "{}")
        return val if isinstance(val, dict) else {}
    except Exception:
        return {}


def _compute_context_health(turns_count: int, est_tokens: int) -> str:
    if turns_count <= 0:
        return "unknown"
    if est_tokens >= 400_000:
        return "red"
    if est_tokens >= 150_000:
        return "amber"
    return "green"


def _compute_thread_metrics(row: sqlite3.Row, now_dt: datetime) -> dict[str, Any]:
    d = dict(row)
    last_dt = parse_iso_utc(d.get("last_activity_at")) or now_dt
    days = max(0, int((now_dt - last_dt).total_seconds() // 86400))

    if days < 7:
        activity_bucket = "active"
    elif days <= 30:
        activity_bucket = "paused"
    else:
        activity_bucket = "dormant"

    turns_count = int(d.get("turns_count") or 0)
    est_tokens = int(d.get("est_tokens") or 0)
    is_complete = bool(d.get("is_complete_history"))

    context_health = _compute_context_health(turns_count, est_tokens)
    history_completeness = "metadata_only" if turns_count == 0 else ("complete" if is_complete else "partial")

    return {
        "id": d["id"],
        "platform": d["platform"],
        "external_id": d["external_id"],
        "title": d["title"],
        "title_locked": bool(d.get("title_locked", 0)),
        "url": d["url"],
        "folder_id": d["folder_id"],
        "folder_locked": bool(d["folder_locked"]),
        "status": d["status"],
        "lineage_root_id": d["lineage_root_id"],
        "parent_chat_id": d["parent_chat_id"],
        "generation": int(d["generation"]),
        "pinned_in_gemini": bool(d["pinned_in_gemini"]),
        "pinned_in_hub": bool(d["pinned_in_hub"]),
        "sort_order": int(d.get("sort_order") or 0),
        "summary": d["summary"],
        "current_state": d["current_state"],
        "decisions": _parse_json_list(d.get("decisions_json")),
        "tags": _parse_json_list(d.get("tags_json")),
        "notes": d["notes"],
        "linked_tool_id": d["linked_tool_id"],
        "linked_local_path": d["linked_local_path"],
        "turns_count": turns_count,
        "total_chars": int(d.get("total_chars") or 0),
        "est_tokens": est_tokens,
        "is_complete_history": is_complete,
        "history_completeness": history_completeness,
        "context_health": context_health,
        "activity_bucket": activity_bucket,
        "days_since_activity": days,
        "first_seen_at": d["first_seen_at"],
        "last_activity_at": d["last_activity_at"],
        "last_synced_at": d["last_synced_at"],
        "last_summarized_at": d["last_summarized_at"],
        "checkpoints_count": int(d["checkpoints_count"]) if "checkpoints_count" in d.keys() else 0,
    }


def _get_ollama_base() -> str:
    return os.environ.get("AI_CENTER_OLLAMA_URL", "http://127.0.0.1:11434").strip().rstrip("/") or "http://127.0.0.1:11434"


def _get_llamacpp_base() -> str:
    return os.environ.get("AI_CENTER_LLAMACPP_URL", "http://127.0.0.1:8081").strip().rstrip("/") or "http://127.0.0.1:8081"


def _probe_llamacpp_models(base: str) -> list[str]:
    host = "127.0.0.1"
    port = 8081
    try:
        u = urllib.parse.urlsplit(base)
        host = u.hostname or "127.0.0.1"
        port = u.port or (443 if u.scheme == "https" else 80)
    except Exception:
        pass
    try:
        with socket.create_connection((host, port), timeout=0.15):
            pass
        with urllib.request.urlopen(f"{base}/v1/models", timeout=0.8) as resp:
            payload = json.loads(resp.read().decode("utf-8", errors="replace"))
            data = payload.get("data") or []
            return [str(m.get("id", "")).strip() for m in data if m.get("id")]
    except Exception:
        return []


def _is_llamacpp_model_loaded(base: str, model_id: str) -> bool:
    """Devolve True se o modelo já estiver carregado (conservador em caso de erro)."""
    try:
        with urllib.request.urlopen(f"{base}/models", timeout=1.0) as resp:
            payload = json.loads(resp.read().decode("utf-8", errors="replace"))
        for m in payload.get("data") or []:
            if str(m.get("id", "")).strip() == model_id:
                status = m.get("status") or {}
                return str(status.get("value", "")).lower() == "loaded"
        return False
    except Exception:
        return True


def _unload_llamacpp_model(base: str, model_id: str) -> bool:
    """Descarrega um modelo carregado no router llama-server (liberta VRAM/RAM)."""
    try:
        body = json.dumps({"model": model_id}).encode("utf-8")
        req = urllib.request.Request(
            f"{base}/models/unload",
            data=body,
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=5.0) as resp:
            return 200 <= getattr(resp, "status", 200) < 300
    except Exception:
        return False


def _pick_ollama_model(models: list[str], preferred: tuple[str, ...], *, for_embed: bool) -> str:
    if not models:
        return ""
    lower_map = [(m, m.lower()) for m in models]
    for pref in preferred:
        p = pref.lower()
        for orig, low in lower_map:
            if low == p or low.startswith(p):
                if not for_embed and "-base" in low:
                    continue
                return orig
    if for_embed:
        for orig, low in lower_map:
            if "embed" in low:
                return orig
        return ""
    # For chat: avoid embed models and prefer instruct over -base models
    non_embed = [(o, l) for o, l in lower_map if "embed" not in l]
    instruct = [o for o, l in non_embed if "-base" not in l]
    if instruct:
        return instruct[0]
    return non_embed[0][0] if non_embed else ""


def _resolve_ollama_threads() -> int:
    """Seleciona threads ótimos para CPUs híbridos (ex.: Intel Core Ultra 9 185H: 6P+8E+2LPE)."""
    raw = os.environ.get("AI_CENTER_OLLAMA_THREADS", "").strip()
    if raw.isdigit():
        val = int(raw)
        if 1 <= val <= 64:
            return val
    logical = os.cpu_count() or 8
    # Evitar saturação de LP-E cores e contention de hyperthreading em inferência memory-bound
    return max(4, min(8, logical // 2))


_OLLAMA_QUICK_CACHE: dict[str, Any] = {"ts": 0.0, "base": "", "data": None}
_OLLAMA_QUICK_TTL_SEC = 8.0


def _check_ollama_quick(*, force: bool = False) -> dict[str, Any]:
    base = _get_ollama_base()
    now_mono = time.monotonic()
    if not force:
        with _EMBED_CACHE_LOCK:
            cached = _OLLAMA_QUICK_CACHE.get("data")
            if (
                cached is not None
                and _OLLAMA_QUICK_CACHE.get("base") == base
                and (now_mono - float(_OLLAMA_QUICK_CACHE.get("ts") or 0.0)) < _OLLAMA_QUICK_TTL_SEC
            ):
                return dict(cached)

    host = "127.0.0.1"
    port = 11434
    try:
        u = urllib.parse.urlsplit(base)
        host = u.hostname or "127.0.0.1"
        port = u.port or (443 if u.scheme == "https" else 80)
    except Exception:
        pass

    result: dict[str, Any]
    llama_base = _get_llamacpp_base()
    llama_models = _probe_llamacpp_models(llama_base)
    env_llama_model = os.environ.get("AI_CENTER_LLAMACPP_MODEL", "").strip()
    llama_chat = ""
    if llama_models:
        if env_llama_model and env_llama_model in llama_models:
            llama_chat = env_llama_model
        else:
            llama_chat = _pick_ollama_model(llama_models, LLAMACPP_PREF_CHAT_MODELS, for_embed=False)

    try:
        with socket.create_connection((host, port), timeout=0.2):
            pass
    except OSError:
        result = {
            "reachable": bool(llama_chat),
            "models": list(llama_models),
            "chatModel": llama_chat,
            "handoffModel": llama_chat,
            "chatBackend": "llama-cpp" if llama_chat else "",
            "embedModel": "",
            "numThread": _resolve_ollama_threads(),
        }
    else:
        try:
            with urllib.request.urlopen(f"{base}/api/tags", timeout=0.9) as resp:
                payload = json.loads(resp.read().decode("utf-8", errors="replace"))
                names = [m.get("name", "") for m in payload.get("models", []) if m.get("name")]
                env_chat = os.environ.get("AI_CENTER_OLLAMA_MODEL", "").strip()
                ollama_chat = env_chat if (env_chat and env_chat in names) else _pick_ollama_model(names, OLLAMA_PREF_CHAT_MODELS, for_embed=False)
                chosen_chat = llama_chat or ollama_chat
                env_handoff = os.environ.get("AI_CENTER_OLLAMA_HANDOFF_MODEL", "").strip()
                chosen_handoff = (
                    llama_chat
                    if (llama_chat and not env_handoff)
                    else (env_handoff if (env_handoff and env_handoff in names) else chosen_chat)
                )
                combined_models = list(dict.fromkeys([*llama_models, *names]))
                result = {
                    "reachable": True,
                    "models": combined_models,
                    "chatModel": chosen_chat,
                    "handoffModel": chosen_handoff,
                    "chatBackend": "llama-cpp" if (llama_chat and chosen_chat == llama_chat) else "ollama",
                    "embedModel": _pick_ollama_model(names, OLLAMA_PREF_EMBED_MODELS, for_embed=True),
                    "numThread": _resolve_ollama_threads(),
                }
        except Exception:
            result = {
                "reachable": bool(llama_chat),
                "models": list(llama_models),
                "chatModel": llama_chat,
                "handoffModel": llama_chat,
                "chatBackend": "llama-cpp" if llama_chat else "",
                "embedModel": "",
                "numThread": _resolve_ollama_threads(),
            }

    with _EMBED_CACHE_LOCK:
        _OLLAMA_QUICK_CACHE["ts"] = time.monotonic()
        _OLLAMA_QUICK_CACHE["base"] = base
        _OLLAMA_QUICK_CACHE["data"] = dict(result)
    return result


def get_chat_settings(conn: sqlite3.Connection | None = None) -> dict[str, Any]:
    """Lê preferências persistentes do motor local na tabela meta."""
    close_after = conn is None
    if conn is None:
        init_db()
        conn = _connect()
    try:
        rows = conn.execute(
            "SELECT key, value FROM meta WHERE key IN ('auto_daily_backup', 'auto_summarize_enabled', 'auto_summarize_min_delta', 'last_auto_backup_date')"
        ).fetchall()
        kv = {r["key"]: r["value"] for r in rows}
    finally:
        if close_after:
            conn.close()
    try:
        min_delta = max(2, min(40, int(kv.get("auto_summarize_min_delta") or 6)))
    except ValueError:
        min_delta = 6
    return {
        "autoDailyBackup": kv.get("auto_daily_backup", "1") != "0",
        "autoSummarize": kv.get("auto_summarize_enabled", "0") == "1",
        "autoSummarizeMinDelta": min_delta,
        "lastAutoBackupDate": kv.get("last_auto_backup_date", ""),
    }


def update_chat_settings(payload: dict[str, Any]) -> dict[str, Any]:
    """Atualiza preferências persistentes (backup diário automático e auto-Ficha Viva)."""
    init_db()
    updates: list[tuple[str, str]] = []
    if "autoDailyBackup" in payload:
        updates.append(("auto_daily_backup", "1" if payload["autoDailyBackup"] else "0"))
    if "autoSummarize" in payload:
        updates.append(("auto_summarize_enabled", "1" if payload["autoSummarize"] else "0"))
    if "autoSummarizeMinDelta" in payload:
        try:
            delta = max(2, min(40, int(payload["autoSummarizeMinDelta"])))
        except (TypeError, ValueError):
            delta = 6
        updates.append(("auto_summarize_min_delta", str(delta)))

    with _WRITE_LOCK:
        conn = _connect()
        try:
            for k, v in updates:
                conn.execute("INSERT OR REPLACE INTO meta(key, value) VALUES (?, ?)", (k, v))
            conn.commit()
            settings = get_chat_settings(conn)
        finally:
            conn.close()
    return {"ok": True, "settings": settings}


def _maybe_daily_auto_backup() -> None:
    """Garante 1 backup privado silencioso por dia UTC em background (sem travar a escrita)."""
    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")

    def _worker() -> None:
        if not _AUTO_BACKUP_LOCK.acquire(blocking=False):
            return
        try:
            st = get_chat_settings()
            if not st["autoDailyBackup"] or st["lastAutoBackupDate"] == today:
                return
            export_private_backup()
            with _WRITE_LOCK:
                conn = _connect()
                try:
                    conn.execute(
                        "INSERT OR REPLACE INTO meta(key, value) VALUES ('last_auto_backup_date', ?)",
                        (today,),
                    )
                    conn.commit()
                finally:
                    conn.close()
        except Exception:
            pass
        finally:
            _AUTO_BACKUP_LOCK.release()

    threading.Thread(target=_worker, name="chat-daily-backup", daemon=True).start()


def _maybe_background_auto_summarize(chat_id: str, total_turns: int, inserted: int) -> None:
    """Atualiza Ficha Viva em background via Ollama quando ativado e há turnos novos suficientes."""
    if inserted <= 0 or total_turns < 4:
        return
    now_mono = time.monotonic()
    last_try = _AUTO_SUMMARIZE_LAST_ATTEMPT.get(chat_id, 0.0)
    if now_mono - last_try < 300.0:
        return

    def _worker() -> None:
        if not _AUTO_SUMMARIZE_SEM.acquire(blocking=False):
            return
        try:
            st = get_chat_settings()
            if not st["autoSummarize"]:
                return
            conn = _connect()
            try:
                row = conn.execute(
                    "SELECT summary, turns_count, last_summarized_at FROM chat_threads WHERE id = ?",
                    (chat_id,),
                ).fetchone()
                if row is None:
                    return
                has_summary = bool((row["summary"] or "").strip())
                if has_summary:
                    last_sum = row["last_summarized_at"] or ""
                    if last_sum:
                        new_since = conn.execute(
                            "SELECT COUNT(*) FROM chat_turns WHERE chat_id = ? AND captured_at > ?",
                            (chat_id, last_sum),
                        ).fetchone()[0]
                        if int(new_since or 0) < int(st["autoSummarizeMinDelta"]):
                            return
                    elif inserted < int(st["autoSummarizeMinDelta"]):
                        return
            finally:
                conn.close()

            ol = _check_ollama_quick()
            if not ol.get("reachable") or not ol.get("chatModel"):
                return
            _AUTO_SUMMARIZE_LAST_ATTEMPT[chat_id] = time.monotonic()
            summarize_chat_ollama({
                "chat_id": chat_id,
                "also_checkpoint": False,
                "queue_boot": False,
                "skip_embed": False,
                "auto_unload": True,
            })
        except Exception:
            pass
        finally:
            _AUTO_SUMMARIZE_SEM.release()

    threading.Thread(target=_worker, name=f"auto-sum-{chat_id[:16]}", daemon=True).start()


def get_health(include_ollama: bool = True) -> dict[str, Any]:
    init_db()
    conn = _connect()
    try:
        schema_ver = (
            conn.execute("SELECT value FROM meta WHERE key = 'schema_version'").fetchone() or {"value": SCHEMA_VERSION}
        )["value"]
        stats = {
            "threads": conn.execute("SELECT COUNT(*) FROM chat_threads").fetchone()[0],
            "pinnedThreads": conn.execute(
                "SELECT COUNT(*) FROM chat_threads WHERE status = 'active' AND (pinned_in_gemini = 1 OR pinned_in_hub = 1 OR parent_chat_id IS NOT NULL)"
            ).fetchone()[0],
            "activeThreads": conn.execute("SELECT COUNT(*) FROM chat_threads WHERE status = 'active'").fetchone()[0],
            "renewedThreads": conn.execute("SELECT COUNT(*) FROM chat_threads WHERE status = 'renewed'").fetchone()[0],
            "turns": conn.execute("SELECT COUNT(*) FROM chat_turns").fetchone()[0],
            "checkpoints": conn.execute("SELECT COUNT(*) FROM chat_checkpoints").fetchone()[0],
            "folders": conn.execute("SELECT COUNT(*) FROM folders").fetchone()[0],
            "embeddings": conn.execute("SELECT COUNT(*) FROM chat_embeddings").fetchone()[0],
        }
        fts_ok = True
        try:
            conn.execute("SELECT count(*) FROM chat_turns_fts").fetchone()
        except sqlite3.Error:
            fts_ok = False
        now_iso = utc_now_iso()
        pending_handoffs_cnt = conn.execute(
            "SELECT COUNT(*) FROM pending_handoffs WHERE status = 'pending' AND expires_at > ?",
            (now_iso,),
        ).fetchone()[0]
        chat_settings = get_chat_settings(conn)
        lifetime = get_lifetime_stats(conn, platform="gemini")
    finally:
        conn.close()

    out: dict[str, Any] = {
        "ok": True,
        "version": CHAT_OS_VERSION,
        "schemaVersion": schema_ver,
        "dbPath": str(get_db_path()),
        "tokenConfigured": get_token_path().is_file(),
        "radarScriptPresent": get_radar_script_path().is_file(),
        "fts5Ready": fts_ok,
        "pendingHandoffs": pending_handoffs_cnt,
        "stats": stats,
        "settings": chat_settings,
        "lifetime": lifetime,
    }
    if include_ollama:
        out["ollama"] = _check_ollama_quick()
    return out


def list_folders(conn: sqlite3.Connection | None = None, pinned_only: bool = True, grouped: bool = True) -> list[dict[str, Any]]:
    close_after = conn is None
    if conn is None:
        init_db()
        conn = _connect()
    try:
        pin_clause = "AND (t.pinned_in_gemini = 1 OR t.pinned_in_hub = 1 OR t.parent_chat_id IS NOT NULL)" if pinned_only else ""
        count_expr = "COUNT(DISTINCT COALESCE(NULLIF(t.lineage_root_id, ''), t.id))" if grouped else "COUNT(*)"
        rows = conn.execute(
            f"""
            SELECT f.id, f.name, f.icon, f.color, f.sort_order,
                   (SELECT {count_expr} FROM chat_threads t
                    WHERE t.folder_id = f.id AND t.status = 'active' {pin_clause}) AS count
            FROM folders f
            ORDER BY f.sort_order ASC, f.name ASC
            """
        ).fetchall()
        return [dict(r) for r in rows]
    finally:
        if close_after:
            conn.close()


def sync_sidebar(payload: dict[str, Any]) -> dict[str, Any]:
    init_db()
    platform_name = str(payload.get("platform") or "gemini").strip().lower()
    if platform_name not in VALID_PLATFORMS:
        platform_name = "gemini"
    raw_chats = payload.get("chats")
    if not isinstance(raw_chats, list):
        raise ValueError("Campo 'chats' deve ser uma lista.")

    only_pinned = bool(payload.get("only_pinned", True))
    now = utc_now_iso()
    created = 0
    updated = 0
    pruned = 0
    seen_ids: set[str] = set()

    with _WRITE_LOCK:
        conn = _connect()
        try:
            for item in raw_chats[:500]:
                if not isinstance(item, dict):
                    continue
                pinned = 1 if item.get("pinned_in_gemini") else 0
                if only_pinned and not pinned:
                    continue
                raw_id = str(item.get("id") or item.get("external_id") or "").strip()
                if not raw_id:
                    continue
                try:
                    chat_id, plat, ext_id = normalize_chat_id(raw_id, platform_name)
                except ValueError:
                    continue
                seen_ids.add(chat_id)
                title = str(item.get("title") or "").strip()[:240] or "Novo chat"
                url = _sanitize_http_url(item.get("url"), _default_platform_url(plat, ext_id))

                existing = conn.execute(
                    "SELECT id, title, title_locked, folder_id, folder_locked FROM chat_threads WHERE id = ?",
                    (chat_id,),
                ).fetchone()

                if existing is None:
                    folder_id = auto_classify_folder(title)
                    conn.execute(
                        """
                        INSERT INTO chat_threads (
                            id, platform, external_id, title, url, folder_id, folder_locked,
                            status, lineage_root_id, parent_chat_id, generation,
                            pinned_in_gemini, first_seen_at, last_activity_at, last_synced_at
                        ) VALUES (?, ?, ?, ?, ?, ?, 0, 'active', ?, NULL, 1, ?, ?, ?, ?)
                        """,
                        (chat_id, plat, ext_id, title, url, folder_id, chat_id, pinned, now, now, now),
                    )
                    created += 1
                else:
                    if existing["title_locked"] and existing["title"].strip().lower() not in GENERIC_TITLES:
                        new_title = existing["title"]
                    else:
                        new_title = title if title.lower() not in GENERIC_TITLES else existing["title"]
                    new_folder = existing["folder_id"]
                    if not existing["folder_locked"] and existing["title"].strip().lower() in GENERIC_TITLES and new_title.lower() not in GENERIC_TITLES:
                        new_folder = auto_classify_folder(new_title)
                    conn.execute(
                        """
                        UPDATE chat_threads
                        SET title = ?, url = COALESCE(NULLIF(?, ''), url),
                            folder_id = ?, pinned_in_gemini = ?, last_synced_at = ?
                        WHERE id = ?
                        """,
                        (new_title, url, new_folder, pinned, now, chat_id),
                    )
                    updated += 1

            # If sync reports complete sidebar snapshot, unpin chats no longer pinned in sidebar
            # Guard against truncation when raw_chats exceeds the 500-item cap
            is_truncated = len(raw_chats) > 500
            if payload.get("full_sidebar") and seen_ids and not is_truncated:
                placeholders = ",".join("?" for _ in seen_ids)
                conn.execute(
                    f"""
                    UPDATE chat_threads
                    SET pinned_in_gemini = 0
                    WHERE platform = ? AND pinned_in_gemini = 1 AND id NOT IN ({placeholders})
                    """,
                    [platform_name, *seen_ids],
                )
                if only_pinned:
                    cur_p = conn.execute(
                        """
                        DELETE FROM chat_threads
                        WHERE platform = ?
                          AND pinned_in_gemini = 0
                          AND pinned_in_hub = 0
                          AND turns_count = 0
                          AND status = 'active'
                          AND parent_chat_id IS NULL
                          AND notes = ''
                          AND summary = ''
                          AND id NOT IN (SELECT chat_id FROM chat_checkpoints)
                        """,
                        (platform_name,),
                    )
                    pruned = cur_p.rowcount

            conn.commit()
        finally:
            conn.close()

    return {
        "ok": True,
        "created": created,
        "updated": updated,
        "pruned": pruned,
        "truncated": is_truncated,
        "totalReceived": len(seen_ids),
        "syncedAt": now,
    }


def ingest_turns(payload: dict[str, Any]) -> dict[str, Any]:
    init_db()
    platform_name = str(payload.get("platform") or "gemini").strip().lower()
    raw_id = str(payload.get("chat_id") or payload.get("id") or payload.get("external_id") or "").strip()
    chat_id, plat, ext_id = normalize_chat_id(raw_id, platform_name)

    title = str(payload.get("title") or "").strip()[:240]
    url = _sanitize_http_url(payload.get("url"), _default_platform_url(plat, ext_id))
    is_complete = 1 if payload.get("is_complete_history") else 0
    auth_seq_mode = bool(is_complete or payload.get("authoritative_seq"))
    pinned = payload.get("pinned_in_gemini")
    turns = payload.get("turns")
    if not isinstance(turns, list):
        raise ValueError("Campo 'turns' deve ser uma lista.")

    now = utc_now_iso()
    inserted = 0
    skipped = 0

    with _WRITE_LOCK:
        conn = _connect()
        try:
            existing = conn.execute(
                "SELECT id, title, title_locked, folder_id, folder_locked, is_complete_history, pinned_in_gemini FROM chat_threads WHERE id = ?",
                (chat_id,),
            ).fetchone()

            if existing is None:
                eff_title = title or "Novo chat"
                folder_id = auto_classify_folder(eff_title)
                conn.execute(
                    """
                    INSERT INTO chat_threads (
                        id, platform, external_id, title, url, folder_id, folder_locked,
                        status, lineage_root_id, parent_chat_id, generation,
                        pinned_in_gemini, is_complete_history,
                        first_seen_at, last_activity_at, last_synced_at
                    ) VALUES (?, ?, ?, ?, ?, ?, 0, 'active', ?, NULL, 1, ?, ?, ?, ?, ?)
                    """,
                    (chat_id, plat, ext_id, eff_title, url, folder_id, chat_id, 1 if pinned else 0, is_complete, now, now, now),
                )
            else:
                eff_title = existing["title"]
                new_folder = existing["folder_id"]
                if title and title.lower() not in GENERIC_TITLES and not existing["title_locked"]:
                    eff_title = title
                    if not existing["folder_locked"] and existing["title"].strip().lower() in GENERIC_TITLES:
                        new_folder = auto_classify_folder(title)
                eff_pinned = existing["pinned_in_gemini"] if pinned is None else (1 if pinned else 0)
                eff_complete = 1 if (existing["is_complete_history"] or is_complete) else 0
                conn.execute(
                    """
                    UPDATE chat_threads
                    SET title = ?, url = COALESCE(NULLIF(?, ''), url),
                        folder_id = ?, pinned_in_gemini = ?,
                        is_complete_history = ?, last_synced_at = ?
                    WHERE id = ?
                    """,
                    (eff_title, url, new_folder, eff_pinned, eff_complete, now, chat_id),
                )

            prev_tail_row = conn.execute(
                "SELECT turn_hash FROM chat_turns WHERE chat_id = ? ORDER BY seq_hint DESC, id DESC LIMIT 1",
                (chat_id,),
            ).fetchone()
            prev_tail_hash = prev_tail_row["turn_hash"] if prev_tail_row else ""
            prev_had_turns = prev_tail_row is not None

            max_seq_row = conn.execute(
                "SELECT COALESCE(MAX(seq_hint), -1) AS mx FROM chat_turns WHERE chat_id = ?",
                (chat_id,),
            ).fetchone()
            next_seq = int(max_seq_row["mx"]) + 1 if max_seq_row else 0

            existing_hashes = {
                r["turn_hash"]
                for r in conn.execute("SELECT turn_hash FROM chat_turns WHERE chat_id = ?", (chat_id,)).fetchall()
            }
            seen_batch_hashes: set[str] = set()
            complete_batch: list[tuple[Any, ...]] = []
            incremental_batch: list[tuple[Any, ...]] = []

            for idx, turn in enumerate(turns[:5000]):
                if not isinstance(turn, dict):
                    continue
                role = str(turn.get("role") or "user").strip().lower()
                if role not in VALID_ROLES:
                    role = "user"
                content = str(turn.get("content") or "").strip()
                if not content:
                    continue
                if len(content) > 250_000:
                    content = content[:250_000]
                thash = compute_turn_hash(chat_id, role, content)

                if auth_seq_mode:
                    auth_seq = int(turn.get("seq_hint") if turn.get("seq_hint") is not None else idx)
                    complete_batch.append((chat_id, thash, role, auth_seq, content, len(content), now))
                    if thash in existing_hashes or thash in seen_batch_hashes:
                        skipped += 1
                    else:
                        inserted += 1
                        seen_batch_hashes.add(thash)
                else:
                    if thash in existing_hashes or thash in seen_batch_hashes:
                        skipped += 1
                    else:
                        incremental_batch.append((chat_id, thash, role, next_seq, content, len(content), now))
                        inserted += 1
                        next_seq += 1
                        seen_batch_hashes.add(thash)

            if complete_batch:
                conn.executemany(
                    """
                    INSERT INTO chat_turns (chat_id, turn_hash, role, seq_hint, content, char_count, captured_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(chat_id, turn_hash) DO UPDATE SET seq_hint = excluded.seq_hint
                    """,
                    complete_batch,
                )
            elif incremental_batch:
                conn.executemany(
                    """
                    INSERT OR IGNORE INTO chat_turns (chat_id, turn_hash, role, seq_hint, content, char_count, captured_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?)
                    """,
                    incremental_batch,
                )

            agg = conn.execute(
                "SELECT COUNT(*) AS cnt, COALESCE(SUM(char_count), 0) AS chars FROM chat_turns WHERE chat_id = ?",
                (chat_id,),
            ).fetchone()
            cnt = int(agg["cnt"])
            chars = int(agg["chars"])
            est_tokens = max(1, chars // 4) if chars > 0 else 0

            new_tail_row = conn.execute(
                "SELECT turn_hash FROM chat_turns WHERE chat_id = ? ORDER BY seq_hint DESC, id DESC LIMIT 1",
                (chat_id,),
            ).fetchone()
            new_tail_hash = new_tail_row["turn_hash"] if new_tail_row else ""
            # Só atualizar last_activity_at se houver novo turno no fim (ou 1.ª captura),
            # não quando uma importação retroativa carrega mensagens antigas para trás!
            is_retroactive_backfill = bool(auth_seq_mode and prev_had_turns and new_tail_hash == prev_tail_hash)

            if inserted > 0 and not is_retroactive_backfill:
                conn.execute(
                    """
                    UPDATE chat_threads
                    SET turns_count = ?, total_chars = ?, est_tokens = ?,
                        last_activity_at = ?, last_synced_at = ?
                    WHERE id = ?
                    """,
                    (cnt, chars, est_tokens, now, now, chat_id),
                )
            else:
                conn.execute(
                    """
                    UPDATE chat_threads
                    SET turns_count = ?, total_chars = ?, est_tokens = ?, last_synced_at = ?
                    WHERE id = ?
                    """,
                    (cnt, chars, est_tokens, now, chat_id),
                )

            eff_lt_title = title or (existing["title"] if existing is not None else "")
            _record_chat_lifetime_in_tx(conn, chat_id, plat, cnt, chars, est_tokens, now, title=eff_lt_title)

            # Optional lineage linking if child was spawned from a renewal handoff
            parent_raw = str(payload.get("parent_chat_id") or "").strip()
            if parent_raw:
                _link_lineage_in_tx(conn, parent_raw, chat_id, now)

            row = conn.execute(
                """
                SELECT t.*, (SELECT COUNT(*) FROM chat_checkpoints c WHERE c.chat_id = t.id) AS checkpoints_count
                FROM chat_threads t WHERE t.id = ?
                """,
                (chat_id,),
            ).fetchone()
            conn.commit()
        finally:
            conn.close()

    if inserted > 0:
        _maybe_daily_auto_backup()
        _maybe_background_auto_summarize(chat_id, cnt, inserted)

    return {
        "ok": True,
        "chat_id": chat_id,
        "inserted": inserted,
        "skipped": skipped,
        "thread": _compute_thread_metrics(row, datetime.now(timezone.utc)),
    }


def _link_lineage_in_tx(conn: sqlite3.Connection, parent_raw: str, child_chat_id: str, now: str) -> None:
    try:
        parent_id, _, _ = normalize_chat_id(parent_raw, "gemini")
    except ValueError:
        return
    if parent_id == child_chat_id:
        return
    parent = conn.execute("SELECT * FROM chat_threads WHERE id = ?", (parent_id,)).fetchone()
    if parent is None:
        return
    root_id = parent["lineage_root_id"] or parent["id"]
    next_gen = int(parent["generation"] or 1) + 1
    conn.execute(
        """
        UPDATE chat_threads
        SET lineage_root_id = ?, parent_chat_id = ?, generation = ?,
            folder_id = ?, folder_locked = ?, pinned_in_hub = ?, sort_order = ?,
            summary = CASE WHEN summary = '' THEN ? ELSE summary END,
            current_state = CASE WHEN current_state = '' THEN ? ELSE current_state END,
            decisions_json = CASE WHEN decisions_json = '[]' THEN ? ELSE decisions_json END,
            tags_json = CASE WHEN tags_json = '[]' THEN ? ELSE tags_json END,
            notes = CASE WHEN notes = '' THEN ? ELSE notes END,
            linked_tool_id = CASE WHEN linked_tool_id = '' THEN ? ELSE linked_tool_id END,
            linked_local_path = CASE WHEN linked_local_path = '' THEN ? ELSE linked_local_path END,
            last_synced_at = ?
        WHERE id = ?
        """,
        (
            root_id,
            parent_id,
            next_gen,
            parent["folder_id"],
            parent["folder_locked"],
            parent["pinned_in_hub"],
            int(parent["sort_order"] or 0),
            parent["summary"],
            parent["current_state"],
            parent["decisions_json"],
            parent["tags_json"],
            parent["notes"],
            parent["linked_tool_id"],
            parent["linked_local_path"],
            now,
            child_chat_id,
        ),
    )
    conn.execute(
        "UPDATE chat_threads SET status = 'renewed', last_synced_at = ? WHERE id = ?",
        (now, parent_id),
    )
    conn.execute(
        """
        UPDATE chat_checkpoints
        SET child_chat_id = ?
        WHERE id = (
            SELECT id FROM chat_checkpoints
            WHERE chat_id = ? AND (child_chat_id IS NULL OR child_chat_id = '')
            ORDER BY created_at DESC, id DESC LIMIT 1
        )
        """,
        (child_chat_id, parent_id),
    )


def save_checkpoint(payload: dict[str, Any]) -> dict[str, Any]:
    init_db()
    raw_id = str(payload.get("chat_id") or payload.get("id") or "").strip()
    platform_name = str(payload.get("platform") or "gemini").strip().lower()
    chat_id, _, _ = normalize_chat_id(raw_id, platform_name)

    source = str(payload.get("source") or "gemini").strip().lower()
    if source not in VALID_CHECKPOINT_SOURCES:
        source = "gemini"
    checkpoint_md = str(payload.get("checkpoint_md") or "").strip()
    boot_prompt = str(payload.get("boot_prompt") or "").strip()
    summary_obj = payload.get("summary_json")
    if not isinstance(summary_obj, dict):
        summary_obj = {}

    if not checkpoint_md and not boot_prompt:
        raise ValueError("Fornece checkpoint_md ou boot_prompt.")

    now = utc_now_iso()
    child_raw = str(payload.get("link_child_id") or payload.get("link_child_external_id") or "").strip()
    child_id: str | None = None

    with _WRITE_LOCK:
        conn = _connect()
        try:
            parent = conn.execute("SELECT * FROM chat_threads WHERE id = ?", (chat_id,)).fetchone()
            if parent is None:
                raise KeyError(f"Chat não encontrado: {chat_id}")

            cur = conn.execute(
                """
                INSERT INTO chat_checkpoints (chat_id, child_chat_id, source, checkpoint_md, boot_prompt, summary_json, created_at)
                VALUES (?, NULL, ?, ?, ?, ?, ?)
                """,
                (chat_id, source, checkpoint_md, boot_prompt, json.dumps(summary_obj, ensure_ascii=False), now),
            )
            cp_id = int(cur.lastrowid)

            # Update parent's summary/current_state if structured summary provided
            new_summary = str(summary_obj.get("objective") or summary_obj.get("summary") or "").strip()
            new_state = str(summary_obj.get("current_state") or "").strip()
            new_decisions = summary_obj.get("decisions") if isinstance(summary_obj.get("decisions"), list) else None
            new_tags = summary_obj.get("tags") if isinstance(summary_obj.get("tags"), list) else None

            if new_summary or new_state or new_decisions is not None or new_tags is not None:
                conn.execute(
                    """
                    UPDATE chat_threads
                    SET summary = COALESCE(NULLIF(?, ''), summary),
                        current_state = COALESCE(NULLIF(?, ''), current_state),
                        decisions_json = COALESCE(?, decisions_json),
                        tags_json = COALESCE(?, tags_json),
                        last_summarized_at = ?
                    WHERE id = ?
                    """,
                    (
                        new_summary,
                        new_state,
                        json.dumps(new_decisions, ensure_ascii=False) if new_decisions is not None else None,
                        json.dumps(new_tags, ensure_ascii=False) if new_tags is not None else None,
                        now,
                        chat_id,
                    ),
                )

            if child_raw:
                child_id, c_plat, c_ext = normalize_chat_id(child_raw, platform_name)
                child_title = str(payload.get("child_title") or parent["title"]).strip()[:240]
                child_fallback = f"https://gemini.google.com/app/{c_ext}" if c_plat == "gemini" else ""
                child_url = _sanitize_http_url(payload.get("child_url"), child_fallback)
                existing_child = conn.execute("SELECT id FROM chat_threads WHERE id = ?", (child_id,)).fetchone()
                if existing_child is None:
                    conn.execute(
                        """
                        INSERT INTO chat_threads (
                            id, platform, external_id, title, url, folder_id, folder_locked,
                            status, lineage_root_id, parent_chat_id, generation,
                            pinned_in_gemini, first_seen_at, last_activity_at, last_synced_at
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, 0, ?, ?, ?)
                        """,
                        (
                            child_id,
                            c_plat,
                            c_ext,
                            child_title,
                            child_url,
                            parent["folder_id"],
                            parent["folder_locked"],
                            parent["lineage_root_id"] or parent["id"],
                            parent["id"],
                            int(parent["generation"] or 1) + 1,
                            now,
                            now,
                            now,
                        ),
                    )
                _link_lineage_in_tx(conn, chat_id, child_id, now)
                conn.execute("UPDATE chat_checkpoints SET child_chat_id = ? WHERE id = ?", (child_id, cp_id))

            conn.commit()
        finally:
            conn.close()

    return {"ok": True, "checkpoint_id": cp_id, "chat_id": chat_id, "child_chat_id": child_id, "created_at": now}


def list_chats(params: dict[str, str] | None = None) -> dict[str, Any]:
    init_db()
    params = params or {}
    folder_filter = (params.get("folder") or "").strip()
    status_filter = (params.get("status") or "").strip()
    activity_filter = (params.get("activity") or "").strip()
    health_filter = (params.get("health") or "").strip()
    memory_filter = (params.get("memory") or "").strip()
    tag_filter = _fold_text((params.get("tag") or "").strip().lstrip("#"))
    sort_mode = (params.get("sort") or "manual").strip().lower()
    q_filter = _fold_text((params.get("q") or "").strip())
    grouped = (params.get("grouped") or "1").strip().lower() not in ("0", "false", "no")
    pinned_only = (params.get("pinned_only") or "1").strip().lower() not in ("0", "false", "no")

    now_dt = datetime.now(timezone.utc)
    conn = _connect()
    try:
        rows = conn.execute(
            """
            SELECT t.*, COALESCE(cp.checkpoints_count, 0) AS checkpoints_count
            FROM chat_threads t
            LEFT JOIN (
                SELECT chat_id, COUNT(*) AS checkpoints_count
                FROM chat_checkpoints
                GROUP BY chat_id
            ) cp ON cp.chat_id = t.id
            ORDER BY CASE WHEN t.sort_order > 0 THEN 0 ELSE 1 END ASC, t.sort_order ASC, t.pinned_in_hub DESC, t.last_activity_at DESC
            """
        ).fetchall()
        folders = list_folders(conn, pinned_only=pinned_only, grouped=grouped)
        lifetime = get_lifetime_stats(conn, platform="gemini")
    finally:
        conn.close()

    raw_threads = [_compute_thread_metrics(r, now_dt) for r in rows]
    all_threads = (
        [
            t for t in raw_threads
            if t["pinned_in_gemini"] or t["pinned_in_hub"] or t["parent_chat_id"] or t["status"] == "renewed"
        ]
        if pinned_only
        else raw_threads
    )

    active_threads = [t for t in all_threads if t["status"] == "active"]
    counts = {
        "total": len(all_threads),
        "active": sum(1 for t in active_threads if t["activity_bucket"] == "active"),
        "paused": sum(1 for t in active_threads if t["activity_bucket"] == "paused"),
        "dormant": sum(1 for t in active_threads if t["activity_bucket"] == "dormant"),
        "renewed": sum(1 for t in all_threads if t["status"] == "renewed"),
        "archived": sum(1 for t in all_threads if t["status"] == "archived"),
        "critical": sum(1 for t in active_threads if t["context_health"] == "red"),
        "heavy": sum(1 for t in active_threads if t["context_health"] in ("amber", "red")),
        "missingSummary": sum(1 for t in active_threads if t["turns_count"] > 0 and not (t["summary"] or "").strip()),
        "partialHistory": sum(1 for t in active_threads if t["turns_count"] > 0 and not t["is_complete_history"]),
        "withCheckpoints": sum(1 for t in active_threads if t["checkpoints_count"] > 0),
        "starred": sum(1 for t in active_threads if t["pinned_in_hub"]),
        "pinnedInGemini": sum(
            1 for t in active_threads if (t["pinned_in_gemini"] or t["pinned_in_hub"] or t["parent_chat_id"])
        ),
    }

    def matches(t: dict[str, Any], lineage_size: int = 1) -> bool:
        if folder_filter and folder_filter != "all" and t["folder_id"] != folder_filter:
            return False
        if status_filter and status_filter != "all" and t["status"] != status_filter:
            return False
        if activity_filter and activity_filter != "all" and t["activity_bucket"] != activity_filter:
            return False
        if health_filter and health_filter != "all":
            if health_filter == "heavy":
                if t["context_health"] not in ("amber", "red"):
                    return False
            elif t["context_health"] != health_filter:
                return False
        if memory_filter and memory_filter != "all":
            if memory_filter == "no_summary":
                if (t["summary"] or "").strip():
                    return False
            elif memory_filter == "partial":
                if t["turns_count"] == 0 or t["is_complete_history"]:
                    return False
            elif memory_filter == "has_checkpoints":
                if int(t.get("checkpoints_count") or 0) <= 0:
                    return False
            elif memory_filter == "has_lineage":
                if lineage_size <= 1 and int(t.get("generation") or 1) <= 1:
                    return False
            elif memory_filter == "starred":
                if not t.get("pinned_in_hub"):
                    return False
        if tag_filter:
            folded_tags = [_fold_text(str(x).lstrip("#")) for x in (t.get("tags") or [])]
            if not any(tag_filter == ft or tag_filter in ft for ft in folded_tags):
                return False
        if q_filter:
            hay = _fold_text(
                " ".join(
                    [
                        t["title"],
                        t["summary"],
                        t["current_state"],
                        t["notes"],
                        " ".join(str(x) for x in t["tags"]),
                    ]
                )
            )
            if q_filter not in hay:
                return False
        return True

    def sort_items(items: list[dict[str, Any]]) -> list[dict[str, Any]]:
        if sort_mode == "tokens_desc":
            return sorted(items, key=lambda x: (int(x.get("est_tokens") or 0), int(x.get("turns_count") or 0)), reverse=True)
        if sort_mode == "turns_desc":
            return sorted(items, key=lambda x: (int(x.get("turns_count") or 0), int(x.get("est_tokens") or 0)), reverse=True)
        def _iso_ts(raw_iso: str | None) -> float:
            dt = parse_iso_utc(raw_iso)
            return dt.timestamp() if dt else 0.0

        if sort_mode == "recent":
            return sorted(items, key=lambda x: _iso_ts(x.get("last_activity_at")), reverse=True)
        if sort_mode == "az":
            return sorted(items, key=lambda x: _fold_text(re.sub(r"^[^\wÀ-ÿ]+", "", x.get("title") or "")))

        def _manual_key(item: dict[str, Any]) -> tuple[int, int, int, float]:
            so = int(item.get("sort_order") or 0)
            dt = parse_iso_utc(item.get("last_activity_at"))
            ts = dt.timestamp() if dt else 0.0
            return (0 if so > 0 else 1, so if so > 0 else 0, 0 if item.get("pinned_in_hub") else 1, -ts)

        return sorted(items, key=_manual_key)

    if not grouped:
        filtered = sort_items([t for t in all_threads if matches(t, lineage_size=1)])
        return {"ok": True, "grouped": False, "threads": filtered, "folders": folders, "counts": counts, "lifetime": lifetime}

    groups: dict[str, list[dict[str, Any]]] = {}
    for t in all_threads:
        root = t["lineage_root_id"] or t["id"]
        groups.setdefault(root, []).append(t)

    lineages: list[dict[str, Any]] = []
    for root_id, members in groups.items():
        members_sorted = sorted(members, key=lambda x: (x["generation"], x["last_activity_at"]))
        active_members = [m for m in members_sorted if m["status"] == "active"]
        head = active_members[-1] if active_members else members_sorted[-1]
        lin_size = len(members_sorted)
        if not matches(head, lineage_size=lin_size):
            if status_filter == "renewed" or q_filter:
                if not any(matches(m, lineage_size=lin_size) for m in members_sorted):
                    continue
            else:
                continue
        item = dict(head)
        item["generations"] = [
            {
                "id": m["id"],
                "generation": m["generation"],
                "title": m["title"],
                "url": m["url"],
                "status": m["status"],
                "turns_count": m["turns_count"],
                "est_tokens": m["est_tokens"],
                "checkpoints_count": m["checkpoints_count"],
                "last_activity_at": m["last_activity_at"],
            }
            for m in members_sorted
        ]
        item["lineage_size"] = lin_size
        lineages.append(item)

    lineages = sort_items(lineages)
    return {"ok": True, "grouped": True, "threads": lineages, "folders": folders, "counts": counts, "lifetime": lifetime}

def get_chat_detail(raw_chat_id: str, limit: int = 80, offset: int = 0, order: str = "desc") -> dict[str, Any]:
    init_db()
    chat_id, _, _ = normalize_chat_id(raw_chat_id, "gemini")
    limit = max(1, min(int(limit or 40), 200))
    offset = max(0, int(offset or 0))
    now_dt = datetime.now(timezone.utc)

    conn = _connect()
    try:
        row = conn.execute(
            """
            SELECT t.*, (SELECT COUNT(*) FROM chat_checkpoints c WHERE c.chat_id = t.id) AS checkpoints_count
            FROM chat_threads t WHERE t.id = ?
            """,
            (chat_id,),
        ).fetchone()
        if row is None:
            raise KeyError(f"Chat não encontrado: {chat_id}")

        thread = _compute_thread_metrics(row, now_dt)
        root_id = thread["lineage_root_id"] or thread["id"]

        lineage_rows = conn.execute(
            """
            SELECT t.*, (SELECT COUNT(*) FROM chat_checkpoints c WHERE c.chat_id = t.id) AS checkpoints_count
            FROM chat_threads t
            WHERE t.lineage_root_id = ?
            ORDER BY t.generation ASC, t.first_seen_at ASC
            """,
            (root_id,),
        ).fetchall()
        lineage = [_compute_thread_metrics(r, now_dt) for r in lineage_rows]

        cp_rows = conn.execute(
            """
            SELECT id, chat_id, child_chat_id, source, checkpoint_md, boot_prompt, summary_json, created_at
            FROM chat_checkpoints
            WHERE chat_id IN (SELECT id FROM chat_threads WHERE lineage_root_id = ?)
            ORDER BY created_at DESC, id DESC
            """,
            (root_id,),
        ).fetchall()
        checkpoints = [
            {
                "id": r["id"],
                "chat_id": r["chat_id"],
                "child_chat_id": r["child_chat_id"],
                "source": r["source"],
                "checkpoint_md": r["checkpoint_md"],
                "boot_prompt": r["boot_prompt"],
                "summary": _parse_json_dict(r["summary_json"]),
                "created_at": r["created_at"],
            }
            for r in cp_rows
        ]

        eff_order = "asc" if (order or "desc").strip().lower() == "asc" else "desc"
        sql_order = "ASC" if eff_order == "asc" else "DESC"
        turn_rows = conn.execute(
            f"""
            SELECT id, role, seq_hint, content, char_count, captured_at
            FROM chat_turns
            WHERE chat_id = ?
            ORDER BY seq_hint {sql_order}, id {sql_order}
            LIMIT ? OFFSET ?
            """,
            (chat_id, limit, offset),
        ).fetchall()
        turns = [dict(r) for r in turn_rows]
    finally:
        conn.close()

    return {
        "ok": True,
        "thread": thread,
        "lineage": lineage,
        "checkpoints": checkpoints,
        "turns": turns,
        "pagination": {
            "limit": limit,
            "offset": offset,
            "total": thread["turns_count"],
            "order": eff_order,
            "hasMore": (offset + len(turns)) < int(thread["turns_count"] or 0),
        },
    }


def search_chat_turns(raw_chat_id: str, query: str, limit: int = 120, order: str = "desc") -> dict[str, Any]:
    """Pesquisa dentro de todos os turnos de um chat específico (FTS5 + fallback substring PT-PT)."""
    init_db()
    chat_id, _, _ = normalize_chat_id(raw_chat_id, "gemini")
    clean_q = (query or "").strip()
    limit = max(1, min(int(limit or 120), 250))
    eff_order = "asc" if (order or "desc").strip().lower() == "asc" else "desc"
    sql_order = "ASC" if eff_order == "asc" else "DESC"

    if not clean_q:
        return {"ok": True, "chat_id": chat_id, "query": "", "totalMatches": 0, "turns": []}

    conn = _connect()
    try:
        exists = conn.execute("SELECT id FROM chat_threads WHERE id = ?", (chat_id,)).fetchone()
        if exists is None:
            raise KeyError(f"Chat não encontrado: {chat_id}")

        and_q, _or_q = _build_fts_queries(clean_q)
        matched_rows: list[sqlite3.Row] = []
        if and_q:
            try:
                matched_rows = conn.execute(
                    f"""
                    SELECT t.id, t.role, t.seq_hint, t.content, t.char_count, t.captured_at
                    FROM chat_turns_fts
                    JOIN chat_turns t ON t.id = chat_turns_fts.rowid
                    WHERE chat_turns_fts MATCH ? AND t.chat_id = ?
                    ORDER BY t.seq_hint {sql_order}, t.id {sql_order}
                    LIMIT ?
                    """,
                    (and_q, chat_id, limit),
                ).fetchall()
            except sqlite3.Error:
                matched_rows = []

        if not matched_rows:
            folded_q = _fold_text(clean_q)
            q_words = [w for w in re.findall(r"[^\W_]+", folded_q, flags=re.UNICODE) if w]
            all_rows = conn.execute(
                f"""
                SELECT id, role, seq_hint, content, char_count, captured_at
                FROM chat_turns
                WHERE chat_id = ?
                ORDER BY seq_hint {sql_order}, id {sql_order}
                """,
                (chat_id,),
            ).fetchall()
            for r in all_rows:
                hay = _fold_text(r["content"])
                if folded_q in hay or (len(q_words) > 1 and all(w in hay for w in q_words)):
                    matched_rows.append(r)
                    if len(matched_rows) >= limit:
                        break
    finally:
        conn.close()

    turns = [dict(r) for r in matched_rows]
    return {
        "ok": True,
        "chat_id": chat_id,
        "query": clean_q,
        "totalMatches": len(turns),
        "order": eff_order,
        "turns": turns,
    }


def export_chat_markdown(raw_chat_id: str) -> dict[str, Any]:
    """Exporta a conversa completa (Ficha Viva + Checkpoints + todos os turnos cronológicos) em Markdown."""
    init_db()
    chat_id, _, ext_id = normalize_chat_id(raw_chat_id, "gemini")
    now_dt = datetime.now(timezone.utc)

    conn = _connect()
    try:
        row = conn.execute(
            """
            SELECT t.*, (SELECT COUNT(*) FROM chat_checkpoints c WHERE c.chat_id = t.id) AS checkpoints_count
            FROM chat_threads t WHERE t.id = ?
            """,
            (chat_id,),
        ).fetchone()
        if row is None:
            raise KeyError(f"Chat não encontrado: {chat_id}")

        th = _compute_thread_metrics(row, now_dt)
        f_row = conn.execute("SELECT name FROM folders WHERE id = ?", (th["folder_id"],)).fetchone()
        folder_name = f_row["name"] if f_row else th["folder_id"]

        turns = conn.execute(
            """
            SELECT id, role, seq_hint, content, char_count, captured_at
            FROM chat_turns
            WHERE chat_id = ?
            ORDER BY seq_hint ASC, id ASC
            """,
            (chat_id,),
        ).fetchall()

        checkpoints = conn.execute(
            """
            SELECT id, source, checkpoint_md, created_at
            FROM chat_checkpoints
            WHERE chat_id = ?
            ORDER BY created_at DESC, id DESC
            """,
            (chat_id,),
        ).fetchall()
    finally:
        conn.close()

    status_map = {"active": "Ativo", "paused": "Em Pausa", "renewed": "Renovado", "archived": "Arquivado"}
    lines: list[str] = [
        f"# {th['title']}",
        "",
        f"- **Plataforma:** {th['platform'].upper()} · **Geração:** v{th['generation']} · **Estado:** {status_map.get(th['status'], th['status'])}",
        f"- **Pasta:** {folder_name} · **Turnos:** {len(turns)} (~{th['est_tokens']:,} tokens) · **Histórico:** {'Completo' if th['is_complete_history'] else 'Parcial'}",
    ]
    if th["tags"]:
        lines.append("- **Tags:** " + ", ".join(f"#{str(t).lstrip('#')}" for t in th["tags"]))
    if th["url"]:
        lines.append(f"- **Link:** {th['url']}")
    if th["linked_local_path"]:
        lines.append(f"- **Pasta Local:** `{th['linked_local_path']}`")
    lines.append(f"- **Exportado em:** {utc_now_iso()}")

    if th["summary"] or th["current_state"] or th["decisions"] or th["notes"]:
        lines.append("")
        lines.append("## Ficha Viva")
        if th["summary"]:
            lines.extend(["", "### Objetivo / Resumo", th["summary"]])
        if th["current_state"]:
            lines.extend(["", "### Estado Atual", th["current_state"]])
        if th["decisions"]:
            lines.extend(["", "### Decisões Fechadas", *[f"- {d}" for d in th["decisions"]]])
        if th["notes"]:
            lines.extend(["", "### Notas Pessoais", th["notes"]])

    if checkpoints:
        lines.extend(["", f"## Checkpoints ({len(checkpoints)})"])
        for cp in checkpoints:
            cp_date = str(cp["created_at"] or "")[:10]
            lines.extend([
                "",
                f"### Checkpoint #{cp['id']} ({str(cp['source']).upper()} · {cp_date})",
                (cp["checkpoint_md"] or "").strip(),
            ])

    lines.extend(["", "---", "", f"## Conversa Completa ({len(turns)} turnos)"])
    for idx, tr in enumerate(turns, start=1):
        who = "Utilizador" if tr["role"] == "user" else ("Gemini" if tr["role"] == "model" else "Sistema")
        cap = str(tr["captured_at"] or "")[:16].replace("T", " ")
        lines.extend([
            "",
            f"### {idx}. {who} ({tr['char_count']} chars · {cap})",
            "",
            (tr["content"] or "").strip(),
        ])

    md_text = "\n".join(lines).strip() + "\n"
    slug = re.sub(r"[^a-z0-9]+", "_", _fold_text(th["title"])).strip("_")[:48] or ext_id[:16]
    filename = f"{slug}_v{th['generation']}.md"

    return {
        "ok": True,
        "chat_id": chat_id,
        "filename": filename,
        "turnsCount": len(turns),
        "bytes": len(md_text.encode("utf-8")),
        "markdown": md_text,
    }


def _build_fts_queries(raw_query: str) -> tuple[str, str]:
    tokens = [tok for tok in re.findall(r"[^\W_]+", raw_query or "", flags=re.UNICODE) if tok]
    if not tokens:
        return "", ""
    quoted = [f'"{tok}"*' for tok in tokens[:10]]
    and_q = " AND ".join(quoted)
    or_q = " OR ".join(quoted)
    return and_q, or_q


def search_chats(query: str, limit: int = 20, mode: str = "hybrid") -> dict[str, Any]:
    init_db()
    clean_q = (query or "").strip()
    limit = max(1, min(int(limit or 20), 60))
    if not clean_q:
        return {"ok": True, "query": "", "results": []}

    and_q, or_q = _build_fts_queries(clean_q)
    now_dt = datetime.now(timezone.utc)
    results_by_chat: dict[str, dict[str, Any]] = {}

    conn = _connect()
    try:
        # 1. Title/summary/tags/notes match (accent-insensitive PT-PT via Unicode NFKD)
        folded_q = _fold_text(clean_q)
        q_words = [w for w in re.findall(r"[^\W_]+", folded_q, flags=re.UNICODE) if w]
        all_meta_rows = conn.execute(
            """
            SELECT t.*, 0 AS checkpoints_count
            FROM chat_threads t
            ORDER BY t.last_activity_at DESC
            """
        ).fetchall()

        matched_meta = 0
        for r in all_meta_rows:
            hay = _fold_text(
                f"{r['title']} {r['summary']} {r['current_state']} {r['tags_json']} {r['notes']}"
            )
            if not hay:
                continue
            if folded_q in hay or (q_words and all(w in hay for w in q_words)):
                tm = _compute_thread_metrics(r, now_dt)
                title_hit = folded_q in _fold_text(tm["title"])
                results_by_chat[tm["id"]] = {
                    "chat_id": tm["id"],
                    "title": tm["title"],
                    "url": tm["url"],
                    "folder_id": tm["folder_id"],
                    "status": tm["status"],
                    "generation": tm["generation"],
                    "last_activity_at": tm["last_activity_at"],
                    "context_health": tm["context_health"],
                    "match_source": "metadata",
                    "snippet": tm["summary"] or tm["current_state"] or tm["notes"] or tm["title"],
                    "score": 18.0 if title_hit else 12.0,
                }
                matched_meta += 1
                if matched_meta >= limit:
                    break

        # 2. SQLite FTS5 turn content search (accent-insensitive PT-PT)
        if and_q:
            def run_fts(fts_expr: str) -> list[sqlite3.Row]:
                return conn.execute(
                    """
                    SELECT
                        chat_turns.chat_id,
                        chat_turns.role,
                        chat_turns.captured_at,
                        snippet(chat_turns_fts, 0, '[[', ']]', '…', 22) AS snip,
                        bm25(chat_turns_fts) AS rank,
                        t.title, t.url, t.folder_id, t.status, t.generation,
                        t.last_activity_at, t.turns_count, t.est_tokens, t.is_complete_history
                    FROM chat_turns_fts
                    JOIN chat_turns ON chat_turns.id = chat_turns_fts.rowid
                    JOIN chat_threads t ON t.id = chat_turns.chat_id
                    WHERE chat_turns_fts MATCH ?
                    ORDER BY rank ASC
                    LIMIT ?
                    """,
                    (fts_expr, limit * 2),
                ).fetchall()

            fts_rows = run_fts(and_q)
            if not fts_rows and or_q != and_q:
                fts_rows = run_fts(or_q)

            for r in fts_rows:
                cid = r["chat_id"]
                bm25_score = float(r["rank"]) if r["rank"] is not None else 0.0
                # bm25 in SQLite is negative (more negative = better)
                rel_score = 50.0 - bm25_score
                if cid not in results_by_chat or rel_score > results_by_chat[cid]["score"]:
                    health = _compute_context_health(int(r["turns_count"] or 0), int(r["est_tokens"] or 0))
                    results_by_chat[cid] = {
                        "chat_id": cid,
                        "title": r["title"],
                        "url": r["url"],
                        "folder_id": r["folder_id"],
                        "status": r["status"],
                        "generation": int(r["generation"]),
                        "last_activity_at": r["last_activity_at"],
                        "context_health": health,
                        "match_source": f"turn:{r['role']}",
                        "snippet": r["snip"],
                        "score": round(rel_score, 3),
                    }
        # 3. Pesquisa Semântica Híbrida (vetores Ollama nomic-embed-text em chat_embeddings)
        semantic_used = False
        eff_mode = (mode or "hybrid").strip().lower()
        if eff_mode != "fts" and len(clean_q) >= 3:
            emb_rows = conn.execute(
                """
                SELECT e.chat_id, e.model, e.dim, e.vector_blob,
                       t.title, t.url, t.folder_id, t.status, t.generation,
                       t.summary, t.current_state, t.notes,
                       t.last_activity_at, t.turns_count, t.est_tokens
                FROM chat_embeddings e
                JOIN chat_threads t ON t.id = e.chat_id
                WHERE t.status != 'archived'
                """
            ).fetchall()
            if emb_rows:
                model_counts = Counter(r["model"] for r in emb_rows if r["model"])
                ol_quick = _check_ollama_quick()
                if ol_quick.get("reachable"):
                    active_embed = ol_quick.get("embedModel") or ""
                    if active_embed and active_embed in model_counts:
                        target_model = active_embed
                    else:
                        target_model = model_counts.most_common(1)[0][0]
                    q_vec = _embed_query_cached(clean_q, target_model, timeout=1.8, skip_health_check=True)
                    if q_vec is not None:
                        semantic_used = True
                        q_dim = len(q_vec)
                        need_snippet_ids: list[str] = []
                        for r in emb_rows:
                            if int(r["dim"]) != q_dim or r["model"] != target_model:
                                continue
                            doc_vec = _unpack_vec(r["vector_blob"], q_dim)
                            if doc_vec is None:
                                continue
                            sim = _dot_product(q_vec, doc_vec)
                            if sim < 0.43:
                                continue
                            cid = r["chat_id"]
                            if cid in results_by_chat:
                                results_by_chat[cid]["score"] = round(results_by_chat[cid]["score"] + sim * 25.0, 3)
                                results_by_chat[cid]["semantic_score"] = round(sim, 3)
                                results_by_chat[cid]["match_source"] = "hybrid"
                            else:
                                health = _compute_context_health(int(r["turns_count"] or 0), int(r["est_tokens"] or 0))
                                snip = (r["summary"] or r["current_state"] or r["notes"] or "").strip()
                                if not snip:
                                    need_snippet_ids.append(cid)
                                results_by_chat[cid] = {
                                    "chat_id": cid,
                                    "title": r["title"],
                                    "url": r["url"],
                                    "folder_id": r["folder_id"],
                                    "status": r["status"],
                                    "generation": int(r["generation"]),
                                    "last_activity_at": r["last_activity_at"],
                                    "context_health": health,
                                    "match_source": "semantic",
                                    "semantic_score": round(sim, 3),
                                    "snippet": snip[:220] if snip else r["title"],
                                    "score": round(sim * 42.0, 3),
                                }
                        if need_snippet_ids:
                            ph = ",".join("?" for _ in need_snippet_ids)
                            ft_rows = conn.execute(
                                f"""
                                SELECT t1.chat_id, t1.content
                                FROM chat_turns t1
                                JOIN (
                                    SELECT chat_id, MIN(seq_hint) AS min_seq
                                    FROM chat_turns
                                    WHERE chat_id IN ({ph})
                                    GROUP BY chat_id
                                ) t2 ON t1.chat_id = t2.chat_id AND t1.seq_hint = t2.min_seq
                                GROUP BY t1.chat_id
                                """,
                                need_snippet_ids,
                            ).fetchall()
                            for ft in ft_rows:
                                cid = ft["chat_id"]
                                if cid in results_by_chat and ft["content"]:
                                    results_by_chat[cid]["snippet"] = re.sub(r"\s+", " ", ft["content"]).strip()[:220]
    finally:
        conn.close()

    ordered = sorted(results_by_chat.values(), key=lambda x: (x["score"], x["last_activity_at"]), reverse=True)[:limit]
    return {"ok": True, "query": clean_q, "mode": mode, "semanticUsed": semantic_used, "results": ordered}


def update_chat(payload: dict[str, Any]) -> dict[str, Any]:
    init_db()
    raw_id = str(payload.get("chat_id") or payload.get("id") or "").strip()
    chat_id, _, _ = normalize_chat_id(raw_id, str(payload.get("platform") or "gemini"))
    now = utc_now_iso()

    with _WRITE_LOCK:
        conn = _connect()
        try:
            existing = conn.execute("SELECT * FROM chat_threads WHERE id = ?", (chat_id,)).fetchone()
            if existing is None:
                raise KeyError(f"Chat não encontrado: {chat_id}")

            if payload.get("delete") is True:
                _record_chat_lifetime_in_tx(
                    conn,
                    existing["id"],
                    existing["platform"],
                    int(existing["turns_count"] or 0),
                    int(existing["total_chars"] or 0),
                    int(existing["est_tokens"] or 0),
                    now,
                    title=str(existing["title"] or ""),
                )
                conn.execute("DELETE FROM chat_threads WHERE id = ?", (chat_id,))
                conn.commit()
                return {"ok": True, "deleted": True, "chat_id": chat_id}

            updates: list[str] = []
            values: list[Any] = []

            if "title" in payload:
                title = str(payload["title"] or "").strip()[:240]
                if title:
                    updates.append("title = ?")
                    values.append(title)
                    updates.append("title_locked = 1")

            if "folder_id" in payload:
                fid = str(payload["folder_id"] or "").strip()
                f_exists = conn.execute("SELECT id FROM folders WHERE id = ?", (fid,)).fetchone()
                if not f_exists:
                    raise ValueError(f"Pasta inexistente: {fid}")
                updates.append("folder_id = ?")
                values.append(fid)
                updates.append("folder_locked = 1")

            if "status" in payload:
                st = str(payload["status"] or "").strip().lower()
                if st not in VALID_STATUSES:
                    raise ValueError(f"Estado inválido: {st}")
                updates.append("status = ?")
                values.append(st)

            if "pinned_in_hub" in payload:
                pin_val = 1 if payload["pinned_in_hub"] else 0
                updates.append("pinned_in_hub = ?")
                values.append(pin_val)
                if pin_val == 1:
                    min_row = conn.execute("SELECT MIN(sort_order) AS mn FROM chat_threads WHERE sort_order > 0").fetchone()
                    if min_row and min_row["mn"] is not None:
                        new_top = int(min_row["mn"]) - 10
                        if new_top <= 0:
                            conn.execute("UPDATE chat_threads SET sort_order = sort_order + 1000 WHERE sort_order > 0")
                            new_top = int(min_row["mn"]) + 990
                        updates.append("sort_order = ?")
                        values.append(new_top)

            if "pinned_in_gemini" in payload:
                updates.append("pinned_in_gemini = ?")
                values.append(1 if payload["pinned_in_gemini"] else 0)

            for text_field in ("summary", "current_state", "notes", "linked_tool_id", "linked_local_path"):
                if text_field in payload:
                    updates.append(f"{text_field} = ?")
                    values.append(str(payload[text_field] or "").strip()[:4000])

            if "tags" in payload and isinstance(payload["tags"], list):
                clean_tags = [str(x).strip()[:40] for x in payload["tags"] if str(x).strip()][:20]
                updates.append("tags_json = ?")
                values.append(json.dumps(clean_tags, ensure_ascii=False))

            if "decisions" in payload and isinstance(payload["decisions"], list):
                clean_dec = [str(x).strip()[:300] for x in payload["decisions"] if str(x).strip()][:30]
                updates.append("decisions_json = ?")
                values.append(json.dumps(clean_dec, ensure_ascii=False))

            if updates:
                updates.append("last_synced_at = ?")
                values.append(now)
                values.append(chat_id)
                conn.execute(f"UPDATE chat_threads SET {', '.join(updates)} WHERE id = ?", values)
                conn.commit()

            row = conn.execute(
                """
                SELECT t.*, (SELECT COUNT(*) FROM chat_checkpoints c WHERE c.chat_id = t.id) AS checkpoints_count
                FROM chat_threads t WHERE t.id = ?
                """,
                (chat_id,),
            ).fetchone()
        finally:
            conn.close()

    return {"ok": True, "thread": _compute_thread_metrics(row, datetime.now(timezone.utc))}



def reorder_chats(payload: dict[str, Any]) -> dict[str, Any]:
    """Persiste a ordem manual dos cartões arrastados na grelha All The Chats (com merge seguro em vistas filtradas)."""
    init_db()
    raw_ids = payload.get("ordered_ids")
    if not isinstance(raw_ids, list) or len(raw_ids) < 2:
        raise ValueError("Campo 'ordered_ids' deve conter pelo menos 2 chats.")

    vis_ids: list[str] = []
    for rid in raw_ids[:500]:
        try:
            cid, _, _ = normalize_chat_id(str(rid), "gemini")
            if cid not in vis_ids:
                vis_ids.append(cid)
        except ValueError:
            continue
    if len(vis_ids) < 2:
        raise ValueError("Lista de IDs válidos insuficiente para reordenar.")

    now = utc_now_iso()
    with _WRITE_LOCK:
        conn = _connect()
        try:
            # Obter ordem atual global de todas as linhagens ativas
            all_rows = conn.execute(
                """
                SELECT id, lineage_root_id, sort_order, pinned_in_hub, last_activity_at
                FROM chat_threads
                ORDER BY CASE WHEN sort_order > 0 THEN 0 ELSE 1 END ASC,
                         sort_order ASC,
                         pinned_in_hub DESC,
                         last_activity_at DESC
                """
            ).fetchall()

            id_to_root: dict[str, str] = {}
            global_roots: list[str] = []
            seen_roots: set[str] = set()
            for r in all_rows:
                root = r["lineage_root_id"] or r["id"]
                id_to_root[r["id"]] = root
                if root not in seen_roots:
                    seen_roots.add(root)
                    global_roots.append(root)

            vis_roots: list[str] = []
            for cid in vis_ids:
                root = id_to_root.get(cid)
                if root and root not in vis_roots:
                    vis_roots.append(root)

            if len(vis_roots) < 2:
                return {"ok": True, "updated": 0}

            # Merge inteligente: substitui apenas as posições ocupadas pelos roots visíveis
            # (preserva a ordem dos chats noutras pastas quando arrastas dentro de uma pasta!)
            vis_set = set(vis_roots)
            vis_iter = iter(vis_roots)
            merged_roots = [next(vis_iter) if r in vis_set else r for r in global_roots]

            updated = 0
            for idx, root in enumerate(merged_roots, start=1):
                order_val = idx * 10
                cur = conn.execute(
                    "UPDATE chat_threads SET sort_order = ?, last_synced_at = ? WHERE lineage_root_id = ? OR id = ?",
                    (order_val, now, root, root),
                )
                updated += cur.rowcount
            conn.commit()
        finally:
            conn.close()

    return {"ok": True, "updated": updated, "count": len(vis_roots)}


def bulk_update_chats(payload: dict[str, Any]) -> dict[str, Any]:
    """Atualiza pasta, estado ou destaque em lote numa única transação SQLite."""
    init_db()
    raw_ids = payload.get("chat_ids")
    if not isinstance(raw_ids, list) or not raw_ids:
        raise ValueError("Campo 'chat_ids' deve ser uma lista não vazia.")

    norm_ids: list[str] = []
    for rid in raw_ids[:100]:
        try:
            cid, _, _ = normalize_chat_id(str(rid), "gemini")
            if cid not in norm_ids:
                norm_ids.append(cid)
        except ValueError:
            continue
    if not norm_ids:
        raise ValueError("Nenhum chat_id válido fornecido.")

    updates: list[str] = []
    values: list[Any] = []
    now = utc_now_iso()

    with _WRITE_LOCK:
        conn = _connect()
        try:
            if "folder_id" in payload and payload["folder_id"]:
                fid = str(payload["folder_id"]).strip()
                if not conn.execute("SELECT id FROM folders WHERE id = ?", (fid,)).fetchone():
                    raise ValueError(f"Pasta inexistente: {fid}")
                updates.append("folder_id = ?")
                values.append(fid)
                updates.append("folder_locked = 1")

            if "status" in payload and payload["status"]:
                st = str(payload["status"]).strip().lower()
                if st not in VALID_STATUSES:
                    raise ValueError(f"Estado inválido: {st}")
                updates.append("status = ?")
                values.append(st)

            if "pinned_in_hub" in payload:
                updates.append("pinned_in_hub = ?")
                values.append(1 if payload["pinned_in_hub"] else 0)

            if not updates:
                return {"ok": True, "updated": 0}

            updates.append("last_synced_at = ?")
            values.append(now)

            placeholders = ",".join("?" for _ in norm_ids)
            cur = conn.execute(
                f"UPDATE chat_threads SET {', '.join(updates)} WHERE id IN ({placeholders})",
                [*values, *norm_ids],
            )
            conn.commit()
            return {"ok": True, "updated": cur.rowcount, "chat_ids": norm_ids}
        finally:
            conn.close()

def manage_folder(payload: dict[str, Any]) -> dict[str, Any]:
    init_db()
    action = str(payload.get("action") or "upsert").strip().lower()
    fid = str(payload.get("id") or "").strip().lower()
    now = utc_now_iso()

    with _WRITE_LOCK:
        conn = _connect()
        try:
            if action == "delete":
                if fid in {f[0] for f in DEFAULT_FOLDERS}:
                    raise ValueError("As 5 pastas base não podem ser removidas.")
                conn.execute("UPDATE chat_threads SET folder_id = 'utilitarios' WHERE folder_id = ?", (fid,))
                conn.execute("DELETE FROM folders WHERE id = ?", (fid,))
                conn.commit()
                return {"ok": True, "folders": list_folders(conn)}

            name = str(payload.get("name") or "").strip()[:60]
            if not name:
                raise ValueError("Nome da pasta obrigatório.")
            if not fid:
                fid = re.sub(r"[^a-z0-9_-]+", "-", name.lower()).strip("-")[:40] or "pasta"
            if not SAFE_FOLDER_ID_RE.match(fid):
                raise ValueError(f"ID de pasta inválido: {fid}")
            color = str(payload.get("color") or "#38bdf8").strip()
            if not HEX_COLOR_RE.match(color):
                color = "#38bdf8"
            icon = re.sub(r"[^a-z0-9-]", "", str(payload.get("icon") or "folder").lower()) or "folder"
            sort_order = int(payload.get("sort_order") or 90)

            conn.execute(
                """
                INSERT INTO folders(id, name, icon, color, sort_order, created_at)
                VALUES (?, ?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET name = excluded.name, icon = excluded.icon, color = excluded.color
                """,
                (fid, name, icon, color, sort_order, now),
            )
            conn.commit()
            return {"ok": True, "folder_id": fid, "folders": list_folders(conn)}
        finally:
            conn.close()


def export_private_backup() -> dict[str, Any]:
    init_db()
    now = utc_now_iso()
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")
    dest = get_backups_dir() / f"chat_os_backup_{stamp}.json"

    conn = _connect()
    try:
        data = {
            "version": CHAT_OS_VERSION,
            "schemaVersion": SCHEMA_VERSION,
            "exportedAt": now,
            "folders": [dict(r) for r in conn.execute("SELECT * FROM folders ORDER BY sort_order ASC").fetchall()],
            "threads": [dict(r) for r in conn.execute("SELECT * FROM chat_threads ORDER BY last_activity_at DESC").fetchall()],
            "turns": [dict(r) for r in conn.execute("SELECT * FROM chat_turns ORDER BY id ASC").fetchall()],
            "checkpoints": [dict(r) for r in conn.execute("SELECT * FROM chat_checkpoints ORDER BY id ASC").fetchall()],
            "lifetime_ledger": [dict(r) for r in conn.execute("SELECT * FROM chat_lifetime_ledger ORDER BY chat_id ASC").fetchall()],
        }
    finally:
        conn.close()

    raw = (json.dumps(data, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
    _atomic_write_private(dest, raw)

    # Keep only the 15 most recent backups to avoid unbounded disk growth
    backups = sorted(get_backups_dir().glob("chat_os_backup_*.json"), key=lambda p: p.stat().st_mtime, reverse=True)
    for old in backups[15:]:
        old.unlink(missing_ok=True)

    return {
        "ok": True,
        "path": str(dest),
        "bytes": dest.stat().st_size,
        "threads": len(data["threads"]),
        "turns": len(data["turns"]),
        "checkpoints": len(data["checkpoints"]),
    }


def list_private_backups() -> list[dict[str, Any]]:
    """Lista os backups JSON privados existentes do mais recente para o mais antigo."""
    bdir = get_backups_dir()
    files = sorted(bdir.glob("chat_os_backup_*.json"), key=lambda p: p.stat().st_mtime, reverse=True)
    out: list[dict[str, Any]] = []
    for p in files:
        try:
            st = p.stat()
            out.append({
                "name": p.name,
                "path": str(p),
                "bytes": st.st_size,
                "modifiedAt": datetime.fromtimestamp(st.st_mtime, timezone.utc)
                .replace(microsecond=0)
                .isoformat()
                .replace("+00:00", "Z"),
            })
        except OSError:
            continue
    return out


def import_private_backup(backup_path: str | Path, *, replace: bool = False) -> dict[str, Any]:
    """Restaura um backup JSON privado para o SQLite local e reconstrói o índice FTS5."""
    init_db()
    src = Path(backup_path).expanduser().resolve()
    if not src.is_file():
        raise FileNotFoundError(f"Ficheiro de backup não encontrado: {src}")
    if src.stat().st_size > 64 * 1024 * 1024:
        raise ValueError("Ficheiro de backup demasiado grande (máximo 64 MB).")

    raw_data = json.loads(src.read_text(encoding="utf-8"))
    if not isinstance(raw_data, dict):
        raise ValueError("Backup inválido: objeto JSON esperado.")

    folders = raw_data.get("folders") if isinstance(raw_data.get("folders"), list) else []
    threads = raw_data.get("threads") if isinstance(raw_data.get("threads"), list) else []
    turns = raw_data.get("turns") if isinstance(raw_data.get("turns"), list) else []
    checkpoints = raw_data.get("checkpoints") if isinstance(raw_data.get("checkpoints"), list) else []

    if not threads and not folders:
        raise ValueError("Backup sem pastas nem chats para restaurar.")

    now = utc_now_iso()
    restored_folders = 0
    restored_threads = 0
    restored_turns = 0
    restored_checkpoints = 0

    with _WRITE_LOCK:
        conn = _connect()
        try:
            if replace:
                _sync_lifetime_ledger_from_db_in_tx(conn, now)
                conn.execute("DELETE FROM chat_checkpoints")
                conn.execute("DELETE FROM chat_embeddings")
                conn.execute("DELETE FROM chat_turns")
                conn.execute("DELETE FROM chat_threads")
                conn.execute("DELETE FROM folders")
                for fid, fname, ficon, fcolor, forder in DEFAULT_FOLDERS:
                    conn.execute(
                        "INSERT OR IGNORE INTO folders(id, name, icon, color, sort_order, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                        (fid, fname, ficon, fcolor, forder, now),
                    )

            valid_folders = {r["id"] for r in conn.execute("SELECT id FROM folders").fetchall()}
            for f in folders:
                if not isinstance(f, dict):
                    continue
                fid = str(f.get("id") or "").strip().lower()
                fname = str(f.get("name") or "").strip()[:60]
                if not fid or not fname or not SAFE_FOLDER_ID_RE.match(fid):
                    continue
                ficon = re.sub(r"[^a-z0-9-]", "", str(f.get("icon") or "folder").lower()) or "folder"
                fcolor = str(f.get("color") or "#38bdf8").strip()
                if not HEX_COLOR_RE.match(fcolor):
                    fcolor = "#38bdf8"
                fsort = int(f.get("sort_order") or 90)
                fcat = str(f.get("created_at") or now)
                conn.execute(
                    """
                    INSERT INTO folders(id, name, icon, color, sort_order, created_at)
                    VALUES (?, ?, ?, ?, ?, ?)
                    ON CONFLICT(id) DO UPDATE SET name = excluded.name, icon = excluded.icon,
                        color = excluded.color, sort_order = excluded.sort_order
                    """,
                    (fid, fname, ficon, fcolor, fsort, fcat),
                )
                valid_folders.add(fid)
                restored_folders += 1

            valid_threads: set[str] = set()
            for t in threads:
                if not isinstance(t, dict):
                    continue
                raw_cid = str(t.get("id") or t.get("external_id") or "").strip()
                if not raw_cid:
                    continue
                try:
                    cid, plat, ext_id = normalize_chat_id(raw_cid, str(t.get("platform") or "gemini"))
                except ValueError:
                    continue
                fallback_url = f"https://gemini.google.com/app/{ext_id}" if plat == "gemini" else ""
                safe_url = _sanitize_http_url(t.get("url"), fallback_url)
                fid = str(t.get("folder_id") or "utilitarios").strip()
                if fid not in valid_folders:
                    fid = "utilitarios"
                st = str(t.get("status") or "active").strip().lower()
                if st not in VALID_STATUSES:
                    st = "active"
                title = str(t.get("title") or "Novo chat").strip()[:240] or "Novo chat"
                decs = t.get("decisions_json")
                if not isinstance(decs, str):
                    decs = json.dumps(decs if isinstance(decs, list) else [], ensure_ascii=False)
                tags = t.get("tags_json")
                if not isinstance(tags, str):
                    tags = json.dumps(tags if isinstance(tags, list) else [], ensure_ascii=False)
                conn.execute(
                    """
                    INSERT INTO chat_threads (
                        id, platform, external_id, title, title_locked, url, folder_id, folder_locked,
                        status, lineage_root_id, parent_chat_id, generation,
                        pinned_in_gemini, pinned_in_hub, sort_order,
                        summary, current_state, decisions_json, tags_json, notes,
                        linked_tool_id, linked_local_path, turns_count, total_chars, est_tokens,
                        is_complete_history, first_seen_at, last_activity_at, last_synced_at, last_summarized_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(id) DO UPDATE SET
                        title = excluded.title,
                        title_locked = excluded.title_locked,
                        url = excluded.url,
                        folder_id = excluded.folder_id,
                        folder_locked = excluded.folder_locked,
                        status = excluded.status,
                        lineage_root_id = excluded.lineage_root_id,
                        parent_chat_id = excluded.parent_chat_id,
                        generation = excluded.generation,
                        pinned_in_gemini = excluded.pinned_in_gemini,
                        pinned_in_hub = excluded.pinned_in_hub,
                        sort_order = excluded.sort_order,
                        summary = excluded.summary,
                        current_state = excluded.current_state,
                        decisions_json = excluded.decisions_json,
                        tags_json = excluded.tags_json,
                        notes = excluded.notes,
                        turns_count = excluded.turns_count,
                        total_chars = excluded.total_chars,
                        est_tokens = excluded.est_tokens,
                        is_complete_history = excluded.is_complete_history,
                        last_activity_at = excluded.last_activity_at,
                        last_synced_at = excluded.last_synced_at,
                        last_summarized_at = excluded.last_summarized_at
                    """,
                    (
                        cid,
                        plat,
                        ext_id,
                        title,
                        1 if t.get("title_locked") else 0,
                        safe_url,
                        fid,
                        1 if t.get("folder_locked") else 0,
                        st,
                        str(t.get("lineage_root_id") or cid),
                        t.get("parent_chat_id"),
                        max(1, int(t.get("generation") or 1)),
                        1 if t.get("pinned_in_gemini") else 0,
                        1 if t.get("pinned_in_hub") else 0,
                        int(t.get("sort_order") or 0),
                        str(t.get("summary") or "")[:4000],
                        str(t.get("current_state") or "")[:4000],
                        decs,
                        tags,
                        str(t.get("notes") or "")[:4000],
                        str(t.get("linked_tool_id") or "")[:128],
                        str(t.get("linked_local_path") or "")[:512],
                        max(0, int(t.get("turns_count") or 0)),
                        max(0, int(t.get("total_chars") or 0)),
                        max(0, int(t.get("est_tokens") or 0)),
                        1 if t.get("is_complete_history") else 0,
                        str(t.get("first_seen_at") or now),
                        str(t.get("last_activity_at") or now),
                        str(t.get("last_synced_at") or now),
                        t.get("last_summarized_at"),
                    ),
                )
                valid_threads.add(cid)
                restored_threads += 1

            existing_threads = {r["id"] for r in conn.execute("SELECT id FROM chat_threads").fetchall()}
            valid_threads |= existing_threads

            turn_batch: list[tuple[Any, ...]] = []
            for tr in turns:
                if not isinstance(tr, dict):
                    continue
                raw_cid = str(tr.get("chat_id") or "").strip()
                if not raw_cid:
                    continue
                try:
                    cid, _, _ = normalize_chat_id(raw_cid, "gemini")
                except ValueError:
                    continue
                if cid not in valid_threads:
                    continue
                role = str(tr.get("role") or "user").strip().lower()
                if role not in VALID_ROLES:
                    role = "user"
                content = str(tr.get("content") or "").strip()[:250_000]
                if not content:
                    continue
                thash = str(tr.get("turn_hash") or "").strip() or compute_turn_hash(cid, role, content)
                seq_hint = int(tr.get("seq_hint") or 0)
                cap_at = str(tr.get("captured_at") or now)
                turn_batch.append((cid, thash, role, seq_hint, content, len(content), cap_at))

            if turn_batch:
                before_turns = conn.execute("SELECT COUNT(*) FROM chat_turns").fetchone()[0]
                conn.executemany(
                    """
                    INSERT OR IGNORE INTO chat_turns (chat_id, turn_hash, role, seq_hint, content, char_count, captured_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?)
                    """,
                    turn_batch,
                )
                after_turns = conn.execute("SELECT COUNT(*) FROM chat_turns").fetchone()[0]
                restored_turns = max(0, int(after_turns) - int(before_turns))

            def _checkpoint_content_hash(cid_val: str, cp_md: str, bp_txt: str) -> str:
                payload = f"{cid_val}\x00{cp_md.strip()}\x00{bp_txt.strip()}".encode("utf-8")
                return hashlib.sha256(payload).hexdigest()

            existing_cp_hashes = {
                _checkpoint_content_hash(
                    str(r["chat_id"] or ""),
                    str(r["checkpoint_md"] or ""),
                    str(r["boot_prompt"] or ""),
                )
                for r in conn.execute("SELECT chat_id, checkpoint_md, boot_prompt FROM chat_checkpoints").fetchall()
            }
            for cp in checkpoints:
                if not isinstance(cp, dict):
                    continue
                raw_cid = str(cp.get("chat_id") or "").strip()
                if not raw_cid:
                    continue
                try:
                    cid, _, _ = normalize_chat_id(raw_cid, "gemini")
                except ValueError:
                    continue
                if cid not in valid_threads:
                    continue
                src_cp = str(cp.get("source") or "gemini").strip().lower()
                if src_cp not in VALID_CHECKPOINT_SOURCES:
                    src_cp = "gemini"
                created_at = str(cp.get("created_at") or now)
                cp_md = str(cp.get("checkpoint_md") or "")
                bp_txt = str(cp.get("boot_prompt") or "")
                cp_hash = _checkpoint_content_hash(cid, cp_md, bp_txt)
                if cp_hash in existing_cp_hashes:
                    continue
                sjson = cp.get("summary_json")
                if not isinstance(sjson, str):
                    sjson = json.dumps(sjson if isinstance(sjson, dict) else {}, ensure_ascii=False)
                conn.execute(
                    """
                    INSERT INTO chat_checkpoints (chat_id, child_chat_id, source, checkpoint_md, boot_prompt, summary_json, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        cid,
                        cp.get("child_chat_id"),
                        src_cp,
                        cp_md,
                        bp_txt,
                        sjson,
                        created_at,
                    ),
                )
                existing_cp_hashes.add(cp_hash)
                restored_checkpoints += 1

            # Preservar e fundir high-water marks do ledger acumulado (nunca decresce)
            raw_ledger = raw_data.get("lifetime_ledger") if isinstance(raw_data.get("lifetime_ledger"), list) else []
            for le in raw_ledger:
                if not isinstance(le, dict):
                    continue
                raw_cid = str(le.get("chat_id") or "").strip()
                if not raw_cid:
                    continue
                try:
                    cid, plat, _ = normalize_chat_id(raw_cid, str(le.get("platform") or "gemini"))
                except ValueError:
                    continue
                _record_chat_lifetime_in_tx(
                    conn,
                    cid,
                    plat,
                    int(le.get("max_turns") or 0),
                    int(le.get("max_chars") or 0),
                    int(le.get("max_tokens") or 0),
                    str(le.get("updated_at") or now),
                    title=str(le.get("title") or ""),
                )
            _sync_lifetime_ledger_from_db_in_tx(conn, now)
            # Reconstruir índice FTS5 após restauro para garantir sincronização 100%
            conn.execute("INSERT INTO chat_turns_fts(chat_turns_fts) VALUES('rebuild')")
            conn.commit()
        finally:
            conn.close()

    return {
        "ok": True,
        "source": str(src),
        "replace": replace,
        "folders": restored_folders,
        "threads": restored_threads,
        "turns": restored_turns,
        "checkpoints": restored_checkpoints,
    }



def prune_unpinned_chats(include_with_turns: bool = False) -> dict[str, Any]:
    """Remove chats não afixados no Gemini (nem no AI Center, nem parte de linhagem)."""
    init_db()
    with _WRITE_LOCK:
        conn = _connect()
        try:
            _sync_lifetime_ledger_from_db_in_tx(conn, utc_now_iso())
            extra = "" if include_with_turns else "AND turns_count = 0 AND notes = '' AND summary = ''"
            cur = conn.execute(
                f"""
                DELETE FROM chat_threads
                WHERE pinned_in_gemini = 0
                  AND pinned_in_hub = 0
                  AND parent_chat_id IS NULL
                  AND status != 'renewed'
                  AND id NOT IN (SELECT chat_id FROM chat_checkpoints)
                  {extra}
                """
            )
            deleted = cur.rowcount
            remaining = conn.execute("SELECT COUNT(*) FROM chat_threads").fetchone()[0]
            conn.commit()
        finally:
            conn.close()
    return {"ok": True, "deleted": deleted, "remaining": remaining}


VALID_HANDOFF_KINDS = {"renew_source", "boot_new", "import_history"}


def _iso_after_minutes(minutes: int) -> str:
    return (
        (datetime.now(timezone.utc) + timedelta(minutes=minutes))
        .replace(microsecond=0)
        .isoformat()
        .replace("+00:00", "Z")
    )


def request_handoff(payload: dict[str, Any]) -> dict[str, Any]:
    """Cria um pedido pendente na ponte (AI Center -> Radar no Gemini Web)."""
    init_db()
    kind = str(payload.get("kind") or "renew_source").strip().lower()
    if kind not in VALID_HANDOFF_KINDS:
        raise ValueError(f"Tipo de handoff inválido: {kind}")

    raw_src = str(payload.get("chat_id") or payload.get("source_chat_id") or "").strip()
    source_chat_id: str | None = None
    source_title = str(payload.get("source_title") or "").strip()[:240]
    open_url = "https://gemini.google.com/app"
    checkpoint_id = payload.get("checkpoint_id")
    boot_prompt = str(payload.get("boot_prompt") or "").strip()
    extra = payload.get("extra") if isinstance(payload.get("extra"), dict) else {}

    now = utc_now_iso()
    expires = _iso_after_minutes(int(payload.get("ttl_minutes") or 20))
    hid = "ho_" + secrets.token_hex(8)

    with _WRITE_LOCK:
        conn = _connect()
        try:
            conn.execute(
                "UPDATE pending_handoffs SET status = 'expired' WHERE status = 'pending' AND expires_at <= ?",
                (now,),
            )
            _prune_old_handoffs(conn)

            if raw_src:
                source_chat_id, _, ext_id = normalize_chat_id(raw_src, str(payload.get("platform") or "gemini"))
                row = conn.execute("SELECT id, title, url, generation FROM chat_threads WHERE id = ?", (source_chat_id,)).fetchone()
                if row is not None:
                    if not extra.get("target_title"):
                        source_title = row["title"]
                    elif not source_title:
                        source_title = row["title"]
                    if kind in ("renew_source", "import_history"):
                        open_url = _sanitize_http_url(row["url"], f"https://gemini.google.com/app/{ext_id}")
                    extra.setdefault("parent_generation", int(row["generation"] or 1))
                elif kind in ("renew_source", "import_history"):
                    raise KeyError(f"Chat não encontrado: {source_chat_id}")

            if kind == "boot_new":
                if not boot_prompt and checkpoint_id is not None:
                    cp_row = conn.execute(
                        "SELECT id, chat_id, boot_prompt FROM chat_checkpoints WHERE id = ?",
                        (int(checkpoint_id),),
                    ).fetchone()
                    if cp_row is None:
                        raise KeyError(f"Checkpoint não encontrado: {checkpoint_id}")
                    boot_prompt = cp_row["boot_prompt"] or ""
                    if not source_chat_id:
                        source_chat_id = cp_row["chat_id"]
                        p_row = conn.execute("SELECT title, generation FROM chat_threads WHERE id = ?", (source_chat_id,)).fetchone()
                        if p_row:
                            source_title = source_title or p_row["title"]
                            extra.setdefault("parent_generation", int(p_row["generation"] or 1))
                if not boot_prompt:
                    raise ValueError("boot_prompt obrigatório para kind='boot_new'.")
                conn.execute(
                    "UPDATE pending_handoffs SET status = 'superseded' WHERE kind = 'boot_new' AND status = 'pending'"
                )
            elif kind in ("renew_source", "import_history") and source_chat_id:
                conn.execute(
                    "UPDATE pending_handoffs SET status = 'superseded' WHERE kind = ? AND source_chat_id = ? AND status = 'pending'",
                    (kind, source_chat_id),
                )

            conn.execute(
                """
                INSERT INTO pending_handoffs (
                    id, kind, source_chat_id, source_title, checkpoint_id,
                    boot_prompt, extra_json, status, created_at, expires_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)
                """,
                (
                    hid,
                    kind,
                    source_chat_id,
                    source_title,
                    int(checkpoint_id) if checkpoint_id is not None else None,
                    boot_prompt,
                    json.dumps(extra, ensure_ascii=False),
                    now,
                    expires,
                ),
            )
            conn.commit()
        finally:
            conn.close()

    return {
        "ok": True,
        "handoff_id": hid,
        "kind": kind,
        "source_chat_id": source_chat_id,
        "source_title": source_title,
        "open_url": open_url,
        "expires_at": expires,
    }


def get_pending_handoffs(params: dict[str, str] | None = None) -> dict[str, Any]:
    init_db()
    params = params or {}
    now = utc_now_iso()
    raw_cid = (params.get("chat_id") or "").strip()
    for_new = (params.get("for_new") or "").strip().lower() in ("1", "true", "yes")

    chat_id_norm: str | None = None
    if raw_cid:
        try:
            chat_id_norm, _, _ = normalize_chat_id(raw_cid, "gemini")
        except ValueError:
            chat_id_norm = None

    check_conn = _connect()
    try:
        exp_cnt = check_conn.execute(
            "SELECT COUNT(*) FROM pending_handoffs WHERE status = 'pending' AND expires_at <= ?",
            (now,),
        ).fetchone()[0]
    finally:
        check_conn.close()

    if exp_cnt > 0:
        with _WRITE_LOCK:
            wconn = _connect()
            try:
                wconn.execute(
                    "UPDATE pending_handoffs SET status = 'expired' WHERE status = 'pending' AND expires_at <= ?",
                    (now,),
                )
                _prune_old_handoffs(wconn)
                wconn.commit()
            finally:
                wconn.close()

    conn = _connect()
    try:
        if for_new:
            rows = conn.execute(
                """
                SELECT * FROM pending_handoffs
                WHERE status = 'pending' AND kind = 'boot_new' AND expires_at > ?
                ORDER BY created_at DESC LIMIT 3
                """,
                (now,),
            ).fetchall()
        elif chat_id_norm:
            raw_kinds = (params.get("kinds") or "").strip()
            if raw_kinds:
                allowed = [k.strip().lower() for k in raw_kinds.split(",") if k.strip().lower() in VALID_HANDOFF_KINDS]
            else:
                # Retrocompatibilidade estrita: clientes antigos sem ?kinds= só recebem renew_source
                allowed = ["renew_source"]
            if not allowed:
                rows = []
            else:
                ph = ",".join("?" for _ in allowed)
                rows = conn.execute(
                    f"""
                    SELECT * FROM pending_handoffs
                    WHERE status = 'pending' AND kind IN ({ph}) AND source_chat_id = ? AND expires_at > ?
                    ORDER BY created_at DESC LIMIT 3
                    """,
                    (*allowed, chat_id_norm, now),
                ).fetchall()
        else:
            rows = conn.execute(
                """
                SELECT * FROM pending_handoffs
                WHERE status = 'pending' AND expires_at > ?
                ORDER BY created_at DESC LIMIT 10
                """,
                (now,),
            ).fetchall()
    finally:
        conn.close()

    items = [
        {
            "id": r["id"],
            "kind": r["kind"],
            "source_chat_id": r["source_chat_id"],
            "source_title": r["source_title"],
            "checkpoint_id": r["checkpoint_id"],
            "boot_prompt": r["boot_prompt"],
            "extra": _parse_json_dict(r["extra_json"]),
            "created_at": r["created_at"],
            "expires_at": r["expires_at"],
        }
        for r in rows
    ]
    return {"ok": True, "handoffs": items}


def consume_handoff(payload: dict[str, Any]) -> dict[str, Any]:
    init_db()
    hid = str(payload.get("handoff_id") or payload.get("id") or "").strip()
    if not hid:
        raise ValueError("handoff_id obrigatório.")
    new_status = str(payload.get("status") or "consumed").strip().lower()
    if new_status not in {"consumed", "cancelled"}:
        new_status = "consumed"

    with _WRITE_LOCK:
        conn = _connect()
        try:
            cur = conn.execute(
                "UPDATE pending_handoffs SET status = ? WHERE id = ? AND status = 'pending'",
                (new_status, hid),
            )
            conn.commit()
        finally:
            conn.close()
    return {"ok": True, "handoff_id": hid, "status": new_status, "updated": cur.rowcount}


def link_lineage(payload: dict[str, Any]) -> dict[str, Any]:
    """Associa manualmente ou via Radar um chat pai (vN) a um chat filho (vN+1)."""
    init_db()
    parent_raw = str(payload.get("parent_chat_id") or "").strip()
    child_raw = str(payload.get("child_chat_id") or "").strip()
    if not parent_raw or not child_raw:
        raise ValueError("parent_chat_id e child_chat_id são obrigatórios.")

    parent_id, _, _ = normalize_chat_id(parent_raw, str(payload.get("platform") or "gemini"))
    child_id, c_plat, c_ext = normalize_chat_id(child_raw, str(payload.get("platform") or "gemini"))
    if parent_id == child_id:
        raise ValueError("Um chat não pode ser pai de si próprio.")

    now = utc_now_iso()
    with _WRITE_LOCK:
        conn = _connect()
        try:
            parent = conn.execute("SELECT * FROM chat_threads WHERE id = ?", (parent_id,)).fetchone()
            if parent is None:
                raise KeyError(f"Chat pai não encontrado: {parent_id}")

            next_gen = int(parent["generation"] or 1) + 1
            forced_title = str(payload.get("force_title") or "").strip()[:240]
            canonical_title = forced_title or compute_versioned_title(parent["title"], next_gen)

            child = conn.execute("SELECT * FROM chat_threads WHERE id = ?", (child_id,)).fetchone()
            if child is None:
                child_url = str(
                    payload.get("child_url")
                    or (f"https://gemini.google.com/app/{c_ext}" if c_plat == "gemini" else "")
                ).strip()
                conn.execute(
                    """
                    INSERT INTO chat_threads (
                        id, platform, external_id, title, title_locked, url, folder_id, folder_locked,
                        status, lineage_root_id, parent_chat_id, generation,
                        pinned_in_gemini, pinned_in_hub, first_seen_at, last_activity_at, last_synced_at
                    ) VALUES (?, ?, ?, ?, 1, ?, ?, ?, 'active', ?, ?, ?, 0, ?, ?, ?, ?)
                    """,
                    (
                        child_id,
                        c_plat,
                        c_ext,
                        canonical_title,
                        child_url,
                        parent["folder_id"],
                        parent["folder_locked"],
                        parent["lineage_root_id"] or parent["id"],
                        parent_id,
                        next_gen,
                        parent["pinned_in_hub"],
                        now,
                        now,
                        now,
                    ),
                )
            elif payload.get("enforce_versioned_title", True):
                conn.execute(
                    "UPDATE chat_threads SET title = ?, title_locked = 1 WHERE id = ?",
                    (canonical_title, child_id),
                )

            _link_lineage_in_tx(conn, parent_id, child_id, now)

            root_id = parent["lineage_root_id"] or parent["id"]
            conn.execute(
                "UPDATE chat_threads SET lineage_root_id = ? WHERE lineage_root_id = ? AND id != ?",
                (root_id, child_id, child_id),
            )

            cp_id = payload.get("checkpoint_id")
            if cp_id is not None:
                conn.execute(
                    "UPDATE chat_checkpoints SET child_chat_id = ? WHERE id = ?",
                    (child_id, int(cp_id)),
                )

            row = conn.execute(
                """
                SELECT t.*, (SELECT COUNT(*) FROM chat_checkpoints c WHERE c.chat_id = t.id) AS checkpoints_count
                FROM chat_threads t WHERE t.id = ?
                """,
                (child_id,),
            ).fetchone()
            conn.commit()
        finally:
            conn.close()

    return {
        "ok": True,
        "parent_chat_id": parent_id,
        "child_chat_id": child_id,
        "thread": _compute_thread_metrics(row, datetime.now(timezone.utc)),
    }


def merge_chats_handoff(payload: dict[str, Any]) -> dict[str, Any]:
    """Funde checkpoints/contexto de 2 a 5 chats num único Prompt de Arranque e cria handoff boot_new."""
    init_db()
    raw_ids = payload.get("chat_ids")
    if not isinstance(raw_ids, list) or len(raw_ids) < 2:
        raise ValueError("Seleciona pelo menos 2 chats para fundir.")

    norm_ids: list[str] = []
    for rid in raw_ids[:5]:
        cid, _, _ = normalize_chat_id(str(rid), "gemini")
        if cid not in norm_ids:
            norm_ids.append(cid)
    if len(norm_ids) < 2:
        raise ValueError("Seleciona pelo menos 2 chats distintos para fundir.")

    target_title = str(payload.get("target_title") or "").strip()[:180]
    custom_goal = str(payload.get("custom_goal") or "").strip()[:1200]
    queue_boot = bool(payload.get("queue_boot", True))
    now = utc_now_iso()

    sections_md: list[str] = []
    merged_tags: list[str] = []
    titles: list[str] = []

    with _WRITE_LOCK:
        conn = _connect()
        try:
            primary_id = norm_ids[0]
            for cid in norm_ids:
                th = conn.execute("SELECT * FROM chat_threads WHERE id = ?", (cid,)).fetchone()
                if th is None:
                    raise KeyError(f"Chat não encontrado: {cid}")
                titles.append(th["title"])
                for tg in _parse_json_list(th["tags_json"]):
                    s = str(tg).strip()
                    if s and s not in merged_tags:
                        merged_tags.append(s)

                latest_cp = conn.execute(
                    """
                    SELECT checkpoint_md, boot_prompt, created_at
                    FROM chat_checkpoints
                    WHERE chat_id = ?
                    ORDER BY created_at DESC, id DESC LIMIT 1
                    """,
                    (cid,),
                ).fetchone()

                block_lines = [f"### Origem: {th['title']} (v{th['generation']} · {th['turns_count']} turnos)"]
                if latest_cp and (latest_cp["checkpoint_md"] or latest_cp["boot_prompt"]):
                    block_lines.append((latest_cp["checkpoint_md"] or latest_cp["boot_prompt"]).strip()[:9000])
                    if th["notes"]:
                        block_lines.append(f"- **Notas adicionais:** {th['notes']}")
                else:
                    if th["summary"]:
                        block_lines.append(f"- **Objetivo:** {th['summary']}")
                    if th["current_state"]:
                        block_lines.append(f"- **Estado atual:** {th['current_state']}")
                    decs = _parse_json_list(th["decisions_json"])
                    if decs:
                        block_lines.append("- **Decisões fechadas:**\n" + "\n".join(f"  - {x}" for x in decs[:12]))
                    if th["notes"]:
                        block_lines.append(f"- **Notas / Pendências:** {th['notes']}")

                    all_raw_turns = conn.execute(
                        "SELECT id, seq_hint, role, content FROM chat_turns WHERE chat_id = ? ORDER BY seq_hint ASC, id ASC",
                        (cid,),
                    ).fetchall()
                    clean_turns = [t for t in all_raw_turns if not _is_protocol_noise_turn(t["role"], t["content"])]
                    if clean_turns:
                        picked: list[sqlite3.Row] = []
                        picked_ids: set[int] = set()
                        for t in [*clean_turns[:2], *clean_turns[-10:]]:
                            if t["id"] not in picked_ids:
                                picked_ids.add(t["id"])
                                picked.append(t)
                        block_lines.append(f"- **Excertos-chave da conversa ({len(picked)} de {len(clean_turns)} turnos):**")
                        for rt in picked:
                            who = "Utilizador" if rt["role"] == "user" else "Gemini"
                            excerpt = re.sub(r"\s+", " ", rt["content"]).strip()[:750]
                            block_lines.append(f"  - **{who}:** {excerpt}")
                    elif not th["summary"] and not th["notes"]:
                        block_lines.append("- *(Sem turnos ou checkpoint capturados ainda — referencia apenas o tema/título.)*")

                sections_md.append("\n".join(block_lines))

            final_title = target_title or (" + ".join(t[:32] for t in titles[:2]))
            checkpoint_md = f"## Fusão de Contexto: {final_title}\n\n" + "\n\n---\n\n".join(sections_md)

            goal_line = f"\n**Foco / Próximo Passo:** {custom_goal}\n" if custom_goal else ""
            boot_prompt = (
                f"Vamos continuar o trabalho unificado em **{final_title}** a partir da fusão de "
                f"{len(norm_ids)} conversas anteriores ({', '.join(titles)}).\n"
                f"{goal_line}\n"
                f"Segue o contexto consolidado das conversas anteriores:\n\n"
                f"{chr(10).join(sections_md)}\n\n"
                f"---\n"
                f"Confirma de forma breve (em 3–5 pontos em Português de Portugal) que assimilaste este contexto "
                f"e propõe o próximo passo imediato."
            )

            cur = conn.execute(
                """
                INSERT INTO chat_checkpoints (chat_id, child_chat_id, source, checkpoint_md, boot_prompt, summary_json, created_at)
                VALUES (?, NULL, 'merge', ?, ?, ?, ?)
                """,
                (
                    primary_id,
                    checkpoint_md,
                    boot_prompt,
                    json.dumps(
                        {
                            "objective": f"Fusão: {final_title}",
                            "merged_from": norm_ids,
                            "tags": merged_tags[:12],
                        },
                        ensure_ascii=False,
                    ),
                    now,
                ),
            )
            cp_id = int(cur.lastrowid)
            conn.commit()
        finally:
            conn.close()

    handoff_info = None
    if queue_boot:
        handoff_info = request_handoff(
            {
                "kind": "boot_new",
                "source_chat_id": norm_ids[0],
                "source_title": final_title,
                "checkpoint_id": cp_id,
                "boot_prompt": boot_prompt,
                "extra": {"merged_from": norm_ids, "target_title": final_title},
            }
        )

    return {
        "ok": True,
        "checkpoint_id": cp_id,
        "primary_chat_id": norm_ids[0],
        "merged_from": norm_ids,
        "target_title": final_title,
        "checkpoint_md": checkpoint_md,
        "boot_prompt": boot_prompt,
        "handoff": handoff_info,
    }


def delete_checkpoint(payload: dict[str, Any]) -> dict[str, Any]:
    init_db()
    cp_id = int(payload.get("checkpoint_id") or payload.get("id") or 0)
    if cp_id <= 0:
        raise ValueError("checkpoint_id inválido.")
    with _WRITE_LOCK:
        conn = _connect()
        try:
            cur = conn.execute("DELETE FROM chat_checkpoints WHERE id = ?", (cp_id,))
            conn.commit()
        finally:
            conn.close()
    return {"ok": True, "deleted": cur.rowcount > 0, "checkpoint_id": cp_id}


def clear_pending_handoffs() -> dict[str, Any]:
    init_db()
    with _WRITE_LOCK:
        conn = _connect()
        try:
            cur = conn.execute("UPDATE pending_handoffs SET status = 'cancelled' WHERE status = 'pending'")
            conn.commit()
        finally:
            conn.close()
    return {"ok": True, "cancelled": cur.rowcount}


def normalize_existing_lineage_titles() -> dict[str, Any]:
    """Normaliza títulos de chats filhos existentes (v2, v3...) para preservar emoji + nome base + vN."""
    init_db()
    renamed: list[dict[str, str]] = []
    with _WRITE_LOCK:
        conn = _connect()
        try:
            rows = conn.execute(
                """
                SELECT c.id, c.title AS child_title, c.generation, p.title AS parent_title
                FROM chat_threads c
                JOIN chat_threads p ON p.id = c.parent_chat_id
                WHERE c.parent_chat_id IS NOT NULL AND c.generation >= 2
                ORDER BY c.generation ASC
                """
            ).fetchall()
            for r in rows:
                expected = compute_versioned_title(r["parent_title"], int(r["generation"]))
                if r["child_title"] != expected:
                    conn.execute(
                        "UPDATE chat_threads SET title = ?, title_locked = 1 WHERE id = ?",
                        (expected, r["id"]),
                    )
                    renamed.append({"chat_id": r["id"], "from": r["child_title"], "to": expected})
            conn.commit()
        finally:
            conn.close()
    return {"ok": True, "renamed": renamed}


# =========================================================================
# FASE 5 — CÉREBRO LOCAL (OLLAMA: FICHA VIVA, HANDOFF OFFLINE & EMBEDDINGS)
# =========================================================================

def _l2_normalize(vec: list[float] | tuple[float, ...]) -> tuple[float, ...]:
    norm = math.sqrt(sum(float(x) * float(x) for x in vec))
    if norm <= 1e-12:
        return tuple(0.0 for _ in vec)
    inv = 1.0 / norm
    return tuple(float(x) * inv for x in vec)


def _pack_vec(vec: tuple[float, ...] | list[float]) -> bytes:
    return struct.pack(f"<{len(vec)}f", *vec)


def _unpack_vec(blob: bytes | memoryview, expected_dim: int) -> tuple[float, ...] | None:
    if not blob or len(blob) != expected_dim * 4:
        return None
    try:
        return struct.unpack(f"<{expected_dim}f", blob)
    except struct.error:
        return None


def _dot_product(a: tuple[float, ...], b: tuple[float, ...]) -> float:
    return sum(x * y for x, y in zip(a, b))


def _llamacpp_post_json(path: str, payload: dict[str, Any], timeout: float = 180.0) -> dict[str, Any]:
    base = _get_llamacpp_base()
    body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(
        f"{base}{path}",
        data=body,
        headers={"Content-Type": "application/json", "Authorization": "Bearer local"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8", errors="replace"))
    except urllib.error.HTTPError as exc:
        err_body = exc.read().decode("utf-8", errors="replace")[:300]
        raise RuntimeError(f"llama-server HTTP {exc.code}: {err_body or exc.reason}") from exc
    except Exception as exc:
        raise RuntimeError(f"llama-server indisponível em {base}: {exc}") from exc


def _ollama_post_json(path: str, payload: dict[str, Any], timeout: float = 15.0) -> dict[str, Any]:
    base = _get_ollama_base()
    raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(
        f"{base}{path}",
        data=raw,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8", errors="replace"))
    except urllib.error.HTTPError as exc:
        err_body = exc.read().decode("utf-8", errors="replace")[:300]
        raise RuntimeError(f"Ollama HTTP {exc.code}: {err_body or exc.reason}") from exc
    except Exception as exc:
        raise RuntimeError(f"Ollama indisponível em {base}: {exc}") from exc


def _embed_text_ollama(
    text: str,
    model: str | None = None,
    timeout: float = 12.0,
    keep_alive: str | int = "2m",
) -> tuple[tuple[float, ...], str]:
    clean = re.sub(r"\s+", " ", (text or "").strip())[:6000]
    if not clean:
        raise ValueError("Texto vazio para embedding.")

    eff_model = (model or "").strip()
    if not eff_model:
        info = _check_ollama_quick()
        if not info.get("reachable"):
            raise RuntimeError("Ollama offline. Inicia com: systemctl start ollama (ou ollama serve).")
        eff_model = info.get("embedModel") or ""
        if not eff_model:
            raise RuntimeError("Nenhum modelo de embeddings encontrado no Ollama (ex.: ollama pull nomic-embed-text).")

    # 1) Endpoint moderno Ollama (/api/embed)
    try:
        data = _ollama_post_json("/api/embed", {"model": eff_model, "input": clean, "keep_alive": keep_alive}, timeout=timeout)
        embs = data.get("embeddings")
        if isinstance(embs, list) and embs and isinstance(embs[0], list) and embs[0]:
            return _l2_normalize(embs[0]), eff_model
        if isinstance(data.get("embedding"), list) and data["embedding"]:
            return _l2_normalize(data["embedding"]), eff_model
    except RuntimeError as exc:
        if "HTTP 404" not in str(exc):
            raise

    # 2) Fallback para endpoint clássico (/api/embeddings)
    data2 = _ollama_post_json("/api/embeddings", {"model": eff_model, "prompt": clean, "keep_alive": keep_alive}, timeout=timeout)
    vec = data2.get("embedding")
    if not isinstance(vec, list) or not vec:
        raise RuntimeError("Ollama não devolveu vetor de embedding válido.")
    return _l2_normalize(vec), eff_model


def _embed_query_cached(
    query: str,
    model: str,
    timeout: float = 1.8,
    *,
    skip_health_check: bool = False,
) -> tuple[float, ...] | None:
    key = (model, query.strip().lower())
    with _EMBED_CACHE_LOCK:
        hit = _QUERY_EMBED_CACHE.get(key)
        if hit is not None:
            _QUERY_EMBED_CACHE.move_to_end(key)
            return hit

    if not skip_health_check:
        info = _check_ollama_quick()
        if not info.get("reachable"):
            return None
    try:
        vec, _used = _embed_text_ollama(query, model=model, timeout=timeout)
    except Exception:
        return None

    with _EMBED_CACHE_LOCK:
        _QUERY_EMBED_CACHE[key] = vec
        _QUERY_EMBED_CACHE.move_to_end(key)
        while len(_QUERY_EMBED_CACHE) > _QUERY_EMBED_CACHE_MAX:
            _QUERY_EMBED_CACHE.popitem(last=False)
    return vec


def _build_chat_semantic_doc(
    conn: sqlite3.Connection,
    row: sqlite3.Row,
    folder_names: dict[str, str] | None = None,
) -> str:
    parts = [f"Título: {row['title']}"]
    if folder_names is not None:
        fname = folder_names.get(row["folder_id"])
        if fname:
            parts.append(f"Pasta: {fname}")
    else:
        f_row = conn.execute("SELECT name FROM folders WHERE id = ?", (row["folder_id"],)).fetchone()
        if f_row:
            parts.append(f"Pasta: {f_row['name']}")
    if row["summary"]:
        parts.append(f"Objetivo: {row['summary']}")
    if row["current_state"]:
        parts.append(f"Estado atual: {row['current_state']}")
    decs = _parse_json_list(row["decisions_json"])
    if decs:
        parts.append("Decisões: " + "; ".join(str(x) for x in decs[:8]))
    tags = _parse_json_list(row["tags_json"])
    if tags:
        parts.append("Tags: " + ", ".join(str(x) for x in tags[:12]))
    if row["notes"]:
        parts.append(f"Notas: {row['notes']}")

    # Include first 2 turns + last 8 turns (compact excerpts)
    first_rows = conn.execute(
        "SELECT id, role, content FROM chat_turns WHERE chat_id = ? ORDER BY seq_hint ASC, id ASC LIMIT 2",
        (row["id"],),
    ).fetchall()
    last_rows = conn.execute(
        """
        SELECT id, role, content FROM (
            SELECT id, seq_hint, role, content FROM chat_turns
            WHERE chat_id = ?
            ORDER BY seq_hint DESC, id DESC LIMIT 8
        ) ORDER BY seq_hint ASC, id ASC
        """,
        (row["id"],),
    ).fetchall()

    seen_turn_ids: set[int] = set()
    turn_snippets: list[str] = []
    for tr in [*first_rows, *last_rows]:
        if tr["id"] in seen_turn_ids:
            continue
        seen_turn_ids.add(tr["id"])
        who = "U" if tr["role"] == "user" else "A"
        snippet = re.sub(r"\s+", " ", tr["content"]).strip()[:360]
        if snippet:
            turn_snippets.append(f"{who}: {snippet}")

    if turn_snippets:
        parts.append("Conversa:\n" + "\n".join(turn_snippets))
    return "\n".join(parts)[:5200]


def embed_chat_ollama(
    raw_chat_id: str,
    *,
    force: bool = False,
    model: str | None = None,
    keep_alive: str | int = "2m",
) -> dict[str, Any]:
    init_db()
    chat_id, _, _ = normalize_chat_id(raw_chat_id, "gemini")
    info = _check_ollama_quick()
    if not info.get("reachable"):
        raise RuntimeError("Ollama offline em 127.0.0.1:11434.")
    embed_model = (model or info.get("embedModel") or "").strip()
    if not embed_model:
        raise RuntimeError("Modelo de embeddings ausente no Ollama (ex.: nomic-embed-text).")

    conn = _connect()
    try:
        row = conn.execute("SELECT * FROM chat_threads WHERE id = ?", (chat_id,)).fetchone()
        if row is None:
            raise KeyError(f"Chat não encontrado: {chat_id}")
        doc = _build_chat_semantic_doc(conn, row)
        src_hash = hashlib.sha256(f"{embed_model}|{doc}".encode("utf-8")).hexdigest()
        existing = conn.execute(
            "SELECT model, dim, source_hash FROM chat_embeddings WHERE chat_id = ?",
            (chat_id,),
        ).fetchone()
    finally:
        conn.close()

    if not force and existing is not None and existing["source_hash"] == src_hash and existing["model"] == embed_model:
        return {"ok": True, "chat_id": chat_id, "status": "skipped", "model": embed_model, "dim": int(existing["dim"])}

    vec, used_model = _embed_text_ollama(doc, model=embed_model, timeout=15.0, keep_alive=keep_alive)
    blob = _pack_vec(vec)
    now = utc_now_iso()

    with _WRITE_LOCK:
        conn = _connect()
        try:
            conn.execute(
                """
                INSERT INTO chat_embeddings (chat_id, model, dim, vector_blob, source_hash, updated_at)
                VALUES (?, ?, ?, ?, ?, ?)
                ON CONFLICT(chat_id) DO UPDATE SET
                    model = excluded.model,
                    dim = excluded.dim,
                    vector_blob = excluded.vector_blob,
                    source_hash = excluded.source_hash,
                    updated_at = excluded.updated_at
                """,
                (chat_id, used_model, len(vec), blob, src_hash, now),
            )
            conn.commit()
        finally:
            conn.close()

    return {"ok": True, "chat_id": chat_id, "status": "indexed", "model": used_model, "dim": len(vec)}


def index_all_embeddings_ollama(payload: dict[str, Any] | None = None) -> dict[str, Any]:
    init_db()
    payload = payload or {}
    force = bool(payload.get("force", False))
    include_all = bool(payload.get("all", False))
    info = _check_ollama_quick(force=True)
    if not info.get("reachable"):
        raise RuntimeError("Ollama offline em 127.0.0.1:11434.")
    embed_model = str(payload.get("model") or info.get("embedModel") or "").strip()
    if not embed_model:
        raise RuntimeError("Nenhum modelo de embeddings encontrado no Ollama (ex.: nomic-embed-text).")

    work_items: list[tuple[str, str, str]] = []
    skipped = 0
    dim = 0
    total = 0

    conn = _connect()
    try:
        folder_names = {
            fr["id"]: fr["name"] for fr in conn.execute("SELECT id, name FROM folders").fetchall()
        }
        existing_embs = {
            er["chat_id"]: (er["model"], int(er["dim"] or 0), er["source_hash"])
            for er in conn.execute("SELECT chat_id, model, dim, source_hash FROM chat_embeddings").fetchall()
        }
        if include_all:
            rows = conn.execute("SELECT * FROM chat_threads WHERE status != 'archived' ORDER BY last_activity_at DESC").fetchall()
        else:
            rows = conn.execute(
                """
                SELECT * FROM chat_threads
                WHERE status != 'archived'
                  AND (pinned_in_gemini = 1 OR pinned_in_hub = 1 OR parent_chat_id IS NOT NULL OR turns_count > 0)
                ORDER BY last_activity_at DESC
                """
            ).fetchall()
        total = len(rows)
        for row in rows:
            cid = row["id"]
            doc = _build_chat_semantic_doc(conn, row, folder_names=folder_names)
            src_hash = hashlib.sha256(f"{embed_model}|{doc}".encode("utf-8")).hexdigest()
            prev = existing_embs.get(cid)
            if not force and prev is not None and prev[0] == embed_model and prev[2] == src_hash:
                dim = max(dim, prev[1])
                skipped += 1
                continue
            work_items.append((cid, doc, src_hash))
    finally:
        conn.close()

    indexed = 0
    failed = 0
    errors: list[str] = []
    pending_writes: list[tuple[Any, ...]] = []

    for cid, doc, src_hash in work_items:
        try:
            vec, used_model = _embed_text_ollama(doc, model=embed_model, timeout=15.0, keep_alive=keep_alive)
            dim = max(dim, len(vec))
            pending_writes.append((cid, used_model, len(vec), _pack_vec(vec), src_hash, utc_now_iso()))
            indexed += 1
        except Exception as exc:
            failed += 1
            if len(errors) < 5:
                errors.append(f"{cid}: {exc}")

    if pending_writes:
        with _WRITE_LOCK:
            wconn = _connect()
            try:
                wconn.executemany(
                    """
                    INSERT INTO chat_embeddings (chat_id, model, dim, vector_blob, source_hash, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?)
                    ON CONFLICT(chat_id) DO UPDATE SET
                        model = excluded.model,
                        dim = excluded.dim,
                        vector_blob = excluded.vector_blob,
                        source_hash = excluded.source_hash,
                        updated_at = excluded.updated_at
                    """,
                    pending_writes,
                )
                wconn.commit()
            finally:
                wconn.close()

    return {
        "ok": True,
        "model": embed_model,
        "dim": dim,
        "total": total,
        "indexed": indexed,
        "skipped": skipped,
        "failed": failed,
        "errors": errors,
    }


def _repair_truncated_json(candidate: str) -> dict[str, Any] | None:
    """Tenta reparar um objeto JSON truncado pelo limite de tokens (fecha aspas, listas e chavetas)."""
    s = (candidate or "").strip()
    start = s.find("{")
    if start < 0:
        return None
    s = s[start:]
    stack: list[str] = []
    in_str = False
    esc = False
    for ch in s:
        if in_str:
            if esc:
                esc = False
            elif ch == "\\":
                esc = True
            elif ch == '"':
                in_str = False
            continue
        if ch == '"':
            in_str = True
        elif ch == "{":
            stack.append("}")
        elif ch == "[":
            stack.append("]")
        elif ch in ("}", "]") and stack and stack[-1] == ch:
            stack.pop()

    repaired = s
    if in_str:
        if esc:
            repaired = repaired[:-1]
        repaired += '"'
    repaired = re.sub(r",\s*$", "", repaired.rstrip())
    # Se terminou logo após "chave": sem valor, remove a chave órfã
    repaired = re.sub(r',?\s*"[^"]*"\s*:\s*$', "", repaired)
    repaired += "".join(reversed(stack))
    try:
        obj = json.loads(repaired)
        if isinstance(obj, dict):
            return obj
    except json.JSONDecodeError:
        return None
    return None


def _salvage_json_fields(raw_text: str) -> dict[str, Any] | None:
    """Último recurso: extrai campos completos (strings e listas) de JSON parcialmente malformado."""
    out: dict[str, Any] = {}
    for m in re.finditer(r'"([a-zA-Z0-9_áàâãéêíóôõúç]+)"\s*:\s*"((?:[^"\\]|\\.)*)"', raw_text):
        key = m.group(1)
        try:
            val = json.loads('"' + m.group(2) + '"')
        except Exception:
            val = m.group(2)
        if val and key not in out:
            out[key] = val
    for m in re.finditer(r'"([a-zA-Z0-9_áàâãéêíóôõúç]+)"\s*:\s*\[([\s\S]*?)(?:\]|$)', raw_text):
        key = m.group(1)
        if key in out:
            continue
        items: list[str] = []
        for im in re.finditer(r'"((?:[^"\\]|\\.)*)"', m.group(2)):
            try:
                items.append(json.loads('"' + im.group(1) + '"'))
            except Exception:
                items.append(im.group(1))
        if items:
            out[key] = items
    return out if out else None


def _extract_json_object(raw_text: str, done_reason: str = "") -> dict[str, Any]:
    txt = (raw_text or "").strip()
    if txt.startswith("```"):
        txt = re.sub(r"^```(?:json)?\s*", "", txt, flags=re.IGNORECASE)
        txt = re.sub(r"\s*```$", "", txt)
    try:
        obj = json.loads(txt)
        if isinstance(obj, dict):
            return obj
    except json.JSONDecodeError:
        pass
    m = re.search(r"\{[\s\S]*\}", txt)
    if m:
        try:
            obj = json.loads(m.group(0))
            if isinstance(obj, dict):
                return obj
        except json.JSONDecodeError:
            pass
    repaired = _repair_truncated_json(txt)
    if repaired:
        return repaired
    salvaged = _salvage_json_fields(txt)
    if salvaged:
        return salvaged
    hint = f" (done_reason={done_reason})" if done_reason else ""
    raise ValueError(f"Resposta do Ollama não continha JSON válido{hint}.")


def _pick_first_str(obj: dict[str, Any], keys: tuple[str, ...]) -> str:
    lower_map = {str(k).strip().lower(): v for k, v in obj.items()}
    for k in keys:
        v = lower_map.get(k)
        if isinstance(v, str) and v.strip():
            return v.strip()
        if isinstance(v, list) and v and all(isinstance(x, str) for x in v):
            joined = "; ".join(x.strip() for x in v if x.strip())
            if joined:
                return joined
    return ""


def _pick_first_list(obj: dict[str, Any], keys: tuple[str, ...]) -> list[str]:
    lower_map = {str(k).strip().lower(): v for k, v in obj.items()}
    for k in keys:
        v = lower_map.get(k)
        if isinstance(v, list):
            items = [str(x).strip() for x in v if str(x).strip()]
            if items:
                return items
        if isinstance(v, str) and v.strip():
            items = [re.sub(r"^[-*•#\s]+", "", x).strip() for x in re.split(r"[\n,;]+", v) if x.strip()]
            if items:
                return items
    return []


_HIGH_SIGNAL_RE = re.compile(
    r"(?:/home/|~/|https?://|\.[a-z0-9]{1,5}\b|\bv\d+\.\d+|\b(?:decid|escolh|final|arquitet|erro|corrig|solu[cç]|regra|config|schema|endpoint|comando|python3|systemctl|ollama|git\s+|sqlite|fts5|btrfs|limine|cachyos|supabase|pendente|pr[oó]ximo\s+passo)\b)",
    re.IGNORECASE,
)


def _score_middle_turn(role: str, content: str) -> float:
    txt = (content or "").strip()
    if len(txt) < 35:
        return 0.0
    hits = len(_HIGH_SIGNAL_RE.findall(txt))
    # Valoriza decisões, caminhos, código/listas e perguntas substantivas do utilizador
    len_bonus = min(len(txt), 2400) / 800.0
    struct_bonus = 1.2 if ("\n-" in txt or "\n*" in txt or "```" in txt or "##" in txt) else 0.0
    role_bonus = 0.6 if role == "user" else 0.3
    return hits * 1.4 + len_bonus + struct_bonus + role_bonus


def _select_stratified_middle(middle_turns: list[sqlite3.Row], max_items: int) -> list[sqlite3.Row]:
    """Seleciona até max_items turnos de alto sinal distribuídos de forma uniforme pelo meio do chat."""
    if not middle_turns or max_items <= 0:
        return []
    if len(middle_turns) <= max_items:
        return middle_turns
    buckets = min(max_items, len(middle_turns))
    step = len(middle_turns) / buckets
    chosen: list[sqlite3.Row] = []
    for b in range(buckets):
        lo = int(b * step)
        hi = max(lo + 1, int((b + 1) * step))
        segment = middle_turns[lo:hi]
        best = max(segment, key=lambda r: _score_middle_turn(r["role"], r["content"]))
        chosen.append(best)
    return chosen


def _is_protocol_noise_turn(role: str, content: str) -> bool:
    txt = content or ""
    if role == "user" and RENEW_SENTINEL_TEXT in txt:
        return True
    if role == "model" and (
        "[AICENTER_CHECKPOINT]" in txt
        or "[AICENTER_BOOT_PROMPT]" in txt
        or ("AICENTER_CHECKPOINT" in txt and "AICENTER_BOOT_PROMPT" in txt)
    ):
        return True
    return False


def summarize_chat_ollama(payload: dict[str, Any]) -> dict[str, Any]:
    """Gera Ficha Viva (amostragem estratificada 3 zonas) ou Handoff Offline rico via Ollama local."""
    init_db()
    t0 = time.monotonic()
    raw_id = str(payload.get("chat_id") or payload.get("id") or "").strip()
    chat_id, _, _ = normalize_chat_id(raw_id, str(payload.get("platform") or "gemini"))
    also_checkpoint = bool(payload.get("also_checkpoint", False))
    queue_boot = bool(payload.get("queue_boot", False))
    skip_embed = bool(payload.get("skip_embed", False))
    auto_unload = bool(payload.get("auto_unload", False))

    info = _check_ollama_quick()
    if not info.get("reachable"):
        raise RuntimeError("Ollama offline em 127.0.0.1:11434.")
    default_model = info.get("handoffModel") if also_checkpoint else info.get("chatModel")
    chat_model = str(payload.get("model") or default_model or info.get("chatModel") or "").strip()
    if not chat_model:
        raise RuntimeError("Nenhum modelo de chat disponível no Ollama (ex.: qwen2.5:3b ou llama3.1:8b).")

    with _SUMMARIZE_LOCK:
        if chat_id in _SUMMARIZE_IN_FLIGHT:
            raise ValueError("Já existe um resumo Ollama em curso para este chat. Aguarda a conclusão.")
        _SUMMARIZE_IN_FLIGHT.add(chat_id)

    try:
        return _summarize_chat_ollama_locked(
            chat_id=chat_id,
            chat_model=chat_model,
            also_checkpoint=also_checkpoint,
            queue_boot=queue_boot,
            skip_embed=skip_embed,
            auto_unload=auto_unload,
            t0=t0,
        )
    finally:
        with _SUMMARIZE_LOCK:
            _SUMMARIZE_IN_FLIGHT.discard(chat_id)


_TRIVIAL_USER_TURN_RE = re.compile(
    r"^(?:sim|n[aã]o|ok|okay|certo|perfeito|obrigado|obg|fixes?|continua|avan[cç]a|faz isso|faz|bora|t[aá] bom|pronto|done|feito|boa|fixe|top|gostei)[.!?…\s]*$",
    re.IGNORECASE,
)


def _extract_topic_line(content: str, max_len: int = 135) -> str:
    """Extrai a primeira linha substantiva de um pedido do utilizador (ignora caminhos de terminal soltos)."""
    lines = [ln.strip() for ln in (content or "").splitlines() if ln.strip()]
    picked = ""
    for ln in lines:
        if ln.startswith(("❯", "$ ", "~/OneDrive", "[OK]", "[PASS]", "[WARN]", "[FAIL]", "===", "```")):
            continue
        cleaned = re.sub(r"\s+", " ", ln).strip()
        if len(cleaned) >= 12:
            picked = cleaned
            break
    if not picked:
        picked = re.sub(r"\s+", " ", (content or "").strip())
    if len(picked) > max_len:
        picked = picked[: max_len - 1].rstrip() + "…"
    return picked


def _build_user_topic_arc(clean_turns: list[sqlite3.Row], max_points: int = 14) -> list[str]:
    """Constrói a linha temporal dos pedidos substantivos do utilizador do 1.º ao último turno."""
    substantive = [
        t
        for t in clean_turns
        if t["role"] == "user"
        and len((t["content"] or "").strip()) >= 18
        and not _TRIVIAL_USER_TURN_RE.match((t["content"] or "").strip())
    ]
    if not substantive:
        substantive = [t for t in clean_turns if t["role"] == "user" and (t["content"] or "").strip()]
    if not substantive:
        return []

    if len(substantive) <= max_points:
        chosen = substantive
    else:
        # Garante sempre o 1.º pedido e o último pedido, amostrando os restantes de forma uniforme
        chosen = [substantive[0]]
        inner_slots = max_points - 2
        inner_pool = substantive[1:-1]
        step = len(inner_pool) / inner_slots
        for i in range(inner_slots):
            lo = int(i * step)
            hi = max(lo + 1, int((i + 1) * step))
            seg = inner_pool[lo:hi]
            best = max(seg, key=lambda r: _score_middle_turn(r["role"], r["content"]))
            chosen.append(best)
        chosen.append(substantive[-1])

    out: list[str] = []
    for t in chosen:
        line = _extract_topic_line(t["content"], max_len=135)
        if line:
            out.append(f"- [T{t['seq_hint'] + 1}] {line}")
    return out


def _clean_robotic_prefix(text: str) -> str:
    """Remove fórmulas robóticas iniciais caso um modelo pequeno insista nelas."""
    s = (text or "").strip()
    patterns = (
        r"^(?:(?:este|o)\s+chat|esta\s+conversa|a\s+conversa)\s+(?:resolveu?|prepara|trata\s+de|foca-se\s+em|concentra-se\s+em|dedica-se\s+a|serve\s+para|aborda|abrange|cobre|discute|inclui|detalha|descreve|explora|apresenta|resum[ei]u?|est[aá]\s+focad[ao]\s+em)\s+",
        r"^responde\s+a\s+uma\s+pergunta\s+sobre\s+",
        r"^(?:prepara[cç][aã]o|cria[cç][aã]o|gest[aã]o)\s+de\s+um\s+chat\s+(?:para|sobre)\s+",
        r"^a\s+prepara[cç][aã]o\s+de\s+um\s+chat\s+(?:para|sobre)\s+",
    )
    for _ in range(2):
        prev = s
        for pat in patterns:
            s = re.sub(pat, "", s, flags=re.IGNORECASE).strip()
        if s == prev:
            break
    # Se sobrar artigo solto após remover "O chat abrange a ..." -> manter frase natural capitalizada
    if s and s[0].islower():
        s = s[0].upper() + s[1:]
    return s


def _summarize_chat_ollama_locked(
    *,
    chat_id: str,
    chat_model: str,
    also_checkpoint: bool,
    queue_boot: bool,
    skip_embed: bool,
    auto_unload: bool = False,
    t0: float,
) -> dict[str, Any]:
    conn = _connect()
    try:
        row = conn.execute("SELECT * FROM chat_threads WHERE id = ?", (chat_id,)).fetchone()
        if row is None:
            raise KeyError(f"Chat não encontrado: {chat_id}")
        all_raw_turns = conn.execute(
            "SELECT id, seq_hint, role, content FROM chat_turns WHERE chat_id = ? ORDER BY seq_hint ASC, id ASC",
            (chat_id,),
        ).fetchall()
        latest_cp = conn.execute(
            "SELECT checkpoint_md FROM chat_checkpoints WHERE chat_id = ? ORDER BY created_at DESC, id DESC LIMIT 1",
            (chat_id,),
        ).fetchone()
    finally:
        conn.close()

    clean_turns = [t for t in all_raw_turns if not _is_protocol_noise_turn(t["role"], t["content"])]

    if not clean_turns and not (row["summary"] or row["notes"]):
        raise ValueError(
            "Este chat ainda não tem turnos capturados. Abre-o no Gemini e clica em 'Importar histórico completo' na pílula do Radar."
        )

    # 1. Mapa Temático Global (pedidos substantivos do utilizador do 1.º ao último turno)
    arc_lines = _build_user_topic_arc(clean_turns, max_points=16 if also_checkpoint else 10)
    arc_cap = 2100 if also_checkpoint else 1150
    arc_block = "\n".join(arc_lines)[:arc_cap]

    # 2. Amostragem estratificada das 3 zonas (enxuta e equilibrada na Ficha Viva para prefill rápido em CPU)
    head_lim = 3 if also_checkpoint else 2
    tail_lim = 12 if also_checkpoint else 3
    mid_lim = 10 if also_checkpoint else 4

    n_clean = len(clean_turns)
    if n_clean <= head_lim + tail_lim:
        head_turns = clean_turns[:head_lim]
        mid_turns: list[sqlite3.Row] = []
        tail_turns = clean_turns[head_lim:]
    else:
        head_turns = clean_turns[:head_lim]
        tail_turns = clean_turns[-tail_lim:]
        mid_pool = clean_turns[head_lim : n_clean - tail_lim]
        mid_turns = _select_stratified_middle(mid_pool, mid_lim)

    # Orçamento calibrado para CPU:
    # - Ficha Viva: 4.600 chars (~1.2k tokens em num_ctx=4096) -> ~2x mais rápido em CPU e sem diluição
    # - Handoff Offline: 13.500 chars (~3.5k tokens em num_ctx=8192) -> máxima densidade para renovação
    total_budget = 13500 if also_checkpoint else 4600

    # Em Ficha Viva, NÃO reinjetamos summary/decisions antigos (evita perpetuar resumos fracos/contaminados).
    prior_parts: list[str] = []
    if row["notes"]:
        prior_parts.append(f"Notas manuais do utilizador: {row['notes'][:300]}")
    if also_checkpoint:
        if row["summary"]:
            prior_parts.append(f"Resumo prévio: {row['summary'][:300]}")
        prev_decs = _parse_json_list(row["decisions_json"])
        if prev_decs:
            prior_parts.append("Decisões prévias: " + "; ".join(str(x) for x in prev_decs[:8]))
        if latest_cp and latest_cp["checkpoint_md"]:
            prior_parts.append("Último checkpoint:\n" + latest_cp["checkpoint_md"].strip()[:1000])
    prior_block = "\n".join(prior_parts)[: (1300 if also_checkpoint else 320)]

    avail_budget = max(1800, total_budget - len(prior_block) - len(arc_block))
    if also_checkpoint:
        tail_budget = int(avail_budget * 0.50)
        mid_budget = int(avail_budget * 0.30) if mid_turns else 0
        head_budget = avail_budget - tail_budget - mid_budget
    else:
        tail_budget = int(avail_budget * 0.30)
        mid_budget = int(avail_budget * 0.35) if mid_turns else 0
        head_budget = avail_budget - tail_budget - mid_budget

    tail_cap = 880 if also_checkpoint else 360
    mid_cap = 600 if also_checkpoint else 340
    head_cap = 600 if also_checkpoint else 440

    def _fmt_turns(rows_in: list[sqlite3.Row], cap: int, bgt: int) -> list[str]:
        out_l: list[str] = []
        rem = bgt
        for t in rows_in:
            who = "U" if t["role"] == "user" else "G"
            body = re.sub(r"\s+", " ", t["content"].strip())
            if len(body) > cap:
                keep_h = int(cap * 0.68)
                keep_t = max(70, cap - keep_h - 5)
                body = body[:keep_h].rstrip() + " […] " + body[-keep_t:].lstrip()
            chunk = f"[T{t['seq_hint'] + 1}] {who}: {body}"
            if len(chunk) > rem:
                chunk = chunk[:rem]
            if chunk:
                out_l.append(chunk)
                rem -= len(chunk)
            if rem <= 90:
                break
        return out_l

    head_lines = _fmt_turns(head_turns, head_cap, head_budget)
    mid_lines = _fmt_turns(mid_turns, mid_cap, mid_budget)
    recent_rev = _fmt_turns(list(reversed(tail_turns)), tail_cap, tail_budget)
    recent_lines = list(reversed(recent_rev))

    sections_tr: list[str] = []
    if prior_block:
        sections_tr.append("[NOTAS / MEMÓRIA PRÉVIA]\n" + prior_block)
    if arc_block:
        sections_tr.append("[MAPA TEMÁTICO GLOBAL — pedidos do utilizador do início ao fim]\n" + arc_block)
    if head_lines:
        sections_tr.append("[ZONA 1 · INÍCIO]\n" + "\n".join(head_lines))
    if mid_lines:
        sections_tr.append("[ZONA 2 · MARCOS INTERMÉDIOS]\n" + "\n".join(mid_lines))
    if recent_lines:
        sections_tr.append("[ZONA 3 · TURNOS FINAIS (apenas para current_state)]\n" + "\n".join(recent_lines))

    sampled_count = len(head_lines) + len(mid_lines) + len(recent_lines)
    transcript = "\n\n".join(sections_tr) if sections_tr else f"Resumo: {row['summary']}\nNotas: {row['notes']}"
    next_gen = int(row["generation"] or 1) + 1
    target_title = compute_versioned_title(row["title"], next_gen)

    # IMPORTANTE: ZERO exemplos concretos no system_msg (modelos 3B copiam exemplos literalmente para outros chats!)
    if also_checkpoint:
        system_msg = (
            "És um arquiteto de transferência de contexto. Responde APENAS com JSON válido em Português de Portugal (PT-PT) "
            "factual, baseado ESTRITAMENTE na transcrição fornecida (nunca inventes temas ausentes):\n"
            '- "objective": 1 a 2 frases (<=210 chars) em estilo nominal/direto sobre o propósito global do chat (MAPA TEMÁTICO + ZONAS 1 e 2; nunca começar por "O chat..." nem descrever só a última frase);\n'
            '- "current_state": 1 a 2 frases (<=260 chars) baseadas na ZONA 3 sobre o estado exato atual;\n'
            '- "decisions": lista de 3 a 8 decisões, regras ou entregas concretas ao longo do chat;\n'
            '- "paths_and_configs": lista de 0 a 8 caminhos, ficheiros, versões, URLs, portas ou comandos reais da conversa;\n'
            '- "discarded": lista de 0 a 5 abordagens rejeitadas ou erros resolvidos a não repetir;\n'
            '- "next_steps": lista de 1 a 4 próximos passos imediatos;\n'
            '- "tags": lista de 3 a 7 tags curtas sem #;\n'
            '- "boot_prompt": dossiê autocontido em PT-PT pronto a colar num chat novo com zero memória.'
        )
        num_ctx = 8192
        num_predict = 1500
        req_timeout = 240.0
        json_schema: dict[str, Any] = {
            "type": "object",
            "properties": {
                "objective": {"type": "string"},
                "current_state": {"type": "string"},
                "decisions": {"type": "array", "items": {"type": "string"}},
                "paths_and_configs": {"type": "array", "items": {"type": "string"}},
                "discarded": {"type": "array", "items": {"type": "string"}},
                "next_steps": {"type": "array", "items": {"type": "string"}},
                "tags": {"type": "array", "items": {"type": "string"}},
                "boot_prompt": {"type": "string"},
            },
            "required": [
                "objective",
                "current_state",
                "decisions",
                "paths_and_configs",
                "discarded",
                "next_steps",
                "tags",
                "boot_prompt",
            ],
        }
    else:
        system_msg = (
            "Gera uma Ficha Viva em JSON válido e Português de Portugal (PT-PT), baseada ESTRITAMENTE no conteúdo fornecido.\n"
            "Campos obrigatórios:\n"
            '- "objective": resumo global do tópico inteiro em 1 frase nominal direta (<=190 chars), combinando o TÍTULO + MAPA TEMÁTICO + ZONAS 1 e 2. '
            'Não descrevas apenas um micro-ajuste final e não comeces por "O chat...", "A conversa..." ou "Responde a...".\n'
            '- "current_state": 1 frase (<=180 chars) sobre o ponto mais recente na ZONA 3 e o que falta fazer.\n'
            '- "decisions": 2 a 5 escolhas, resultados ou factos concretos distribuídos pelo chat (<=100 chars cada).\n'
            '- "tags": 3 a 6 tags curtas sem #, relevantes para este chat específico.'
        )
        num_ctx = 4096
        num_predict = 420
        req_timeout = 180.0
        json_schema = {
            "type": "object",
            "properties": {
                "objective": {"type": "string"},
                "current_state": {"type": "string"},
                "decisions": {"type": "array", "items": {"type": "string"}},
                "tags": {"type": "array", "items": {"type": "string"}},
            },
            "required": ["objective", "current_state", "decisions", "tags"],
        }

    user_msg = (
        f"TÍTULO DO CHAT: {row['title']}\n"
        f"PASTA: {row['folder_id']} | GERAÇÃO: v{row['generation']} | TURNOS VÁLIDOS: {len(clean_turns)}\n\n"
        f"{transcript}\n\n"
        f'Resume ESTRITAMENTE o chat "{row["title"]}" acima em JSON PT-PT.'
    )

    info_now = _check_ollama_quick()
    llama_base = _get_llamacpp_base()
    use_llamacpp = chat_model in _probe_llamacpp_models(llama_base) or (
        info_now.get("chatBackend") == "llama-cpp" and chat_model == info_now.get("chatModel")
    )
    if use_llamacpp:
        was_loaded = _is_llamacpp_model_loaded(llama_base, chat_model) if auto_unload else True
        oai_body: dict[str, Any] = {
            "model": chat_model,
            "stream": False,
            "temperature": 0.12,
            "max_tokens": num_predict,
            "chat_template_kwargs": {"enable_thinking": False},
            "reasoning_budget": 0,
            "response_format": {
                "type": "json_schema",
                "json_schema": {"name": "ai_center_summary", "schema": json_schema},
            },
            "messages": [
                {"role": "system", "content": system_msg},
                {"role": "user", "content": user_msg},
            ],
        }
        try:
            try:
                oai_resp = _llamacpp_post_json("/v1/chat/completions", oai_body, timeout=req_timeout)
            except RuntimeError as exc:
                if "HTTP 400" in str(exc):
                    oai_body["response_format"] = {"type": "json_object"}
                    oai_resp = _llamacpp_post_json("/v1/chat/completions", oai_body, timeout=req_timeout)
                else:
                    raise
        finally:
            if auto_unload and not was_loaded:
                _unload_llamacpp_model(llama_base, chat_model)
        choices = oai_resp.get("choices") or []
        choice0 = choices[0] if choices else {}
        raw_content = str((choice0.get("message") or {}).get("content") or "").strip()
        done_reason = str(choice0.get("finish_reason") or "")
    else:
        req_body: dict[str, Any] = {
            "model": chat_model,
            "stream": False,
            "format": json_schema,
            "keep_alive": 0 if auto_unload else "10m",
            "options": {
                "temperature": 0.12,
                "num_ctx": num_ctx,
                "num_predict": num_predict,
                "num_thread": _resolve_ollama_threads(),
            },
            "messages": [
                {"role": "system", "content": system_msg},
                {"role": "user", "content": user_msg},
            ],
        }
        try:
            resp = _ollama_post_json("/api/chat", req_body, timeout=req_timeout)
        except RuntimeError as exc:
            if "HTTP 400" in str(exc):
                req_body["format"] = "json"
                resp = _ollama_post_json("/api/chat", req_body, timeout=req_timeout)
            else:
                raise
        raw_content = ((resp.get("message") or {}).get("content") or resp.get("response") or "").strip()
        done_reason = str(resp.get("done_reason") or "")
    parsed = _extract_json_object(raw_content, done_reason=done_reason)

    objective = _clean_robotic_prefix(
        _pick_first_str(parsed, ("objective", "objetivo", "summary", "resumo", "proposito", "propósito"))
    )[:1200]
    current_state = _pick_first_str(parsed, ("current_state", "estado_atual", "estado atual", "estado", "status"))[:1500]
    decisions = [x[:280] for x in _pick_first_list(parsed, ("decisions", "decisoes", "decisões", "escolhas"))][:10]
    paths_and_configs = [x[:280] for x in _pick_first_list(parsed, ("paths_and_configs", "caminhos_e_configs", "configs", "caminhos"))][:10]
    discarded = [x[:280] for x in _pick_first_list(parsed, ("discarded", "descartado", "evitar"))][:8]
    next_steps = [x[:280] for x in _pick_first_list(parsed, ("next_steps", "proximos_passos", "próximos_passos"))][:6]
    tags = [re.sub(r"^#", "", x)[:36] for x in _pick_first_list(parsed, ("tags", "etiquetas", "palavras_chave"))][:10]
    boot_prompt = _pick_first_str(parsed, ("boot_prompt", "prompt_arranque", "prompt_de_arranque", "prompt"))[:16000]

    if not any((objective, current_state, decisions, tags, boot_prompt)):
        raise ValueError(f"Ollama ({chat_model}) devolveu JSON sem campos reconhecidos: {raw_content[:180]}")

    if also_checkpoint:
        extra_blocks: list[str] = []
        if decisions and len(boot_prompt) < 350:
            extra_blocks.append("**Decisões fechadas:**\n" + "\n".join(f"- {d}" for d in decisions))
        if paths_and_configs and not any(p[:24] in boot_prompt for p in paths_and_configs[:2]):
            extra_blocks.append("**Caminhos, ficheiros e configurações:**\n" + "\n".join(f"- {p}" for p in paths_and_configs))
        if discarded and not any(d[:20] in boot_prompt for d in discarded[:2]):
            extra_blocks.append("**Já descartado / a não repetir:**\n" + "\n".join(f"- {d}" for d in discarded))
        if next_steps and not any(s[:20] in boot_prompt for s in next_steps[:2]):
            extra_blocks.append("**Próximos passos imediatos:**\n" + "\n".join(f"- {s}" for s in next_steps))

        if not boot_prompt:
            boot_prompt = (
                f"Vamos continuar o trabalho em **{row['title']}**.\n\n"
                f"- **Objetivo:** {objective}\n"
                f"- **Estado atual:** {current_state}\n"
                + ("\n\n" + "\n\n".join(extra_blocks) if extra_blocks else "")
                + "\n\nConfirma de forma breve (em 3–5 pontos em Português de Portugal) que assimilaste este contexto e propõe o próximo passo imediato."
            )
        elif extra_blocks:
            boot_prompt = boot_prompt.rstrip() + "\n\n---\n\n" + "\n\n".join(extra_blocks)

        if target_title and target_title not in boot_prompt:
            boot_prompt = f"[Continuação: {target_title}]\n\n{boot_prompt}"

    now = utc_now_iso()
    cp_id: int | None = None
    handoff_info: dict[str, Any] | None = None

    with _WRITE_LOCK:
        conn = _connect()
        try:
            conn.execute(
                """
                UPDATE chat_threads
                SET summary = COALESCE(NULLIF(?, ''), summary),
                    current_state = COALESCE(NULLIF(?, ''), current_state),
                    decisions_json = CASE WHEN ? != '[]' THEN ? ELSE decisions_json END,
                    tags_json = CASE WHEN ? != '[]' THEN ? ELSE tags_json END,
                    last_summarized_at = ?,
                    last_synced_at = ?
                WHERE id = ?
                """,
                (
                    objective,
                    current_state,
                    json.dumps(decisions, ensure_ascii=False),
                    json.dumps(decisions, ensure_ascii=False),
                    json.dumps(tags, ensure_ascii=False),
                    json.dumps(tags, ensure_ascii=False),
                    now,
                    now,
                    chat_id,
                ),
            )
            if also_checkpoint:
                cp_lines = [
                    f"OBJETIVO: {objective}",
                    f"ESTADO_ATUAL: {current_state}",
                ]
                if decisions:
                    cp_lines.append("DECISÕES:\n" + "\n".join(f"- {d}" for d in decisions))
                if paths_and_configs:
                    cp_lines.append("CAMINHOS_E_CONFIGS:\n" + "\n".join(f"- {p}" for p in paths_and_configs))
                if discarded:
                    cp_lines.append("DESCARTADO:\n" + "\n".join(f"- {d}" for d in discarded))
                if next_steps:
                    cp_lines.append("PRÓXIMOS_PASSOS:\n" + "\n".join(f"- {s}" for s in next_steps))
                if tags:
                    cp_lines.append("TAGS: " + ", ".join(tags))
                checkpoint_md = "\n".join(cp_lines)
                cur = conn.execute(
                    """
                    INSERT INTO chat_checkpoints (chat_id, child_chat_id, source, checkpoint_md, boot_prompt, summary_json, created_at)
                    VALUES (?, NULL, 'ollama', ?, ?, ?, ?)
                    """,
                    (
                        chat_id,
                        checkpoint_md,
                        boot_prompt,
                        json.dumps(
                            {
                                "objective": objective,
                                "current_state": current_state,
                                "decisions": decisions,
                                "paths_and_configs": paths_and_configs,
                                "discarded": discarded,
                                "next_steps": next_steps,
                                "tags": tags,
                                "model": chat_model,
                                "sampledTurns": sampled_count,
                                "arcPoints": len(arc_lines),
                                "totalCleanTurns": len(clean_turns),
                            },
                            ensure_ascii=False,
                        ),
                        now,
                    ),
                )
                cp_id = int(cur.lastrowid)

            updated_row = conn.execute(
                """
                SELECT t.*, (SELECT COUNT(*) FROM chat_checkpoints c WHERE c.chat_id = t.id) AS checkpoints_count
                FROM chat_threads t WHERE t.id = ?
                """,
                (chat_id,),
            ).fetchone()
            conn.commit()
        finally:
            conn.close()

    if also_checkpoint and queue_boot and cp_id is not None:
        handoff_info = request_handoff(
            {
                "kind": "boot_new",
                "source_chat_id": chat_id,
                "source_title": updated_row["title"],
                "checkpoint_id": cp_id,
                "boot_prompt": boot_prompt,
                "extra": {
                    "parent_generation": int(updated_row["generation"] or 1),
                    "target_title": target_title,
                    "source": "ollama",
                },
            }
        )

    embed_status = "skipped"
    if not skip_embed:
        def _bg_embed() -> None:
            try:
                embed_chat_ollama(chat_id, force=True, keep_alive=0 if auto_unload else "2m")
            except Exception:
                pass

        threading.Thread(target=_bg_embed, name=f"embed-{chat_id[:16]}", daemon=True).start()
        embed_status = "queued"

    elapsed_sec = round(time.monotonic() - t0, 1)
    return {
        "ok": True,
        "chat_id": chat_id,
        "model": chat_model,
        "elapsedSec": elapsed_sec,
        "sampledTurns": sampled_count,
        "arcPoints": len(arc_lines),
        "totalCleanTurns": len(clean_turns),
        "embedStatus": embed_status,
        "checkpoint_id": cp_id,
        "boot_prompt": boot_prompt,
        "handoff": handoff_info,
        "thread": _compute_thread_metrics(updated_row, datetime.now(timezone.utc)),
    }


def list_chats_for_resummarize(*, only_missing: bool = False, only_contaminated: bool = False) -> list[dict[str, Any]]:
    init_db()
    conn = _connect()
    try:
        extra = ""
        if only_missing:
            extra = "AND summary = ''"
        elif only_contaminated:
            extra = (
                "AND (summary LIKE '%técnicas teatrais, guiões de ensaio%' "
                "OR summary LIKE 'O chat abrange%' "
                "OR summary LIKE 'O chat resolve%' "
                "OR summary LIKE 'O chat prepara%' "
                "OR summary LIKE 'A conversa%' "
                "OR summary LIKE 'Preparação de um chat%' "
                "OR summary = '')"
            )
        rows = conn.execute(
            f"""
            SELECT id, title, turns_count, summary
            FROM chat_threads
            WHERE status = 'active' AND turns_count > 0 {extra}
            ORDER BY CASE WHEN sort_order > 0 THEN 0 ELSE 1 END ASC, sort_order ASC, last_activity_at DESC
            """
        ).fetchall()
        return [dict(r) for r in rows]
    finally:
        conn.close()


def list_linked_local_paths() -> set[str]:
    """Devolve o conjunto de pastas locais explicitamente associadas aos chats."""
    init_db()
    conn = _connect()
    try:
        rows = conn.execute(
            "SELECT DISTINCT linked_local_path FROM chat_threads WHERE linked_local_path != ''"
        ).fetchall()
        return {str(r["linked_local_path"]).strip() for r in rows if str(r["linked_local_path"]).strip()}
    finally:
        conn.close()


def audit_privacy(project_dir: Path | str) -> dict[str, Any]:
    """Audita isolamento de privacidade, permissões XDG, .gitignore e estado Git antes do deploy."""
    init_db()
    proj = Path(project_dir).expanduser().resolve()
    issues: list[str] = []
    warnings: list[str] = []

    db_path = get_db_path().resolve()
    tok_path = get_token_path().resolve()
    radar_path = get_radar_script_path().resolve()

    for label, p in (("SQLite DB", db_path), ("Bridge Token", tok_path), ("Radar Userscript", radar_path)):
        try:
            p.relative_to(proj)
            issues.append(f"{label} está dentro do repositório público: {p}")
        except ValueError:
            pass
        if platform.system() != "Windows" and p.is_file():
            mode = p.stat().st_mode & 0o777
            if mode & 0o077:
                warnings.append(f"Permissões demasiado abertas em {p.name} ({oct(mode)}); esperado 0o600.")

    forbidden_suffixes = (".db", ".db-wal", ".db-shm", ".sqlite", ".sqlite3", ".token", ".user.js")
    forbidden_prefixes = ("chat_os_backup_", "local_chats")
    forbidden_exact = {"bridge.token", "app_state.json", "project_ideas.json"}

    def _is_forbidden_rel(rel_str: str) -> bool:
        parts = [p.lower() for p in Path(rel_str).parts]
        name = parts[-1] if parts else rel_str.lower()
        if "supabase" in parts:
            return True
        if name == ".env" or name.startswith(".env."):
            return True
        if name in forbidden_exact:
            return True
        if name.endswith(forbidden_suffixes) or name.startswith(forbidden_prefixes):
            return True
        return False

    leaked_files: list[str] = []
    for root, dirs, files in os.walk(proj):
        if "supabase" in dirs:
            sup_rel = str(Path(root, "supabase").relative_to(proj)) + "/"
            leaked_files.append(sup_rel)
            dirs.remove("supabase")
        dirs[:] = [d for d in dirs if d not in (".git", "__pycache__", "node_modules", ".venv")]
        for fn in files:
            rel = str(Path(root, fn).relative_to(proj))
            if _is_forbidden_rel(rel):
                leaked_files.append(rel)
    if leaked_files:
        issues.append(f"Ficheiros privados detetados dentro do projeto: {', '.join(leaked_files)}")

    gi_path = proj / ".gitignore"
    gi_text = gi_path.read_text(encoding="utf-8", errors="ignore") if gi_path.is_file() else ""
    for rule in ("*.db", "*.token", "*.user.js", "chat_os_backup_*.json"):
        if rule not in gi_text:
            warnings.append(f"Regra ausente em .gitignore: {rule}")

    tracked_leaks: list[str] = []
    if (proj / ".git").exists():
        try:
            res = subprocess.run(["git", "-C", str(proj), "ls-files"], capture_output=True, text=True, timeout=5)
            if res.returncode == 0:
                for rel in res.stdout.splitlines():
                    if _is_forbidden_rel(rel) or "chat_os_backup_" in rel.lower():
                        tracked_leaks.append(rel)
        except Exception:
            pass
    if tracked_leaks:
        issues.append(f"Ficheiros privados rastreados pelo Git: {', '.join(tracked_leaks)}")

    health = get_health(include_ollama=True)
    return {
        "ok": len(issues) == 0,
        "version": CHAT_OS_VERSION,
        "projectDir": str(proj),
        "dbPath": str(db_path),
        "tokenPath": str(tok_path),
        "radarPath": str(radar_path),
        "issues": issues,
        "warnings": warnings,
        "health": health,
    }

RADAR_TEMPLATE_PATH = Path(__file__).resolve().parent / "chat_radar_template.js"


def _load_radar_template() -> str:
    if not RADAR_TEMPLATE_PATH.is_file():
        raise FileNotFoundError(f"Template do Radar não encontrado: {RADAR_TEMPLATE_PATH}")
    return RADAR_TEMPLATE_PATH.read_text(encoding="utf-8")


def generate_radar_userscript(port: int = 8090) -> tuple[Path, str]:
    """Gera o userscript Violentmonkey autenticado fora do OneDrive e fora do Git."""
    init_db()
    token = get_or_create_bridge_token()
    bridge_base = f"http://127.0.0.1:{int(port)}"
    content = (
        _load_radar_template()
        .replace("__BRIDGE_BASE__", bridge_base)
        .replace("__BRIDGE_TOKEN__", token)
    )
    out_path = get_radar_script_path()
    _atomic_write_private(out_path, content.encode("utf-8"))
    return out_path, content
