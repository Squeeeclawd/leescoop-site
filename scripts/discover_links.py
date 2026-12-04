#!/usr/bin/env python3
"""Collect unverified event links from local calendar snapshots, SearXNG results and tips. No network or site writes."""
import argparse
import hashlib
from html.parser import HTMLParser
import json
from pathlib import Path
import re
from urllib.parse import parse_qsl, urlencode, urljoin, urlsplit, urlunsplit


FB_HOSTS = {"facebook.com", "www.facebook.com", "m.facebook.com", "web.facebook.com"}
EVENT_PATH = re.compile(r"/(?:events?|programs?|performances?|car-show|chamber-events|our-shows|workshops?)/[^/]+", re.I)
INDEX_PATH = re.compile(r"/(?:category|categories|tag|organizer|month|list|today|page|search|calendar|week|feed|past|upcoming)(?:/|$)|/\d{4}(?:-\d{2})?/?$", re.I)


def classify(url, *, structured_event=False):
    if not isinstance(url, str) or any(char.isspace() for char in url):
        return None
    try:
        parsed = urlsplit(url)
        host = parsed.hostname or ""
        if (parsed.scheme not in ("http", "https") or "." not in host or parsed.username is not None
                or parsed.password is not None or parsed.port not in (None, 443 if parsed.scheme == "https" else 80)):
            return None
    except ValueError:
        return None
    query = parse_qsl(parsed.query, keep_blank_values=True)
    if host in FB_HOSTS:
        # Facebook's human-readable venue and title slugs can both precede the numeric event id.
        event = re.fullmatch(r"/events/(?:[^/?]+/)*([0-9]+)/?", parsed.path)
        if event:
            occurrence = next((v for k, v in query if k == "event_time_id" and v.isdecimal()), "")
            url = f"https://www.facebook.com/events/{event[1]}/"
            if occurrence:
                url += "?" + urlencode({"event_time_id": occurrence})
            return "facebook-event", url
        share = re.fullmatch(r"/share/e/([0-9A-Za-z_-]+)/?", parsed.path)
        if share:
            return "facebook-share-unresolved", f"https://www.facebook.com/share/e/{share[1]}/"
        return None
    if host == "fb.me":
        short = re.fullmatch(r"/e/([0-9A-Za-z_-]+)/?", parsed.path)
        if short:
            return "facebook-share-unresolved", f"https://fb.me/e/{short[1]}"
    if host.endswith(".facebook.com") or host in ("fb.me", "fb.com"):
        return None
    tracking_free = [(k, v) for k, v in query if not k.lower().startswith("utm_") and k.lower() != "fbclid"]
    linked_detail = EVENT_PATH.search(parsed.path) and not INDEX_PATH.search(parsed.path)
    event_query = any(k.lower() in ("eid", "eventid", "event_id") and v for k, v in tracking_free)
    eventbrite = host in ("eventbrite.com", "www.eventbrite.com") and parsed.path.startswith("/e/")
    if not (structured_event or linked_detail or event_query or eventbrite):
        return None
    return "calendar-event-link", urlunsplit((parsed.scheme, host, parsed.path, urlencode(tracking_free), ""))


class AnchorReader(HTMLParser):
    def __init__(self):
        super().__init__()
        self.href = None
        self.label = []
        self.links = []
        self.base_href = None
        self.structured = []
        self.script = None

    def handle_starttag(self, tag, attrs):
        values = dict(attrs)
        if tag == "script" and (values.get("type") or "").lower() == "application/ld+json":
            self.script = []
        if tag == "base" and self.base_href is None:
            self.base_href = values.get("href")
        if tag == "a":
            self.handle_endtag("a")
            self.href = values.get("href")
            self.label = []
        elif tag == "img" and self.href:
            self.label.append(values.get("alt") or "")

    def handle_data(self, data):
        if self.script is not None:
            self.script.append(data)
        elif self.href:
            self.label.append(data)

    def handle_endtag(self, tag):
        if tag == "script" and self.script is not None:
            try:
                self.structured.append(json.loads("".join(self.script)))
            except ValueError:
                pass  # Invalid page metadata does not invalidate the visible calendar links.
            self.script = None
        if tag == "a" and self.href:
            self.links.append((self.href, " ".join(" ".join(self.label).split())[:250]))
            self.href = None


def structured_events(node):
    if isinstance(node, list):
        for value in node:
            yield from structured_events(value)
    if isinstance(node, dict):
        types = node.get("@type", [])
        if isinstance(types, str):
            types = [types]
        if isinstance(types, list) and any(isinstance(t, str) and t.endswith("Event") for t in types):
            if isinstance(node.get("url"), str) and isinstance(node.get("name"), str):
                yield node["url"], node["name"]
        for value in node.values():
            yield from structured_events(value)


