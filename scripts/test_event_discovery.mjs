// Executes the actual homepage browser module with a deterministic DOM and clock.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { discoveryTestWindow, runDiscovery } from './discovery_test_window.mjs';
class Element {
  constructor(attrs = {}) { this.attrs = attrs; this.hidden = false; this.disabled = false; this.value = ''; this.listeners = {}; this.classList = {toggle() {}}; this.count = {textContent: ''}; }
  getAttribute(key) { return this.attrs[key] ?? null; }
  setAttribute(key, value) { this.attrs[key] = value; }
  querySelector() { return this.count; }
  addEventListener(key, fn) { this.listeners[key] = fn; }
  closest(selector) { return selector.startsWith('[') && selector.slice(1,-1) in this.attrs ? this : selector === '#filter-clear-all' && this.attrs.id === 'filter-clear-all' ? this : null; }
  focus() {}
}
let now = '2026-09-10T20:00:00Z';
class Clock extends Date { constructor(...args) { super(...(args.length ? args : [now])); } static now() { return new Date(now).getTime(); } }
const tile = (start, end, cutoff, kind = 'event') => new Element({'data-kind': kind, 'data-date-key': start, 'data-end-date-key': end, 'data-active-until': cutoff, 'data-category': 'Fort Myers', 'data-search': 'music'});
const tiles = [
 tile('2026-09-10','2026-09-10','2026-09-11T03:59:59Z'),
 tile('2026-09-09','2026-09-10','2026-09-10T21:00:00Z'),
 tile('2026-09-12','2026-09-13','2026-09-14T03:59:59Z'),
 tile('2026-09-23','2026-09-23','2026-09-24T03:59:59Z'),
 tile('2026-09-24','2026-09-24','2026-09-25T03:59:59Z'),
 tile('2026-09-10','2026-09-10','2026-09-10T19:00:00Z'),
 tile('2026-09-10','','','news')
];
const dates = ['today','weekend','next14'].map(x => new Element({'data-filter-date-window':x}));
const kinds = ['event','news'].map(x => new Element({'data-filter-kind':x}));
const ids = Object.fromEntries(['home-filter-input','filter-search-form','filter-clear-all','home-empty-state'].map(x => [x,new Element({id:x})]));
const handlers = {};
let refresh;
const document = {hidden:false, dispatchEvent() {}, querySelectorAll(s) { return ({'.home-tile':tiles,'[data-filter-date-window]':dates,'[data-filter-kind]':kinds})[s] ?? []; }, querySelector() {return null;}, getElementById(s) {return ids[s];}, addEventListener(k,f) {handlers[k]=f;} };
runDiscovery({Event: class {}, document,window:discoveryTestWindow(handlers, f => {refresh=f;}),URL,Date:Clock,Intl,HTMLElement:Element,HTMLInputElement:Element,HTMLFormElement:Element,HTMLButtonElement:Element});
const click = e => handlers.click({target:e,preventDefault(){}});
const shown = () => tiles.flatMap((t,i)=>t.hidden?[]:[i]);
assert.deepEqual(shown(),[0,1,2,3,4]);
assert.deepEqual(dates.map(x=>x.count.textContent),['2','1','4']);
assert.equal(ids['filter-clear-all'].hidden,true);
click(dates[0]); assert.deepEqual(shown(),[0,1]);
click(dates[1]); assert.deepEqual(shown(),[2]);
click(dates[2]); assert.deepEqual(shown(),[0,1,2,3]);
click(kinds[1]); assert.deepEqual(shown(),[6]); assert.equal(dates[2].attrs['aria-pressed'],'false');
click(dates[0]); assert.deepEqual(shown(),[0,1]);
now='2026-09-10T21:00:00.001Z'; refresh(); assert.deepEqual(shown(),[0]);
ids['home-filter-input'].value='nothing'; ids['home-filter-input'].listeners.input(); assert.deepEqual(shown(),[]); assert.equal(ids['home-empty-state'].hidden,false);
click(ids['filter-clear-all']); assert.deepEqual(shown(),[0,2,3,4]);
now='2026-09-13T16:00:00Z'; click(dates[1]); assert.deepEqual(shown(),[2]);
now='2026-09-14T04:00:00Z'; refresh(); assert.deepEqual(shown(),[]);
const css = fs.readFileSync('src/styles/global.css','utf8');
for (const selector of ['.home-tile[hidden]','[data-expirable-feature][hidden]','[data-filter-category][hidden]','#filter-clear-all[hidden]','#home-empty-state[hidden]']) assert.ok(css.includes(selector));
console.log('PASS: actual feed filtering, counts, news switch, expiry refresh, Sunday, midnight, search/reset and hidden CSS');
const {compareSessions, dateWindowsAt} = await import('../src/lib/discoveryWindows.ts');
const range = (clock, key) => JSON.stringify(dateWindowsAt(new Date(clock))[key]);
assert.equal(range('2026-09-11T02:00:00Z','today'), JSON.stringify({start:'2026-09-10',end:'2026-09-10'}));
assert.equal(range('2026-09-13T16:00:00Z','weekend'), JSON.stringify({start:'2026-09-12',end:'2026-09-13'}));
assert.equal(range('2026-09-14T04:00:00Z','weekend'), JSON.stringify({start:'2026-09-19',end:'2026-09-20'}));
assert.equal(range('2026-03-07T17:00:00Z','next14'), JSON.stringify({start:'2026-03-07',end:'2026-03-20'}));
assert.equal(range('2026-10-31T16:00:00Z','next14'), JSON.stringify({start:'2026-10-31',end:'2026-11-13'}));
assert.equal(range('2026-12-31T17:00:00Z','next14'), JSON.stringify({start:'2026-12-31',end:'2027-01-13'}));
console.log('PASS: 6 civil window boundary assertions including DST and year rollover');

