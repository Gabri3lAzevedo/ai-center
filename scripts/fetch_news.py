#!/usr/bin/env python3
"""
AI Center v8.3 — Coletor Curado 24/7 de Novidades IA, Imagens/Descrições Reais & YouTube (scripts/fetch_news.py)
100% Python stdlib, 0€ e zero API keys:
  1. YouTube RSS oficial: WorldofAI (UC2WmuBuFq6gL08QYG-JjXKw) e AI Search (UCIgnGlGkVRhd4qNFcEwLL4A)
     - Thumbnails HD 16:9, modelos mencionados normalizados, capítulos e resumo limpo (sem sponsors/equipamento).
  2. Detetor automático de novos modelos via diff do catálogo OpenRouter (created_iso + specs).
  3. Feeds RSS oficiais: Google DeepMind, Google AI, OpenAI, Hugging Face + espelhos Olshansk Anthropic.
  4. GitHub Releases: ollama/ollama, zed-industries/zed, ggml-org/llama.cpp.
  5. Hacker News Algolia curado (points >= 300, bloqueia Ask/Tell HN, drama social twitter/reddit e clickbait,
     limite máx. 24 histórias de alto impacto).
  6. Enriquecimento concorrente (12 threads, 120 KB, gzip, browser UA) de og:image + og:description real
     (com cache persistente de imagens e descrições entre execuções da branch live-data).
  7. Deduplicação por URL canónico + Jaccard de título + cluster de evento em janela de 48h (ex.: colapsa
     múltiplos artigos sobre OpenAI + Codex + music num único cartão com related_sources[]).
  8. Classificação de sinal (is_highlight) para o modo "Destaques" por omissão no frontend.
"""

from __future__ import annotations

import argparse
import concurrent.futures
import email.utils
import gzip
import hashlib
import html
import ipaddress
import os
import re
import socket
import sys
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
import zlib
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from ai_intel_common import (  # noqa: E402
    DEFAULT_REGISTRY_PATH,
    USER_AGENT,
    atomic_write_json,
    http_get_bytes,
    http_get_json,
    load_json_safe,
    load_registry,
    utc_now_iso,
)

# AI_CENTER_V881_FRONTIER_RADAR
RETENTION_DAYS = 45
MAX_NEWS_ITEMS = 160
MAX_HN_ITEMS = 28
HN_MIN_POINTS = 300
HN_FRONTIER_MIN_POINTS = 100
HN_HIGHLIGHT_MIN_POINTS = 350
MAX_OG_PROBES_PER_RUN = 180

BROWSER_UA = (
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)

YOUTUBE_CHANNELS: list[dict[str, Any]] = [
    {
        "id": "yt_worldofai",
        "handle": "@intheworldofai",
        "channel_id": "UC2WmuBuFq6gL08QYG-JjXKw",
        "channel_name": "WorldofAI",
        "channel_url": "https://www.youtube.com/@intheworldofai/videos",
        "max_videos": 8,
    },
    {
        "id": "yt_aisearch",
        "handle": "@theAIsearch",
        "channel_id": "UCIgnGlGkVRhd4qNFcEwLL4A",
        "channel_name": "AI Search",
        "channel_url": "https://www.youtube.com/@theAIsearch/videos",
        "max_videos": 8,
    },
]

RSS_FEEDS: list[dict[str, Any]] = [
    {
        "id": "google_deepmind",
        "url": "https://deepmind.google/blog/rss.xml",
        "source_name": "Google DeepMind",
        "company": "Google DeepMind",
        "default_category": "research",
        "max_items": 25,
        "base_importance": 84,
    },
    {
        "id": "google_ai",
        "url": "https://blog.google/innovation-and-ai/technology/ai/rss/",
        "source_name": "Google AI Blog",
        "company": "Google",
        "default_category": "company_product",
        "max_items": 20,
        "base_importance": 80,
    },
    {
        "id": "openai_news",
        "url": "https://openai.com/news/rss.xml",
        "source_name": "OpenAI News",
        "company": "OpenAI",
        "default_category": "company_product",
        "max_items": 35,
        "base_importance": 86,
    },
    {
        "id": "anthropic_news",
        "url": "https://raw.githubusercontent.com/Olshansk/rss-feeds/main/feeds/feed_anthropic_news.xml",
        "source_name": "Anthropic News",
        "company": "Anthropic",
        "default_category": "company_product",
        "max_items": 25,
        "base_importance": 86,
        "check_stale_days": 45,
    },
    {
        "id": "anthropic_eng",
        "url": "https://raw.githubusercontent.com/Olshansk/rss-feeds/main/feeds/feed_anthropic_engineering.xml",
        "source_name": "Anthropic Engineering",
        "company": "Anthropic",
        "default_category": "research",
        "max_items": 15,
        "base_importance": 82,
        "check_stale_days": 60,
    },
    {
        "id": "anthropic_research",
        "url": "https://raw.githubusercontent.com/Olshansk/rss-feeds/main/feeds/feed_anthropic_research.xml",
        "source_name": "Anthropic Research",
        "company": "Anthropic",
        "default_category": "research",
        "max_items": 20,
        "base_importance": 82,
        "check_stale_days": 45,
    },
    {
        "id": "huggingface_blog",
        "url": "https://huggingface.co/blog/feed.xml",
        "source_name": "Hugging Face Blog",
        "company": "Hugging Face",
        "default_category": "open_source_local",
        "max_items": 25,
        "base_importance": 76,
    },
    # Feeds rápidos de radar — só entram se forem lançamentos de grandes modelos (frontier_only: True)
    {
        "id": "radar_simonwillison",
        "url": "https://simonwillison.net/atom/everything/",
        "source_name": "Simon Willison",
        "company": "Frontier Radar",
        "default_category": "new_model",
        "max_items": 35,
        "base_importance": 90,
        "frontier_only": True,
    },
    {
        "id": "radar_techcrunch_ai",
        "url": "https://techcrunch.com/category/artificial-intelligence/feed/",
        "source_name": "TechCrunch AI",
        "company": "Frontier Radar",
        "default_category": "new_model",
        "max_items": 30,
        "base_importance": 88,
        "frontier_only": True,
    },
    {
        "id": "radar_theverge_ai",
        "url": "https://www.theverge.com/rss/ai-artificial-intelligence/index.xml",
        "source_name": "The Verge AI",
        "company": "Frontier Radar",
        "default_category": "new_model",
        "max_items": 25,
        "base_importance": 88,
        "frontier_only": True,
    },
    {
        "id": "radar_arstechnica",
        "url": "https://feeds.arstechnica.com/arstechnica/technology-lab",
        "source_name": "Ars Technica",
        "company": "Frontier Radar",
        "default_category": "new_model",
        "max_items": 25,
        "base_importance": 87,
        "frontier_only": True,
    },
]

OFFICIAL_SOURCE_IDS = {cfg["id"] for cfg in RSS_FEEDS if not cfg.get("frontier_only")}
FAST_LAUNCH_SOURCE_IDS = {cfg["id"] for cfg in RSS_FEEDS if cfg.get("frontier_only")}
RESEARCH_SOURCE_IDS = {"anthropic_research", "anthropic_eng"}

GITHUB_REPOS: list[dict[str, Any]] = [
    {
        "id": "gh_ollama",
        "repo": "ollama/ollama",
        "source_name": "Ollama Releases",
        "company": "Ollama",
        "category": "open_source_local",
        "skip_prerelease": True,
        "throttle_hours": 0,
        "max_items": 5,
    },
    {
        "id": "gh_zed",
        "repo": "zed-industries/zed",
        "source_name": "Zed Releases",
        "company": "Zed",
        "category": "dev_ides",
        "skip_prerelease": True,
        "throttle_hours": 0,
        "max_items": 5,
    },
    {
        "id": "gh_llamacpp",
        "repo": "ggml-org/llama.cpp",
        "source_name": "llama.cpp Releases",
        "company": "ggml-org",
        "category": "open_source_local",
        "skip_prerelease": False,
        "throttle_hours": 72,
        "max_items": 2,
    },
]

