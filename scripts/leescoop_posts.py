#!/usr/bin/env python3
"""LeeScoop candidate safety check + markdown writer.

Input is the strict JSON produced from prompts/leescoop_candidates.md.
This script intentionally does not commit, push, or overwrite existing files.
"""
from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
import unicodedata
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit, urlunsplit
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
ARTICLES = ROOT / "src" / "content" / "articles"
COVERS = ROOT / "public" / "covers"

FRONTMATTER_RE = re.compile(r"^---\n(.*?)\n---\n", re.S)

# Older candidate receipts may still use the previous cover label.
LEGACY_COVER_LABEL_RE = re.compile(
    r"^(?P<emphasis>\*{0,2})AI(?:[- ]generated)? (?:conceptual )?(?:event )?illustration(?=[;:.]|\*{0,2}$)",
    re.IGNORECASE | re.MULTILINE,
)


def norm_text(value: str | None) -> str:
    value = value or ""
    value = value.replace("’", "'").replace("‘", "'")
    value = unicodedata.normalize("NFKD", value).encode("ascii", "ignore").decode("ascii")
    value = re.sub(r"[^a-zA-Z0-9]+", " ", value).strip().lower()
    return re.sub(r"\s+", " ", value)


def norm_url(value: str | None) -> str:
    if not value:
        return ""
    try:
        parts = urlsplit(value.strip())
        # Strip fragments and common tracking query noise for duplicate matching.
        query_parts = []
        for piece in parts.query.split("&") if parts.query else []:
            key = piece.split("=", 1)[0].lower()
            if key.startswith("utm_") or key in {"fbclid", "gclid", "mc_cid", "mc_eid"}:
                continue
            query_parts.append(piece)
        return urlunsplit((parts.scheme.lower(), parts.netloc.lower(), parts.path.rstrip("/"), "&".join(query_parts), ""))
    except Exception:
        return value.strip().lower()


def recurring_event_url(value: str | None) -> str:
    """Identify dated occurrences of one /event/<series>/ page, not calendars.

    Cross-source identities and materially new programs still need editorial review.
    """
    parts = urlsplit(norm_url(value))
    match = re.fullmatch(r"(/events?/[^/]+)/([0-9]{4}-[0-9]{2}-[0-9]{2})", parts.path)
    if not match:
        return ""
    try:
        datetime.strptime(match[2], "%Y-%m-%d")
    except ValueError:
        return ""
    return urlunsplit((parts.scheme, parts.netloc, match[1], parts.query, ""))


def registrable_domain(value: str | None) -> str:
    """Small dependency-free domain comparison for source-image sanity checks."""
    if not value:
        return ""
    try:
        host = urlsplit(value.strip()).netloc.lower().split("@")[-1].split(":")[0]
    except Exception:
        host = str(value).lower()
    if host.startswith("www."):
        host = host[4:]
    parts = [p for p in host.split(".") if p]
    if len(parts) >= 2:
        return ".".join(parts[-2:])
    return host


def parse_dt(value: str | None) -> datetime | None:
    if not value:
        return None
    try:
        return datetime.fromisoformat(str(value).strip().replace("Z", "+00:00"))
    except Exception:
        return None


def event_start_key(value: Any) -> str:
    """Keep separate same-venue events distinct, normalizing equivalent offsets."""
    parsed = parse_dt(str(value or ""))
    if parsed is not None and parsed.tzinfo is not None:
        return parsed.astimezone(timezone.utc).isoformat()
    return str(value or "")


