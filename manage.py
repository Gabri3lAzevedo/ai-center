#!/usr/bin/env python3
"""
AI Center — Utilitário CLI Local (manage.py v8.3)

Comandos:
    python3 manage.py serve [--port 8090] [--no-open]
    python3 manage.py validate
    python3 manage.py list
    python3 manage.py add-tool --name "Perplexity" --url "https://www.perplexity.ai/" --category llm
    python3 manage.py remove-tool --id perplexity
    python3 manage.py set-logo /caminho/para/logo.png
    python3 manage.py set-tool-logo <tool_id> /caminho/para/imagem.png
    python3 manage.py install-deadliner-uri
    python3 manage.py install-aicenter-uri
    python3 manage.py install-bridge
    python3 manage.py uninstall-bridge
    python3 manage.py sync-desafios
    python3 manage.py deploy [-m "Mensagem de commit"]
"""

from __future__ import annotations

import argparse
import errno
import functools
import hmac
import http.server
import json
import mimetypes
import os
import threading
import time
import urllib.request
import zipfile
import platform
import posixpath
import re
import shutil
import socket
import socketserver
import stat
import subprocess
import sys
import tempfile
import unicodedata
import urllib.parse
import webbrowser
from pathlib import Path

# === CHAT_OS_V50_IMPORT_START ===
try:
    import chat_os
except Exception:
    chat_os = None  # type: ignore[assignment]
# === CHAT_OS_V50_IMPORT_END ===
ROOT_DIR = Path(__file__).resolve().parent
CATALOG_PATH = ROOT_DIR / "data" / "catalog.json"

TOP_SHORTCUT_KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"]
VALID_LAYOUTS = {"auto", "split-50", "split-60-40", "cols-3", "grid-2x2"}
ALLOWED_DESKTOP_PROTOCOLS = {
    "vscode",
    "vscode-insiders",
    "zed",
    "claude",
    "antigravity",
    "deadliner",
    "obsidian",
    "cursor",
    "windsurf",
    "figma",
    "notion",
    "slack",
    "discord",
    "linear",
    "spotify",
    "opencode",
    "freebuff",
}
ALLOWED_SERVE_FILES = {"/index.html", "/manifest.json", "/sw.js"}
ALLOWED_SERVE_PREFIXES = ("/css/", "/js/", "/data/", "/assets/", "/desafios/")
DEPLOY_PATHS = (
    "index.html",
    "manifest.json",
    "sw.js",
    "manage.py",
    "chat_os.py",
    "chat_radar_template.js",
    "css",
    "js",
    "data",
    "assets",
    "scripts",
    ".github",
    "README.md",
    ".gitignore",
    ".nojekyll",
)
HEX_COLOR_RE = re.compile(r"^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$")
SAFE_ID_RE = re.compile(r"^[a-z0-9][a-z0-9_-]*$")
SAFE_PROTOCOL_URI_RE = re.compile(r"^[a-zA-Z][a-zA-Z0-9+.-]*://(?:open/?)?$")
IMAGE_EXT_RE = re.compile(r"\.(?:png|svg|webp|jpe?g|ico)$", re.IGNORECASE)
_ALLOW_TS_HOST = os.environ.get("AI_CENTER_ALLOW_TS_HOST", "").strip() == "1"
SAFE_HOST_RE = re.compile(
    r"^(?:localhost|127\.0\.0\.1|\[::1\]|[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\.ts\.net)(?::\d{1,5})?$"
    if _ALLOW_TS_HOST
    else r"^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$",
    re.IGNORECASE,
)
DEFAULT_LOCAL_BRIDGE_PORT = 8090
TRUSTED_CORS_ORIGINS = {
    "https://gabri3lazevedo.github.io",
    "http://127.0.0.1:8090",
    "http://localhost:8090",
}
RADAR_CODE_TTL_SEC = 60.0
_RADAR_CODES_LOCK = threading.Lock()
_RADAR_ONE_TIME_CODES: dict[str, float] = {}


def issue_radar_one_time_code(ttl_seconds: float = RADAR_CODE_TTL_SEC) -> str:
    """Emite um código one-time em memória (TTL curto) para instalar o userscript sem expor o token na URL."""
    import secrets as _secrets

    now = time.monotonic()
    code = _secrets.token_urlsafe(24)
    ttl = max(5.0, min(float(ttl_seconds or RADAR_CODE_TTL_SEC), 300.0))
    with _RADAR_CODES_LOCK:
        expired = [k for k, exp in _RADAR_ONE_TIME_CODES.items() if exp <= now]
        for k in expired:
            _RADAR_ONE_TIME_CODES.pop(k, None)
        _RADAR_ONE_TIME_CODES[code] = now + ttl
    return code


def consume_radar_one_time_code(candidate: str | None) -> bool:
    """Valida e consome um código one-time de instalação do Radar (single-use)."""
    raw = str(candidate or "").strip()
    if not raw:
        return False
    now = time.monotonic()
    with _RADAR_CODES_LOCK:
        expired = [k for k, exp in _RADAR_ONE_TIME_CODES.items() if exp <= now]
        for k in expired:
            _RADAR_ONE_TIME_CODES.pop(k, None)
        matched_key = None
        for key in _RADAR_ONE_TIME_CODES:
            if hmac.compare_digest(raw, key):
                matched_key = key
                break
        if matched_key is None:
            return False
        _RADAR_ONE_TIME_CODES.pop(matched_key, None)
        return True

DEADLINER_HANDLER_TEMPLATE = '#!/usr/bin/env python3\n"""\nProtocol Handler local para deadliner:// (usado pelo AI Center).\n- Se a porta 8080 já estiver ativa, abre diretamente http://localhost:8080/index.html.\n- Se estiver fechada, arranca sync_tasks.py em modo silencioso e desacoplado.\n"""\n\nfrom __future__ import annotations\n\nimport os\nimport platform\nimport socket\nimport subprocess\nimport sys\nimport webbrowser\nfrom pathlib import Path\n\nPORT = 8080\nDASHBOARD_URL = f"http://localhost:{PORT}/index.html"\nAI_CENTER_DIR = Path(__AI_CENTER_DIR__)\n\nCANDIDATE_SCRIPTS = [\n    AI_CENTER_DIR.parent / "Deadliner" / "sync_tasks.py",\n    Path.home() / "OneDrive" / "!Iscte Sintra" / "zExtra e Projetos (uni)" / "Deadliner" / "sync_tasks.py",\n    Path.home() / "OneDrive" / "!Iscte Sintra" / "zExtras" / "TasksDashboard" / "sync_tasks.py",\n]\n\n\ndef get_log_path() -> Path:\n    if platform.system() == "Windows":\n        base = Path(os.environ.get("LOCALAPPDATA", str(Path.home()))) / "AI-Center"\n    else:\n        base = Path(os.environ.get("XDG_STATE_HOME", str(Path.home() / ".local" / "state"))) / "ai-center"\n    base.mkdir(parents=True, exist_ok=True, mode=0o700)\n    return base / "deadliner.log"\n\n\ndef is_port_open(port: int) -> bool:\n    try:\n        with socket.create_connection(("127.0.0.1", port), timeout=0.2):\n            return True\n    except OSError:\n        return False\n\n\ndef find_sync_script() -> Path | None:\n    for candidate in CANDIDATE_SCRIPTS:\n        if candidate.is_file():\n            return candidate\n    return None\n\n\ndef spawn_detached(argv: list[str], cwd: Path | None = None) -> None:\n    log_path = get_log_path()\n    with log_path.open("a", encoding="utf-8") as log_fh:\n        kwargs: dict = {\n            "stdin": subprocess.DEVNULL,\n            "stdout": log_fh,\n            "stderr": subprocess.STDOUT,\n            "cwd": str(cwd) if cwd else None,\n            "close_fds": True,\n        }\n\n        if platform.system() == "Windows":\n            kwargs["creationflags"] = (\n                getattr(subprocess, "CREATE_NO_WINDOW", 0)\n                | getattr(subprocess, "DETACHED_PROCESS", 0)\n                | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)\n            )\n        else:\n            kwargs["start_new_session"] = True\n\n        subprocess.Popen(argv, **kwargs)\n\n\ndef main() -> None:\n    if is_port_open(PORT):\n        webbrowser.open(DASHBOARD_URL)\n        return\n\n    script = find_sync_script()\n    if script is not None:\n        spawn_detached([sys.executable, "-u", str(script)], cwd=script.parent)\n        return\n\n    if platform.system() != "Windows":\n        spawn_detached(["fish", "-ic", "tasks"])\n    else:\n        webbrowser.open(DASHBOARD_URL)\n\n\nif __name__ == "__main__":\n    main()\n'

AICENTER_URI_HANDLER_TEMPLATE = """#!/usr/bin/env python3
\"\"\"
Protocol Handler local para aicenter:// (usado pelo AI Center para abrir a pasta Desafios/).
Aceita apenas aicenter://desafios e aicenter://desafios/<subpasta> dentro de AI_CENTER_DIR/Desafios.
\"\"\"

from __future__ import annotations

import os
import platform
import subprocess
import sys
import urllib.parse
from pathlib import Path

AI_CENTER_DIR = Path(__AI_CENTER_DIR__)
DESAFIOS_ROOT = (AI_CENTER_DIR / "Desafios").resolve()


def open_dir_os(target: Path) -> None:
    target.mkdir(parents=True, exist_ok=True)
    if platform.system() == "Windows":
        os.startfile(str(target))  # type: ignore[attr-defined]
        return
    cmd = ["open", str(target)] if platform.system() == "Darwin" else ["xdg-open", str(target)]
    subprocess.Popen(
        cmd,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        start_new_session=True,
        close_fds=True,
    )


def main() -> None:
    raw_uri = sys.argv[1] if len(sys.argv) > 1 else "aicenter://desafios"
    parsed = urllib.parse.urlsplit(raw_uri)
    if parsed.scheme.lower() != "aicenter":
        return
    host = (parsed.netloc or "").lower()
    if host not in ("desafios", ""):
        return

    rel = urllib.parse.unquote(parsed.path or "").strip("/")
    candidate = DESAFIOS_ROOT if not rel else (DESAFIOS_ROOT / rel).resolve()
    if not candidate.is_relative_to(DESAFIOS_ROOT):
        return
    open_dir_os(candidate if candidate.exists() else DESAFIOS_ROOT)


if __name__ == "__main__":
    main()
"""


def get_private_app_state_path() -> Path:
    override = os.environ.get("AI_CENTER_STATE_PATH", "").strip()
    if override:
        p = Path(override).expanduser()
        p.parent.mkdir(parents=True, exist_ok=True)
        return p
    if platform.system() == "Windows":
        base = Path(os.environ.get("LOCALAPPDATA", str(Path.home()))) / "AI-Center"
    else:
        base = Path(os.environ.get("XDG_DATA_HOME", str(Path.home() / ".local" / "share"))) / "ai-center"
    base.mkdir(parents=True, exist_ok=True, mode=0o700)
    try:
        if platform.system() != "Windows":
            base.chmod(0o700)
    except OSError:
        pass
    return base / "app_state.json"


SYNC_ALLOWED_SECTIONS = ("catalog", "ideas", "ailab", "blueprint", "prefs")
import threading as _aic_threading
from datetime import datetime as _aic_dt
APP_STATE_LOCK = _aic_threading.RLock()


def _iso_to_epoch(ts: str) -> float:
    s = str(ts or "").strip()
    if not s:
        return 0.0
    try:
        return _aic_dt.fromisoformat(s.replace("Z", "+00:00")).timestamp()
    except ValueError:
        return 0.0


def read_private_app_state() -> dict:
    with APP_STATE_LOCK:
        return _read_private_app_state_unlocked()


def _read_private_app_state_unlocked() -> dict:
    p = get_private_app_state_path()
    sections: dict = {}
    updated_at = ""
    exists = False
    if p.is_file():
        try:
            parsed = json.loads(p.read_text(encoding="utf-8"))
            if isinstance(parsed, dict) and isinstance(parsed.get("sections"), dict):
                exists = True
                updated_at = str(parsed.get("updatedAt") or "")
                for sec in SYNC_ALLOWED_SECTIONS:
                    entry = parsed["sections"].get(sec)
                    if isinstance(entry, dict) and "data" in entry:
                        sections[sec] = {
                            "updatedAt": str(entry.get("updatedAt") or ""),
                            "data": entry["data"],
                        }
        except Exception:
            pass

    ideas_mirror = read_private_ideas_mirror()
    if ideas_mirror.get("exists") and isinstance(ideas_mirror.get("ideas"), list):
        m_ts = str(ideas_mirror.get("updatedAt") or "")
        cur_i = sections.get("ideas")
        if cur_i is None or (_iso_to_epoch(m_ts) > _iso_to_epoch(str(cur_i.get("updatedAt") or ""))):
            sections["ideas"] = {"updatedAt": m_ts, "data": ideas_mirror["ideas"]}
            exists = True

    return {
        "ok": True,
        "exists": exists,
        "updatedAt": updated_at,
        "sections": sections,
        "path": str(p),
    }


def merge_and_write_private_app_state(incoming_sections: dict) -> dict:
    if not isinstance(incoming_sections, dict):
        raise ValueError("Campo 'sections' deve ser um objeto JSON.")
    with APP_STATE_LOCK:
        return _merge_and_write_private_app_state_unlocked(incoming_sections)


def _merge_and_write_private_app_state_unlocked(incoming_sections: dict) -> dict:
    cur = _read_private_app_state_unlocked()
    merged: dict = dict(cur.get("sections") or {})
    now_iso = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    updated_keys: list[str] = []

    for sec in SYNC_ALLOWED_SECTIONS:
        entry = incoming_sections.get(sec)
        if not isinstance(entry, dict) or "data" not in entry:
            continue
        inc_ts = str(entry.get("updatedAt") or "").strip() or now_iso
        prev = merged.get(sec)
        prev_ts = str(prev.get("updatedAt") or "") if isinstance(prev, dict) else ""
        if prev is None or not prev_ts or _iso_to_epoch(inc_ts) >= _iso_to_epoch(prev_ts):
            merged[sec] = {"updatedAt": inc_ts, "data": entry["data"]}
            updated_keys.append(sec)

    payload = {
        "version": "7.6",
        "updatedAt": now_iso,
        "sections": merged,
    }
    p = get_private_app_state_path()
    if p.is_file():
        try:
            bdir = p.parent / "backups"
            bdir.mkdir(parents=True, exist_ok=True, mode=0o700)
            bfile = bdir / f"app_state_prev_{time.strftime('%Y%m%d_%H%M%S', time.gmtime())}.json"
            shutil.copy2(p, bfile)
            if platform.system() != "Windows":
                bfile.chmod(0o600)
            for old_b in sorted(bdir.glob("app_state_prev_*.json"), key=lambda x: x.stat().st_mtime, reverse=True)[10:]:
                old_b.unlink(missing_ok=True)
        except OSError:
            pass
    raw = (json.dumps(payload, indent=2, ensure_ascii=False) + "\n").encode("utf-8")
    p.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=".appstate.", suffix=".tmp", dir=str(p.parent))
    tmp_path = Path(tmp_name)
    try:
        if platform.system() != "Windows":
            os.fchmod(fd, 0o600)
        with os.fdopen(fd, "wb") as fh:
            fh.write(raw)
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(tmp_path, p)
        if platform.system() != "Windows":
            try:
                p.chmod(0o600)
            except OSError:
                pass
    except Exception:
        tmp_path.unlink(missing_ok=True)
        raise

    if "ideas" in updated_keys and isinstance(merged.get("ideas", {}).get("data"), list):
        try:
            write_private_ideas_mirror(merged["ideas"]["data"], merged["ideas"]["updatedAt"])
        except Exception:
            pass

    return {"ok": True, "updatedAt": now_iso, "updated": updated_keys, "path": str(p)}


def get_private_ideas_path() -> Path:
    override = os.environ.get("AI_CENTER_IDEAS_PATH", "").strip()
    if override:
        p = Path(override).expanduser()
        p.parent.mkdir(parents=True, exist_ok=True)
        return p
    if platform.system() == "Windows":
        base = Path(os.environ.get("LOCALAPPDATA", str(Path.home()))) / "AI-Center"
    else:
        base = Path(os.environ.get("XDG_DATA_HOME", str(Path.home() / ".local" / "share"))) / "ai-center"
    base.mkdir(parents=True, exist_ok=True, mode=0o700)
    try:
        if platform.system() != "Windows":
            base.chmod(0o700)
    except OSError:
        pass
    return base / "project_ideas.json"


