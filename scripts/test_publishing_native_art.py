"""Native generation tests use only temporary data and no outside services."""
import base64
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import publishing_native_art as art
import publishing_workflow as workflow


class NativeImageTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.thread = "11111111-1111-1111-1111-111111111111"
        self.turn = self.thread.replace("1", "2")
        self.task = "exec-" + self.thread.replace("1", "3")
        self.now = datetime(2026, 12, 15, 15, tzinfo=timezone.utc)
        self.original = self.root / "generated_images" / self.thread / (self.task + ".png")
        self.original.parent.mkdir(parents=True)
        self.original.write_bytes(b"original")
        self.session = self.root / "sessions/2026/12/15" / f"rollout-local-{self.thread}.jsonl"
        self.session.parent.mkdir(parents=True)
        self.image = dict(id=self.task, generationId="generation", kind="image_gen.generation",
                          savedPath=str(self.original), status="completed", failure=None, revisedPrompt="Subject",
                          inputImages=[dict(path="reference.png", sha256=art.sha(b"reference"))],
                          result=base64.b64encode(b"original").decode())
        record = dict(type="item_completed", thread_id=self.thread, turn_id=self.turn, item=self.image,
                      completed_at_ms=int(self.now.timestamp()*1000))
        self.session.write_text(json.dumps(dict(payload=record)) + "\n")

    def export(self, now=None):
        with patch.object(art.subprocess, "run") as call:
            call.return_value.stdout = b"reference"
            return art.export(self.root, "story", self.thread, self.turn, self.task, now or self.now, self.root)

    def test_requires_real_task_and_unchanged_output(self):
        _, evidence = self.export()
        self.assertEqual(evidence["rawSha256"], art.sha(b"original"))
        with self.assertRaisesRegex(ValueError, "Missing completed"):
            art.native_result(self.root, self.thread, self.thread, self.task)
        with self.assertRaisesRegex(ValueError, "Stale"):
            self.export(self.now + timedelta(hours=25))
        self.original.write_bytes(b"replacement")
        with self.assertRaisesRegex(ValueError, "actual generation"):
            self.export()

    def test_rejects_failure_and_missing_reference(self):
        record = json.loads(self.session.read_text())
        item = record["payload"]["item"]
        item["failure"] = "cancelled"
        self.session.write_text(json.dumps(record))
        with self.assertRaisesRegex(ValueError, "successful"):
            self.export()
        item.update(failure=None, inputImages=[])
        self.session.write_text(json.dumps(record))
        with self.assertRaisesRegex(ValueError, "style reference"):
            self.export()

    def test_reviewed_bytes_slug_and_approval_required(self):
        png, proof = self.export()
        config = dict(routes={k: dict(api="codex-desktop") for k in ("routine", "review")})
        candidate = dict(kind="event", slug="story", imageEvidence=proof, coverReviewed=True, coverDisclosure="Illustration.",
                         summary="Illustration.", coverImage="/covers/story.png", imageTaskId=self.task,
                         verifiedAt=self.now.isoformat())
        path = self.root / "public/covers/story.png"
        path.parent.mkdir(parents=True)
        path.write_bytes(png)
        with patch.object(art, "export", return_value=(png, proof)):
            art.verify(candidate, self.root, config, self.now)
            for change in (dict(coverReviewed=False), dict(slug="other"), dict(summary="No credit"),
                           dict(imageEvidence={**proof, "rawSha256": "changed"}),
                           dict(verifiedAt=(self.now - timedelta(minutes=1)).isoformat())):
                with self.assertRaises(ValueError):
                    art.verify({**candidate, **change}, self.root, config, self.now)
            path.write_bytes(b"swap")
            with self.assertRaisesRegex(ValueError, "do not match"):
                art.verify(candidate, self.root, config, self.now)

    def test_same_image_cannot_run_twice(self):
        item = dict(kind="news", slug="first", title="One", sourceUrl="https://example.org/first",
                    coverOrigin="generated", imageEvidence=dict(api=art.API, rawSha256="same"))
        other = dict(item, slug="second", title="Two", sourceUrl="https://example.org/second")
        cfg = dict(publication=dict(selectionPolicy="unlimited-reviewed"))
        ledger = dict(prior=dict(published=True, keys=[], nativeArtSha256="same"))
        with patch.object(workflow, "validate"), patch.object(workflow, "cover"), \
                patch.object(workflow.posts, "duplicate_reason", return_value=None):
            for batch, history in (([item, other], {}), ([item], ledger)):
                with self.assertRaisesRegex(ValueError, "already used"):
                    workflow.evaluate(batch, cfg, self.now, self.root, history)
