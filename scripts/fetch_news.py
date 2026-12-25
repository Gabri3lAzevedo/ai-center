#!/usr/bin/env python3
"""
AI Center v7.15 — Coletor 24/7 de Novidades de IA (scripts/fetch_news.py)
Recolhe em inglês original (zero API keys pagas, stdlib Python 3):
  1. Detetor automático de novos modelos via diff do catálogo OpenRouter (benchmarks_live.json)
  2. Feeds RSS oficiais: Google DeepMind, Google AI, OpenAI, Hugging Face + espelhos Olshansk Anthropic
  3. GitHub Releases: ollama/ollama, zed-industries/zed, ggml-org/llama.cpp (API c/ GITHUB_TOKEN ou Atom fallback)
  4. Hacker News Algolia (queries focadas + filtro regex estrito anti-falsos-positivos como "AirDrop")
Deduplicação por URL canónico + Jaccard de títulos, retenção 45 dias, máx. 200 itens (< 180 KB) e circuit-breaker.
"""

from __future__ import annotations

import argparse
import email.utils
import hashlib
import html
import os
import re
import sys
import urllib.parse
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from ai_intel_common import (  # noqa: E402
    DEFAULT_REGISTRY_PATH,
    atomic_write_json,
    http_get_bytes,
    http_get_json,
    load_json_safe,
    load_registry,
    utc_now_iso,
)

RETENTION_DAYS = 45
MAX_NEWS_ITEMS = 200

RSS_FEEDS: list[dict[str, Any]] = [
    {
        "id": "google_deepmind",
        "url": "https://deepmind.google/blog/rss.xml",
        "source_name": "Google DeepMind",
        "company": "Google DeepMind",
        "default_category": "research",
        "max_items": 25,
        "base_importance": 82,
    },
    {
        "id": "google_ai",
        "url": "https://blog.google/innovation-and-ai/technology/ai/rss/",
        "source_name": "Google AI Blog",
        "company": "Google",
        "default_category": "company_product",
        "max_items": 20,
        "base_importance": 78,
    },
    {
        "id": "openai_news",
        "url": "https://openai.com/news/rss.xml",
        "source_name": "OpenAI News",
        "company": "OpenAI",
        "default_category": "company_product",
        "max_items": 35,
        "base_importance": 84,
    },
    {
        "id": "anthropic_news",
        "url": "https://raw.githubusercontent.com/Olshansk/rss-feeds/main/feeds/feed_anthropic_news.xml",
        "source_name": "Anthropic News",
        "company": "Anthropic",
        "default_category": "company_product",
        "max_items": 25,
        "base_importance": 84,
        "check_stale_days": 45,
    },
    {
        "id": "anthropic_eng",
        "url": "https://raw.githubusercontent.com/Olshansk/rss-feeds/main/feeds/feed_anthropic_engineering.xml",
        "source_name": "Anthropic Engineering",
        "company": "Anthropic",
        "default_category": "research",
        "max_items": 15,
        "base_importance": 80,
        "check_stale_days": 60,
    },
    {
        "id": "anthropic_research",
        "url": "https://raw.githubusercontent.com/Olshansk/rss-feeds/main/feeds/feed_anthropic_research.xml",
        "source_name": "Anthropic Research",
        "company": "Anthropic",
        "default_category": "research",
        "max_items": 20,
        "base_importance": 80,
        "check_stale_days": 45,
    },
    {
        "id": "huggingface_blog",
        "url": "https://huggingface.co/blog/feed.xml",
        "source_name": "Hugging Face Blog",
        "company": "Hugging Face",
        "default_category": "open_source_local",
        "max_items": 25,
        "base_importance": 74,
    },
]

GITHUB_REPOS: list[dict[str, Any]] = [
    {
        "id": "gh_ollama",
        "repo": "ollama/ollama",
        "source_name": "Ollama Releases",
        "company": "Ollama",
        "category": "open_source_local",
        "skip_prerelease": True,
        "throttle_hours": 0,
        "max_items": 6,
    },
    {
        "id": "gh_zed",
        "repo": "zed-industries/zed",
        "source_name": "Zed Releases",
        "company": "Zed",
        "category": "dev_ides",
        "skip_prerelease": True,
        "throttle_hours": 0,
        "max_items": 6,
    },
    {
        "id": "gh_llamacpp",
        "repo": "ggml-org/llama.cpp",
        "source_name": "llama.cpp Releases",
        "company": "ggml-org",
        "category": "open_source_local",
        "skip_prerelease": False,
        "throttle_hours": 48,
        "max_items": 3,
    },
]

