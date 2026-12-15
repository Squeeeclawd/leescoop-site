"""Pure validation of explicitly requested delayed production verification.

No network or state writes. Raw GitHub responses corroborate the parsed receipt;
HTTP provenance still belongs to the trusted parent-liveverify collector.
"""
from datetime import datetime, timedelta
import hashlib
import json
import re
from urllib.parse import parse_qs, urlsplit

DELAYED_MODE = 'delayed-current-production-v1'
REPOSITORY_API = 'https://api.github.com/repos/Squeeeclawd/leescoop-site'
MAIN_URL = REPOSITORY_API + '/git/ref/heads/main'
SHA256 = re.compile(r'[0-9a-f]{64}')


def require(condition, message):
    if not condition:
        raise ValueError('delayed deployment proof: ' + message)


def timestamp(value):
    parsed = datetime.fromisoformat(str(value).replace('Z', '+00:00'))
    require(parsed.tzinfo is not None, 'timestamp requires timezone')
    return parsed


def validate_deployment_timing(receipt):
    """Preserve the 24h rule unless an explicit, fully evidenced mode is used."""
    checked = timestamp(receipt['checkedAt'])
    completed = timestamp(receipt['deploymentProof']['completedAt'])
    require(completed <= checked, 'completion is after live verification')
    mode = receipt.get('deploymentVerificationMode')
    if mode is None:
        require(checked - completed <= timedelta(hours=24), 'completion exceeds 24h; explicit delayed verification is required')
        return 'within_24_hours'
    require(mode == DELAYED_MODE, 'unknown deployment verification mode')
    validate_delayed_evidence(receipt, checked)
    return mode


