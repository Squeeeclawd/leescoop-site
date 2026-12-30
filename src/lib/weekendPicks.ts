import { matchesEventWindow, type EventSessionData } from './eventSessions.ts';
import { shortDate } from './discoveryWindows.ts';

type Weekend = { start: string; end: string };
export type PickDay = 'sat' | 'sun' | 'all';

// Only promote sessions with a published time. In particular, a synthetic noon
// used to place a date-only listing on a map is never an advertised start.
export function weekendPick(sessions: EventSessionData[], weekend: Weekend, day: PickDay, now: number) {
  const start = day === 'sun' ? weekend.end : weekend.start;
  const end = day === 'sat' ? weekend.start : weekend.end;
  const matches = sessions.filter(session =>
    matchesEventWindow([session], start, end, now) &&
    session.hasStartTime && session.timeLabel
  ).sort((a, b) => a.startsAt - b.startsAt);
  if (!matches.length) return;
  const times = new Map<string, Set<string>>();
  for (const session of matches) {
    const dates = times.get(session.timeLabel) ?? new Set<string>();
    dates.add(shortDate(session.startKey));
    times.set(session.timeLabel, dates);
  }
  return {
    order: matches[0].startsAt,
    single: matches.length === 1,
    label: Array.from(times, ([time, dates]) => Array.from(dates).join(' & ') + ' · ' + time).join(' / ')
  };
}

export function pickCount(total: number, day: PickDay, free: boolean) {
  const when = day === 'all' ? 'Both days' : day === 'sat' ? 'Saturday' : 'Sunday';
  return [total + (total === 1 ? ' pick' : ' picks'), when, free && 'Free admission'].filter(Boolean).join(' · ');
}