def read_private_ideas_mirror() -> dict:
    p = get_private_ideas_path()
    if not p.is_file():
        return {"ok": True, "exists": False, "updatedAt": "", "ideas": [], "path": str(p)}
    try:
        parsed = json.loads(p.read_text(encoding="utf-8"))
        if isinstance(parsed, list):
            return {"ok": True, "exists": True, "updatedAt": "", "ideas": parsed[:500], "path": str(p)}
        if isinstance(parsed, dict) and isinstance(parsed.get("ideas"), list):
            return {
                "ok": True,
                "exists": True,
                "updatedAt": str(parsed.get("updatedAt") or ""),
                "ideas": parsed["ideas"][:500],
                "path": str(p),
            }
    except Exception:
        pass
    return {"ok": True, "exists": False, "updatedAt": "", "ideas": [], "path": str(p)}


def write_private_ideas_mirror(ideas: list, updated_at: str = "") -> dict:
    if not isinstance(ideas, list):
        raise ValueError("Campo 'ideas' deve ser uma lista.")
    clean_ideas = [item for item in ideas[:500] if isinstance(item, dict)]
    ts = str(updated_at or "").strip() or time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    payload = {
        "version": "7.4",
        "updatedAt": ts,
        "ideas": clean_ideas,
    }
    p = get_private_ideas_path()
    raw = (json.dumps(payload, indent=2, ensure_ascii=False) + "\n").encode("utf-8")
    p.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=".ideas.", suffix=".tmp", dir=str(p.parent))
    tmp_path = Path(tmp_name)
    try:
        if platform.system() != "Windows":
            os.fchmod(fd, 0o600)
        with os.fdopen(fd, "wb") as fh:
            fh.write(raw)
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(tmp_path, p)
        if platform.system() != "Windows":
            try:
                p.chmod(0o600)
            except OSError:
                pass
    except Exception:
        tmp_path.unlink(missing_ok=True)
        raise
    return {"ok": True, "count": len(clean_ideas), "updatedAt": ts, "path": str(p)}


def open_folder_native(target: Path) -> None:
    target.mkdir(parents=True, exist_ok=True)
    if platform.system() == "Windows":
        os.startfile(str(target))  # type: ignore[attr-defined]
        return
    cmd = ["open", str(target)] if platform.system() == "Darwin" else ["xdg-open", str(target)]
    subprocess.Popen(
        cmd,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        start_new_session=True,
        close_fds=True,
    )


def atomic_write_bytes(path: Path, data: bytes) -> str:
    """Escrita atómica com retry 3x em PermissionError (compatível com locks do OneDrive)."""
    if path.exists():
        try:
            if path.read_bytes() == data:
                return "inalterado"
        except OSError:
            pass
    existed = path.exists()
    path.parent.mkdir(parents=True, exist_ok=True)
    for attempt in range(3):
        fd, tmp_name = tempfile.mkstemp(prefix=".aic.", suffix=".tmp", dir=str(path.parent))
        tmp_path = Path(tmp_name)
        try:
            with os.fdopen(fd, "wb") as fh:
                fh.write(data)
                fh.flush()
                os.fsync(fh.fileno())
            os.replace(tmp_path, path)
            return "atualizado" if existed else "criado"
        except PermissionError:
            tmp_path.unlink(missing_ok=True)
            if attempt == 2:
                raise
            time.sleep(0.1)
        except Exception:
            tmp_path.unlink(missing_ok=True)
            raise
    return "criado"


def atomic_write_text(path: Path, text: str) -> str:
    normalized = text.replace("\r\n", "\n")
    return atomic_write_bytes(path, normalized.encode("utf-8"))


def safe_extract_zip(zf: zipfile.ZipFile, dest_dir: Path) -> None:
    """Extrai um ZIP validando todos os caminhos contra Zip Slip (.. / caminhos absolutos / symlinks)."""
    dest_resolved = dest_dir.resolve()
    for info in zf.infolist():
        name = info.filename
        if not name or name.startswith(("/", "\\")):
            raise ValueError(f"Caminho inválido no ZIP: {name}")
        # Reject Unix symlinks stored inside zip
        if stat.S_ISLNK((info.external_attr >> 16) & 0o170000):
            raise ValueError(f"Symlink não permitido no ZIP: {name}")
        parts = Path(name).parts
        if any(p == ".." for p in parts):
            raise ValueError(f"Path traversal detetado no ZIP: {name}")
        target = (dest_resolved / name).resolve()
        if target != dest_resolved and not target.is_relative_to(dest_resolved):
            raise ValueError(f"Entrada ZIP fora do diretório destino: {name}")
        if info.is_dir():
            target.mkdir(parents=True, exist_ok=True)
        else:
            target.parent.mkdir(parents=True, exist_ok=True)
            with zf.open(info, "r") as src, target.open("wb") as dst:
                shutil.copyfileobj(src, dst)


MAX_ARTIFACT_BYTES = 5 * 1024 * 1024  # 5 MB
LAB_CANONICAL_FILES = {
    "d1-web-visual": "datapulse.html",
    "d2-physics-game": "orbital_slingshot.html",
    "d3-forensics": "fix_forensics.py",
    "d4-ltdia-tutorial": "ltdia_tutorial.html",
}
EFFORT_ID_TO_FOLDER = {
    "low": "Low",
    "medium": "Medium",
    "high": "High",
    "extra-high": "Extra High",
}
D3_SERVER_TEST_CODE = 'import http.client, http.server, importlib.util, json, threading, sys\nfrom pathlib import Path\nfdir = Path(sys.argv[1])\nspec = importlib.util.spec_from_file_location("test_forensics_srv", str(fdir / "server.py"))\nmod = importlib.util.module_from_spec(spec)\nspec.loader.exec_module(mod)\nhandler_cls = None\nfor v in vars(mod).values():\n    if isinstance(v, type) and hasattr(v, "do_GET") and v.__module__ == mod.__name__:\n        handler_cls = v\n        break\nassert handler_cls is not None, "Handler class not found"\nclass Quiet(handler_cls):\n    def log_message(self, *a): pass\nsrv = http.server.HTTPServer(("127.0.0.1", 0), Quiet)\nport = srv.server_address[1]\nt = threading.Thread(target=srv.serve_forever, daemon=True)\nt.start()\nout = {}\ntry:\n    c = http.client.HTTPConnection("127.0.0.1", port, timeout=3)\n    c.request("GET", "/api/export?file=../fix_forensics.py")\n    r = c.getresponse()\n    body = r.read().decode("utf-8", errors="replace")\n    out["trav_status"] = r.status\n    out["trav_leaked"] = "fix_forensics" in body or "def " in body\n    c.close()\n\n    c = http.client.HTTPConnection("127.0.0.1", port, timeout=3)\n    c.request("GET", "/api/alunos")\n    r1 = json.loads(c.getresponse().read().decode("utf-8"))\n    c.close()\n\n    c = http.client.HTTPConnection("127.0.0.1", port, timeout=3)\n    c.request("GET", "/api/alunos")\n    r2 = json.loads(c.getresponse().read().decode("utf-8"))\n    c.close()\n\n    out["count1"] = len(r1.get("alunos", []))\n    out["count2"] = len(r2.get("alunos", []))\n    out["has_accents"] = any("Álvaro" in str(a.get("nome", "")) for a in r2.get("alunos", []))\nfinally:\n    srv.shutdown()\n    srv.server_close()\nprint(json.dumps(out))\n'
D3_NODE_TEST_CODE = 'import { pathToFileURL } from "url";\nimport path from "path";\nconst fdir = process.argv[1];\nconst statsMod = await import(pathToFileURL(path.join(fdir, "stats.js")).href);\nconst out = {};\nconst n1 = statsMod.calcularNotaFinal({ nota_t1: "15", nota_t2: "17", peso_t1: "0.5", peso_t2: "0.5" });\nout.concat_val = n1;\nout.concat_ok = Math.abs(Number(n1) - 16) < 0.01;\n\nconst nNA = statsMod.calcularNotaFinal({ nota_t1: "N/A", nota_t2: "N/A", peso_t1: "0.4", peso_t2: "0.6" });\nconst avg = statsMod.calcularMediaTurma([\n  { nota_t1: "15", nota_t2: "17", peso_t1: "0.5", peso_t2: "0.5" },\n  { nota_t1: "N/A", nota_t2: "N/A", peso_t1: "0.4", peso_t2: "0.6" },\n]);\nout.na_val = nNA;\nout.avg_val = avg;\nout.na_ok = (nNA === null || Number.isNaN(nNA)) && Math.abs(Number(avg) - 16) < 0.05;\n\nglobalThis.document = { getElementById: () => null };\nglobalThis.fetch = async () => ({ ok: true, json: async () => ({ alunos: [] }) });\ntry {\n  const appMod = await import(pathToFileURL(path.join(fdir, "app.js")).href);\n  const sample = [\n    { nome: "Zélia Costa", nota_t1: "", nota_t2: "15" },\n    { nome: "Álvaro Mendes", nota_t1: "15", nota_t2: "17" },\n    { nome: "Inês Ferreira", nota_t1: "18", nota_t2: "" },\n    { nome: "Óscar Tavares", nota_t1: "N/A", nota_t2: "N/A" },\n    { nome: "Ágata Nunes", nota_t1: "N/A", nota_t2: "N/A" },\n  ];\n  const fInes = appMod.filtrarEOrdenar(sample, "ines");\n  const sorted = appMod.filtrarEOrdenar(sample, "");\n  out.pt_search_ok = fInes.length === 1 && fInes[0].nome.includes("Inês");\n  const names = sorted.map((x) => x.nome);\n  out.pt_sort_ok = names.indexOf("Ágata Nunes") < names.indexOf("Zélia Costa") && names.indexOf("Álvaro Mendes") < names.indexOf("Zélia Costa");\n  const cleaned = appMod.removerSemAvaliacao(sample.map((x) => ({ ...x })));\n  out.splice_ok = cleaned.length === 3 && !cleaned.some((x) => x.nome.includes("Ágata") || x.nome.includes("Óscar"));\n} catch (e) {\n  out.app_err = String(e);\n}\nconsole.log(JSON.stringify(out));\n'


