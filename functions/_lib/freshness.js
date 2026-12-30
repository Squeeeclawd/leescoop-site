// The published schedule is immutable between deploys. Use the same Lee County
// windows as the browser for the initial response, including on no-post days.
import { dateWindowsAt, weekendLabel } from '../../src/lib/discoveryWindows.ts';
import { sessionDateText, sessionInWindow } from '../../src/lib/eventSessions.ts';
import { weekPicks } from '../../src/lib/weekPicks.ts';
import { weekendPick } from '../../src/lib/weekendPicks.ts';

const feedPath = '/data/v1/events.json';

// Top-level story URLs also carry notices for expired events and dated news.
export function datedPath(path) {
  return path === feedPath || path === '/' || /^\/(?:category|tag)\/[^/]+\/?$/.test(path) || /^\/[a-z0-9_-]+\/?$/i.test(path) &&
    !/^\/(?:about|app|archive|feature-event|map|planner|search|whos-in)\/?$/i.test(path);
}

export function currentFeed(feed, now) {
  const time = now.getTime();
  const {today} = dateWindowsAt(now);
  const events = feed.events.flatMap(event => {
    const sessions = event.sessions.filter(s => Date.parse(s.expiresAt) > time);
    // A select-dates run has no individual showtimes. Do not invent any.
    if (!sessions.length && (event.sessions.length || !(event.scheduleEnd >= today.start))) return [];
    return [{...event, sessions}];
  });
  const recurring = feed.recurring.filter(row => row.session.endsAt > time);
  return {...feed, asOf: now.toISOString(), events, recurring};
}

function show(element, visible) {
  if (visible) element.removeAttribute('hidden');
  else element.setAttribute('hidden', '');
}

function data(element, key) {
  // Depending on the serializer, HTML attributes can contain entity-encoded JSON.
  const raw = element.getAttribute(key) || 'null';
  try {
    return JSON.parse(raw.replace(/&(?:quot|#34|#x22);/gi, '"').replaceAll('&amp;', '&'));
  } catch {
    return null;
  }
}

function sessions(element, key = 'data-sessions') {
  const rows = data(element, key);
  return Array.isArray(rows) ? rows : [];
}

// Each request gets its own streaming handlers. Sibling cards don't nest,
// so an opening card supplies the state for its own following date label.
export function pageDates(writer, path, now, picks) {
  const time = now.getTime();
  const {today, weekend, week} = dateWindowsAt(now);
  const page = path.replace(/\/$/, '');
  let next;
  let count = 0;
  if (page === '' || page === '/today') {
    const day = page ? today.start : '';
    writer.on('#feed-day', {element(el) { el.setAttribute('min', today.start); }})
      .on('article.home-tile', {element(el) {
        next = undefined;
        if (Date.parse(el.getAttribute('data-active-until')) <= time) return el.remove();
        if (el.getAttribute('data-kind') !== 'event') return;
        next = sessionInWindow(sessions(el), day, day, time);
        const visible = !day || !!next;
        show(el, visible);
        if (visible) count++;
      }})
      .on('[data-session-label]', {element(el) {
        if (!next) return;
        el.setAttribute('datetime', next.startKey);
        el.setInnerContent([sessionDateText(next), next.timeLabel].filter(Boolean).join(' · '));
      }})
      .on('#home-empty-state', {element(el) { show(el, !count); }});
  } else if (/^\/(?:category|tag)\//.test(page)) {
    writer.on('.card-grid', {element(el) {
      el.onEndTag(tag => {
        if (!count) tag.before('<p>No current listings here. <a href="/#browse">Browse upcoming events →</a></p>', {html:true});
      });
    }}).on('article.article-card', {element(el) {
      if (Date.parse(el.getAttribute('data-active-until')) <= time) el.remove();
      else count++;
    }});
  } else if (page === '/community-highlights') {
    writer.on('[data-weekend-date]', {element(el) { el.setInnerContent(weekendLabel(weekend)); }})
      // The count precedes the cards. Avoid showing a previous weekend's total
      // before the interactive day and price filters publish the current one.
      .on('[data-pick-count]', {element(el) { el.setInnerContent('Both days · Confirmed times and prices'); }})
      .on('article.weekend-pick', {element(el) {
        next = weekendPick(sessions(el), weekend, 'all', time);
        show(el, !!next);
        if (next) count++;
      }})
      .on('[data-pick-when]', {element(el) { el.setInnerContent(next?.label || ''); }})
      .on('.weekend-empty', {element(el) { show(el, !count); }});
  } else if (page === '/this-week') {
    writer.on('[data-week-date]', {element(el) { el.setInnerContent(weekendLabel(week)); }})
      .on('[data-week-candidate]', {element(el) {
        next = picks.get(el.getAttribute('id')?.replace(/^listing-/, ''));
        show(el, !!next);
      }})
      .on('[data-pick-when]', {element(el) { el.setInnerContent(next?.label || ''); }})
      .on('[data-week-candidate] [data-story]', {element(el) {
        if (next) el.setAttribute('href', next.href);
      }})
      .on('.weekend-empty', {element(el) { show(el, !picks.size); }});
  } else if (page === '/recurring') {
    writer.on('.series-list [data-dates]', {element(el) {
      const through = el.getAttribute('data-through');
      show(el, !through || through >= today.start.slice(0, through.length));
      next = sessionInWindow(sessions(el, 'data-dates'), '', '', time);
    }}).on('.series-list .next-date', {element(el) {
      show(el, !!next);
      if (next) el.setInnerContent('Next up · ' + sessionDateText(next));
    }});
  } else {
    writer.on('aside.ended-note', {element(el) {
      const last = el.getAttribute('data-last-day');
      const end = el.getAttribute('data-end-time');
      show(el, el.hasAttribute('data-closed') || (last ? today.start > last : end && time >= Number(end)));
    }});
  }
  return writer;
}

export async function freshResponse(response, path, now = new Date()) {
  if (response.status !== 200 || !response.body) return response;
  const type = response.headers.get('content-type') || '';
  const feed = path === feedPath;
  if (feed ? !type.includes('application/json') : !type.includes('text/html')) return response;

  // The static asset's validators and length cannot describe a time-varying body.
  const headers = new Headers(response.headers);
  for (const key of ['content-length', 'etag', 'last-modified', 'accept-ranges']) headers.delete(key);
  headers.set('cache-control', 'no-store');
  headers.delete('content-encoding');
  if (feed) {
    return Response.json(currentFeed(await response.json(), now), {headers});
  }
  let body = response.body;
  let picks;
  if (/^\/this-week\/?$/.test(path)) {
    // Ranking a weekly pick depends on the other venues and days. Collect the
    // page's own public candidates first. All other pages stay single-pass.
    const rows = [];
    const collect = new HTMLRewriter().on('[data-week-candidate]', {element(el) {
      const row = data(el, 'data-week-candidate');
      if (row?.slug && Array.isArray(row.sessions)) rows.push(row);
    }});
    body = await collect.transform(response).arrayBuffer();
    picks = weekPicks(rows, now);
  }
  return pageDates(new HTMLRewriter(), path, now, picks).transform(new Response(body, {headers}));
}