HN_QUERIES = ("AI", "LLM", "OpenAI", "Anthropic", "Gemini", "DeepSeek")
HN_STRICT_CS_RE = re.compile(r"\b(?:AI|AGI|LLM|LLMs|MCP|RAG)\b")
HN_STRICT_CI_RE = re.compile(
    r"\b(?:GPT-?\d|Claude|Gemini|DeepSeek|Qwen|Llama|OpenAI|Anthropic|Mistral|xAI|Grok|Ollama|vLLM|Diffusion|Hugging\s*Face|OpenRouter|llama\.cpp)\b",
    re.IGNORECASE,
)

NEW_MODEL_TITLE_RE = re.compile(
    r"\b(?:introducing|announcing|releasing|launch(?:es|ing)?|new\s+model|open[- ]weights?)\b.*\b(?:gpt|claude|gemini|deepseek|qwen|llama|mistral|grok|kimi|glm|minimax|model|v\d)\b",
    re.IGNORECASE,
)
DEV_IDE_RE = re.compile(r"\b(?:ide|zed|vscode|cursor|copilot|claude\s+code|agent|mcp|cli|coding|sdk|api)\b", re.IGNORECASE)
OPEN_SOURCE_RE = re.compile(r"\b(?:open[- ]source|open[- ]weights?|ollama|llama\.cpp|hugging\s*face|gguf|local\s+llm|vllm|weights)\b", re.IGNORECASE)
RESEARCH_RE = re.compile(r"\b(?:paper|research|benchmark|alignment|reasoning|interpretability|architecture|training|dataset)\b", re.IGNORECASE)

ENTITY_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("Google", re.compile(r"\b(?:google|deepmind|gemini|gemma)\b", re.IGNORECASE)),
    ("Anthropic", re.compile(r"\b(?:anthropic|claude)\b", re.IGNORECASE)),
    ("OpenAI", re.compile(r"\b(?:openai|chatgpt|gpt-?\d|sora)\b", re.IGNORECASE)),
    ("DeepSeek", re.compile(r"\bdeepseek\b", re.IGNORECASE)),
    ("Meta", re.compile(r"\b(?:meta\s+ai|llama\s*\d|muse\s+(?:wonder|glimmer))\b", re.IGNORECASE)),
    ("xAI", re.compile(r"\b(?:xai|grok)\b", re.IGNORECASE)),
    ("Mistral", re.compile(r"\b(?:mistral|codestral|devstral)\b", re.IGNORECASE)),
    ("Qwen", re.compile(r"\bqwen\b", re.IGNORECASE)),
    ("Hugging Face", re.compile(r"\bhugging\s*face\b", re.IGNORECASE)),
    ("Ollama", re.compile(r"\bollama\b", re.IGNORECASE)),
    ("llama.cpp", re.compile(r"\bllama\.cpp\b", re.IGNORECASE)),
    ("Zed", re.compile(r"\bzed\b", re.IGNORECASE)),
]

STOPWORDS = {
    "the", "a", "an", "and", "or", "for", "of", "to", "in", "on", "with", "at", "by", "from", "is", "are", "how", "new", "its",
}


def strip_html_text(raw: str | None, max_len: int = 260) -> str:
    if not raw:
        return ""
    txt = html.unescape(str(raw))
    txt = re.sub(r"<script[\s\S]*?</script>", " ", txt, flags=re.IGNORECASE)
    txt = re.sub(r"<style[\s\S]*?</style>", " ", txt, flags=re.IGNORECASE)
    txt = re.sub(r"<[^>]+>", " ", txt)
    txt = re.sub(r"\s+", " ", txt).strip()
    if len(txt) > max_len:
        txt = txt[: max_len - 1].rstrip() + "…"
    return txt


