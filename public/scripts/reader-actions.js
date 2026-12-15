(() => {
  if (navigator.doNotTrack === '1' || window.doNotTrack === '1' ||
      navigator.globalPrivacyControl || typeof fetch !== 'function') return;

  function count(action) {
    // No payload, session cookies, referrer, storage, retries or navigation delay.
    fetch('/api/reader-actions', {
      method: 'POST', mode: 'same-origin', credentials: 'omit', referrerPolicy: 'no-referrer',
      headers: { 'X-Reader-Action': action }, keepalive: true, redirect: 'error'
    }).catch(() => {});
  }

  function start() {
    if (document.querySelector('.weekend-edition')) count('highlight_arrival');
    else if (document.querySelector('article.story')) count('story_open');

    document.addEventListener('click', (event) => {
      if (!event.isTrusted || event.defaultPrevented) return;
      const link = event.target.closest?.('a[href]');
      if (!link) return;
      if (link.matches('.weekend-pick [data-story]')) count('highlight_story');
      else if (link.matches('.pick-links a:not([data-story])')) count('highlight_organizer');
      else if (link.matches('.story-source-button')) count('organizer');
      else if (link.matches('a[download][href^="/calendar/"]')) count('calendar');
      else if (link.matches('.event-map, .venue-directions, .selected-directions, .plan-card [data-map]')) count('directions');
    });
  }

  if (document.prerendering) document.addEventListener('prerenderingchange', start, { once: true });
  else start();
})();
