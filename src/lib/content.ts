import type { CollectionEntry } from 'astro:content';

import type { EventSessionData } from './eventSessions.ts';
export { matchesEventWindow, sessionInWindow } from './eventSessions.ts';
export type { EventSessionData } from './eventSessions.ts';

export type Article = CollectionEntry<'articles'>;

export const LEE_COUNTY_TIME_ZONE = 'America/New_York';

export function siteNow() {
  const override = import.meta.env?.LEESCOOP_NOW;
  if (override) {
    const parsed = new Date(override);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }

  return new Date();
}

const leeDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: LEE_COUNTY_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit'
});

export function leeCountyDateKey(value = siteNow()) {
  return leeDateFormatter.format(value);
}

// Array.filter passes an index as its second argument; it is not a clock.
function resolvedNow(value?: Date | number) {
  return value instanceof Date ? value : siteNow();
}

export function isPublished(article: Article, now?: Date | number) {
  return !article.data.draft && article.data.date <= resolvedNow(now);
}

export function articleDisplayDate(article: Article, now = siteNow()) {
  return article.data.contentKind === 'event' ? nextEventSession(article, now)?.start ?? article.data.eventDate ?? article.data.date : article.data.date;
}

const wallFormatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: LEE_COUNTY_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
  });

// Resolve Lee County wall time independently of the build host timezone.
function leeCountyWallTime(value: Date, hour: number, minute = 0, second = 0, ms = 0) {
  const [year, month, day] = leeCountyDateKey(value).split('-').map(Number);
  const desired = Date.UTC(year, month - 1, day, hour, minute, second, ms);
  let result = desired;
  for (let i = 0; i < 3; i += 1) {
    const parts = Object.fromEntries(wallFormatter.formatToParts(new Date(result)).map((p) => [p.type, p.value]));
    const observed = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second, ms);
    result += desired - observed;
  }
  return new Date(result);
}

function endOfLocalDay(value: Date) {
  return leeCountyWallTime(value, 23, 59, 59, 999);
}

function clockTo24Hour(hour: number, period: string) {
  const normalized = hour % 12;
  return period.toLowerCase() === 'pm' ? normalized + 12 : normalized;
}

function cutoffFromEventTime(eventDate: Date, eventTime?: string) {
  if (!eventTime) return undefined;

  // Only infer an end from an explicit range, not doors + show times or a lone start.
  if (!/\d(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)\s*[-–—]\s*\d/i.test(eventTime)) return undefined;
  const clocks = [...eventTime.matchAll(/(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)\b/gi)];
  if (clocks.length !== 2) return undefined;

  if (clocks.some((clock) => +clock[1] < 1 || +clock[1] > 12 || +(clock[2] ?? 0) > 59)) return undefined;

  const lastClock = clocks[clocks.length - 1];
  const hour = Number(lastClock[1]);
  const minute = Number(lastClock[2] ?? 0);
  const period = lastClock[3].replace(/\./g, '');
  const cutoff = leeCountyWallTime(eventDate, clockTo24Hour(hour, period), minute);
  if (cutoff < eventDate) {
    const nextDay = new Date(`${leeCountyDateKey(eventDate)}T12:00:00Z`);
    nextDay.setUTCDate(nextDay.getUTCDate() + 1);
    return leeCountyWallTime(nextDay, clockTo24Hour(hour, period), minute);
  }
  return cutoff;
}

export type EventSession = {
  start: Date;
  end: Date;
  hasStartTime: boolean;
  hasEndTime: boolean;
  timeLabel: string;
};

const clockFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: LEE_COUNTY_TIME_ZONE, hour: 'numeric', minute: '2-digit'
});

export function localSession(row: {date: string; start?: string; end?: string}): EventSession {
  const day = new Date(row.date + 'T12:00:00Z');
  const at = (value: Date, clock: string) => {
    const [hour, minute] = clock.split(':').map(Number);
    return leeCountyWallTime(value, hour, minute);
  };
  const start = at(day, row.start ?? '00:00');
  if (row.end && row.start && row.end < row.start) day.setUTCDate(day.getUTCDate() + 1);
  const end = row.end ? at(day, row.end) : endOfLocalDay(day);
  const timeLabel = !row.start ? '' : clockFormatter.format(start) + (row.end ? ' – ' + clockFormatter.format(end) : '');
  return { start, end, timeLabel, hasStartTime: !!row.start, hasEndTime: !!row.end };
}

