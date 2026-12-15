"""Focused proposal tests; no full checkout, network, scheduler, or live state."""
import copy
from datetime import datetime, timedelta
import hashlib
import json
import unittest
from unittest.mock import patch

import publishing_deployment_proof as proof
import publishing_health as health
import publishing_workflow as workflow

def fixture():
    start = datetime.fromisoformat('2026-12-15T14:00:00+00:00')
    stamp = lambda seconds: (start + timedelta(seconds=seconds)).isoformat()
    commit = 'c' * 40
    deployment = '12345678-1234-1234-1234-123456789abc'
    completed = '2026-12-10T14:00:00Z'
    run_url = 'https://github.com/Squeeeclawd/leescoop-site/runs/123'
    article = {'slug': 'fixture', 'url': 'https://leescoop.com/fixture/',
               'coverUrl': 'https://leescoop.com/covers/fixture.png', 'title': 'Fixture',
               'sourceUrl': 'https://example.com/event', 'httpStatus': 200,
               'titleVerified': True, 'sourceLinkVerified': True, 'coverHashVerified': True,
               'coverDecoded': True, 'htmlSha256': hashlib.sha256(b'html').hexdigest(),
               'coverSha256': hashlib.sha256(b'png').hexdigest()}
    check = {'id': 123, 'name': 'Cloudflare Pages', 'head_sha': commit, 'status': 'completed',
             'conclusion': 'success', 'completed_at': completed, 'html_url': run_url,
             'external_id': deployment,
             'details_url': 'https://dash.cloudflare.com/?to=/fixture/pages/view/leescoop-site/' + deployment,
             'app': {'id': 85455, 'slug': 'cloudflare-workers-and-pages', 'owner': {'login': 'cloudflare'}}}
    main = json.dumps({'ref': 'refs/heads/main', 'object': {'type': 'commit', 'sha': commit}})
    checks = json.dumps({'total_count': 1, 'check_runs': [check]})
    def request(url, body, second, content_type):
        raw = body.encode()
        return {'url': url, 'finalUrl': url, 'httpStatus': 200, 'requestedAt': stamp(second),
                'fetchedAt': stamp(second + 1), 'contentType': content_type,
                'byteLength': len(raw), 'sha256': hashlib.sha256(raw).hexdigest()}
    requests = [request(proof.MAIN_URL, main, 1, 'application/json'),
                request(proof.REPOSITORY_API + f'/commits/{commit}/check-runs?per_page=100', checks, 3, 'application/json'),
                request(article['url'], 'html', 5, 'text/html'),
                request(article['coverUrl'], 'png', 7, 'image/png'),
                request(proof.MAIN_URL, main, 9, 'application/json')]
    item = {'slug': 'fixture', 'title': 'Fixture', 'sourceUrl': article['sourceUrl'],
            'coverImage': '/covers/fixture.png', 'date': '2026-12-09'}
    checkpoint = {'selected': [item], 'assets': {'fixture': article['coverSha256']}}
    receipt = {'run': 'fixture', 'commit': commit, 'productionCommit': commit,
               'canonicalOrigin': 'https://leescoop.com', 'checkedAt': stamp(11),
               'checkpointHash': health.digest(checkpoint), 'verifiedBy': 'parent-liveverify',
               'deploymentVerificationMode': proof.DELAYED_MODE,
               'deploymentReceipt': f'cloudflare-pages:deployment:{deployment};github-check-run:123',
               'deploymentProof': {'provider': 'cloudflare-pages', 'deploymentId': deployment,
                  'githubCheckRunId': 123, 'headSha': commit, 'conclusion': 'success',
                  'completedAt': completed, 'detailsUrl': run_url,
                  'previewUrl': 'https://12345678.leescoop-site.pages.dev'},
               'articles': [article],
               'productionBranchChecks': [{'commit': commit, 'checkedAt': r['fetchedAt'],
                  'url': proof.MAIN_URL, 'sha256': r['sha256']} for r in (requests[0], requests[-1])],
               'verificationEvidence': {'startedAt': stamp(0), 'requests': requests,
                  'githubResponseBodies': [main, checks, main], 'githubCheckRuns': [check]}}
    return receipt, checkpoint


