import assert from 'node:assert/strict';
import { makePlannerEntry, groupSavedPlans } from '../src/lib/planner.ts';
import { groupLink, groupSelection, sendToGroup } from '../src/lib/groupPlans.ts';
import { recurringPlannerEntries } from '../src/lib/recurringPlanner.ts';
import { recurringSeries } from '../src/lib/recurring.ts';
import { openSavedPlans, SAVED_PLANS_KEY } from '../src/lib/savedPlans.ts';

const now = new Date('2026-12-30T15:20:00Z');
const catalog = ['music', 'skating', 'film', 'a-private-save'].map(slug =>
  makePlannerEntry({slug, data: {
    title: slug, contentKind: 'event', city: 'Fort Myers', venue: 'Theater',
    cost: '$20', address: '123 Main Street, Fort Myers, FL', coverImage: '/covers/movie.png',
    eventDate: new Date('2027-01-07T18:00:00Z'),
    eventSessions: [{date:'2027-01-07',start:'13:00',end:'15:00'}, {date:'2027-01-07',start:'19:30',end:'21:00'}]
  }}, now)
);
const [music, skate] = catalog;
const [matinee, evening] = music.sessions;
const shows = new Map([['music', evening.startsAt]]);
const saved = groupSavedPlans(catalog, ['music','skating','a-private-save'], now, shows).upcoming;
const pair = saved.filter(e => e.slug !== 'a-private-save');
const origin = 'https://leescoop.com';
const link = new URL(groupLink(pair, origin));
assert.equal(link.pathname,'/whos-in/');
assert.equal(link.origin,origin);
assert.equal(link.search,'');
assert.doesNotMatch(link.href, /private-save|Theater|Main|covers/);
assert.equal(groupLink([music],origin), null);
assert.equal(groupLink(catalog,origin), null);
assert.equal(groupLink([music,music], origin), null);
assert.equal(groupLink([{slug:'../escape',startsAt:evening.startsAt},skate],origin), null);
assert.equal(groupSelection('#plans=javascript:alert(1),' + skate.slug + '.' + skate.startsAt, catalog, +now), null);
assert.equal(groupSelection('#plans=' + 'x'.repeat(700),catalog,+now), null);
assert.equal(groupSelection(link.hash + ',' + link.hash.split(',')[1],catalog,+now), null);
assert.equal(groupSelection('#not-an-invite',catalog,+now), null);
const result = groupSelection(link.hash, catalog, +now);
assert.equal(result.options.length, 2);
assert.equal(result.unavailable, 0);
const pinned = result.options.find(e => e.slug === music.slug);
assert.equal(pinned.href,'/music/?show=' + evening.startsAt);
assert.equal(pinned.calendarHref,'/calendar/music/' + evening.startsAt + '.ics');
assert.equal(pinned.startsAt,evening.startsAt);
assert.equal(pinned.schedule,'7:30 PM – 9:00 PM');
assert.equal(pinned.cost,'$20');
assert.equal(pinned.coverImage,'/covers/movie.png');
assert.match(pinned.mapHref,/123\+Main/);
const stale = groupSelection(link.hash, catalog, matinee.endsAt);
assert.deepEqual(stale.options.map(x=>x.slug),['music']);
assert.equal(stale.unavailable,1);
assert.equal(groupSelection(link.hash,catalog,evening.endsAt).options.length,0);
assert.equal(groupSelection(link.hash.replace(String(evening.startsAt),String(evening.startsAt+1)),catalog,+now).unavailable,1);
assert.equal(groupSelection(link.hash,[music,{...skate,kind:'news'}],+now).unavailable,1);
assert.equal(groupSelection(link.hash,[music,{...skate,unavailable:'Cancelled'}],+now).unavailable,1);
const series = recurringPlannerEntries(recurringSeries(now))[0];
const pick3 = groupSelection(new URL(groupLink([...pair,series],origin)).hash,[...catalog,series],+now);
assert.equal(pick3.options.length,3);
assert.equal(pick3.options[2].href,series.href);
assert.equal(pick3.options[2].calendarHref,null);
assert.equal(groupSelection(new URL(groupLink([music,series],origin)).hash,[...catalog,series],series.sessions[0].endsAt)
  .options.some(e=>e.slug===series.slug),false);
let stored='["my-own-save"]';
globalThis.window=new EventTarget();
Object.defineProperty(globalThis,'localStorage',{value:{
  getItem(key){assert.equal(key,SAVED_PLANS_KEY);return stored},
  setItem(key,value){assert.equal(key,SAVED_PLANS_KEY);stored=value}
}});
const recipient=openSavedPlans();
groupSelection(link.hash,catalog,+now);
assert.deepEqual(recipient.slugs(),['my-own-save']);
recipient.add(pinned.slug,pinned.startsAt);
assert.deepEqual(recipient.slugs(),['my-own-save','music']);
assert.equal(groupSavedPlans(catalog, recipient.slugs(),now,recipient.shows()).upcoming[0].startsAt,evening.startsAt);
let shared, clipboard;
Object.defineProperty(globalThis,'navigator',{value:{
  share:async payload=>{shared=payload},clipboard:{writeText:async text=>{clipboard=text}}
}});
const status={replaceChildren(){this.textContent=''}};
await sendToGroup('Vote','My vote is music',origin+pinned.href,status);
assert.equal(shared.url,origin+pinned.href);
assert.equal(clipboard,undefined);
await sendToGroup('Copy','Ignore',link.href,status,true);
assert.equal(clipboard,link.href);
navigator.share=async()=>{throw new DOMException('Cancelled','AbortError')};
await sendToGroup('Vote','Cancelled','https://leescoop.com/',status);
assert.equal(clipboard,link.href);
navigator.share=undefined;
await sendToGroup('Vote','My vote is music',origin+pinned.href,status);
assert.equal(clipboard,'My vote is music\n'+origin+pinned.href);
console.log('Group plans passed: explicit selection, exact dates, privacy, stale options, personal saves, share and vote fallback.');