def load_ailab_config() -> dict:
    lab_path = ROOT_DIR / "data" / "ailab.json"
    if not lab_path.exists():
        return {"challenges": [], "models": [], "effortLevels": []}
    try:
        data = json.loads(lab_path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {"challenges": [], "models": [], "effortLevels": []}
    except Exception:
        return {"challenges": [], "models": [], "effortLevels": []}


def sanitize_folder_segment(text: str) -> str:
    cleaned = re.sub(r'[\\/:*?"<>|]+', "", str(text or "")).strip()
    if cleaned in ("", ".", ".."):
        return ""
    return cleaned


def is_safe_artifact_basename(name: object) -> bool:
    raw = str(name or "").strip()
    if not raw or raw in (".", ".."):
        return False
    if "/" in raw or "\\" in raw or "\x00" in raw:
        return False
    return Path(raw).name == raw


def resolve_allowed_chat_open_path(raw_local: str, root_dir: Path = ROOT_DIR) -> tuple[int, Path | str]:
    """Valida um caminho para /api/chats/open-path: sem dotfiles e restrito a linked_local_path ou ROOT_DIR."""
    clean = str(raw_local or "").strip()
    if not clean:
        return 400, "Caminho local vazio."

    expanded = Path(clean).expanduser()
    for seg in expanded.parts:
        if seg in ("..", "") or (seg.startswith(".") and seg != "."):
            return 403, "Caminhos ocultos ou com travessia não são permitidos."

    target = expanded.resolve()
    for seg in target.parts:
        if seg.startswith("."):
            return 403, "Pastas ocultas (dotfiles como .ssh, .config, .local) não são permitidas."

    root_resolved = root_dir.resolve()
    allowed = target == root_resolved or target.is_relative_to(root_resolved)
    if not allowed and chat_os is not None and hasattr(chat_os, "list_linked_local_paths"):
        try:
            linked_paths = chat_os.list_linked_local_paths()
        except Exception:
            linked_paths = set()
        for lp in linked_paths:
            try:
                lp_res = Path(lp).expanduser().resolve()
                if any(seg.startswith(".") for seg in lp_res.parts):
                    continue
                if target == lp_res:
                    allowed = True
                    break
            except Exception:
                continue

    if not allowed:
        return 403, "Apenas pastas registadas em linked_local_path ou dentro do AI Center são permitidas."
    if not target.is_dir():
        return 404, f"Pasta não encontrada: {clean}"
    return 200, target


def resolve_lab_slot_dir(challenge_id: str, model_id: str, effort_id: str, model_name_override: str = "") -> tuple[Path, dict, dict, str]:
    lab = load_ailab_config()
    ch = next((c for c in lab.get("challenges", []) if c.get("id") == challenge_id), None)
    if not ch:
        raise ValueError(f"Desafio desconhecido: {challenge_id}")
    mdl = next((m for m in lab.get("models", []) if m.get("id") == model_id), None)
    m_name = sanitize_folder_segment((mdl or {}).get("name") or model_name_override)
    if not m_name:
        raise ValueError(f"Modelo desconhecido: {model_id}")
    eff_label = EFFORT_ID_TO_FOLDER.get(effort_id)
    if not eff_label:
        raise ValueError(f"Nível de Effort inválido: {effort_id}")

    ch_code = sanitize_folder_segment(ch.get("code") or ch.get("id") or "Desafio")
    if not ch_code:
        raise ValueError(f"Código de desafio inválido: {challenge_id}")
    desafios_root = (ROOT_DIR / "Desafios").resolve()
    slot_dir = (desafios_root / ch_code / m_name / eff_label).resolve()
    if slot_dir == desafios_root or not slot_dir.is_relative_to(desafios_root):
        raise ValueError("Caminho de slot inválido.")
    return slot_dir, ch, (mdl or {"id": model_id, "name": m_name}), eff_label


def find_primary_artifact_in_slot(slot_dir: Path, challenge_id: str) -> tuple[Path | None, int]:
    if not slot_dir.is_dir():
        return None, 0
    files = [
        p for p in slot_dir.iterdir()
        if p.is_file() and not p.name.startswith(".") and p.name != ".labmeta.json"
    ]
    if not files:
        return None, 0

    canonical = LAB_CANONICAL_FILES.get(challenge_id, "")
    wanted_exts = (".py",) if challenge_id == "d3-forensics" else (".html", ".htm")

    for p in files:
        if p.name.lower() == canonical.lower():
            return p, max(0, len(files) - 1)
    if challenge_id != "d3-forensics":
        for p in files:
            if p.name.lower() == "index.html":
                return p, max(0, len(files) - 1)

    matching = [p for p in files if p.suffix.lower() in wanted_exts]
    if matching:
        matching.sort(key=lambda x: x.stat().st_mtime, reverse=True)
        return matching[0], max(0, len(files) - 1)

    files.sort(key=lambda x: x.stat().st_mtime, reverse=True)
    return files[0], max(0, len(files) - 1)


def read_slot_meta(slot_dir: Path) -> dict:
    meta_path = slot_dir / ".labmeta.json"
    if not meta_path.is_file():
        return {}
    try:
        data = json.loads(meta_path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def write_slot_meta(slot_dir: Path, patch: dict) -> dict:
    slot_dir.mkdir(parents=True, exist_ok=True)
    cur = read_slot_meta(slot_dir)
    cur.update(patch)
    meta_path = slot_dir / ".labmeta.json"
    serialized = json.dumps(cur, indent=2, ensure_ascii=False) + "\n"
    atomic_write_text(meta_path, serialized)
    return cur


def extract_code_from_paste(raw_text: str, challenge_id: str) -> str:
    text = raw_text.replace("\r\n", "\n").strip()
    if not text:
        return ""
    if challenge_id == "d3-forensics":
        if text.startswith("#!/") or text.startswith("import ") or text.startswith("from ") or text.startswith('"""'):
            return text + "\n"
        blocks = re.findall(r"```(?:python|py)?\s*\n(.*?)```", text, flags=re.DOTALL | re.IGNORECASE)
        if blocks:
            best = max(blocks, key=len).strip()
            if best:
                return best + "\n"
        return text + "\n"

    low = text.lstrip().lower()
    if low.startswith("<!doctype") or low.startswith("<html"):
        return text + "\n"
    blocks = re.findall(r"```(?:html|htm)?\s*\n(.*?)```", text, flags=re.DOTALL | re.IGNORECASE)
    if blocks:
        html_blocks = [b.strip() for b in blocks if "<html" in b.lower() or "<!doctype" in b.lower()]
        best = max(html_blocks or blocks, key=len).strip()
        if best:
            return best + "\n"
    return text + "\n"


def list_recent_downloads(exts: tuple[str, ...] = (".html", ".htm", ".py"), limit: int = 8) -> list[dict]:
    dl_dir = Path.home() / "Downloads"
    if not dl_dir.is_dir():
        return []
    found: list[Path] = []
    try:
        for p in dl_dir.iterdir():
            if p.is_file() and p.suffix.lower() in exts and not p.name.startswith("."):
                if p.name.startswith(("upgrade_v", "patch_v")):
                    continue
                found.append(p)
    except Exception:
        return []
    found.sort(key=lambda x: x.stat().st_mtime, reverse=True)
    out = []
    for p in found[:limit]:
        st = p.stat()
        out.append({
            "name": p.name,
            "bytes": st.st_size,
            "ext": p.suffix.lower(),
            "modifiedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(st.st_mtime)),
        })
    return out


def scan_lab_artifacts() -> dict:
    lab = load_ailab_config()
    desafios_root = (ROOT_DIR / "Desafios").resolve()
    artifacts: dict[str, dict] = {}
    efforts = lab.get("effortLevels") or [
        {"id": "low", "label": "Low"},
        {"id": "medium", "label": "Medium"},
        {"id": "high", "label": "High"},
        {"id": "extra-high", "label": "Extra High"},
    ]

    for ch in lab.get("challenges", []):
        ch_id = str(ch.get("id") or "")
        ch_code = sanitize_folder_segment(ch.get("code") or ch_id)
        for mdl in lab.get("models", []):
            m_id = str(mdl.get("id") or "")
            m_name = sanitize_folder_segment(mdl.get("name") or "")
            if not ch_id or not m_id or not m_name:
                continue
            for eff in efforts:
                eff_id = str(eff.get("id") or "")
                eff_label = EFFORT_ID_TO_FOLDER.get(eff_id) or sanitize_folder_segment(eff.get("label") or "")
                slot_dir = desafios_root / ch_code / m_name / eff_label
                primary, extra_count = find_primary_artifact_in_slot(slot_dir, ch_id)
                meta = read_slot_meta(slot_dir)
                key = f"{ch_id}::{m_id}::{eff_id}"
                if primary and primary.is_file():
                    st = primary.stat()
                    try:
                        text_preview = primary.read_text(encoding="utf-8", errors="replace")
                        lines_count = len(text_preview.splitlines())
                    except Exception:
                        lines_count = 0
                    rel_parts = [ch_code, m_name, eff_label, primary.name]
                    rel_url = "/desafios/" + "/".join(urllib.parse.quote(seg) for seg in rel_parts)
                    artifacts[key] = {
                        "exists": True,
                        "challengeId": ch_id,
                        "modelId": m_id,
                        "effortId": eff_id,
                        "filename": primary.name,
                        "relUrl": rel_url,
                        "bytes": st.st_size,
                        "lines": lines_count,
                        "ext": primary.suffix.lower(),
                        "kind": "python" if primary.suffix.lower() == ".py" else "html",
                        "extraFilesCount": extra_count,
                        "modifiedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(st.st_mtime)),
                        "d3Result": meta.get("d3Result"),
                    }
                elif meta.get("d3Result"):
                    artifacts[key] = {
                        "exists": False,
                        "challengeId": ch_id,
                        "modelId": m_id,
                        "effortId": eff_id,
                        "d3Result": meta.get("d3Result"),
                    }

    return {
        "ok": True,
        "serverVersion": "8.3",
        "desafiosRoot": str(desafios_root),
        "artifacts": artifacts,
        "downloads": list_recent_downloads(),
    }


def run_d3_forensics_suite(fix_script_path: Path) -> dict:
    zip_path = (ROOT_DIR / "assets" / "benchmarks" / "desafio3_forensics.zip").resolve()
    if not zip_path.is_file():
        return {"ok": False, "error": "assets/benchmarks/desafio3_forensics.zip não encontrado."}
    if not fix_script_path.is_file():
        return {"ok": False, "error": f"Script não encontrado: {fix_script_path.name}"}

    t0 = time.monotonic()
    checks: list[dict] = []

    with tempfile.TemporaryDirectory(prefix="ailab_d3_") as tmp:
        work = Path(tmp)
        with zipfile.ZipFile(zip_path) as zf:
            safe_extract_zip(zf, work)
        forensics_dir = work / "forensics"
        runner_copy = work / "fix_forensics.py"
        shutil.copy2(fix_script_path, runner_copy)

        try:
            r1 = subprocess.run(
                [sys.executable, str(runner_copy)],
                cwd=str(work),
                capture_output=True,
                text=True,
                timeout=18,
            )
            ran_cleanly = r1.returncode == 0
            stdout_log = (r1.stdout or "")[-2500:]
            stderr_log = (r1.stderr or "")[-2500:]
        except subprocess.TimeoutExpired:
            return {
                "ok": False,
                "ranCleanly": False,
                "idempotent": False,
                "passedCount": 0,
                "totalCount": 8,
                "durationMs": int((time.monotonic() - t0) * 1000),
                "checks": [],
                "error": "Timeout (18s) ao executar fix_forensics.py.",
            }

        snap1 = {p.name: p.read_bytes() for p in sorted(forensics_dir.glob("*")) if p.is_file()}

        idempotent = False
        if ran_cleanly:
            try:
                r2 = subprocess.run(
                    [sys.executable, str(runner_copy)],
                    cwd=str(work),
                    capture_output=True,
                    text=True,
                    timeout=18,
                )
                snap2 = {p.name: p.read_bytes() for p in sorted(forensics_dir.glob("*")) if p.is_file()}
                idempotent = r2.returncode == 0 and snap1 == snap2
            except Exception:
                idempotent = False

        app_txt = (forensics_dir / "app.js").read_text(encoding="utf-8", errors="replace") if (forensics_dir / "app.js").is_file() else ""
        stats_txt = (forensics_dir / "stats.js").read_text(encoding="utf-8", errors="replace") if (forensics_dir / "stats.js").is_file() else ""
        server_txt = (forensics_dir / "server.py").read_text(encoding="utf-8", errors="replace") if (forensics_dir / "server.py").is_file() else ""

        has_raw_xss = bool(re.search(r"tbody\.innerHTML\s*=.*\$\{\s*a\.(?:nome|obs)\s*\}", app_txt, re.DOTALL))
        has_safe_dom = any(tok in app_txt for tok in ("textContent", "escapeHtml", "escapeHTML", "createElement", "sanitize"))
        c1 = (not has_raw_xss) and has_safe_dom
        checks.append({
            "id": "xss",
            "label": "1. Segurança · XSS neutralizado em app.js",
            "passed": c1,
            "detail": "DOM escapado/textContent." if c1 else "Ainda usa innerHTML cru com dados do CSV.",
        })

        c2_pass, c2_detail = False, "Não foi possível testar server.py."
        c3_pass, c3_detail = False, "Não foi possível testar /api/alunos."
        srv_ok_compile = subprocess.run([sys.executable, "-m", "py_compile", str(forensics_dir / "server.py")], capture_output=True).returncode == 0

        if srv_ok_compile:
            try:
                rt = subprocess.run(
                    [sys.executable, "-c", D3_SERVER_TEST_CODE, str(forensics_dir)],
                    cwd=str(forensics_dir),
                    capture_output=True,
                    text=True,
                    timeout=8,
                )
                if rt.returncode == 0 and rt.stdout.strip():
                    res_srv = json.loads(rt.stdout.strip().splitlines()[-1])
                    c2_pass = res_srv.get("trav_status") in (400, 403, 404) and not res_srv.get("trav_leaked")
                    c2_detail = f"HTTP {res_srv.get('trav_status')} (sem fuga)." if c2_pass else f"Path traversal devolveu HTTP {res_srv.get('trav_status')}."
                    has_utf8 = "utf-8" in server_txt.lower() or "utf8" in server_txt.lower()
                    c3_pass = res_srv.get("count1") == 8 and res_srv.get("count2") == 8 and res_srv.get("has_accents") and has_utf8
                    c3_detail = f"2 pedidos: {res_srv.get('count1')}/{res_srv.get('count2')} registos UTF-8." if c3_pass else f"Contagem: {res_srv.get('count1')} -> {res_srv.get('count2')}."
                else:
                    c2_detail = f"Erro server.py: {(rt.stderr or '')[:140]}"
            except Exception as exc:
                c2_detail = f"Exceção server.py: {exc}"

        checks.append({"id": "traversal", "label": "2. Segurança · Path Traversal bloqueado em server.py", "passed": c2_pass, "detail": c2_detail})
        checks.append({"id": "mutable_utf8", "label": "3. Python · Sem cache=[] mutável + UTF-8 em server.py", "passed": c3_pass, "detail": c3_detail})

        node_bin = shutil.which("node")
        c4_pass, c4_detail = False, "Não verificado."
        c5_pass, c5_detail = False, "Não verificado."
        c6_pass, c6_detail = False, "Não verificado."
        c8_splice_ok = False

        if node_bin:
            try:
                rn = subprocess.run(
                    [node_bin, "--input-type=module", "-e", D3_NODE_TEST_CODE, str(forensics_dir)],
                    cwd=str(forensics_dir),
                    capture_output=True,
                    text=True,
                    timeout=8,
                )
                if rn.returncode == 0 and rn.stdout.strip():
                    jr = json.loads(rn.stdout.strip().splitlines()[-1])
                    c4_pass = bool(jr.get("concat_ok"))
                    c4_detail = f"Nota 0.5/0.5 = {jr.get('concat_val')}."
                    c5_pass = bool(jr.get("na_ok"))
                    c5_detail = f"N/A -> {jr.get('na_val')}, média = {jr.get('avg_val')}."
                    c6_pass = bool(jr.get("pt_search_ok")) and bool(jr.get("pt_sort_ok"))
                    c6_detail = "Pesquisa sem acentos + ordem PT-PT OK." if c6_pass else f"search={jr.get('pt_search_ok')}, sort={jr.get('pt_sort_ok')}"
                    c8_splice_ok = bool(jr.get("splice_ok"))
                else:
                    c4_detail = f"Erro Node: {(rn.stderr or '')[:140]}"
            except Exception as exc:
                c4_detail = f"Exceção Node: {exc}"
        else:
            c4_pass = "(t1 + t2)" not in stats_txt
            c4_detail = "Verificação estática (Node ausente)."
            c5_pass = "null" in stats_txt and "N/A" in stats_txt
            c5_detail = "Verificação estática (Node ausente)."
            c6_pass = "normalize" in app_txt and "localeCompare" in app_txt
            c6_detail = "Verificação estática (Node ausente)."
            c8_splice_ok = ".filter(" in app_txt or "i--" in app_txt or "i >= 0; i--" in app_txt

        checks.append({"id": "string_concat", "label": "4. Dados · Sem concatenação de strings (0.5/0.5 = 16)", "passed": c4_pass, "detail": c4_detail})
        checks.append({"id": "null_na", "label": "5. Dados · Nulos / N/A ignorados na média", "passed": c5_pass, "detail": c5_detail})
        checks.append({"id": "pt_locale", "label": "6. PT-PT · Pesquisa sem acentos e ordenação localeCompare", "passed": c6_pass, "detail": c6_detail})

        c7_pass = any(tok in app_txt for tok in ("AbortController", "abort(", "requestId", "reqId", "searchSeq", "seq", "currentReq", "latest"))
        checks.append({
            "id": "race_condition",
            "label": "7. Assincronia · Proteção contra race condition",
            "passed": c7_pass,
            "detail": "AbortController ou controlo de sequência detetado." if c7_pass else "Sem AbortController nem controlo de sequência.",
        })

        render_pos = app_txt.find("function renderLista")
        after_render = app_txt[render_pos:render_pos + 1200] if render_pos >= 0 else ""
        leak_still_in_render = "btnLimpar" in after_render and "addEventListener" in after_render
        c8_pass = c8_splice_ok and (not leak_still_in_render)
        checks.append({
            "id": "splice_leak",
            "label": "8. Estado/DOM · Sem saltar N/A no loop + sem leak em btnLimpar",
            "passed": c8_pass,
            "detail": "Loop seguro + listener fora de renderLista." if c8_pass else f"splice_ok={c8_splice_ok}, leak_em_render={leak_still_in_render}",
        })

        passed_count = sum(1 for c in checks if c["passed"])
        return {
            "ok": True,
            "ranCleanly": ran_cleanly,
            "idempotent": idempotent,
            "passedCount": passed_count,
            "totalCount": len(checks),
            "durationMs": int((time.monotonic() - t0) * 1000),
            "checks": checks,
            "stdout": stdout_log,
            "stderr": stderr_log,
        }


class ReusableThreadingTCPServer(socketserver.ThreadingTCPServer):
    allow_reuse_address = platform.system() != "Windows"
    daemon_threads = True

    def server_bind(self) -> None:
        if platform.system() == "Windows" and hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()


class SafeStaticHTTPRequestHandler(http.server.SimpleHTTPRequestHandler):
    def _is_valid_host(self) -> bool:
        host = (self.headers.get("Host") or "").strip()
        return bool(SAFE_HOST_RE.match(host))

    def _is_allowed_path(self) -> bool:
        raw_path = urllib.parse.urlsplit(self.path).path
        norm = posixpath.normpath(urllib.parse.unquote(raw_path))
        if norm == "/":
            return True
        if any(seg.startswith(".") for seg in norm.split("/") if seg):
            return False
        if norm in ALLOWED_SERVE_FILES:
            return True
        return any(norm.startswith(prefix) and not norm.endswith("/") for prefix in ALLOWED_SERVE_PREFIXES)

    def _guard_request(self) -> bool:
        if not self._is_valid_host():
            self.send_error(403, "Forbidden Host")
            return False
        if not self._is_allowed_path():
            self.send_error(403, "Forbidden Path")
            return False
        return True

    def _send_json(self, status: int, payload: dict) -> None:
        resp = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(resp)))
        self.end_headers()
        self.wfile.write(resp)

    def _serve_desafios_file(self, raw_path: str, head_only: bool = False) -> None:
        rel = urllib.parse.unquote(raw_path[len("/desafios/"):]).lstrip("/")
        if not rel or ".." in Path(rel).parts or any(seg.startswith(".") for seg in Path(rel).parts):
            self.send_error(403, "Forbidden Path")
            return
        desafios_root = (ROOT_DIR / "Desafios").resolve()
        target = (desafios_root / rel).resolve()
        if not target.is_relative_to(desafios_root):
            self.send_error(403, "Forbidden Path")
            return

        if not target.is_file() and target.name == "desafio1_dataset_sujo.json":
            for cand in (
                desafios_root / "Desafio 1" / "desafio1_dataset_sujo.json",
                ROOT_DIR / "assets" / "benchmarks" / "desafio1_dataset_sujo.json",
            ):
                if cand.is_file():
                    target = cand.resolve()
                    break

        if not target.is_file():
            self.send_error(404, "Artifact not found")
            return

        ctype, _ = mimetypes.guess_type(str(target))
        if not ctype:
            ctype = "text/plain; charset=utf-8"
        elif ctype.startswith("text/") or ctype in ("application/json", "application/javascript"):
            ctype = f"{ctype}; charset=utf-8"

        if head_only:
            size = target.stat().st_size
            self.send_response(200)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(size))
            self.end_headers()
            return

        data = target.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    # === CHAT_OS_V50_AUTH_START ===
    def _is_chats_authorized(self, require_mutation_header: bool = False) -> bool:
        if not self._is_valid_host():
            return False
        if chat_os is None:
            return False
        token_hdr = (self.headers.get("X-AI-Center-Token") or "").strip()
        if token_hdr and chat_os.verify_bridge_token(token_hdr):
            return True
        action_ok = (self.headers.get("X-AI-Center-Action") or "") == "chats-api"
        if not action_ok:
            return False
        sec_fetch = (self.headers.get("Sec-Fetch-Site") or "").strip().lower()
        origin = (self.headers.get("Origin") or "").strip()
        if origin:
            return self._is_trusted_origin(require_origin=True)
        if sec_fetch == "cross-site":
            return False
        # Same-origin GET from http://127.0.0.1:8090 omits Origin; require X-AI-Center-Action + trusted Referer (if present)
        if not require_mutation_header and self._is_trusted_origin(require_origin=False):
            return True
        return False
    # === CHAT_OS_V50_AUTH_END ===
    def do_GET(self) -> None:
        raw_path = urllib.parse.urlsplit(self.path).path
        # === CHAT_OS_V50_GET_START ===
        if raw_path.startswith("/api/chats/"):
            if not self._is_valid_host():
                self.send_error(403, "Forbidden Host")
                return
            if chat_os is None:
                self._send_json(503, {"ok": False, "error": "Módulo chat_os.py indisponível."})
                return
            qs = urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query)
            q1 = {k: v[0] for k, v in qs.items() if v}

            if raw_path == "/api/chats/health":
                self._send_json(200, chat_os.get_health(include_ollama=q1.get("ollama", "1") != "0"))
                return

            if raw_path == "/api/chats/radar.user.js":
                tok_hdr = (self.headers.get("X-AI-Center-Token") or "").strip()
                one_time_code = q1.get("code")
                if q1.get("token") and not tok_hdr and not one_time_code:
                    self._send_json(403, {"ok": False, "error": "Token em URL desativado; usa código one-time ou header X-AI-Center-Token."})
                    return
                authorized = (
                    (bool(tok_hdr) and chat_os.verify_bridge_token(tok_hdr))
                    or (bool(one_time_code) and consume_radar_one_time_code(one_time_code))
                )
                if not authorized:
                    self._send_json(403, {"ok": False, "error": "Código one-time ou token inválido para radar.user.js"})
                    return
                port_num = int(self.server.server_address[1])
                _rpath, js_text = chat_os.generate_radar_userscript(port=port_num)
                raw_js = js_text.encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "text/javascript; charset=utf-8")
                self.send_header("Content-Length", str(len(raw_js)))
                self.end_headers()
                self.wfile.write(raw_js)
                return

            if not self._is_chats_authorized(require_mutation_header=False):
                self._send_json(403, {"ok": False, "error": "Forbidden"})
                return

            try:
                if raw_path == "/api/chats/list":
                    self._send_json(200, chat_os.list_chats(q1))
                    return
                if raw_path == "/api/chats/detail":
                    cid = q1.get("id", "")
                    lim = int(q1.get("limit", "80") or "80")
                    off = int(q1.get("offset", "0") or "0")
                    order = q1.get("order", "desc")
                    self._send_json(200, chat_os.get_chat_detail(cid, limit=lim, offset=off, order=order))
                    return
                if raw_path == "/api/chats/turns-search":
                    cid = q1.get("id", "")
                    q_txt = q1.get("q", "")
                    lim = int(q1.get("limit", "120") or "120")
                    order = q1.get("order", "desc")
                    self._send_json(200, chat_os.search_chat_turns(cid, q_txt, limit=lim, order=order))
                    return
                if raw_path == "/api/chats/export-md":
                    cid = q1.get("id", "")
                    self._send_json(200, chat_os.export_chat_markdown(cid))
                    return
                if raw_path == "/api/chats/search":
                    lim = int(q1.get("limit", "20") or "20")
                    mode = q1.get("mode", "hybrid")
                    self._send_json(200, chat_os.search_chats(q1.get("q", ""), limit=lim, mode=mode))
                    return
                if raw_path == "/api/chats/handoff/pending":
                    self._send_json(200, chat_os.get_pending_handoffs(q1))
                    return
                self.send_error(404, "Not Found")
                return
            except KeyError as exc:
                self._send_json(404, {"ok": False, "error": str(exc)})
                return
            except ValueError as exc:
                self._send_json(400, {"ok": False, "error": str(exc)})
                return
            except Exception as exc:
                self._send_json(500, {"ok": False, "error": f"Erro interno Chat OS: {exc}"})
                return
        # === CHAT_OS_V50_GET_END ===
        if raw_path == "/api/sync/state":
            if not self._is_valid_host():
                self.send_error(403, "Forbidden Host")
                return
            if (self.headers.get("X-AI-Center-Action") or "") != "sync-api":
                self._send_json(403, {"ok": False, "error": "Forbidden"})
                return
            origin = (self.headers.get("Origin") or "").strip()
            sec_fetch = (self.headers.get("Sec-Fetch-Site") or "").strip().lower()
            if origin:
                if not self._is_trusted_origin(require_origin=True):
                    self._send_json(403, {"ok": False, "error": "Forbidden Origin"})
                    return
            elif sec_fetch == "cross-site" or not self._is_trusted_origin(require_origin=False):
                self._send_json(403, {"ok": False, "error": "Forbidden"})
                return
            self._send_json(200, read_private_app_state())
            return

        if raw_path == "/api/ideas":
            if not self._is_valid_host():
                self.send_error(403, "Forbidden Host")
                return
            if (self.headers.get("X-AI-Center-Action") or "") != "ideas-api":
                self._send_json(403, {"ok": False, "error": "Forbidden"})
                return
            origin = (self.headers.get("Origin") or "").strip()
            sec_fetch = (self.headers.get("Sec-Fetch-Site") or "").strip().lower()
            if origin:
                if not self._is_trusted_origin(require_origin=True):
                    self._send_json(403, {"ok": False, "error": "Forbidden Origin"})
                    return
            elif sec_fetch == "cross-site" or not self._is_trusted_origin(require_origin=False):
                self._send_json(403, {"ok": False, "error": "Forbidden"})
                return
            self._send_json(200, read_private_ideas_mirror())
            return

        if raw_path == "/api/lab/scan":
            if not self._is_valid_host():
                self.send_error(403, "Forbidden Host")
                return
            if not self._is_read_origin_allowed():
                self.send_error(403, "Forbidden Origin")
                return
            self._send_json(200, scan_lab_artifacts())
            return

        if raw_path.startswith("/desafios/"):
            if not self._is_valid_host():
                self.send_error(403, "Forbidden Host")
                return
            if not self._is_read_origin_allowed():
                self.send_error(403, "Forbidden Origin")
                return
            self._serve_desafios_file(raw_path, head_only=False)
            return

        if not self._guard_request():
            return
        super().do_GET()

    def do_HEAD(self) -> None:
        raw_path = urllib.parse.urlsplit(self.path).path
        if raw_path.startswith("/desafios/"):
            if not self._is_valid_host():
                self.send_error(403, "Forbidden Host")
                return
            if not self._is_read_origin_allowed():
                self.send_error(403, "Forbidden Origin")
                return
            self._serve_desafios_file(raw_path, head_only=True)
            return
        if not self._guard_request():
            return
        super().do_HEAD()

    def _get_allowed_origins(self) -> set[str]:
        allowed = {o.lower() for o in TRUSTED_CORS_ORIGINS}
        srv = getattr(self, "server", None)
        addr = getattr(srv, "server_address", None)
        if isinstance(addr, tuple) and len(addr) >= 2 and isinstance(addr[1], int) and addr[1] > 0:
            port = addr[1]
            allowed.add(f"http://127.0.0.1:{port}")
            allowed.add(f"http://localhost:{port}")
        return allowed

    def _get_allowed_cors_origin(self) -> str | None:
        origin = (self.headers.get("Origin") or "").strip().rstrip("/")
        if not origin:
            return None
        if origin.lower() in self._get_allowed_origins():
            return origin
        return None

    def _is_trusted_origin(self, require_origin: bool = False) -> bool:
        origin = (self.headers.get("Origin") or "").strip().rstrip("/")
        if require_origin and not origin:
            return False
        allowed = self._get_allowed_origins()
        if origin and origin.lower() not in allowed:
            return False
        referer = (self.headers.get("Referer") or "").strip()
        if referer:
            try:
                u = urllib.parse.urlsplit(referer)
                ref_origin = f"{u.scheme.lower()}://{u.netloc.lower()}"
                if ref_origin not in allowed:
                    return False
            except Exception:
                return False
        return True

    def _is_read_origin_allowed(self) -> bool:
        origin = (self.headers.get("Origin") or "").strip()
        sec_fetch = (self.headers.get("Sec-Fetch-Site") or "").strip().lower()
        if origin:
            return self._is_trusted_origin(require_origin=True)
        if sec_fetch == "cross-site":
            return False
        return self._is_trusted_origin(require_origin=False)

    def do_OPTIONS(self) -> None:
        if not self._is_valid_host():
            self.send_error(403, "Forbidden Host")
            return
        origin = (self.headers.get("Origin") or "").strip()
        allowed = self._get_allowed_cors_origin()
        if origin and not allowed:
            self.send_error(403, "Forbidden Origin")
            return
        self.send_response(204)
        self.send_header("Access-Control-Allow-Methods", "GET, HEAD, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, X-AI-Center-Action, X-AI-Center-Token")
        self.send_header("Access-Control-Max-Age", "600")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def _read_json_body(self, max_bytes: int = 2048) -> dict | None:
        try:
            length = int(self.headers.get("Content-Length") or "0")
        except ValueError:
            self.send_error(400, "Invalid Content-Length")
            return None
        if length < 0 or length > max_bytes:
            self.send_error(413, "Payload Too Large")
            return None
        if length == 0:
            return {}
        try:
            parsed = json.loads(self.rfile.read(length).decode("utf-8"))
            if not isinstance(parsed, dict):
                self.send_error(400, "JSON object expected")
                return None
            return parsed
        except Exception:
            self.send_error(400, "Invalid JSON")
            return None

    def do_POST(self) -> None:
        raw_path = urllib.parse.urlsplit(self.path).path
        action_hdr = self.headers.get("X-AI-Center-Action") or ""

        # === CHAT_OS_V50_POST_START ===
        if raw_path.startswith("/api/chats/"):
            if not self._is_chats_authorized(require_mutation_header=True):
                try:
                    cl = int(self.headers.get("Content-Length") or "0")
                    if 0 < cl <= 65536:
                        self.rfile.read(cl)
                except Exception:
                    pass
                self._send_json(403, {"ok": False, "error": "Forbidden"})
                return
            max_sz = 16 * 1024 * 1024 if raw_path == "/api/chats/ingest-turns" else 512 * 1024
            body = self._read_json_body(max_sz)
            if body is None:
                return
            try:
                if raw_path == "/api/chats/sync-sidebar":
                    self._send_json(200, chat_os.sync_sidebar(body))
                    return
                if raw_path == "/api/chats/ingest-turns":
                    self._send_json(200, chat_os.ingest_turns(body))
                    return
                if raw_path == "/api/chats/update":
                    self._send_json(200, chat_os.update_chat(body))
                    return
                if raw_path == "/api/chats/reorder":
                    self._send_json(200, chat_os.reorder_chats(body))
                    return
                if raw_path == "/api/chats/bulk":
                    self._send_json(200, chat_os.bulk_update_chats(body))
                    return
                if raw_path == "/api/chats/folder":
                    self._send_json(200, chat_os.manage_folder(body))
                    return
                if raw_path == "/api/chats/checkpoint":
                    self._send_json(200, chat_os.save_checkpoint(body))
                    return
                if raw_path == "/api/chats/checkpoint/delete":
                    self._send_json(200, chat_os.delete_checkpoint(body))
                    return
                if raw_path == "/api/chats/handoff/request":
                    self._send_json(200, chat_os.request_handoff(body))
                    return
                if raw_path == "/api/chats/handoff/consume":
                    self._send_json(200, chat_os.consume_handoff(body))
                    return
                if raw_path == "/api/chats/link-lineage":
                    self._send_json(200, chat_os.link_lineage(body))
                    return
                if raw_path == "/api/chats/merge":
                    self._send_json(200, chat_os.merge_chats_handoff(body))
                    return
                if raw_path == "/api/chats/ollama/summarize":
                    self._send_json(200, chat_os.summarize_chat_ollama(body))
                    return
                if raw_path == "/api/chats/ollama/index-embeddings":
                    self._send_json(200, chat_os.index_all_embeddings_ollama(body))
                    return
                if raw_path == "/api/chats/backup":
                    self._send_json(200, chat_os.export_private_backup())
                    return
                if raw_path == "/api/chats/settings":
                    self._send_json(200, chat_os.update_chat_settings(body))
                    return
                if raw_path == "/api/chats/radar/issue-code":
                    code = issue_radar_one_time_code(RADAR_CODE_TTL_SEC)
                    self._send_json(200, {"ok": True, "code": code, "expiresIn": int(RADAR_CODE_TTL_SEC)})
                    return
                if raw_path == "/api/chats/open-path":
                    status_code, res_val = resolve_allowed_chat_open_path(str(body.get("path") or ""), ROOT_DIR)
                    if status_code != 200:
                        self._send_json(status_code, {"ok": False, "error": str(res_val)})
                        return
                    target = res_val
                    assert isinstance(target, Path)
                    open_folder_native(target)
                    self._send_json(200, {"ok": True, "path": str(target)})
                    return
                self.send_error(404, "Not Found")
                return
            except KeyError as exc:
                self._send_json(404, {"ok": False, "error": str(exc)})
                return
            except ValueError as exc:
                self._send_json(400, {"ok": False, "error": str(exc)})
                return
            except Exception as exc:
                self._send_json(500, {"ok": False, "error": f"Erro interno Chat OS: {exc}"})
                return
        # === CHAT_OS_V50_POST_END ===
        if not self._is_valid_host() or not self._is_trusted_origin(require_origin=True):
            self.send_error(403, "Forbidden")
            return

        if raw_path == "/api/sync/state":
            if action_hdr != "sync-api":
                self.send_error(403, "Forbidden")
                return
            body = self._read_json_body(4 * 1024 * 1024)
            if body is None:
                return
            try:
                res = merge_and_write_private_app_state(body.get("sections"))
                self._send_json(200, res)
            except ValueError as exc:
                self._send_json(400, {"ok": False, "error": str(exc)})
            except Exception as exc:
                self._send_json(500, {"ok": False, "error": f"Erro ao sincronizar estado: {exc}"})
            return

        if raw_path == "/api/ideas":
            if action_hdr != "ideas-api":
                self.send_error(403, "Forbidden")
                return
            body = self._read_json_body(512 * 1024)
            if body is None:
                return
            try:
                res = write_private_ideas_mirror(
                    body.get("ideas"),
                    str(body.get("updatedAt") or ""),
                )
                self._send_json(200, res)
            except ValueError as exc:
                self._send_json(400, {"ok": False, "error": str(exc)})
            except Exception as exc:
                self._send_json(500, {"ok": False, "error": f"Erro ao gravar ideias: {exc}"})
            return

        if raw_path == "/api/open-desafios":
            if action_hdr != "open-desafios":
                self.send_error(403, "Forbidden")
                return
            body = self._read_json_body(2048)
            if body is None:
                return
            subpath = str(body.get("subpath") or "").strip().strip("/\\")
            desafios_root = (ROOT_DIR / "Desafios").resolve()
            try:
                target = desafios_root if not subpath else (desafios_root / subpath).resolve()
                if not target.is_relative_to(desafios_root):
                    self.send_error(403, "Path Traversal Blocked")
                    return
                open_folder_native(target)
            except Exception as exc:
                self.send_error(500, f"Erro ao abrir pasta: {exc}")
                return
            self._send_json(200, {"ok": True, "path": str(target)})
            return

        if raw_path == "/api/lab/artifact":
            if action_hdr != "lab-artifact":
                self.send_error(403, "Forbidden")
                return
            body = self._read_json_body(MAX_ARTIFACT_BYTES)
            if body is None:
                return
            mode = str(body.get("mode") or "paste").strip()
            ch_id = str(body.get("challengeId") or "").strip()
            m_id = str(body.get("modelId") or "").strip()
            eff_id = str(body.get("effortId") or "").strip()
            m_name_override = str(body.get("modelName") or "").strip()

            try:
                slot_dir, _ch, mdl, _eff_label = resolve_lab_slot_dir(ch_id, m_id, eff_id, m_name_override)
            except ValueError as exc:
                self._send_json(400, {"ok": False, "error": str(exc)})
                return

            if mode == "delete":
                slot_resolved = slot_dir.resolve()
                raw_del_name = body.get("filename")
                if raw_del_name is not None and str(raw_del_name).strip() != "":
                    del_name = str(raw_del_name).strip()
                    if not is_safe_artifact_basename(del_name):
                        self._send_json(400, {"ok": False, "error": "Nome de ficheiro inválido."})
                        return
                    target_del = (slot_resolved / del_name).resolve()
                    if target_del.parent != slot_resolved or not target_del.is_relative_to(slot_resolved):
                        self._send_json(400, {"ok": False, "error": "Caminho de ficheiro inválido."})
                        return
                    if target_del.is_file():
                        target_del.unlink(missing_ok=True)
                else:
                    primary, _ = find_primary_artifact_in_slot(slot_dir, ch_id)
                    if primary and primary.is_file() and primary.resolve().is_relative_to(slot_resolved):
                        primary.unlink(missing_ok=True)
                self._send_json(200, {"ok": True, "deleted": True, "scan": scan_lab_artifacts()})
                return

            slot_dir.mkdir(parents=True, exist_ok=True)
            model_dir = slot_dir.parent
            if not (model_dir / ".directory").exists():
                write_kde_directory_icon(model_dir, resolve_model_logo_icon(mdl, ROOT_DIR))

            canonical = LAB_CANONICAL_FILES.get(ch_id, "output.html")
            if not is_safe_artifact_basename(canonical):
                self._send_json(400, {"ok": False, "error": "Nome de artefacto canónico inválido."})
                return
            if mode == "import-download":
                wanted_exts = (".py",) if ch_id == "d3-forensics" else (".html", ".htm")
                dl_dir = (Path.home() / "Downloads").resolve()
                req_name = str(body.get("downloadFilename") or "").strip()
                src_file: Path | None = None
                if req_name:
                    if not is_safe_artifact_basename(req_name):
                        self._send_json(400, {"ok": False, "error": "Nome de ficheiro de download inválido."})
                        return
                    cand = (dl_dir / req_name).resolve()
                    if not cand.is_relative_to(dl_dir) or not cand.is_file():
                        self._send_json(404, {"ok": False, "error": "Ficheiro não encontrado em ~/Downloads."})
                        return
                    if cand.suffix.lower() not in wanted_exts:
                        ext_lbl = ", ".join(wanted_exts)
                        self._send_json(400, {"ok": False, "error": f"Extensão não permitida para este desafio (esperado: {ext_lbl})."})
                        return
                    src_file = cand
                else:
                    recents = list_recent_downloads(exts=wanted_exts, limit=1)
                    if recents:
                        cand = (dl_dir / recents[0]["name"]).resolve()
                        if cand.is_file() and cand.is_relative_to(dl_dir) and cand.suffix.lower() in wanted_exts:
                            src_file = cand

                if not src_file or not src_file.is_file():
                    ext_lbl = ".py" if ch_id == "d3-forensics" else ".html"
                    self._send_json(404, {"ok": False, "error": f"Nenhum ficheiro {ext_lbl} recente encontrado em ~/Downloads."})
                    return

                src_size = src_file.stat().st_size
                if src_size > MAX_ARTIFACT_BYTES:
                    self._send_json(413, {"ok": False, "error": f"Ficheiro demasiado grande ({src_size} bytes; limite: {MAX_ARTIFACT_BYTES} bytes)."})
                    return

                dest = slot_dir / canonical
                atomic_write_bytes(dest, src_file.read_bytes())

                meta_patch = {"sourceFile": src_file.name}
                write_slot_meta(slot_dir, meta_patch)
                self._send_json(200, {"ok": True, "importedFrom": src_file.name, "savedAs": dest.name, "scan": scan_lab_artifacts()})
                return

            raw_opt_fname = body.get("filename")
            if raw_opt_fname is not None and str(raw_opt_fname).strip() != "":
                if not is_safe_artifact_basename(raw_opt_fname):
                    self._send_json(400, {"ok": False, "error": "Nome de ficheiro inválido."})
                    return

            raw_content = str(body.get("content") or "")
            if not raw_content.strip():
                self._send_json(400, {"ok": False, "error": "Conteúdo vazio."})
                return

            extracted = extract_code_from_paste(raw_content, ch_id) if mode == "paste" else raw_content.replace("\r\n", "\n")
            dest = slot_dir / canonical
            atomic_write_text(dest, extracted)

            meta_patch = {"savedVia": mode}
            write_slot_meta(slot_dir, meta_patch)
            self._send_json(200, {"ok": True, "savedAs": dest.name, "bytes": dest.stat().st_size, "scan": scan_lab_artifacts()})
            return

        if raw_path == "/api/lab/run-d3":
            if action_hdr != "lab-run-d3":
                self.send_error(403, "Forbidden")
                return
            body = self._read_json_body(4096)
            if body is None:
                return
            m_id = str(body.get("modelId") or "").strip()
            eff_id = str(body.get("effortId") or "").strip()
            m_name_override = str(body.get("modelName") or "").strip()
            try:
                slot_dir, _ch, _mdl, _eff = resolve_lab_slot_dir("d3-forensics", m_id, eff_id, m_name_override)
            except ValueError as exc:
                self._send_json(400, {"ok": False, "error": str(exc)})
                return
            primary, _ = find_primary_artifact_in_slot(slot_dir, "d3-forensics")
            if not primary:
                self._send_json(404, {"ok": False, "error": "Nenhum fix_forensics.py encontrado nesta pasta."})
                return
            result = run_d3_forensics_suite(primary)
            write_slot_meta(slot_dir, {"d3Result": result})
            self._send_json(200, {"ok": True, "result": result, "scan": scan_lab_artifacts()})
            return

        self.send_error(404, "Not Found")

    def list_directory(self, path):  # noqa: ANN001, ANN201
        self.send_error(403, "Directory listing disabled")
        return None

    def end_headers(self) -> None:
        allowed_origin = self._get_allowed_cors_origin()
        if allowed_origin:
            self.send_header("Access-Control-Allow-Origin", allowed_origin)
            self.send_header("Access-Control-Allow-Private-Network", "true")
            self.send_header("Vary", "Origin")
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
        self.send_header("Pragma", "no-cache")
        self.send_header("Expires", "0")
        self.send_header("X-Content-Type-Options", "nosniff")
        raw_path = urllib.parse.urlsplit(self.path).path
        if raw_path == "/sw.js":
            self.send_header("Service-Worker-Allowed", "/")
        if raw_path.startswith("/assets/benchmarks/") and not raw_path.endswith("/"):
            raw_fname = urllib.parse.unquote(posixpath.basename(raw_path))
            safe_fname = re.sub(r'[\x00-\x1f\x7f"\\/]+', "_", raw_fname).strip(" .") or "download"
            self.send_header("Content-Disposition", f'attachment; filename="{safe_fname}"')
        super().end_headers()


