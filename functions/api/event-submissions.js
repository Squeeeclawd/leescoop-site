import { ensureEventSubmissionSchema } from '../_lib/submissions.js';
import { checkRateLimit, sha256Hex, verifyTurnstileIfConfigured } from '../_lib/auth.js';
import { badRequest, clientIp, json, nowIso, readJson, requireDb, userAgent } from '../_lib/http.js';

const MAX = {
  eventName: 160,
  eventTime: 120,
  venue: 180,
  city: 100,
  address: 220,
  url: 500,
  description: 2200,
  organizerName: 140,
  organizerEmail: 254,
  organizerPhone: 80,
  expectedAttendance: 80,
  imagePreference: 20,
  imageUrl: 500,
  imageUploadName: 180,
  imageUploadMime: 40,
  imageNotes: 500,
  imageUploadDataUrl: 2_100_000,
  notes: 1200
};

const MAX_IMAGE_UPLOAD_BYTES = 1.5 * 1024 * 1024;
function clean(value, max = 500) {
  return String(value || '').replace(/\r\n/g, '\n').replace(/[\t ]+\n/g, '\n').trim().slice(0, max);
}

function isValidEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || '').trim());
}

function cleanInt(value, max = 100000) {
  const number = Number(value || 0);
  if (!Number.isFinite(number) || number < 0) return 0;
  return Math.min(Math.round(number), max);
}

function appendPaymentParams(paymentLink, submissionId, email) {
  if (!paymentLink) return '';
  const url = new URL(paymentLink);
  url.searchParams.set('client_reference_id', submissionId);
  if (email) url.searchParams.set('prefilled_email', email);
  return url.toString();
}