// Collection data is immutable within a build. Each article is read by many pages.
const sessionCache = new WeakMap<Article['data'], EventSession[]>();
export function eventSessions(article: Article): EventSession[] {
  const data = article.data;
  if (data.contentKind !== 'event' || !data.eventDate || data.eventStatus) return [];
  const cached = sessionCache.get(data);
  if (cached) return cached;

  let rows: EventSession[] = [];
  if (data.eventSessions?.length) {
    rows = data.eventSessions.map(row => {
      const session = localSession(row);
      if (!session.hasStartTime) session.timeLabel = 'Check organizer for hours';
      return session;
    });
  } else if (data.eventSchedule !== 'select') {
    const start = data.eventDate;
    const rangeEnd = data.eventEndDate ?? cutoffFromEventTime(start, data.eventTime);
    const end = rangeEnd ?? endOfLocalDay(start);
    // An unqualified theater season isn't a daily performance. A single overnight
    // event is one session, while longer runs require an explicit schedule.
    if (data.eventSchedule === 'continuous' || end.getTime() - start.getTime() <= 86_400_000 ||
        leeCountyDateKey(start) === leeCountyDateKey(end)) {
      const timeLabel = data.eventTime?.trim() || '';
      const hasStartTime = /(?:\d\s*(?:a\.?m\.?|p\.?m\.?)\b|\bnoon\b|\bmidnight\b)/i.test(timeLabel);
      const hasEndTime = !!rangeEnd && !/23:59:59/.test(localEndClock.format(end));
      rows = [{start, end, timeLabel, hasStartTime, hasEndTime}];
    }
  }
  sessionCache.set(data, rows);
  return rows;
}

const localEndClock = new Intl.DateTimeFormat('en-GB', {
  timeZone: LEE_COUNTY_TIME_ZONE, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
});

export function nextEventSession(article: Article, now = siteNow()) {
  return eventSessions(article).find(row => row.end > now);
}

export function serializeSession(row: EventSession): EventSessionData {
  return {
    startKey: leeCountyDateKey(row.start), endKey: leeCountyDateKey(row.end),
    startsAt: row.start.getTime(), endsAt: row.end.getTime(), timeLabel: row.timeLabel,
    hasStartTime: row.hasStartTime, hasEndTime: row.hasEndTime
  };
}

export function eventSessionData(article: Article) {
  return eventSessions(article).map(serializeSession);
}

export function eventScheduleLabel(article: Article, now = siteNow()) {
  const { data } = article;
  if (data.eventStatus) return data.eventStatus === 'sold-out' ? 'Sold out' : 'Cancelled';
  const next = nextEventSession(article, now);
  if (next?.timeLabel) return next.timeLabel;
  if (data.eventSchedule === 'select' && !next) return 'Select dates · check the organizer’s schedule';
  return data.eventTime?.trim() || '';
}

export function isFreeEvent(article: Article) {
  return article.data.contentKind === 'event' &&
    /^free(?: (?:general admission|admission|entry|to attend|performance))?[.!]?(?:\s*;.*)?$/i.test(article.data.cost?.trim() || '');
}

// A roundup stays in the source section. Promote a single unambiguous
// organizer detail link from the original reporting for the main action.
export function organizerLink(article: Article) {
  const { sourceUrl, verificationUrl, contentKind } = article.data;
  if (contentKind !== 'event' || !sourceUrl) return sourceUrl;
  const source = new URL(sourceUrl);
  const safe = (value: string) => {
    try {
      const target = new URL(value);
      return target.protocol === 'https:' && target.origin === source.origin &&
        !target.username && !target.password && target.pathname !== '/' && target.href !== source.href;
    } catch { return false; }
  };
  if (verificationUrl && safe(verificationUrl)) return verificationUrl;
  const links = new Set([...article.body.matchAll(/\]\((https:\/\/[^\s)]+)\)/g)].map(m => m[1]).filter(safe));
  return links.size === 1 ? [...links][0] : sourceUrl;
}

export function hasPublishedPrice(article: Article) {
  if (isFreeEvent(article)) return true;
  if (article.data.contentKind !== 'event') return false;
  return (article.data.cost || '').split(/[;\n]|[.!?]\s+/).some(part =>
    /\$\s*\d/.test(part) && !/\b(?:donations?|parking|optional contributions?)\b/i.test(part));
}

