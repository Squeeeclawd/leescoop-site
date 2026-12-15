// Run with node scripts/test_event_review.mjs. No bindings, network, or disk database.
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { createSession } from '../functions/_lib/auth.js';
import { ensureEventSubmissionSchema } from '../functions/_lib/submissions.js';
import { onRequestPost as submit } from '../functions/api/event-submissions.js';
import { onRequestPost as receive } from '../functions/api/stripe/webhook.js';
import { onRequestGet as queue, onRequestPost as decide } from '../functions/api/admin/event-submissions.js';

// Match the subset of D1 used by the actual Pages handlers, including meta.changes.
function adapter(sqlite) {
  return {
    prepare(sql) {
      const statement = sqlite.prepare(sql);
      const bind = (...params) => ({
        bind,
        async run() { return { meta: statement.run(...params) }; },
        async all() { return { results: statement.all(...params) }; },
        async first() { return statement.get(...params) ?? null; }
      });
      return bind();
    }
  };
}

const origin = 'https://review.example.test';
const form = {
  eventName: 'Community art day', eventDate: '2099-06-10',
  eventUrl: origin + '/art', organizerEmail: 'Organizer@example.test'
};

function fixture(t) {
  const sqlite = new DatabaseSync(':memory:');
  t.after(() => sqlite.close());
  const env = {
    DB: adapter(sqlite), STRIPE_WEBHOOK_SECRET: 'local-test-secret',
    FEATURE_EVENT_PAYMENT_LINK: origin + '/pay', FEATURE_EVENT_EMAIL_PROVIDER: 'resend',
    RESEND_API_KEY: 'mock-only', FEATURE_EVENT_NOTIFY_EMAILS: 'staff@example.test'
  };
  // There is deliberately no passthrough to the host's fetch implementation.
  const mail = [];
  const responses = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    mail.push({ url, method: options.method, key: new Headers(options.headers).get('Idempotency-Key'),
      body: JSON.parse(options.body) });
    return Response.json({}, { status: responses.shift() ?? 200 });
  });
  const row = id => sqlite.prepare('SELECT * FROM event_submissions WHERE id=?').get(id);
  const migrate = name => sqlite.exec(readFileSync(new URL('../migrations/' + name, import.meta.url), 'utf8'));
  const post = (handler, path, body, headers = {}) => handler({ env, request: new Request(origin + path, {
    method: 'POST', body, headers: { 'content-type': 'application/json', origin, ...headers }
  }) });
  const sendForm = (changes = {}) => post(submit, '/api/event-submissions', JSON.stringify({ ...form, ...changes }));
  function payment(id, changes = {}, type = 'checkout.session.completed') {
    const session = {
      id: 'cs_test_' + id, client_reference_id: id, payment_intent: 'pi_test_' + id,
      payment_status: 'paid', amount_total: 5000, amount_subtotal: 5000, currency: 'usd',
      customer_details: { email: 'buyer@example.test' }, ...changes
    };
    const body = JSON.stringify({ type, data: { object: session } });
    const time = Math.floor(Date.now() / 1000);
    const signature = createHmac('sha256', env.STRIPE_WEBHOOK_SECRET).update(time + '.' + body).digest('hex');
    return post(receive, '/api/stripe/webhook', body, { 'stripe-signature': 't=' + time + ',v1=' + signature });
  }
  return { sqlite, env, migrate, row, post, sendForm, payment, mail, responses };
}

test('legacy submissions survive repeated upgrades and recover the checkout contact', async t => {
  const { sqlite, env, migrate, row, payment, mail } = fixture(t);
  migrate('0002_event_submissions.sql');
  sqlite.exec(`INSERT INTO event_submissions(id,event_name,notes,created_at,updated_at)
    VALUES ('legacy','Art walk','Keep these notes','2026-11-01','2026-11-01')`);
  const before = row('legacy');
  await ensureEventSubmissionSchema(env.DB);
  await ensureEventSubmissionSchema(env.DB);
  const after = row('legacy');
  for (const [key, value] of Object.entries(before)) assert.equal(after[key], value, key);
  for (const key of ['image_upload_data_url', 'image_preference', 'review_claimed_at', 'review_notified_at'])
    assert.equal(after[key], null, key);
  assert.equal((await payment('legacy')).status, 200);
  assert.equal(row('legacy').organizer_email, 'buyer@example.test');
  assert.equal(mail.length, 1);
  assert.match(mail[0].body.text, /buyer@example\.test/);
});

test('a legacy payment without a checkout email remains visible for staff reconciliation', async t => {
  const { sqlite, migrate, payment, row, mail } = fixture(t);
  migrate('0002_event_submissions.sql');
  sqlite.exec(`INSERT INTO event_submissions(id,event_name,created_at,updated_at)
    VALUES ('no-contact','Community evening','2026-11-01','2026-11-01')`);
  assert.equal((await payment('no-contact', { customer_details: null })).status, 200);
  const paid = row('no-contact');
  assert.equal(paid.status, 'paid_pending_review');
  assert.equal(paid.payment_status, 'paid');
  assert.ok(!paid.organizer_email);
  assert.equal(mail.length, 1);
  assert.ok(mail[0].body.text.includes(paid.stripe_checkout_session_id));
});