export async function onRequestPost({ request, env }) {
  const db = requireDb(env);
  await ensureEventSubmissionSchema(db);

  const limitedByIp = await checkRateLimit(env, request, 'event-submission-ip', 5, 60 * 60);
  if (!limitedByIp.ok) return limitedByIp.response;
  const limitedDaily = await checkRateLimit(env, request, 'event-submission-day', 12, 24 * 60 * 60);
  if (!limitedDaily.ok) return limitedDaily.response;

  const data = await readJson(request);
  if (clean(data.website, 200)) return badRequest('Submission rejected.');

  const turnstile = await verifyTurnstileIfConfigured(env, request, data.turnstileToken);
  if (!turnstile.ok) return turnstile.response;

  const eventName = clean(data.eventName, MAX.eventName);
  const eventDate = clean(data.eventDate, 40);
  const eventTime = clean(data.eventTime, MAX.eventTime);
  const venue = clean(data.venue, MAX.venue);
  const address = clean(data.address, MAX.address);
  const city = clean(data.city, MAX.city);
  const eventUrl = clean(data.eventUrl, MAX.url);
  const ticketUrl = clean(data.ticketUrl, MAX.url);
  const description = clean(data.description, MAX.description);
  const organizerName = clean(data.organizerName, MAX.organizerName);
  const organizerEmail = clean(data.organizerEmail, MAX.organizerEmail).toLowerCase();
  const organizerPhone = clean(data.organizerPhone, MAX.organizerPhone);
  const expectedAttendance = clean(data.expectedAttendance, MAX.expectedAttendance);
  const imagePreferenceRaw = clean(data.imagePreference, MAX.imagePreference).toLowerCase();
  const imagePreference = imagePreferenceRaw === 'provided' ? 'provided' : 'generate';
  const imageUrl = clean(data.imageUrl, MAX.imageUrl);
  const imageUploadName = clean(data.imageUploadName, MAX.imageUploadName);
  const imageUploadMime = clean(data.imageUploadMime, MAX.imageUploadMime).toLowerCase();
  const imageUploadSize = cleanInt(data.imageUploadSize, 20 * 1024 * 1024);
  const imageUploadWidth = cleanInt(data.imageUploadWidth, 20000);
  const imageUploadHeight = cleanInt(data.imageUploadHeight, 20000);
  const imageUploadDataUrl = clean(data.imageUploadDataUrl, MAX.imageUploadDataUrl);
  const imageNotes = clean(data.imageNotes, MAX.imageNotes);
  const notes = clean(data.notes, MAX.notes);

  if (eventName.length < 3) return badRequest('Event name is required.');
  const date = new Date(eventDate + 'T12:00:00Z');
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0,10) !== eventDate)
    return badRequest('Enter the event date.');
  if (eventDate < new Intl.DateTimeFormat('en-CA', {timeZone:'America/New_York'}).format(new Date()))
    return badRequest('Choose today or a future date.');
  if (!isValidEmail(organizerEmail)) return badRequest('Enter an email for the review.');
  try {
    for (const link of [eventUrl, ...(ticketUrl ? [ticketUrl] : [])]) {
      if (!['https:', 'http:'].includes(new URL(link).protocol)) throw Error();
    }
  } catch { return badRequest('Include a public event link and use full web addresses.'); }
  if (imageUrl && !/^https?:\/\//i.test(imageUrl)) return badRequest('Image link needs to start with http:// or https://.');
  if (imageUploadDataUrl) {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(imageUploadMime)) return badRequest('Uploaded image must be JPG, PNG, or WebP.');
    if (imageUploadSize > MAX_IMAGE_UPLOAD_BYTES) return badRequest('Uploaded image must be under 1.5 MB.');
    if (!/^data:image\/(jpeg|png|webp);base64,[a-z0-9+/=]+$/i.test(imageUploadDataUrl)) return badRequest('Uploaded image could not be read.');
  }
  if (/<\/?[a-z][\s\S]*>/i.test(`${eventName}\n${venue}\n${description}\n${imageNotes}\n${notes}`)) return badRequest('Plain text only, no HTML.');

  const now = nowIso();
  const id = crypto.randomUUID();
  const ipHash = await sha256Hex(`${env?.COMMENTS_PEPPER || ''}:event-ip:${clientIp(request)}`);
  const uaHash = await sha256Hex(`${env?.COMMENTS_PEPPER || ''}:event-ua:${userAgent(request)}`);

  await db.prepare(`INSERT INTO event_submissions (
    id, event_name, event_date, event_time, venue, address, city, event_url, ticket_url, description,
    image_preference, image_url, image_upload_name, image_upload_mime, image_upload_size, image_upload_width,
    image_upload_height, image_upload_data_url, image_notes,
    organizer_name, organizer_email, organizer_phone, expected_attendance, notes, status, payment_status,
    stripe_reference, ip_hash, user_agent_hash, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_payment', 'unpaid', ?, ?, ?, ?, ?)`).bind(
    id,
    eventName,
    eventDate,
    eventTime,
    venue,
    address,
    city,
    eventUrl,
    ticketUrl,
    description,
    imagePreference,
    imageUrl,
    imageUploadName,
    imageUploadMime,
    imageUploadSize,
    imageUploadWidth,
    imageUploadHeight,
    imageUploadDataUrl,
    imageNotes,
    organizerName,
    organizerEmail,
    organizerPhone,
    expectedAttendance,
    notes,
    id,
    ipHash,
    uaHash,
    now,
    now
  ).run();

  const paymentLink = env?.FEATURE_EVENT_PAYMENT_LINK || env?.STRIPE_FEATURE_EVENT_PAYMENT_LINK || '';
  let paymentUrl = '';
  try {
    paymentUrl = paymentLink ? appendPaymentParams(paymentLink, id, organizerEmail) : '';
  } catch {
    paymentUrl = '';
  }

  return json({
    ok: true,
    submissionId: id,
    paymentUrl,
    message: paymentUrl
      ? 'Submission saved. Redirecting to secure payment.'
      : 'Submission saved. LeeScoop will follow up with payment instructions once payment is connected.'
  });
}