class DelayedDeploymentTests(unittest.TestCase):
    def setUp(self):
        self.receipt, self.checkpoint = fixture()
        self.now = proof.timestamp(self.receipt['checkedAt']) + timedelta(minutes=1)
        self.config = {'publication': {'canonicalOrigin': 'https://leescoop.com'}}

    def validate_workflow(self, receipt, now=None, fresh=True):
        with patch.object(workflow, 'datetime', wraps=datetime) as clock:
            clock.now.return_value = now or self.now
            return workflow.validate_receipt(receipt, self.checkpoint, {'commit': self.receipt['commit']},
                                             self.receipt['run'], self.config, fresh=fresh)

    def validate_health(self, receipt, now=None):
        ledger = {health.digest(item): {'run': receipt['run'], 'slug': item['slug'],
                  'published': True, 'state': 'published', 'commit': receipt['commit'],
                  'receiptHash': health.digest(receipt)} for item in self.checkpoint['selected']}
        return health.receipt_summary(receipt, self.checkpoint, ledger, now or self.now)

    def reject_both(self, receipt):
        for name, validate in [('workflow', self.validate_workflow), ('health', self.validate_health)]:
            with self.subTest(validator=name), self.assertRaises(ValueError):
                validate(receipt)

    def mutate_raw_body(self, receipt, index, mutate):
        """Update recorded digest too, so tests exercise parsed meaning, not hashes."""
        evidence = receipt['verificationEvidence']
        body = json.loads(evidence['githubResponseBodies'][index])
        mutate(body)
        raw = json.dumps(body)
        evidence['githubResponseBodies'][index] = raw
        url = proof.MAIN_URL if index != 1 else proof.REPOSITORY_API + f"/commits/{receipt['commit']}/check-runs?per_page=100"
        records = [r for r in evidence['requests'] if r['url'] == url]
        record = records[0 if index != 2 else -1]
        record['sha256'] = hashlib.sha256(raw.encode()).hexdigest()
        record['byteLength'] = len(raw.encode())
        if index != 1:
            receipt['productionBranchChecks'][0 if index == 0 else 1]['sha256'] = record['sha256']

    def test_enriched_receipt_accepts_in_both(self):
        self.validate_workflow(self.receipt)
        result = self.validate_health(self.receipt)
        self.assertEqual(result['contentCount'], 1)
        self.assertEqual(result['deploymentVerification'], proof.DELAYED_MODE)
        self.assertEqual(result['timedUnattendedPublication'], 'unproven')

    def test_delayed_proof_requires_explicit_mode(self):
        for mode in (None, 'bypass', True):
            receipt = copy.deepcopy(self.receipt)
            if mode is None:
                receipt.pop('deploymentVerificationMode')
            else:
                receipt['deploymentVerificationMode'] = mode
            self.reject_both(receipt)

    def test_ordinary_within_24_hour_behavior_is_unchanged(self):
        receipt = copy.deepcopy(self.receipt)
        receipt.pop('deploymentVerificationMode')
        receipt.pop('verificationEvidence')
        receipt.pop('productionBranchChecks')
        receipt['deploymentProof']['completedAt'] = (proof.timestamp(receipt['checkedAt']) - timedelta(hours=24)).isoformat()
        self.validate_workflow(receipt)
        self.assertEqual(self.validate_health(receipt)['deploymentVerification'], 'within_24_hours')
        receipt['deploymentProof']['completedAt'] = (proof.timestamp(receipt['checkedAt']) - timedelta(hours=24, microseconds=1)).isoformat()
        self.reject_both(receipt)

    def test_completed_timestamp_cannot_be_rewritten_to_appear_fresh(self):
        receipt = copy.deepcopy(self.receipt)
        receipt['deploymentProof']['completedAt'] = receipt['checkedAt']
        self.reject_both(receipt)

    def test_raw_bodies_are_mandatory_and_digest_bound(self):
        for mutation in ('missing', 'count', 'tamper', 'length'):
            receipt = copy.deepcopy(self.receipt)
            evidence = receipt['verificationEvidence']
            if mutation == 'missing':
                evidence.pop('githubResponseBodies')
            elif mutation == 'count':
                evidence['githubResponseBodies'].pop()
            elif mutation == 'tamper':
                evidence['githubResponseBodies'][0] += ' '
            else:
                evidence['requests'][0]['byteLength'] += 1
            with self.subTest(mutation=mutation):
                self.reject_both(receipt)

    def test_both_raw_tip_reads_must_identify_exact_main_commit(self):
        for index in (0, 2):
            for field in ('commit', 'ref'):
                receipt = copy.deepcopy(self.receipt)
                def mutate(body):
                    if field == 'commit':
                        body['object']['sha'] = 'a' * 40
                    else:
                        body['ref'] = 'refs/heads/preview'
                self.mutate_raw_body(receipt, index, mutate)
                with self.subTest(index=index, field=field):
                    self.reject_both(receipt)

    def test_exact_successful_cloudflare_check_identity_is_required(self):
        mutations = {
            'head': lambda c: c.update(head_sha='a' * 40),
            'id': lambda c: c.update(id=1),
            'name': lambda c: c.update(name='Some check'),
            'failure': lambda c: c.update(conclusion='failure'),
            'in_progress': lambda c: c.update(status='in_progress'),
            'deployment': lambda c: c.update(external_id='other'),
            'completed_at': lambda c: c.update(completed_at=self.receipt['checkedAt']),
            'app': lambda c: c['app'].update(id=1),
        }
        for name, mutate in mutations.items():
            receipt = copy.deepcopy(self.receipt)
            self.mutate_raw_body(receipt, 1, lambda body: mutate(body['check_runs'][0]))
            with self.subTest(mutation=name):
                self.reject_both(receipt)

    def test_every_page_and_cover_need_successful_timestamped_hash(self):
        for key in ('url', 'coverUrl'):
            for mutation in ('missing', 'status', 'hash', 'outside', 'redirect'):
                receipt = copy.deepcopy(self.receipt)
                requests = receipt['verificationEvidence']['requests']
                record = next(r for r in requests if r['url'] == receipt['articles'][0][key])
                if mutation == 'missing':
                    requests.remove(record)
                elif mutation == 'status':
                    record['httpStatus'] = 404
                elif mutation == 'hash':
                    record['sha256'] = 'a' * 64
                elif mutation == 'outside':
                    record['fetchedAt'] = (self.now + timedelta(minutes=1)).isoformat()
                else:
                    record['finalUrl'] += '?unrelated'
                with self.subTest(kind=key, mutation=mutation):
                    self.reject_both(receipt)

    def test_main_reads_must_bracket_live_fetches(self):
        for index in (0, 1):
            receipt = copy.deepcopy(self.receipt)
            branches = receipt['productionBranchChecks']
            branch_records = [r for r in receipt['verificationEvidence']['requests'] if r['url'] == proof.MAIN_URL]
            page_record = next(r for r in receipt['verificationEvidence']['requests'] if r['url'] == receipt['articles'][0]['url'])
            if index == 0:
                branch_records[0]['fetchedAt'] = page_record['fetchedAt']
                branches[0]['checkedAt'] = page_record['fetchedAt']
            else:
                branch_records[1]['requestedAt'] = page_record['requestedAt']
            with self.subTest(branch=index):
                self.reject_both(receipt)

    def test_existing_content_controls_remain_required(self):
        for field, value in [('titleVerified', False), ('coverDecoded', False), ('title', 'Wrong title'),
                             ('sourceUrl', 'https://example.com/wrong'), ('coverSha256', 'a' * 64)]:
            receipt = copy.deepcopy(self.receipt)
            receipt['articles'][0][field] = value
            with self.subTest(field=field):
                self.reject_both(receipt)

    def test_fresh_receipt_cannot_be_stale_but_archival_validation_works(self):
        later = self.now + timedelta(hours=25)
        with self.assertRaisesRegex(ValueError, 'stale'):
            self.validate_workflow(self.receipt, now=later)
        self.validate_workflow(self.receipt, now=later, fresh=False)
        self.assertEqual(self.validate_health(self.receipt, now=later)['deploymentVerification'], proof.DELAYED_MODE)


if __name__ == '__main__':
    unittest.main()