test('required contact, real future date and public event URL are checked before saving', async t => {
  const { sendForm, mail, sqlite } = fixture(t);
  for (const invalid of [{ organizerEmail: '' }, { organizerEmail: 'invalid' }, { eventDate: '2099-02-30' },
    { eventDate: '2001-01-01' }, { eventUrl: '' }]) {
    const response = await sendForm(invalid);
    assert.equal(response.status, 400, JSON.stringify(invalid));
    assert.equal((await response.json()).ok, false);
  }
  assert.equal(sqlite.prepare('SELECT count(*) AS n FROM event_submissions').get().n, 0);
  assert.equal(mail.length, 0);
});

test('unpaid, negative, incorrect fee and wrong currency leave the submission untouched', async t => {
  const { sendForm, payment, row, mail } = fixture(t);
  const { submissionId: id } = await (await sendForm()).json();
  const before = row(id);
  assert.equal(before.payment_status, 'unpaid');
  for (const changes of [{ payment_status: 'unpaid' }, { amount_total: -5000 }, { amount_total: 4999 },
    { amount_subtotal: 4900 }, { amount_subtotal: 6000, amount_total: 6000 }, { currency: 'eur' }]) {
    const response = await payment(id, changes);
    assert.equal((await response.json()).ignored, true, JSON.stringify(changes));
    assert.deepEqual(row(id), before);
  }
  assert.equal(mail.length, 0);
});

test('one paid review, one staff notice, paid-first queue and no reopening after closeout', async t => {
  const { migrate, sqlite, env, sendForm, post, payment, row, mail } = fixture(t);
  migrate('0001_comments.sql');
  const { submissionId: id, paymentUrl } = await (await sendForm()).json();
  const link = new URL(paymentUrl);
  assert.equal(link.origin, origin);
  assert.equal(link.searchParams.get('client_reference_id'), id);
  assert.equal(link.searchParams.get('prefilled_email'), 'organizer@example.test');
  assert.equal(row(id).status, 'pending_payment');
  const results = await Promise.all([payment(id), payment(id)]);
  assert.deepEqual(results.map(r => r.status), [200, 200]);
  assert.equal((await (await payment(id)).json()).ignored, true);
  const paid = row(id);
  assert.equal(paid.status, 'paid_pending_review');
  assert.equal(paid.payment_status, 'paid');
  assert.equal(paid.organizer_email, 'organizer@example.test');
  assert.equal(paid.stripe_checkout_session_id, 'cs_test_' + id);
  assert.ok(paid.paid_at && paid.review_notified_at);
  assert.equal(mail.length, 1);
  assert.equal(mail[0].url, 'https://api.resend.com/emails');
  assert.equal(mail[0].method, 'POST');
  assert.deepEqual(mail[0].body.to, [env.FEATURE_EVENT_NOTIFY_EMAILS]);
  assert.ok(mail[0].body.text.includes(id));
  assert.equal(sqlite.prepare('SELECT count(*) AS n FROM event_submissions').get().n, 1);

  const { submissionId: unpaid } = await (await sendForm({ eventName: 'Later entry' })).json();
  sqlite.prepare("UPDATE event_submissions SET created_at='2099-01-01' WHERE id=?").run(unpaid);
  sqlite.exec(`INSERT INTO users(id,username,username_normalized,password_hash,role,created_at,updated_at)
    VALUES ('staff','Staff','staff','unused','moderator','2026-11-01','2026-11-01')`);
  const path = '/api/admin/event-submissions';
  const session = await createSession(env, new Request(origin), 'staff');
  const headers = { cookie: session.cookie.split(';')[0] };
  const request = new Request(origin + path + '?limit=1', { headers });
  const page = await (await queue({ env, request })).json();
  assert.deepEqual(page.submissions.map(item => item.id), [id]);
  const review = (id, status) => post(decide, path, JSON.stringify({ id, status }), headers);
  assert.equal((await review(unpaid, 'queued_for_article')).status, 409);
  assert.equal((await review(id, 'queued_for_article')).status, 200);
  assert.equal((await review(id, 'published')).status, 200);
  assert.equal((await (await payment(id)).json()).ignored, true);
  assert.equal(row(id).status, 'published');
  assert.equal(mail.length, 1);
});

test('delayed payment retries a failed notification with the same delivery key', async t => {
  const { sendForm, payment, row, mail, responses } = fixture(t);
  const { submissionId: id } = await (await sendForm()).json();
  const notify = () => payment(id, {}, 'checkout.session.async_payment_succeeded');
  responses.push(503, 200);
  assert.equal((await notify()).status, 503);
  const paid = row(id);
  assert.equal(paid.payment_status, 'paid');
  assert.equal(paid.review_notified_at, null);
  assert.equal((await notify()).status, 200);
  assert.equal(row(id).paid_at, paid.paid_at);
  assert.ok(row(id).review_notified_at);
  assert.equal((await (await notify()).json()).ignored, true);
  assert.equal(mail.length, 2);
  assert.ok(mail[0].key);
  assert.equal(mail[0].key, mail[1].key);
});
