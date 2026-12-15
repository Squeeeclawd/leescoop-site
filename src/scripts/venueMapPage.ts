import { sessionDateText, sessionInWindow, type EventSessionData } from '@/lib/eventSessions';
import { areaGroup, areaId } from '@/lib/areaAtlas';
import type { MapVenue, openStreetMap } from './venueStreetMap';

const root = document.querySelector<HTMLElement>('.venue-map')!;
const venues: Map<string, MapVenue> = new Map((JSON.parse(root.dataset.venues!) as MapVenue[]).map(v => [v.id, v]));
const form = root.querySelector<HTMLFormElement>('.venue-filters')!;
const town = form.querySelector<HTMLSelectElement>('[name="area"]')!;
const month = form.querySelector<HTMLSelectElement>('[name="month"]')!;
const day = form.querySelector<HTMLInputElement>('[name="day"]')!;
const free = form.querySelector<HTMLInputElement>('[name="free"]')!;
const list = root.querySelector<HTMLElement>('#event-list')!;
const rows = Array.from(list.querySelectorAll<HTMLElement>('[data-event]'));
const sessions = new Map(rows.map(row => [row, JSON.parse(row.dataset.sessions!) as EventSessionData[]]));
const place = list.querySelector<HTMLElement>('.selected-place')!;
const frame = root.querySelector<HTMLElement>('.street-frame')!;
const status = frame.querySelector<HTMLElement>('.street-status')!;
let selected = '';
let nextExpiry = Infinity;
let drawPins: ReturnType<typeof openStreetMap> | undefined;

function restore() {
  const url = new URL(location.href);
  const legacyArea = Array.from(town.options).find(o => '#area-' + areaId(o.value) === url.hash);
  town.value = legacyArea?.value || url.searchParams.get('area') || '';
  month.value = url.searchParams.get('month') || '';
  day.value = url.searchParams.get('day') || '';
  if (day.value && day.value.slice(0, 7) !== month.value) month.value = '';
  free.checked = url.searchParams.get('free') === '1';
  selected = url.searchParams.get('venue') || '';
}

function updateUrl() {
  const url = new URL(location.href);
  if (url.hash.startsWith('#area-')) url.hash = '';
  const filters = { area: town.value, month: month.value, day: day.value, free: free.checked ? '1' : '', venue: selected };
  for (const [name, value] of Object.entries(filters)) {
    if (value) url.searchParams.set(name, value);
    else url.searchParams.delete(name);
  }
  history.replaceState(history.state, '', url);
}

function render(fit = true) {
  const now = Date.now();
  const counts = new Map<string, number>();
  let matches = 0;
  let unpinned = 0;
  nextExpiry = Infinity;
  const from = day.value || (month.value && month.value + '-01');
  const through = day.value || (month.value && month.value + '-31');
  const starts = new Map<HTMLElement, number>();
  const matching = rows.filter(row => {
    const data = row.dataset;
    const cutoff = Number(data.until);
    if (cutoff && cutoff <= now) return false;
    if (cutoff) nextExpiry = Math.min(nextExpiry, cutoff);
    const next = sessionInWindow(sessions.get(row)!, from, through, now);
    if (from && !next) return false;
    if (next) {
      nextExpiry = Math.min(nextExpiry, next.endsAt);
      starts.set(row, next.startsAt);
      row.querySelector('.venue-when')!.textContent = [sessionDateText(next), next.timeLabel].filter(Boolean).join(' · ');
    }
    return (!town.value || data.town === town.value || areaGroup(data.town || '') === town.value)
      && (!free.checked || data.free === 'true');
  });
  const ordered = [...matching].sort((a, b) => (starts.get(a) ?? Infinity) - (starts.get(b) ?? Infinity));
  const cards = list.querySelector('.venue-cards')!;
  if (ordered.some((row, index) => cards.children[index] !== row)) cards.prepend(...ordered);
  for (const row of matching) {
    const id = row.dataset.venue;
    if (id && venues.has(id)) counts.set(id, (counts.get(id) || 0) + 1);
    else unpinned++;
  }
  if (!counts.has(selected)) selected = '';
  const shown = new Set(matching.filter(row => !selected || row.dataset.venue === selected));
  for (const row of rows) row.hidden = !shown.has(row);
  matches = new Set(Array.from(shown, row => row.dataset.event)).size;
  const venue = venues.get(selected);
  place.hidden = !venue;
  if (venue) {
    place.querySelector('h3')!.textContent = venue.name;
    place.querySelector('p')!.textContent = venue.address;
    place.querySelector('a')!.href = venue.directions;
  }
  const total = matches + (matches === 1 ? ' listing' : ' listings');
  list.querySelector('.venue-summary')!.textContent = venue
    ? total + ' at ' + venue.name
    : total + ' · ' + counts.size + (counts.size === 1 ? ' pinned venue' : ' pinned venues') + (unpinned ? ' · ' + unpinned + ' not pinned' : '');
  list.querySelector<HTMLElement>('.venue-empty')!.hidden = matches > 0;
  drawPins?.(counts, selected, fit);
}

function choose(id: string) {
  selected = id;
  render(false);
  updateUrl();
  list.focus({ preventScroll: true });
  list.scrollIntoView({ block: 'nearest' });
}

async function start() {
  if (new URL(location.href).searchParams.get('view') === '3d') {
    location.replace('/map/communities/' + location.search + location.hash);
    return;
  }
  restore();
  form.hidden = false;
  form.addEventListener('change', event => {
    if (event.target === month) day.value = '';
    if (event.target === day && day.value) month.value = day.value.slice(0, 7);
    selected = '';
    render();
    updateUrl();
  });
  form.addEventListener('reset', () => requestAnimationFrame(() => { selected = ''; render(); updateUrl(); }));
  place.querySelector('button')!.addEventListener('click', () => choose(''));
  window.addEventListener('popstate', () => { restore(); render(); });
  const refresh = () => { if (Date.now() >= nextExpiry) render(false); };
  window.addEventListener('pageshow', refresh);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  window.setInterval(refresh, 60_000);
  render();
  frame.hidden = false;
  try {
    const { openStreetMap } = await import('./venueStreetMap');
    drawPins = openStreetMap(frame.querySelector<HTMLElement>('#street-map')!, venues, choose, () => {
      status.textContent = 'Some map tiles could not load. Event addresses and directions are available in the list.';
      status.hidden = false;
    });
    render();
  } catch {
    frame.querySelector<HTMLElement>('#street-map')!.hidden = true;
    frame.querySelector<HTMLElement>('.street-caption')!.hidden = true;
    status.textContent = 'The street map could not load. Browse the event list for addresses and directions.';
    status.hidden = false;
  }
}

void start();
