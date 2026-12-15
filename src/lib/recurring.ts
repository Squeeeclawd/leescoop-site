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
      const {name, town, venue, address, organizerUrl, cost = ''} = event;
      occurrences.push({name, town, venue, address, organizerUrl, cost, session, href: '/recurring/#' + slugifyLabel(name)});
    }
  }
  return occurrences.sort((a, b) => a.session.startsAt - b.session.startsAt || a.name.localeCompare(b.name));
}
