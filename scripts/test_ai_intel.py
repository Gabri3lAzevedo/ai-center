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
REPO_ROOT = SCRIPT_DIR.parent
for _p in (str(SCRIPT_DIR), str(REPO_ROOT)):
    if _p not in sys.path:
        sys.path.insert(0, _p)

import ai_intel_common as common  # noqa: E402
import chat_os  # noqa: E402
import fetch_benchmarks as fb  # noqa: E402
import fetch_news as fn  # noqa: E402
import manage  # noqa: E402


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

    def test_v881_frontier_launch_radar_and_research_demotion(self) -> None:
        # 1. Deteção de lançamentos de fronteira (incl. betas fechadas e anúncios tipo Grok 5)
        self.assertTrue(fn.is_major_model_launch_title("SpaceX Super Intelligence launches Grok 5 in closed beta"))
        self.assertTrue(fn.is_major_model_launch_title("Grok 5 is here: early access for enterprise testers"))
        self.assertTrue(fn.is_major_model_launch_title("Introducing Claude Opus 6 with native agentic workflows"))
        self.assertTrue(fn.is_major_model_launch_title("DeepSeek V4.5 open-weights model now available"))
        self.assertFalse(fn.is_major_model_launch_title("OpenAI faces new antitrust lawsuit over AI training"))
        self.assertFalse(fn.is_major_model_launch_title("How to use Grok 5 prompts for better marketing copy"))
        self.assertFalse(fn.is_major_model_launch_title("New paper on interpretability and alignment in transformers"))

        # 2. Feeds frontier_only filtram ruído editorial e promovem lançamentos reais com marca da entidade
        sample_rss = b"""<?xml version="1.0" encoding="UTF-8"?>
        <rss version="2.0"><channel>
          <item>
            <title>SpaceX Super Intelligence launches Grok 5 in closed beta</title>
            <link>https://techcrunch.com/2026/12/31/grok-5-launch/</link>
            <pubDate>Thu, 31 Dec 2026 18:00:00 GMT</pubDate>
            <description>SpaceXSI unveiled Grok 5 with strong reasoning benchmarks.</description>
          </item>
          <item>
            <title>AI startup raises $200M funding round for sales emails</title>
            <link>https://techcrunch.com/2026/12/31/startup-funding/</link>
            <pubDate>Thu, 31 Dec 2026 17:00:00 GMT</pubDate>
            <description>Generic VC funding news.</description>
          </item>
        </channel></rss>"""
        tc_cfg = next(c for c in fn.RSS_FEEDS if c["id"] == "radar_techcrunch_ai")
        parsed = fn.parse_rss_or_atom(sample_rss, tc_cfg)
        self.assertEqual(len(parsed), 1)
        self.assertEqual(parsed[0]["category"], "new_model")
        self.assertEqual(parsed[0]["company"], "xAI")
        self.assertTrue(fn.compute_is_highlight(parsed[0]))

        # 3. Estudos/papers teóricos não poluem "Destaques", mas novos modelos sim
        self.assertFalse(fn.compute_is_highlight({
            "source_id": "anthropic_research",
            "category": "research",
            "importance_score": 82,
        }))
        self.assertFalse(fn.compute_is_highlight({
            "source_id": "google_deepmind",
            "category": "research",
            "importance_score": 84,
        }))
        self.assertTrue(fn.compute_is_highlight({
            "source_id": "google_deepmind",
            "category": "new_model",
            "importance_score": 92,
        }))
        self.assertTrue(fn.compute_is_highlight({
            "source_id": "hacker_news",
            "category": "new_model",
            "hn_points": 120,
            "url": "https://spacexsi.com/news/grok-5",
        }))

        # 4. Cluster de 48h funde dois artigos diferentes sobre o mesmo lançamento (Grok 5)
        now_iso = common.utc_now_iso()
        merged = fn.deduplicate_and_rank_news([
            {
                "id": "g1",
                "title": "SpaceX Super Intelligence launches Grok 5 in closed beta",
                "url": "https://techcrunch.com/2026/12/31/grok-5-launch",
                "summary": "Official beta release.",
                "published_at": now_iso,
                "category": "new_model",
                "source_id": "radar_techcrunch_ai",
                "source_name": "TechCrunch AI",
                "company": "xAI",
                "entities": ["xAI"],
                "importance_score": 88,
                "related_sources": [],
            },
            {
                "id": "g2",
                "title": "Grok 5: early access benchmarks and architecture notes",
                "url": "https://simonwillison.net/2026/Dec/31/grok-5",
                "summary": "Hands-on notes on Grok 5.",
                "published_at": now_iso,
                "category": "new_model",
                "source_id": "radar_simonwillison",
                "source_name": "Simon Willison",
                "company": "xAI",
                "entities": ["xAI"],
                "importance_score": 90,
                "related_sources": [],
            },
        ])
        self.assertEqual(len(merged), 1)
        self.assertTrue(merged[0]["is_highlight"])
        self.assertEqual(len(merged[0]["related_sources"]), 1)

    def test_v89_short_model_title_and_90d_history_backfill(self) -> None:
        # 1. Título mínimo "Grok 5" e og:description "Our new frontier model..." -> new_model
        self.assertTrue(fn.is_major_model_launch_title("Grok 5"))
        self.assertTrue(
            fn.is_major_model_launch_title(
                "Grok 5 on SpaceXSI",
                "Our new frontier model for coding and knowledge work.",
            )
        )
        self.assertEqual(
            fn.classify_category("Grok 5", "Our new frontier model for coding and knowledge work.", "company_product"),
            "new_model",
        )

        # 2. Backfill retroativo de 90 dias preserva snapshots reais e reconstrói evolução por release_date
        real_snaps = [
            {
                "date": "2026-12-30",
                "leader_id": "anthropic/claude-opus-5.6",
                "leader_name": "Claude Opus 5.6",
                "leader_score": 95.0,
                "top15": [],
                "top_by_provider": {"anthropic": {"id": "anthropic/claude-opus-5.6", "name": "Claude Opus 5.6", "score": 95.0}},
            },
            {
                "date": "2027-01-01",
                "leader_id": "anthropic/claude-opus-5.6",
                "leader_name": "Claude Opus 5.6",
                "leader_score": 95.0,
                "top15": [],
                "top_by_provider": {"anthropic": {"id": "anthropic/claude-opus-5.6", "name": "Claude Opus 5.6", "score": 95.0}},
            },
        ]
        models_pool = [
            {
                "canonical_id": "anthropic/claude-opus-5.5",
                "name": "Claude Opus 5.5",
                "provider": "anthropic",
                "release_date": "2026-09-15",
                "composite_score": 88.3,
                "sources_count": 3,
            },
            {
                "canonical_id": "anthropic/claude-opus-5.6",
                "name": "Claude Opus 5.6",
                "provider": "anthropic",
                "release_date": "2026-12-15",
                "composite_score": 95.0,
                "sources_count": 3,
            },
        ]
        filled = fb.backfill_history_snapshots(real_snaps, models_pool, today_str="2027-01-01", days=90)
        self.assertGreaterEqual(len(filled), 89)
        by_date = {s["date"]: s for s in filled}
        self.assertTrue(by_date["2026-11-01"].get("estimated"))
        self.assertEqual(by_date["2026-11-01"]["top_by_provider"]["anthropic"]["score"], 88.3)
        self.assertEqual(by_date["2026-12-20"]["top_by_provider"]["anthropic"]["score"], 95.0)
        self.assertFalse(by_date["2027-01-01"].get("estimated", False))