def canonicalize_url(raw_url: str) -> str:
    s = str(raw_url or "").strip()
    if not s:
        return ""
    try:
        u = urllib.parse.urlsplit(s)
        if u.scheme.lower() not in ("http", "https") or not u.netloc:
            return ""
        drop_prefixes = ("utm_", "fbclid", "gclid", "mc_", "ref", "source")
        qs = [
            (k, v)
            for k, v in urllib.parse.parse_qsl(u.query, keep_blank_values=False)
            if not any(k.lower().startswith(p) for p in drop_prefixes)
        ]
        clean_path = u.path.rstrip("/") or "/"
        return urllib.parse.urlunsplit((
            u.scheme.lower(),
            u.netloc.lower(),
            clean_path,
            urllib.parse.urlencode(qs),
            "",
        ))
    except Exception:
        return ""


def parse_any_date(raw: str | None) -> datetime | None:
    if not raw:
        return None
    s = str(raw).strip()
    if not s:
        return None
    try:
        dt = email.utils.parsedate_to_datetime(s)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc)
    except Exception:
        pass
    try:
        iso = s[:-1] + "+00:00" if s.endswith("Z") else s
        dt = datetime.fromisoformat(iso)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc)
    except Exception:
        return None


def title_tokens(title: str) -> set[str]:
    words = re.findall(r"[a-z0-9]+", str(title or "").lower())
    return {w for w in words if len(w) >= 2 and w not in STOPWORDS}


def title_jaccard(a: str, b: str) -> float:
    ta = title_tokens(a)
    tb = title_tokens(b)
    if not ta or not tb:
        return 0.0
    return len(ta & tb) / len(ta | tb)


HN_META_EXCLUDE_RE = re.compile(r"\bnon[-\s]?ai\b", re.IGNORECASE)


def is_valid_hn_ai_title(title: str) -> bool:
    t = str(title or "").strip()
    if not t or HN_META_EXCLUDE_RE.search(t):
        return False
    return bool(HN_STRICT_CS_RE.search(t) or HN_STRICT_CI_RE.search(t))


def extract_entities(text: str, default_company: str = "") -> list[str]:
    found: list[str] = []
    if default_company:
        found.append(default_company)
    for label, pat in ENTITY_PATTERNS:
        if pat.search(text) and label not in found:
            found.append(label)
    return found[:6]


def classify_category(title: str, summary: str, default_cat: str) -> str:
    combined = f"{title} {summary}"
    if default_cat == "new_model" or NEW_MODEL_TITLE_RE.search(title):
        return "new_model"
    if default_cat in ("open_source_local", "dev_ides"):
        return default_cat
    if OPEN_SOURCE_RE.search(combined):
        return "open_source_local"
    if DEV_IDE_RE.search(title):
        return "dev_ides"
    if RESEARCH_RE.search(title):
        return "research"
    return default_cat or "company_product"


def make_item_id(canonical_url: str, title: str) -> str:
    basis = canonical_url or title.lower().strip()
    return "n_" + hashlib.sha256(basis.encode("utf-8")).hexdigest()[:14]


def _local_tag(tag: str) -> str:
    return tag.rsplit("}", 1)[-1].lower() if "}" in tag else tag.lower()


