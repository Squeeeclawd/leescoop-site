import { getCollection } from 'astro:content';
import type { APIRoute } from 'astro';
import { activeArticles, eventSessionData, nextEventSession, siteNow } from '@/lib/content';
import { sessionCalendar } from '@/lib/calendar';
export async function getStaticPaths() {
  return activeArticles(await getCollection('articles')).filter(a => !!nextEventSession(a)).map(article => ({params: {slug: article.slug}, props: {article}}));
}
export const GET: APIRoute = ({props}) => {
  const article = props.article;
  const data = article.data;
  const reminder = sessionCalendar(article.slug, data.title, eventSessionData(article), [data.venue || data.location || data.city, data.address].filter(Boolean).join(', '), data.sourceUrl ?? `https://leescoop.com/${article.slug}/`, siteNow());
  if (!reminder) return new Response('Calendar reminder unavailable.', {status: 404});
  return new Response(reminder, {headers: {'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': `attachment; filename="leescoop-${article.slug}.ics"`}});
};