// Verify date-specific choices rather than treating a season as a daily show.
const {localSession, serializeSession} = await import('../src/lib/content.ts');
const {weekendPick, pickCount} = await import('../src/lib/weekendPicks.ts');
const clock = new Date('2026-12-15T10:00:00-05:00');
const wk = dateWindowsAt(clock).weekend;
const nights = ['2026-12-13', '2026-12-18', '2026-12-19', '2026-12-20', '2026-12-26']
  .map(date => serializeSession(localSession({date, start: '18:00', end: '21:00'})));
assert.deepEqual(wk, {start: '2026-12-19', end: '2026-12-20'});
const both = weekendPick(nights, wk, 'all', +clock);
assert.match(both.label, /Sat, Dec 19 & Sun, Dec 20/);
assert.doesNotMatch(both.label, /Dec 18|Dec 26/);
assert.doesNotMatch(weekendPick(nights, wk, 'sat', +clock).label, /Sun/);
assert.doesNotMatch(weekendPick(nights, wk, 'sun', +clock).label, /Sat/);
assert.equal(weekendPick(nights, wk, 'sat', Date.parse('2026-12-19T21:00:00-05:00')), undefined);
assert.equal(weekendPick(nights, wk, 'all', Date.parse('2026-12-20T21:00:00-05:00')), undefined);
assert.equal(weekendPick([serializeSession(localSession({date: wk.start}))], wk, 'all', +clock), undefined);
assert.equal(weekendPick([nights[0], nights[4]], wk, 'all', +clock), undefined);
assert.equal(pickCount(0, 'sun', true), '0 picks · Sunday · Free admission');
assert.equal(pickCount(1, 'sat', false), '1 pick · Saturday');
const thisAfternoon = serializeSession(localSession({date: '2026-12-15', start: '14:00', end: '15:00'}));
const oldRange = {...nights[0], endKey: '2026-12-31', hasStartTime: false};
const unconfirmedEnd = serializeSession(localSession({date: '2026-12-15', start: '09:00'}));
assert.ok(compareSessions(thisAfternoon, oldRange, '2026-12-15', +clock) < 0, 'timed outings outrank ongoing, untimed runs');
assert.ok(compareSessions(thisAfternoon, unconfirmedEnd, '2026-12-15', +clock) < 0, 'a future start outranks a passed start without confirmed end');
assert.ok(compareSessions(oldRange, nights[1], '2026-12-15', +clock) < 0, 'today’s untimed events still appear before future days');
console.log('PASS: weekend picks exclude dark dates, date-only events, and expired performances');
