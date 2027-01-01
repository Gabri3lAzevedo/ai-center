#!/usr/bin/env python3
"""
AI Center v7.15 — Coletor 24/7 de Benchmarks & Líder Atual (scripts/fetch_benchmarks.py)
Fontes ativas validadas (HTTP 200, zero API keys, zero dependências externas):
  1. OpenRouter Models API (catálogo, preços $/1M, contexto, open-weight, Artificial Analysis & Design Arena)
  2. LiveBench 2.0 (descoberta automática de data -> table.csv, categories.json, breakdown.json)
  3. LMArena via Hugging Face datasets-server /rows (text/latest, webdev/latest, agent/latest)
Inclui circuit-breaker por fonte, normalização de modelos, índice composto 0-100, fronteira de Pareto e histórico diário.
"""

from __future__ import annotations

import argparse
import csv
import io
import json
import math
import re
import sys
import urllib.parse
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from ai_intel_common import (  # noqa: E402
    DEFAULT_REGISTRY_PATH,
    atomic_write_json,
    canonicalize_model_name,
    effort_rank,
    http_get_bytes,
    http_get_json,
    is_ignored_openrouter_id,
    load_json_safe,
    load_registry,
    slugify_model_part,
    utc_now_iso,
    utc_today_str,
)

OPENROUTER_MODELS_URL = "https://openrouter.ai/api/v1/models"
LIVEBENCH_HOME_URL = "https://livebench.ai/"
LIVEBENCH_FALLBACK_DATE = "20261216"
LMARENA_ROWS_BASE = "https://datasets-server.huggingface.co/rows"

MIN_MODELS_OPENROUTER = 50
MIN_MODELS_LIVEBENCH = 10
MIN_MODELS_LMARENA_TEXT = 50


def safe_float(val: Any) -> float | None:
    if val is None or isinstance(val, bool):
        return None
    try:
        f = float(str(val).strip())
        return f if math.isfinite(f) else None
    except (ValueError, TypeError):
        return None


def parse_openrouter_pricing(pricing_obj: Any) -> dict[str, float | None]:
    if not isinstance(pricing_obj, dict):
        return {"input_per_1m": None, "output_per_1m": None, "blended_per_1m": None}
    p_in = safe_float(pricing_obj.get("prompt"))
    p_out = safe_float(pricing_obj.get("completion"))
    if p_in is None or p_in < 0:
        in_1m = None
    else:
        in_1m = round(p_in * 1_000_000.0, 4)
    if p_out is None or p_out < 0:
        out_1m = None
    else:
        out_1m = round(p_out * 1_000_000.0, 4)
    if in_1m is not None and out_1m is not None:
        blended = round((3.0 * in_1m + out_1m) / 4.0, 4)
    elif in_1m is not None:
        blended = in_1m
    else:
        blended = out_1m
    return {"input_per_1m": in_1m, "output_per_1m": out_1m, "blended_per_1m": blended}


def _extract_numeric_score(val: Any) -> float | None:
    direct = safe_float(val)
    if direct is not None:
        return direct
    if isinstance(val, dict):
        for k in ("score", "elo", "rating", "overall", "index", "value"):
            cand = safe_float(val.get(k))
            if cand is not None:
                return cand
    if isinstance(val, list) and val:
        nums = [_extract_numeric_score(item) for item in val]
        clean = [x for x in nums if x is not None]
        if clean:
            return round(sum(clean) / len(clean), 2)
    return None


