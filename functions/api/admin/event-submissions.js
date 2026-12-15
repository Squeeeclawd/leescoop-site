import { ensureEventSubmissionSchema } from '../../_lib/submissions.js';
import { requireModerator } from '../../_lib/auth.js';
import { json, requireDb } from '../../_lib/http.js';

function publicSubmission(row) {
  return {
    id: row.id,
    eventName: row.event_name,
    eventDate: row.event_date,
    eventTime: row.event_time,
    venue: row.venue,
    address: row.address,
    city: row.city,
    eventUrl: row.event_url,
    ticketUrl: row.ticket_url,
    description: row.description,
    organizerName: row.organizer_name,
    organizerEmail: row.organizer_email,
    organizerPhone: row.organizer_phone,
    expectedAttendance: row.expected_attendance,
    imagePreference: row.image_preference,
    imageUrl: row.image_url,
    imageUploadName: row.image_upload_name,
    imageUploadMime: row.image_upload_mime,
    imageUploadSize: row.image_upload_size,
    imageUploadWidth: row.image_upload_width,
    imageUploadHeight: row.image_upload_height,
    imageUploadDataUrl: row.image_upload_data_url,
    imageNotes: row.image_notes,
    notes: row.notes,
    status: row.status,
    paymentStatus: row.payment_status,
    paidAt: row.paid_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

export async function onRequestGet({ request, env }) {
  const auth = await requireModerator(env, request);
  if (auth.response) return auth.response;
  const db = requireDb(env);
  await ensureEventSubmissionSchema(db);

  const url = new URL(request.url);
  const status = String(url.searchParams.get('status') || '').trim();
  const payment = String(url.searchParams.get('payment') || '').trim();
  const limit = Math.min(Math.max(Number(url.searchParams.get('limit') || 50), 1), 100);

  const clauses = [];
  const bindings = [];
  if (status) {
    clauses.push('status = ?');
    bindings.push(status);
  }
  if (payment) {
    clauses.push('payment_status = ?');
    bindings.push(payment);
  }

  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const { results } = await db.prepare(`SELECT * FROM event_submissions ${where} ORDER BY CASE WHEN payment_status = 'paid' AND status = 'paid_pending_review' THEN 0
    WHEN payment_status = 'paid' AND status = 'queued_for_article' THEN 1 ELSE 2 END, created_at DESC LIMIT ?`)
    .bind(...bindings, limit)
    .all();

  return json({ ok: true, submissions: (results || []).map(publicSubmission) });
}

export async function onRequestPost({request, env}) {
  const auth = await requireModerator(env, request);
  if (auth.response) return auth.response;
  if (request.headers.get('origin') !== new URL(request.url).origin || !request.headers.get('content-type')?.startsWith('application/json'))
    return json({ok:false, error:'Submit from the admin queue.'},403);
  const {id, status} = await request.json().catch(()=>({})) || {};
  const previous = {queued_for_article:'paid_pending_review', published:'queued_for_article', rejected:'paid_pending_review'};
  if (typeof id !== 'string' || !Object.hasOwn(previous,status)) return json({ok:false,error:'Invalid review decision.'},400);
  const db = requireDb(env);
  await ensureEventSubmissionSchema(db);
  const result = await db.prepare("UPDATE event_submissions SET status=?,updated_at=? WHERE id=? AND payment_status='paid' AND status=?")
    .bind(status,new Date().toISOString(),id,previous[status]).run();
  return result.meta.changes ? json({ok:true}) : json({ok:false,error:'The review has changed. Refresh the queue.'},409);
}
