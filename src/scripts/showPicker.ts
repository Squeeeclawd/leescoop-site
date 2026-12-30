import { sessionDateText, type EventSessionData } from '../lib/eventSessions';
import { selectedShow, showCalendar } from '../lib/showtimes';

// Derive the labels, shared link and calendar from the very same organizer session.
export function initShowPicker(story: HTMLElement) {
  if (story.dataset.status) return;
  const sessions: EventSessionData[] = JSON.parse(story.dataset.sessions || '[]');
  const multiple = story.dataset.multiple === 'true';
  const picker = story.querySelector<HTMLSelectElement>('[data-show-picker]');
  const save = story.querySelector<HTMLButtonElement>('[data-save]');
  const invite = story.querySelector<HTMLButtonElement>('[data-invite]');
  const reminder = story.querySelector<HTMLAnchorElement>('[data-reminder]');
  const all = story.querySelector<HTMLAnchorElement>('[data-all-reminders]');
  const warning = story.querySelector<HTMLElement>('[data-show-warning]');
  const dateline = story.querySelector<HTMLElement>('.event-dateline')!;
  const time = story.querySelector<HTMLElement>('[data-time]')!;
  const shareButton = story.querySelector<HTMLButtonElement>('[data-share-button]');
  const slug = story.dataset.slug!;

  function refresh() {
    const now = Date.now();
    const params = new URL(location.href).searchParams;
    const requested = params.getAll('show').length > 1 ? '' : params.get('show');
    const { available, chosen, unavailable } = selectedShow(sessions, requested, now);
    const ended = now >= Number(story.dataset.eventEnds);
    const needsChoice = !ended && unavailable && available.length > 0;
    if (ended) {
      story.querySelector('.story-kind')!.textContent = 'Past event';
      story.querySelector<HTMLElement>('.event-map')?.setAttribute('hidden', '');
    }
    if (warning) {
      warning.hidden = !needsChoice;
      if (needsChoice) warning.textContent = 'That time is no longer available. Choose a new one below.';
    }
    const choose = available.length > 1 || needsChoice;
    if (picker) {
      picker.closest('label')!.hidden = !choose;
      // Remove expired choices, including after an open browser tab crosses midnight.
      for (const option of Array.from(picker.options)) {
        if (option.value && !available.some(row => row.startsAt === Number(option.value))) option.remove();
      }
      picker.value = chosen ? String(chosen.startsAt) : '';
    }
    dateline.hidden = choose;
    time.hidden = choose;
    if (chosen) {
      dateline.textContent = sessionDateText(chosen);
      time.textContent = chosen.timeLabel || 'Check with the organizer for hours';
    }
    const url = new URL(story.dataset.storyUrl!);
    if (chosen && multiple) url.searchParams.set('show', String(chosen.startsAt));
    if (invite) {
      invite.hidden = !chosen;
      invite.dataset.share = url.href;
      invite.dataset.when = chosen ? [sessionDateText(chosen), chosen.timeLabel].filter(Boolean).join(' · ') : '';
    }
    if (shareButton) shareButton.dataset.shareUrl = url.href;
    for (const anchor of story.querySelectorAll<HTMLAnchorElement>('[data-share-block] a')) {
      const link = new URL(anchor.href);
      link.searchParams.set(link.searchParams.has('u') ? 'u' : 'url', url.href);
      anchor.href = link.href;
    }
    if (save) {
      save.hidden = ended || needsChoice;
      if (chosen && multiple) save.dataset.show = String(chosen.startsAt);
      else delete save.dataset.show;
    }
    if (reminder) {
      reminder.hidden = !chosen;
      if (chosen && multiple) {
        reminder.href = showCalendar(slug, chosen.startsAt);
        reminder.textContent = 'Add this date';
        reminder.setAttribute('aria-label', 'Add to calendar · ' + sessionDateText(chosen) + ' ' + chosen.timeLabel);
      }
    }
    if (all) all.hidden = !chosen;
    document.dispatchEvent(new Event('leescoop:show-changed'));
  }

  picker?.addEventListener('change', () => {
    const url = new URL(location.href);
    url.searchParams.set('show', picker.value);
    try { history.replaceState(history.state, '', url); }
    catch { location.assign(url); return; }
    const status = document.getElementById('action-status');
    if (status) status.textContent = '';
    refresh();
  });
  refresh();
  window.addEventListener('popstate', refresh);
  window.addEventListener('pageshow', refresh);
  document.addEventListener('visibilitychange', refresh);
  window.setInterval(refresh, 60_000);
}
