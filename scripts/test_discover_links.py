import argparse
import hashlib
import json
from pathlib import Path
import tempfile
import unittest

from discover_links import classify, collect


def inputs(**kwargs):
    return argparse.Namespace(**(dict(document=[], journal=[], search=[], submission=[]) | kwargs))


class TestDiscoveryLinks(unittest.TestCase):
    def test_facebook_urls(self):
        stable = "https://www.facebook.com/events/123456/"
        self.assertEqual(classify("https://m.facebook.com/events/Lee-Park/holiday-show/123456/?ref=foo"),
                         ("facebook-event", stable))
        self.assertEqual(classify(stable + "?event_time_id=88&fbclid=foo")[1], stable + "?event_time_id=88")
        for url in ("https://www.facebook.com/groups/abc/", "https://facebook.com/upcoming",
                    "https://user@facebook.com/events/123456/", "javascript:alert(1)"):
            self.assertIsNone(classify(url))
        self.assertEqual(classify("https://fb.me/e/abc123")[0], "facebook-share-unresolved")

    def test_sources_merge_without_verifying(self):
        with tempfile.TemporaryDirectory() as folder:
            html, results = [Path(folder) / name for name in ("calendar.html", "search.json")]
            html.write_text('''<base href="https://example.com/town/">
              <a href="https://m.facebook.com/events/123/?fbclid=xyz"><b>Public show</b></a>
              <a href="../event/second">Second show</a><a href="/events/category/library/">Library</a>
              <script type="application/ld+json">{"@graph":[{"@type":"MusicEvent","name":"Show 3","url":"third"}]}</script>''')
            results.write_text(json.dumps({"query": "events in Cape Coral",
                "results": [{"url": "https://www.facebook.com/events/123", "title": "Public show"}]}))
            report = collect(inputs(document=[("https://example.com/list", html)], search=[results],
                                    submission=["https://www.facebook.com/events/123"]))
            self.assertEqual(report["count"], 3)
            events = {e["sourceUrl"]: e for e in report["leads"]}
            self.assertIn("https://example.com/event/second", events)
            self.assertIn("https://example.com/town/third", events)
            fb = events["https://www.facebook.com/events/123/"]
            self.assertEqual(fb["status"], "unverified")
            self.assertEqual([r["via"] for r in fb["discoveredVia"]], ["calendar-link", "search", "submitted-link"])
            self.assertEqual(fb["discoveredVia"][0]["anchorText"], "Public show")

    def test_journal_hash_and_identity(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            for name in ("runs", "documents"):
                (root / name).mkdir()
            url, fetched = "https://example.com/calendar", "2026-12-03T12:00:00+00:00"
            body = b'<a href="https://fb.me/e/abc">Market</a>'
            key = hashlib.sha256((url + fetched).encode()).hexdigest()[:24]
            body_path = root / "documents" / (key + ".body")
            body_path.write_bytes(body)
            journal = root / "runs" / "day.json"
            journal.write_text(json.dumps({"schema": "leescoop.source.requests.v1", "requests": [
                {"robots": True, "status": 200}, {"status": 403},
                {"url": url, "status": 200, "fetchedAt": fetched, "sha256": hashlib.sha256(body).hexdigest()}]}))
            report = collect(inputs(journal=[journal]))
            self.assertEqual(report["leads"][0]["discoveredVia"][0]["fetchedAt"], fetched)
            body_path.write_text("changed")
            with self.assertRaisesRegex(ValueError, "hash mismatch"):
                collect(inputs(journal=[journal]))

    def test_bad_inputs_are_not_empty_successes(self):
        with self.assertRaises(ValueError):
            collect(inputs(submission=["https://www.facebook.com/groups/local/"]))
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "failed.json"
            path.write_text('{"error":"search failed","results":[]}')
            with self.assertRaises(ValueError):
                collect(inputs(search=[path]))


if __name__ == "__main__":
    unittest.main()
