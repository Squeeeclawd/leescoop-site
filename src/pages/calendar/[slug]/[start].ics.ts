import { getCollection } from 'astro:content';
import type { APIRoute } from 'astro';
import { activeArticles, eventSessionData, siteNow } from '@/lib/content';
import { sessionCalendar } from '@/lib/calendar';

export async function getStaticPaths() {
  const now = siteNow();
  return activeArticles(await getCollection('articles'), now).flatMap(article => {
    const slots = eventSessionData(article);
    if (slots.length < 2) return [];
    return slots.filter(slot => slot.endsAt > now.getTime()).map(slot => ({
      params: { slug: article.slug, start: String(slot.startsAt) },
      props: { article, slot }
    }));
  });
}

export const GET: APIRoute = ({props}) => {
  const { article, slot } = props;
  const { data, slug } = article;
  const venue = [data.venue || data.location || data.city, data.address].filter(Boolean).join(', ');
  const reminder = sessionCalendar(slug, data.title, [slot], venue, data.sourceUrl ?? `https://leescoop.com/${slug}/?show=${slot.startsAt}`, siteNow());
  if (!reminder) return new Response('Calendar reminder unavailable.', {status: 404});
  return new Response(reminder, {headers: {
    'Content-Type': 'text/calendar; charset=utf-8',
    'Content-Disposition': `attachment; filename="leescoop-${slug}-${slot.startsAt}.ics"`
  }});
};
