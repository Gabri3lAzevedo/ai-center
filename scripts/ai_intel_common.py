#!/usr/bin/env python3
"""
AI Center v7.15 — Utilitários Partilhados do Backend AI Intel (scripts/ai_intel_common.py)
100% biblioteca padrão Python 3: escrita atómica, HTTP seguro, normalização de modelos e datas.
"""

from __future__ import annotations

import gzip
import json
import os
import re
import tempfile
import urllib.error
import urllib.request
import zlib
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

USER_AGENT = "AICenterIntelBot/1.0 (+https://github.com/Gabri3lAzevedo/ai-center; Python-urllib)"
ROOT_DIR = Path(__file__).resolve().parent.parent
DEFAULT_REGISTRY_PATH = ROOT_DIR / "data" / "model_registry.json"

EFFORT_PAREN_RE = re.compile(
    r"\s*\(\s*(extra\s*high|xhigh|max|high|medium|med|low|minimal|thinking|none)\s*\)\s*$",
    re.IGNORECASE,
)
EFFORT_SUFFIX_RE = re.compile(
    r"[\s_-]+(extra[-_\s]*high|xhigh|max|high|medium|low|thinking)$",
    re.IGNORECASE,
)
OPENROUTER_VARIANT_SUFFIX_RE = re.compile(r":(?:batch|free|tee|extended|nitro|floor|exacto)$", re.IGNORECASE)
DATE_SUFFIX_RE = re.compile(r"-(?:202\d{5}|202\d-\d{2}-\d{2})$")

EFFORT_MAP = {
    "extra high": "xHigh",
    "extra-high": "xHigh",
    "extra_high": "xHigh",
    "extrahigh": "xHigh",
    "xhigh": "xHigh",
    "max": "Max",
    "high": "High",
    "medium": "Medium",
    "med": "Medium",
    "low": "Low",
    "minimal": "Minimal",
    "thinking": "Thinking",
    "none": "None",
}

EFFORT_PRIORITY = {
    "Max": 6,
    "xHigh": 5,
    "High": 4,
    "Thinking": 3,
    "Medium": 2,
    "Low": 1,
    "Minimal": 0,
    "None": 0,
}

PREFIX_TO_PROVIDER = (
    ("gemini", "google"),
    ("gemma", "google"),
    ("claude", "anthropic"),
    ("gpt-", "openai"),
    ("gpt4", "openai"),
    ("gpt5", "openai"),
    ("gpt6", "openai"),
    ("o1", "openai"),
    ("o3", "openai"),
    ("o4", "openai"),
    ("chatgpt", "openai"),
    ("deepseek", "deepseek"),
    ("grok", "xai"),
    ("llama", "meta"),
    ("muse-", "meta"),
    ("mistral", "mistralai"),
    ("mixtral", "mistralai"),
    ("codestral", "mistralai"),
    ("devstral", "mistralai"),
    ("magistral", "mistralai"),
    ("qwen", "qwen"),
    ("qwq", "qwen"),
    ("kimi", "moonshotai"),
    ("glm", "z-ai"),
    ("minimax", "minimax"),
    ("mimo", "xiaomi"),
    ("hunyuan", "tencent"),
    ("hy4", "tencent"),
    ("intellect", "prime-intellect"),
)


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def utc_today_str() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%d")


def load_json_safe(path: Path | None) -> Any:
    if path is None or not path.is_file():
        return None
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return None


def atomic_write_json(path: Path, data: Any, *, indent: int = 2) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(data, ensure_ascii=False, indent=indent) + "\n"
    fd, tmp_name = tempfile.mkstemp(prefix=f".{path.name}.", suffix=".tmp", dir=str(path.parent))
    tmp_path = Path(tmp_name)
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as fh:
            fh.write(text)
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(str(tmp_path), str(path))
    except Exception:
        tmp_path.unlink(missing_ok=True)
        raise


def http_get_bytes(
    url: str,
    *,
    timeout: float = 15.0,
    headers: dict[str, str] | None = None,
) -> tuple[bytes, dict[str, str]]:
    req_headers = {"User-Agent": USER_AGENT, "Accept": "*/*"}
    if headers:
        req_headers.update(headers)
    req = urllib.request.Request(url, headers=req_headers, method="GET")
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        raw = resp.read()
        resp_headers = {k.lower(): v for k, v in resp.headers.items()}
        if raw[:2] == b"\x1f\x8b":
            try:
                raw = gzip.decompress(raw)
            except (OSError, EOFError, zlib.error):
                raw = zlib.decompressobj(16 + zlib.MAX_WBITS).decompress(raw)
        elif resp_headers.get("content-encoding", "").lower() == "gzip":
            try:
                raw = gzip.decompress(raw)
            except (OSError, EOFError, zlib.error):
                pass
        return raw, resp_headers


def http_get_json(
    url: str,
    *,
    timeout: float = 15.0,
    headers: dict[str, str] | None = None,
) -> Any:
    raw, _ = http_get_bytes(url, timeout=timeout, headers=headers)
    return json.loads(raw.decode("utf-8", errors="replace"))