def parse_rss_or_atom(xml_bytes: bytes, cfg: dict[str, Any]) -> list[dict[str, Any]]:
    root = ET.fromstring(xml_bytes)
    items: list[dict[str, Any]] = []
    tag_name = _local_tag(root.tag)

    if tag_name == "feed":
        # Atom
        for entry in root.findall("{*}entry")[: cfg["max_items"]]:
            title = (entry.findtext("{*}title") or "").strip()
            link = ""
            for lk in entry.findall("{*}link"):
                href = lk.attrib.get("href", "")
                rel = lk.attrib.get("rel", "alternate")
                if href and (rel == "alternate" or not link):
                    link = href
            pub_raw = entry.findtext("{*}published") or entry.findtext("{*}updated") or ""
            desc_raw = entry.findtext("{*}summary") or entry.findtext("{*}content") or ""
            dt = parse_any_date(pub_raw)
            url = canonicalize_url(link)
            if not title or not url or dt is None:
                continue
            summary = strip_html_text(desc_raw)
            cat = classify_category(title, summary, cfg["default_category"])
            items.append({
                "id": make_item_id(url, title),
                "title": title[:220],
                "url": url,
                "summary": summary,
                "published_at": dt.replace(microsecond=0).isoformat().replace("+00:00", "Z"),
                "category": cat,
                "source_id": cfg["id"],
                "source_name": cfg["source_name"],
                "company": cfg["company"],
                "entities": extract_entities(f"{title} {summary}", cfg["company"]),
                "importance_score": min(100, cfg["base_importance"] + (8 if cat == "new_model" else 0)),
                "related_sources": [],
            })
    else:
        # RSS 2.0
        channel = root.find("channel")
        nodes = channel.findall("item") if channel is not None else root.findall(".//item")
        for node in nodes[: cfg["max_items"]]:
            title = (node.findtext("title") or "").strip()
            link = (node.findtext("link") or node.findtext("guid") or "").strip()
            pub_raw = node.findtext("pubDate") or node.findtext("{*}date") or ""
            desc_raw = node.findtext("description") or node.findtext("{*}encoded") or ""
            dt = parse_any_date(pub_raw)
            url = canonicalize_url(link)
            if not title or not url or dt is None:
                continue
            summary = strip_html_text(desc_raw)
            cat = classify_category(title, summary, cfg["default_category"])
            items.append({
                "id": make_item_id(url, title),
                "title": title[:220],
                "url": url,
                "summary": summary,
                "published_at": dt.replace(microsecond=0).isoformat().replace("+00:00", "Z"),
                "category": cat,
                "source_id": cfg["id"],
                "source_name": cfg["source_name"],
                "company": cfg["company"],
                "entities": extract_entities(f"{title} {summary}", cfg["company"]),
                "importance_score": min(100, cfg["base_importance"] + (8 if cat == "new_model" else 0)),
                "related_sources": [],
            })
    return items


def fetch_github_releases(cfg: dict[str, Any], timeout: float) -> list[dict[str, Any]]:
    token = os.environ.get("GITHUB_TOKEN", "").strip()
    repo = cfg["repo"]
    items: list[dict[str, Any]] = []

    if token:
        url = f"https://api.github.com/repos/{repo}/releases?per_page=10"
        data = http_get_json(
            url,
            timeout=timeout,
            headers={"Authorization": f"Bearer {token}", "Accept": "application/vnd.github+json"},
        )
        if not isinstance(data, list):
            raise ValueError(f"GitHub API devolveu resposta inesperada para {repo}")
        for rel in data:
            if not isinstance(rel, dict) or rel.get("draft"):
                continue
            tag = str(rel.get("tag_name") or "").strip()
            name = str(rel.get("name") or tag).strip()
            low_t = f"{tag} {name}".lower()
            if cfg["skip_prerelease"] and (
                rel.get("prerelease") or any(x in low_t for x in ("nightly", "collab-staging", "-rc", "alpha", "beta"))
            ):
                continue
            dt = parse_any_date(rel.get("published_at") or rel.get("created_at"))
            link = canonicalize_url(rel.get("html_url") or "")
            if not link or dt is None:
                continue
            title = f"{cfg['company']} {name}" if cfg["company"].lower() not in name.lower() else name
            summary = strip_html_text(rel.get("body") or "", max_len=240)
            items.append({
                "id": make_item_id(link, title),
                "title": title[:220],
                "url": link,
                "summary": summary,
                "published_at": dt.replace(microsecond=0).isoformat().replace("+00:00", "Z"),
                "category": cfg["category"],
                "source_id": cfg["id"],
                "source_name": cfg["source_name"],
                "company": cfg["company"],
                "entities": extract_entities(f"{title} {summary}", cfg["company"]),
                "importance_score": 72,
                "related_sources": [],
            })
    else:
        atom_url = f"https://github.com/{repo}/releases.atom"
        raw, _ = http_get_bytes(atom_url, timeout=timeout)
        parsed = parse_rss_or_atom(
            raw,
            {
                "id": cfg["id"],
                "source_name": cfg["source_name"],
                "company": cfg["company"],
                "default_category": cfg["category"],
                "max_items": 10,
                "base_importance": 72,
            },
        )
        for it in parsed:
            low_t = it["title"].lower()
            if cfg["skip_prerelease"] and any(x in low_t for x in ("nightly", "collab-staging", "-rc", "alpha", "beta")):
                continue
            if cfg["company"].lower() not in low_t:
                it["title"] = f"{cfg['company']} {it['title']}"
            items.append(it)

    # Throttle (ex.: llama.cpp 1 build por 48h, máx. 3 recentes)
    items.sort(key=lambda x: x["published_at"], reverse=True)
    throttle_h = int(cfg.get("throttle_hours") or 0)
    if throttle_h > 0:
        kept: list[dict[str, Any]] = []
        last_dt: datetime | None = None
        for it in items:
            dt = parse_any_date(it["published_at"])
            if dt is None:
                continue
            if last_dt is None or (last_dt - dt).total_seconds() >= throttle_h * 3600:
                kept.append(it)
                last_dt = dt
            if len(kept) >= cfg["max_items"]:
                break
        return kept
    return items[: cfg["max_items"]]


