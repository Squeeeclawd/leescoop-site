import assert from 'node:assert/strict';
import { activeArticles, eventSessionData, localSession, serializeSession } from '../src/lib/content.ts';
import { weekPicks } from '../src/lib/weekPicks.ts';
import { groupSavedPlans } from '../src/lib/planner.ts';

const now = new Date('2026-12-30T17:00:00-05:00');
const session = (date, start = '19:00', end) => serializeSession(localSession({date, start, end}));
const base = (slug, sessions, changes = {}) =>
  ({ slug, href: '/' + slug + '/', town: 'Fort Myers', venue: slug, topic: 'social', priced: true, sessions, ...changes });
const show = base('musical', [session('2026-12-30', '14:00'), session('2026-12-30', '19:00'), session('2027-01-02')]);
const other = base('open-mic', [session('2027-01-02')]);
const untimed = base('festival', [serializeSession(localSession({date: '2027-01-01'}))]);
const closed = ['sold-out', 'cancelled'].map(eventStatus => ({
  slug: eventStatus, data: { contentKind: 'event', date: new Date('2026-12-25'), eventStatus, eventDate: now,
    eventSessions: [{date: '2027-01-01', start: '19:00'}] }
}));
assert.deepEqual(activeArticles(closed, now), []);
assert.ok(closed.every(item => !eventSessionData(item).length));
assert.equal(weekPicks([], now).size, 0);
assert.equal(weekPicks([untimed, base('late', [session('2026-12-30', '16:00', '20:00')])], now).size, 0);
const picks = weekPicks([other, show, untimed], now);
assert.deepEqual([...picks.keys()], ['musical', 'open-mic']);
assert.equal(picks.get('musical').show, show.sessions[1].startsAt);
assert.equal(picks.get('musical').href, '/musical/?show=' + show.sessions[1].startsAt);
assert.equal(picks.get('musical').label, 'Wed, Dec 30 · 7:00 PM');
assert.equal(picks.get('open-mic').show, undefined);
assert.equal(weekPicks([show], new Date(show.sessions[1].startsAt)).get('musical').show, show.sessions[2].startsAt);

// Distinct outings, one per day. Prefer a Fort Myers outing with a price
// over an equivalent alternative, then vary the topic and venue.
const fm = base('workshop', [session('2026-12-31')], {venue:'hall'});
const unpriced = base('a-free-sounding-title', fm.sessions, {priced:false});
const elsewhere = base('a-club', fm.sessions, {town:'Cape Coral'});
const again = base('more', [session('2027-01-01')], {venue:'hall'});
const fresh = base('jazz', again.sessions, {town:'Cape Coral',topic:'nightlife'});
const candidates = [unpriced, again, fresh, elsewhere, fm];
assert.deepEqual([...weekPicks(candidates, now).keys()], ['workshop', 'jazz']);
assert.deepEqual([...weekPicks(candidates.reverse(), now).keys()], ['workshop', 'jazz']);
assert.equal(weekPicks([fm, {...fm, sessions: again.sessions}], now).size, 1);
assert.equal(weekPicks([unpriced], now).size, 1);

// Avoid using the only Friday show on Thursday if there is another choice then.
const run = base('run', [session('2026-12-31'), session('2027-01-01'), session('2027-01-01','21:00')]);
const single = base('just-thursday', [session('2026-12-31')], {town:'Estero', priced:false});
const full = weekPicks([run, single], now);
assert.deepEqual([...full.keys()], ['just-thursday', 'run']);
assert.equal(full.get('run').show, run.sessions[1].startsAt);

// Seven local dates including today, across midnight, new year and DST.
for (const [clock, finalDay, tooLate] of [
  ['2026-12-31T04:59Z', '2027-01-05', '2027-01-06'],
  ['2027-03-12T05:01Z', '2027-03-18', '2027-03-19'],
  ['2027-11-06T04:01Z', '2027-11-12', '2027-11-13']
]) {
  const rows = [base('final', [session(finalDay,'23:59')]), base('later', [session(tooLate,'00:01')])];
  assert.deepEqual([...weekPicks(rows, new Date(clock)).keys()], ['final']);
}

// A guide save always follows its next date, even if a later date is also confirmed.
const series = base('series-writers', [session('2026-12-30','16:00','18:00'), session('2027-01-03')], {href:'/recurring/#writers'});
assert.equal(weekPicks([series], now).size, 0);
const clock = new Date('2026-12-30T18:00:00-05:00');
const next = weekPicks([series], clock).get(series.slug);
assert.equal(next.show, undefined);
assert.equal(next.href, series.href);
assert.equal(next.start, series.sessions[1].startsAt);
const plan = groupSavedPlans([{...series, kind:'event', endsAt:series.sessions[1].endsAt}], [series.slug], clock).upcoming[0];
assert.equal(plan.startsAt, next.start);
console.log('PASS: weekly picks, Lee County date changes, variety, availability, show links and recurring saves');
