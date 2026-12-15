import { ensureEventSubmissionSchema } from '../../_lib/submissions.js';
import { sendPaidEventSubmissionEmail } from '../../_lib/email.js';
import { json, nowIso, requireDb } from '../../_lib/http.js';

const textEncoder = new TextEncoder();

function bytesToHex(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function parseStripeSignature(header) {
  const parts = Object.fromEntries(String(header || '').split(',').map((part) => {
    const [key, value] = part.split('=');
    return [key, value];
  }));
  return { timestamp: parts.t || '', signature: parts.v1 || '' };
}

function constantTimeEqual(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i += 1) mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return mismatch === 0;
}

async function hmacSha256Hex(secret, payload) {
  const key = await crypto.subtle.importKey(
    'raw',
    textEncoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signature = await crypto.subtle.sign('HMAC', key, textEncoder.encode(payload));
  return bytesToHex(new Uint8Array(signature));
}

async function verifyStripeRequest(request, env, rawBody) {
  const secret = env?.STRIPE_WEBHOOK_SECRET || '';
  if (!secret) return false;
  const { timestamp, signature } = parseStripeSignature(request.headers.get('stripe-signature'));
  if (!timestamp || !signature) return false;
  const ageSeconds = Math.abs(Date.now() / 1000 - Number(timestamp));
  if (!Number.isFinite(ageSeconds) || ageSeconds > 300) return false;
  const expected = await hmacSha256Hex(secret, `${timestamp}.${rawBody}`);
  return constantTimeEqual(expected, signature);
}

export async function onRequestPost({ request, env }) {
  const rawBody = await request.text();
  const verified = await verifyStripeRequest(request, env, rawBody);
  if (!verified) return json({ ok: false, error: 'Invalid signature' }, 400);

  const event = JSON.parse(rawBody);
  if (!['checkout.session.completed','checkout.session.async_payment_succeeded'].includes(event.type)) return json({ ok: true, ignored: true });

  const session = event.data?.object || {};
  if (session.payment_status !== 'paid' || !session.id || session.currency !== 'usd'
      || (session.amount_subtotal ?? session.amount_total) !== 5000 || !(session.amount_total >= 5000)) {
    return json({ok:true,ignored:true});
  }
  const submissionId = String(session.client_reference_id || session.metadata?.submission_id || '').trim();
  if (!submissionId) return json({ ok: true, ignored: true, reason: 'missing client_reference_id' });

  const db = requireDb(env);
  await ensureEventSubmissionSchema(db);
  const now = nowIso();
  const checkoutSessionId = String(session.id || '');
  const paymentIntentId = String(session.payment_intent || '');

  // Claim one notification atomically. Ignore old completed reviews and refunded/disputed records.
  const contact = String(session.customer_details?.email || session.customer_email || '').trim().slice(0,254);
  const claim = await db.prepare(`UPDATE event_submissions SET payment_status = 'paid',
    status = 'paid_pending_review', stripe_checkout_session_id = ?, stripe_payment_intent_id = ?,
    organizer_email = COALESCE(NULLIF(organizer_email,''), ?),
    paid_at = COALESCE(paid_at, ?), updated_at = ?, review_claimed_at = ?
    WHERE id = ? AND review_notified_at IS NULL AND
      ((status = 'pending_payment' AND payment_status = 'unpaid') OR
       (status = 'paid_pending_review' AND payment_status = 'paid' AND stripe_checkout_session_id = ?
        AND (review_claimed_at = 'retry' OR review_claimed_at < ?)))`)
    .bind(checkoutSessionId,paymentIntentId,contact,now,now,now,submissionId,checkoutSessionId,
          new Date(Date.now()-300000).toISOString()).run();
  if (!claim.meta.changes) return json({ok:true,ignored:true});
  const submission = await db.prepare('SELECT * FROM event_submissions WHERE id=?').bind(submissionId).first();
  const sent = await sendPaidEventSubmissionEmail(env,submission);
  await db.prepare('UPDATE event_submissions SET review_notified_at=?,review_claimed_at=? WHERE id=? AND review_claimed_at=?')
    .bind(sent.ok ? now : null, sent.ok ? null : 'retry', submissionId, now).run();
  return json({ok:sent.ok,notification:{ok:sent.ok,skipped:!!sent.skipped}}, sent.ok ? 200 : 503);
}
