// After a build, check that the event feed, homepage, month choices and planner agree.
import { readFileSync } from 'node:fs';
import { parse } from 'parse5';
import sharp from 'sharp';
import { isDeepStrictEqual } from 'node:util';

const read = path => readFileSync(new URL('../dist/' + path, import.meta.url), 'utf8');
const feed = JSON.parse(read('data/v1/events.json'));
const built = Date.parse(feed.generatedAt);
const localDay = new Intl.DateTimeFormat('sv-SE', { timeZone:'America/New_York' });
const today = localDay.format(built);
const errors = [];
const check = (ok, message) => { if (!ok) errors.push(message); };
check(feed.coverage === 'all-dates' && feed.version === 1 && feed.timeZone === 'America/New_York', 'Unexpected feed version or zone');

function* walk(node) {
  yield node;
  for (const child of node.childNodes ?? []) yield* walk(child);
}
const attrs = node => Object.fromEntries((node.attrs ?? []).map(a => [a.name, a.value]));
const text = node => [...walk(node)].map(n => n.value ?? '').join('').replace(/\s+/g, ' ').trim();
const dateLabel = new Intl.DateTimeFormat('en-US', {
  timeZone:'America/New_York', year:'numeric', month:'short', day:'numeric'
});
const home = parse(read('index.html'));
const cards = new Map();
const counts = new Map();
const stats = { articleSessions:0, ranges:0, activeRecurringDates:0, expiredCards:0, historicalDatesInMarkup:0 };
const feedIds = new Set();
const identities = new Set();
const series = new Map();
for (const node of walk(home)) {
  if (node.tagName !== 'article') continue;
  const a = attrs(node);
  if (a['data-kind'] !== 'event') continue;
  const id = a['data-slug'];
  const children = [...walk(node)];
  const cutoff = Date.parse(a['data-active-until']);
  const sessions = JSON.parse(a['data-sessions']);
  if (cutoff <= built) stats.expiredCards++;
  check(id && !cards.has(id), 'Duplicate or missing card id ' + id);
  check(!('hidden' in a) && cutoff > built, 'Hidden or expired all-events card ' + id);
  const label = children.find(n => 'data-session-label' in attrs(n));
  const links = children.filter(n => n.tagName === 'a' && 'data-story' in attrs(n)).map(n => attrs(n).href);
  check(children.some(n => attrs(n)['data-save'] === id), 'Missing save key ' + id);
  check(label && text(label), 'Missing date label ' + id);
  stats.historicalDatesInMarkup += sessions.filter(s => s.endsAt <= built).length;
  const cover = children.find(n => n.tagName === 'img');
  cards.set(id, {a, cutoff, links, image: cover && attrs(cover).src, label:label ? text(label) : '', sessions:sessions.filter(s => s.endsAt > built)});
}

// Count unique cards in every future month in each actual interval. Skip gaps
// between separate dates, and never offer elapsed months of an in-progress run.
function addRange(id, from, through) {
  const valid = value => /^\d{4}-\d\d-\d\d$/.test(value) &&
    !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value;
  if (!valid(from) || !valid(through) || from > through || through < today) {
    errors.push('Invalid or elapsed span ' + id + ' ' + from + ' ' + through);
    return;
  }
  const start = new Date((from < today ? today : from).slice(0,7) + '-01T12:00:00Z');
  for (let d = start; d.toISOString().slice(0,10) <= through; d.setUTCMonth(d.getUTCMonth()+1)) {
    const key = d.toISOString().slice(0,7);
    if (!counts.has(key)) counts.set(key,new Set());
    counts.get(key).add(id);
  }
}
const normalize = s => [s.startKey, s.endKey, s.hasStartTime ? s.startsAt : null,
  s.hasEndTime ? s.endsAt : null, s.endsAt, s.timeLabel];