def fetch_hn_algolia(timeout: float) -> list[dict[str, Any]]:
    seen_oids: set[str] = set()
    items: list[dict[str, Any]] = []
    ok_queries = 0
    last_err: Exception | None = None
    for q in HN_QUERIES:
        url = (
            "https://hn.algolia.com/api/v1/search_by_date?"
            + urllib.parse.urlencode({
                "query": q,
                "tags": "story",
                "numericFilters": "points>=150",
                "restrictSearchableAttributes": "title",
                "hitsPerPage": "25",
            })
        )
        try:
            data = http_get_json(url, timeout=timeout)
            ok_queries += 1
        except Exception as exc:
            last_err = exc
            continue
        for hit in (data.get("hits") if isinstance(data, dict) else []) or []:
            oid = str(hit.get("objectID") or "").strip()
            if not oid or oid in seen_oids:
                continue
            title = str(hit.get("title") or "").strip()
            if not is_valid_hn_ai_title(title):
                continue
            seen_oids.add(oid)
            dt = parse_any_date(hit.get("created_at"))
            if dt is None:
                continue
            hn_url = f"https://news.ycombinator.com/item?id={oid}"
            target_url = canonicalize_url(hit.get("url") or "") or hn_url
            pts = int(hit.get("points") or 0)
            cmts = int(hit.get("num_comments") or 0)
            imp = min(78, 52 + int(min(pts, 1000) / 40))
            cat = classify_category(title, "", "company_product")
            items.append({
                "id": make_item_id(target_url, title),
                "title": title[:220],
                "url": target_url,
                "summary": f"Hacker News discussion · {pts} points · {cmts} comments.",
                "published_at": dt.replace(microsecond=0).isoformat().replace("+00:00", "Z"),
                "category": cat,
                "source_id": "hacker_news",
                "source_name": "Hacker News",
                "company": "Community",
                "entities": extract_entities(title),
                "importance_score": imp,
                "hn_points": pts,
                "hn_url": hn_url,
                "related_sources": [{"name": "HN Thread", "url": hn_url}] if target_url != hn_url else [],
            })
    if ok_queries == 0 and last_err is not None:
        raise last_err
    return items


def detect_new_models(
    benchmarks_live: dict[str, Any] | None,
    prev_news: dict[str, Any] | None,
    registry: dict[str, Any],
) -> tuple[list[dict[str, Any]], list[str]]:
    if not isinstance(benchmarks_live, dict):
        return [], list((prev_news or {}).get("known_openrouter_ids") or [])

    meta = benchmarks_live.get("openrouter_catalog_meta") or {}
    current_ids = [str(x) for x in (meta.get("known_ids") or []) if x]
    recent_frontier = meta.get("recent_frontier") or []
    prev_known = set(str(x) for x in ((prev_news or {}).get("known_openrouter_ids") or []))
    providers_cfg = registry.get("providers") or {}
    frontier_providers = set(registry.get("frontier_providers") or [])

    cutoff_14d = (datetime.now(timezone.utc) - timedelta(days=14)).strftime("%Y-%m-%d")
    is_cold_start = len(prev_known) == 0
    items: list[dict[str, Any]] = []

    for m in recent_frontier:
        if not isinstance(m, dict):
            continue
        mid = str(m.get("id") or "")
        prov = str(m.get("provider") or "other")
        rdate = str(m.get("release_date") or "")
        if prov not in frontier_providers:
            continue
        if is_cold_start:
            if not rdate or rdate < cutoff_14d:
                continue
        else:
            if mid in prev_known:
                continue

        prov_name = (providers_cfg.get(prov) or {}).get("name") or prov.title()
        ctx_len = m.get("context_length")
        blended = (m.get("pricing") or {}).get("blended_per_1m")
        bits = []
        if ctx_len:
            bits.append(f"{int(ctx_len) // 1000}k context")
        if blended is not None:
            bits.append(f"${blended}/1M blended")
        if m.get("is_open_weight"):
            bits.append("open-weight")
        detail = " · ".join(bits) if bits else "Newly listed on OpenRouter"
        url = f"https://openrouter.ai/{mid}"
        title = f"New Model: {prov_name} {m.get('name') or mid}"
        pub_iso = f"{rdate}T12:00:00Z" if rdate else utc_now_iso()

        items.append({
            "id": make_item_id(url, title),
            "title": title[:220],
            "url": url,
            "summary": f"{detail}. Automatically detected via OpenRouter catalog diff.",
            "published_at": pub_iso,
            "category": "new_model",
            "source_id": "openrouter_diff",
            "source_name": "Model Release Radar",
            "company": prov_name,
            "entities": extract_entities(f"{prov_name} {m.get('name') or ''}", prov_name),
            "importance_score": 94,
            "related_sources": [],
        })
        if is_cold_start and len(items) >= 12:
            break

    merged_known = sorted(prev_known | set(current_ids))
    return items, merged_known


