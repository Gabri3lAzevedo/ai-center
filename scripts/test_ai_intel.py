#!/usr/bin/env python3
"""Testes unitários do backend AI Intel (scripts/test_ai_intel.py) — 100% offline/determinísticos."""

from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

import ai_intel_common as common  # noqa: E402
import fetch_benchmarks as fb  # noqa: E402
import fetch_news as fn  # noqa: E402


class TestModelNormalizationAndScoring(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.registry = common.load_registry()

    def test_effort_extraction_and_canonical_matching(self) -> None:
        cid1, eff1 = common.canonicalize_model_name("Claude Opus 5.6 (Medium)", self.registry, organization="Anthropic")
        cid2, eff2 = common.canonicalize_model_name("claude-opus-5.6", self.registry)
        cid3, eff3 = common.canonicalize_model_name("anthropic/claude-opus-5.6", self.registry)
        self.assertEqual(cid1, "anthropic/claude-opus-5.6")
        self.assertEqual(eff1, "Medium")
        self.assertEqual(cid1, cid2)
        self.assertEqual(cid2, cid3)
        self.assertIsNone(eff2)
        self.assertIsNone(eff3)

        cid_g, eff_g = common.canonicalize_model_name("Gemini 4 Neon (xHigh)", self.registry, organization="Google")
        self.assertEqual(cid_g, "google/gemini-4-neon")
        self.assertEqual(eff_g, "xHigh")

        cid_m, _ = common.canonicalize_model_name("muse-wonder-1.0", self.registry)
        self.assertEqual(cid_m, "meta/muse-wonder")

    def test_openrouter_pricing_and_pareto_frontier(self) -> None:
        p = fb.parse_openrouter_pricing({"prompt": "0.000002", "completion": "0.000010"})
        self.assertEqual(p["input_per_1m"], 2.0)
        self.assertEqual(p["output_per_1m"], 10.0)
        self.assertEqual(p["blended_per_1m"], 4.0)

        models = [
            {"canonical_id": "a/cheap-good", "composite_score": 80.0, "pricing": {"blended_per_1m": 1.0}},
            {"canonical_id": "b/dominated", "composite_score": 78.0, "pricing": {"blended_per_1m": 2.0}},
            {"canonical_id": "c/top", "composite_score": 95.0, "pricing": {"blended_per_1m": 5.0}},
            {"canonical_id": "d/overpriced", "composite_score": 92.0, "pricing": {"blended_per_1m": 8.0}},
        ]
        self.assertEqual(fb.compute_pareto_frontier(models), ["a/cheap-good", "c/top"])

    def test_circuit_breaker_preserves_prev_data_on_source_failure(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            prev_dir = Path(tmp) / "prev"
            out_dir = Path(tmp) / "out"
            prev_dir.mkdir()
            prev_live = {
                "schema_version": 1,
                "sources_health": {
                    "livebench": {"status": "ok", "release_date": "20261216", "last_ok_at": "2026-12-24T00:00:00Z"},
                    "lmarena": {"status": "ok", "last_ok_at": "2026-12-24T00:00:00Z"},
                },
                "models": [
                    {
                        "canonical_id": "openai/gpt-6.3-astra",
                        "name": "GPT-6.3 Astra",
                        "provider": "openai",
                        "openrouter_id": "openai/gpt-6.3-astra",
                        "is_open_weight": False,
                        "pricing": {"input_per_1m": 5.0, "output_per_1m": 15.0, "blended_per_1m": 7.5},
                        "benchmarks": {
                            "artificial_analysis": {"intelligence_index": 61.0, "coding_agent_index": 55.0},
                            "livebench": {"overall": 74.0, "coding": 78.0, "long_agentic": 72.0, "reasoning": 76.0, "design": 70.0},
                            "lmarena": {"text_elo": 1547.5, "webdev_elo": 1520.0, "agent_score": 81.0},
                        },
                    }
                ],
                "openrouter_catalog_meta": {"known_ids": ["openai/gpt-6.3-astra"]},
            }
            (prev_dir / "benchmarks_live.json").write_text(json.dumps(prev_live), encoding="utf-8")

            with (
                mock.patch.object(fb, "fetch_openrouter_source", side_effect=RuntimeError("OR down")),
                mock.patch.object(fb, "fetch_livebench_source", side_effect=RuntimeError("LB down")),
                mock.patch.object(fb, "fetch_lmarena_source", side_effect=RuntimeError("LM down")),
            ):
                live, hist = fb.run_fetch_benchmarks(out_dir=out_dir, prev_dir=prev_dir)

            self.assertEqual(live["sources_health"]["openrouter_aa"]["status"], "stale")
            self.assertEqual(live["sources_health"]["livebench"]["status"], "stale")
            self.assertEqual(live["sources_health"]["lmarena"]["status"], "stale")
            self.assertEqual(len(live["models"]), 1)
            self.assertEqual(live["leaders"]["overall"]["canonical_id"], "openai/gpt-6.3-astra")
            self.assertEqual(len(hist["snapshots"]), 1)


class TestNewsFilteringAndDedup(unittest.TestCase):
    def test_hn_strict_word_boundary_regex(self) -> None:
        self.assertFalse(fn.is_valid_hn_ai_title("Apple updates AirDrop security on macOS"))
        self.assertFalse(fn.is_valid_hn_ai_title("Air Force completes aircraft software test"))
        self.assertFalse(fn.is_valid_hn_ai_title("Daily train schedule improvements"))
        self.assertFalse(fn.is_valid_hn_ai_title("Ask HN: Any way we could have an additional, non-AI frontpage?"))
        self.assertEqual(fb._extract_numeric_score([{"elo": 1200}, {"elo": 1300}]), 1250.0)
        self.assertTrue(fn.is_valid_hn_ai_title("OpenAI releases GPT-6.3 Astra with new coding mode"))
        self.assertTrue(fn.is_valid_hn_ai_title("How we benchmark local LLMs on Linux"))
        self.assertTrue(fn.is_valid_hn_ai_title("Anthropic publishes Claude Opus 5.6 system card"))
        self.assertTrue(fn.is_valid_hn_ai_title("New AI agents framework for terminal workflows"))

    def test_canonical_url_and_jaccard_dedup(self) -> None:
        u1 = fn.canonicalize_url("https://openai.com/news/gpt-63/?utm_source=hn&ref=home")
        u2 = fn.canonicalize_url("https://openai.com/news/gpt-63/")
        self.assertEqual(u1, u2)

        now_iso = common.utc_now_iso()
        items = [
            {
                "id": "n1",
                "title": "Anthropic launches Claude Opus 5.6 for coding agents",
                "url": "https://anthropic.com/news/opus-5-6",
                "summary": "Official release.",
                "published_at": now_iso,
                "category": "new_model",
                "source_id": "anthropic_news",
                "source_name": "Anthropic News",
                "company": "Anthropic",
                "entities": ["Anthropic"],
                "importance_score": 92,
                "related_sources": [],
            },
            {
                "id": "n2",
                "title": "Anthropic launches Claude Opus 5.6 for coding agents today",
                "url": "https://example.com/opus-5-6-review",
                "summary": "HN discussion.",
                "published_at": now_iso,
                "category": "new_model",
                "source_id": "hacker_news",
                "source_name": "Hacker News",
                "company": "Community",
                "entities": ["Anthropic"],
                "importance_score": 68,
                "hn_url": "https://news.ycombinator.com/item?id=999",
                "related_sources": [],
            },
        ]
        deduped = fn.deduplicate_and_rank_news(items)
        self.assertEqual(len(deduped), 1)
        self.assertEqual(deduped[0]["source_id"], "anthropic_news")
        self.assertEqual(len(deduped[0]["related_sources"]), 1)
        self.assertEqual(deduped[0]["related_sources"][0]["name"], "Hacker News")

    def test_markdown_cleaning_and_strict_chronological_sort(self) -> None:
        cleaned = fn.strip_html_text("## What's Changed\n* **Fast** [macOS](https://example.com) (#123)")
        self.assertNotIn("##", cleaned)
        self.assertNotIn("**", cleaned)
        self.assertNotIn("https://", cleaned)
        self.assertIn("Fast", cleaned)
        self.assertEqual(fn.sanitize_image_url("https://cdn.example.com/hero.jpg"), "https://cdn.example.com/hero.jpg")
        self.assertEqual(fn.sanitize_image_url("https://example.com/favicon.ico"), "")
        t_old = "2026-12-24T12:00:00Z"
        t_new = "2026-12-25T20:00:00Z"
        ranked = fn.deduplicate_and_rank_news([
            {"id": "a", "title": "Older high importance launch", "url": "https://a.test/1", "published_at": t_old, "importance_score": 95, "source_name": "A", "related_sources": []},
            {"id": "b", "title": "Newer release two hours ago", "url": "https://b.test/2", "published_at": t_new, "importance_score": 65, "source_name": "B", "related_sources": []},
        ])
        self.assertEqual([x["id"] for x in ranked], ["b", "a"])

    def test_youtube_atom_parsing_and_model_extraction(self) -> None:
        xml_sample = b"""<?xml version="1.0" encoding="UTF-8"?>
        <feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/" xmlns="http://www.w3.org/2005/Atom">
          <entry>
            <yt:videoId>abc123XYZ00</yt:videoId>
            <title>Claude Opus 5.6 &amp; Gemini 4 Neon 2 Tested! Full Review</title>
            <link rel="alternate" href="https://www.youtube.com/watch?v=abc123XYZ00"/>
            <published>2026-12-25T15:00:00+00:00</published>
            <media:group>
              <media:thumbnail url="https://i2.ytimg.com/vi/abc123XYZ00/hqdefault.jpg"/>
              <media:description>Today we benchmark Claude Opus 5.6 against Gemini 4 Neon and GPT-6.3 Astra on real coding tasks.
0:00 Intro
2:15 Claude Opus 5.6 Coding Test
6:40 Gemini 4 Neon Comparison
Subscribe and join Patreon at https://patreon.com/spam</media:description>
              <media:community><media:statistics views="84200"/></media:community>
            </media:group>
          </entry>
        </feed>"""
        vids = fn.parse_youtube_atom(xml_sample, fn.YOUTUBE_CHANNELS[0])
        self.assertEqual(len(vids), 1)
        v = vids[0]
        self.assertEqual(v["video_id"], "abc123XYZ00")
        self.assertEqual(v["views"], 84200)
        self.assertIn("Claude Opus 5.6", v["models_mentioned"])
        self.assertIn("Gemini 4 Neon", v["models_mentioned"])
        self.assertNotIn("Patreon", v["summary"])
        self.assertEqual(len(v["chapters"]), 3)


    def test_v83_curation_event_dedup_and_og_description(self) -> None:
        # 1. Anti-drama HN (Ask HN, Tell HN, social domains)
        self.assertFalse(fn.is_valid_hn_ai_title("Ask HN: Does Anthropic use opted-out Claude traces?", "https://news.ycombinator.com/item?id=1"))
        self.assertFalse(fn.is_valid_hn_ai_title("Tell HN: OpenAI is nerfing their models", "https://example.com/post"))
        self.assertFalse(fn.is_valid_hn_ai_title("OpenAI has banned composing music in Codex", "https://www.reddit.com/r/LocalLLaMA/comments/1"))
        self.assertTrue(fn.is_valid_hn_ai_title("Firecracker vs. GVisor for AI Agent Sandboxes", "https://e2b.dev/blog/firecracker"))

        # 2. og:image + og:description extraction in one pass
        sample_html = (
            '<html><head>'
            '<meta property="og:image" content="https://cdn.example.com/cover.webp"/>'
            '<meta property="og:description" content="A deep technical benchmark comparing Firecracker microVMs against gVisor for isolated AI agent code execution."/>'
            '</head><body></body></html>'
        )
        img, desc = fn.extract_meta_from_html(sample_html, "https://e2b.dev/blog/firecracker")
        self.assertEqual(img, "https://cdn.example.com/cover.webp")
        self.assertIn("Firecracker microVMs", desc)

        # 3. 48h event-cluster dedup collapses 3 OpenAI Codex music stories into 1
        now_iso = common.utc_now_iso()
        cluster = fn.deduplicate_and_rank_news([
            {
                "id": "e1",
                "title": "OpenAI Codex now refuses to compose original music via MIDI and code",
                "url": "https://blog.example.com/codex-music-1",
                "summary": "Real article summary about OpenAI Codex music policy change.",
                "published_at": now_iso,
                "source_id": "hacker_news",
                "source_name": "blog.example.com",
                "entities": ["OpenAI"],
                "importance_score": 74,
                "hn_points": 515,
                "hn_url": "https://news.ycombinator.com/item?id=101",
                "related_sources": [{"name": "HN Thread", "url": "https://news.ycombinator.com/item?id=101"}],
            },
            {
                "id": "e2",
                "title": "OpenAI has banned composing music in Codex",
                "url": "https://other.example.com/codex-music-2",
                "summary": "Secondary coverage.",
                "published_at": now_iso,
                "source_id": "hacker_news",
                "source_name": "other.example.com",
                "entities": ["OpenAI"],
                "importance_score": 68,
                "hn_points": 355,
                "hn_url": "https://news.ycombinator.com/item?id=102",
                "related_sources": [],
            },
            {
                "id": "e3",
                "title": "Did OpenAI just ban Codex from composing music through code?",
                "url": "https://third.example.com/codex-music-3",
                "summary": "Third discussion.",
                "published_at": now_iso,
                "source_id": "hacker_news",
                "source_name": "third.example.com",
                "entities": ["OpenAI"],
                "importance_score": 64,
                "hn_points": 310,
                "hn_url": "https://news.ycombinator.com/item?id=103",
                "related_sources": [],
            },
        ])
        self.assertEqual(len(cluster), 1)
        self.assertTrue(cluster[0]["is_highlight"])
        self.assertGreaterEqual(len(cluster[0]["related_sources"]), 2)

        # 4. llama.cpp nightly builds are non-highlight
        self.assertFalse(fn.compute_is_highlight({"source_id": "gh_llamacpp", "importance_score": 56}))
        self.assertTrue(fn.compute_is_highlight({"source_id": "openai_news", "importance_score": 86}))

if __name__ == "__main__":
    unittest.main()