def has_expired_deadline(item: dict[str, Any], now: datetime | None = None) -> str | None:
    """Catch obvious stale news like a March deadline discovered in May."""
    now = now or datetime.now().astimezone()
    text = " ".join(str(item.get(k, "")) for k in ["title", "excerpt", "summary"])
    month_re = r"(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)"
    # Bind the date to its deadline cue. A distant "by land" or "before
    # heading out" must not turn every historical date in a news story into
    # a deadline (e.g. a rescue date or the start of an ongoing closure).
    cue = r"\b(?:deadline(?:\s+(?:is|on))?|until|by|before|postmarked\s+by)\s*[:\-]?\s*"
    weekday = r"(?:(?:Mon(?:day)?|Tue(?:sday)?|Wed(?:nesday)?|Thu(?:rsday)?|Fri(?:day)?|Sat(?:urday)?|Sun(?:day)?)\s*,?\s*)?"
    for match in re.finditer(cue + weekday + month_re + r"\.?\s+(\d{1,2})(?:,\s*(\d{4}))?", text, re.I):
        month_name, day_raw, year_raw = match.groups()
        month = datetime.strptime(month_name[:3], "%b").month
        year = int(year_raw) if year_raw else now.year
        try:
            deadline = datetime(year, month, int(day_raw), 23, 59, tzinfo=now.tzinfo)
        except ValueError:
            continue
        if deadline < now:
            return deadline.date().isoformat()
    return None


def slugify(value: str) -> str:
    value = unicodedata.normalize("NFKD", value).encode("ascii", "ignore").decode("ascii")
    value = re.sub(r"[^a-zA-Z0-9]+", "-", value).strip("-").lower()
    return value or "untitled"


def parse_scalar(raw: str) -> Any:
    raw = raw.strip()
    if raw in {"", "null", "~"}:
        return ""
    if raw.lower() == "true":
        return True
    if raw.lower() == "false":
        return False
    if (raw.startswith('"') and raw.endswith('"')) or (raw.startswith("'") and raw.endswith("'")):
        return raw[1:-1]
    return raw


def parse_frontmatter(path: Path) -> dict[str, Any]:
    text = path.read_text(encoding="utf-8")
    match = FRONTMATTER_RE.match(text)
    if not match:
        return {}
    data: dict[str, Any] = {}
    lines = match.group(1).splitlines()
    i = 0
    while i < len(lines):
        line = lines[i]
        if not line.strip() or line.lstrip().startswith("#"):
            i += 1
            continue
        if re.match(r"^[A-Za-z0-9_]+:\s*$", line):
            key = line.split(":", 1)[0]
            arr: list[str] = []
            i += 1
            while i < len(lines) and lines[i].startswith("  - "):
                arr.append(parse_scalar(lines[i][4:]))
                i += 1
            data[key] = arr
            continue
        if ":" in line and not line.startswith(" "):
            key, raw = line.split(":", 1)
            data[key.strip()] = parse_scalar(raw)
        i += 1
    return data


def collection_event_identity(item: dict[str, Any]) -> str:
    if item.get("sourceUrlScope") != "collection":
        return ""
    evidence = item.get("eventVerification", {})
    title = norm_text(str(evidence.get("observedTitle") or item.get("sourceEventTitle") or ""))
    start = event_start_key(evidence.get("observedStart") or item.get("sourceEventStart") or item.get("eventDate", ""))
    venue = norm_text(str(item.get("venue", "")))
    if not all((title, start, venue)):
        return ""
    return json.dumps([norm_url(str(item.get("sourceUrl", ""))), title, start, venue], separators=(",", ":"))


def existing_index(articles: Path = ARTICLES) -> dict[str, Any]:
    idx = {"titles": {}, "urls": {}, "slugs": {}, "event_keys": {}, "event_series": {}, "url_records": {}}
    articles.mkdir(parents=True, exist_ok=True)
    for path in articles.glob("*.md"):
        fm = parse_frontmatter(path)
        slug = path.stem
        idx["slugs"][slug] = str(path)
        title_key = norm_text(str(fm.get("title", "")))
        if title_key:
            idx["titles"][title_key] = str(path)
        url_key = norm_url(str(fm.get("sourceUrl", "")))
        if url_key:
            idx["urls"][url_key] = str(path)
            idx["url_records"].setdefault(url_key, []).append({"path": str(path), "identity": collection_event_identity(fm) if fm.get("contentKind") == "event" else ""})
        if str(fm.get("contentKind", "")) == "event":
            event_date = event_start_key(fm.get("eventDate", ""))
            venue_key = norm_text(str(fm.get("venue", "")))
            if event_date and venue_key:
                idx["event_keys"][(event_date, venue_key)] = str(path)
            series = recurring_event_url(str(fm.get("sourceUrl", "")))
            if series:
                idx["event_series"].setdefault(series, []).append({
                    "path": str(path), "start": fm.get("eventDate"),
                    "end": fm.get("eventEndDate") or fm.get("eventDate"),
                })
    return idx