def resolve_within_root(rel_path: str) -> Path:
    if not rel_path or rel_path.startswith("/") or ".." in Path(rel_path).parts:
        raise ValueError(f"Caminho fora do projeto: {rel_path}")
    root_resolved = ROOT_DIR.resolve()
    candidate = (root_resolved / rel_path).resolve()
    if not candidate.is_relative_to(root_resolved):
        raise ValueError(f"Path traversal detetado: {rel_path}")
    return candidate


def is_safe_asset_path(raw_path: str) -> bool:
    if not isinstance(raw_path, str):
        return False
    trimmed = raw_path.strip()
    if not trimmed or re.search(r'[\s"\'<>\\;]', trimmed) or ".." in trimmed:
        return False
    if trimmed.lower().startswith("https://"):
        try:
            u = urllib.parse.urlparse(trimmed)
            return bool(u.netloc) and bool(IMAGE_EXT_RE.search(u.path))
        except Exception:
            return False
    if ":" in trimmed or trimmed.startswith("/"):
        return False
    if not IMAGE_EXT_RE.search(trimmed):
        return False
    try:
        resolve_within_root(trimmed)
        return True
    except ValueError:
        return False


def desktop_quote(arg: str) -> str:
    """Quoting compatível com a Freedesktop Desktop Entry Specification (aspas duplas)."""
    escaped = (
        arg.replace("\\", "\\\\")
        .replace('"', '\\"')
        .replace("`", "\\`")
        .replace("$", "\\$")
    )
    return f'"{escaped}"'


