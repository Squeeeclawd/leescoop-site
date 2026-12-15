#!/usr/bin/env python3
"""Bind direct Codex evidence; preview or build a reviewed batch without pushing."""
import argparse
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import subprocess
import sys
import publishing_workflow as w


def require(value, message):
    if not value:
        raise ValueError(message)


def proof(role, path, session, records, now):
    report = w.load_json(path)
    require(report["tier"] == role and session["kind"] == "codex" and session["status"] == "completed",
            "Wrong or incomplete Codex role")
    require(session["model"] == report["model"].removeprefix("openai/"), "Actual model differs from report")
    require(session["threadId"] and report.get("threadId", session["threadId"]) == session["threadId"],
            "Unexpected report thread")
    started, finished = [datetime.fromtimestamp(session[key], timezone.utc) for key in ("startedAt", "completedAt")]
    require(now - timedelta(hours=24) <= started <= w.timestamp(report["completedAt"]) <= finished <= now,
            "Expired or inconsistent report")
    report_hash = w.file_hash(path)
    values = (str(path), report_hash, report["inputSha256"], session["threadId"], report["completedAt"])
    matches = [step for step in session["step"] if step.get("status") == "completed" and step.get("exitCode") == 0
               and step["output"]["truncated"] is False and all(v in step["output"]["text"] for v in values)]
    require(len(matches) == 1, "Expected one successful hash-bound tool result")
    step = matches[0]
    require(session["replyId"] and session["turnId"] and step["id"], "Missing tool or response identity")
    require(w.file_hash(Path(report["inputPath"])) == report["inputSha256"], "Reviewed input changed")
    receipt = (f'codex-desktop:{session["threadId"]};turn:{session["turnId"]};'
               f'result:{step["id"]};reply:{session["replyId"]}')
    model = "openai/" + session["model"]
    common = dict(model=model, api="codex-desktop")
    route = dict(**common, auth="oauth", sessionKey=session["threadId"],
                 verifiedAt=finished.isoformat(), expiresAt=(started + timedelta(hours=24)).isoformat(),
                 evidence=f"Direct Codex ChatGPT sign-in checked. Completed {role} report SHA-256 {report_hash}.",
                 successfulInferenceReceipt=receipt)
    job = dict(**common, completedAt=finished.isoformat(), receipt=receipt, inputSha256=report["inputSha256"],
               reportSha256=report_hash, reportPath=str(path), observationPath=str(records),
               observationSha256=w.file_hash(records))
    return report, route, job


def bind(directory, config, now):
    directory = directory.resolve()
    records = directory / "codex-observations.json"
    sessions = json.loads(records.read_text())
    require(len(sessions) == 2 and len({s["threadId"] for s in sessions}) == 2, "Two independent threads required")
    discovery, routine, source = proof("routine", directory / "discovery.json", sessions[0], records, now)
    review, reviewer, editorial = proof("review", directory / "review.json", sessions[1], records, now)
    path = directory / "candidate.json"
    require(review["approved"] is True and review["inputPath"] == str(path), "Unapproved candidate input")
    candidate = w.load_json(path)
    items = candidate["items"]
    require(items and [i["slug"] for i in items] == review.get("slugs", [review.get("slug")]),
            "Review must identify every candidate")
    require(w.timestamp(discovery["completedAt"]) <= w.timestamp(review["completedAt"]), "Review predates discovery")
    if "sourceUrl" in discovery:
        sources = [(discovery["sourceUrl"], discovery["inputPath"], discovery["inputSha256"])]
    else:
        index = w.load_json(Path(discovery["inputPath"]))
        sources = [(s["url"], s["textPath"], s["textSha256"]) for s in index["sources"]]
    for item in items:
        text = Path(item["evidence"]["sources"][0]["textPath"])
        require((item["sourceUrl"], str(text), w.file_hash(text)) in sources, "Wrong source document")
        item.update(verified=True, reviewed=True, verifiedAt=review["completedAt"])
    config["routes"].update(routine=routine, review=reviewer)
    candidate["workflowEvidence"] = {"routine": source, "review": editorial}
    for tier in ("routine", "review"):
        w.route_evidence(candidate, config, tier, now)
    return candidate