def load_candidates(path: Path) -> dict[str, list[dict[str, Any]]]:
    data = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(data, dict):
        raise ValueError("Input JSON must be an object with events/news arrays")
    events = data.get("events", []) or []
    news = data.get("news", []) or []
    if not isinstance(events, list) or not isinstance(news, list):
        raise ValueError("events and news must be arrays")
    return {"events": events, "news": news}


def duplicate_reason(kind: str, item: dict[str, Any], idx: dict[str, Any]) -> str | None:
    title = norm_text(str(item.get("title", "")))
    source_url = norm_url(str(item.get("sourceUrl", "")))
    slug = slugify(str(item.get("slug") or item.get("title") or ""))
    if slug in idx["slugs"]:
        return f"same slug as {idx['slugs'][slug]}"
    if title and title in idx["titles"]:
        return f"same title as {idx['titles'][title]}"
    if source_url and source_url in idx["urls"]:
        identity = collection_event_identity(item) if kind == "event" else ""
        prior = idx.get("url_records", {}).get(source_url, [])
        if not identity or not prior or any(not row["identity"] or row["identity"] == identity for row in prior):
            return f"same sourceUrl as {idx['urls'][source_url]}"
    if kind == "event":
        event_date = event_start_key(item.get("eventDate", ""))
        venue_key = norm_text(str(item.get("venue", "")))
        if event_date and venue_key and (event_date, venue_key) in idx["event_keys"]:
            return f"same event start time + venue as {idx['event_keys'][(event_date, venue_key)]}"
        series = recurring_event_url(str(item.get("sourceUrl", "")))
        candidate_start = parse_dt(str(item.get("eventDate", "")))
        candidate_end = parse_dt(str(item.get("eventEndDate") or item.get("eventDate", "")))
        for prior in idx.get("event_series", {}).get(series, []):
            prior_start = parse_dt(str(prior.get("start", "")))
            prior_end = parse_dt(str(prior.get("end", "")))
            if all((candidate_start, candidate_end, prior_start, prior_end)):
                # Calendar-day comparison also supports date-only source values.
                lo, hi = sorted((candidate_start.date(), candidate_end.date()))
                old_lo, old_hi = sorted((prior_start.date(), prior_end.date()))
                if lo <= old_hi + timedelta(days=30) and old_lo <= hi + timedelta(days=30):
                    return f"same recurring event series within 30 days as {prior['path']}"
    return None


def yaml_string(value: Any) -> str:
    if value is None:
        return ""
    value = str(value).replace("\\", "\\\\").replace('"', '\\"')
    if value == "" or any(ch in value for ch in [":", "#", "[", "]", "{", "}", ",", "&", "*", "\n", "'", '"']):
        return f'"{value}"'
    return value


def yaml_array(values: Any) -> str:
    if not values:
        return "[]"
    if not isinstance(values, list):
        values = [values]
    return "\n" + "\n".join(f"  - {yaml_string(v)}" for v in values if str(v).strip())


def now_iso() -> str:
    return datetime.now().astimezone().replace(microsecond=0).isoformat()


def body_from_summary(kind: str, item: dict[str, Any]) -> str:
    summary = str(item.get("summary") or item.get("description") or item.get("excerpt") or "").strip()
    source_label = "Official source" if kind == "event" else "Source"
    if kind == "event":
        audience = str(item.get("audience") or "").strip()
        name = str(item.get('sourceName') or 'Official source').replace('[', '').replace(']', '')
        return (
            "## What is it?\n\n"
            f"{summary}\n\n"
            "## Who is it for?\n\n"
            f"{audience or 'Anyone looking for a local event in Lee County.'}\n\n"
            f"## {source_label}\n\n"
            f"Use [{name}]({item.get('sourceUrl')}) for current details, tickets, policies, and schedule changes.\n"
        )
    name = str(item.get('sourceName') or 'Source').replace('[', '').replace(']', '')
    disclosure = str(item.get("coverDisclosure") or "").strip()
    disclosure = LEGACY_COVER_LABEL_RE.sub(r"\g<emphasis>Illustration", disclosure)
    return (
        (f"*{disclosure}*\n\n" if disclosure else "") +
        "## What happened?\n\n"
        f"{summary}\n\n"
        f"## {source_label}\n\n"
        f"Use [{name}]({item.get('sourceUrl')}) for the latest details.\n"
    )