HN_QUERIES = ("AI", "LLM", "OpenAI", "Anthropic", "Gemini", "DeepSeek", "Grok")
HN_FRONTIER_QUERIES = ("Grok", "Claude", "GPT", "Gemini", "DeepSeek", "Qwen", "Llama", "Mistral", "Kimi", "xAI")
HN_STRICT_CS_RE = re.compile(r"\b(?:AI|AGI|LLM|LLMs|MCP|RAG)\b")
HN_STRICT_CI_RE = re.compile(
    r"\b(?:GPT-?\d|Claude|Gemini|DeepSeek|Qwen|Llama|OpenAI|Anthropic|Mistral|xAI|SpaceXSI|Grok|Kimi|GLM-?\d|MiniMax|Ollama|vLLM|Diffusion|Hugging\s*Face|OpenRouter|llama\.cpp|Nvidia)\b",
    re.IGNORECASE,
)
HN_META_EXCLUDE_RE = re.compile(
    r"(?:^\s*(?:ask|tell|launch)\s+hn\s*:|\bnon[-\s]?ai\b|\bcancel(?:ing|ling)\s+my\b|\bis\s+nerfing\b|\bparanoia\b|\bfreakout\b|\btricked\s+me\b|\bdoesn['’]t\s+need\s+you\b|\bsentiment\s+on\s+ai\s+labs\b)",
    re.IGNORECASE,
)
HN_SOCIAL_DOMAINS = (
    "twitter.com",
    "x.com",
    "reddit.com",
    "old.reddit.com",
    "bsky.app",
    "news.ycombinator.com",
    "threads.net",
    "facebook.com",
)

NEW_MODEL_TITLE_RE = re.compile(
    r"\b(?:introducing|announcing|announced|releasing|released|launch(?:es|ed|ing)?|unveil(?:s|ed|ing)?|debut(?:s|ed)?|new\s+model|open[- ]weights?)\b.*\b(?:gpt|claude|gemini|deepseek|qwen|llama|mistral|grok|kimi|glm|minimax|muse|hunyuan|model|v\d)\b",
    re.IGNORECASE,
)
FRONTIER_MODEL_NAME_RE = re.compile(
    r"\b(?:"
    r"grok[-\s]?\d+(?:\.\d+)?"
    r"|gpt[-\s]?\d+(?:\.\d+)?(?:[-\s]?(?:astra|sol|cyber|mini|pro|turbo|o\d))?"
    r"|gpt[-\s]?ada"
    r"|claude\s+(?:(?:opus|sonnet|haiku|fable)\s*\d+(?:\.\d+)?|\d+(?:\.\d+)?)"
    r"|gemini\s+(?:\d+(?:\.\d+)?(?:\s+(?:neon|carbon|argon|hydrogen|helium|gallium|silicon|pro|flash|ultra))?|helium|neon|carbon|argon|hydrogen)"
    r"|deepseek[-\s]?[vr]\d+(?:\.\d+)?"
    r"|qwen[-\s]?\d+(?:\.\d+)?(?:[-\s]?(?:max|plus|coder|flash|\d+b))?"
    r"|llama[-\s]?\d+(?:\.\d+)?"
    r"|mistral[-\s]?\d+(?:\.\d+)?|codestral[-\s]?\d*|devstral[-\s]?\d*"
    r"|kimi[-\s]?k\d+(?:\.\d+)?"
    r"|glm[-\s]?\d+(?:\.\d+)?"
    r"|minimax[-\s]?m\d+(?:\.\d+)?"
    r"|muse\s+(?:wonder|glimmer|spark)"
    r"|hy\d+(?:\.\d+)?|hunyuan[-\s]?\d+(?:\.\d+)?"
    r"|intellect[-\s]?\d+(?:\.\d+)?"
    r")\b",
    re.IGNORECASE,
)
LAUNCH_SIGNAL_RE = re.compile(
    r"\b(?:"
    r"introduc(?:ing|es|ed)"
    r"|announc(?:ing|es|ed)"
    r"|releas(?:ing|es|ed)"
    r"|launch(?:ing|es|ed)?"
    r"|unveil(?:ing|s|ed)"
    r"|debut(?:ing|s|ed)"
    r"|roll(?:s|ed|ing)\s+out"
    r"|now\s+(?:available|live|open)"
    r"|is\s+(?:here|out|live|now\s+available)"
    r"|out\s+now"
    r"|arrives|arrived"
    r"|early\s+access|closed\s+beta|open\s+beta|public\s+beta|preview\s+release"
    r"|open[- ]weights?|system\s+card|model\s+card|flagship\s+model|frontier\s+model|new\s+(?:ai\s+|frontier\s+|flagship\s+)?model|next[- ]gen\s+model"
    r")\b",
    re.IGNORECASE,
)
LAUNCH_COLON_HEAD_RE = re.compile(
    r"^\s*(?:grok|gpt|claude|gemini|deepseek|qwen|llama|mistral|kimi|glm|minimax|muse)\b[^:]{0,36}:\s",
    re.IGNORECASE,
)
NON_LAUNCH_NOISE_RE = re.compile(
    r"\b(?:lawsuit|sued|sues|antitrust|congress|senate|stock\s+price|valuation|funding\s+round|how\s+to\s+use|prompt\s+guide|tutorial|rumou?r|leak(?:ed|s)?|why\s+i\s+switched|opinion|editorial|podcast)\b",
    re.IGNORECASE,
)
DEV_IDE_RE = re.compile(r"\b(?:ide|zed|vscode|cursor|copilot|claude\s+code|agent|mcp|cli|coding|sdk|api)\b", re.IGNORECASE)
OPEN_SOURCE_RE = re.compile(r"\b(?:open[- ]source|open[- ]weights?|ollama|llama\.cpp|hugging\s*face|gguf|local\s+llm|vllm|weights)\b", re.IGNORECASE)
RESEARCH_RE = re.compile(r"\b(?:paper|study|studies|research|benchmark|alignment|reasoning|interpretability|architecture|training|dataset|survey|evaluation|safety\s+report)\b", re.IGNORECASE)

ENTITY_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("OpenAI", re.compile(r"\b(?:openai|chatgpt|gpt-?\d|gpt\s+\d|gpt-?ada|codex|sora)\b", re.IGNORECASE)),
    ("Anthropic", re.compile(r"\b(?:anthropic|claude)\b", re.IGNORECASE)),
    ("Google", re.compile(r"\b(?:google|deepmind|gemini|gemma)\b", re.IGNORECASE)),
    ("DeepSeek", re.compile(r"\bdeepseek\b", re.IGNORECASE)),
    ("NVIDIA", re.compile(r"\b(?:nvidia|jensen\s+huang|cuda|blackwell|rubin)\b", re.IGNORECASE)),
    ("Meta", re.compile(r"\b(?:meta\s+ai|meta'?s|llama\s*\d|muse\s+(?:wonder|glimmer|spark))\b", re.IGNORECASE)),
    ("xAI", re.compile(r"\b(?:xai|grok|spacexsi|spacex\s+super\s+intelligence)\b", re.IGNORECASE)),
    ("Mistral AI", re.compile(r"\b(?:mistral|codestral|devstral)\b", re.IGNORECASE)),
    ("Qwen", re.compile(r"\bqwen\b", re.IGNORECASE)),
    ("Moonshot AI", re.compile(r"\b(?:moonshot|kimi)\b", re.IGNORECASE)),
    ("Z.ai", re.compile(r"\b(?:z\.ai|zhipu|glm-?\d)\b", re.IGNORECASE)),
    ("MiniMax", re.compile(r"\bminimax\b", re.IGNORECASE)),
    ("Tencent", re.compile(r"\b(?:tencent|hunyuan|hy4)\b", re.IGNORECASE)),
    ("Hugging Face", re.compile(r"\bhugging\s*face\b", re.IGNORECASE)),
    ("Ollama", re.compile(r"\bollama\b", re.IGNORECASE)),
    ("llama.cpp", re.compile(r"\bllama\.cpp\b", re.IGNORECASE)),
    ("Zed", re.compile(r"\bzed\b", re.IGNORECASE)),
]