def snapshots(path, notes):
    data = json.loads(path.read_text())
    if data.get("schema") == "leescoop.source.requests.v1":
        documents = []
        for request in data["requests"]:
            if request.get("robots") or request.get("status") != 200:
                continue
            url, when = request["url"], request["fetchedAt"]
            key = hashlib.sha256((url + when).encode()).hexdigest()[:24]
            body = path.parent.parent / "documents" / (key + ".body")
            if not body.is_file():
                notes.append({"sourceUrl": url, "note": "No archived document for successful request"})
                continue
            documents.append({"url": url, "rawPath": str(body), "rawSha256": request["sha256"],
                              "fetchedAt": when, "httpStatus": 200})
    elif "documents" in data:
        documents = data["documents"]
    elif data.get("schema") == "leescoop.source.document.v1":
        documents = [data]
    else:
        raise ValueError(f"Not a LeeScoop source journal or document report: {path}")
    for document in documents:
        if document.get("httpStatus") != 200:
            continue
        body = Path(document["rawPath"]).read_bytes()
        if hashlib.sha256(body).hexdigest() != document["rawSha256"]:
            raise ValueError(f"Snapshot hash mismatch: {document['url']}")
        yield document["url"], body, {"fetchedAt": document["fetchedAt"], "sha256": document["rawSha256"]}


def collect(args):
    leads = {}
    notes = []

    def record(kind_url, provenance):
        if kind_url:
            kind, url = kind_url
            lead = leads.setdefault(url, {"sourceUrl": url, "kind": kind, "status": "unverified",
                                          "discoveredVia": []})
            if provenance not in lead["discoveredVia"]:
                lead["discoveredVia"].append(provenance)

    def scan(source_url, body, evidence):
        reader = AnchorReader()
        reader.feed(body.decode("utf-8", errors="replace"))
        reader.close()
        reader.handle_endtag("a")
        base = urljoin(source_url, reader.base_href or "")
        for href, title in structured_events(reader.structured):
            try:
                link = urljoin(base, href)
            except ValueError:
                continue
            record(classify(link, structured_event=True), {"via": "calendar-metadata", "pageUrl": source_url,
                                                            "title": title, **evidence})
        for href, label in reader.links:
            try:
                link = urljoin(base, href)
            except ValueError:
                continue
            record(classify(link), {"via": "calendar-link", "pageUrl": source_url,
                                    "anchorText": label, **evidence})

    for url, file in args.document:
        body = Path(file).read_bytes()
        scan(url, body, {"sha256": hashlib.sha256(body).hexdigest()})
    for path in args.journal:
        for url, body, evidence in snapshots(path, notes):
            scan(url, body, evidence)
    for path in args.search:
        data = json.loads(path.read_text())
        if "results" not in data or data.get("error"):
            raise ValueError(f"Not a successful SearXNG result: {path}")
        for row in data["results"]:
            record(classify(row.get("url")), {"via": "search", "query": data.get("query", ""),
                                              "file": str(path), "title": row.get("title", "")})
        for error in data.get("unresponsive_engines", []):
            notes.append({"query": data.get("query", ""), "unresponsiveEngine": error})
    for url in args.submission:
        result = classify(url)
        if not result or not result[0].startswith("facebook-"):
            raise ValueError(f"A tip needs a Facebook event or event-share URL, not a group, profile, or feed: {url}")
        record(result, {"via": "submitted-link"})
    return {"schema": "leescoop.discovery.links.v1", "count": len(leads),
            "leads": sorted(leads.values(), key=lambda lead: lead["sourceUrl"]), "notes": notes}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--document", nargs=2, action="append", default=[], metavar=("SOURCE_URL", "HTML_FILE"))
    parser.add_argument("--journal", type=Path, action="append", default=[], help="Existing source journal, document receipt or discovery document report")
    parser.add_argument("--search", type=Path, action="append", default=[], help="Local SearXNG JSON result")
    parser.add_argument("--submission", action="append", default=[], help="Submitted Facebook event URL")
    args = parser.parse_args()
    if not any((args.document, args.journal, args.search, args.submission)):
        parser.error("Supply at least one source")
    try:
        print(json.dumps(collect(args), indent=2, ensure_ascii=False))
    except (OSError, KeyError, ValueError) as error:
        parser.exit(1, f"Discovery input error: {error}\n")


if __name__ == "__main__":
    main()