def frontmatter(kind: str, item: dict[str, Any], slug: str, cover: str) -> str:
    title = item.get("title", "Untitled")
    date = item.get("date") or now_iso()
    category = item.get("category") or (item.get("city") or "Local News")
    tags = item.get("tags") or [category]
    excerpt = item.get("excerpt") or item.get("summary") or "Brief LeeScoop local update."
    source_type = item.get("sourceType") or ("official" if kind == "event" else "news")
    lines = [
        "---",
        f"title: {yaml_string(title)}",
        f"date: {date}",
        "draft: false",
        "featured: false",
        "pinned: false",
        "ticker: false",
        f"category: {yaml_string(category)}",
        f"tags:{yaml_array(tags)}",
        f"excerpt: {yaml_string(excerpt)}",
        "author: LeeScoop",
        f"contentKind: {kind}",
        f"sourceType: {source_type}",
        "contentType: brief",
    ]
    if kind == "event":
        lines.extend([
            f"eventDate: {item.get('eventDate', '')}",
            *([f"eventEndDate: {item['eventEndDate']}"] if item.get('eventEndDate') else []),
            f"eventTime: {yaml_string(item.get('eventTime', ''))}",
            f"city: {yaml_string(item.get('city', ''))}",
            f"location: {yaml_string(item.get('location') or item.get('city') or '')}",
            f"venue: {yaml_string(item.get('venue', ''))}",
            f"address: {yaml_string(item.get('address', ''))}",
            f"audience: {yaml_string(item.get('audience', ''))}",
            f"cost: {yaml_string(item.get('cost', ''))}",
        ])
        for field in ("eventSchedule", "eventStatus", "eventSessions"):
            if item.get(field):
                # A JSON value is valid YAML and keeps local dates and clocks quoted.
                lines.append(f"{field}: {json.dumps(item[field], ensure_ascii=False)}")
        if item.get("sourceUrlScope") == "collection":
            lines.extend([
                "sourceUrlScope: collection",
                f"sourceEventTitle: {yaml_string(item['eventVerification']['observedTitle'])}",
                # Preserve source precision as text; YAML otherwise coerces a
                # date-only value to a date object before Astro's schema check.
                f"sourceEventStart: {json.dumps(item['eventVerification']['observedStart'])}",
            ])
    else:
        lines.extend([
            f"city: {yaml_string(item.get('city', ''))}",
            f"location: {yaml_string(item.get('location') or item.get('city') or '')}",
        ])
        if item.get("newsEndsOn"):
            lines.append(f"newsEndsOn: {json.dumps(item['newsEndsOn'])}")
        if item.get("sourceImageUrl"):
            lines.append(f"sourceImageUrl: {yaml_string(item.get('sourceImageUrl'))}")
    if item.get("verificationUrl"):
        lines.append(f"verificationUrl: {yaml_string(item.get('verificationUrl'))}")
    lines.extend([
        f"sourceName: {yaml_string(item.get('sourceName', ''))}",
        f"sourceUrl: {yaml_string(item.get('sourceUrl', ''))}",
        f"coverImage: {yaml_string(cover)}",
        "---",
        "",
    ])
    return "\n".join(lines)


