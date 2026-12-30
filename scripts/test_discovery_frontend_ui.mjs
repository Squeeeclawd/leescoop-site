// LeeScoop homepage discovery UI regression: event-first filtering plus saved/share/calendar affordances.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { discoveryTestWindow, runDiscovery } from './discovery_test_window.mjs';
import { calendarReminder } from '../src/lib/calendar.ts';
import ts from 'typescript';

const source = fs.readFileSync('src/pages/index.astro', 'utf8');
class Element {
  constructor(attrs = {}) { this.attrs = attrs; this.hidden = false; this.disabled = false; this.value = ''; this.listeners = {}; this.classList = {toggle() {}}; this.count = {textContent: ''}; }
  getAttribute(k) { return this.attrs[k] ?? null; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  querySelector() { return this.count; }
  addEventListener(k, fn) { this.listeners[k] = fn; }
  closest(selector) { if (selector.startsWith('[')) return selector.slice(1,-1) in this.attrs ? this : null; if (selector === '#filter-clear-all' && this.attrs.id === 'filter-clear-all') return this; return null; }
  focus() { this.focused = true; }
}
let now = '2026-09-18T16:00:00-04:00';
class Clock extends Date { constructor(...args) { super(...(args.length ? args : [now])); } static now() { return new Date(now).getTime(); } }
const tile = (attrs) => new Element(attrs);
const tiles = [
  tile({'data-kind':'event','data-category':'Fort Myers','data-date-key':'2026-09-18','data-end-date-key':'2026-09-18','data-active-until':'2026-09-19T03:59:59Z','data-search':'music fort myers','data-free':'true'}),
  tile({'data-kind':'event','data-category':'Cape Coral','data-date-key':'2026-09-19','data-end-date-key':'2026-09-20','data-active-until':'2026-09-21T03:59:59Z','data-search':'market cape'}),
  tile({'data-kind':'news','data-category':'Fort Myers','data-date-key':'2026-09-18','data-end-date-key':'','data-active-until':'','data-search':'brief source linked'}),
];
const dates = ['today','weekend','next14',''].map(x => new Element({'data-filter-date-window':x}));
const kinds = ['event','news'].map(x => new Element({'data-filter-kind':x}));
const ids = Object.fromEntries(['home-filter-input','filter-search-form','filter-clear-all','home-empty-state','feed-result','free-filter','saved-filter'].map(x => [x,new Element({id:x})]));
ids['feed-month'] = new Element({id:'feed-month'});
ids['feed-month'].options = [{value:''}, {value:'2026-09'}, {value:'2026-10'}];
const area = new Element({'data-filter-category':'Cape Coral','data-filter-pill':'Cape Coral'});
const fortMyers = new Element({'data-filter-category':'Fort Myers','data-filter-pill':'Fort Myers'});
const chips = ['category','query'].map(key => new Element({'data-clear-refinement':key}));
const handlers = {};
const document = {hidden:false, dispatchEvent() {}, querySelectorAll(sel) { return ({'.home-tile':tiles,'[data-filter-date-window]':dates,'[data-filter-kind]':kinds,'[data-filter-pill]':[area,fortMyers],'[data-clear-refinement]':chips})[sel] ?? []; }, querySelector(){ return null; }, getElementById(id){ return ids[id]; }, addEventListener(k,f){ handlers[k]=f; }};
const filterWindow = discoveryTestWindow(handlers);
runDiscovery({Event: class {}, document, window: filterWindow, URL, Date: Clock, Intl, HTMLElement: Element, HTMLInputElement: Element, HTMLFormElement: Element, HTMLButtonElement: Element});
const shown = () => tiles.flatMap((t,i)=>t.hidden?[]:[i]);
const click = el => handlers.click({target: el, preventDefault(){}});
assert.deepEqual(shown(), [0,1], 'homepage opens events-first, not a mixed Yahoo-style portal');
assert.equal(ids['feed-result'].textContent, '2 events · Lee County time');
assert.equal(dates[3].attrs['aria-pressed'], 'true', 'all dates is the initial selection');
click(dates[1]);
assert.deepEqual(shown(), [1]);
assert.equal(dates[3].count.textContent, '2', 'all dates count does not inherit weekend');
click(dates[3]);
assert.deepEqual(shown(), [0,1], 'clear only the date restriction');
click(kinds[1]);
click(dates[3]);
assert.deepEqual(shown(), [0,1], 'all dates reopens the event feed from news');
const monthPicker = ids['feed-month'];
monthPicker.value = '2026-10'; monthPicker.listeners.change();
assert.deepEqual(shown(), [], 'an empty month does not return unrelated dates');
assert.equal(filterWindow.location.href, 'https://leescoop.com/?ref=newsletter&when=2026-10');
click(dates[1]);
assert.equal(monthPicker.value, '', 'choosing a date preset clears the selected month');
monthPicker.value = '2026-09'; monthPicker.listeners.change();
assert.deepEqual(shown(), [0,1], 'choosing a month replaces the weekend window');
assert.equal(dates[1].attrs['aria-pressed'], 'false');
click(dates[3]);
click(ids['free-filter']);
assert.deepEqual(shown(), [0], 'free excludes records without explicit free admission');
assert.equal(filterWindow.location.href, 'https://leescoop.com/?ref=newsletter&free=1');
click(ids['filter-clear-all']);
filterWindow.location.href = 'https://leescoop.com/?ref=newsletter&saved=1';
handlers.popstate();
assert.equal(ids['saved-filter'].attrs['aria-pressed'], 'true');
assert.equal(ids['filter-clear-all'].hidden, false, 'Saved alone allows reset');
click(ids['filter-clear-all']);
assert.equal(filterWindow.location.href, 'https://leescoop.com/?ref=newsletter');
click(kinds[1]); assert.deepEqual(shown(), [2], 'news tab shows brief source-linked local updates separately');
click(dates[0]); assert.deepEqual(shown(), [0], 'date chip returns to event discovery and Today');
ids['home-filter-input'].value = 'market'; ids['home-filter-input'].listeners.input(); assert.deepEqual(shown(), [], 'search combines with current Today filter naturally');
click(ids['filter-clear-all']); assert.deepEqual(shown(), [0,1], 'reset returns to event-first discovery');
filterWindow.location.href = 'https://leescoop.com/?when=weekend&q=market&ref=newsletter#browse';
handlers.popstate();
assert.deepEqual(shown(), [1], 'a shared weekend search restores the matching listing');
assert.equal(ids['home-filter-input'].value, 'market');
click(ids['filter-clear-all']);
assert.equal(filterWindow.location.href, 'https://leescoop.com/?ref=newsletter#browse', 'reset removes only owned parameters');
assert.doesNotMatch(source, /id="fort-myers"/, 'towns belong in the area menu');
click(fortMyers);
assert.deepEqual(shown(), [0], 'Fort Myers remains available through the area menu');
assert.equal(new URL(filterWindow.location.href).searchParams.get('area'), 'Fort Myers');
click(chips[0]);
assert.deepEqual(shown(), [0,1], 'removing the area shows the full county');
filterWindow.location.href = 'https://leescoop.com/?area=Fort+Myers#browse';
handlers.popstate();
assert.deepEqual(shown(), [0], 'shared Fort Myers links still work');
assert.equal(chips[0].attrs['aria-label'], 'Remove area filter: Fort Myers');
filterWindow.location.href = 'https://leescoop.com/?area=Cape+Coral&q=market&when=weekend';
handlers.popstate();
assert.equal(chips[0].attrs['aria-label'], 'Remove area filter: Cape Coral');
assert.equal(chips[1].count.textContent, '“market”');
click(chips[0]);
assert.ok(chips[0].hidden && !chips[1].hidden && chips[1].focused);
assert.equal(filterWindow.location.href, 'https://leescoop.com/?q=market&when=weekend');
click(chips[1]);
assert.equal(ids['home-filter-input'].value, '');
assert.deepEqual(shown(), [1], 'removing refinements preserves the weekend filter');
filterWindow.history.replaceState = () => { throw new Error('History API unavailable'); };
click(ids['filter-clear-all']);
assert.deepEqual(shown(), [0,1], 'restricted history permissions do not prevent filtering');
const indexMarkup = source;
const actionsMarkup = fs.readFileSync('src/lib/discoveryActions.ts','utf8');
for (const required of ['id="saved-filter"','data-save={article.slug}','data-share={destination}','/calendar/${article.slug}.ics']) assert.ok(indexMarkup.includes(required), `missing ${required}`);
for (const required of ['openSavedPlans','navigator.share','navigator.clipboard']) assert.ok(actionsMarkup.includes(required), `missing ${required}`);
assert.ok(indexMarkup.includes("parsed.protocol === 'https:' || parsed.protocol === 'http:'"), 'external news destinations must reject unsafe URL schemes');
assert.ok(fs.readFileSync('src/styles/discovery.css','utf8').includes('prefers-reduced-motion'));

class ActionNode {
  constructor(dataset = {}) { this.dataset = dataset; this.attrs = {}; this.textContent = ''; this.hidden = false; this.listeners = {}; this.classList = {toggle: (name, active) => { this[name] = active; }}; }
  getAttribute(name) { return this.attrs[name] ?? null; }
  setAttribute(name, value) { this.attrs[name] = String(value); }
  addEventListener(name, handler) { this.listeners[name] = handler; }
  closest(selector) { return selector === '[data-save]' && this.dataset.save ? this : selector === '[data-share]' && this.dataset.share ? this : null; }
  append() {}
}
const actionButtons = [new ActionNode({save: 'one'}), new ActionNode({save: 'two'})];
const actionCards = [new ActionNode({slug: 'one'}), new ActionNode({slug: 'two'})];
const actionStatus = new ActionNode();
const savedFilter = new ActionNode();
const savedEmpty = new ActionNode();
const savedResult = new ActionNode();
savedResult.textContent = '1 events · Lee County time';
savedResult.setAttribute('data-base-text', savedResult.textContent);
const actionHandlers = {};
const storageHandlers = {};
let stored = JSON.stringify(['one', 42]);
const actionDocument = {
  dispatchEvent(event) { actionHandlers[event.type]?.(event); },
  querySelectorAll(selector) { return selector === '[data-save]' ? actionButtons : selector === '.discovery-card' ? actionCards : []; },
  getElementById(id) { return ({'action-status': actionStatus, 'saved-filter': savedFilter, 'saved-empty': savedEmpty, 'feed-result': savedResult})[id] ?? null; },
  addEventListener(name, handler) { actionHandlers[name] = handler; },
  createElement() { return new ActionNode(); }
};
const uiContext = vm.createContext({
  document: actionDocument,
  window: {addEventListener(name, handler) { storageHandlers[name] = handler; }, dispatchEvent() {}},
  localStorage: {getItem() { return stored; }, setItem(_key, value) { stored = value; }},
  navigator: {}, location: {origin: 'https://leescoop.com'}, Element: ActionNode, Event, URL, Set, JSON
});
function loadUiModule(source, imports = {}) {
  const compiled = ts.transpileModule(source, {compilerOptions: {target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS}}).outputText;
  const run = vm.runInContext(`(function (exports, require) { ${compiled} })`, uiContext);
  const exports = {};
  run(exports, name => imports[name]);
  return exports;
}
const showtimes = loadUiModule(fs.readFileSync('src/lib/showtimes.ts', 'utf8'));
const savedPlans = loadUiModule(fs.readFileSync('src/lib/savedPlans.ts', 'utf8'), {'./showtimes.ts': showtimes});
loadUiModule(actionsMarkup, {'./savedPlans': savedPlans, './showtimes': showtimes});
assert.equal(actionButtons[0].attrs['aria-pressed'], 'true', 'valid saved slugs restore without login');
assert.equal(actionButtons[1].attrs['aria-pressed'], 'false', 'non-string storage entries are ignored');
await actionHandlers.click({target: actionButtons[1]});
assert.deepEqual(JSON.parse(stored), ['one', 'two'], 'save changes persist locally');
actionCards[1].hidden = true;
savedFilter.listeners.click({currentTarget: savedFilter});
assert.equal(actionCards[0]['not-saved'], false);
assert.equal(actionCards[1]['not-saved'], false);
assert.equal(savedResult.textContent, '1 saved item · this browser', 'Saved count must reflect active filters');
savedFilter.listeners.click({currentTarget: savedFilter});
assert.equal(savedResult.textContent, '1 events · Lee County time', 'leaving Saved restores the active-filter count');
actionButtons[1].dataset.show = '1799368200000';
actionHandlers['leescoop:show-changed']();
assert.equal(actionButtons[1].textContent, 'Update save');
await actionHandlers.click({target: actionButtons[1]});
assert.deepEqual(JSON.parse(stored), ['one', 'two?show=1799368200000']);
assert.equal(actionCards[1].dataset.savedShow, '1799368200000');
assert.equal(actionButtons[1].attrs['aria-pressed'], 'true');
stored = '[]'; storageHandlers.storage({key: 'leescoop:saved:v1'});
savedFilter.listeners.click({currentTarget: savedFilter});
assert.equal(savedEmpty.hidden, false, 'matching cards exist but none are saved');
actionCards[0].hidden = true;
actionHandlers['leescoop:filtered']();
assert.equal(savedEmpty.hidden, true, 'no base matches: use the ordinary empty state only');
stored = '{'; storageHandlers.storage({key: 'leescoop:saved:v1'});
assert.match(actionStatus.textContent, /storage unavailable/i, 'corrupt or unavailable storage fails softly');

const invitation = new ActionNode({
  share:'https://leescoop.com/market/', title:'River market', invite:'Centennial Park', when:'Sat, Dec 19 · 9 a.m.'
});
let shared, copied;
uiContext.navigator.share = async payload => { shared = payload; };
uiContext.navigator.clipboard = {writeText: async message => { copied = message; }};
await actionHandlers.click({target: invitation});
assert.equal(shared.text, 'Want to go together?\nRiver market\nSat, Dec 19 · 9 a.m.\nCentennial Park');
assert.equal(shared.url, invitation.dataset.share);
uiContext.navigator.share = async () => { throw {name:'AbortError'}; };
await actionHandlers.click({target: invitation});
assert.equal(copied, undefined, 'cancel should leave the clipboard untouched');
uiContext.navigator.share = undefined;
invitation.dataset.when = 'Sun, Dec 20 · 10 a.m.';
await actionHandlers.click({target: invitation});
assert.equal(copied, 'Want to go together?\nRiver market\nSun, Dec 20 · 10 a.m.\nCentennial Park\nhttps://leescoop.com/market/');
assert.match(actionStatus.textContent, /Invite copied/);
await actionHandlers.click({target: new ActionNode({share:'/news/'})});
assert.equal(copied, 'https://leescoop.com/news/', 'plain link sharing is unchanged');
uiContext.navigator.clipboard = {writeText: async () => { throw new Error('Not permitted'); }};
uiContext.HTMLTextAreaElement = ActionNode;
let manual;
actionStatus.append = input => { manual = input; };
ActionNode.prototype.focus = ActionNode.prototype.select = () => {};
await actionHandlers.click({target: invitation});
assert.equal(manual.value, shared.text.replace('Sat, Dec 19 · 9 a.m.', invitation.dataset.when) + '\n' + shared.url);
assert.ok(manual.readOnly);
assert.doesNotMatch(actionStatus.textContent, /copied/);

const reminder = calendarReminder('sample/event', 'Café, Music; Night\\Fun\rATTENDEE:bad', '2026-09-18', '2026-09-20', 'Hall, A; East\\Wing\nDesk', 'https://example.com/\r\nATTENDEE:bad', new Date('2026-09-18T18:49:00Z'));
assert.ok(reminder, 'valid date ranges must produce a reminder');
assert.ok(reminder.endsWith('\r\n'), 'ICS must end with CRLF');
assert.ok(reminder.includes('DTSTAMP:20260918T184900Z\r\n'));
assert.ok(reminder.includes('DTSTART;VALUE=DATE:20260918\r\nDTEND;VALUE=DATE:20260921\r\n'), 'all-day DTEND must be exclusive');
assert.ok(reminder.includes('SUMMARY:Café\\, Music\\; Night\\\\Fun\\nATTENDEE:bad\r\n'));
assert.ok(reminder.includes('LOCATION:Hall\\, A\\; East\\\\Wing\\nDesk\r\n'));
assert.ok(reminder.includes('URL:https://leescoop.com/sample%2Fevent/\r\n'), 'control-bearing calendar URLs must fall back to LeeScoop');
assert.ok(reminder.includes('UID:sample-event@leescoop.com\r\n'), 'calendar UID must be header-safe');
assert.ok(reminder.split('\r\n').every(line => Buffer.byteLength(line) <= 75), 'folded ICS lines must fit RFC 5545 octet limits');
assert.ok(!/(^|[^\r])\n/.test(reminder), 'ICS must not contain bare LF line endings');
assert.equal(calendarReminder('sample', 'Title', 'not-a-date', '2026-09-20', '', 'https://leescoop.com/', new Date()), undefined);
assert.equal(calendarReminder('sample', 'Title', '2026-09-21', '2026-09-20', '', 'https://leescoop.com/', new Date()), undefined);
assert.equal(calendarReminder('sample', 'Title', '2026-02-30', '2026-03-01', '', 'https://leescoop.com/', new Date()), undefined);
assert.equal(calendarReminder('sample', 'Title', '2026-09-18', '2026-09-20', '', 'https://leescoop.com/', new Date('invalid')), undefined);
console.log('PASS: discovery UI opens events-first, keeps Saved counts aligned, and includes resilient safe RFC-shaped calendar downloads');
