import type { EventSessionData } from './eventSessions.ts';

// Use the actual instant, since a date alone can describe several performances.
export function parseShow(value: string | null | undefined) {
  return value && /^\d{13}$/.test(value) ? Number(value) : undefined;
}

export function showPath(href: string, start: number) {
  const url = new URL(href, 'https://leescoop.com');
  url.searchParams.set('show', String(start));
  return url.pathname + url.search + url.hash;
}

export function showCalendar(slug: string, start: number) {
  return '/calendar/' + slug + '/' + start + '.ics';
}

// A bad or expired shared link must never silently invite someone to a different show.
export function selectedShow(sessions: readonly EventSessionData[], requested: string | null, now: number) {
  const start = parseShow(requested);
  const available = sessions.filter(row => row.endsAt > now);
  const chosen = requested === null ? available[0] : available.find(row => row.startsAt === start);
  return {available, chosen, unavailable: requested !== null && !chosen};
}