def validate_item(kind: str, item: dict[str, Any], max_news_age_days: int = 21) -> list[str]:
    required = ["title", "sourceUrl", "excerpt", "summary"]
    if kind == "event":
        required += ["eventDate", "eventTime", "city", "venue", "category", "sourceName"]
    else:
        required += ["date", "category", "sourceName"]
    problems = [field for field in required if not str(item.get(field, "")).strip()]
    if kind == "news":
        dt = parse_dt(str(item.get("date", "")))
        if not dt or dt.tzinfo is None:
            problems.append("date must be valid with explicit UTC offset")
        else:
            age = datetime.now(dt.tzinfo or timezone.utc) - dt
            if age > timedelta(days=max_news_age_days):
                problems.append(f"date older than {max_news_age_days} days")
        expired = has_expired_deadline(item)
        if expired:
            problems.append(f"expired deadline/date mentioned: {expired}")
    else:
        event_dt = parse_dt(str(item.get("eventDate", "")))
        if not event_dt or event_dt.tzinfo is None:
            problems.append("eventDate must be valid with explicit UTC offset")
        else:
            now = datetime.now(event_dt.tzinfo or timezone.utc)
            end_dt = parse_dt(str(item.get("eventEndDate") or item.get("eventDate")))
            if not end_dt or end_dt.tzinfo is None or end_dt < event_dt:
                problems.append("invalid eventEndDate")
            elif end_dt < now:
                problems.append("eventDate is in the past")
    return problems


def maybe_download_source_image(item: dict[str, Any], slug: str) -> str:
    url = str(item.get("sourceImageUrl") or "").strip()
    if not url:
        return ""
    image_domain = registrable_domain(url)
    allowed_domains = {registrable_domain(str(item.get("sourceUrl", ""))), registrable_domain(str(item.get("verificationUrl", "")))}
    allowed_domains.discard("")
    extra_allowed: set[str] = set()
    source_url = str(item.get("sourceUrl", ""))
    verification_url = str(item.get("verificationUrl", ""))
    combined = f"{source_url} {verification_url}".lower()
    if "winknews.com" in combined:
        extra_allowed.update({"townnews.com", "chicago2.vip.townnews.com"})
    if allowed_domains and image_domain not in allowed_domains and image_domain not in extra_allowed:
        raise ValueError(f"sourceImageUrl domain {image_domain!r} does not match source/verification domain(s): {sorted(allowed_domains | extra_allowed)}")
    ext = Path(urlsplit(url).path).suffix.lower()
    if ext not in {".jpg", ".jpeg", ".png", ".webp"}:
        ext = ".jpg"
    out = COVERS / f"{slug}{ext}"
    if out.exists():
        raise FileExistsError(f"Cover already exists: {out.relative_to(ROOT)}")
    COVERS.mkdir(parents=True, exist_ok=True)
    req = Request(url, headers={"User-Agent": "Mozilla/5.0 LeeScoopBot/1.0"})
    with urlopen(req, timeout=45) as response:
        out.write_bytes(response.read())
    return f"/covers/{out.name}"


def check_command(args: argparse.Namespace) -> int:
    data = load_candidates(Path(args.input))
    idx = existing_index()
    report = {"ok": True, "accepted": [], "skipped": [], "invalid": []}
    seen_slugs: set[str] = set()
    seen_urls: set[str] = set()
    seen_titles: set[str] = set()
    for kind in ["events", "news"]:
        singular = "event" if kind == "events" else "news"
        for item in data[kind]:
            slug = slugify(str(item.get("slug") or item.get("title") or ""))
            item["slug"] = slug
            missing = validate_item(singular, item, max_news_age_days=args.max_news_age_days)
            if missing:
                report["ok"] = False
                report["invalid"].append({"kind": singular, "slug": slug, "reason": f"invalid/missing fields: {', '.join(missing)}"})
                continue
            dup = duplicate_reason(singular, item, idx)
            title_key = norm_text(str(item.get("title", "")))
            url_key = norm_url(str(item.get("sourceUrl", "")))
            if slug in seen_slugs or title_key in seen_titles or url_key in seen_urls:
                dup = dup or "duplicate inside candidate batch"
            if dup:
                report["skipped"].append({"kind": singular, "slug": slug, "title": item.get("title"), "reason": dup})
                continue
            seen_slugs.add(slug); seen_titles.add(title_key); seen_urls.add(url_key)
            report["accepted"].append({"kind": singular, "slug": slug, "title": item.get("title"), "city": item.get("city", "")})
    accepted_event_items = [item for item in report["accepted"] if item["kind"] == "event"]
    accepted_events = len(accepted_event_items)
    accepted_news = sum(1 for item in report["accepted"] if item["kind"] == "news")
    if accepted_events < args.min_events:
        report["ok"] = False
        report["invalid"].append({"kind": "batch", "reason": f"only {accepted_events} accepted event(s); need at least {args.min_events}"})
    if accepted_news < args.min_news:
        report["ok"] = False
        report["invalid"].append({"kind": "batch", "reason": f"only {accepted_news} accepted news item(s); need at least {args.min_news}"})
    publish_event_pool = accepted_event_items[:args.publish_events]
    fort_myers_events = sum(1 for item in publish_event_pool if norm_text(str(item.get("city", ""))) == "fort myers")
    if fort_myers_events < args.min_fort_myers_events:
        report["ok"] = False
        report["invalid"].append({"kind": "batch", "reason": f"only {fort_myers_events} of the first {len(publish_event_pool)} accepted event(s) use city Fort Myers; need at least {args.min_fort_myers_events}"})
    print(json.dumps(report, indent=2))
    return 0 if report["ok"] else 2


