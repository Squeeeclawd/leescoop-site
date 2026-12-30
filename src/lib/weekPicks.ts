import { dateWindowsAt, shortDate } from './discoveryWindows.ts';
import type { EventSessionData } from './eventSessions.ts';
import { showPath } from './showtimes.ts';

export type WeekCandidate = {
  slug: string;
  href: string;
  town: string;
  venue: string;
  topic: string;
  priced: boolean;
  sessions: EventSessionData[];
};

type Choice = { row: WeekCandidate; slot: EventSessionData };

// Re-evaluate the same rules at build time and in an open tab. A guide save
// follows the next date, so never invite people to a later date in that series.
export function weekPicks(rows: WeekCandidate[], now: Date) {
  const { week } = dateWindowsAt(now);
  const days = new Map<string, Choice[]>();
  for (const row of rows) {
    const sessions = row.slug.startsWith('series-')
      ? row.sessions.filter(s => s.endsAt > +now).slice(0, 1) : row.sessions;
    for (const slot of sessions) {
      if (!slot.hasStartTime || !slot.timeLabel || slot.startsAt <= +now || slot.endsAt <= +now ||
          slot.startKey < week.start || slot.startKey > week.end) continue;
      const choices = days.get(slot.startKey) ?? [];
      choices.push({ row, slot });
      days.set(slot.startKey, choices);
    }
  }
  const venues = new Set<string>();
  const topics = new Set<string>();
  const picks = new Map<string, { href: string; label: string; start: number; show?: number }>();
  function rank({ row }: Choice) {
    return (row.town === 'Fort Myers' ? 4 : 0) + (row.priced ? 3 : 0)
      + (row.topic === 'social' ? 2 : 0) - (topics.has(row.topic) ? 4 : 0)
      - (venues.has(row.venue) ? 4 : 0);
  }
  const dates = [...days.keys()].sort();
  for (const [index, day] of dates.entries()) {
    // If a run is Friday's only option, save it for Friday when there is
    // another outing on Thursday. Several shows of one title still count once.
    const reserved = new Set<string>();
    for (const later of dates.slice(index + 1)) {
      const slugs = new Set(days.get(later)!.map(c => c.row.slug).filter(slug => !picks.has(slug)));
      if (slugs.size === 1) slugs.forEach(slug => reserved.add(slug));
    }
    const best = days.get(day)!.filter(({ row }) => !picks.has(row.slug))
      .sort((a, b) => Number(reserved.has(a.row.slug)) - Number(reserved.has(b.row.slug)) ||
        rank(b) - rank(a) || a.slot.startsAt - b.slot.startsAt || a.row.slug.localeCompare(b.row.slug, 'en'))[0];
    if (!best) continue;
    const { row, slot } = best;
    topics.add(row.topic);
    venues.add(row.venue);
    const pin = row.sessions.length > 1 && !row.slug.startsWith('series-');
    picks.set(row.slug, {
      label: shortDate(day) + ' · ' + slot.timeLabel, start: slot.startsAt,
      href: pin ? showPath(row.href, slot.startsAt) : row.href,
      ...(pin && { show: slot.startsAt })
    });
  }
  return picks;
}