def build(args):
    require(w.RUN_RE.fullmatch(args.run), "Invalid run ID")
    state = args.state.resolve()
    require(not state.is_relative_to(w.ROOT), "State must be outside the release checkout")
    auth = subprocess.run(["codex", "login", "status"], capture_output=True, text=True, check=True)
    require("Logged in using ChatGPT" in (auth.stdout + auth.stderr).splitlines(), "Codex sign-in not confirmed")
    now = datetime.now(timezone.utc)
    config = w.load_json(args.config)
    envelope = bind(args.evidence_dir, config, now)
    if args.fresh_art:
        require(all(w.is_native(item) for item in envelope["items"]),
                "Fresh art mode requires a new Codex image for every post")
    ledger = w.load_json(state / "ledger.json") if (state / "ledger.json").exists() else {}
    selected, rejected, assets = w.evaluate(envelope["items"], config, now.astimezone(w.NY), w.ROOT, ledger)
    require(not rejected and selected, f"Invalid or duplicate candidates: {rejected}")
    for item in selected:
        preserved = item.get("coverPreservationEvidence")
        if isinstance(preserved, dict) and preserved.get("sha256"):
            require(assets[item["slug"]] == preserved["sha256"], "Archived artwork changed")
    summary = dict(run=args.run, status="preview", selected=[i["slug"] for i in selected],
                   envelopeHash=w.digest(envelope), checkout=w.release_head(w.ROOT), coverHashes=assets)
    if not args.build:
        return summary
    _, covers = w.selected_paths({"selected": selected})
    require(w.status_paths(w.ROOT) <= covers, "Unrelated changes in release checkout")
    pub = config["publication"]
    remote = w.git(w.ROOT, "ls-remote", "--heads", pub["remote"], "refs/heads/" + pub["branch"]).split()
    require(remote and remote[0] == summary["checkout"], "Production branch moved")
    config_path = state / "config" / f"{args.run}.json"
    input_path = state / "inbox" / f"{args.run}-candidates.json"
    with w.lock(state):
        active = w.active_path(state)
        require(not active.exists() or w.load_json(active)["run"] == args.run, "Another release is active")
        for path, data in ((config_path, config), (input_path, envelope)):
            if path.exists():
                require(w.load_json(path) == data, "Conflicting release evidence")
            else:
                w.save(path, data)
    base = [sys.executable, "-B", str(w.ROOT / "scripts/publishing_workflow.py"),
            "--state", str(state), "--config", str(config_path)]
    for stage in ("prepare", "gate", "materialize", "quality"):
        command = [*base, stage, "--run", args.run]
        if stage != "quality":
            command += ["--input", str(input_path)]
        if stage in ("materialize", "quality"):
            command += ["--release-root", str(w.ROOT)]
        result = subprocess.run(command, cwd=w.ROOT, capture_output=True, text=True)
        require(result.returncode == 0, result.stdout[-1600:] or result.stderr[-600:])
        if stage in ("prepare", "gate"):
            report = json.loads(result.stdout)
            require(report["selected"] == summary["selected"] and not report["rejected"], "Selection changed")
    return {**summary, "status": "quality_passed", "config": str(config_path), "input": str(input_path)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--state", type=Path, required=True)
    parser.add_argument("--run", required=True)
    parser.add_argument("--evidence-dir", type=Path, required=True)
    parser.add_argument("--config", type=Path, default=w.ROOT / "docs/workflow/sources.json")
    parser.add_argument("--fresh-art", action="store_true", help="Require new signed-in native artwork for all posts.")
    parser.add_argument("--build", action="store_true", help="Prepare, gate, materialize and test. Default is preview.")
    try:
        print(json.dumps(build(parser.parse_args())))
        return 0
    except (OSError, ValueError, TypeError, KeyError, IndexError, subprocess.SubprocessError) as exc:
        print(json.dumps(dict(status="blocked", error=str(exc))))
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