def load_registry(path: Path | None = None) -> dict[str, Any]:
    target = path or DEFAULT_REGISTRY_PATH
    data = load_json_safe(target)
    if not isinstance(data, dict):
        raise FileNotFoundError(f"model_registry.json inválido ou ausente: {target}")
    return data


def normalize_effort(raw: str | None) -> str | None:
    if not raw:
        return None
    key = re.sub(r"\s+", " ", str(raw).strip().lower())
    return EFFORT_MAP.get(key)


def extract_effort_tier(raw_name: str) -> tuple[str, str | None]:
    """Separa sufixos de esforço como '(xHigh)', '(Max)', '(Medium)' do nome base."""
    text = str(raw_name or "").strip()
    if not text:
        return "", None
    m = EFFORT_PAREN_RE.search(text)
    if m:
        tier = normalize_effort(m.group(1))
        base = text[: m.start()].strip()
        return base, tier
    return text, None


def slugify_model_part(raw: str) -> str:
    s = str(raw or "").strip().lower()
    s = s.replace("_", "-").replace(" ", "-")
    s = re.sub(r"[^a-z0-9./:-]+", "-", s)
    s = re.sub(r"-{2,}", "-", s).strip("-")
    return s


def resolve_provider(raw_org: str, slug_part: str, registry: dict[str, Any]) -> str:
    providers = registry.get("providers") or {}
    org_clean = str(raw_org or "").strip().lower()
    if org_clean:
        if org_clean in providers:
            return org_clean
        for pid, meta in providers.items():
            if org_clean in [a.lower() for a in (meta.get("org_aliases") or [])]:
                return pid

    low_slug = slug_part.lower()
    for prefix, pid in PREFIX_TO_PROVIDER:
        if low_slug.startswith(prefix):
            return pid
    return "other"


def is_ignored_openrouter_id(model_id: str) -> bool:
    mid = str(model_id or "").strip().lower()
    if not mid or mid.startswith("~"):
        return True
    if mid in ("openrouter/auto", "openrouter/bodybuilder"):
        return True
    if OPENROUTER_VARIANT_SUFFIX_RE.search(mid):
        return True
    return False


def canonicalize_model_name(
    raw_name: str,
    registry: dict[str, Any],
    *,
    organization: str = "",
    known_slug_index: dict[str, str] | None = None,
) -> tuple[str, str | None]:
    """
    Converte qualquer nome/ID (OpenRouter, LiveBench, LMArena) num canonical_id único 'provider/model-slug'
    e devolve também o effort_tier detetado (ou None).
    """
    base_raw, effort = extract_effort_tier(raw_name)
    cleaned = base_raw.strip().lstrip("~")
    cleaned = OPENROUTER_VARIANT_SUFFIX_RE.sub("", cleaned).strip()

    # Remover prefixo estilo "Anthropic: Claude Opus 5.6"
    inferred_org = organization
    if ":" in cleaned and "/" not in cleaned:
        left, right = cleaned.split(":", 1)
        if len(left.strip()) <= 24 and right.strip():
            inferred_org = inferred_org or left.strip()
            cleaned = right.strip()

    explicit_provider = ""
    if "/" in cleaned:
        p_part, m_part = cleaned.split("/", 1)
        explicit_provider = slugify_model_part(p_part)
        model_slug = slugify_model_part(m_part)
    else:
        model_slug = slugify_model_part(cleaned)

    # Tratar sufixo de esforço colado sem parênteses (ex.: "claude-opus-5.6-high") apenas se não for alias exato
    aliases = {str(k).lower(): str(v).lower() for k, v in (registry.get("aliases") or {}).items()}
    if effort is None and model_slug not in aliases:
        m_suf = EFFORT_SUFFIX_RE.search(model_slug)
        if m_suf and not re.search(r"-(?:max|pro|mini|flash|nano)$", model_slug):
            cand_base = model_slug[: m_suf.start()].strip("-")
            if cand_base:
                effort = normalize_effort(m_suf.group(1))
                model_slug = cand_base

    # 1. Alias explícito direto (com ou sem provider)
    full_cand = f"{explicit_provider}/{model_slug}" if explicit_provider else model_slug
    if full_cand in aliases:
        return aliases[full_cand], effort
    if model_slug in aliases:
        return aliases[model_slug], effort

    # 2. Tentar sem sufixo de data (-20261214)
    nodate_slug = DATE_SUFFIX_RE.sub("", model_slug)
    if nodate_slug != model_slug and nodate_slug in aliases:
        return aliases[nodate_slug], effort

    # 3. Cruzamento contra índice construído a partir do catálogo OpenRouter
    if known_slug_index:
        for key in (full_cand, model_slug, nodate_slug):
            if key and key in known_slug_index:
                return known_slug_index[key], effort

    provider = explicit_provider if explicit_provider in (registry.get("providers") or {}) else resolve_provider(
        inferred_org or explicit_provider, model_slug, registry
    )
    return f"{provider}/{model_slug}", effort


def effort_rank(tier: str | None) -> int:
    return EFFORT_PRIORITY.get(str(tier or ""), -1)