def deduplicate_and_rank_news(items: list[dict[str, Any]], *, retention_days: int = RETENTION_DAYS) -> list[dict[str, Any]]:
    cutoff_dt = datetime.now(timezone.utc) - timedelta(days=retention_days)
    recent: list[dict[str, Any]] = []
    for it in items:
        dt = parse_any_date(it.get("published_at"))
        if dt is None or dt < cutoff_dt:
            continue
        recent.append(it)

    # Ordenar por importância e frescura antes de deduplicar (para manter sempre a fonte primária)
    recent.sort(key=lambda x: (int(x.get("importance_score") or 0), str(x.get("published_at") or "")), reverse=True)

    deduped: list[dict[str, Any]] = []
    by_url: dict[str, dict[str, Any]] = {}

    for it in recent:
        u = it.get("url") or ""
        if u and u in by_url:
            parent = by_url[u]
            if it["source_name"] != parent["source_name"]:
                rel = parent.setdefault("related_sources", [])
                if len(rel) < 4 and not any(r.get("url") == u and r.get("name") == it["source_name"] for r in rel):
                    rel.append({"name": it["source_name"], "url": it.get("hn_url") or u})
            continue

        dup_target = None
        for existing in deduped:
            if title_jaccard(it["title"], existing["title"]) >= 0.65:
                dup_target = existing
                break

        if dup_target is not None:
            rel = dup_target.setdefault("related_sources", [])
            alt_url = it.get("hn_url") or u
            if len(rel) < 4 and alt_url and not any(r.get("url") == alt_url for r in rel):
                rel.append({"name": it["source_name"], "url": alt_url})
            continue

        copy_it = dict(it)
        copy_it["related_sources"] = list(it.get("related_sources") or [])
        deduped.append(copy_it)
        if u:
            by_url[u] = copy_it

    deduped.sort(key=lambda x: (str(x.get("published_at") or "")[:10], int(x.get("importance_score") or 0), str(x.get("published_at") or "")), reverse=True)
    return deduped[:MAX_NEWS_ITEMS]