def fetch_openrouter_source(registry: dict[str, Any], timeout: float) -> dict[str, Any]:
    payload = http_get_json(OPENROUTER_MODELS_URL, timeout=timeout)
    raw_list = payload.get("data") if isinstance(payload, dict) else None
    if not isinstance(raw_list, list) or len(raw_list) < MIN_MODELS_OPENROUTER:
        raise ValueError(f"OpenRouter devolveu apenas {len(raw_list or [])} modelos.")

    models: dict[str, dict[str, Any]] = {}
    slug_index: dict[str, str] = {}
    known_ids: list[str] = []
    recent_frontier: list[dict[str, Any]] = []
    cutoff_ts = (datetime.now(timezone.utc) - timedelta(days=30)).timestamp()
    frontier_providers = set(registry.get("frontier_providers") or [])

    for item in raw_list:
        if not isinstance(item, dict):
            continue
        raw_id = str(item.get("id") or "").strip()
        if is_ignored_openrouter_id(raw_id):
            continue
        known_ids.append(raw_id)

        canonical_id, _eff = canonicalize_model_name(raw_id, registry)
        provider = canonical_id.split("/", 1)[0]
        raw_name = str(item.get("name") or raw_id).strip()
        display_name = raw_name.split(":", 1)[1].strip() if ":" in raw_name else raw_name

        created_ts = safe_float(item.get("created"))
        release_date = ""
        if created_ts and created_ts > 1_500_000_000:
            release_date = datetime.fromtimestamp(created_ts, timezone.utc).strftime("%Y-%m-%d")

        pricing = parse_openrouter_pricing(item.get("pricing"))
        ctx_len = int(safe_float(item.get("context_length")) or 0) or None
        is_open = bool(item.get("is_open_weight", False))

        bm = item.get("benchmarks") if isinstance(item.get("benchmarks"), dict) else {}
        aa_raw = bm.get("artificial_analysis") if isinstance(bm.get("artificial_analysis"), dict) else {}
        aa_ii = safe_float(aa_raw.get("intelligence_index"))
        aa_cai = safe_float(aa_raw.get("coding_agent_index"))
        aa_math = safe_float(aa_raw.get("math_index"))
        aa_coding = safe_float(aa_raw.get("coding_index"))
        design_arena = _extract_numeric_score(bm.get("design_arena"))

        entry = {
            "canonical_id": canonical_id,
            "openrouter_id": raw_id,
            "name": display_name,
            "full_name": raw_name,
            "provider": provider,
            "release_date": release_date,
            "context_length": ctx_len,
            "is_open_weight": is_open,
            "pricing": pricing,
            "aa": {
                "intelligence_index": aa_ii,
                "coding_agent_index": aa_cai,
                "coding_index": aa_coding,
                "math_index": aa_math,
            },
            "design_arena": design_arena,
        }

        # Se múltiplos IDs colapsarem no mesmo canonical_id, preserva sempre métricas de benchmark existentes
        prev = models.get(canonical_id)
        if prev is None:
            models[canonical_id] = entry
        else:
            prev_has_ii = prev["aa"]["intelligence_index"] is not None
            cur_has_ii = aa_ii is not None
            prefer_cur = (cur_has_ii and not prev_has_ii) or (
                cur_has_ii == prev_has_ii and release_date > (prev.get("release_date") or "")
            )
            if prefer_cur:
                for ak in ("intelligence_index", "coding_agent_index", "coding_index", "math_index"):
                    if entry["aa"][ak] is None and prev["aa"][ak] is not None:
                        entry["aa"][ak] = prev["aa"][ak]
                if entry["design_arena"] is None and prev["design_arena"] is not None:
                    entry["design_arena"] = prev["design_arena"]
                models[canonical_id] = entry
            else:
                for ak in ("intelligence_index", "coding_agent_index", "coding_index", "math_index"):
                    if prev["aa"][ak] is None and entry["aa"][ak] is not None:
                        prev["aa"][ak] = entry["aa"][ak]
                if prev["design_arena"] is None and entry["design_arena"] is not None:
                    prev["design_arena"] = entry["design_arena"]

        # Alimentar índice de cruzamento para LiveBench e LMArena
        slug_only = canonical_id.split("/", 1)[1]
        slug_index[canonical_id] = canonical_id
        slug_index[slug_only] = canonical_id
        if item.get("canonical_slug"):
            cslug = slugify_model_part(str(item["canonical_slug"]))
            slug_index[cslug] = canonical_id
            if "/" in cslug:
                slug_index[cslug.split("/", 1)[1]] = canonical_id
        name_slug = slugify_model_part(display_name)
        if name_slug and name_slug not in slug_index:
            slug_index[name_slug] = canonical_id

        if created_ts and created_ts >= cutoff_ts and provider in frontier_providers:
            created_iso = datetime.fromtimestamp(created_ts, timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
            recent_frontier.append({
                "id": raw_id,
                "canonical_id": canonical_id,
                "name": display_name,
                "provider": provider,
                "release_date": release_date,
                "created_iso": created_iso,
                "context_length": ctx_len,
                "is_open_weight": is_open,
                "pricing": pricing,
            })

    recent_frontier.sort(key=lambda x: x.get("release_date") or "", reverse=True)
    return {
        "models": models,
        "slug_index": slug_index,
        "known_ids": sorted(set(known_ids)),
        "recent_frontier": recent_frontier[:40],
        "count": len(raw_list),
    }


def discover_livebench_date(prev_date: str | None, timeout: float) -> str:
    fallback = prev_date or LIVEBENCH_FALLBACK_DATE
    try:
        html_bytes, _ = http_get_bytes(LIVEBENCH_HOME_URL, timeout=timeout)
        html_text = html_bytes.decode("utf-8", errors="replace")
        script_srcs = re.findall(r'<script[^>]+src="([^"]+\.js)"', html_text, re.IGNORECASE)
        for src in script_srcs[:6]:
            js_url = urllib.parse.urljoin(LIVEBENCH_HOME_URL, src)
            try:
                js_bytes, _ = http_get_bytes(js_url, timeout=timeout)
                js_text = js_bytes.decode("utf-8", errors="replace")
                dates = re.findall(r'"(202[5-9](?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01]))"', js_text)
                if dates:
                    return max(dates)
            except Exception:
                continue
    except Exception:
        pass
    return fallback


def fetch_livebench_source(
    registry: dict[str, Any],
    slug_index: dict[str, str],
    prev_date: str | None,
    timeout: float,
) -> dict[str, Any]:
    release_date = discover_livebench_date(prev_date, timeout=min(timeout, 10.0))
    base = f"https://livebench.ai/data/{release_date}"
    csv_bytes, _ = http_get_bytes(f"{base}/table.csv", timeout=timeout)
    cats_obj = http_get_json(f"{base}/categories.json", timeout=timeout)

    breakdown: dict[str, Any] = {}
    try:
        bd = http_get_json(f"{base}/breakdown.json", timeout=timeout)
        if isinstance(bd, dict):
            breakdown = bd
    except Exception:
        breakdown = {}

    weights_raw = cats_obj.get("_overall_weights") if isinstance(cats_obj, dict) else {}
    norm_weights: dict[str, float] = {}
    if isinstance(weights_raw, dict):
        for k, v in weights_raw.items():
            w = safe_float(v)
            if w is not None and w > 0:
                norm_weights[slugify_model_part(k).replace("-", "_")] = w

    reader = csv.DictReader(io.StringIO(csv_bytes.decode("utf-8", errors="replace")))
    rows_out: dict[str, dict[str, Any]] = {}
    raw_count = 0

    for row in reader:
        raw_model = str(row.get("model") or "").strip()
        if not raw_model:
            continue
        raw_count += 1
        canonical_id, effort = canonicalize_model_name(raw_model, registry, known_slug_index=slug_index)

        metrics: dict[str, float | None] = {}
        for col, val in row.items():
            if not col or col.strip().lower() == "model":
                continue
            key = slugify_model_part(col).replace("-", "_")
            num = safe_float(val)
            # No LiveBench 2.0, 0.0 indica frequentemente categoria não avaliada
            if num is not None and num <= 0.0:
                num = None
            elif num is not None and (num < 0.0 or num > 100.0):
                num = None
            metrics[key] = round(num, 2) if num is not None else None

        # Calcular overall ponderado usando _overall_weights de categories.json
        w_sum = 0.0
        w_tot = 0.0
        for k, v in metrics.items():
            if v is None:
                continue
            w = norm_weights.get(k, 1.0)
            w_sum += v * w
            w_tot += w
        overall = round(w_sum / w_tot, 2) if w_tot > 0 else None

        entry = {
            "raw_model": raw_model,
            "effort_tier": effort,
            "overall": overall,
            "coding": metrics.get("coding"),
            "long_agentic": metrics.get("long_agentic"),
            "reasoning": metrics.get("reasoning"),
            "data_analysis": metrics.get("data_analysis"),
            "research": metrics.get("research"),
            "design": metrics.get("design"),
            "browser": metrics.get("browser"),
            "release_date": release_date,
        }
        prev = rows_out.get(canonical_id)
        if prev is None or (overall or -1) > (prev.get("overall") or -1):
            rows_out[canonical_id] = entry

    if raw_count < MIN_MODELS_LIVEBENCH:
        raise ValueError(f"LiveBench 2.0 devolveu apenas {raw_count} modelos.")

    return {
        "release_date": release_date,
        "models": rows_out,
        "count": raw_count,
        "has_breakdown": bool(breakdown),
    }


def _fetch_lmarena_rows(config: str, *, max_pages: int, only_overall: bool, timeout: float) -> tuple[list[dict[str, Any]], str]:
    collected: list[dict[str, Any]] = []
    publish_date = ""
    for page in range(max_pages):
        offset = page * 100
        url = f"{LMARENA_ROWS_BASE}?dataset=lmarena-ai/leaderboard-dataset&config={urllib.parse.quote(config)}&split=latest&offset={offset}&length=100"
        data = http_get_json(url, timeout=timeout)
        rows = data.get("rows") if isinstance(data, dict) else None
        if not isinstance(rows, list) or not rows:
            break
        stopped_non_overall = False
        for item in rows:
            r = item.get("row") if isinstance(item, dict) else None
            if not isinstance(r, dict):
                continue
            if not publish_date and r.get("leaderboard_publish_date"):
                publish_date = str(r["leaderboard_publish_date"])[:10]
            cat = str(r.get("category") or "overall").strip().lower()
            if only_overall and cat != "overall":
                stopped_non_overall = True
                break
            collected.append(r)
        if stopped_non_overall or len(rows) < 100:
            break
    return collected, publish_date


def fetch_lmarena_source(
    registry: dict[str, Any],
    slug_index: dict[str, str],
    timeout: float,
) -> dict[str, Any]:
    text_rows, text_date = _fetch_lmarena_rows("text", max_pages=5, only_overall=True, timeout=timeout)
    if len(text_rows) < MIN_MODELS_LMARENA_TEXT:
        raise ValueError(f"LMArena text/latest devolveu apenas {len(text_rows)} registos overall.")

    webdev_rows: list[dict[str, Any]] = []
    webdev_date = ""
    try:
        webdev_rows, webdev_date = _fetch_lmarena_rows("webdev", max_pages=2, only_overall=True, timeout=timeout)
    except Exception:
        webdev_rows = []

    agent_rows: list[dict[str, Any]] = []
    agent_date = ""
    try:
        agent_rows, agent_date = _fetch_lmarena_rows("agent", max_pages=1, only_overall=False, timeout=timeout)
    except Exception:
        agent_rows = []

    merged: dict[str, dict[str, Any]] = {}

    def ensure_slot(cid: str, raw_name: str, org: str, license_str: str) -> dict[str, Any]:
        slot = merged.get(cid)
        if slot is None:
            slot = {
                "raw_name": raw_name,
                "organization": org,
                "license": license_str,
                "text_elo": None,
                "text_rank": None,
                "text_effort": None,
                "webdev_elo": None,
                "webdev_rank": None,
                "webdev_effort": None,
                "agent_score": None,
                "agent_rank": None,
                "agent_cost_p50": None,
                "agent_effort": None,
                "variants": [],
            }
            merged[cid] = slot
        return slot

    def record_variant(slot: dict[str, Any], arena: str, effort: str | None, value: float, rank: int | None) -> None:
        if len(slot["variants"]) < 12:
            slot["variants"].append({
                "arena": arena,
                "effort": effort or "Default",
                "value": round(value, 2),
                "rank": rank,
            })

    for r in text_rows:
        mname = str(r.get("model_name") or "").strip()
        elo = safe_float(r.get("rating"))
        if not mname or elo is None or elo < 700 or elo > 2200:
            continue
        org = str(r.get("organization") or "").strip()
        lic = str(r.get("license") or "").strip()
        rank = int(safe_float(r.get("rank")) or 0) or None
        cid, eff = canonicalize_model_name(mname, registry, organization=org, known_slug_index=slug_index)
        slot = ensure_slot(cid, mname, org, lic)
        record_variant(slot, "text", eff, elo, rank)
        if slot["text_elo"] is None or elo > slot["text_elo"]:
            slot["text_elo"] = round(elo, 1)
            slot["text_rank"] = rank
            slot["text_effort"] = eff

    for r in webdev_rows:
        mname = str(r.get("model_name") or "").strip()
        elo = safe_float(r.get("rating"))
        if not mname or elo is None or elo < 700 or elo > 2200:
            continue
        org = str(r.get("organization") or "").strip()
        lic = str(r.get("license") or "").strip()
        rank = int(safe_float(r.get("rank")) or 0) or None
        cid, eff = canonicalize_model_name(mname, registry, organization=org, known_slug_index=slug_index)
        slot = ensure_slot(cid, mname, org, lic)
        record_variant(slot, "webdev", eff, elo, rank)
        if slot["webdev_elo"] is None or elo > slot["webdev_elo"]:
            slot["webdev_elo"] = round(elo, 1)
            slot["webdev_rank"] = rank
            slot["webdev_effort"] = eff

    for r in agent_rows:
        mname = str(r.get("model_name") or "").strip()
        score = safe_float(r.get("score"))
        if not mname or score is None:
            continue
        # Se vier em proporção 0-1 converter para 0-100
        if 0.0 <= score <= 1.0:
            score *= 100.0
        if score < 0 or score > 100.0:
            continue
        org = str(r.get("organization") or "").strip()
        lic = str(r.get("license") or "").strip()
        rank = int(safe_float(r.get("rank")) or 0) or None
        cost_p50 = safe_float(r.get("cost_per_task_p50"))
        cid, eff = canonicalize_model_name(mname, registry, organization=org, known_slug_index=slug_index)
        slot = ensure_slot(cid, mname, org, lic)
        record_variant(slot, "agent", eff, score, rank)
        if slot["agent_score"] is None or score > slot["agent_score"]:
            slot["agent_score"] = round(score, 2)
            slot["agent_rank"] = rank
            slot["agent_cost_p50"] = round(cost_p50, 4) if cost_p50 is not None else None
            slot["agent_effort"] = eff

    return {
        "publish_date": text_date or webdev_date or agent_date,
        "models": merged,
        "counts": {"text": len(text_rows), "webdev": len(webdev_rows), "agent": len(agent_rows)},
    }


def robust_minmax_normalize(values: dict[str, float]) -> dict[str, float]:
    """Normaliza valores numéricos para [15.0, 100.0] ancorado em [p5, max] (sem esmagar o topo por outliers baixos)."""
    if not values:
        return {}
    sorted_vals = sorted(values.values())
    hi = sorted_vals[-1]
    p5_idx = min(len(sorted_vals) - 1, max(0, int(len(sorted_vals) * 0.05)))
    lo = sorted_vals[p5_idx]
    if hi - lo <= 1e-9:
        return {k: 100.0 for k in values}
    out: dict[str, float] = {}
    for k, v in values.items():
        ratio = (v - lo) / (hi - lo)
        scaled = 15.0 + 85.0 * max(0.0, min(1.0, ratio))
        out[k] = round(scaled, 2)
    return out


def compute_pareto_frontier(models: list[dict[str, Any]]) -> list[str]:
    """Fronteira de Pareto ótima: menor blended_per_1m (> 0) e maior composite_score."""
    priced = [
        m
        for m in models
        if (m.get("pricing") or {}).get("blended_per_1m") is not None
        and float(m["pricing"]["blended_per_1m"]) > 0.0
        and (m.get("composite_score") or 0.0) > 0.0
    ]
    priced.sort(key=lambda m: (float(m["pricing"]["blended_per_1m"]), -float(m["composite_score"])))
    frontier: list[str] = []
    best_score_so_far = -1.0
    for m in priced:
        sc = float(m["composite_score"])
        if sc > best_score_so_far:
            frontier.append(m["canonical_id"])
            best_score_so_far = sc
    return frontier


def _reconstruct_prev_source_cache(prev_live: dict[str, Any] | None) -> dict[str, Any]:
    """Reconstrói mapas por fonte a partir do benchmarks_live.json anterior para circuit-breaker."""
    out = {
        "openrouter": {},
        "livebench": {},
        "lmarena": {},
        "livebench_date": None,
        "lmarena_date": None,
        "known_ids": [],
        "recent_frontier": [],
    }
    if not isinstance(prev_live, dict):
        return out
    sh = prev_live.get("sources_health") or {}
    out["livebench_date"] = (sh.get("livebench") or {}).get("release_date")
    out["lmarena_date"] = (sh.get("lmarena") or {}).get("publish_date")
    meta = prev_live.get("openrouter_catalog_meta") or {}
    if isinstance(meta.get("known_ids"), list):
        out["known_ids"] = list(meta["known_ids"])
    if isinstance(meta.get("recent_frontier"), list):
        out["recent_frontier"] = [x for x in meta["recent_frontier"] if isinstance(x, dict)]
    for m in prev_live.get("models") or []:
        if not isinstance(m, dict) or not m.get("canonical_id"):
            continue
        cid = m["canonical_id"]
        bm = m.get("benchmarks") or {}
        if m.get("openrouter_id") or bm.get("artificial_analysis") or bm.get("design_arena") is not None:
            aa = bm.get("artificial_analysis") or {}
            out["openrouter"][cid] = {
                "canonical_id": cid,
                "openrouter_id": m.get("openrouter_id") or cid,
                "name": m.get("name") or cid,
                "full_name": m.get("name") or cid,
                "provider": m.get("provider") or cid.split("/", 1)[0],
                "release_date": m.get("release_date") or "",
                "context_length": m.get("context_length"),
                "is_open_weight": bool(m.get("is_open_weight")),
                "pricing": m.get("pricing") or {"input_per_1m": None, "output_per_1m": None, "blended_per_1m": None},
                "aa": {
                    "intelligence_index": aa.get("intelligence_index"),
                    "coding_agent_index": aa.get("coding_agent_index"),
                    "coding_index": aa.get("coding_index"),
                    "math_index": aa.get("math_index"),
                },
                "design_arena": bm.get("design_arena"),
            }
        if isinstance(bm.get("livebench"), dict) and any(v is not None for v in bm["livebench"].values()):
            out["livebench"][cid] = dict(bm["livebench"])
        if isinstance(bm.get("lmarena"), dict) and any(
            bm["lmarena"].get(k) is not None for k in ("text_elo", "webdev_elo", "agent_score")
        ):
            out["lmarena"][cid] = dict(bm["lmarena"])
    return out


# AI_CENTER_V89_INTEL_PRO
def backfill_history_snapshots(
    real_snaps: list[dict[str, Any]],
    all_models: list[dict[str, Any]],
    *,
    today_str: str,
    min_sources_leader: int = 2,
    days: int = 90,
) -> list[dict[str, Any]]:
    """Preenche retroativamente ate `days` dias anteriores ao 1.o snapshot real usando release_date real dos modelos."""
    if not real_snaps:
        return []
    dated_models = [
        m
        for m in all_models
        if isinstance(m, dict)
        and m.get("composite_score") is not None
        and isinstance(m.get("release_date"), str)
        and len(m["release_date"]) == 10
    ]
    if not dated_models:
        return sorted(real_snaps, key=lambda s: str(s.get("date") or ""))

    real_by_date = {str(s["date"]): s for s in real_snaps if s.get("date")}
    earliest_real = min(real_by_date.keys())
    try:
        today_dt = datetime.strptime(today_str, "%Y-%m-%d").replace(tzinfo=timezone.utc)
        earliest_dt = datetime.strptime(earliest_real, "%Y-%m-%d").replace(tzinfo=timezone.utc)
    except ValueError:
        return sorted(real_snaps, key=lambda s: str(s.get("date") or ""))

    start_dt = today_dt - timedelta(days=max(1, int(days)) - 1)
    if earliest_dt <= start_dt:
        return sorted(real_snaps, key=lambda s: str(s.get("date") or ""))

    # Ordenar modelos por score desc para selecao rapida em cada dia
    scored_sorted = sorted(
        dated_models,
        key=lambda m: (
            1 if int(m.get("sources_count") or 0) >= min_sources_leader else 0,
            float(m["composite_score"]),
            int(m.get("sources_count") or 0),
        ),
        reverse=True,
    )
    multi_sorted = [m for m in scored_sorted if int(m.get("sources_count") or 0) >= min_sources_leader]

    backfilled: list[dict[str, Any]] = []
    cur_dt = start_dt
    while cur_dt < earliest_dt:
        d_str = cur_dt.strftime("%Y-%m-%d")
        if d_str not in real_by_date:
            avail = [m for m in scored_sorted if m["release_date"] <= d_str]
            if avail:
                avail_multi = [m for m in multi_sorted if m["release_date"] <= d_str]
                pool_leader = avail_multi or avail
                leader = pool_leader[0]

                top_by_prov: dict[str, dict[str, Any]] = {}
                for m in avail:
                    prov = str(m.get("provider") or "")
                    if not prov or prov in top_by_prov:
                        continue
                    top_by_prov[prov] = {
                        "id": m["canonical_id"],
                        "name": m["name"],
                        "score": m["composite_score"],
                    }

                ranked_day = sorted(
                    avail,
                    key=lambda m: (float(m["composite_score"]), int(m.get("sources_count") or 0)),
                    reverse=True,
                )
                backfilled.append({
                    "date": d_str,
                    "estimated": True,
                    "leader_id": leader["canonical_id"],
                    "leader_name": leader["name"],
                    "leader_score": leader["composite_score"],
                    "top15": [
                        {
                            "id": m["canonical_id"],
                            "name": m["name"],
                            "score": m["composite_score"],
                            "rank": idx,
                        }
                        for idx, m in enumerate(ranked_day[:15], start=1)
                    ],
                    "top_by_provider": top_by_prov,
                })
        cur_dt += timedelta(days=1)

    combined = backfilled + list(real_by_date.values())
    combined.sort(key=lambda s: str(s.get("date") or ""))
    return combined


def build_benchmarks_payload(
    *,
    openrouter_data: dict[str, Any],
    livebench_data: dict[str, Any],
    lmarena_data: dict[str, Any],
    sources_health: dict[str, Any],
    registry: dict[str, Any],
    prev_history: dict[str, Any] | None,
) -> tuple[dict[str, Any], dict[str, Any]]:
    providers_cfg = registry.get("providers") or {}
    weights_cfg = registry.get("scoring_weights") or {}
    axis_weights = weights_cfg.get("axes") or {
        "coding": 0.30,
        "overall_arena": 0.25,
        "agentic": 0.20,
        "reasoning": 0.15,
        "design_ui": 0.10,
    }
    min_sources_leader = int(weights_cfg.get("min_sources_for_leader") or 2)
    max_models_out = int(weights_cfg.get("max_models_output") or 80)

    or_models = openrouter_data.get("models") or {}
    lb_models = livebench_data.get("models") or {}
    lm_models = lmarena_data.get("models") or {}

    all_cids = set(or_models.keys()) | set(lb_models.keys()) | set(lm_models.keys())

    # Recolher mapas brutos por sub-métrica para normalização robusta 0-100
    metric_pools: dict[str, dict[str, float]] = {
        "lm_text": {},
        "lm_webdev": {},
        "lm_agent": {},
        "aa_ii": {},
        "aa_cai": {},
        "or_design": {},
        "lb_coding": {},
        "lb_agentic": {},
        "lb_reasoning": {},
        "lb_data": {},
        "lb_research": {},
        "lb_design": {},
    }

    for cid in all_cids:
        o = or_models.get(cid)
        if o:
            aa = o.get("aa") or {}
            if aa.get("intelligence_index") is not None:
                metric_pools["aa_ii"][cid] = float(aa["intelligence_index"])
            if aa.get("coding_agent_index") is not None:
                metric_pools["aa_cai"][cid] = float(aa["coding_agent_index"])
            if o.get("design_arena") is not None:
                metric_pools["or_design"][cid] = float(o["design_arena"])
        lb = lb_models.get(cid)
        if lb:
            for src_k, pool_k in (
                ("coding", "lb_coding"),
                ("long_agentic", "lb_agentic"),
                ("reasoning", "lb_reasoning"),
                ("data_analysis", "lb_data"),
                ("research", "lb_research"),
                ("design", "lb_design"),
            ):
                if lb.get(src_k) is not None:
                    metric_pools[pool_k][cid] = float(lb[src_k])
        lm = lm_models.get(cid)
        if lm:
            if lm.get("text_elo") is not None:
                metric_pools["lm_text"][cid] = float(lm["text_elo"])
            if lm.get("webdev_elo") is not None:
                metric_pools["lm_webdev"][cid] = float(lm["webdev_elo"])
            if lm.get("agent_score") is not None:
                metric_pools["lm_agent"][cid] = float(lm["agent_score"])

    norm = {k: robust_minmax_normalize(v) for k, v in metric_pools.items()}

    def avg_present(vals: list[float | None]) -> float | None:
        clean = [v for v in vals if v is not None]
        return round(sum(clean) / len(clean), 1) if clean else None

    recent_frontier_cids = {r["canonical_id"] for r in (openrouter_data.get("recent_frontier") or [])}
    assembled: list[dict[str, Any]] = []

    for cid in all_cids:
        o = or_models.get(cid)
        lb = lb_models.get(cid)
        lm = lm_models.get(cid)

        has_or_bm = bool(
            o
            and (
                (o.get("aa") or {}).get("intelligence_index") is not None
                or (o.get("aa") or {}).get("coding_agent_index") is not None
                or o.get("design_arena") is not None
            )
        )
        has_lb = bool(lb and any(lb.get(k) is not None for k in ("overall", "coding", "long_agentic", "reasoning", "design")))
        has_lm = bool(lm and any(lm.get(k) is not None for k in ("text_elo", "webdev_elo", "agent_score")))

        sources_list = [
            name
            for name, ok in (("openrouter_aa", has_or_bm), ("livebench", has_lb), ("lmarena", has_lm))
            if ok
        ]
        sources_count = len(sources_list)
        if sources_count == 0 and cid not in recent_frontier_cids:
            continue

        axes = {
            "overall_arena": avg_present([norm["lm_text"].get(cid), norm["aa_ii"].get(cid)]),
            "coding": avg_present([norm["lb_coding"].get(cid), norm["lm_webdev"].get(cid), norm["aa_cai"].get(cid)]),
            "agentic": avg_present([norm["lb_agentic"].get(cid), norm["lm_agent"].get(cid)]),
            "reasoning": avg_present([norm["lb_reasoning"].get(cid), norm["lb_data"].get(cid), norm["lb_research"].get(cid)]),
            "design_ui": avg_present([norm["lb_design"].get(cid), norm["or_design"].get(cid)]),
        }

        w_num = 0.0
        w_den = 0.0
        for ax_k, ax_w in axis_weights.items():
            val = axes.get(ax_k)
            if val is not None:
                w_num += val * float(ax_w)
                w_den += float(ax_w)
        raw_composite = (w_num / w_den) if w_den > 0 else None
        # Shrinkage bayesiano suave em modelos single-source (n=1) para evitar inflação de 1 eixo
        if raw_composite is not None and sources_count == 1:
            composite_score = round(0.84 * raw_composite + 0.16 * 50.0, 1)
        elif raw_composite is not None:
            composite_score = round(raw_composite, 1)
        else:
            composite_score = None

        provider = cid.split("/", 1)[0]
        prov_meta = providers_cfg.get(provider) or providers_cfg.get("other") or {}
        if o and o.get("name"):
            display_name = o["name"]
        elif lm and lm.get("raw_name"):
            display_name = re.sub(r"\s*\([^)]+\)\s*$", "", str(lm["raw_name"])).strip()
        elif lb and lb.get("raw_model"):
            display_name = str(lb["raw_model"])
        else:
            display_name = cid.split("/", 1)[1]

        # Melhor esforço observado
        efforts = [
            (lm or {}).get("text_effort"),
            (lm or {}).get("webdev_effort"),
            (lm or {}).get("agent_effort"),
            (lb or {}).get("effort_tier"),
        ]
        best_effort = max([e for e in efforts if e], key=effort_rank, default=None)

        lic_str = str((lm or {}).get("license") or "").lower()
        is_open = bool((o or {}).get("is_open_weight") or ("apache" in lic_str or "mit" in lic_str or "llama" in lic_str))

        assembled.append({
            "canonical_id": cid,
            "name": display_name,
            "provider": provider,
            "provider_name": prov_meta.get("name") or provider.title(),
            "color": prov_meta.get("color") or "#94a3b8",
            "logo": prov_meta.get("logo"),
            "openrouter_id": (o or {}).get("openrouter_id"),
            "release_date": (o or {}).get("release_date") or "",
            "context_length": (o or {}).get("context_length"),
            "is_open_weight": is_open,
            "effort_tier": best_effort,
            "pricing": (o or {}).get("pricing") or {"input_per_1m": None, "output_per_1m": None, "blended_per_1m": None},
            "composite_score": composite_score,
            "axes": axes,
            "sources": sources_list,
            "sources_count": sources_count,
            "benchmarks": {
                "artificial_analysis": (o or {}).get("aa") if has_or_bm else None,
                "design_arena": (o or {}).get("design_arena"),
                "livebench": lb if has_lb else None,
                "lmarena": lm if has_lm else None,
            },
        })

    # Ordenação: modelos com score desc (dando prioridade a >=2 fontes em caso de empate), depois lançamentos recentes
    assembled.sort(
        key=lambda m: (
            1 if m["composite_score"] is not None else 0,
            m["composite_score"] if m["composite_score"] is not None else -1.0,
            m["sources_count"],
            m.get("release_date") or "",
        ),
        reverse=True,
    )

    # Garantir prioridade a TODOS os modelos multi-fonte (sources_count >= 2) antes de preencher com n=1
    multi_src = [m for m in assembled if m["sources_count"] >= 2]
    single_src = [m for m in assembled if m["sources_count"] < 2]
    top_models = list(multi_src[:max_models_out])
    if len(top_models) < max_models_out:
        top_models.extend(single_src[: max_models_out - len(top_models)])
    top_ids = {m["canonical_id"] for m in top_models}
    for m in assembled:
        if m["canonical_id"] not in top_ids and m["canonical_id"] in recent_frontier_cids and len(top_models) < max_models_out + 12:
            top_models.append(m)
            top_ids.add(m["canonical_id"])
    top_models.sort(
        key=lambda m: (
            1 if m["composite_score"] is not None else 0,
            m["composite_score"] if m["composite_score"] is not None else -1.0,
            m["sources_count"],
            m.get("release_date") or "",
        ),
        reverse=True,
    )

    # Histórico 7d para deltas
    hist_snapshots = list((prev_history or {}).get("snapshots") or [])
    ref_snap = None
    target_7d = (datetime.now(timezone.utc) - timedelta(days=6)).strftime("%Y-%m-%d")
    for snap in reversed(hist_snapshots):
        if str(snap.get("date") or "") <= target_7d:
            ref_snap = snap
            break
    prev_rank_map = {}
    prev_score_map = {}
    if isinstance(ref_snap, dict):
        for entry in ref_snap.get("top15") or []:
            if isinstance(entry, dict) and entry.get("id"):
                prev_rank_map[entry["id"]] = int(entry.get("rank") or 0)
                if entry.get("score") is not None:
                    prev_score_map[entry["id"]] = float(entry["score"])

    for idx, m in enumerate(top_models, start=1):
        m["rank"] = idx if m["composite_score"] is not None else None
        cid = m["canonical_id"]
        if m["rank"] is not None and cid in prev_rank_map and prev_rank_map[cid] > 0:
            m["rank_delta_7d"] = prev_rank_map[cid] - m["rank"]
        else:
            m["rank_delta_7d"] = 0
        if m["composite_score"] is not None and cid in prev_score_map:
            m["score_delta_7d"] = round(m["composite_score"] - prev_score_map[cid], 1)
        else:
            m["score_delta_7d"] = None

    def pick_leader(predicate, score_fn) -> dict[str, Any] | None:
        cands = [m for m in top_models if predicate(m) and score_fn(m) is not None]
        if not cands:
            return None
        best = max(cands, key=lambda m: (float(score_fn(m)), m["sources_count"]))
        return {
            "canonical_id": best["canonical_id"],
            "name": best["name"],
            "provider": best["provider"],
            "provider_name": best["provider_name"],
            "color": best["color"],
            "logo": best["logo"],
            "score": round(float(score_fn(best)), 1),
            "composite_score": best["composite_score"],
            "effort_tier": best["effort_tier"],
            "blended_per_1m": (best.get("pricing") or {}).get("blended_per_1m"),
            "context_length": best.get("context_length"),
            "sources_count": best["sources_count"],
            "rank_delta_7d": best["rank_delta_7d"],
        }

    def pick_leader_multi(predicate, score_fn) -> dict[str, Any] | None:
        return pick_leader(
            lambda m: m["sources_count"] >= min_sources_leader and predicate(m),
            score_fn,
        ) or pick_leader(predicate, score_fn)

    overall_leader = pick_leader_multi(
        lambda m: m["composite_score"] is not None,
        lambda m: m["composite_score"],
    )

    best_value = pick_leader_multi(
        lambda m: (
            m["composite_score"] is not None
            and (m.get("pricing") or {}).get("blended_per_1m") is not None
            and 0.0 < float(m["pricing"]["blended_per_1m"]) <= 3.0
        ),
        lambda m: m["composite_score"],
    ) or pick_leader_multi(
        lambda m: (
            m["composite_score"] is not None
            and (m.get("pricing") or {}).get("blended_per_1m") is not None
            and float(m["pricing"]["blended_per_1m"]) > 0.0
        ),
        lambda m: float(m["composite_score"]) / math.log10(float(m["pricing"]["blended_per_1m"]) + 2.0),
    )

    leaders = {
        "overall": overall_leader,
        "coding": pick_leader_multi(lambda m: m["axes"].get("coding") is not None, lambda m: m["axes"]["coding"]),
        "agentic": pick_leader_multi(lambda m: m["axes"].get("agentic") is not None, lambda m: m["axes"]["agentic"]),
        "reasoning": pick_leader_multi(lambda m: m["axes"].get("reasoning") is not None, lambda m: m["axes"]["reasoning"]),
        "open_weight": pick_leader_multi(
            lambda m: m["is_open_weight"] and m["composite_score"] is not None,
            lambda m: m["composite_score"],
        ),
        "best_value": best_value,
    }

    pareto_ids = compute_pareto_frontier(top_models)
    now_iso = utc_now_iso()
    today = utc_today_str()

    live_payload = {
        "schema_version": 1,
        "generated_at": now_iso,
        "weights": axis_weights,
        "leaders": leaders,
        "pareto_frontier_ids": pareto_ids,
        "sources_health": sources_health,
        "models": top_models,
        "openrouter_catalog_meta": {
            "total_models": openrouter_data.get("count", len(or_models)),
            "known_ids": openrouter_data.get("known_ids") or [],
            "recent_frontier": openrouter_data.get("recent_frontier") or [],
        },
    }

    # AI_CENTER_V89_INTEL_PRO — Atualizar benchmarks_history.json + backfill retroativo de 90 dias por release_date
    top_by_provider: dict[str, dict[str, Any]] = {}
    for m in top_models:
        if m["composite_score"] is None:
            continue
        prov = m["provider"]
        if prov not in top_by_provider:
            top_by_provider[prov] = {
                "id": m["canonical_id"],
                "name": m["name"],
                "score": m["composite_score"],
            }

    today_snap = {
        "date": today,
        "leader_id": (overall_leader or {}).get("canonical_id"),
        "leader_name": (overall_leader or {}).get("name"),
        "leader_score": (overall_leader or {}).get("composite_score"),
        "top15": [
            {"id": m["canonical_id"], "name": m["name"], "score": m["composite_score"], "rank": m["rank"]}
            for m in top_models[:15]
            if m["composite_score"] is not None
        ],
        "top_by_provider": top_by_provider,
    }

    real_snaps = [
        s
        for s in hist_snapshots
        if isinstance(s, dict) and s.get("date") and s.get("date") != today and not s.get("estimated")
    ]
    real_snaps.append(today_snap)
    real_snaps.sort(key=lambda s: str(s.get("date") or ""))

    merged_snaps = backfill_history_snapshots(
        real_snaps,
        assembled,
        today_str=today,
        min_sources_leader=min_sources_leader,
        days=90,
    )
    merged_snaps = merged_snaps[-365:]

    history_payload = {
        "schema_version": 1,
        "updated_at": now_iso,
        "snapshots": merged_snaps,
    }
    return live_payload, history_payload


def run_fetch_benchmarks(
    *,
    out_dir: Path,
    prev_dir: Path | None = None,
    registry_path: Path | None = None,
    timeout: float = 15.0,
) -> tuple[dict[str, Any], dict[str, Any]]:
    registry = load_registry(registry_path)
    prev_live = load_json_safe(prev_dir / "benchmarks_live.json") if prev_dir else None
    prev_history = load_json_safe(prev_dir / "benchmarks_history.json") if prev_dir else None
    prev_cache = _reconstruct_prev_source_cache(prev_live)
    now_iso = utc_now_iso()

    sources_health: dict[str, Any] = {}

    # 1. OpenRouter (catálogo + Artificial Analysis + Design Arena)
    try:
        or_data = fetch_openrouter_source(registry, timeout=timeout)
        sources_health["openrouter_aa"] = {
            "status": "ok",
            "count": or_data["count"],
            "last_ok_at": now_iso,
        }
    except Exception as exc:
        prev_or = prev_cache["openrouter"]
        prev_slug_idx: dict[str, str] = {}
        for cid, entry in prev_or.items():
            prev_slug_idx[cid] = cid
            prev_slug_idx[cid.split("/", 1)[1]] = cid
            nslug = slugify_model_part(str(entry.get("name") or ""))
            if nslug and nslug not in prev_slug_idx:
                prev_slug_idx[nslug] = cid
        or_data = {
            "models": prev_or,
            "slug_index": prev_slug_idx,
            "known_ids": prev_cache["known_ids"],
            "recent_frontier": prev_cache["recent_frontier"],
            "count": len(prev_or),
        }
        sources_health["openrouter_aa"] = {
            "status": "stale" if prev_or else "error",
            "count": len(prev_or),
            "error": str(exc)[:220],
            "last_ok_at": ((prev_live or {}).get("sources_health") or {}).get("openrouter_aa", {}).get("last_ok_at", ""),
        }

    slug_index = or_data.get("slug_index") or {}

    # 2. LiveBench 2.0
    try:
        lb_data = fetch_livebench_source(registry, slug_index, prev_cache.get("livebench_date"), timeout=timeout)
        sources_health["livebench"] = {
            "status": "ok",
            "count": lb_data["count"],
            "release_date": lb_data["release_date"],
            "last_ok_at": now_iso,
        }
    except Exception as exc:
        prev_lb = prev_cache["livebench"]
        lb_data = {"models": prev_lb, "count": len(prev_lb), "release_date": prev_cache.get("livebench_date") or ""}
        sources_health["livebench"] = {
            "status": "stale" if prev_lb else "error",
            "count": len(prev_lb),
            "release_date": prev_cache.get("livebench_date") or "",
            "error": str(exc)[:220],
            "last_ok_at": ((prev_live or {}).get("sources_health") or {}).get("livebench", {}).get("last_ok_at", ""),
        }

    # 3. LMArena (HF datasets-server /rows)
    try:
        lm_data = fetch_lmarena_source(registry, slug_index, timeout=timeout)
        sources_health["lmarena"] = {
            "status": "ok",
            "counts": lm_data["counts"],
            "publish_date": lm_data["publish_date"],
            "last_ok_at": now_iso,
        }
    except Exception as exc:
        prev_lm = prev_cache["lmarena"]
        prev_lm_date = prev_cache.get("lmarena_date") or ""
        lm_data = {"models": prev_lm, "counts": {}, "publish_date": prev_lm_date}
        sources_health["lmarena"] = {
            "status": "stale" if prev_lm else "error",
            "count": len(prev_lm),
            "publish_date": prev_lm_date,
            "error": str(exc)[:220],
            "last_ok_at": ((prev_live or {}).get("sources_health") or {}).get("lmarena", {}).get("last_ok_at", ""),
        }

    live_payload, history_payload = build_benchmarks_payload(
        openrouter_data=or_data,
        livebench_data=lb_data,
        lmarena_data=lm_data,
        sources_health=sources_health,
        registry=registry,
        prev_history=prev_history,
    )

    out_dir.mkdir(parents=True, exist_ok=True)
    atomic_write_json(out_dir / "benchmarks_live.json", live_payload)
    atomic_write_json(out_dir / "benchmarks_history.json", history_payload)
    return live_payload, history_payload


def main() -> None:
    parser = argparse.ArgumentParser(description="Coletor 24/7 de Benchmarks para AI Center (live-data).")
    parser.add_argument("--out-dir", type=Path, required=True, help="Diretório de saída dos JSONs")
    parser.add_argument("--prev-dir", type=Path, default=None, help="Diretório da branch live-data anterior (circuit-breaker + histórico)")
    parser.add_argument("--registry", type=Path, default=DEFAULT_REGISTRY_PATH, help="Caminho para data/model_registry.json")
    parser.add_argument("--timeout", type=float, default=15.0, help="Timeout HTTP em segundos (default: 15)")
    args = parser.parse_args()

    live, hist = run_fetch_benchmarks(
        out_dir=args.out_dir.resolve(),
        prev_dir=args.prev_dir.resolve() if args.prev_dir else None,
        registry_path=args.registry.resolve(),
        timeout=args.timeout,
    )
    lead = (live.get("leaders") or {}).get("overall") or {}
    print(
        f"[OK] benchmarks_live.json: {len(live.get('models') or [])} modelos | "
        f"The One in the Lead: {lead.get('name', '?')} ({lead.get('composite_score', '?')}/100) | "
        f"Histórico: {len(hist.get('snapshots') or [])} dia(s)"
    )


if __name__ == "__main__":
    main()