MODEL_MENTION_RE = re.compile(
    r"\b("
    r"Gemini\s*\d(?:\.\d)?(?:\s+(?:Neon|Carbon|Argon|Hydrogen|Helium|Gallium|Silicon|Pro|Flash|Ultra)(?:\s*\d)?)?"
    r"|GPT[-\s][\d.]+(?:\s+(?:Astra|Sol|Cyber|Mini|Pro|Turbo))?"
    r"|GPT-Ada"
    r"|Claude\s+(?:Opus|Sonnet|Haiku|Fable|Code|Model)\s*[\d.]*"
    r"|DeepSeek[-\s]?[VR][\d.]+(?:\s*(?:Pro|Flash|Lite))?"
    r"|Qwen\s*\d(?:\.\d)?(?:\s*(?:Max|Plus|Coder|Flash|\d+B))?"
    r"|Grok\s*[\d.]+(?:\s*(?:Mini|Pro))?"
    r"|GLM[-\s]?[\d.]+"
    r"|Kimi\s*K[\d.]+(?:\s*(?:Flash|Pro))?"
    r"|Muse\s+(?:Glimmer|Wonder|Spark)(?:\s*[\d.]+)?"
    r"|Mistral\s*\d(?:\.\d)?(?:\s*(?:Large|Flash|Small|Nano))?"
    r"|Llama\s*\d(?:\.\d)?(?:\s*\d+B)?"
    r"|MiniMax\s*M\d+"
    r"|Codex"
    r")\b",
    re.IGNORECASE,
)

STOPWORDS = {
    "the", "a", "an", "and", "or", "for", "of", "to", "in", "on", "with", "at", "by", "from", "is", "are", "how",
    "new", "its", "now", "just", "did", "has", "have", "will", "be", "via", "into", "over", "about", "that", "this",
    "your", "our", "their", "using", "based", "ai", "model", "models",
}

BAD_IMAGE_PATTERNS = (
    "favicon",
    "1x1",
    "pixel",
    "doubleclick",
    "gravatar.com",
    "news.ycombinator.com",
    "shields.io",
    "badge",
    "emoji",
    "data:image",
    "logo-small",
)

IMG_SRC_RE = re.compile(r'<img[^>]+src=["\'](https?://[^"\']+)["\']', re.IGNORECASE)
META_OG_IMAGE_RE = re.compile(
    r'<meta[^>]+(?:property|name)=["\'](?:og:image|og:image:secure_url|twitter:image|twitter:image:src)["\'][^>]+content=["\']([^"\']+)["\']',
    re.IGNORECASE,
)
META_OG_IMAGE_REV_RE = re.compile(
    r'<meta[^>]+content=["\']([^"\']+)["\'][^>]+(?:property|name)=["\'](?:og:image|og:image:secure_url|twitter:image|twitter:image:src)["\']',
    re.IGNORECASE,
)
META_DESC_RE = re.compile(
    r'<meta[^>]+(?:property|name)=["\'](?:og:description|twitter:description|description)["\'][^>]+content=["\']([^"\']+)["\']',
    re.IGNORECASE,
)
META_DESC_REV_RE = re.compile(
    r'<meta[^>]+content=["\']([^"\']+)["\'][^>]+(?:property|name)=["\'](?:og:description|twitter:description|description)["\']',
    re.IGNORECASE,
)
JSONLD_IMAGE_RE = re.compile(r'"image"\s*:\s*(?:\[\s*)?"(https://[^"]+\.(?:jpg|jpeg|png|webp|avif)[^"]*)"', re.IGNORECASE)
YT_CHAPTER_RE = re.compile(r"^\s*(\d{1,2}:\d{2}(?::\d{2})?)\s*[-–—:|]?\s*(.+)$")
YT_HASHTAG_LINE_RE = re.compile(r"^(?:#[a-z0-9_]+\s*){2,}$", re.IGNORECASE)
YT_SPAM_LINE_RE = re.compile(
    r"(?:subscribe|patreon|ko-fi|sponsor|affiliate|use\s+code|discount|follow\s+me|twitter\.com|x\.com/|discord\.gg|instagram\.com|linkedin\.com|business\s+inquiries|merch|newsletter|click\s+the\s+bell|turn\s+on\s+notifications|join\s+this\s+channel|world\s+of\s+ai\s+insider|higgsfield|serpapi|scrimba|skylark\s+labs|cfams|here['’]s\s+my\s+equipment|scarlett\s+solo|\brender\.com\b)",
    re.IGNORECASE,
)
GENERIC_DESC_RE = re.compile(
    r"^(?:cookie|enable\s+javascript|please\s+enable|sign\s+in|log\s+in|403\s+forbidden|just\s+a\s+moment|attention\s+required)",
    re.IGNORECASE,
)


def sanitize_image_url(raw_url: str | None, base_url: str = "") -> str:
    s = html.unescape(str(raw_url or "")).strip()
    if not s:
        return ""
    if s.startswith("//"):
        s = "https:" + s
    elif base_url and s.startswith("/"):
        s = urllib.parse.urljoin(base_url, s)
    try:
        u = urllib.parse.urlsplit(s)
        if u.scheme.lower() != "https" or not u.netloc:
            return ""
    except Exception:
        return ""
    low = s.lower()
    if any(bad in low for bad in BAD_IMAGE_PATTERNS):
        return ""
    if low.endswith(".ico"):
        return ""
    return s[:600]


def strip_html_text(raw: str | None, max_len: int = 240) -> str:
    """Remove HTML e sintaxe Markdown crua (##, ***, [txt](url), URLs crus) para resumos legíveis."""
    if not raw:
        return ""
    txt = html.unescape(str(raw))
    txt = re.sub(r"<script[\s\S]*?</script>", " ", txt, flags=re.IGNORECASE)
    txt = re.sub(r"<style[\s\S]*?</style>", " ", txt, flags=re.IGNORECASE)
    txt = re.sub(r"<[^>]+>", " ", txt)
    txt = re.sub(r"!\[[^\]]*\]\([^)]+\)", " ", txt)
    txt = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", txt)
    txt = re.sub(r"https?://\S+", "", txt)
    txt = re.sub(
        r"(?:^|\s)#{1,6}\s*(?:what['’]s\s+changed|new\s+features?|changelog|full\s+changelog|assets|websites|attestations)\b[:\s]*",
        " ",
        txt,
        flags=re.IGNORECASE,
    )
    txt = re.sub(r"(?:^|\s)#{1,6}\s+", " ", txt)
    txt = re.sub(r"(?:^|\n)\s*[-*•]\s+", " · ", txt)
    txt = re.sub(r"\*{1,3}([^*]+)\*{1,3}", r"\1", txt)
    txt = re.sub(r"\*{2,}", "", txt)
    txt = re.sub(r"`([^`]+)`", r"\1", txt)
    txt = re.sub(r"\(\s*#\d+\s*\)", "", txt)
    txt = re.sub(r"^\s*·\s*", "", txt)
    txt = re.sub(r"\s*·\s*·\s*", " · ", txt)
    txt = re.sub(r"\s+", " ", txt).strip(" ·-:")
    if len(txt) > max_len:
        txt = txt[: max_len - 1].rstrip(" ·-,:") + "…"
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
    out: set[str] = set()
    for w in words:
        if len(w) < 2 or w in STOPWORDS:
            continue
        if len(w) > 5 and w.endswith("ing"):
            w = w[:-3]
        elif len(w) > 5 and w.endswith("ed"):
            w = w[:-2]
        elif len(w) > 4 and w.endswith("es"):
            w = w[:-2]
        elif len(w) > 4 and w.endswith("s") and not w.endswith("ss"):
            w = w[:-1]
        out.add(w)
    return out