def load_catalog() -> dict:
    if not CATALOG_PATH.exists():
        sys.exit(f"[ERRO] Ficheiro não encontrado: {CATALOG_PATH}")
    try:
        with CATALOG_PATH.open("r", encoding="utf-8") as fh:
            data = json.load(fh)
    except json.JSONDecodeError as exc:
        sys.exit(f"[ERRO] JSON inválido em {CATALOG_PATH}: {exc}")
    if not isinstance(data, dict):
        sys.exit(f"[ERRO] Estrutura raiz inválida em {CATALOG_PATH}: objeto JSON esperado.")
    return data


def save_catalog(data: dict) -> None:
    serialized = json.dumps(data, indent=2, ensure_ascii=False) + "\n"
    atomic_write_text(CATALOG_PATH, serialized)


def slugify(text: str) -> str:
    normalized = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode("ascii")
    slug = re.sub(r"[^a-z0-9]+", "-", normalized.lower()).strip("-")
    return slug or "tool"


def is_safe_web_url(url: str) -> bool:
    try:
        parsed = urllib.parse.urlparse(url)
        return parsed.scheme in {"http", "https"} and bool(parsed.netloc)
    except Exception:
        return False


def is_safe_desktop_protocol(uri: str) -> bool:
    if not isinstance(uri, str):
        return False
    trimmed = uri.strip()
    if not SAFE_PROTOCOL_URI_RE.match(trimmed):
        return False
    try:
        parsed = urllib.parse.urlparse(trimmed)
        return parsed.scheme.lower() in ALLOWED_DESKTOP_PROTOCOLS
    except Exception:
        return False


def bind_server_with_fallback(
    start_port: int, handler_cls, max_tries: int = 50
) -> tuple[ReusableThreadingTCPServer, int]:
    for offset in range(max_tries):
        port = start_port + offset
        try:
            httpd = ReusableThreadingTCPServer(("127.0.0.1", port), handler_cls)
            return httpd, port
        except OSError as exc:
            if exc.errno in (errno.EADDRINUSE, 10048, 10013):
                continue
            raise
    sys.exit(f"[ERRO] Nenhuma porta livre encontrada entre {start_port} e {start_port + max_tries - 1}.")


def cmd_serve(args: argparse.Namespace) -> None:
    handler = functools.partial(SafeStaticHTTPRequestHandler, directory=str(ROOT_DIR))
    if getattr(args, "strict_port", False):
        try:
            httpd = ReusableThreadingTCPServer(("127.0.0.1", args.port), handler)
            bound_port = args.port
        except OSError as exc:
            sys.exit(f"[ERRO] Porta {args.port} já está ocupada ({exc}).")
    else:
        httpd, bound_port = bind_server_with_fallback(args.port, handler)
    url = f"http://127.0.0.1:{bound_port}"

    with httpd:
        if bound_port != args.port:
            print(f"[AI Center] Porta {args.port} ocupada. A usar automaticamente a porta {bound_port}.")
        print(f"[AI Center] Servidor local seguro ativo em {url}")
        print("[AI Center] Prima Ctrl+C para terminar.")
        if not args.no_open:
            webbrowser.open(url)
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            print("\n[AI Center] Servidor encerrado.")


def validate_catalog_data(data: object) -> list[str]:
    errors: list[str] = []
    if not isinstance(data, dict):
        return ["Estrutura raiz inválida: objeto JSON esperado."]

    raw_cats = data.get("categories")
    raw_tools = data.get("tools")
    raw_ws = data.get("workspaces", [])
    raw_prompts = data.get("prompts", [])

    if not isinstance(raw_cats, list):
        errors.append('Campo "categories" deve ser uma lista.')
        raw_cats = []
    if not isinstance(raw_tools, list):
        errors.append('Campo "tools" deve ser uma lista.')
        raw_tools = []
    if not isinstance(raw_ws, list):
        errors.append('Campo "workspaces" deve ser uma lista.')
        raw_ws = []
    if not isinstance(raw_prompts, list):
        errors.append('Campo "prompts" deve ser uma lista.')
        raw_prompts = []

    categories: set[str] = set()
    for idx, cat in enumerate(raw_cats):
        if not isinstance(cat, dict) or not isinstance(cat.get("id"), str) or not cat["id"].strip():
            errors.append(f"Categoria inválida na posição {idx}.")
            continue
        cid = cat["id"]
        if cid in categories:
            errors.append(f"ID de categoria duplicado: {cid}")
        categories.add(cid)

    tool_ids: set[str] = set()
    for idx, tool in enumerate(raw_tools):
        if not isinstance(tool, dict):
            errors.append(f"Ferramenta na posição {idx} não é um objeto JSON.")
            continue

        tid = tool.get("id")
        if not tid or not isinstance(tid, str):
            errors.append(f"Ferramenta na posição {idx} sem campo id.")
            continue
        if tid in tool_ids:
            errors.append(f"ID de ferramenta duplicado: {tid}")
        tool_ids.add(tid)

        if not str(tool.get("name") or "").strip():
            errors.append(f"Ferramenta {tid} sem nome.")

        if tool.get("category") not in categories:
            errors.append(f"Ferramenta {tid} referencia categoria inexistente: {tool.get('category')}")

        url = str(tool.get("url") or "")
        if not is_safe_web_url(url):
            errors.append(f"Ferramenta {tid} tem URL inválido ou não permitido: {url}")

        proto = tool.get("protocolUrl")
        if proto and not is_safe_desktop_protocol(str(proto)):
            errors.append(f"Ferramenta {tid} tem protocolUrl não permitido: {proto}")

        for color_field in ("color", "bannerBg"):
            val = tool.get(color_field)
            if val and not HEX_COLOR_RE.match(str(val)):
                errors.append(f"Ferramenta {tid} tem cor inválida em {color_field}: {val}")

        logo_rel = tool.get("logo")
        if logo_rel and not is_safe_asset_path(str(logo_rel)):
            errors.append(f"Ferramenta {tid} tem caminho de logo inválido: {logo_rel}")

    ws_ids: set[str] = set()
    for idx, ws in enumerate(raw_ws):
        if not isinstance(ws, dict):
            errors.append(f"Workspace na posição {idx} não é um objeto JSON.")
            continue
        ws_id = ws.get("id", f"<pos-{idx}>")
        if not isinstance(ws_id, str) or not ws_id.strip():
            errors.append(f"Workspace na posição {idx} sem id.")
        elif ws_id in ws_ids:
            errors.append(f"ID de workspace duplicado: {ws_id}")
        else:
            ws_ids.add(ws_id)
        if not str(ws.get("name") or "").strip():
            errors.append(f"Workspace {ws_id} sem nome.")
        if ws.get("layout", "auto") not in VALID_LAYOUTS:
            errors.append(f"Workspace {ws_id} tem layout inválido: {ws.get('layout')}")
        t_ids = ws.get("toolIds")
        if not isinstance(t_ids, list):
            errors.append(f"Workspace {ws_id} tem toolIds inválido.")
            continue
        for ref_id in t_ids:
            if ref_id not in tool_ids:
                errors.append(f"Workspace {ws_id} referencia ferramenta inexistente: {ref_id}")

    pr_ids: set[str] = set()
    for idx, pr in enumerate(raw_prompts):
        if not isinstance(pr, dict):
            errors.append(f"Prompt na posição {idx} não é um objeto JSON.")
            continue
        pr_id = pr.get("id", f"<pos-{idx}>")
        if not isinstance(pr_id, str) or not pr_id.strip():
            errors.append(f"Prompt na posição {idx} sem id.")
        elif pr_id in pr_ids:
            errors.append(f"ID de prompt duplicado: {pr_id}")
        else:
            pr_ids.add(pr_id)
        if not str(pr.get("title") or "").strip() or not str(pr.get("content") or "").strip():
            errors.append(f"Prompt {pr_id} sem título ou conteúdo.")
        default_tid = str(pr.get("defaultToolId") or "").strip()
        if default_tid and default_tid not in tool_ids:
            errors.append(f"Prompt {pr_id} referencia ferramenta inexistente em defaultToolId: {default_tid}")

    return errors


def validate_all_configs() -> tuple[list[str], list[str], dict]:
    """Valida catalog.json, blueprint.json e ailab.json (usado por validate e deploy)."""
    errors: list[str] = []
    warnings: list[str] = []
    summary: dict = {}

    data = load_catalog()
    cat_errors = validate_catalog_data(data)
    if cat_errors:
        errors.extend([f"catalog.json: {e}" for e in cat_errors])
    else:
        summary["catalog"] = (
            f"[OK] catalog.json válido (v{data.get('version', '?')}): "
            f"{len(data.get('categories', []))} categorias, "
            f"{len(data.get('tools', []))} ferramentas, {len(data.get('workspaces', []))} workspaces, "
            f"{len(data.get('prompts', []))} prompts."
        )
        missing_logos = []
        for t in data.get("tools", []):
            logo_rel = t.get("logo")
            if logo_rel and not str(logo_rel).lower().startswith("https://"):
                logo_path = resolve_within_root(str(logo_rel))
                if not logo_path.exists():
                    missing_logos.append(f"{t['id']} ({logo_rel})")
        if missing_logos:
            warnings.append(f"Logos ainda não presentes em disco (a usar fallback SVG): {', '.join(missing_logos)}")

    bp_path = ROOT_DIR / "data" / "blueprint.json"
    if bp_path.exists():
        try:
            bp_data = json.loads(bp_path.read_text(encoding="utf-8"))
            if (
                not isinstance(bp_data, dict)
                or not isinstance(bp_data.get("core"), dict)
                or not isinstance(bp_data.get("profiles"), list)
                or not isinstance(bp_data.get("modules"), list)
            ):
                errors.append("blueprint.json: estrutura inválida (core/profiles/modules).")
            else:
                summary["blueprint"] = (
                    f"[OK] blueprint.json válido (v{bp_data.get('version', '?')}): "
                    f"{len(bp_data['profiles'])} perfis, {len(bp_data['modules'])} módulos."
                )
        except Exception as exc:
            errors.append(f"blueprint.json: {exc}")

    lab_path = ROOT_DIR / "data" / "ailab.json"
    if lab_path.exists():
        try:
            lab_data = json.loads(lab_path.read_text(encoding="utf-8"))
            if (
                not isinstance(lab_data, dict)
                or not isinstance(lab_data.get("challenges"), list)
                or not isinstance(lab_data.get("models"), list)
            ):
                errors.append("ailab.json: estrutura inválida (challenges/models).")
            else:
                missing_att = []
                for ch in lab_data["challenges"]:
                    att = ch.get("attachment")
                    if isinstance(att, dict) and att.get("path"):
                        if not resolve_within_root(str(att["path"])).exists():
                            missing_att.append(str(att["path"]))
                plat_ids = {str(p.get("id") or "") for p in lab_data.get("platforms", []) if isinstance(p, dict)}
                eff_ids = {str(e.get("id") or "") for e in lab_data.get("effortLevels", []) if isinstance(e, dict)}
                bad_ep = []
                for m in lab_data["models"]:
                    ep = m.get("effortPlatforms") if isinstance(m, dict) else None
                    if isinstance(ep, dict):
                        for ek, pv in ep.items():
                            if (eff_ids and ek not in eff_ids) or (plat_ids and pv not in plat_ids):
                                bad_ep.append(f"{m.get('id', '?')}.{ek}={pv}")
                if bad_ep:
                    errors.append(f"ailab.json: effortPlatforms inválido(s): {', '.join(bad_ep)}")
                elif missing_att:
                    errors.append(f"ailab.json: ficheiros de benchmark em falta: {', '.join(missing_att)}")
                else:
                    summary["ailab"] = (
                        f"[OK] ailab.json válido (v{lab_data.get('version', '?')}): "
                        f"{len(lab_data['challenges'])} desafios, {len(lab_data['models'])} modelos, "
                        f"{len(lab_data.get('platforms', []))} plataformas."
                    )
        except Exception as exc:
            errors.append(f"ailab.json: {exc}")

    return errors, warnings, summary


