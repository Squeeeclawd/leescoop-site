import { eventMapUrl } from './eventMap.ts';
import { sessionDateText } from './eventSessions.ts';
import type { PlannerEntry } from './planner.ts';
import type { recurringSeries } from './recurring.ts';

// A saved series follows its next confirmed date using the same slug as the feed.
export function recurringPlannerEntries(series: ReturnType<typeof recurringSeries>): PlannerEntry[] {
  return series.flatMap(({ slug, href, name, town, venue, address, sessions, cost, coverImage }) => {
    const first = sessions[0];
    if (!first) return [];
    const mapHref = eventMapUrl(address, town);
    return [{
      slug, href, cost, coverImage, title: name, kind: 'event' as const, place: venue || town,
      dateText: sessionDateText(first), startsAt: first.startsAt,
      endsAt: sessions[sessions.length - 1].endsAt, sessions,
      // groupSavedPlans supplies the current date's hours when available.
      schedule: 'Check with the organizer for hours.',
      ...(mapHref && { mapHref, address }),
      calendarHref: null
    }];
  });
}
