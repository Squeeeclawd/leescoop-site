import { compareSessions, dateWindowsAt } from '../lib/discoveryWindows.ts';
import { sessionInWindow, sessionDateText } from '../lib/eventSessions.ts';

(() => {
  const tiles = Array.from(document.querySelectorAll('.home-tile'));
  const filterPills = Array.from(document.querySelectorAll('[data-filter-pill]'));
  const kindButtons = Array.from(document.querySelectorAll('[data-filter-kind]'));
  const searchInput = document.getElementById('home-filter-input');
  const searchForm = document.getElementById('filter-search-form');
  const clearAll = document.getElementById('filter-clear-all');
  const emptyState = document.getElementById('home-empty-state');
  const refinements = document.querySelector('.active-refinements');
  const refinementButtons = Array.from(document.querySelectorAll('[data-clear-refinement]'));
  const dateButtons = Array.from(document.querySelectorAll('[data-filter-date-window]'));
  const town = document.getElementById('fort-myers');
  const outing = document.getElementById('outing-kind');
  const dateInput = document.getElementById('feed-day');
  const plannerLink = document.getElementById('group-plans');
  const validDay = value => /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().startsWith(value);
  const hour = new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',hour:'2-digit',hourCycle:'h23'});
  const monthPicker = document.getElementById('feed-month');
  const validMonth = value => !!value && !!monthPicker && Array.from(monthPicker.options).some(option => option.value === value);
  const priced = document.getElementById('price-listed');
  const freeButton = document.getElementById('free-filter');
  const savedButton = document.getElementById('saved-filter');
  const savedOnly = () => savedButton?.getAttribute('aria-pressed') === 'true';
  const grid = document.getElementById('home-tile-grid');
  const cards = tiles.map(tile => ({
    tile,
    outings: (tile.getAttribute('data-outings') || '').split(' '),
    category: tile.getAttribute('data-category'),
    group: tile.getAttribute('data-area-group'),
    kind: tile.getAttribute('data-kind'),
    search: tile.getAttribute('data-search') || '',
    priced: tile.getAttribute('data-priced') === 'true',
    free: tile.getAttribute('data-free') === 'true',
    cutoff: Date.parse(tile.getAttribute('data-active-until') || '') || Infinity,
    runStart: tile.getAttribute('data-run-start'),
    runEnd: tile.getAttribute('data-run-end'),
    sessions: JSON.parse(tile.getAttribute('data-sessions') || '[]')
  }));
  const initialWindow = document.querySelector('[data-homepage-root]')?.getAttribute('data-initial-window') || '';
  const editionHeading = initialWindow ? document.querySelector('.discovery-heading') : null;
  const state = { category: '', kind: 'event', dateWindow: initialWindow, query: '', type: '', priced: false, free: false };

  // Public filters travel with the link; saved plans stay on this browser.
  function restoreView() {
    const params = new URL(window.location.href).searchParams;
    const area = params.get('area');
    state.category = filterPills.some(pill => pill.getAttribute('data-filter-category') === area) ? area : '';
    state.kind = params.get('kind') === 'news' ? 'news' : 'event';
    const when = params.get('when');
    state.type = state.kind === 'event' && outing && Array.from(outing.options).some(o => o.value === params.get('type')) ? params.get('type') : '';
    state.dateWindow = validDay(when) || validMonth(when) || dateButtons.some(button => button.getAttribute('data-filter-date-window') === when) ? when : initialWindow;
    if (state.kind === 'news' || when === 'all') state.dateWindow = '';
    state.query = params.get('q') || '';
    state.priced = state.kind === 'event' && params.get('priced') === '1';
    state.free = state.kind === 'event' && params.get('free') === '1';
    savedButton?.setAttribute('aria-pressed', String(params.get('saved') === '1'));
    searchInput.value = state.query;
    applyFilters();
  }

  function updateView() {
    const url = new URL(window.location.href);
    const when = state.kind === 'news' || state.dateWindow === initialWindow ? '' : state.dateWindow || 'all';
    const filters = { area: state.category, kind: state.kind === 'news' ? 'news' : '', when, q: state.query.trim(), type: state.type, priced: state.priced ? '1' : '', free: state.free ? '1' : '', saved: savedOnly() ? '1' : '' };
    for (const [key, value] of Object.entries(filters)) {
      if (value) url.searchParams.set(key, value);
      else url.searchParams.delete(key);
    }
    applyFilters();
    if (url.href !== window.location.href) {
      // Restricted embeds and browsers that throttle history writes must still filter.
      try { window.history.replaceState(window.history.state, '', url.href); } catch {}
    }
  }

  if (!(searchInput instanceof HTMLInputElement) || !(searchForm instanceof HTMLFormElement) || !(clearAll instanceof HTMLButtonElement) || !(emptyState instanceof HTMLElement)) return;

  function applyFilters() {
    const now = new Date();
    const windows = dateWindowsAt(now);
    const month = validMonth(state.dateWindow) ? state.dateWindow : '';
    if (validDay(state.dateWindow)) windows[state.dateWindow] = { start: state.dateWindow, end: state.dateWindow };
    if (dateInput) {
      dateInput.min = windows.today.start;
      dateInput.value = validDay(state.dateWindow) ? state.dateWindow : '';
    }
    if (plannerLink) plannerLink.hidden = !savedOnly();
    if (town) {
      town.setAttribute('aria-pressed', String(state.category === 'Fort Myers'));
      town.textContent = state.category === 'Fort Myers' ? 'All Lee County' : 'Fort Myers';
      town.title = state.category === 'Fort Myers' ? 'Show all Lee County' : 'Limit to Fort Myers';
    }
    if (outing) outing.value = state.type;
    if (monthPicker) {
      monthPicker.hidden = state.kind !== 'event';
      monthPicker.value = month;
    }
    if (month) {
      const end = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0));
      windows[month] = {start: month + '-01', end: end.toISOString().slice(0, 10)};
    }
    const query = state.query.trim().toLowerCase();
    const pinFor = card => savedOnly() && Number(card.tile.getAttribute('data-saved-show'));
    const active = cards.filter(card => card.cutoff > now.getTime() && (!query || card.search.includes(query))
      && (!pinFor(card) || card.sessions.some(s => s.startsAt === pinFor(card) && s.endsAt > now.getTime())));
    const sessionFor = (card, when) => {
      const range = windows[when];
      let slots = pinFor(card) ? card.sessions.filter(s => s.startsAt === pinFor(card)) : card.sessions;
      if (when === 'tonight') slots = slots.filter(s => s.startKey === windows.today.start && s.hasStartTime && +hour.format(s.startsAt) >= 17);
      return sessionInWindow(slots, range?.start || '', range?.end || '', now.getTime());
    };
    const matches = (card, area, kind, when) =>
      (!area || card.category === area || card.group === area) && card.kind === kind &&
      (kind === 'news' || ((!state.type || card.outings.includes(state.type)) && (!state.free || card.free) && (!state.priced || card.priced) && (!when || sessionFor(card, when) ||
        (month && when === month && card.runStart && card.runStart <= windows[month].end && card.runEnd >= windows[month].start))));
    const shown = active.filter(card => matches(card, state.category, state.kind, state.dateWindow));
    const visibleCount = shown.length;
    const visible = new Set(shown);
    for (const card of cards) card.tile.hidden = !visible.has(card);
    if (editionHeading) editionHeading.firstChild.textContent = state.dateWindow === 'today' ? 'Today in ' : 'Explore ';
    if (grid && state.kind === 'event') {
      const rows = shown.map(card => ({card, next: sessionFor(card, state.dateWindow)}));
      rows.sort((a, b) => compareSessions(a.next, b.next, windows.today.start, now.getTime()));
      // Reorder only visible siblings that moved, preserving focus and the
      // browser's native scroll restoration when returning from a listing.
      let previous;
      for (const {card, next} of rows) {
        const tile = card.tile;
        if (previous && previous.compareDocumentPosition(tile) & Node.DOCUMENT_POSITION_PRECEDING) {
          previous.after(tile);
        }
        previous = tile;
        const label = tile.querySelector('[data-session-label]');
        if (next && card.sessions.length > 1 && tile.getAttribute('data-series') !== 'true') {
          const slug = tile.getAttribute('data-slug');
          const path = '/' + slug + '/?show=' + next.startsAt;
          for (const a of tile.querySelectorAll('[data-story]')) a.setAttribute('href',path);
          tile.querySelector('[data-share]')?.setAttribute('data-share',path);
          tile.querySelector('[data-save]')?.setAttribute('data-show',String(next.startsAt));
          tile.querySelector('a[download]')?.setAttribute('href','/calendar/' + slug + '/' + next.startsAt + '.ics');
        }
        if (label && next) {
          label.dateTime = next.startKey;
          const text = [sessionDateText(next), next.timeLabel].filter(Boolean).join(' · ');
          if (label.textContent !== text) label.textContent = text;
        }
      }
    }
    for (const link of document.querySelectorAll('[data-archive-search]')) {
      link.href = state.query.trim() ? '/search/?q=' + encodeURIComponent(state.query.trim()) : '/search/';
    }
    if (priced) priced.checked = state.priced;
    freeButton?.setAttribute('aria-pressed', String(state.free));
    const result = document.getElementById('feed-result');
    if (result) {
      const noun = state.kind === 'news' ? 'local update' : 'event';
      const message = `${visibleCount} ${noun}${visibleCount === 1 ? '' : 's'} · Lee County time`;
      const date = (validDay(state.dateWindow) ? ' · ' + state.dateWindow : '') + (state.priced ? ' · Price listed' : '');
      result.textContent = message + date;
      result.setAttribute('data-base-text', message + date);
    }
    document.dispatchEvent(new Event('leescoop:filtered'));
    const counted = active.filter(card => !card.tile.classList.contains?.('not-saved'));
    for (const button of [...filterPills, ...kindButtons, ...dateButtons]) {
      const area = button.getAttribute('data-filter-category');
      const kind = button.getAttribute('data-filter-kind');
      const when = button.getAttribute('data-filter-date-window');
      const selected = area ? state.category === area : kind ? state.kind === kind : state.kind === 'event' && state.dateWindow === when;
      const count = counted.filter(card => matches(card, area || state.category, kind || (when !== null ? 'event' : state.kind), when ?? state.dateWindow)).length;
      const badge = button.querySelector('[data-count-for], [data-count-kind], [data-count-date-window]');
      if (badge) badge.textContent = String(count);
      if (area) button.hidden = !count && !selected;
      button.setAttribute('aria-pressed', String(selected));
    }
    if (refinements) refinements.hidden = !(state.category || state.query.trim());
    for (const button of refinementButtons) {
      const isArea = button.getAttribute('data-clear-refinement') === 'category';
      const value = isArea ? state.category : state.query.trim();
      button.hidden = !value;
      button.querySelector('span').textContent = isArea ? value : `“${value}”`;
      button.setAttribute('aria-label', `Remove ${isArea ? 'area' : 'keyword'} filter: ${value}`);
    }
    clearAll.hidden = !(state.type || state.priced || state.free || savedOnly() || state.category || state.kind !== 'event' || state.dateWindow || state.query.trim());
    emptyState.hidden = visibleCount > 0;
  }

  document.addEventListener('click', (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    if (target === town) {
      state.category = state.category === 'Fort Myers' ? '' : 'Fort Myers';
      updateView();
      return;
    }
    if (target === freeButton) {
      state.free = !state.free;
      state.kind = 'event';
      updateView();
      return;
    }
    if (target === savedButton) { updateView(); return; }
    const refinement = target.closest('[data-clear-refinement]');
    if (refinement) {
      if (refinement.getAttribute('data-clear-refinement') === 'category') state.category = '';
      else state.query = searchInput.value = '';
      updateView();
      const nextControl = refinementButtons.find(button => !button.hidden) || document.querySelector('.discovery-more summary');
      nextControl?.focus();
      return;
    }
    const filterButton = target.closest('[data-filter-category]');
    if (filterButton instanceof HTMLElement) {
      event.preventDefault();
      const category = filterButton.getAttribute('data-filter-category') || '';
      state.category = state.category === category ? '' : category;
      updateView();
      return;
    }
    const kindButton = target.closest('[data-filter-kind]');
    if (kindButton instanceof HTMLElement) {
      event.preventDefault();
      const kind = kindButton.getAttribute('data-filter-kind') || '';
      state.kind = kind;
      if (state.kind === 'news') { state.dateWindow = ''; state.free = false; state.priced = false; state.type = ''; }
      updateView();
      return;
    }
    const dateButton = target.closest('[data-filter-date-window]');
    if (dateButton instanceof HTMLElement) {
      event.preventDefault();
      const dateWindow = dateButton.getAttribute('data-filter-date-window') || '';
      state.dateWindow = state.dateWindow === dateWindow ? '' : dateWindow;
      state.kind = 'event';
      updateView();
      return;
    }
    if (target.closest('#filter-clear-all') === clearAll) {
      state.category = '';
      state.type = '';
      state.kind = 'event';
      state.dateWindow = '';
      state.query = '';
      state.free = state.priced = false;
      savedButton?.setAttribute('aria-pressed', 'false');
      searchInput.value = '';
      updateView();
      if (searchInput.closest('details')?.open) searchInput.focus();
      else kindButtons[0]?.focus();
    }
  });

  priced?.addEventListener('change', () => {
    state.priced = priced.checked;
    state.kind = 'event';
    updateView();
  });
  outing?.addEventListener('change', () => {
    state.type = outing.value;
    state.kind = 'event';
    updateView();
  });
  dateInput?.addEventListener('change', () => {
    if (dateInput.value && (!validDay(dateInput.value) || !dateInput.checkValidity())) return;
    state.dateWindow = dateInput.value;
    state.kind = 'event';
    updateView();
    dateInput.closest('details').open = false;
    document.getElementById('latest-feed')?.focus();
  });
  document.addEventListener('leescoop:bookmarks', applyFilters);
  monthPicker?.addEventListener('change', () => {
    state.dateWindow = monthPicker.value;
    state.kind = 'event';
    updateView();
  });

  searchInput.addEventListener('input', () => {
    state.query = searchInput.value;
    updateView();
  });

  searchForm.addEventListener('submit', (event) => {
    event.preventDefault();
    state.query = searchInput.value;
    updateView();
    const panel = searchInput.closest('details');
    if (panel) panel.open = false;
    document.getElementById('latest-feed')?.focus();
  });

  restoreView();
  window.addEventListener('popstate', restoreView);
  window.addEventListener('pageshow', restoreView);
  window.addEventListener('leescoop:saves-changed', applyFilters);
  window.addEventListener('storage', applyFilters);
  // Keep date counts and expiry accurate for tabs left open across midnight.
  window.setInterval(applyFilters, 60_000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) applyFilters(); });
})();