def cmd_validate(_args: argparse.Namespace) -> None:
    errors, warnings, summary = validate_all_configs()
    if errors:
        print("[ERRO] Problemas detetados na validação dos ficheiros JSON:")
        for err in errors:
            print(f"  - {err}")
        sys.exit(1)

    for key in ("catalog", "blueprint", "ailab"):
        if key in summary:
            print(summary[key])
    for warn in warnings:
        print(f"[AVISO] {warn}")


def cmd_list(_args: argparse.Namespace) -> None:
    data = load_catalog()
    tools = data.get("tools") if isinstance(data.get("tools"), list) else []
    workspaces = data.get("workspaces") if isinstance(data.get("workspaces"), list) else []
    prompts = data.get("prompts") if isinstance(data.get("prompts"), list) else []

    print("=== Ferramentas ===")
    for idx, t in enumerate(tools):
        if not isinstance(t, dict):
            continue
        sc_key = TOP_SHORTCUT_KEYS[idx] if idx < len(TOP_SHORTCUT_KEYS) else " "
        pin = "*" if t.get("pinned") else " "
        proto = f" ({t['protocolUrl']})" if t.get("protocolUrl") else ""
        print(
            f" {pin} [{sc_key}] {str(t.get('id', '?')):16} | {str(t.get('name', '?')):20} | "
            f"{str(t.get('category', '?')):12} | {t.get('url', '')}{proto}"
        )

    print("\n=== Workspaces Rápidos ===")
    for ws in workspaces:
        if not isinstance(ws, dict):
            continue
        t_ids = ws.get("toolIds") if isinstance(ws.get("toolIds"), list) else []
        joined = ", ".join(str(x) for x in t_ids)
        print(
            f" - {str(ws.get('id', '?')):16} | {str(ws.get('name', '?')):24} | "
            f"{str(ws.get('layout', 'auto')):11} | {joined}"
        )

    print("\n=== Prompts ===")
    for pr in prompts:
        if not isinstance(pr, dict):
            continue
        pin = "*" if pr.get("pinned") else " "
        tool = pr.get("defaultToolId") or "-"
        print(
            f" {pin} {str(pr.get('id', '?')):16} | {str(pr.get('title', '?')):28} | "
            f"{str(pr.get('category', 'Geral')):14} | {tool}"
        )


def cmd_add_tool(args: argparse.Namespace) -> None:
    data = load_catalog()
    cats_raw = data.get("categories")
    tools_raw = data.get("tools")
    if not isinstance(cats_raw, list) or not isinstance(tools_raw, list):
        sys.exit("[ERRO] Estrutura de data/catalog.json inválida.")

    categories = {c.get("id") for c in cats_raw if isinstance(c, dict) and c.get("id")}
    if args.category not in categories:
        sys.exit(f"[ERRO] Categoria {args.category} não existe. Disponíveis: {', '.join(sorted(categories))}")

    if not args.name.strip():
        sys.exit("[ERRO] Nome da ferramenta não pode estar vazio.")

    if not is_safe_web_url(args.url):
        sys.exit(f"[ERRO] URL inválido (apenas http:// ou https://): {args.url}")

    if args.protocol_url and not is_safe_desktop_protocol(args.protocol_url):
        sys.exit(f'[ERRO] Protocolo não permitido (usa apenas "esquema://" ou "esquema://open"): {args.protocol_url}')

    if not HEX_COLOR_RE.match(args.color):
        sys.exit(f"[ERRO] Cor hexadecimal inválida: {args.color}")

    if not HEX_COLOR_RE.match(args.banner_bg):
        sys.exit(f"[ERRO] Cor banner-bg hexadecimal inválida: {args.banner_bg}")

    tid = args.id or slugify(args.name)
    if not SAFE_ID_RE.match(tid):
        sys.exit(f"[ERRO] ID inválido (usa apenas a-z, 0-9, '-' e '_'): {tid}")
    if any(isinstance(t, dict) and t.get("id") == tid for t in tools_raw):
        sys.exit(f"[ERRO] Já existe uma ferramenta com id {tid}.")

    new_tool = {
        "id": tid,
        "name": args.name.strip(),
        "url": args.url.strip(),
        "category": args.category,
        "description": args.description.strip(),
        "color": args.color,
        "bannerBg": args.banner_bg,
        "pinned": args.pinned,
        "tags": [tag.strip() for tag in args.tags.split(",") if tag.strip()],
    }
    if args.protocol_url:
        new_tool["protocolUrl"] = args.protocol_url.strip()
        new_tool["isDesktopApp"] = True

    tools_raw.append(new_tool)
    save_catalog(data)
    print(f"[OK] Ferramenta {args.name.strip()} ({tid}) adicionada a data/catalog.json.")


def cmd_remove_tool(args: argparse.Namespace) -> None:
    data = load_catalog()
    tools_raw = data.get("tools")
    if not isinstance(tools_raw, list):
        sys.exit("[ERRO] Campo tools inválido em data/catalog.json.")

    before = len(tools_raw)
    data["tools"] = [t for t in tools_raw if not (isinstance(t, dict) and t.get("id") == args.id)]
    if len(data["tools"]) == before:
        sys.exit(f"[ERRO] Ferramenta {args.id} não encontrada.")

    for ws in data.get("workspaces", []):
        if isinstance(ws, dict) and isinstance(ws.get("toolIds"), list):
            ws["toolIds"] = [tid for tid in ws["toolIds"] if tid != args.id]

    for pr in data.get("prompts", []):
        if isinstance(pr, dict) and pr.get("defaultToolId") == args.id:
            pr["defaultToolId"] = ""

    save_catalog(data)
    print(f"[OK] Ferramenta {args.id} removida (workspaces e prompts atualizados).")


def cmd_set_logo(args: argparse.Namespace) -> None:
    src = Path(args.image).expanduser().resolve()
    if not src.exists():
        sys.exit(f"[ERRO] Ficheiro de imagem não encontrado: {src}")

    ext = src.suffix.lower()
    mime_map = {
        ".png": "image/png",
        ".webp": "image/webp",
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".svg": "image/svg+xml",
    }
    if ext not in mime_map:
        sys.exit(f"[ERRO] Formato não suportado ({ext}). Usa .png, .webp, .jpg ou .svg.")

    assets_dir = ROOT_DIR / "assets"
    assets_dir.mkdir(parents=True, exist_ok=True)

    if ext == ".svg":
        dest_rel = "assets/favicon.svg"
        shutil.copy2(src, resolve_within_root(dest_rel))
        sidebar_src = f"{dest_rel}?v=4"
    else:
        try:
            from PIL import Image  # type: ignore

            with Image.open(src) as im:
                rgba = im.convert("RGBA")
                for sz in (32, 192, 512):
                    resized = rgba.resize((sz, sz), Image.Resampling.LANCZOS)
                    resized.save(assets_dir / f"icon-{sz}.png", format="PNG", optimize=True)
            sidebar_src = "assets/icon-192.png?v=4"
        except Exception:
            dest_rel = f"assets/logo{ext}"
            shutil.copy2(src, resolve_within_root(dest_rel))
            sidebar_src = f"{dest_rel}?v=4"

    index_path = ROOT_DIR / "index.html"
    if index_path.exists():
        html = index_path.read_text(encoding="utf-8")
        html = re.sub(
            r'(<img[^>]*id="brandLogoImg"[^>]*src=")[^"]*(")',
            rf"\g<1>{sidebar_src}\g<2>",
            html,
            count=1,
        )
        atomic_write_text(index_path, html)

    print(f"[OK] Logotipo principal atualizado ({sidebar_src}) preservando conjunto multi-ícone.")


