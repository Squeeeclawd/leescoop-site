import type { APIRoute } from 'astro';
import { getCollection } from 'astro:content';
import { outingTypes } from '@/lib/outings';
import { organizerLink, activeArticles, articlePath, eventSessionData, isFreeEvent, hasPublishedPrice, siteNow, leeCountyDateKey, LEE_COUNTY_TIME_ZONE } from '@/lib/content';
import { upcomingRecurringDates } from '@/lib/recurring';
import { makePlannerEntry } from '@/lib/planner';

// Only explicitly public fields. A client must re-check session ends in local time before display.
export const GET: APIRoute = async ({site}) => {
  const built = siteNow();
  const url = (path?: string | null) => path ? new URL(path, site).href : null;
  const events = activeArticles(await getCollection('articles'),built)
    .filter(a => a.data.contentKind === 'event' && !['sold-out','cancelled'].includes(a.data.eventStatus ?? ''))
    .map(article => {
      const { data, slug } = article;
      const plan = makePlannerEntry(article,built);
      return {
        id: slug, title: data.title, url: url(articlePath(article)), summary: data.excerpt,
        city: data.city, venue: data.venue, address: data.address, directions: plan.mapHref,
        image: url(data.coverImage), organizerUrl: organizerLink(article), sourceUrl: data.sourceUrl, cost: data.cost,
        outings: outingTypes(data.title, data.tags, data.audience || '', data.category),
        priceKnown: hasPublishedPrice(article), free: isFreeEvent(article),
        ...(data.eventDate && !eventSessionData(article).length && {
          scheduleStart: leeCountyDateKey(data.eventDate),
          scheduleEnd: leeCountyDateKey(data.eventEndDate ?? data.eventDate)
        }),
        sessions: eventSessionData(article).filter(s => s.endsAt > built.getTime()).map(s => ({
          date:s.startKey, through:s.endKey,
          start:s.hasStartTime ? new Date(s.startsAt).toISOString() : null,
          end:s.hasEndTime ? new Date(s.endsAt).toISOString() : null,
          expiresAt:new Date(s.endsAt).toISOString(), label:s.timeLabel
        })),
        calendar: url(plan.calendarHref)
      };
    });
  // Old v1 feeds only supplied two weeks of recurring dates and omitted show ranges.
  return Response.json({
    version: 1, coverage: 'all-dates', generatedAt: built.toISOString(),
    timeZone: LEE_COUNTY_TIME_ZONE, events,
    recurring: upcomingRecurringDates(built).map(({coverImage, ...row}) => ({ ...row, image: url(coverImage) }))
  });
};