def title_jaccard(a: str, b: str) -> float:
    ta = title_tokens(a)
    tb = title_tokens(b)
    if not ta or not tb:
        return 0.0
    return len(ta & tb) / len(ta | tb)


def is_same_event_cluster(a: dict[str, Any], ts_a: float, b: dict[str, Any], ts_b: float) -> bool:
    """Deteta notícias diferentes sobre o mesmo acontecimento numa janela de 48h (ex.: 3 posts sobre OpenAI Codex music)."""
    if title_jaccard(a.get("title") or "", b.get("title") or "") >= 0.60:
        return True
    if abs(ts_a - ts_b) > 48 * 3600:
        return False
    # Colapsa múltiplos artigos de lançamento sobre o mesmo modelo versionado (ex.: Grok 5) num único cartão
    if a.get("category") == "new_model" and b.get("category") == "new_model":
        ma = {re.sub(r"[\s-]+", "", m).lower() for m in extract_models_mentioned(a.get("title") or "")}
        mb = {re.sub(r"[\s-]+", "", m).lower() for m in extract_models_mentioned(b.get("title") or "")}
        if ma & mb:
            return True
    ents_a = {e.lower() for e in (a.get("entities") or []) if e and e.lower() != "community"}
    ents_b = {e.lower() for e in (b.get("entities") or []) if e and e.lower() != "community"}
    if not (ents_a & ents_b):
        return False
    ta = title_tokens(a.get("title") or "")
    tb = title_tokens(b.get("title") or "")
    if not ta or not tb:
        return False
    shared_ent_words = set()
    for e in ents_a & ents_b:
        shared_ent_words.update(re.findall(r"[a-z0-9]+", e))
    topic_a = ta - shared_ent_words
    topic_b = tb - shared_ent_words
    common_topic = topic_a & topic_b
    if len(common_topic) >= 2 and (len(common_topic) / max(1, min(len(topic_a), len(topic_b)))) >= 0.45:
        return True
    return False


def is_valid_hn_ai_title(title: str, target_url: str = "") -> bool:
    t = str(title or "").strip()
    if not t or HN_META_EXCLUDE_RE.search(t):
        return False
    if target_url:
        host = urllib.parse.urlsplit(target_url).netloc.lower().replace("www.", "")
        if any(host == dom or host.endswith("." + dom) for dom in HN_SOCIAL_DOMAINS):
            return False
    return bool(HN_STRICT_CS_RE.search(t) or HN_STRICT_CI_RE.search(t))


def extract_entities(text: str, default_company: str = "") -> list[str]:
    found: list[str] = []
    if default_company and default_company.lower() != "community":
        found.append(default_company)
    for label, pat in ENTITY_PATTERNS:
        if pat.search(text) and label not in found:
            found.append(label)
    return found[:6]


def extract_models_mentioned(text: str) -> list[str]:
    raw_hits: list[str] = []
    seen_norm: set[str] = set()
    for m in MODEL_MENTION_RE.finditer(text or ""):
        clean = re.sub(r"\s+", " ", m.group(1)).strip()
        norm = re.sub(r"[\s-]+", "", clean).lower()
        if clean and norm not in seen_norm:
            raw_hits.append(clean)
            seen_norm.add(norm)
        if len(raw_hits) >= 8:
            break
    has_versioned_ds = any(x.lower().startswith("deepseek") and len(x) > 9 for x in raw_hits)
    out = [x for x in raw_hits if not (has_versioned_ds and x.lower() == "deepseek")]
    return out[:6]


# AI_CENTER_V89_INTEL_PRO
def is_major_model_launch_title(title: str, summary: str = "") -> bool:
    """Deteta lançamentos reais de grandes modelos de fronteira (incl. betas fechadas, títulos curtos como "Grok 5" e pós-probe og:description)."""
    t = str(title or "").strip()
    if not t or HN_META_EXCLUDE_RE.search(t) or NON_LAUNCH_NOISE_RE.search(t):
        return False
    if NEW_MODEL_TITLE_RE.search(t):
        return True
    clean_t = t.strip(" \t\r\n[]()\"'«»!?.:")
    if FRONTIER_MODEL_NAME_RE.fullmatch(clean_t):
        return True
    if FRONTIER_MODEL_NAME_RE.search(t):
        if LAUNCH_SIGNAL_RE.search(t):
            return True
        if LAUNCH_COLON_HEAD_RE.search(t) and not RESEARCH_RE.search(t):
            return True
        if summary and LAUNCH_SIGNAL_RE.search(str(summary)[:320]) and not RESEARCH_RE.search(t):
            return True
    return False


def classify_category(title: str, summary: str, default_cat: str) -> str:
    combined = f"{title} {summary}"
    if default_cat == "new_model" or is_major_model_launch_title(title, summary):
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


def compute_is_highlight(item: dict[str, Any]) -> bool:
    sid = str(item.get("source_id") or "")
    cat = str(item.get("category") or "")
    # 1. Lançamentos de grandes modelos têm sempre prioridade máxima nos Destaques
    if cat == "new_model" or sid == "openrouter_diff":
        return True
    if sid == "gh_llamacpp":
        return False
    if sid in ("gh_ollama", "gh_zed"):
        return True
    # 2. Estudos, papers teóricos e notas de investigação interna vão para "Tudo" (não poluem "Destaques")
    if cat == "research" or sid in RESEARCH_SOURCE_IDS:
        return False
    if sid in OFFICIAL_SOURCE_IDS:
        return True
    if sid in FAST_LAUNCH_SOURCE_IDS:
        return False
    if sid == "hacker_news":
        pts = int(item.get("hn_points") or (item.get("meta") or {}).get("points") or 0)
        url = str(item.get("url") or "")
        host = urllib.parse.urlsplit(url).netloc.lower().replace("www.", "")
        is_social = any(host == d or host.endswith("." + d) for d in HN_SOCIAL_DOMAINS)
        return pts >= HN_HIGHLIGHT_MIN_POINTS and not is_social
    return int(item.get("importance_score") or 0) >= 75


def make_item_id(canonical_url: str, title: str) -> str:
    basis = canonical_url or title.lower().strip()
    return "n_" + hashlib.sha256(basis.encode("utf-8")).hexdigest()[:14]


def _local_tag(tag: str) -> str:
    return tag.rsplit("}", 1)[-1].lower() if "}" in tag else tag.lower()


def extract_image_from_xml_node(node: ET.Element, desc_html: str, page_url: str) -> str:
    for child in node.iter():
        lt = _local_tag(child.tag)
        if lt in ("thumbnail", "content", "enclosure"):
            url_attr = child.attrib.get("url") or child.attrib.get("href") or ""
            mtype = (child.attrib.get("type") or "").lower()
            medium = (child.attrib.get("medium") or "").lower()
            if url_attr and (
                lt == "thumbnail"
                or medium == "image"
                or mtype.startswith("image/")
                or re.search(r"\.(?:png|jpe?g|webp|avif)(?:\?|$)", url_attr, re.IGNORECASE)
            ):
                clean = sanitize_image_url(url_attr, page_url)
                if clean:
                    return clean
        elif lt == "og":
            cand = child.attrib.get("image") or child.attrib.get("url") or (child.text or "")
            clean = sanitize_image_url(cand, page_url)
            if clean:
                return clean
    if desc_html:
        m = IMG_SRC_RE.search(desc_html)
        if m:
            clean = sanitize_image_url(m.group(1), page_url)
            if clean:
                return clean
    return ""


def extract_meta_from_html(chunk: str, base_url: str) -> tuple[str, str]:
    """Extrai (image_url, description) de um fragmento HTML já descodificado."""
    image_url = ""
    for pat in (META_OG_IMAGE_RE, META_OG_IMAGE_REV_RE, JSONLD_IMAGE_RE):
        m = pat.search(chunk)
        if m:
            clean = sanitize_image_url(m.group(1), base_url)
            if clean:
                image_url = clean
                break

    desc = ""
    for pat in (META_DESC_RE, META_DESC_REV_RE):
        m = pat.search(chunk)
        if m:
            cand = strip_html_text(m.group(1), max_len=240)
            if len(cand) >= 35 and not GENERIC_DESC_RE.search(cand):
                desc = cand
                break
    return image_url, desc


