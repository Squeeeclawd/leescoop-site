// One additive schema upgrade shared by the public form, paid queue and webhook.
const COLUMNS = [
  ['image_preference', 'TEXT'],
  ['image_url', 'TEXT'],
  ['image_upload_name', 'TEXT'],
  ['image_upload_mime', 'TEXT'],
  ['image_upload_size', 'INTEGER'],
  ['image_upload_width', 'INTEGER'],
  ['image_upload_height', 'INTEGER'],
  ['image_upload_data_url', 'TEXT'],
  ['image_notes', 'TEXT'],
  ['review_notified_at', 'TEXT'],
  ['review_claimed_at', 'TEXT']
];

export async function ensureEventSubmissionSchema(db) {
  await db.prepare(`CREATE TABLE IF NOT EXISTS rate_limits (
    key TEXT PRIMARY KEY,
    window_start INTEGER NOT NULL,
    count INTEGER NOT NULL,
    updated_at TEXT NOT NULL
  )`).run();
  await db.prepare('CREATE INDEX IF NOT EXISTS rate_limits_window_idx ON rate_limits(window_start)').run();

  await db.prepare(`CREATE TABLE IF NOT EXISTS event_submissions (
    id TEXT PRIMARY KEY,
    event_name TEXT NOT NULL,
    event_date TEXT,
    event_time TEXT,
    venue TEXT,
    address TEXT,
    city TEXT,
    event_url TEXT,
    ticket_url TEXT,
    description TEXT,
    organizer_name TEXT,
    organizer_email TEXT,
    organizer_phone TEXT,
    expected_attendance TEXT,
    image_preference TEXT,
    image_url TEXT,
    image_upload_name TEXT,
    image_upload_mime TEXT,
    image_upload_size INTEGER,
    image_upload_width INTEGER,
    image_upload_height INTEGER,
    image_upload_data_url TEXT,
    image_notes TEXT,
    review_notified_at TEXT,
    review_claimed_at TEXT,
    notes TEXT,
    status TEXT NOT NULL DEFAULT 'pending_payment',
    payment_status TEXT NOT NULL DEFAULT 'unpaid',
    stripe_reference TEXT,
    stripe_checkout_session_id TEXT,
    stripe_payment_intent_id TEXT,
    paid_at TEXT,
    ip_hash TEXT,
    user_agent_hash TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`).run();
  const schema = await db.prepare('PRAGMA table_info(event_submissions)').all();
  const known = new Set(schema.results.map(row => row.name));
  for (const [name,type] of COLUMNS) {
    if (known.has(name)) continue;
    try {
      await db.prepare(`ALTER TABLE event_submissions ADD COLUMN ${name} ${type}`).run();
    } catch (error) {
      // Another request may have completed this additive migration concurrently.
      if (!String(error?.message || error).toLowerCase().includes('duplicate column')) throw error;
    }
  }
  await db.prepare('CREATE INDEX IF NOT EXISTS event_submissions_status_idx ON event_submissions(status, created_at)').run();
  await db.prepare('CREATE INDEX IF NOT EXISTS event_submissions_payment_idx ON event_submissions(payment_status, created_at)').run();
  await db.prepare('CREATE INDEX IF NOT EXISTS event_submissions_email_idx ON event_submissions(organizer_email, created_at)').run();
}
