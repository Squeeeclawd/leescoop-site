"""Export and validate one signed-in Codex image, without a model or provider override."""
import argparse
import base64
from datetime import datetime, timedelta, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess

ROOT = Path(__file__).resolve().parents[1]
API = "codex-imagegen"
UUID = r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}"
EXPORT = """require('sharp')(require('fs').readFileSync(0))
  .resize(1216,704,{fit:'cover'}).png().toBuffer()
  .then(data=>process.stdout.write(data)).catch(err=>{console.error(err);process.exit(1)})"""


def check(condition, message):
    if not condition:
        raise ValueError(message)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def native_result(home, thread, turn, task):
    """Read just the requested completed image item from the named local Codex thread."""
    check(re.fullmatch(UUID, thread) and re.fullmatch(UUID, turn) and re.fullmatch("exec-" + UUID, task),
          "Invalid Codex image identity")
    sessions = home / "sessions"
    files = list(sessions.glob(f"????/??/??/rollout-*-{thread}.jsonl"))
    check(len(files) == 1 and files[0].resolve().is_relative_to(sessions.resolve()), "No unique Codex session")
    with files[0].open("rb") as stream:
        for line in stream:
            if task.encode() not in line or b"image_gen.generation" not in line:
                continue
            event = json.loads(line).get("payload", {})
            item = event.get("item", {})
            if (event.get("type") == "item_completed" and event.get("thread_id") == thread
                    and event.get("turn_id") == turn and item.get("id") == task
                    and item.get("kind") == "image_gen.generation"):
                check(item.get("status") == "completed" and not item.get("failure") and item.get("generationId")
                      and item.get("revisedPrompt"), "No successful native image generation")
                return item, datetime.fromtimestamp(event["completed_at_ms"] / 1000, timezone.utc)
    raise ValueError("Missing completed Codex image result")


def export(root, slug, thread, turn, task, now, home=None):
    check(re.fullmatch("[a-z0-9]+(?:-[a-z0-9]+)*", slug), "Unsafe cover slug")
    home = home or Path(os.environ.get("CODEX_HOME") or Path.home() / ".codex")
    item, completed = native_result(home, thread, turn, task)
    check(now - timedelta(hours=24) <= completed <= now, "Stale or future image")
    original = home / "generated_images" / thread / (task + ".png")
    raw = base64.b64decode(item["result"], validate=True)
    check(Path(item["savedPath"]) == original and not original.is_symlink() and original.read_bytes() == raw,
          "Original does not match the actual generation")
    refs = []
    for ref in item["inputImages"]:
        name = Path(ref["path"]).name
        check(re.fullmatch(r"[a-z0-9._-]+\.png", name), "Unexpected style reference")
        reference = subprocess.run(["git", "show", "HEAD:public/covers/" + name], cwd=root,
                                   capture_output=True, check=True).stdout
        check(sha(reference) == ref["sha256"] and reference != raw, "Unverified house style reference")
        refs.append(dict(name=name, sha256=sha(reference)))
    check(refs, "At least one published LeeScoop style reference required")
    png = subprocess.run(["node", "-e", EXPORT], cwd=root, input=raw, capture_output=True, check=True).stdout
    proof = dict(api=API, slug=slug, threadId=thread, turnId=turn, taskId=task, generationId=item["generationId"],
                 completedAt=completed.isoformat(), promptSha256=sha(item["revisedPrompt"].encode()),
                 references=refs, rawSha256=sha(raw), coverSha256=sha(png))
    return png, proof


def verify(candidate, root, config, now):
    proof = candidate["imageEvidence"]
    check(all(config["routes"][tier].get("api") == "codex-desktop" for tier in ("routine", "review")),
          "Built-in covers require direct Codex discovery and review")
    check(candidate.get("coverReviewed") is True and candidate.get("coverDisclosure")
          and "illustration" in candidate["coverDisclosure"].lower()
          and (candidate["kind"] == "news" or candidate["coverDisclosure"] in candidate["summary"]),
          "Missing visual review or disclosure")
    slug = candidate["slug"]
    check(candidate["coverImage"] == f"/covers/{slug}.png", "Cover must belong to the reviewed slug")
    png, verified = export(root, slug, proof["threadId"], proof["turnId"], candidate["imageTaskId"], now)
    check(proof == verified and (root / "public" / "covers" / (slug + ".png")).read_bytes() == png,
          "Native generation, approved evidence and final cover do not match")
    reviewed = datetime.fromisoformat(candidate["verifiedAt"].replace("Z", "+00:00"))
    check(datetime.fromisoformat(proof["completedAt"]) <= reviewed, "Cover generated after editorial review")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("slug", "thread", "turn", "task"):
        parser.add_argument("--" + name, required=True)
    args = parser.parse_args()
    png, proof = export(ROOT, args.slug, args.thread, args.turn, args.task, datetime.now(timezone.utc))
    path = ROOT / "public" / "covers" / (args.slug + ".png")
    if path.exists():
        check(not path.is_symlink() and path.read_bytes() == png, "Refusing to replace another cover")
    else:
        with path.open("xb") as output:
            output.write(png)
    print(json.dumps(dict(coverOrigin="generated", coverImage=f"/covers/{path.name}",
                          imageTaskId=args.task, imageEvidence=proof)))


if __name__ == "__main__":
    main()
