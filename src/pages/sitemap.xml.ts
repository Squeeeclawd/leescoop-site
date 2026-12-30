import type { APIRoute } from 'astro';
import { getCollection } from 'astro:content';
import { articlePath, isPublished } from '@/lib/content';
import { groupArchive, archivePath } from '@/lib/archive';

export const GET: APIRoute = async ({site}) => {
  const articles = await getCollection('articles');
  const paths = ['/', '/about/', '/app/', '/archive/', '/community-highlights/', '/feature-event/',
    '/map/', '/map/communities/', '/recurring/', '/today/', '/this-week/',
    ...groupArchive(articles).map(month => archivePath(month.key)),
    ...articles.filter(isPublished).map(article => articlePath(article))];
  const urls = [...new Set(paths)].sort().map(path =>
    '<url><loc>' + new URL(path,site).href.replaceAll('&','&amp;') + '</loc></url>');
  return new Response('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    urls.join('\n') + '\n</urlset>', { headers:{'Content-Type':'application/xml'} });
};
