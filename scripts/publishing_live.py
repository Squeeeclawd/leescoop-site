#!/usr/bin/env python3
"""Verify a pushed LeeScoop checkpoint using one bounded, public-only observation."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import publishing_workflow as workflow
from datetime import datetime, timezone, timedelta
import hashlib
from html import unescape
from html.parser import HTMLParser
import io
import json
from pathlib import Path
import re
import subprocess
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, urljoin, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

REPO = workflow.ROOT
ORIGIN = 'https://leescoop.com'
GITHUB = 'https://api.github.com/repos/Squeeeclawd/leescoop-site'
UUID_RE = r'[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
ALLOWED_HOSTS = {'api.github.com', 'leescoop.com'}


class VerificationError(Exception):
    def __init__(self, reason, pending=False):
        super().__init__(reason)
        self.pending = pending


def now():
    return datetime.now(timezone.utc).isoformat()


def sha(data):
    return hashlib.sha256(data).hexdigest()


def text_norm(value):
    return ' '.join(unescape(value).split())


def url_norm(value):
    parts = urlsplit(value)
    return (parts.scheme.lower(), parts.netloc.lower(), parts.path.rstrip('/'), parts.query)


def safe_url(url):
    parts = urlsplit(url)
    if (parts.scheme != 'https' or parts.hostname not in ALLOWED_HOSTS
            or parts.username or parts.password or parts.port not in (None, 443)):
        raise VerificationError('Unexpected verification request URL: ' + url)


class SafeRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        safe_url(newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def fetch(url, evidence, limit=8_000_000):
    safe_url(url)
    record = {'url': url, 'requestedAt': now()}
    evidence['requests'].append(record)
    headers = {'User-Agent': 'LeeScoop-release-verification',
               'Accept': 'application/vnd.github+json' if url.startswith(GITHUB) else '*/*',
               'Accept-Encoding': 'identity', 'Cache-Control': 'no-cache'}
    if url.startswith(GITHUB):
        headers['X-GitHub-Api-Version'] = '2022-11-28'
    try:
        with build_opener(SafeRedirect()).open(Request(url, headers=headers), timeout=25) as response:
            body = response.read(limit + 1)
            record.update(httpStatus=response.status, finalUrl=response.url,
                          contentType=response.headers.get('Content-Type'),
                          fetchedAt=now(), byteLength=len(body), sha256=sha(body))
            if len(body) > limit:
                raise VerificationError('Response exceeds bounded byte limit: ' + url)
            if response.status != 200:
                raise VerificationError('Unexpected HTTP status: ' + str(response.status), pending=True)
            return body, record
    except HTTPError as exc:
        record.update(httpStatus=exc.code, finalUrl=exc.url, error=str(exc), fetchedAt=now())
        raise VerificationError(f'HTTP {exc.code}: {url}', pending=exc.code in (403, 404, 408, 429, 500, 502, 503, 504)) from exc
    except (URLError, TimeoutError, OSError) as exc:
        record.update(error=str(exc), fetchedAt=now())
        raise VerificationError('Network unavailable: ' + url + ': ' + str(exc), pending=True) from exc


class ArticleParser(HTMLParser):
    """Inspect the article DOM, excluding scripts/styles and explicitly hidden text."""
    VOID = {'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr'}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.stack = []
        self.h1s = []
        self.links = []
        self.images = []
        self.variants = {}
        self.text = []

    def handle_starttag(self, tag, attributes):
        attrs = dict(attributes)
        style = re.sub(r'\s+', '', attrs.get('style', '')).lower()
        hidden = (tag in ('script', 'style', 'template', 'noscript') or 'hidden' in attrs
                  or attrs.get('aria-hidden', '').lower() == 'true'
                  or 'display:none' in style or 'visibility:hidden' in style
                  or any(frame['hidden'] for frame in self.stack))
        inside = tag == 'article' or any(frame['tag'] == 'article' for frame in self.stack)
        if inside and not hidden:
            if tag == 'a' and attrs.get('href'):
                self.links.append(attrs['href'])
            if tag == 'img' and attrs.get('src'):
                self.images.append(attrs['src'])
                if attrs.get('srcset'):
                    self.variants[attrs['src']] = [entry.split()[0] for entry in attrs['srcset'].split(',') if entry.strip()]
            if tag == 'h1':
                self.h1s.append([])
        if tag not in self.VOID:
            self.stack.append({'tag': tag, 'hidden': hidden, 'inside': inside})

    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag, attrs)
        if tag not in self.VOID:
            self.handle_endtag(tag)

    def handle_endtag(self, tag):
        for index in range(len(self.stack) - 1, -1, -1):
            if self.stack[index]['tag'] == tag:
                del self.stack[index:]
                return

    def handle_data(self, data):
        if not self.stack or not self.stack[-1]['inside'] or self.stack[-1]['hidden']:
            return
        self.text.append(data)
        if self.h1s and any(frame['tag'] == 'h1' for frame in self.stack):
            self.h1s[-1].append(data)


def deployment_proof(commit, data, evidence):
    checks = [check for check in data.get('check_runs', [])
              if check.get('head_sha') == commit and check.get('name') == 'Cloudflare Pages'
              and check.get('app', {}).get('slug') == 'cloudflare-workers-and-pages']
    evidence['githubCheckRuns'] = [{key: check.get(key) for key in
        ('id', 'name', 'head_sha', 'status', 'conclusion', 'completed_at', 'details_url', 'html_url', 'external_id', 'output')}
        for check in checks]
    if not checks:
        raise VerificationError('No Cloudflare Pages check yet for this exact commit', pending=True)
    check = max(checks, key=lambda c: (c.get('started_at') or '', c['id']))
    if check.get('status') != 'completed':
        raise VerificationError('Cloudflare Pages check is not completed', pending=True)
    if check.get('conclusion') != 'success':
        raise VerificationError('Cloudflare Pages check concluded ' + str(check.get('conclusion')))
    identifier = str(check.get('external_id') or '').lower()
    if not re.fullmatch(UUID_RE, identifier):
        identifiers = re.findall(UUID_RE, str(check.get('details_url') or '').lower())
        if len(set(identifiers)) != 1:
            raise VerificationError('Successful check lacks an unambiguous actual deployment UUID')
        identifier = identifiers[0]
    output = check.get('output') or {}
    output_text = unescape('\n'.join(str(output.get(key) or '') for key in ('title', 'summary', 'text')))
    previews = re.findall(r'https://[a-z0-9-]+\.leescoop-site\.pages\.dev', output_text)
    preview = 'https://' + identifier.split('-')[0] + '.leescoop-site.pages.dev'
    if preview not in previews:
        raise VerificationError('Successful check does not expose the UUID-matching preview URL')
    expected_details = f'https://github.com/Squeeeclawd/leescoop-site/runs/{check["id"]}'
    if check.get('html_url') != expected_details or not check.get('completed_at'):
        raise VerificationError('Successful check lacks expected GitHub run URL/completion timestamp')
    return {'provider': 'cloudflare-pages', 'deploymentId': identifier,
            'githubCheckRunId': check['id'], 'headSha': commit, 'conclusion': 'success',
            'completedAt': check['completed_at'], 'detailsUrl': check['html_url'], 'previewUrl': preview}


def verify_commit_tree(commit, items, assets, evidence):
    """Do not mistake an earlier policy-only deployment for the content release."""
    rows = []
    evidence['commitTree'] = rows
    for item in items:
        slug = item['slug']
        article_path = f'src/content/articles/{slug}.md'
        article = subprocess.run(['git', '-C', str(REPO), 'show', f'{commit}:{article_path}'],
                                 capture_output=True, timeout=15)
        if article.returncode:
            raise VerificationError('Target commit lacks batch article: ' + article_path)
        asset = assets[slug]
        cover = subprocess.run(['git', '-C', str(REPO), 'show', f'{commit}:{asset["target"]}'],
                               capture_output=True, timeout=15)
        if cover.returncode or sha(cover.stdout) != asset['sha256']:
            raise VerificationError('Target commit lacks expected batch cover/hash: ' + slug)
        rows.append({'slug': slug, 'articlePath': article_path, 'articleSha256': sha(article.stdout),
                     'coverPath': asset['target'], 'coverSha256': sha(cover.stdout)})


def verify_article(item, asset, evidence, shared_covers=None):
    url = ORIGIN + '/' + item['slug'] + '/'
    body, page_record = fetch(url, evidence, limit=3_000_000)
    if url_norm(page_record['finalUrl']) != url_norm(url):
        raise VerificationError('Article redirected away from its canonical slug: ' + item['slug'])
    if 'html' not in (page_record.get('contentType') or '').lower():
        raise VerificationError('Article response is not HTML: ' + item['slug'])
    parser = ArticleParser()
    parser.feed(body.decode('utf-8'))
    titles = [text_norm(''.join(parts)) for parts in parser.h1s]
    cover_url = urljoin(ORIGIN, item['coverImage'])
    observed_links = [urljoin(url, href) for href in parser.links]
    observed_images = [urljoin(url, src) for src in parser.images]
    disclosure = str(item.get('coverDisclosure') or '').strip()
    result = {'slug': item['slug'], 'url': url, 'httpStatus': page_record['httpStatus'],
              'title': titles[0] if len(titles) == 1 else None, 'sourceUrl': item['sourceUrl'],
              'coverUrl': cover_url, 'titleVerified': titles == [text_norm(item['title'])],
              'sourceLinkVerified': any(url_norm(link) == url_norm(item['sourceUrl']) for link in observed_links),
              'coverUrlVerified': cover_url in observed_images,
              'disclosureRequired': bool(disclosure),
              'disclosureVerified': not disclosure or text_norm(disclosure) in text_norm(' '.join(parser.text)),
              'htmlSha256': sha(body), 'observedH1': titles, 'observedArticleLinks': observed_links,
              'observedArticleImages': observed_images, 'checkedAt': now()}
    evidence['articles'].append(result)
    if not all(result[key] for key in ('titleVerified', 'sourceLinkVerified', 'coverUrlVerified', 'disclosureVerified')):
        failed = [key for key in ('titleVerified', 'sourceLinkVerified', 'coverUrlVerified', 'disclosureVerified') if not result[key]]
        raise VerificationError('Live article mismatch: ' + item['slug'] + ': ' + ', '.join(failed))
    image_bytes, cover_record = ((shared_covers or {}).get(cover_url) or fetch(cover_url, evidence))
    if url_norm(cover_record['finalUrl']) != url_norm(cover_url):
        raise VerificationError('Cover redirected away from expected canonical URL: ' + item['slug'])
    from PIL import Image
    with Image.open(io.BytesIO(image_bytes)) as image:
        image.load()  # Decode all pixels; a PNG header is insufficient.
        result.update(coverDecoded=True, coverFormat=image.format, coverDimensions=list(image.size),
                      coverSha256=sha(image_bytes), decodedPixelSha256=sha(image.convert('RGBA').tobytes()))
    result['coverHashVerified'] = result['coverSha256'] == asset['sha256']
    if not result['coverHashVerified'] or (item.get('kind') == 'event' and
            (result['coverFormat'] != 'PNG' or result['coverDimensions'] != [1216, 704])):
        raise VerificationError('Live cover format, dimensions or SHA-256 mismatch: ' + item['slug'])
    for original, variants in parser.variants.items():
        if urljoin(url, original) != cover_url:
            continue
        target = '/media/' + Path(item['coverImage']).name + '.520.webp'
        variant_url = ORIGIN + target
        if variant_url not in {urljoin(url, path) for path in variants}:
            raise VerificationError('Missing expected responsive cover: ' + target)
        data, record = fetch(variant_url, evidence)
        with Image.open(io.BytesIO(data)) as image:
            image.load()
            if image.format != 'WEBP' or image.width != 520 or record['finalUrl'] != variant_url:
                raise VerificationError('Invalid responsive cover: ' + target)
        result.update(responsiveCoverUrl=variant_url, responsiveCoverSha256=sha(data))
    reminder = ORIGIN + '/calendar/' + item['slug'] + '.ics'
    if item.get("kind") == "event" and reminder in observed_links:
        raw, record = fetch(reminder, evidence, limit=1_000_000)
        lines = re.sub(r'\r?\n[ \t]', '', raw.decode()).splitlines()
        if (record["finalUrl"] != reminder or not lines or lines[0] != "BEGIN:VCALENDAR"
                or lines[-1] != "END:VCALENDAR" or not any(line.startswith("UID:" + item["slug"]) for line in lines)
                or not any(line.startswith("DTSTART") for line in lines)):
            raise VerificationError("Invalid calendar reminder: " + item["slug"])
        result.update(calendarUrl=reminder, calendarSha256=sha(raw))
    # Use the exact envelope strings in the finalizer receipt after the DOM match.
    result['title'] = item['title']
    return result


class MapParser(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.rows = {}
        self.pins = {}
        self.row = None
        self.read_address = False

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == 'main' and 'data-venues' in attrs:
            self.pins = {pin['id']: pin for pin in json.loads(attrs['data-venues'])}
        if tag == 'li' and 'data-event' in attrs:
            self.row = dict(slug=attrs['data-event'], town=attrs['data-town'], venueId=attrs.get('data-venue'),
                            address='', directions=None, links=[])
            self.rows.setdefault(attrs['data-event'], []).append(self.row)
        if self.row is not None:
            if tag == 'p':
                self.read_address = 'venue-address' in attrs.get('class', '').split()
            if tag == 'a':
                self.row['links'].append(attrs.get('href'))
                if 'venue-directions' in attrs.get('class', '').split():
                    self.row['directions'] = attrs.get('href')

    def handle_data(self, data):
        if self.row is not None and self.read_address:
            self.row['address'] += data

    def handle_endtag(self, tag):
        if tag == 'p':
            self.read_address = False
        if tag == 'li':
            self.row = None
            self.read_address = False


def verify_map(page, items):
    parser = MapParser()
    parser.feed(page)
    out = []
    for item in items:
        if item['kind'] != 'event':
            continue
        slug = item['slug']
        cards = parser.rows.get(slug, [])
        if not cards:
            raise ValueError('Missing event on the map: ' + slug)
        for card in cards:
            if '/' + slug + '/' not in card['links']:
                raise ValueError('Incorrect map article link: ' + slug)
            pin = card['venueId']
            if pin and pin not in parser.pins:
                raise ValueError('Map card points to a missing pin: ' + slug)
            address = card['address'].strip()
            if not address and item.get('address'):
                raise ValueError('Event street address missing on map: ' + slug)
            if address and parse_qs(urlsplit(card['directions'] or '').query).get('destination') != [address]:
                raise ValueError('Map directions mismatch for ' + slug)
            if pin and (not address or not card['directions']):
                raise ValueError('Pin lacks a street destination: ' + slug)
            out.append({key: card[key] for key in ('slug', 'venueId', 'town', 'address', 'directions')})
    return out


def observe(state, run):
    if not workflow.RUN_RE.fullmatch(run):
        raise ValueError("Invalid release ID")
    active = workflow.require_release(state, run)
    commit = active.get("commit", "")
    if active["status"] != "pushed" or not re.fullmatch(r"[a-f0-9]{40}", commit):
        raise ValueError("Live verification requires a confirmed push")
    checkpoint = workflow.load_json(state / "checkpoints" / f"{run}.json")
    workflow.verify_final_identity(state, run, checkpoint, active)
    evidence = dict(startedAt=now(), requests=[], articles=[], githubResponseBodies=[])
    items = checkpoint["selected"]
    assets = {item["slug"]: dict(target="public" + item["coverImage"],
              sha256=checkpoint["assets"][item["slug"]]) for item in items}
    verify_commit_tree(commit, items, assets, evidence)

    def tip():
        data, record = fetch(GITHUB + "/git/ref/heads/main", evidence)
        evidence["githubResponseBodies"].append(data.decode())
        obj = json.loads(data)
        if obj["ref"] != "refs/heads/main" or obj["object"]["type"] != "commit" or obj["object"]["sha"] != commit:
            raise VerificationError("Production branch differs from pushed commit")
        return dict(commit=commit, checkedAt=record["fetchedAt"], url=record["url"], sha256=record["sha256"])

    first = tip()
    checks, _ = fetch(GITHUB + "/commits/" + commit + "/check-runs?per_page=100", evidence)
    evidence["githubResponseBodies"].append(checks.decode())
    proof = deployment_proof(commit, json.loads(checks), evidence)
    if any(item["kind"] == "event" for item in items):
        page, _ = fetch(ORIGIN + "/map/", evidence)
        evidence["mapEntries"] = verify_map(page.decode(), items)
    # A shared archived PNG needs one response in the delayed-verification journal.
    urls = [urljoin(ORIGIN, item["coverImage"]) for item in items]
    shared = {url: fetch(url, evidence) for url in set(urls) if urls.count(url) > 1}
    with ThreadPoolExecutor(3) as pool:
        articles = list(pool.map(lambda item: verify_article(item, assets[item["slug"]], evidence, shared), items))
    last = tip()
    if active != workflow.require_release(state, run):
        raise VerificationError("Active release changed while checking production")
    checked = now()
    receipt = dict(run=run, commit=commit, productionCommit=commit, canonicalOrigin=ORIGIN,
        checkedAt=checked, verificationEvidence=evidence, articles=articles, verifiedBy="parent-liveverify",
        deploymentProof=proof, deploymentReceipt=f'cloudflare-pages:deployment:{proof["deploymentId"]};github-check-run:{proof["githubCheckRunId"]}',
        productionBranchChecks=[first, last], status="verified", checkpointHash=active["checkpointHash"])
    if workflow.timestamp(checked) - workflow.timestamp(proof["completedAt"]) > timedelta(hours=24):
        receipt["deploymentVerificationMode"] = "delayed-current-production-v1"
    workflow.validate_receipt(receipt, checkpoint, active, run, {"publication": {"canonicalOrigin": ORIGIN}})
    return receipt


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--state", type=Path, required=True)
    parser.add_argument("--run", required=True)
    args = parser.parse_args()
    try:
        receipt = observe(args.state, args.run)
        path = args.state / "inbox" / f"{args.run}-live-receipt.json"
        workflow.save(path, receipt)
        print(json.dumps(dict(run=args.run, status="verified", path=str(path), count=len(receipt["articles"]))))
        return 0
    except (VerificationError, OSError, ValueError, TypeError, KeyError, subprocess.SubprocessError) as exc:
        pending = isinstance(exc, VerificationError) and exc.pending
        print(json.dumps(dict(status="pending" if pending else "failed", error=str(exc))))
        return 3 if pending else 2


if __name__ == "__main__":
    raise SystemExit(main())
