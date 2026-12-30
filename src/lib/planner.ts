import { articlePath, eventArchiveCutoff, eventScheduleLabel, eventSessionData, LEE_COUNTY_TIME_ZONE, siteNow, type Article } from './content.ts';
import { sessionDateText, sessionInWindow } from './eventSessions.ts';
import { showPath, showCalendar } from './showtimes.ts';
import { eventMapUrl } from './eventMap.ts';

const plannerDate = new Intl.DateTimeFormat('en-US', {
  timeZone: LEE_COUNTY_TIME_ZONE, year: 'numeric', month: 'short', day: 'numeric'
});

export function makePlannerEntry(article: Article, now = siteNow()) {
  const { data, slug } = article;
  const event = data.contentKind === 'event';
  const sessions = eventSessionData(article);
  const session = sessionInWindow(sessions, '', '', now.getTime());
  const start = event ? data.eventDate : data.date;
  const end = eventArchiveCutoff(article);
  const dateText = session ? sessionDateText(session) : start && end && end > start
    ? plannerDate.formatRange(start, end)
    : start ? plannerDate.format(start) : 'Date TBA';
  const upcoming = event && !data.eventStatus && (!end || end > now);
  const schedule = eventScheduleLabel(article, now);
  const mapHref = upcoming ? eventMapUrl(data.address, data.city) : null;
  return {
    ...(upcoming && schedule && { schedule }),
    ...(upcoming && data.cost && { cost: data.cost }),
    ...(upcoming && data.coverImage && { coverImage: data.coverImage }),
    ...(data.eventStatus && { unavailable: schedule }),
    ...(sessions.length > 1 && upcoming && { sessions }),
    ...(mapHref && { mapHref, address: data.address }),
    slug, title: data.title, href: articlePath(article), kind: data.contentKind,
    dateText, place: data.venue || data.location || data.city || data.category,
    startsAt: session?.startsAt ?? start?.getTime() ?? null, endsAt: end?.getTime() ?? null,
    calendarHref: session ? `/calendar/${slug}.ics` : null
  };
}

export type PlannerEntry = ReturnType<typeof makePlannerEntry>;

export function groupSavedPlans(
  entries: readonly PlannerEntry[], slugs: Iterable<string>, now = new Date(),
  shows: ReadonlyMap<string, number> = new Map()
) {
  const saved = new Set(slugs);
  const groups: Record<'upcoming' | 'reading' | 'unavailable' | 'past', PlannerEntry[]> = {
    upcoming: [], reading: [], unavailable: [], past: []
  };
  for (const entry of entries) {
    if (!saved.has(entry.slug)) continue;
    if (entry.kind === 'news') groups.reading.push(entry);
    else if (entry.endsAt !== null && entry.endsAt <= now.getTime()) groups.past.push(entry);
    else if (entry.unavailable) groups.unavailable.push(entry);
    else {
      const start = shows.get(entry.slug);
      if (start !== undefined && !entry.slug.startsWith('series-')) {
        const show = entry.sessions?.find(row => row.startsAt === start);
        if (show) {
          const pinned = {
            ...entry, sessions: [show], startsAt: start, endsAt: show.endsAt,
            dateText: sessionDateText(show), schedule: show.timeLabel || 'Check with the organizer for hours',
            href: showPath(entry.href, start), calendarHref: showCalendar(entry.slug, start)
          };
          (show.endsAt > now.getTime() ? groups.upcoming : groups.past).push(pinned);
          continue;
        }
        if (start !== entry.startsAt) {
          groups.unavailable.push({...entry, unavailable: 'This time is no longer listed. Check the updated schedule.', calendarHref: null});
          continue;
        }
      }
      const next = entry.sessions && sessionInWindow(entry.sessions, '', '', now.getTime());
      groups.upcoming.push(next ? {
        ...entry, startsAt: next.startsAt, dateText: sessionDateText(next), schedule: next.timeLabel || entry.schedule
      } : entry);
    }
  }
  const byTitle = (a: PlannerEntry, b: PlannerEntry) => a.title.localeCompare(b.title, 'en');
  groups.upcoming.sort((a, b) => (a.startsAt ?? Infinity) - (b.startsAt ?? Infinity) || byTitle(a, b));
  groups.reading.sort((a, b) => (b.startsAt ?? 0) - (a.startsAt ?? 0) || byTitle(a, b));
  groups.past.sort((a, b) => (b.endsAt ?? 0) - (a.endsAt ?? 0) || byTitle(a, b));
  return groups;
}
