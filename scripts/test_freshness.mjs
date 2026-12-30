import assert from 'node:assert/strict';
import { currentFeed, datedPath, freshResponse, pageDates } from '../functions/_lib/freshness.js';
import { onRequest } from '../functions/_middleware.js';
import { weekPicks } from '../src/lib/weekPicks.ts';
import { localSession, serializeSession } from '../src/lib/content.ts';

const slot = (date, start = '19:00', end = '20:00') => serializeSession(localSession({date, start, end}));
const old = slot('2026-12-30');
const current = slot('2026-12-31');
const weekend = slot('2027-01-02');
const at = new Date('2026-12-31T05:00:00.000Z');
const iso = ms => new Date(ms).toISOString();
const feedSlot = row => ({date:row.startKey, expiresAt:iso(row.endsAt)});
const feed = {
  version:1, generatedAt:'2026-12-30T08:00:00.000Z', coverage:'all-dates',
  events:[
    {id:'past',sessions:[feedSlot(old)]},
    {id:'show',sessions:[feedSlot(old), feedSlot(current), feedSlot(weekend)], calendar:'/calendar/show.ics'},
    {id:'season',sessions:[],scheduleStart:'2026-10-31',scheduleEnd:'2026-12-31'},
    {id:'ended-season',sessions:[],scheduleEnd:'2026-12-30'}
  ],
  recurring:[{session:old}, {session:current}]
};
const updated = currentFeed(feed, at);
assert.equal(updated.generatedAt, feed.generatedAt);
assert.equal(updated.asOf, at.toISOString());
assert.deepEqual(updated.events.map(e=>e.id), ['show','season']);
assert.deepEqual(updated.events[0].sessions, [feedSlot(current),feedSlot(weekend)]);
assert.equal(updated.events[0].calendar, '/calendar/show.ics');
assert.equal(updated.events[1].sessions.length, 0);
assert.deepEqual(updated.recurring, [{session:current}]);
assert.equal(feed.events[1].sessions.length, 3);
assert.equal(currentFeed(feed,new Date(current.endsAt)).recurring.length, 0);
assert.deepEqual(currentFeed(feed,new Date('2027-01-01T05:00Z')).events.map(e=>e.id), ['show']);
assert.equal(currentFeed(feed,new Date('2027-01-09T05:00Z')).events.length, 0);

// A spring daylight-saving Sunday ends at 04:00 UTC. A fall Sunday ends at 05:00.
for (const [last, midnight] of [['2027-03-14','2027-03-15T04:00Z'],['2027-11-07','2027-11-08T05:00Z']]) {
  const range = {events:[{sessions:[],scheduleEnd:last}],recurring:[]};
  assert.equal(currentFeed(range,new Date(Date.parse(midnight)-1)).events.length, 1);
  assert.equal(currentFeed(range,new Date(midnight)).events.length, 0);
}