def validate_delayed_evidence(receipt, checked):
    proof = receipt['deploymentProof']
    commit = receipt['commit']
    evidence = receipt.get('verificationEvidence')
    require(isinstance(evidence, dict), 'missing verification evidence')
    started = timestamp(evidence.get('startedAt'))
    require(timedelta(0) <= checked - started <= timedelta(minutes=30), 'verification window must be at most 30 minutes')
    requests = evidence.get('requests')
    require(isinstance(requests, list) and requests, 'missing request journal')
    by_url = {}
    for record in requests:
        require(isinstance(record, dict), 'malformed request record')
        url = record.get('url')
        require(isinstance(url, str) and record.get('finalUrl') == url, 'request redirected or missing URL')
        require(record.get('httpStatus') == 200, 'unsuccessful request')
        require(SHA256.fullmatch(str(record.get('sha256', ''))) is not None, 'missing response SHA-256')
        require(type(record.get('byteLength')) is int and record['byteLength'] > 0, 'missing response byte length')
        requested, fetched = timestamp(record.get('requestedAt')), timestamp(record.get('fetchedAt'))
        require(started <= requested <= fetched <= checked, 'request outside verification window')
        by_url.setdefault(url, []).append(record)

    branches = receipt.get('productionBranchChecks')
    require(isinstance(branches, list) and len(branches) == 2, 'exactly two production main checks are required')
    branch_requests = by_url.get(MAIN_URL, [])
    require(len(branch_requests) == 2, 'two main HTTP responses are required')
    branch_requests.sort(key=lambda item: timestamp(item['requestedAt']))
    before, after = branch_requests
    require(timestamp(before['fetchedAt']) < timestamp(after['requestedAt']), 'main checks are out of order')
    for branch, record in zip(branches, branch_requests):
        require(isinstance(branch, dict) and branch.get('commit') == commit and branch.get('url') == MAIN_URL,
                'production main does not match release commit')
        require(branch.get('sha256') == record['sha256'] and branch.get('checkedAt') == record['fetchedAt'],
                'production main check is not bound to its HTTP response')

    check_url = REPOSITORY_API + f'/commits/{commit}/check-runs?per_page=100'
    require(len(by_url.get(check_url, [])) == 1, 'exact commit check-run response is required')
    check_request = by_url[check_url][0]
    require(timestamp(before['fetchedAt']) <= timestamp(check_request['requestedAt'])
            <= timestamp(check_request['fetchedAt']) <= timestamp(after['requestedAt']),
            'GitHub check run was not fetched between main checks')
    bodies = evidence.get('githubResponseBodies')
    require(isinstance(bodies, list) and len(bodies) == 3, 'three original GitHub response bodies are required')
    parsed = []
    for body, record in zip(bodies, (before, check_request, after)):
        require(isinstance(body, str), 'GitHub response body must be original UTF-8 text')
        raw = body.encode('utf-8')
        require(hashlib.sha256(raw).hexdigest() == record['sha256'] and len(raw) == record['byteLength'],
                'GitHub response body digest or length mismatch')
        require(record.get('contentType', '').split(';')[0].strip() == 'application/json', 'GitHub response must be JSON')
        parsed.append(json.loads(body))
    for branch_body in (parsed[0], parsed[2]):
        require(isinstance(branch_body, dict) and branch_body.get('ref') == 'refs/heads/main', 'response is not production main')
        obj = branch_body.get('object')
        require(isinstance(obj, dict) and obj.get('type') == 'commit' and obj.get('sha') == commit,
                'raw production main response does not identify exact release commit')

    check_body = parsed[1]
    require(isinstance(check_body, dict) and isinstance(check_body.get('check_runs'), list), 'invalid check-run API response')
    matching = [item for item in check_body['check_runs'] if isinstance(item, dict) and str(item.get('id')) == str(proof['githubCheckRunId'])]
    require(len(matching) == 1, 'exact GitHub check run is missing or duplicated')
    check = matching[0]
    require(check.get('name') == 'Cloudflare Pages' and check.get('status') == 'completed'
            and check.get('conclusion') == 'success' and check.get('head_sha') == commit
            and check.get('external_id') == proof['deploymentId'], 'raw check run is not exact successful Cloudflare deployment')
    app = check.get('app')
    require(isinstance(app, dict) and app.get('id') == 85455
            and app.get('slug') == 'cloudflare-workers-and-pages'
            and isinstance(app.get('owner'), dict) and app['owner'].get('login') == 'cloudflare',
            'check run is not owned by the Cloudflare GitHub app')
    require(check.get('completed_at') == proof['completedAt'], 'original completion timestamp was changed')
    require(check.get('html_url') == proof['detailsUrl'], 'GitHub run URL mismatch')
    details = urlsplit(check.get('details_url', ''))
    target = parse_qs(details.query).get('to', [])
    require(details.scheme == 'https' and details.netloc == 'dash.cloudflare.com' and len(target) == 1
            and target[0].endswith('/pages/view/leescoop-site/' + proof['deploymentId']), 'Cloudflare deployment URL mismatch')
    summaries = evidence.get('githubCheckRuns')
    require(isinstance(summaries, list), 'missing independently extracted check-run summary')
    matching_summaries = [item for item in summaries if isinstance(item, dict) and str(item.get('id')) == str(proof['githubCheckRunId'])]
    require(len(matching_summaries) == 1, 'exact check-run summary missing or duplicated')
    for key, value in matching_summaries[0].items():
        require(check.get(key) == value, 'extracted GitHub summary disagrees with original body')

    articles = receipt.get('articles')
    require(isinstance(articles, list) and articles, 'missing articles')
    for article in articles:
        require(isinstance(article, dict), 'malformed article')
        for url_key, hash_key, content_type in (('url', 'htmlSha256', 'text/html'), ('coverUrl', 'coverSha256', 'image/')):
            records = by_url.get(article.get(url_key), [])
            require(len(records) == 1, 'each page and cover requires one successful fetch')
            record = records[0]
            require(SHA256.fullmatch(str(article.get(hash_key, ''))) is not None
                    and record['sha256'] == article[hash_key], 'page or cover hash differs from fetched response')
            require(record.get('contentType', '').startswith(content_type), 'page or cover content type mismatch')
            require(timestamp(before['fetchedAt']) <= timestamp(record['requestedAt'])
                    <= timestamp(record['fetchedAt']) <= timestamp(after['requestedAt']),
                    'live fetch is not bracketed by production main checks')