def _is_ip_public_global(ip_str: str) -> bool:
    try:
        ip = ipaddress.ip_address(ip_str)
    except ValueError:
        return False
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None:
        ip = ip.ipv4_mapped
    return bool(ip.is_global)


def _is_public_routable_url(url: str) -> bool:
    """Valida HTTPS + hostname que resolve exclusivamente para IPs públicos globais (anti-SSRF)."""
    try:
        parsed = urllib.parse.urlsplit(str(url or "").strip())
    except Exception:
        return False
    if parsed.scheme.lower() != "https" or not parsed.hostname:
        return False
    host = parsed.hostname.strip()
    port = parsed.port or 443
    try:
        ipaddress.ip_address(host)
        return _is_ip_public_global(host)
    except ValueError:
        pass
    try:
        infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except OSError:
        return False
    if not infos:
        return False
    for info in infos:
        sockaddr = info[4]
        if not sockaddr or not _is_ip_public_global(str(sockaddr[0])):
            return False
    return True


class _SafeRedirectHandler(urllib.request.HTTPRedirectHandler):
    """Bloqueia qualquer hop de redirect para HTTP ou IPs internos/loopback/link-local."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):  # noqa: ANN001, ANN201
        target_url = urllib.parse.urljoin(req.full_url, str(newurl or ""))
        if not _is_public_routable_url(target_url):
            raise urllib.error.URLError(f"Redirect bloqueado (SSRF): {target_url}")
        return super().redirect_request(req, fp, code, msg, headers, target_url)


def probe_page_metadata(url: str, timeout: float = 5.5) -> tuple[str, str]:
    """Lê até 120 KB com User-Agent de browser + gzip para obter og:image e og:description reais numa só ronda."""
    if not _is_public_routable_url(url):
        return "", ""
    low = url.lower()
    if any(x in low for x in ("news.ycombinator.com", "github.com/", "openrouter.ai/", ".pdf", "arxiv.org/pdf")):
        return "", ""
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": BROWSER_UA,
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "Accept-Language": "en-US,en;q=0.9",
            "Accept-Encoding": "gzip, identity",
        },
        method="GET",
    )
    opener = urllib.request.build_opener(_SafeRedirectHandler())
    try:
        with opener.open(req, timeout=timeout) as resp:
            final_url = resp.geturl() or url
            if not _is_public_routable_url(str(final_url)):
                return "", ""
            ctype = (resp.headers.get("Content-Type") or "").lower()
            if "text/html" not in ctype and "xhtml" not in ctype:
                return "", ""
            enc = (resp.headers.get("Content-Encoding") or "").lower()
            raw = resp.read(122_880)
            if "gzip" in enc or raw[:2] == b"\x1f\x8b":
                try:
                    raw = gzip.decompress(raw)
                except Exception:
                    try:
                        raw = zlib.decompressobj(16 + zlib.MAX_WBITS).decompress(raw)
                    except Exception:
                        pass
            chunk = raw.decode("utf-8", errors="ignore")
    except Exception:
        return "", ""

    return extract_meta_from_html(chunk, final_url)


def _needs_better_summary(it: dict[str, Any]) -> bool:
    s = str(it.get("summary") or "").strip()
    if len(s) < 28:
        return True
    if s.startswith(("Trending on Hacker News", "Hacker News discussion", "Featured article on ")):
        return True
    return False


def enrich_missing_metadata(
    items: list[dict[str, Any]],
    prev_image_map: dict[str, str],
    prev_desc_map: dict[str, str],
    *,
    max_probes: int = MAX_OG_PROBES_PER_RUN,
    timeout: float = 5.5,
) -> tuple[int, int]:
    official_queue: list[dict[str, Any]] = []
    other_queue: list[dict[str, Any]] = []

    for it in items:
        if not it.get("image_url"):
            cached_img = sanitize_image_url(prev_image_map.get(it["id"], ""))
            if cached_img:
                it["image_url"] = cached_img
        if _needs_better_summary(it):
            cached_desc = str(prev_desc_map.get(it["id"]) or "").strip()
            if cached_desc and not cached_desc.startswith(("Trending on Hacker News", "Hacker News discussion", "Featured article on ")):
                it["summary"] = cached_desc

        if it.get("source_id") in ("openrouter_diff", "gh_ollama", "gh_zed", "gh_llamacpp"):
            continue
        need_img = not bool(it.get("image_url"))
        need_desc = _needs_better_summary(it)
        if need_img or need_desc:
            if it.get("source_id") in OFFICIAL_SOURCE_IDS or it.get("category") == "new_model":
                official_queue.append(it)
            else:
                other_queue.append(it)

    to_probe = (official_queue + other_queue)[:max_probes]
    if not to_probe:
        return 0, 0

    found_imgs = 0
    found_descs = 0
    with concurrent.futures.ThreadPoolExecutor(max_workers=12) as pool:
        fut_map = {pool.submit(probe_page_metadata, it["url"], timeout): it for it in to_probe}
        for fut in concurrent.futures.as_completed(fut_map):
            it = fut_map[fut]
            try:
                img, desc = fut.result()
                if img and not it.get("image_url"):
                    it["image_url"] = img
                    found_imgs += 1
                if desc and _needs_better_summary(it):
                    it["summary"] = desc
                    found_descs += 1
            except Exception:
                pass
    return found_imgs, found_descs


# =========================================================================
# YOUTUBE AI CHANNELS (WorldofAI & AI Search — 100% Atom RSS Oficial)
# =========================================================================

def resolve_youtube_channel_id(handle: str, cached_id: str = "", timeout: float = 10.0) -> str:
    if cached_id and re.match(r"^UC[A-Za-z0-9_-]{20,}$", cached_id):
        return cached_id
    clean_handle = handle if handle.startswith("@") else f"@{handle}"
    url = f"https://www.youtube.com/{clean_handle}"
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": BROWSER_UA,
            "Accept-Language": "en-US,en;q=0.9",
            "Accept-Encoding": "gzip, identity",
            "Cookie": "CONSENT=YES+cb.20210328-17-p0.en+FX+999",
        },
        method="GET",
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        raw = resp.read(450_000)
        enc = (resp.headers.get("Content-Encoding") or "").lower()
        if "gzip" in enc or raw[:2] == b"\x1f\x8b":
            try:
                raw = gzip.decompress(raw)
            except Exception:
                raw = zlib.decompressobj(16 + zlib.MAX_WBITS).decompress(raw)
        text = raw.decode("utf-8", errors="ignore")

    for pat in (
        r'"externalId"\s*:\s*"(UC[A-Za-z0-9_-]{20,})"',
        r'<link[^>]+rel="canonical"[^>]+href="https://www\.youtube\.com/channel/(UC[A-Za-z0-9_-]{20,})"',
        r'<meta[^>]+itemprop="identifier"[^>]+content="(UC[A-Za-z0-9_-]{20,})"',
        r'"browseId"\s*:\s*"(UC[A-Za-z0-9_-]{20,})"',
    ):
        m = re.search(pat, text)
        if m:
            return m.group(1)
    raise ValueError(f"Não foi possível resolver channel_id do YouTube para {clean_handle}")


def parse_youtube_description(raw_desc: str) -> tuple[str, list[dict[str, str]]]:
    lines = [ln.strip() for ln in str(raw_desc or "").splitlines()]
    chapters: list[dict[str, str]] = []
    clean_sentences: list[str] = []
    skip_rest = False

    for ln in lines:
        if not ln:
            continue
        if re.search(r"(?:here['’]s\s+my\s+equipment|my\s+gear\s*:|business\s+inquiries)", ln, re.IGNORECASE):
            skip_rest = True
            continue
        if skip_rest or YT_SPAM_LINE_RE.search(ln) or YT_HASHTAG_LINE_RE.match(ln):
            continue
        m_ch = YT_CHAPTER_RE.match(ln)
        if m_ch:
            ts = m_ch.group(1)
            lbl = re.sub(r"https?://\S+", "", m_ch.group(2)).strip(" -–—:|")
            if lbl and len(lbl) >= 3 and not YT_SPAM_LINE_RE.search(lbl) and len(chapters) < 7:
                chapters.append({"time": ts, "label": lbl[:90]})
            continue
        no_url = re.sub(r"https?://\S+", "", ln).strip(" -–—•|:")
        if len(no_url) < 22:
            continue
        if no_url.startswith("#") and len(no_url.split()) <= 5:
            continue
        clean_sentences.append(no_url)
        if sum(len(s) for s in clean_sentences) >= 260:
            break

    summary = " ".join(clean_sentences)
    summary = re.sub(r"\s+", " ", summary).strip()
    if len(summary) > 250:
        summary = summary[:249].rstrip(" ,;:-") + "…"
    if not summary and chapters:
        summary = "Topics: " + " · ".join(c["label"] for c in chapters[:4])
    return summary, chapters


def parse_youtube_atom(xml_bytes: bytes, cfg: dict[str, Any]) -> list[dict[str, Any]]:
    root = ET.fromstring(xml_bytes)
    videos: list[dict[str, Any]] = []

    for entry in root.findall("{*}entry"):
        vid = (entry.findtext("{*}videoId") or "").strip()
        title = (entry.findtext("{*}title") or "").strip()
        pub_raw = entry.findtext("{*}published") or entry.findtext("{*}updated") or ""
        link = ""
        for lk in entry.findall("{*}link"):
            href = lk.attrib.get("href", "")
            if href:
                link = href
                break
        if "/shorts/" in link or "#shorts" in title.lower():
            continue
        dt = parse_any_date(pub_raw)
        if not vid or not title or dt is None:
            continue

        desc_raw = ""
        thumb = f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg"
        views = 0
        for child in entry.iter():
            lt = _local_tag(child.tag)
            if lt == "description" and child.text:
                desc_raw = child.text
            elif lt == "thumbnail" and child.attrib.get("url"):
                cand = sanitize_image_url(child.attrib["url"])
                if cand:
                    thumb = cand
            elif lt == "statistics" and child.attrib.get("views"):
                try:
                    views = int(child.attrib["views"])
                except ValueError:
                    views = 0

        summary, chapters = parse_youtube_description(desc_raw)
        combined_text = f"{title} {summary} " + " ".join(c["label"] for c in chapters)
        models = extract_models_mentioned(combined_text)
        entities = extract_entities(combined_text)

        videos.append({
            "id": f"yt_{vid}",
            "video_id": vid,
            "title": title[:220],
            "url": f"https://www.youtube.com/watch?v={vid}",
            "thumbnail": thumb,
            "published_at": dt.replace(microsecond=0).isoformat().replace("+00:00", "Z"),
            "channel_id": cfg["id"],
            "channel_name": cfg["channel_name"],
            "channel_handle": cfg["handle"],
            "channel_url": cfg["channel_url"],
            "views": views,
            "models_mentioned": models,
            "entities": entities,
            "chapters": chapters,
            "summary": summary or f"Latest AI video breakdown by {cfg['channel_name']}.",
        })
        if len(videos) >= int(cfg.get("max_videos") or 8):
            break

    return videos


def fetch_youtube_channels(
    prev_news: dict[str, Any] | None,
    timeout: float = 12.0,
) -> tuple[list[dict[str, Any]], dict[str, str], dict[str, Any]]:
    prev_ch_ids = dict((prev_news or {}).get("youtube_channel_ids") or {})
    prev_vids_by_ch: dict[str, list[dict[str, Any]]] = {}
    for v in (prev_news or {}).get("youtube_videos") or []:
        if isinstance(v, dict) and v.get("channel_id"):
            prev_vids_by_ch.setdefault(v["channel_id"], []).append(v)

    all_videos: list[dict[str, Any]] = []
    health: dict[str, Any] = {}
    resolved_ids = dict(prev_ch_ids)
    now_iso = utc_now_iso()

    for cfg in YOUTUBE_CHANNELS:
        cid_key = cfg["id"]
        try:
            uc_id = resolve_youtube_channel_id(
                cfg["handle"],
                cached_id=resolved_ids.get(cid_key, "") or cfg.get("channel_id", ""),
                timeout=timeout,
            )
            resolved_ids[cid_key] = uc_id
            feed_url = f"https://www.youtube.com/feeds/videos.xml?channel_id={urllib.parse.quote(uc_id)}"
            raw, _ = http_get_bytes(feed_url, timeout=timeout)
            vids = parse_youtube_atom(raw, cfg)
            all_videos.extend(vids)
            health[cid_key] = {
                "status": "ok",
                "count": len(vids),
                "uc_id": uc_id,
                "last_ok_at": now_iso,
            }
        except Exception as exc:
            prev_list = prev_vids_by_ch.get(cid_key, [])
            all_videos.extend(prev_list)
            health[cid_key] = {
                "status": "stale" if prev_list else "error",
                "count": len(prev_list),
                "error": str(exc)[:200],
            }

    all_videos.sort(key=lambda v: str(v.get("published_at") or ""), reverse=True)
    return all_videos[:20], resolved_ids, health


# =========================================================================
# RSS / GITHUB / HN / OPENROUTER DIFF
# =========================================================================

def parse_rss_or_atom(xml_bytes: bytes, cfg: dict[str, Any]) -> list[dict[str, Any]]:
    root = ET.fromstring(xml_bytes)
    items: list[dict[str, Any]] = []
    tag_name = _local_tag(root.tag)

    frontier_only = bool(cfg.get("frontier_only"))

    def _build_rss_item(title: str, url: str, dt: datetime, summary: str, image_url: str) -> dict[str, Any] | None:
        if frontier_only:
            if not is_major_model_launch_title(title, summary):
                return None
            cat = "new_model"
            ents = extract_entities(f"{title} {summary}", "")
            company = ents[0] if ents else cfg["company"]
            imp = int(cfg["base_importance"])
        else:
            cat = classify_category(title, summary, cfg["default_category"])
            ents = extract_entities(f"{title} {summary}", cfg["company"])
            company = cfg["company"]
            imp = min(100, cfg["base_importance"] + (8 if cat == "new_model" else 0))
        return {
            "id": make_item_id(url, title),
            "title": title[:220],
            "url": url,
            "image_url": image_url,
            "summary": summary,
            "published_at": dt.replace(microsecond=0).isoformat().replace("+00:00", "Z"),
            "category": cat,
            "source_id": cfg["id"],
            "source_name": cfg["source_name"],
            "company": company,
            "entities": ents,
            "importance_score": imp,
            "related_sources": [],
        }

    if tag_name == "feed":
        for entry in root.findall("{*}entry")[: cfg["max_items"]]:
            title = (entry.findtext("{*}title") or "").strip()
            link = ""
            for lk in entry.findall("{*}link"):
                href = lk.attrib.get("href", "")
                rel = lk.attrib.get("rel", "alternate")
                if href and (rel == "alternate" or not link):
                    link = href
            pub_raw = entry.findtext("{*}published") or entry.findtext("{*}updated") or ""
            sum_raw = entry.findtext("{*}summary") or ""
            cnt_raw = entry.findtext("{*}content") or ""
            desc_raw = sum_raw or cnt_raw
            dt = parse_any_date(pub_raw)
            url = canonicalize_url(link)
            if not title or not url or dt is None:
                continue
            summary = strip_html_text(desc_raw)
            image_url = extract_image_from_xml_node(entry, f"{sum_raw} {cnt_raw}", url)
            built = _build_rss_item(title, url, dt, summary, image_url)
            if built is not None:
                items.append(built)
    else:
        channel = root.find("channel")
        nodes = channel.findall("item") if channel is not None else root.findall(".//item")
        for node in nodes[: cfg["max_items"]]:
            title = (node.findtext("title") or "").strip()
            link = (node.findtext("link") or node.findtext("guid") or "").strip()
            pub_raw = node.findtext("pubDate") or node.findtext("{*}date") or ""
            desc_raw = node.findtext("description") or node.findtext("{*}encoded") or ""
            content_raw = node.findtext("{*}encoded") or ""
            dt = parse_any_date(pub_raw)
            url = canonicalize_url(link)
            if not title or not url or dt is None:
                continue
            summary = strip_html_text(desc_raw)
            image_url = extract_image_from_xml_node(node, f"{desc_raw} {content_raw}", url)
            built = _build_rss_item(title, url, dt, summary, image_url)
            if built is not None:
                items.append(built)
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
            summary = strip_html_text(rel.get("body") or "", max_len=210)
            items.append({
                "id": make_item_id(link, title),
                "title": title[:220],
                "url": link,
                "image_url": "",
                "summary": summary or f"New release {tag} published on GitHub ({repo}).",
                "published_at": dt.replace(microsecond=0).isoformat().replace("+00:00", "Z"),
                "category": cfg["category"],
                "source_id": cfg["id"],
                "source_name": cfg["source_name"],
                "company": cfg["company"],
                "entities": extract_entities(f"{title} {summary}", cfg["company"]),
                "importance_score": 74 if cfg["id"] != "gh_llamacpp" else 56,
                "meta": {"tag": tag or name, "repo": repo},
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
                "base_importance": 74 if cfg["id"] != "gh_llamacpp" else 56,
            },
        )
        for it in parsed:
            low_t = it["title"].lower()
            if cfg["skip_prerelease"] and any(x in low_t for x in ("nightly", "collab-staging", "-rc", "alpha", "beta")):
                continue
            tag = it["title"].strip()
            if cfg["company"].lower() not in low_t:
                it["title"] = f"{cfg['company']} {it['title']}"
            it["image_url"] = ""
            it["meta"] = {"tag": tag, "repo": repo}
            items.append(it)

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

    # Passagem 1: Via rápida para grandes lançamentos de modelos (>= 100 pts, filtro rigoroso de lançamento)
    # Passagem 2: Curadoria geral AI/LLM (>= 300 pts)
    query_plan: list[tuple[str, int, bool]] = (
        [(q, HN_FRONTIER_MIN_POINTS, True) for q in HN_FRONTIER_QUERIES]
        + [(q, HN_MIN_POINTS, False) for q in HN_QUERIES]
    )

    for q, min_pts, launch_only in query_plan:
        url = (
            "https://hn.algolia.com/api/v1/search_by_date?"
            + urllib.parse.urlencode({
                "query": q,
                "tags": "story",
                "numericFilters": f"points>={min_pts}",
                "restrictSearchableAttributes": "title",
                "hitsPerPage": "15" if launch_only else "20",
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
            raw_link = canonicalize_url(hit.get("url") or "")
            if not raw_link or not is_valid_hn_ai_title(title, raw_link):
                continue
            if launch_only and not is_major_model_launch_title(title):
                continue
            seen_oids.add(oid)
            dt = parse_any_date(hit.get("created_at"))
            if dt is None:
                continue
            hn_url = f"https://news.ycombinator.com/item?id={oid}"
            pts = int(hit.get("points") or 0)
            cmts = int(hit.get("num_comments") or 0)
            cat = "new_model" if launch_only else classify_category(title, "", "company_product")
            base_imp = min(78, 56 + int(min(pts, 1200) / 55))
            imp = max(base_imp, 88) if cat == "new_model" else base_imp
            host = urllib.parse.urlsplit(raw_link).netloc.replace("www.", "")
            ents = extract_entities(title)
            items.append({
                "id": make_item_id(raw_link, title),
                "title": title[:220],
                "url": raw_link,
                "image_url": "",
                "summary": f"Featured article on {host} ({pts} upvotes · {cmts} comments on Hacker News).",
                "published_at": dt.replace(microsecond=0).isoformat().replace("+00:00", "Z"),
                "category": cat,
                "source_id": "hacker_news",
                "source_name": host or "Hacker News",
                "company": ents[0] if ents else "Community",
                "entities": ents,
                "importance_score": imp,
                "hn_points": pts,
                "hn_comments": cmts,
                "hn_url": hn_url,
                "meta": {"points": pts, "comments": cmts, "domain": host},
                "related_sources": [{"name": "HN Thread", "url": hn_url}],
            })

    if ok_queries == 0 and last_err is not None:
        raise last_err
    items.sort(
        key=lambda x: (
            1 if x.get("category") == "new_model" else 0,
            int(x.get("hn_points") or 0),
            str(x.get("published_at") or ""),
        ),
        reverse=True,
    )
    return items[:MAX_HN_ITEMS]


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
        created_iso = str(m.get("created_iso") or "").strip()
        if prov not in frontier_providers:
            continue
        if is_cold_start:
            if not rdate or rdate < cutoff_14d:
                continue
        else:
            if mid in prev_known:
                continue

        prov_info = providers_cfg.get(prov) or {}
        prov_name = prov_info.get("name") or prov.title()
        ctx_len = m.get("context_length")
        blended = (m.get("pricing") or {}).get("blended_per_1m")
        is_ow = bool(m.get("is_open_weight"))
        bits = []
        if ctx_len:
            ctx_lbl = f"{int(ctx_len) // 1_000_000}M" if int(ctx_len) >= 1_000_000 else f"{int(ctx_len) // 1000}k"
            bits.append(f"{ctx_lbl} context window")
        if blended is not None:
            bits.append(f"${blended}/1M blended")
        if is_ow:
            bits.append("Open-Weight")
        detail = " · ".join(bits) if bits else "Frontier model newly listed on OpenRouter"
        url = f"https://openrouter.ai/{mid}"
        model_name = str(m.get("name") or mid)
        title = f"{prov_name} releases {model_name}" if prov_name.lower() not in model_name.lower() else f"New Release: {model_name}"
        pub_iso = created_iso or (f"{rdate}T12:00:00Z" if rdate else utc_now_iso())

        items.append({
            "id": make_item_id(url, title),
            "title": title[:220],
            "url": url,
            "image_url": "",
            "summary": f"{detail}. Now available for testing and API integration.",
            "published_at": pub_iso,
            "category": "new_model",
            "source_id": "openrouter_diff",
            "source_name": "Model Release Radar",
            "company": prov_name,
            "entities": extract_entities(f"{prov_name} {model_name}", prov_name),
            "importance_score": 94,
            "meta": {
                "provider": prov,
                "color": prov_info.get("color") or "#facc15",
                "logo": prov_info.get("logo"),
                "context_length": ctx_len,
                "blended_per_1m": blended,
                "is_open_weight": is_ow,
            },
            "related_sources": [],
        })
        if is_cold_start and len(items) >= 12:
            break

    merged_known = sorted(prev_known | set(current_ids))
    return items, merged_known


def deduplicate_and_rank_news(items: list[dict[str, Any]], *, retention_days: int = RETENTION_DAYS) -> list[dict[str, Any]]:
    cutoff_dt = datetime.now(timezone.utc) - timedelta(days=retention_days)
    recent: list[tuple[float, dict[str, Any]]] = []
    for it in items:
        dt = parse_any_date(it.get("published_at"))
        if dt is None or dt < cutoff_dt:
            continue
        recent.append((dt.timestamp(), it))

    recent.sort(key=lambda pair: (int(pair[1].get("importance_score") or 0), pair[0]), reverse=True)

    deduped: list[tuple[float, dict[str, Any]]] = []
    by_url: dict[str, dict[str, Any]] = {}

    for ts, it in recent:
        u = it.get("url") or ""
        if u and u in by_url:
            parent = by_url[u]
            if not parent.get("image_url") and it.get("image_url"):
                parent["image_url"] = it["image_url"]
            if it["source_name"] != parent["source_name"]:
                rel = parent.setdefault("related_sources", [])
                alt_url = it.get("hn_url") or u
                if len(rel) < 4 and not any(r.get("url") == alt_url for r in rel):
                    rel.append({"name": it["source_name"], "url": alt_url})
            continue

        dup_target = None
        for ets, existing in deduped:
            if is_same_event_cluster(it, ts, existing, ets):
                dup_target = existing
                break

        if dup_target is not None:
            if not dup_target.get("image_url") and it.get("image_url"):
                dup_target["image_url"] = it["image_url"]
            rel = dup_target.setdefault("related_sources", [])
            alt_url = it.get("hn_url") or u
            if len(rel) < 4 and alt_url and not any(r.get("url") == alt_url for r in rel):
                lbl = "Hacker News" if it.get("source_id") == "hacker_news" else it["source_name"]
                rel.append({"name": lbl, "url": alt_url})
            continue

        copy_it = dict(it)
        copy_it["related_sources"] = list(it.get("related_sources") or [])
        copy_it["is_highlight"] = compute_is_highlight(copy_it)
        deduped.append((ts, copy_it))
        if u:
            by_url[u] = copy_it

    deduped.sort(key=lambda pair: (pair[0], int(pair[1].get("importance_score") or 0)), reverse=True)
    return [pair[1] for pair in deduped[:MAX_NEWS_ITEMS]]


def run_fetch_news(
    *,
    out_dir: Path,
    prev_dir: Path | None = None,
    benchmarks_json: Path | None = None,
    registry_path: Path | None = None,
    timeout: float = 12.0,
    skip_og_probe: bool = False,
    skip_youtube: bool = False,
) -> dict[str, Any]:
    registry = load_registry(registry_path)
    prev_news = load_json_safe(prev_dir / "news_feed.json") if prev_dir else None
    bm_path = benchmarks_json or (out_dir / "benchmarks_live.json")
    benchmarks_live = load_json_safe(bm_path)

    prev_items_by_source: dict[str, list[dict[str, Any]]] = {}
    prev_image_map: dict[str, str] = {}
    prev_desc_map: dict[str, str] = {}
    for it in (prev_news or {}).get("items") or []:
        if isinstance(it, dict):
            if it.get("source_id"):
                prev_items_by_source.setdefault(it["source_id"], []).append(it)
            if it.get("id") and it.get("image_url"):
                clean_img = sanitize_image_url(str(it["image_url"]))
                if clean_img:
                    prev_image_map[it["id"]] = clean_img
            if it.get("id") and it.get("summary") and not _needs_better_summary(it):
                prev_desc_map[it["id"]] = str(it["summary"])

    all_items: list[dict[str, Any]] = []
    sources_health: dict[str, Any] = {}
    now_iso = utc_now_iso()

    # 1. Novos modelos via OpenRouter diff
    new_model_items, known_or_ids = detect_new_models(benchmarks_live, prev_news, registry)
    all_items.extend(prev_items_by_source.get("openrouter_diff", []))
    all_items.extend(new_model_items)
    sources_health["openrouter_diff"] = {
        "status": "ok" if benchmarks_live else "stale",
        "new_detected": len(new_model_items),
        "last_ok_at": now_iso if benchmarks_live else "",
    }

    # 2. RSS Feeds oficiais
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

    # 4. Hacker News Algolia (curado, >= 300 pts, sem drama/social)
    try:
        hn_items = fetch_hn_algolia(timeout=timeout)
        all_items.extend(hn_items)
        sources_health["hacker_news"] = {"status": "ok", "count": len(hn_items), "last_ok_at": now_iso}
    except Exception as exc:
        prev_list = [
            it
            for it in prev_items_by_source.get("hacker_news", [])
            if is_valid_hn_ai_title(it.get("title") or "", it.get("url") or "")
        ]
        all_items.extend(prev_list)
        sources_health["hacker_news"] = {
            "status": "stale" if prev_list else "error",
            "count": len(prev_list),
            "error": str(exc)[:200],
        }

    # 5. YouTube AI Channels (WorldofAI & AI Search)
    if skip_youtube:
        yt_videos = list((prev_news or {}).get("youtube_videos") or [])
        yt_ch_ids = dict((prev_news or {}).get("youtube_channel_ids") or {})
    else:
        yt_videos, yt_ch_ids, yt_health = fetch_youtube_channels(prev_news, timeout=timeout)
        sources_health.update(yt_health)

    final_items = deduplicate_and_rank_news(all_items)

    # 6. Enriquecer fotos (og:image) + descrições reais (og:description) numa só passagem
    if not skip_og_probe:
        enrich_missing_metadata(final_items, prev_image_map, prev_desc_map, max_probes=MAX_OG_PROBES_PER_RUN, timeout=5.5)

    # 6b. Reclassificar após obter og:description real (ex.: "Grok 5" com "Our new frontier model...")
    for it in final_items:
        if it.get("category") != "new_model" and is_major_model_launch_title(it.get("title") or "", it.get("summary") or ""):
            it["category"] = "new_model"
            it["importance_score"] = max(int(it.get("importance_score") or 0), 90)
            it["is_highlight"] = True
            ents = extract_entities(f"{it.get('title') or ''} {it.get('summary') or ''}", it.get("company") or "")
            if ents:
                it["entities"] = ents
                if not it.get("company") or it.get("company") == "Community":
                    it["company"] = ents[0]

    category_counts: dict[str, int] = {}
    with_images = 0
    highlights_count = 0
    for it in final_items:
        cat = it.get("category") or "company_product"
        category_counts[cat] = category_counts.get(cat, 0) + 1
        if it.get("image_url"):
            with_images += 1
        if it.get("is_highlight"):
            highlights_count += 1

    feed_payload = {
        "schema_version": 1,
        "generated_at": now_iso,
        "total": len(final_items),
        "highlights_count": highlights_count,
        "with_images": with_images,
        "youtube_count": len(yt_videos),
        "category_counts": category_counts,
        "sources_health": sources_health,
        "known_openrouter_ids": known_or_ids,
        "youtube_channel_ids": yt_ch_ids,
        "youtube_videos": yt_videos,
        "items": final_items,
    }

    out_dir.mkdir(parents=True, exist_ok=True)
    atomic_write_json(out_dir / "news_feed.json", feed_payload)
    return feed_payload


def main() -> None:
    parser = argparse.ArgumentParser(description="Coletor Curado 24/7 de Novidades IA & YouTube (live-data).")
    parser.add_argument("--out-dir", type=Path, required=True, help="Diretório de saída de news_feed.json")
    parser.add_argument("--prev-dir", type=Path, default=None, help="Diretório da branch live-data anterior")
    parser.add_argument("--benchmarks-json", type=Path, default=None, help="Caminho para benchmarks_live.json gerado antes")
    parser.add_argument("--registry", type=Path, default=DEFAULT_REGISTRY_PATH, help="Caminho para data/model_registry.json")
    parser.add_argument("--timeout", type=float, default=12.0, help="Timeout HTTP em segundos (default: 12)")
    parser.add_argument("--skip-og-probe", action="store_true", help="Não sondar og:image / og:description externo")
    parser.add_argument("--skip-youtube", action="store_true", help="Não recolher canais YouTube")
    args = parser.parse_args()

    feed = run_fetch_news(
        out_dir=args.out_dir.resolve(),
        prev_dir=args.prev_dir.resolve() if args.prev_dir else None,
        benchmarks_json=args.benchmarks_json.resolve() if args.benchmarks_json else None,
        registry_path=args.registry.resolve(),
        timeout=args.timeout,
        skip_og_probe=args.skip_og_probe,
        skip_youtube=args.skip_youtube,
    )
    print(
        f"[OK] news_feed.json: {feed['total']} novidades ({feed.get('highlights_count', 0)} destaques · "
        f"{feed.get('with_images', 0)} c/ foto) | {feed.get('youtube_count', 0)} vídeos YouTube | {feed['category_counts']}"
    )


if __name__ == "__main__":
    main()