def run_fetch_news(
    *,
    out_dir: Path,
    prev_dir: Path | None = None,
    benchmarks_json: Path | None = None,
    registry_path: Path | None = None,
    timeout: float = 12.0,
) -> dict[str, Any]:
    registry = load_registry(registry_path)
    prev_news = load_json_safe(prev_dir / "news_feed.json") if prev_dir else None
    bm_path = benchmarks_json or (out_dir / "benchmarks_live.json")
    benchmarks_live = load_json_safe(bm_path)

    prev_items_by_source: dict[str, list[dict[str, Any]]] = {}
    for it in (prev_news or {}).get("items") or []:
        if isinstance(it, dict) and it.get("source_id"):
            prev_items_by_source.setdefault(it["source_id"], []).append(it)

    all_items: list[dict[str, Any]] = []
    sources_health: dict[str, Any] = {}
    now_iso = utc_now_iso()

    # 1. Novos modelos via OpenRouter diff
    new_model_items, known_or_ids = detect_new_models(benchmarks_live, prev_news, registry)
    # Preservar itens new_model anteriores ainda dentro da janela de 45 dias
    all_items.extend(prev_items_by_source.get("openrouter_diff", []))
    all_items.extend(new_model_items)
    sources_health["openrouter_diff"] = {
        "status": "ok" if benchmarks_live else "stale",
        "new_detected": len(new_model_items),
        "last_ok_at": now_iso if benchmarks_live else "",
    }

    # 2. RSS Feeds
    for cfg in RSS_FEEDS:
        sid = cfg["id"]
        try:
            raw, _ = http_get_bytes(cfg["url"], timeout=timeout)
            parsed = parse_rss_or_atom(raw, cfg)
            all_items.extend(parsed)
            status = "ok"
            latest_pub = max((x["published_at"] for x in parsed), default="")
            if cfg.get("check_stale_days") and latest_pub:
                dt_lat = parse_any_date(latest_pub)
                if dt_lat and (datetime.now(timezone.utc) - dt_lat).days > int(cfg["check_stale_days"]):
                    status = "stale"
            sources_health[sid] = {
                "status": status,
                "count": len(parsed),
                "latest_pub": latest_pub,
                "last_ok_at": now_iso,
            }
        except Exception as exc:
            prev_list = prev_items_by_source.get(sid, [])
            all_items.extend(prev_list)
            sources_health[sid] = {
                "status": "stale" if prev_list else "error",
                "count": len(prev_list),
                "error": str(exc)[:200],
            }

    # 3. GitHub Releases
    for cfg in GITHUB_REPOS:
        sid = cfg["id"]
        try:
            parsed = fetch_github_releases(cfg, timeout=timeout)
            all_items.extend(parsed)
            sources_health[sid] = {"status": "ok", "count": len(parsed), "last_ok_at": now_iso}
        except Exception as exc:
            prev_list = prev_items_by_source.get(sid, [])
            all_items.extend(prev_list)
            sources_health[sid] = {
                "status": "stale" if prev_list else "error",
                "count": len(prev_list),
                "error": str(exc)[:200],
            }

    # 4. Hacker News Algolia
    try:
        hn_items = fetch_hn_algolia(timeout=timeout)
        all_items.extend(hn_items)
        sources_health["hacker_news"] = {"status": "ok", "count": len(hn_items), "last_ok_at": now_iso}
    except Exception as exc:
        prev_list = prev_items_by_source.get("hacker_news", [])
        all_items.extend(prev_list)
        sources_health["hacker_news"] = {
            "status": "stale" if prev_list else "error",
            "count": len(prev_list),
            "error": str(exc)[:200],
        }

    final_items = deduplicate_and_rank_news(all_items)
    category_counts: dict[str, int] = {}
    for it in final_items:
        cat = it.get("category") or "company_product"
        category_counts[cat] = category_counts.get(cat, 0) + 1

    feed_payload = {
        "schema_version": 1,
        "generated_at": now_iso,
        "total": len(final_items),
        "category_counts": category_counts,
        "sources_health": sources_health,
        "known_openrouter_ids": known_or_ids,
        "items": final_items,
    }

    out_dir.mkdir(parents=True, exist_ok=True)
    atomic_write_json(out_dir / "news_feed.json", feed_payload)
    return feed_payload


def main() -> None:
    parser = argparse.ArgumentParser(description="Coletor 24/7 de Novidades de IA para AI Center (live-data).")
    parser.add_argument("--out-dir", type=Path, required=True, help="Diretório de saída de news_feed.json")
    parser.add_argument("--prev-dir", type=Path, default=None, help="Diretório da branch live-data anterior")
    parser.add_argument("--benchmarks-json", type=Path, default=None, help="Caminho para benchmarks_live.json gerado antes")
    parser.add_argument("--registry", type=Path, default=DEFAULT_REGISTRY_PATH, help="Caminho para data/model_registry.json")
    parser.add_argument("--timeout", type=float, default=12.0, help="Timeout HTTP em segundos (default: 12)")
    args = parser.parse_args()

    feed = run_fetch_news(
        out_dir=args.out_dir.resolve(),
        prev_dir=args.prev_dir.resolve() if args.prev_dir else None,
        benchmarks_json=args.benchmarks_json.resolve() if args.benchmarks_json else None,
        registry_path=args.registry.resolve(),
        timeout=args.timeout,
    )
    print(f"[OK] news_feed.json: {feed['total']} novidades | categorias: {feed['category_counts']}")


if __name__ == "__main__":
    main()