function match(id, href, expected) {
  const card = cards.get(id);
  check(!feedIds.has(id), 'Duplicate feed item ' + id);
  feedIds.add(id);
  if (!card) { errors.push('Feed item missing on homepage ' + id); return; }
  check(card.links.length && card.links.every(link => link === href), 'Destination mismatch ' + id);
  check(isDeepStrictEqual(card.sessions.map(normalize),expected), 'Schedule mismatch ' + id);
  if (expected.length) check(!card.a['data-run-start'] && !card.a['data-run-end'], 'Unscheduled gaps treated as continuous ' + id);
  for (const [from,through,start,end,expiry] of expected) {
    addRange(id,from,through);
    check(expiry > built && (start == null || start < expiry) && (end == null || end === expiry),
      'Expired or invalid session ' + id + ' ' + from);
    const key = [href,from,start].join('|');
    check(!identities.has(key),'Duplicate occurrence ' + key);
    identities.add(key);
  }
  return card;
}
for (const event of feed.events) {
  const rows = event.sessions.map(s => [s.date,s.through,s.start ? Date.parse(s.start) : null,
    s.end ? Date.parse(s.end) : null, Date.parse(s.expiresAt),s.label]);
  const card = match(event.id,new URL(event.url).pathname,rows);
  stats.articleSessions += rows.length;
  if (rows.length || !card) continue;
  stats.ranges++;
  addRange(event.id,event.scheduleStart,event.scheduleEnd);
  check(card.a['data-run-start'] === event.scheduleStart && card.a['data-run-end'] === event.scheduleEnd,
    'Month filter range mismatch ' + event.id);
  const range = dateLabel.formatRange(new Date(event.scheduleStart+'T12:00Z'),
    new Date(event.scheduleEnd+'T12:00Z')).replace(/\s+/g,' ');
  check(card.label.includes(range) && !event.calendar, 'Range label/calendar mismatch ' + event.id);
  check(localDay.format(card.cutoff) === event.scheduleEnd, 'Range cutoff mismatch ' + event.id);
}
for (const row of feed.recurring) {
  const id = 'series-' + row.href.split('#')[1];
  if (!series.has(id)) series.set(id,{href:row.href, name:row.name, rows:[], image:row.image});
  const item = series.get(id);
  check(item.name === row.name && item.href === row.href,'Conflicting series ' + id);
  check(!!row.image && row.image === item.image, 'Inconsistent recurring cover ' + id);
  item.rows.push(normalize(row.session));
  stats.activeRecurringDates++;
}
const guide = new Map([...walk(parse(read('recurring/index.html')))].filter(n => n.tagName === 'li' && attrs(n).id)
  .map(n => [attrs(n).id, [...walk(n)].find(child => child.tagName === 'img')]));
const covers = new Set();
const plans = [...walk(parse(read('planner/index.html')))].find(n => attrs(n).id === 'plan-entries');
const planner = JSON.parse(plans.childNodes[0].value);
for (const [id,{href,rows,image}] of series) {
  const card = match(id,href,rows);
  const img = guide.get(href.split('#')[1]);
  check(!!img && !!card?.image && attrs(img).src === card.image && image === 'https://leescoop.com' + card.image,
    'Guide, app and homepage covers must match for ' + href);
  check(!covers.has(image), 'Recurring series share the same cover ' + image);
  covers.add(image);
  if (img && card?.image) {
    const file = card.image.split('/').pop();
    for (const width of [240, 520, 960]) {
      const variant = 'media/' + file + '.' + width + '.webp';
      check(attrs(img).srcset?.includes('/' + variant + ' ' + width + 'w'), 'Missing variant in guide ' + variant);
      const {info} = await sharp(readFileSync(new URL('../dist/' + variant, import.meta.url)))
        .raw().toBuffer({resolveWithObject:true});
      check(info.width === width && info.height > 0, 'Wrong decoded dimensions ' + variant);
    }
  }
  const saved = planner.filter(entry => entry.slug === id);
  check(saved.length === 1 && saved[0].href === href && saved[0].calendarHref === null &&
    isDeepStrictEqual(saved[0].sessions.map(normalize),rows),'Planner mismatch ' + id);
  check(card?.cutoff === rows.at(-1)[4], 'Series expiry mismatch ' + id);
}
for (const id of cards.keys()) check(feedIds.has(id),'Homepage only ' + id);
const picker = [...walk(home)].find(n => attrs(n).id === 'feed-month');
const options = picker ? [...walk(picker)].filter(n => n.tagName === 'option').map(n => attrs(n).value) : [];
check(isDeepStrictEqual(options, ['', ...[...counts.keys()].sort()]), 'Month selector mismatch: ' + options.join(', '));
console.log(JSON.stringify({generatedAt:feed.generatedAt, allCards:cards.size, articles:feed.events.length,
  recurringSeries:series.size, ...stats, uniquePerMonth:Object.fromEntries([...counts].sort().map(([m,ids]) => [m,ids.size])),
  errors:errors.length, examples:errors.slice(0,20)},null,2));
if (errors.length) process.exitCode = 1;
