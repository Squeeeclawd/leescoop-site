import type { EventSessionData } from './eventSessions.ts';

// Offset a civil date rather than elapsed hours across a daylight-saving change.
const localDay = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit'
});

export function dateWindowsAt(now: Date) {
  const today = localDay.format(now);
  const midnight = new Date(today + 'T00:00:00Z');
  const offset = (days: number) => new Date(Date.UTC(
    midnight.getUTCFullYear(), midnight.getUTCMonth(), midnight.getUTCDate() + days
  )).toISOString().slice(0, 10);
  const weekday = midnight.getUTCDay();
  const saturday = weekday === 0 ? -1 : 6 - weekday;
  return {
    today: {start: today, end: today},
    tonight: {start: today, end: today},
    tomorrow: {start: offset(1), end: offset(1)},
    week: {start: today, end: offset(6)},
    weekend: {start: offset(saturday), end: offset(saturday + 1)},
    next14: {start: today, end: offset(13)}
  };
}

export function weekendLabel(weekend: {start:string; end:string}) {
  const fmt = new Intl.DateTimeFormat('en-US', {month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC'});
  return fmt.formatRange(new Date(weekend.start + 'T12:00:00Z'), new Date(weekend.end + 'T12:00:00Z'));
}

export function shortDate(key: string) {
  return new Date(key + 'T12:00:00Z').toLocaleDateString('en-US', {
    timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric'
  });
}

// Sort each day by useful start time. Leave undated runs below scheduled
// outings and keep an already-started event with an unknown end findable.
export function compareSessions(a: EventSessionData | undefined, b: EventSessionData | undefined, today: string, now: number) {
  if (!a || !b) return Number(!!b) - Number(!!a);
  const dayA = a.startKey < today ? today : a.startKey;
  const dayB = b.startKey < today ? today : b.startKey;
  const rank = (row: EventSessionData) =>
    !row.hasStartTime ? 2 : row.startsAt < now && !row.hasEndTime ? 1 : 0;
  return dayA.localeCompare(dayB) || rank(a) - rank(b) || a.startsAt - b.startsAt;
}