class TestSecurityAndCoreFixes(unittest.TestCase):
    def _make_handler(self, headers: dict[str, str], port: int = 8090):
        handler = object.__new__(manage.SafeStaticHTTPRequestHandler)
        handler.headers = headers
        handler.server = mock.Mock(server_address=("127.0.0.1", port))
        return handler

    def test_ssrf_protection_blocks_private_and_redirects(self) -> None:
        self.assertFalse(fn._is_public_routable_url("http://example.com/"))
        self.assertFalse(fn._is_public_routable_url("https://127.0.0.1/secret"))
        self.assertFalse(fn._is_public_routable_url("https://169.254.169.254/latest/meta-data/"))
        self.assertFalse(fn._is_public_routable_url("https://10.0.0.5/internal"))
        self.assertFalse(fn._is_public_routable_url("https://[::1]/"))
        self.assertFalse(fn._is_public_routable_url("https://[::ffff:127.0.0.1]/"))

        def fake_getaddrinfo_private(host, port, type=0):  # noqa: ARG001
            if "internal" in host:
                return [(2, 1, 6, "", ("192.168.1.10", port))]
            return [(2, 1, 6, "", ("93.184.216.34", port))]

        with mock.patch.object(fn.socket, "getaddrinfo", side_effect=fake_getaddrinfo_private):
            self.assertTrue(fn._is_public_routable_url("https://public.example/post"))
            self.assertFalse(fn._is_public_routable_url("https://internal.example/admin"))
            rh = fn._SafeRedirectHandler()
            req = fn.urllib.request.Request("https://public.example/post")
            with self.assertRaises(fn.urllib.error.URLError):
                rh.redirect_request(req, None, 302, "Found", {}, "https://internal.example/admin")
            with self.assertRaises(fn.urllib.error.URLError):
                rh.redirect_request(req, None, 302, "Found", {}, "http://public.example/downgrade")

    def test_exact_cors_and_origin_enforcement(self) -> None:
        h_ok_ip = self._make_handler({"Origin": "http://127.0.0.1:8090"}, port=8090)
        self.assertEqual(h_ok_ip._get_allowed_cors_origin(), "http://127.0.0.1:8090")
        self.assertTrue(h_ok_ip._is_trusted_origin(require_origin=True))

        h_ok_lh = self._make_handler({"Origin": "http://localhost:8090"}, port=8090)
        self.assertEqual(h_ok_lh._get_allowed_cors_origin(), "http://localhost:8090")

        h_ok_gh = self._make_handler({"Origin": "https://gabri3lazevedo.github.io"}, port=8090)
        self.assertEqual(h_ok_gh._get_allowed_cors_origin(), "https://gabri3lazevedo.github.io")

        h_ok_dyn = self._make_handler({"Origin": "http://127.0.0.1:9123"}, port=9123)
        self.assertEqual(h_ok_dyn._get_allowed_cors_origin(), "http://127.0.0.1:9123")

        h_bad_port = self._make_handler({"Origin": "http://127.0.0.1:5173"}, port=8090)
        self.assertIsNone(h_bad_port._get_allowed_cors_origin())
        self.assertFalse(h_bad_port._is_trusted_origin(require_origin=True))
        self.assertFalse(h_bad_port._is_read_origin_allowed())

        h_bad_ref = self._make_handler({"Referer": "http://localhost:3000/app"}, port=8090)
        self.assertFalse(h_bad_ref._is_trusted_origin(require_origin=False))
        self.assertFalse(h_bad_ref._is_read_origin_allowed())

        h_cross_site = self._make_handler({"Sec-Fetch-Site": "cross-site"}, port=8090)
        self.assertFalse(h_cross_site._is_read_origin_allowed())

    def test_radar_one_time_code_and_lab_basename_validation(self) -> None:
        code = manage.issue_radar_one_time_code(ttl_seconds=60)
        self.assertTrue(manage.consume_radar_one_time_code(code))
        self.assertFalse(manage.consume_radar_one_time_code(code))

        expired = manage.issue_radar_one_time_code(ttl_seconds=60)
        with manage._RADAR_CODES_LOCK:
            manage._RADAR_ONE_TIME_CODES[expired] = manage.time.monotonic() - 1.0
        self.assertFalse(manage.consume_radar_one_time_code(expired))

        self.assertFalse(manage.is_safe_artifact_basename("."))
        self.assertFalse(manage.is_safe_artifact_basename(".."))
        self.assertFalse(manage.is_safe_artifact_basename("sub/file.html"))
        self.assertFalse(manage.is_safe_artifact_basename("sub\\file.html"))
        self.assertTrue(manage.is_safe_artifact_basename("datapulse.html"))
        self.assertEqual(manage.sanitize_folder_segment(".."), "")
        self.assertEqual(manage.sanitize_folder_segment("."), "")

    def test_open_path_and_chat_os_integrity(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            db_path = tmp_path / "test_chat_os.db"
            tok_path = tmp_path / "bridge.token"
            fake_root = tmp_path / "ai_center"
            fake_proj = tmp_path / "projeto_ligado"
            fake_unlinked = tmp_path / "nao_ligado"
            fake_dot_dir = fake_root / ".git"
            for d in (fake_root, fake_proj, fake_unlinked, fake_dot_dir):
                d.mkdir(parents=True, exist_ok=True)

            env_patch = {
                "AI_CENTER_CHAT_DB": str(db_path),
                "AI_CENTER_BRIDGE_TOKEN_PATH": str(tok_path),
            }
            with mock.patch.dict(manage.os.environ, env_patch, clear=False):
                chat_os._INIT_DONE_PATHS.clear()
                chat_os.init_db(force=True)

                # 1. compute_versioned_title aligned with Radar "(vN)"
                self.assertEqual(chat_os.compute_versioned_title("Projeto X", 2), "Projeto X (v2)")
                self.assertEqual(chat_os.compute_versioned_title("Projeto X (v2)", 3), "Projeto X (v3)")

                # 2. open-path blocks dotfiles (~/.ssh, .git) and unlinked dirs outside ROOT_DIR
                st_ssh, _ = manage.resolve_allowed_chat_open_path(str(Path.home() / ".ssh"), fake_root)
                self.assertEqual(st_ssh, 403)
                st_dot, _ = manage.resolve_allowed_chat_open_path(str(fake_dot_dir), fake_root)
                self.assertEqual(st_dot, 403)
                st_unlinked, _ = manage.resolve_allowed_chat_open_path(str(fake_unlinked), fake_root)
                self.assertEqual(st_unlinked, 403)
                st_root, _ = manage.resolve_allowed_chat_open_path(str(fake_root), fake_root)
                self.assertEqual(st_root, 200)

                # Linked folder allowed
                chat_os.sync_sidebar({"platform": "gemini", "only_pinned": False, "chats": [{"id": "chat_link_1", "title": "Link Test", "pinned_in_gemini": True}]})
                chat_os.update_chat({"chat_id": "gemini:chat_link_1", "linked_local_path": str(fake_proj)})
                st_linked, _ = manage.resolve_allowed_chat_open_path(str(fake_proj), fake_root)
                self.assertEqual(st_linked, 200)

                # 3. sync_sidebar truncation (>500) skips destructive unpin/prune
                big_chats = [{"id": f"bulk_{i}", "title": f"Chat {i}", "pinned_in_gemini": True} for i in range(505)]
                res_big = chat_os.sync_sidebar({"platform": "gemini", "only_pinned": True, "full_sidebar": True, "chats": big_chats})
                self.assertTrue(res_big["truncated"])
                listed = chat_os.list_chats({"status": "all", "grouped": "0", "pinned_only": "0"})["threads"]
                kept = next((t for t in listed if t["id"] == "gemini:chat_link_1"), None)
                self.assertIsNotNone(kept)
                self.assertTrue(kept["pinned_in_gemini"])

                # 4. import_private_backup deduplicates checkpoints by content hash, not timestamp
                same_ts = "2026-12-26T00:00:00Z"
                backup_file = tmp_path / "backup.json"
                backup_payload = {
                    "folders": [],
                    "threads": [{"id": "gemini:cp_chat", "platform": "gemini", "external_id": "cp_chat", "title": "CP Chat", "pinned_in_gemini": 1}],
                    "turns": [],
                    "checkpoints": [
                        {"chat_id": "gemini:cp_chat", "source": "ollama", "checkpoint_md": "OBJETIVO: A", "boot_prompt": "Boot A", "created_at": same_ts},
                        {"chat_id": "gemini:cp_chat", "source": "ollama", "checkpoint_md": "OBJETIVO: B", "boot_prompt": "Boot B", "created_at": same_ts},
                        {"chat_id": "gemini:cp_chat", "source": "ollama", "checkpoint_md": "OBJETIVO: A", "boot_prompt": "Boot A", "created_at": "2026-12-26T00:05:00Z"},
                    ],
                }
                backup_file.write_text(json.dumps(backup_payload), encoding="utf-8")
                res_imp = chat_os.import_private_backup(backup_file, replace=False)
                self.assertEqual(res_imp["checkpoints"], 2)

                # 5. get_pending_handoffs expires stale entries without nested lock inside open read
                conn = chat_os._connect()
                try:
                    conn.execute(
                        "INSERT INTO pending_handoffs (id, kind, source_chat_id, source_title, status, created_at, expires_at) VALUES (?, 'boot_new', ?, 'T', 'pending', ?, ?)",
                        ("ho_exp_1", "gemini:cp_chat", "2026-12-25T00:00:00Z", "2026-12-25T00:10:00Z"),
                    )
                    conn.commit()
                finally:
                    conn.close()
                ho_res = chat_os.get_pending_handoffs()
                self.assertEqual(ho_res["handoffs"], [])

                # 6. audit_privacy catches app_state.json, project_ideas.json, .env* and supabase/
                priv_dir = tmp_path / "repo_dirty"
                (priv_dir / "supabase").mkdir(parents=True, exist_ok=True)
                (priv_dir / "app_state.json").write_text("{}", encoding="utf-8")
                (priv_dir / "project_ideas.json").write_text("{}", encoding="utf-8")
                (priv_dir / ".env.local").write_text("SECRET=1", encoding="utf-8")
                audit = chat_os.audit_privacy(priv_dir)
                self.assertFalse(audit["ok"])
                joined_issues = " ".join(audit["issues"])
                for needle in ("app_state.json", "project_ideas.json", ".env.local", "supabase/"):
                    self.assertIn(needle, joined_issues)

                # 7. _check_ollama_quick returns reachable=False when /api/tags fails and llama.cpp is off
                with (
                    mock.patch.object(chat_os, "_probe_llamacpp_models", return_value=[]),
                    mock.patch.object(chat_os.socket, "create_connection"),
                    mock.patch.object(chat_os.urllib.request, "urlopen", side_effect=OSError("bad tags")),
                ):
                    ol = chat_os._check_ollama_quick(force=True)
                self.assertFalse(ol["reachable"])
                self.assertIn("numThread", ol)

            chat_os._INIT_DONE_PATHS.clear()


if __name__ == "__main__":
    unittest.main()
