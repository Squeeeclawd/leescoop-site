"""No production state, network, model calls or credentials in these fixtures."""
import copy
from datetime import datetime, timedelta, timezone
from io import BytesIO
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from PIL import Image
import publishing_direct as direct
import publishing_health as health
import publishing_live as live
import publishing_workflow as w


class DirectTests(unittest.TestCase):
    def test_independent_native_jobs_are_bound_to_the_approved_input(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory).resolve()
            source = root / "source.txt"
            source.write_text("Official dates")
            url = "https://example.org/event"
            item = dict(slug="event", sourceUrl=url, evidence={"sources": [{"textPath": str(source)}]})
            w.save(root / "candidate.json", {"items": [item]})
            now = datetime(2026, 12, 15, 14, tzinfo=timezone.utc)
            sessions = []
            for tier, filename, original in (("routine", "discovery.json", source), ("review", "review.json", root / "candidate.json")):
                path = root / filename
                report = dict(tier=tier, approved=True, slug="event", sourceUrl=url, model="openai/fixture",
                              threadId=tier, inputPath=str(original), inputSha256=w.file_hash(original),
                              completedAt=(now - timedelta(minutes=1)).isoformat())
                w.save(path, report)
                output = " ".join([str(path), w.file_hash(path), report["inputSha256"], tier, report["completedAt"]])
                sessions.append(dict(kind="codex", status="completed", model="fixture", threadId=tier,
                    replyId="reply", turnId="turn", startedAt=now.timestamp()-120, completedAt=now.timestamp()-10,
                    step=[dict(status="completed", exitCode=0, id="step", output=dict(truncated=False, text=output))]))
            records = root / "codex-observations.json"
            records.write_text(json.dumps(sessions))
            config = {"routes": {}}
            bound = direct.bind(root, config, now)
            self.assertTrue(bound["items"][0]["reviewed"])
            changed = copy.deepcopy(bound)
            changed["items"][0]["title"] = "New copy"
            with self.assertRaisesRegex(ValueError, "approved Codex"):
                w.route_evidence(changed, config, "review", now)
            sessions[1]["threadId"] = sessions[0]["threadId"]
            records.write_text(json.dumps(sessions))
            with self.assertRaisesRegex(ValueError, "independent"):
                direct.bind(root, config, now)
            with self.assertRaisesRegex(ValueError, "observation changed"):
                w.route_evidence(bound, config, "routine", now)

    def test_png_proof_optional_webp_and_calendar(self):
        def image(format, dimensions):
            buffer = BytesIO()
            Image.new("RGB", dimensions).save(buffer, format)
            return buffer.getvalue()
        png = image("PNG", (1216, 704))
        variant = image("WEBP", (520, 301))
        reminder = b"BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:sample@leescoop.com\nDTSTART:20261216T140000Z\nEND:VEVENT\nEND:VCALENDAR"
        item = dict(kind="event", title="Sample", slug="sample", sourceUrl="https://example.org/", coverImage="/covers/a.png")
        def fetch(url, evidence, **kwargs):
            resources = {"/sample/": html, "/covers/a.png": png, "/media/a.png.520.webp": variant,
                         "/calendar/sample.ics": reminder}
            return resources[url.removeprefix(live.ORIGIN)], dict(httpStatus=200, finalUrl=url, contentType="text/html")
        for responsive in (False, True):
            srcset = 'srcset="/media/a.png.520.webp 520w"' if responsive else ''
            html = (f'<article><h1>Sample</h1><img src="/covers/a.png" {srcset}>'
                    '<a href="https://example.org/">Source</a><a href="/calendar/sample.ics">Save</a></article>').encode()
            with patch.object(live, "fetch", side_effect=fetch):
                result = live.verify_article(item, {"sha256": live.sha(png)}, {"articles": []})
                self.assertEqual(result["coverSha256"], live.sha(png))
                self.assertEqual("responsiveCoverSha256" in result, responsive)
                self.assertEqual(result["calendarSha256"], live.sha(reminder))
                with self.assertRaises(live.VerificationError):
                    live.verify_article(item, {"sha256": "corrupt"}, {"articles": []})

    def test_historical_job_does_not_mask_current_job(self):
        with tempfile.TemporaryDirectory() as directory:
            state = Path(directory)
            now = datetime(2026, 12, 15, 14, tzinfo=w.NY)
            report = dict(schema="leescoop.discovery.report.v1", model="retired",
                          runDate="2026-12-01", completedAt=now.replace(day=1).isoformat())
            w.save(state / "discovery/old.json", report)
            result = health.health(state, now)
            self.assertEqual(len(result["historicalFindings"]), 1)
            self.assertIn("discovery:missing", result["issues"])
            report.update(runDate="2026-12-15", completedAt=now.isoformat())
            w.save(state / "discovery/current.json", report)
            self.assertTrue(any("current.json" in issue for issue in health.health(state, now)["issues"]))


if __name__ == "__main__":
    unittest.main()
