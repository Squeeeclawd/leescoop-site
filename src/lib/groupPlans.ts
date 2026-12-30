import { sessionDateText } from './eventSessions.ts';
import { showPath, showCalendar } from './showtimes.ts';
import type { PlannerEntry } from './planner.ts';

type Choice = Pick<PlannerEntry, 'slug' | 'startsAt'>;
const token = /^([a-z0-9][a-z0-9-]{0,199})\.([1-9]\d{12})$/;
const prefix = '#plans=';

// Only public identifiers and exact starts belong in a shared link.
// Use the fragment so the selection isn't included in server or referral URLs.
export function groupLink(choices: readonly Choice[], origin: string) {
  const items = choices.map(c => c.slug + '.' + c.startsAt);
  if (items.length < 2 || items.length > 3 || !items.every(item => token.test(item))
      || new Set(choices.map(c => c.slug)).size !== items.length) return null;
  return new URL('/whos-in/' + prefix + items.join(','), origin).href;
}

export function groupSelection(hash: string, entries: readonly PlannerEntry[], now = Date.now()) {
  if (!hash.startsWith(prefix) || hash.length > 660) return null;
  const ids = hash.slice(prefix.length).split(',');
  if (ids.length < 2 || ids.length > 3) return null;
  const seen = new Set<string>();
  const options: PlannerEntry[] = [];
  for (const id of ids) {
    const match = token.exec(id);
    if (!match || seen.has(match[1])) return null;
    const [, slug, value] = match;
    seen.add(slug);
    const startsAt = Number(value);
    // Resolve everything else against the current public catalog. Don't silently
    // substitute the next performance if a shared show has ended or moved.
    const entry = entries.find(e => e.slug === slug && e.kind === 'event');
    if (!entry || entry.unavailable || entry.endsAt === null || entry.endsAt <= now) continue;
    if (!entry.sessions?.length) {
      if (entry.startsAt === startsAt) options.push(entry);
      continue;
    }
    const show = entry.sessions.find(s => s.startsAt === startsAt && s.endsAt > now);
    if (!show) continue;
    options.push({
      ...entry, startsAt, endsAt: show.endsAt, dateText: sessionDateText(show),
      href: slug.startsWith('series-') ? entry.href : showPath(entry.href, startsAt),
      calendarHref: slug.startsWith('series-') ? null : showCalendar(slug, startsAt),
      schedule: show.timeLabel || 'Check with the organizer for hours.'
    });
  }
  return { options, unavailable: ids.length - options.length };
}

// A vote is a reply to the group. No accounts, tracking IDs, or server-side tally.
export async function sendToGroup(
  title: string, text: string, url: string, status: HTMLElement, copyOnly = false
) {
  const payload = copyOnly ? url : text + '\n' + url;
  const label = copyOnly ? 'Link' : 'Message';
  status.replaceChildren();
  if (!copyOnly && navigator.share) {
    try {
      await navigator.share({title, text, url});
      return;
    } catch (error) {
      if ((error as {name?: string})?.name === 'AbortError') return;
    }
  }
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(payload);
      status.textContent = label + ' copied. Paste it into your group chat.';
      return;
    }
  } catch { /* In-app browsers can block clipboard access. */ }
  const field = document.createElement('textarea');
  field.readOnly = true;
  field.rows = 3;
  field.value = payload;
  field.setAttribute('aria-label', label + ' to copy');
  status.append('Copy this into your group chat.', field);
  field.focus();
  field.select();
}