def write_command(args: argparse.Namespace) -> int:
    """Compatibility writer: only the checkpoint-bound materializer may write."""
    command = [
        sys.executable, str(ROOT / "scripts/publishing_workflow.py"),
        "--state", str(Path(args.state).resolve()),
        "materialize", "--run", args.run, "--input", str(Path(args.input).resolve()),
        "--release-root", str(ROOT),
    ]
    if args.dry_run:
        command.append("--dry-run")
    return subprocess.run(command, cwd=ROOT).returncode


def set_featured_command(args: argparse.Namespace) -> int:
    slug = slugify(args.slug)
    target = ARTICLES / f"{slug}.md"
    if not target.exists():
        print(json.dumps({"ok": False, "error": f"article not found: {target.relative_to(ROOT)}"}, indent=2))
        return 2

    changed: list[str] = []
    for path in sorted(ARTICLES.glob("*.md")):
        text = path.read_text(encoding="utf-8")
        desired = "featured: true" if path == target else "featured: false"
        if "\nfeatured: true\n" in text or "\nfeatured: false\n" in text:
            updated = re.sub(r"\nfeatured: (true|false)\n", f"\n{desired}\n", text, count=1)
        else:
            updated = text.replace("\ndraft: false\n", f"\ndraft: false\n{desired}\n", 1)
        if updated != text:
            changed.append(str(path.relative_to(ROOT)))
            if not args.dry_run:
                path.write_text(updated, encoding="utf-8")

    print(json.dumps({"ok": True, "featured": slug, "changed": changed, "dryRun": args.dry_run}, indent=2))
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)

    p_check = sub.add_parser("check", help="Validate candidates and report duplicates")
    p_check.add_argument("--input", required=True)
    p_check.add_argument("--max-news-age-days", type=int, default=21, help="Reject news older than this many days")
    p_check.add_argument("--min-events", type=int, default=0, help="Fail when fewer than this many event candidates survive validation/de-duplication")
    p_check.add_argument("--min-news", type=int, default=0, help="Fail when fewer than this many news candidates survive validation/de-duplication")
    p_check.add_argument("--publish-events", type=int, default=3, help="Number of top accepted events treated as the publish set for geography checks")
    p_check.add_argument("--min-fort-myers-events", type=int, default=0, help="Require this many top publish events to use city Fort Myers")
    p_check.set_defaults(func=check_command)

    p_write = sub.add_parser("write", help="Materialize only an already gated workflow checkpoint")
    p_write.add_argument("--input", required=True)
    p_write.add_argument("--state", required=True, help="Shared durable workflow state directory")
    p_write.add_argument("--run", required=True, help="Existing gated run identifier")
    p_write.add_argument("--dry-run", action="store_true")
    p_write.set_defaults(func=write_command)

    p_featured = sub.add_parser("feature", help="Set exactly one article as homepage featured and clear all others")
    p_featured.add_argument("--slug", required=True, help="Article slug to feature")
    p_featured.add_argument("--dry-run", action="store_true")
    p_featured.set_defaults(func=set_featured_command)

    args = parser.parse_args()
    return args.func(args)


if __name__ == "__main__":
    raise SystemExit(main())