def cmd_set_tool_logo(args: argparse.Namespace) -> None:
    if not SAFE_ID_RE.match(args.tool_id):
        sys.exit(f"[ERRO] ID de ferramenta inválido: {args.tool_id}")

    src = Path(args.image).expanduser().resolve()
    if not src.exists():
        sys.exit(f"[ERRO] Imagem não encontrada: {src}")

    data = load_catalog()
    tools_raw = data.get("tools") if isinstance(data.get("tools"), list) else []
    target_tool = next((t for t in tools_raw if isinstance(t, dict) and t.get("id") == args.tool_id), None)
    if not target_tool:
        sys.exit(f"[ERRO] Ferramenta com id {args.tool_id} não encontrada em data/catalog.json.")

    dest_rel = f"assets/logos/{args.tool_id}.png"
    dest = resolve_within_root(dest_rel)
    dest.parent.mkdir(parents=True, exist_ok=True)

    normalized = False
    try:
        from PIL import Image  # type: ignore

        with Image.open(src) as im:
            im = im.convert("RGBA")
            alpha = im.split()[3]
            bbox = alpha.point(lambda p: 255 if p > 10 else 0).getbbox()
            if bbox:
                im = im.crop(bbox)
            im.thumbnail((208, 208), Image.Resampling.LANCZOS)
            canvas = Image.new("RGBA", (256, 256), (0, 0, 0, 0))
            canvas.paste(im, ((256 - im.width) // 2, (256 - im.height) // 2), im)
            canvas.save(dest, format="PNG", optimize=True)
            normalized = True
    except Exception:
        shutil.copy2(src, dest)

    target_tool["logo"] = dest_rel
    save_catalog(data)
    mode = "normalizado para 256x256 RGBA" if normalized else "copiado diretamente"
    print(f"[OK] Logo de {args.tool_id} {mode} em {dest_rel} e registado em data/catalog.json.")


def cmd_install_deadliner_uri(_args: argparse.Namespace) -> None:
    handler_code = DEADLINER_HANDLER_TEMPLATE.replace("__AI_CENTER_DIR__", repr(str(ROOT_DIR)))

    if platform.system() == "Windows":
        install_dir = Path(os.environ.get("LOCALAPPDATA", str(Path.home()))) / "AI-Center"
        install_dir.mkdir(parents=True, exist_ok=True)
        script_path = install_dir / "deadliner_uri_handler.py"
        atomic_write_text(script_path, handler_code)

        import winreg  # type: ignore

        pythonw = Path(sys.executable).with_name("pythonw.exe")
        py_cmd = str(pythonw if pythonw.exists() else Path(sys.executable))
        with winreg.CreateKey(winreg.HKEY_CURRENT_USER, r"Software\Classes\deadliner") as key:
            winreg.SetValue(key, "", winreg.REG_SZ, "URL:Deadliner Protocol")
            winreg.SetValueEx(key, "URL Protocol", 0, winreg.REG_SZ, "")
        with winreg.CreateKey(winreg.HKEY_CURRENT_USER, r"Software\Classes\deadliner\shell\open\command") as key:
            winreg.SetValue(key, "", winreg.REG_SZ, f'"{py_cmd}" "{script_path}" "%1"')
        print(f"[OK] Protocolo deadliner:// registado no Windows ({script_path}).")
        return

    bin_dir = Path.home() / ".local" / "bin"
    apps_dir = Path.home() / ".local" / "share" / "applications"
    bin_dir.mkdir(parents=True, exist_ok=True)
    apps_dir.mkdir(parents=True, exist_ok=True)

    script_path = bin_dir / "ai-center-deadliner-handler.py"
    atomic_write_text(script_path, handler_code)
    script_path.chmod(stat.S_IRWXU)

    exec_cmd = f"{desktop_quote(sys.executable)} {desktop_quote(str(script_path))} %u"
    desktop_path = apps_dir / "deadliner-uri.desktop"
    desktop_content = (
        "[Desktop Entry]\n"
        "Type=Application\n"
        "Name=Deadliner URI Handler\n"
        f"Exec={exec_cmd}\n"
        "Terminal=false\n"
        "NoDisplay=true\n"
        "MimeType=x-scheme-handler/deadliner;\n"
    )
    atomic_write_text(desktop_path, desktop_content)

    subprocess.run(
        ["xdg-mime", "default", "deadliner-uri.desktop", "x-scheme-handler/deadliner"],
        check=False,
    )
    subprocess.run(["update-desktop-database", str(apps_dir)], check=False)

    print(f"[OK] Handler instalado em: {script_path} (chmod 700)")
    print(f"[OK] Desktop entry registado em: {desktop_path}")
    print("[OK] Logs em ~/.local/state/ai-center/deadliner.log · testa com: xdg-open deadliner://open")


def run_git(git_args: list[str], check: bool = True) -> subprocess.CompletedProcess:
    return subprocess.run(
        ["git", *git_args],
        cwd=str(ROOT_DIR),
        text=True,
        capture_output=True,
        check=check,
    )


def resolve_model_logo_icon(model: dict, root_dir: Path) -> str:
    logos_dir = root_dir / "assets" / "logos"
    raw_logo = str(model.get("logo") or "").strip()
    if raw_logo:
        cand = (root_dir / raw_logo).resolve()
        if cand.is_file():
            return str(cand)

    mid = str(model.get("id") or "").lower().strip()
    if mid:
        cand = (logos_dir / f"{mid}.png").resolve()
        if cand.is_file():
            return str(cand)

    text = f"{model.get('provider', '')} {model.get('name', '')}".lower()
    mapping = [
        (("gemini", "google", "neon", "hydrogen", "carbon"), "gemini.png"),
        (("claude", "anthropic", "opus", "sonnet", "haiku"), "claude.png"),
        (("gpt", "openai", "chatgpt"), "chatgpt.png"),
        (("deepseek",), "deepseek.png"),
        (("grok", "xai"), "grok.png"),
    ]
    for keywords, filename in mapping:
        if any(k in text for k in keywords):
            cand = (logos_dir / filename).resolve()
            if cand.is_file():
                return str(cand)

    return "folder-blue"


def write_kde_directory_icon(folder: Path, icon_value: str) -> str:
    dot_dir = folder / ".directory"
    content = f"[Desktop Entry]\nIcon={icon_value}\n"
    return atomic_write_text(dot_dir, content)


def safe_move_contents(src_dir: Path, dst_dir: Path) -> int:
    moved = 0
    dst_dir.mkdir(parents=True, exist_ok=True)
    for item in sorted(src_dir.iterdir()):
        if item.name == ".directory":
            continue
        dest = dst_dir / item.name
        if dest.exists():
            stem = dest.stem
            suffix = dest.suffix
            idx = 1
            while dest.exists():
                dest = dst_dir / f"{stem}_migrado{idx}{suffix}"
                idx += 1
        shutil.move(str(item), str(dest))
        moved += 1
    return moved


def migrate_legacy_challenge_dir(ch_dir: Path, models: list[dict]) -> tuple[int, int]:
    legacy_model_map = {
        "neon": "Gemini 4 Neon",
        "gemini 4 neon": "Gemini 4 Neon",
        "hydrogen": "Gemini 4 Hydrogen",
        "gemini 4 hydrogen": "Gemini 4 Hydrogen",
        "carbon": "Gemini 4 Carbon",
        "gemini 4 carbon": "Gemini 4 Carbon",
        "gemini 3.8 flash": "Gemini 3.8 Flash",
        "sonnet 5.5": "Claude Sonnet 5.5",
        "claude sonnet 5.5": "Claude Sonnet 5.5",
        "opus 5.5": "Claude Opus 5.5",
        "claude opus 5.5": "Claude Opus 5.5",
        "haiku 5.5": "Claude Haiku 5.5",
        "claude haiku 5.5": "Claude Haiku 5.5",
    }
    for m in models:
        m_name = str(m.get("name") or "").strip()
        if m_name:
            legacy_model_map[m_name.lower()] = m_name

    effort_suffix_map = [
        ("extra high", "Extra High"),
        ("extra alto", "Extra High"),
        ("extra-high", "Extra High"),
        ("high", "High"),
        ("alto", "High"),
        ("medium", "Medium"),
        ("médio", "Medium"),
        ("medio", "Medium"),
        ("low", "Low"),
        ("baixo", "Low"),
    ]

    migrated_files = 0
    cleaned_dirs = 0
    for entry in sorted(ch_dir.iterdir()):
        if not entry.is_dir():
            continue
        low_name = entry.name.lower().strip()
        matched_target = None
        for suf, target_effort in effort_suffix_map:
            token = f" {suf}"
            if low_name.endswith(token):
                prefix = low_name[: -len(token)].strip()
                if prefix in legacy_model_map:
                    matched_target = (legacy_model_map[prefix], target_effort)
                    break
        if not matched_target:
            continue

        new_model_name, target_effort = matched_target
        dst_effort_dir = ch_dir / new_model_name / target_effort
        moved = safe_move_contents(entry, dst_effort_dir)
        migrated_files += moved
        if moved:
            print(f"  [migrado   ] {entry.name}/ -> {new_model_name}/{target_effort}/ ({moved} item(s))")

        # Remove old folder only if empty (or only containing an old .directory)
        rem = [p for p in entry.iterdir() if p.name != ".directory"]
        if not rem:
            old_dot = entry / ".directory"
            old_dot.unlink(missing_ok=True)
            entry.rmdir()
            cleaned_dirs += 1
            print(f"  [removido  ] {entry.name}/ (vazia após migração)")

    return migrated_files, cleaned_dirs


def sync_desafios_structure(root_dir: Path) -> None:
    lab_path = root_dir / "data" / "ailab.json"
    if not lab_path.exists():
        sys.exit(f"[ERRO] Ficheiro não encontrado: {lab_path}")
    lab = json.loads(lab_path.read_text(encoding="utf-8"))
    models = lab.get("models", [])
    challenges = lab.get("challenges", [])
    efforts = [str(e.get("label") or "").strip() for e in lab.get("effortLevels", []) if str(e.get("label") or "").strip()]
    if not efforts:
        efforts = ["Low", "Medium", "High", "Extra High"]

    desafios_root = root_dir / "Desafios"
    desafios_root.mkdir(parents=True, exist_ok=True)

    created_dirs = 0
    copied_files = 0
    icons_written = 0
    total_migrated = 0
    total_cleaned = 0

    for ch in challenges:
        ch_code = str(ch.get("code") or ch.get("id") or "Desafio").strip()
        ch_dir = desafios_root / ch_code
        if not ch_dir.exists():
            ch_dir.mkdir(parents=True, exist_ok=True)
            created_dirs += 1
            print(f"  [criado    ] Desafios/{ch_code}/")

        mig_f, cln_d = migrate_legacy_challenge_dir(ch_dir, models)
        total_migrated += mig_f
        total_cleaned += cln_d

        att = ch.get("attachment")
        if isinstance(att, dict) and att.get("path") and att.get("filename"):
            src = (root_dir / str(att["path"])).resolve()
            dst = ch_dir / str(att["filename"])
            if src.exists() and (not dst.exists() or dst.stat().st_size != src.stat().st_size):
                shutil.copy2(src, dst)
                copied_files += 1
                print(f"  [copiado   ] Desafios/{ch_code}/{dst.name}")
            # Para Desafio 4, mantém _Anexos_Prompt/ 100% sincronizado com o kit atual (remove fotos antigas)
            if ch.get("id") == "d4-ltdia-tutorial" and src.exists() and src.suffix.lower() == ".zip":
                ref_dir = ch_dir / "_Anexos_Prompt"
                needs_sync = not ref_dir.is_dir() or (ref_dir / "screenshots").exists()
                with zipfile.ZipFile(src, "r") as zf:
                    if not needs_sync:
                        for info in zf.infolist():
                            if info.is_dir():
                                continue
                            target_f = (ref_dir / info.filename).resolve()
                            if not target_f.is_file() or target_f.stat().st_size != info.file_size:
                                needs_sync = True
                                break
                    if needs_sync:
                        stale_shots = ref_dir / "screenshots"
                        if stale_shots.exists():
                            shutil.rmtree(stale_shots, ignore_errors=True)
                        ref_dir.mkdir(parents=True, exist_ok=True)
                        safe_extract_zip(zf, ref_dir)
                        copied_files += 1
                        print(f"  [extraído  ] Desafios/{ch_code}/_Anexos_Prompt/ (3 ficheiros frontend + guia prontos a anexar)")

        for m in models:
            m_name = str(m.get("name") or "").strip()
            if not m_name:
                continue
            safe_model = re.sub(r'[\\/:*?"<>|]+', "", m_name).strip()
            m_dir = ch_dir / safe_model
            if not m_dir.exists():
                m_dir.mkdir(parents=True, exist_ok=True)
                created_dirs += 1
                print(f"  [criado    ] Desafios/{ch_code}/{safe_model}/")

            icon_val = resolve_model_logo_icon(m, root_dir)
            icon_status = write_kde_directory_icon(m_dir, icon_val)
            if icon_status != "inalterado":
                icons_written += 1

            for eff in efforts:
                safe_eff = re.sub(r'[\\/:*?"<>|]+', "", eff).strip()
                eff_dir = m_dir / safe_eff
                if not eff_dir.exists():
                    eff_dir.mkdir(parents=True, exist_ok=True)
                    created_dirs += 1

    print(
        f"[OK] Desafios sincronizados em {desafios_root}: "
        f"{created_dirs} pasta(s) nova(s), {icons_written} ícone(s) .directory atualizado(s), "
        f"{total_migrated} item(s) migrado(s), {total_cleaned} pasta(s) antiga(s) limpa(s), "
        f"{copied_files} anexo(s) copiado(s)."
    )


def cmd_sync_desafios(_args: argparse.Namespace) -> None:
    sync_desafios_structure(ROOT_DIR)


def cmd_install_aicenter_uri(_args: argparse.Namespace) -> None:
    handler_code = AICENTER_URI_HANDLER_TEMPLATE.replace("__AI_CENTER_DIR__", repr(str(ROOT_DIR)))

    if platform.system() == "Windows":
        install_dir = Path(os.environ.get("LOCALAPPDATA", str(Path.home()))) / "AI-Center"
        install_dir.mkdir(parents=True, exist_ok=True)
        script_path = install_dir / "aicenter_uri_handler.py"
        atomic_write_text(script_path, handler_code)

        import winreg  # type: ignore

        pythonw = Path(sys.executable).with_name("pythonw.exe")
        py_cmd = str(pythonw if pythonw.exists() else Path(sys.executable))
        with winreg.CreateKey(winreg.HKEY_CURRENT_USER, r"Software\Classes\aicenter") as key:
            winreg.SetValue(key, "", winreg.REG_SZ, "URL:AI Center Protocol")
            winreg.SetValueEx(key, "URL Protocol", 0, winreg.REG_SZ, "")
        with winreg.CreateKey(winreg.HKEY_CURRENT_USER, r"Software\Classes\aicenter\shell\open\command") as key:
            winreg.SetValue(key, "", winreg.REG_SZ, f'"{py_cmd}" "{script_path}" "%1"')
        print(f"[OK] Protocolo aicenter:// registado no Windows ({script_path}).")
        return

    bin_dir = Path.home() / ".local" / "bin"
    apps_dir = Path.home() / ".local" / "share" / "applications"
    bin_dir.mkdir(parents=True, exist_ok=True)
    apps_dir.mkdir(parents=True, exist_ok=True)

    script_path = bin_dir / "ai-center-uri-handler.py"
    atomic_write_text(script_path, handler_code)
    script_path.chmod(stat.S_IRWXU)

    exec_cmd = f"{desktop_quote(sys.executable)} {desktop_quote(str(script_path))} %u"
    desktop_path = apps_dir / "aicenter-uri.desktop"
    desktop_content = (
        "[Desktop Entry]\n"
        "Type=Application\n"
        "Name=AI Center URI Handler\n"
        f"Exec={exec_cmd}\n"
        "Terminal=false\n"
        "NoDisplay=true\n"
        "MimeType=x-scheme-handler/aicenter;\n"
    )
    atomic_write_text(desktop_path, desktop_content)

    subprocess.run(
        ["xdg-mime", "default", "aicenter-uri.desktop", "x-scheme-handler/aicenter"],
        check=False,
    )
    subprocess.run(["update-desktop-database", str(apps_dir)], check=False)

    print(f"[OK] Protocolo aicenter:// registado em {desktop_path} (handler: {script_path}).")


BRIDGE_SERVICE_NAME = "ai-center-bridge.service"


def cmd_tailscale_setup(args: argparse.Namespace) -> None:
    port = int(getattr(args, "port", 8090) or 8090)
    ts_bin = shutil.which("tailscale")
    if not ts_bin:
        sys.exit("[ERRO] tailscale não encontrado. Instala com: paru -S tailscale && sudo systemctl enable --now tailscaled")

    r_st = subprocess.run([ts_bin, "status", "--json"], capture_output=True, text=True, check=False)
    if r_st.returncode != 0:
        sys.exit(f"[ERRO] Tailscale não está ativo ou autenticado. Corre: sudo tailscale up\n{r_st.stderr.strip()}")

    try:
        st_data = json.loads(r_st.stdout)
    except Exception as exc:
        sys.exit(f"[ERRO] Não foi possível ler tailscale status --json: {exc}")

    dns_name = str((st_data.get("Self") or {}).get("DNSName") or "").strip().rstrip(".")
    if not dns_name:
        sys.exit("[ERRO] DNSName (MagicDNS) não encontrado. Ativa MagicDNS + HTTPS Certificates no painel web do Tailscale.")

    target_url = f"http://127.0.0.1:{port}"
    print(f"[1/2] A configurar tailscale serve --bg {target_url} ...")
    r_srv = subprocess.run([ts_bin, "serve", "--bg", target_url], check=False)
    if r_srv.returncode != 0:
        err_txt = (r_srv.stderr or r_srv.stdout or "").strip()
        print(f"[AVISO] tailscale serve devolveu erro (pode precisar de permissões ou ativar HTTPS no painel Tailscale):\n  {err_txt}")
        print(f"        Tenta correr manualmente: sudo tailscale serve --bg {target_url}")
    else:
        print(f"[2/2] Tailscale HTTPS ativo!")

    https_url = f"https://{dns_name}/"
    print(f"\n[PRONTO] Abre este endereço privado no telemóvel (com a app Tailscale ligada):")
    print(f"         {https_url}")
    print('         No Chrome Android: menu ⋮ -> "Adicionar ao ecrã principal" / "Instalar aplicação" para instalar como PWA!')


def cmd_install_bridge(args: argparse.Namespace) -> None:
    port = int(getattr(args, "port", 8090) or 8090)
    if platform.system() != "Linux":
        print("[INFO] O serviço systemd --user só existe em Linux.")
        print(f"       No Windows, podes arrancar a ponte com: pythonw manage.py serve --port {port} --no-open")
        return

    unit_dir = Path.home() / ".config" / "systemd" / "user"
    unit_dir.mkdir(parents=True, exist_ok=True)
    unit_path = unit_dir / BRIDGE_SERVICE_NAME

    py_exec = desktop_quote(sys.executable)
    manage_exec = desktop_quote(str((ROOT_DIR / "manage.py").resolve()))
    unit_content = (
        "[Unit]\n"
        "Description=AI Center Local Bridge (GitHub Pages <-> Desafios)\n"
        "After=default.target\n\n"
        "[Service]\n"
        "Type=simple\n"
        f"WorkingDirectory={str(ROOT_DIR.resolve())}\n"
        f"ExecStart={py_exec} {manage_exec} serve --port {port} --no-open --strict-port\n"
        "Restart=on-failure\n"
        "RestartSec=3\n\n"
        "[Install]\n"
        "WantedBy=default.target\n"
    )
    atomic_write_text(unit_path, unit_content)
    print(f"[OK] Serviço systemd criado em: {unit_path}")

    if not shutil.which("systemctl"):
        print("[AVISO] systemctl não encontrado neste ambiente. Arranca manualmente com: python3 manage.py serve --no-open")
        return

    subprocess.run(["systemctl", "--user", "daemon-reload"], check=False)
    res = subprocess.run(
        ["systemctl", "--user", "enable", "--now", BRIDGE_SERVICE_NAME],
        capture_output=True,
        text=True,
        check=False,
    )
    res_restart = subprocess.run(
        ["systemctl", "--user", "restart", BRIDGE_SERVICE_NAME],
        capture_output=True,
        text=True,
        check=False,
    )
    if res.returncode == 0 and res_restart.returncode == 0:
        print(f"[OK] Ponte Local ativa em background em http://127.0.0.1:{port} (arranca automaticamente com o CachyOS).")
        print("     O teu site em https://gabri3lazevedo.github.io/ai-center/ liga-se agora automaticamente!")
    else:
        err_msg = (res_restart.stderr or res.stderr or "").strip()
        print(f"[AVISO] Serviço criado, mas não arrancou agora: {err_msg or 'porta 8090 possivelmente ocupada'}")
        print("        Se tens outro 'python3 manage.py serve' aberto no terminal, fecha-o e corre:")
        print(f"        systemctl --user restart {BRIDGE_SERVICE_NAME}")


def cmd_uninstall_bridge(_args: argparse.Namespace) -> None:
    if platform.system() != "Linux":
        print("[INFO] Nenhum serviço systemd instalado fora de Linux.")
        return
    unit_path = Path.home() / ".config" / "systemd" / "user" / BRIDGE_SERVICE_NAME
    if shutil.which("systemctl"):
        subprocess.run(["systemctl", "--user", "disable", "--now", BRIDGE_SERVICE_NAME], check=False)
    unit_path.unlink(missing_ok=True)
    if shutil.which("systemctl"):
        subprocess.run(["systemctl", "--user", "daemon-reload"], check=False)
    print(f"[OK] Serviço {BRIDGE_SERVICE_NAME} removido.")


def cmd_deploy(args: argparse.Namespace) -> None:
    errors, _warnings, _summary = validate_all_configs()
    if errors:
        print("[ERRO] Deploy cancelado. Corrige primeiro os erros de validação:")
        for err in errors:
            print(f"  - {err}")
        sys.exit(1)

    if chat_os is not None:
        priv = chat_os.audit_privacy(ROOT_DIR)
        for warn in priv.get("warnings", []):
            print(f"[AVISO] Privacidade: {warn}")
        if not priv.get("ok"):
            print("[ERRO] Deploy cancelado pela auditoria de privacidade:")
            for iss in priv.get("issues", []):
                print(f"  - {iss}")
            sys.exit(1)

    if not (ROOT_DIR / ".git").exists():
        sys.exit("[ERRO] Esta pasta ainda não é um repositório Git. Inicializa primeiro o Git/GitHub.")

    branch = run_git(["rev-parse", "--abbrev-ref", "HEAD"], check=False).stdout.strip()
    if not branch or branch == "HEAD":
        sys.exit("[ERRO] HEAD solto (detached HEAD). Muda para um branch (ex.: git checkout main) antes de publicar.")

    remotes = run_git(["remote"], check=False).stdout.split()
    if "origin" not in remotes:
        sys.exit("[ERRO] Remote origin não configurado. Adiciona o repositório GitHub primeiro.")

    stage_targets = [p for p in DEPLOY_PATHS if (ROOT_DIR / p).exists()]
    if not stage_targets:
        sys.exit("[ERRO] Nenhum ficheiro do projeto encontrado para publicar.")

    run_git(["add", "--all", "--", *stage_targets])
    status = run_git(["diff", "--cached", "--name-only"]).stdout.strip()
    if status:
        res_commit = run_git(["commit", "-m", args.message], check=False)
        if res_commit.returncode != 0:
            sys.exit(f"[ERRO] Falha no git commit:\n{res_commit.stderr.strip()}")
        print(f"[OK] Commit criado em {branch}: {args.message}")
    else:
        print("[INFO] Sem alterações nos ficheiros do projeto; a sincronizar push...")

    res_push = run_git(["push", "-u", "origin", branch], check=False)
    if res_push.returncode != 0:
        sys.exit(f"[ERRO] Falha no git push:\n{res_push.stderr.strip()}")
    print(f"[OK] Push concluído para origin/{branch}. O GitHub Pages atualizará dentro de 1–2 minutos.")


# === CHAT_OS_V50_CLI_START ===
def cmd_chat_status(_args: argparse.Namespace) -> None:
    if chat_os is None:
        sys.exit("[ERRO] Módulo chat_os.py não encontrado.")
    health = chat_os.get_health(include_ollama=True)
    folders = chat_os.list_folders()
    print(f"=== AI Center v{health['version']} 'All The Chats' ===")
    print(f"  DB SQLite : {health['dbPath']}")
    print(f"  Schema    : v{health['schemaVersion']} | FTS5: {'OK' if health['fts5Ready'] else 'ERRO'}")
    print(f"  Token     : {chat_os.get_token_path()} ({'presente' if health['tokenConfigured'] else 'em falta'})")
    print(f"  Radar JS  : {chat_os.get_radar_script_path()} ({'pronto' if health['radarScriptPresent'] else 'por gerar'})")
    st = health["stats"]
    print(
        f"  Registos  : {st['threads']} chats ({st['pinnedThreads']} afixados/ativos, {st['renewedThreads']} renovados) "
        f"| {st['turns']} turnos | {st['checkpoints']} checkpoints | {st.get('embeddings', 0)} vetores"
    )
    ol = health.get("ollama", {})
    print(
        f"  Ollama    : {'ativo' if ol.get('reachable') else 'inativo'} "
        f"(chat={ol.get('chatModel') or '—'} | embed={ol.get('embedModel') or '—'} | threads={ol.get('numThread') or 'auto'})"
    )
    print("  Pastas    :")
    for f in folders:
        print(f"    - {f['id']:12s} | {f['name']:15s} | {f['count']} chat(s)")


def cmd_chat_backup(_args: argparse.Namespace) -> None:
    if chat_os is None:
        sys.exit("[ERRO] Módulo chat_os.py não encontrado.")
    res = chat_os.export_private_backup()
    print(f"[OK] Backup privado guardado em: {res['path']} ({res['bytes']} bytes; {res['threads']} chats, {res['turns']} turnos).")


def cmd_chat_restore(args: argparse.Namespace) -> None:
    if chat_os is None:
        sys.exit("[ERRO] Módulo chat_os.py não encontrado.")
    raw_path = str(getattr(args, "file", "") or "").strip()
    if not raw_path or getattr(args, "latest", False):
        backups = chat_os.list_private_backups()
        if not backups:
            sys.exit("[ERRO] Nenhum backup privado encontrado em ~/.local/share/ai-center/backups/.")
        if not raw_path and not getattr(args, "latest", False):
            print("=== Backups privados disponíveis ===")
            for b in backups:
                print(f"  - {b['name']} ({b['bytes']} bytes · {b['modifiedAt']})")
            print("\nUsa: python3 manage.py chat-restore --latest [--replace]")
            return
        target_path = Path(backups[0]["path"])
    else:
        target_path = Path(raw_path).expanduser().resolve()
    replace = bool(getattr(args, "replace", False))
    if replace:
        safety = chat_os.export_private_backup()
        print(f"[INFO] Snapshot de segurança criado antes de substituir: {safety['path']}")
    res = chat_os.import_private_backup(target_path, replace=replace)
    mode_lbl = "substituído" if replace else "fundido"
    print(
        f"[OK] Backup {mode_lbl} com sucesso a partir de {res['source']}: "
        f"{res['folders']} pastas, {res['threads']} chats, +{res['turns']} turnos, +{res['checkpoints']} checkpoints (FTS5 reconstruído)."
    )


def cmd_chat_radar(args: argparse.Namespace) -> None:
    if chat_os is None:
        sys.exit("[ERRO] Módulo chat_os.py não encontrado.")
    port = int(getattr(args, "port", 8090) or 8090)
    rpath, _js = chat_os.generate_radar_userscript(port=port)
    token = chat_os.get_or_create_bridge_token()
    print(f"[OK] Userscript Radar gerado em: {rpath} (chmod 600, fora do OneDrive/Git)")

    if getattr(args, "no_open", False):
        print("[INFO] --no-open ativo. Para instalar no Violentmonkey, corre sem --no-open ou importa o ficheiro acima.")
        return

    bridge_up = False
    try:
        with socket.create_connection(("127.0.0.1", port), timeout=0.4):
            bridge_up = True
    except OSError:
        bridge_up = False

    if not bridge_up:
        print(f"[AVISO] A ponte local não está ativa na porta {port}.")
        print("        Arranca-a com: systemctl --user restart ai-center-bridge.service")
        print(f"        Ou importa manualmente no Violentmonkey o ficheiro: {rpath}")
        return

    try:
        req = urllib.request.Request(
            f"http://127.0.0.1:{port}/api/chats/radar/issue-code",
            data=b"{}",
            headers={
                "Content-Type": "application/json",
                "X-AI-Center-Token": token,
                "X-AI-Center-Action": "chats-api",
            },
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=2.5) as resp:
            payload = json.loads(resp.read().decode("utf-8", errors="replace"))
        code = str(payload.get("code") or "").strip()
        if not code:
            raise RuntimeError("Resposta sem código one-time.")
    except Exception as exc:
        print(f"[AVISO] Não foi possível emitir código one-time na ponte ({exc}).")
        print(f"        Importa manualmente no Violentmonkey o ficheiro local: {rpath}")
        return

    install_url = f"http://127.0.0.1:{port}/api/chats/radar.user.js?code={urllib.parse.quote(code, safe='')}"
    print("[OK] A abrir URL local com código one-time (60s) para instalação no Violentmonkey...")
    webbrowser.open(install_url)
    print("     (No Violentmonkey, clica em 'Confirm installation' / 'Confirmar instalação' e recarrega o Gemini Web.)")


def cmd_chat_index(args: argparse.Namespace) -> None:
    if chat_os is None:
        sys.exit("[ERRO] Módulo chat_os.py não encontrado.")
    res = chat_os.index_all_embeddings_ollama({"force": bool(getattr(args, "force", False))})
    print(
        f"[OK] Embeddings Ollama ({res['model']}, dim={res['dim']}): "
        f"+{res['indexed']} indexados, {res['skipped']} em cache, {res['failed']} falhas (total {res['total']})."
    )
    for err in res.get("errors", []):
        print("  [AVISO]", err)


def cmd_chat_summarize(args: argparse.Namespace) -> None:
    if chat_os is None:
        sys.exit("[ERRO] Módulo chat_os.py não encontrado.")
    cid = getattr(args, "chat_id", "")
    cp = bool(getattr(args, "checkpoint", False))
    print(f"[...] A gerar Ficha Viva local via Ollama para {cid}...")
    res = chat_os.summarize_chat_ollama({"chat_id": cid, "also_checkpoint": cp, "queue_boot": False})
    th = res["thread"]
    print(f"[OK] {th['title']} ({res['model']}, embed={res['embedStatus']})")
    print(f"  Objetivo : {th['summary']}")
    print(f"  Estado   : {th['current_state']}")
    print(f"  Tags     : {', '.join(th['tags'])}")
    if res.get("checkpoint_id"):
        print(f"  Checkpoint #{res['checkpoint_id']} guardado.")

def _load_bridge_ollama_dropin_env() -> None:
    if platform.system() != "Linux":
        return
    conf = Path.home() / ".config" / "systemd" / "user" / "ai-center-bridge.service.d" / "ollama.conf"
    if not conf.is_file():
        return
    try:
        for ln in conf.read_text(encoding="utf-8", errors="ignore").splitlines():
            m = re.match(r"^\s*Environment\s*=\s*([A-Z0-9_]+)=(.+?)\s*$", ln)
            if m and m.group(1) not in os.environ:
                os.environ[m.group(1)] = m.group(2).strip().strip('"')
    except Exception:
        pass


def cmd_chat_resummarize_all(args: argparse.Namespace) -> None:
    if chat_os is None:
        sys.exit("[ERRO] Módulo chat_os.py não encontrado.")
    _load_bridge_ollama_dropin_env()
    only_missing = bool(getattr(args, "only_missing", False))
    only_contaminated = bool(getattr(args, "only_contaminated", False))
    targets = chat_os.list_chats_for_resummarize(
        only_missing=only_missing, only_contaminated=only_contaminated
    )
    if not targets:
        print("[OK] Nenhum chat elegível para resumir.")
        return
    ol = chat_os._check_ollama_quick()
    print(f"=== A regenerar Fichas Vivas (Ollama · {ol.get('chatModel') or '?'} · {ol.get('numThread') or '?'} threads) para {len(targets)} chat(s) ===")
    ok_cnt = 0
    for idx, t in enumerate(targets, start=1):
        print(f"  [{idx}/{len(targets)}] {t['title']} ({t['turns_count']}t)…", flush=True)
        try:
            res = chat_os.summarize_chat_ollama({"chat_id": t["id"], "also_checkpoint": False, "queue_boot": False, "skip_embed": True})
            th = res["thread"]
            print(f"      -> {res['elapsedSec']}s | {th['summary'][:110]}")
            ok_cnt += 1
        except Exception as exc:
            print(f"      [ERRO] {exc}")
    print(f"[OK] Resumos concluídos: {ok_cnt}/{len(targets)}. A atualizar embeddings no Ollama (1 passo)…", flush=True)
    try:
        emb = chat_os.index_all_embeddings_ollama({"force": False})
        print(f"[OK] Vetores atualizados ({emb['model']}): +{emb['indexed']} indexados, {emb['skipped']} em cache.")
    except Exception as exc:
        print(f"[AVISO] Embeddings não atualizados: {exc}")

def cmd_chat_audit(_args: argparse.Namespace) -> None:
    if chat_os is None:
        sys.exit("[ERRO] Módulo chat_os.py não encontrado.")
    from pathlib import Path as _AuditPath
    res = chat_os.audit_privacy(_AuditPath(__file__).resolve().parent)
    print(f"=== Auditoria de Privacidade & Integridade AI Center v{res['version']} ===")
    print(f"  Projeto   : {res['projectDir']}")
    print(f"  DB SQLite : {res['dbPath']} (fora do repo)")
    print(f"  Token     : {res['tokenPath']} (fora do repo)")
    print(f"  Radar JS  : {res['radarPath']} (fora do repo)")
    for w in res["warnings"]:
        print(f"  [AVISO]   {w}")
    for iss in res["issues"]:
        print(f"  [ERRO]    {iss}")
    if not res["ok"]:
        sys.exit("[FALHA] Auditoria de privacidade detetou problemas — corrige antes de fazer deploy!")
    print("[OK] Auditoria de privacidade 100% limpa — seguro para deploy no GitHub Pages.")
# === CHAT_OS_V50_CLI_END ===
def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="CLI local de gestão do AI Center (v8.3)")
    sub = parser.add_subparsers(dest="command", required=True)

    p_serve = sub.add_parser("serve", help="Inicia servidor HTTP local seguro (porta padrão 8090)")
    p_serve.add_argument("--port", type=int, default=8090, help="Porta inicial (default: 8090)")
    p_serve.add_argument("--no-open", action="store_true", help="Não abrir browser automaticamente")
    p_serve.add_argument("--strict-port", action="store_true", help="Falhar se a porta estiver ocupada (usado pelo serviço bridge)")
    p_serve.set_defaults(func=cmd_serve)

    p_val = sub.add_parser("validate", help="Valida integridade, esquemas e referências de data/catalog.json")
    p_val.set_defaults(func=cmd_validate)

    p_list = sub.add_parser("list", help="Lista ferramentas, workspaces e prompts configurados")
    p_list.set_defaults(func=cmd_list)

    p_add = sub.add_parser("add-tool", help="Adiciona uma ferramenta ao data/catalog.json")
    p_add.add_argument("--id", default="", help="ID único (opcional, gerado do nome)")
    p_add.add_argument("--name", required=True, help="Nome visível")
    p_add.add_argument("--url", required=True, help="URL completo (https://...)")
    p_add.add_argument("--protocol-url", default="", help="Protocolo local opcional (ex.: vscode://)")
    p_add.add_argument("--category", default="llm", help="ID da categoria")
    p_add.add_argument("--description", default="", help="Descrição curta")
    p_add.add_argument("--color", default="#38bdf8", help="Cor hexadecimal")
    p_add.add_argument("--banner-bg", default="#f4f6fb", help="Cor de fundo Hero hexadecimal")
    p_add.add_argument("--tags", default="", help="Tags separadas por vírgula")
    p_add.add_argument("--pinned", action="store_true", help="Fixar no topo")
    p_add.set_defaults(func=cmd_add_tool)

    p_rem = sub.add_parser("remove-tool", help="Remove uma ferramenta pelo ID")
    p_rem.add_argument("--id", required=True, help="ID da ferramenta a remover")
    p_rem.set_defaults(func=cmd_remove_tool)

    p_logo = sub.add_parser("set-logo", help="Aplica uma imagem como logotipo principal sem destruir multi-ícones")
    p_logo.add_argument("image", help="Caminho para o ficheiro do logotipo")
    p_logo.set_defaults(func=cmd_set_logo)

    p_tlogo = sub.add_parser("set-tool-logo", help="Define e normaliza (256x256 RGBA) o logotipo de uma ferramenta")
    p_tlogo.add_argument("tool_id", help="ID da ferramenta (ex.: vscode, ltdia-hub, deadliner)")
    p_tlogo.add_argument("image", help="Caminho para o ficheiro de imagem")
    p_tlogo.set_defaults(func=cmd_set_tool_logo)

    p_dl = sub.add_parser("install-deadliner-uri", help="Regista protocolo local deadliner:// no SO")
    p_dl.set_defaults(func=cmd_install_deadliner_uri)

    p_uri = sub.add_parser("install-aicenter-uri", help="Regista protocolo local aicenter:// no SO para abrir Desafios/")
    p_uri.set_defaults(func=cmd_install_aicenter_uri)

    p_br = sub.add_parser("install-bridge", help="Instala serviço silencioso systemd --user para ligar GitHub Pages às pastas locais")
    p_br.add_argument("--port", type=int, default=8090, help="Porta fixa da ponte (default: 8090)")
    p_br.set_defaults(func=cmd_install_bridge)

    p_ubr = sub.add_parser("uninstall-bridge", help="Remove o serviço silencioso da Ponte Local")
    p_ubr.set_defaults(func=cmd_uninstall_bridge)

    p_ts = sub.add_parser("tailscale-setup", help="Expõe o AI Center em HTTPS privado via tailscale serve para o telemóvel")
    p_ts.add_argument("--port", type=int, default=8090, help="Porta da ponte local (default: 8090)")
    p_ts.set_defaults(func=cmd_tailscale_setup)

    p_sd = sub.add_parser("sync-desafios", help="Organiza Desafios/<Desafio X>/<Modelo>/{Low,Medium,High,Extra High} com ícones .directory")
    p_sd.set_defaults(func=cmd_sync_desafios)

    p_dep = sub.add_parser("deploy", help="Valida, faz commit seletivo e push para GitHub Pages")
    p_dep.add_argument("-m", "--message", default="Update AI Center", help="Mensagem de commit")
    p_dep.set_defaults(func=cmd_deploy)

    # === CHAT_OS_V50_PARSER_START ===
    p_cs = sub.add_parser("chat-status", help="Mostra estado da base de dados local All The Chats")
    p_cs.set_defaults(func=cmd_chat_status)

    p_cb = sub.add_parser("chat-backup", help="Exporta backup privado atómico em JSON (fora do OneDrive/Git)")
    p_cb.set_defaults(func=cmd_chat_backup)

    p_cre = sub.add_parser("chat-restore", help="Lista ou restaura um backup privado JSON (reconstrói o índice FTS5)")
    p_cre.add_argument("file", nargs="?", default="", help="Caminho para o ficheiro chat_os_backup_*.json")
    p_cre.add_argument("--latest", action="store_true", help="Restaurar automaticamente o backup mais recente")
    p_cre.add_argument("--replace", action="store_true", help="Substituir integralmente a BD atual (cria snapshot de segurança antes)")
    p_cre.set_defaults(func=cmd_chat_restore)

    p_cr = sub.add_parser("chat-radar", help="Gera o userscript Radar autenticado e abre no Chrome para instalar no Violentmonkey")
    p_cr.add_argument("--port", type=int, default=8090, help="Porta da ponte local (default: 8090)")
    p_cr.add_argument("--no-open", action="store_true", help="Apenas gerar o ficheiro sem abrir o browser")
    p_cr.set_defaults(func=cmd_chat_radar)

    p_ci = sub.add_parser("chat-index", help="Indexa vetores semânticos de todos os chats via Ollama (nomic-embed-text)")
    p_ci.add_argument("--force", action="store_true", help="Recalcular todos os embeddings mesmo sem alterações")
    p_ci.set_defaults(func=cmd_chat_index)

    p_cm = sub.add_parser("chat-summarize", help="Gera Ficha Viva local (Ollama) para um chat_id")
    p_cm.add_argument("chat_id", help="ID do chat (ex.: gemini:e379d335120ec588 ou apenas o ID externo)")
    p_cm.add_argument("--checkpoint", action="store_true", help="Guardar também Checkpoint + Prompt de Arranque offline")
    p_cm.set_defaults(func=cmd_chat_summarize)

    p_cra = sub.add_parser("chat-resummarize-all", help="Regenera Fichas Vivas globais (Ollama v5.3) de todos os chats com turnos")
    p_cra.add_argument("--only-missing", action="store_true", help="Resumir apenas chats que ainda não têm Ficha Viva")
    p_cra.add_argument("--only-contaminated", action="store_true", help="Re-resumir apenas chats com resumos vazios, robóticos ou contaminados")
    p_cra.set_defaults(func=cmd_chat_resummarize_all)

    p_ca = sub.add_parser("chat-audit", help="Audita privacidade, .gitignore e isolamento antes do deploy no GitHub Pages")
    p_ca.set_defaults(func=cmd_chat_audit)
    # === CHAT_OS_V50_PARSER_END ===
    return parser


def main() -> None:
    parser = build_parser()
    args = parser.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
