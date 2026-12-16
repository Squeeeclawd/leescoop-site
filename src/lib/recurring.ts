import schedules from '../data/recurringEvents.json' with { type: 'json' };
import { leeCountyDateKey, localSession, serializeSession, siteNow, slugifyLabel } from './content.ts';

type GuideRule = {
  weekly?: { weekday: number; start: string; end: string; from?: string; skip?: string[] };
  dates?: { date: string; start?: string; end?: string }[];
  cost?: string;
};
type GuideEvent = (typeof schedules)[number] & GuideRule;

export function recurringGuide(now = siteNow()): GuideEvent[] {
  const today = leeCountyDateKey(now);
  return schedules.filter(({confirmedThrough}) =>
    !confirmedThrough || today.slice(0, confirmedThrough.length) <= confirmedThrough);
}

function dateFor(event: GuideEvent, day: Date) {
  const date = day.toISOString().slice(0, 10);
  const { weekly, confirmedThrough } = event;
  if (confirmedThrough && date.slice(0, confirmedThrough.length) > confirmedThrough) return;
  if (!weekly) return event.dates?.find(row => row.date === date);
  if (weekly.weekday !== day.getUTCDay() || (weekly.from && date < weekly.from) || weekly.skip?.includes(date)) return;
  // A regular weekday rule alone doesn't confirm these holiday openings.
  if (['12-24', '12-25', '01-01'].includes(date.slice(5))) return;
  return {date, start: weekly.start, end: weekly.end};
}

export function recurringOccurrences(now = siteNow(), days = 14) {
  const events = recurringGuide(now);
  const day = new Date(leeCountyDateKey(now) + 'T12:00:00Z');
  const occurrences = [];
  for (let index = 0; index < days; index++, day.setUTCDate(day.getUTCDate() + 1)) {
    for (const event of events) {
      const row = dateFor(event, day);
      if (!row) continue;
      const session = serializeSession(localSession(row));
      if (session.endsAt <= now.getTime()) continue;
      const {name, town, venue, address, organizerUrl, cost = '', coverImage, archivedIllustration = false} = event;
      occurrences.push({name, town, venue, address, organizerUrl, cost, coverImage, archivedIllustration, session, href: '/recurring/#' + slugifyLabel(name)});
    }
  }
  return occurrences.sort((a, b) => a.session.startsAt - b.session.startsAt || a.name.localeCompare(b.name));
}

// Include every published date and seasonal rule. Year-round weekly rules
// roll forward to at least the next month on each build.
export function upcomingRecurringDates(now = siteNow()) {
  const today = Date.parse(leeCountyDateKey(now) + 'T00:00Z');
  let last = today + 27 * 86_400_000;
  for (const event of recurringGuide(now)) {
    const key = event.confirmedThrough;
    if (key) {
      const end = key.length === 7
        ? Date.UTC(Number(key.slice(0, 4)), Number(key.slice(5)), 0)
        : Date.parse(key + 'T00:00Z');
      last = Math.max(last, end);
    }
    for (const row of event.dates ?? []) last = Math.max(last, Date.parse(row.date + 'T00:00Z'));
  }
  return recurringOccurrences(now, 1 + Math.round((last - today) / 86_400_000));
}

export function recurringSeries(now = siteNow()) {
  const rows = upcomingRecurringDates(now);
  const series = new Map<string, Omit<(typeof rows)[number], 'session'> & {
    slug: string;
    sessions: (typeof rows)[number]['session'][];
  }>();
  for (const { session, ...row } of rows) {
    const slug = 'series-' + slugifyLabel(row.name);
    const entry = series.get(slug) ?? { ...row, slug, sessions: [] as typeof session[] };
    entry.sessions.push(session);
    series.set(slug, entry);
  }
  return [...series.values()];
}