// Exercise streaming handler order and the exact Cloudflare element operations
// without requiring the production service or a new test dependency.
class Writer {
  handlers = new Map();
  on(selector, handler) { this.handlers.set(selector, handler); return this; }
  visit(selector, attrs = {}) {
    const el = {
      attrs, getAttribute:key => attrs[key] ?? null, hasAttribute:key => key in attrs,
      setAttribute(key,value) { attrs[key] = value; }, removeAttribute(key) { delete attrs[key]; },
      setInnerContent(value) { this.text = value; }, remove() { this.removed = true; },
      onEndTag(handler) { this.end = handler; }
    };
    this.handlers.get(selector).element(el);
    return el;
  }
}
const dates = (path,now = at,picks) => pageDates(new Writer(),path,now,picks);
const card = rows => ({'data-kind':'event','data-sessions':JSON.stringify(rows).replaceAll('"','&quot;')});
const today = dates('/today/');
assert.equal(today.visit('#feed-day').attrs.min, '2026-12-31');
assert.equal(today.visit('article.home-tile',{'data-kind':'news','data-active-until':at.toISOString()}).removed,true);
assert.equal(today.visit('article.home-tile',{'data-kind':'news','data-active-until':iso(+at+1)}).removed,undefined);
assert.equal(today.visit('article.home-tile',card([weekend])).hasAttribute('hidden'),true);
assert.equal(today.visit('article.home-tile',{...card([old,current]),hidden:''}).hasAttribute('hidden'),false);
const label = today.visit('[data-session-label]');
assert.equal(label.attrs.datetime, '2026-12-31');
assert.match(label.text,/Dec 31, 2026 · 7:00 PM/);
assert.equal(today.visit('#home-empty-state').hasAttribute('hidden'),true);
const all = dates('/');
assert.equal(all.visit('article.home-tile', card([weekend])).hasAttribute('hidden'),false);
assert.equal(all.visit('article.home-tile', card([])).hasAttribute('hidden'),false);
const article = dates('/old-alert/');
assert.equal(article.visit('aside.ended-note',{'data-last-day':'2026-12-30',hidden:''}).hasAttribute('hidden'),false);
assert.equal(article.visit('aside.ended-note',{'data-last-day':'2026-12-31'}).hasAttribute('hidden'),true);
assert.equal(article.visit('aside.ended-note',{'data-end-time':String(+at)}).hasAttribute('hidden'),false);
assert.equal(article.visit('aside.ended-note',{'data-closed':'sold-out'}).hasAttribute('hidden'),false);
const archive = dates('/category/fort-myers/');
const grid = archive.visit('.card-grid');
assert.equal(archive.visit('article.article-card',{'data-active-until':at.toISOString()}).removed,true);
let empty;
grid.end({before: value => {empty = value;}});
assert.match(empty,/Browse upcoming events/);
const guide = dates('/recurring/');
assert.equal(guide.visit('.series-list [data-dates]',{'data-through':'2026-12','data-dates':JSON.stringify([old,weekend])}).hasAttribute('hidden'),false);
assert.match(guide.visit('.series-list .next-date').text,/Jan 2, 2027/);
const saturday = dates('/community-highlights/');
assert.equal(saturday.visit('article.weekend-pick',card([current])).hasAttribute('hidden'),true);
assert.equal(saturday.visit('article.weekend-pick',card([old,weekend])).hasAttribute('hidden'),false);
assert.match(saturday.visit('[data-pick-when]').text,/Sat, Jan 2/);
assert.equal(saturday.visit('.weekend-empty').hasAttribute('hidden'),true);
const picks = weekPicks([{slug:'show',href:'/show/',venue:'Theater',town:'Fort Myers',sessions:[old,weekend]}],at);
const weekly = dates('/this-week/',at,picks);
assert.equal(weekly.visit('[data-week-candidate]',{id:'listing-show',hidden:''}).hasAttribute('hidden'),false);
assert.equal(weekly.visit('[data-week-candidate] [data-story]').attrs.href, '/show/?show='+weekend.startsAt);
assert.equal(weekly.visit('[data-week-candidate]',{id:'listing-expired'}).hasAttribute('hidden'),true);

const route = '/data/v1/events.json';
const response = await freshResponse(Response.json(feed,{headers:{etag:'older','content-length':'111','x-test':'keep'}}),route,at);
assert.deepEqual(await response.json(), updated);
assert.equal(response.headers.get('cache-control'),'no-store');
assert.equal(response.headers.get('etag'),null);
assert.equal(response.headers.get('content-length'),null);
assert.equal(response.headers.get('x-test'),'keep');
assert.equal(datedPath('/tag/outdoors/'),true);
for (const path of ['/archive/','/archive/2026-12/','/covers/test.png','/api/comments','/calendar/sample.ics','/planner/']) {
  assert.equal(datedPath(path),false);
}
const unchanged = new Response('untouched');
const call = (path,method='GET') => onRequest({request:new Request('https://leescoop.com'+path,{method}),next:async()=>unchanged});
assert.equal(await call('/api/comments','POST'),unchanged);
assert.equal(await call('/api/comments'),unchanged);
assert.equal(await call('/today/','HEAD'),unchanged);
const moved = await call('/articles/test-post/?show=1');
assert.equal(moved.status,301);
assert.equal(moved.headers.get('location'),'https://leescoop.com/test-post/?show=1');
console.log('Request-time feed, discovery, notices, collections, local midnight, DST and redirect checks passed.');