export function eventArchiveCutoff(article: Article) {
  if (article.data.contentKind !== 'event') return undefined;
  const rows = eventSessions(article);
  if (rows.length) {
    // A late show can finish before an earlier, longer session on the same day.
    return rows.reduce((latest, row) => row.end > latest ? row.end : latest, rows[0].end);
  }
  // A date range with no confirmed individual performances can stay in the general feed.
  return article.data.eventEndDate ?? (article.data.eventDate && endOfLocalDay(article.data.eventDate));
}

export function isArchivedEvent(article: Article, now?: Date | number) {
  const eventCutoff = eventArchiveCutoff(article);
  if (!eventCutoff) return false;
  return eventCutoff.getTime() <= resolvedNow(now).getTime();
}

// Service notices expire after their last local day even if a reader is in another timezone.
export function newsCutoff(article: Article) {
  const day = article.data.newsEndsOn;
  const fallback = article.data.date.getTime() + 30 * 86400_000;
  return new Date(day ? Math.min(fallback, endOfLocalDay(new Date(day + 'T12:00Z')).getTime() + 1) : fallback);
}

export function isActiveArticle(article: Article, now?: Date | number) {
  const clock = resolvedNow(now);
  if (article.data.contentKind === 'news' && article.data.newsEndsOn && leeCountyDateKey(clock) > article.data.newsEndsOn) return false;
  return isPublished(article, clock) && !article.data.eventStatus && !isArchivedEvent(article, clock);
}

export function sortArticlesForFeed(articles: Article[], now = siteNow()) {
  const todayKey = leeCountyDateKey(now);
  const ordering = new Map(articles.map(article => {
    const session = nextEventSession(article, now);
    const date = session?.start ?? articleDisplayDate(article, now);
    // Ongoing date-only runs follow today's timed outings and precede tomorrow.
    const current = !!session || leeCountyDateKey(date) >= todayKey;
    const time = session && !session.hasStartTime
      ? endOfLocalDay(session.start < now ? now : session.start).getTime()
      : date.getTime();
    return [article, {current, time}] as const;
  }));

  return [...articles].sort((a, b) => {
    const pinnedDelta = Number(b.data.pinned) - Number(a.data.pinned);
    if (pinnedDelta !== 0) return pinnedDelta;

    const left = ordering.get(a)!;
    const right = ordering.get(b)!;
    if (left.current !== right.current) return left.current ? -1 : 1;
    return left.current ? left.time - right.time : right.time - left.time;
  });
}

export function sortArticles(articles: Article[], now = siteNow()) {
  return sortArticlesForFeed(articles, now);
}

export function visibleArticles(articles: Article[], now = siteNow()) {
  return sortArticles(articles.filter((article) => isPublished(article, now)), now);
}

export function activeArticles(articles: Article[], now = siteNow()) {
  return sortArticles(articles.filter((article) => isActiveArticle(article, now)), now);
}

export function featuredArticle(articles: Article[], now = siteNow()) {
  const active = activeArticles(articles, now);
  return active.find((article) => article.data.featured) ?? active[0];
}

export function latestArticles(articles: Article[], count = 6, now = siteNow()) {
  return activeArticles(articles, now).slice(0, count);
}

export function tickerArticles(articles: Article[], now = siteNow()) {
  const visible = activeArticles(articles, now);
  const manual = visible
    .filter((article) => article.data.ticker)
    .sort((a, b) => (a.data.tickerRank ?? 999) - (b.data.tickerRank ?? 999))
    .slice(0, 5);

  if (manual.length === 5) return manual;

  const fallback = visible.filter((article) => !manual.includes(article));
  return [...manual, ...fallback].slice(0, 5);
}

export function categoryMap(articles: Article[], now = siteNow()) {
  const map = new Map<string, Article[]>();
  for (const article of activeArticles(articles, now)) {
    const bucket = map.get(article.data.category) ?? [];
    bucket.push(article);
    map.set(article.data.category, bucket);
  }
  return map;
}

export function tagCounts(articles: Article[], now = siteNow()) {
  const counts = new Map<string, number>();
  for (const article of activeArticles(articles, now)) {
    for (const tag of article.data.tags) {
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]);
}


export function slugifyLabel(value: string) {
  return value.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
}

export function articlePath(articleOrSlug: Article | string) {
  const slug = typeof articleOrSlug === 'string' ? articleOrSlug : articleOrSlug.slug;
  return `/${slug}/`;
}
