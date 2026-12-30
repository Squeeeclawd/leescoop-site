import assert from 'node:assert/strict';
import { makePlannerEntry, groupSavedPlans } from '../src/lib/planner.ts';
import { sessionCalendar } from '../src/lib/calendar.ts';
import { selectedShow, showCalendar, showPath } from '../src/lib/showtimes.ts';
import { openSavedPlans, SAVED_PLANS_KEY } from '../src/lib/savedPlans.ts';

const now = new Date('2026-12-30T13:00:00Z');
const article = {
  slug: 'test-musical',
  data: {
    contentKind: 'event', title: 'Two shows in one day', city: 'Fort Myers',
    eventDate: new Date('2027-01-07T13:00:00-05:00'),
    cost: 'Tickets from $69', coverImage: '/covers/test.png',
    eventSessions: [
      {date: '2027-01-07', start:'13:00', end:'15:00'},
      {date: '2027-01-07', start:'19:30'},
      {date: '2027-01-08', start:'19:30'}
    ]
  }
};
const entry = makePlannerEntry(article, now);
const {slug, sessions} = entry;
const [matinee, evening] = sessions;
assert.equal(entry.cost, article.data.cost);
assert.equal(entry.coverImage, article.data.coverImage);
assert.equal(selectedShow(sessions, null, +now).chosen, matinee);
assert.equal(selectedShow(sessions, String(evening.startsAt), +now).chosen, evening);
for (const value of ['', '1e12', 'bogus', '1234567899999', '0012345678912345']) {
  assert.equal(selectedShow(sessions, value, +now).unavailable, true);
}
assert.equal(selectedShow(sessions, String(matinee.startsAt), matinee.endsAt).chosen, undefined);
assert.equal(selectedShow(sessions, null, matinee.endsAt).chosen, evening);
assert.equal(showPath('/abc/?q=x#id', evening.startsAt), '/abc/?q=x&show='+evening.startsAt+'#id');

const map = new Map([[SAVED_PLANS_KEY, '["old-slug"]']]);
let full = false;
globalThis.localStorage = {
  getItem: key => map.get(key),
  setItem: (key, value) => { if (full) throw Error('storage unavailable'); map.set(key, value); }
};
globalThis.window = new EventTarget();
const saved = openSavedPlans();
assert.equal(saved.toggle(slug, matinee.startsAt), true);
assert.equal(saved.toggle(slug, evening.startsAt), true, 'switching a performance updates a save');
const otherTab = openSavedPlans();
assert.deepEqual(otherTab.slugs(), ['old-slug', slug]);
assert.equal(otherTab.shows().get(slug), evening.startsAt);
const group = (clock, store=otherTab) => groupSavedPlans([entry], store.slugs(), clock, store.shows());
const [pinned] = group(now).upcoming;
assert.deepEqual(pinned.sessions, [evening]);
assert.equal(pinned.startsAt, evening.startsAt);
assert.equal(pinned.endsAt, evening.endsAt);
assert.equal(pinned.href, '/test-musical/?show=' + evening.startsAt);
assert.equal(pinned.schedule, '7:30 PM');
assert.equal(pinned.calendarHref, showCalendar(slug, evening.startsAt));
assert.deepEqual(group(new Date(evening.endsAt)).upcoming, [], 'a past save cannot jump to tomorrow');
assert.equal(group(new Date(evening.endsAt)).past[0].startsAt, evening.startsAt);
const missing = groupSavedPlans([entry], [slug], now, new Map([[slug, evening.startsAt + 1000]]));
assert.equal(missing.unavailable.length, 1);
assert.equal(missing.upcoming.length, 0);
assert.equal(missing.unavailable[0].calendarHref, null);

const render = rows => sessionCalendar(slug, entry.title, rows, 'Fort Myers', 'https://leescoop.com/test-musical/', now);
const individual = render(pinned.sessions);
const run = render(sessions);
assert.equal(individual.match(/BEGIN:VEVENT/g).length, 1);
assert.match(individual, /DTSTART:20270108T003000Z/);
assert.ok(!individual.includes('DTEND'), 'do not invent an end time');
assert.equal(run.match(/BEGIN:VEVENT/g).length, 3);
assert.ok(run.includes(individual.match(/^UID:.+$/m)[0]), 'stable UID when adding the same date twice');
const previous = otherTab.shows().get(slug);
otherTab.remove(slug);
otherTab.add(slug, previous);
assert.equal(otherTab.show(slug), evening.startsAt, 'undo restores the same performance');
full = true;
otherTab.add(slug, matinee.startsAt);
otherTab.sync();
assert.equal(otherTab.show(slug), matinee.startsAt);
full = false;
otherTab.add('another');
saved.sync();
assert.equal(saved.show(slug), matinee.startsAt);
assert.equal(saved.toggle(slug, matinee.startsAt), false);
assert.deepEqual(saved.slugs(), ['old-slug', 'another']);
console.log('PASS: show selection and expiry, explicit calendar, share URL, saved performance update, undo, cross-tab sync and quota fallback');
