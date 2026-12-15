import { requireModerator } from '../_lib/auth.js';
import { badRequest, forbidden, json, requireDb } from '../_lib/http.js';

const actions = new Set([
  'highlight_arrival', 'highlight_story', 'highlight_organizer',
  'story_open', 'organizer', 'calendar', 'directions'
]);
const timezone = 'America/New_York';
const localDate = new Intl.DateTimeFormat('sv-SE', {
  timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit'
});

// Existing installations can accept the first count without a manual migration.
// Do not run DDL on every page view or retry an ambiguous write failure.
async function withTable(db, operation) {
  try {
    return await operation();
  } catch (error) {
    if (!/no such table: (?:main\.)?reader_actions_daily\b/i.test(error.message)) throw error;
    await db.prepare(`CREATE TABLE IF NOT EXISTS reader_actions_daily (
      day TEXT NOT NULL, action TEXT NOT NULL, count INTEGER NOT NULL,
      PRIMARY KEY (day, action)
    ) WITHOUT ROWID`).run();
    return operation();
  }
}

export async function onRequestPost({ request, env }) {
  const headers = request.headers;
  const empty = () => new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
  if (headers.get('DNT') === '1' || headers.get('Sec-GPC') === '1') return empty();
  const site = headers.get('Sec-Fetch-Site');
  const origin = headers.get('Origin');
  // no-referrer can give a same-origin POST an opaque Origin. The custom
  // header also keeps third-party sites from sending simple form requests.
  if (site && site !== 'same-origin') return forbidden();
  if (origin !== new URL(request.url).origin &&
      !(site === 'same-origin' && (!origin || origin === 'null'))) return forbidden();
  const action = headers.get('X-Reader-Action');
  if (!actions.has(action) || (request.body && headers.get('Content-Length') !== '0')) {
    return badRequest('Expected a reader action only.');
  }

  const db = requireDb(env);
  const day = localDate.format(new Date());
  await withTable(db, () => db.prepare(`INSERT INTO reader_actions_daily (day, action, count)
    VALUES (?, ?, 1) ON CONFLICT(day, action) DO UPDATE SET count = count + 1`)
    .bind(day, action).run());
  return empty();
}

export async function onRequestGet({ request, env }) {
  const auth = await requireModerator(env, request);
  if (auth.response) return auth.response;
  const db = requireDb(env);
  const through = localDate.format(new Date());
  const { results } = await withTable(db, () => db.prepare(`SELECT day, action, count
    FROM reader_actions_daily WHERE day BETWEEN date(?, '-29 days') AND ?
    ORDER BY day DESC, action`).bind(through, through).all());
  return json({ ok: true, timezone, through, days: 30, counts: results });
}
