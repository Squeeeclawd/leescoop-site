import { parseShow } from './showtimes';
import { openSavedPlans, SAVED_PLANS_KEY } from './savedPlans';

let savedOnly = false;
const status = document.getElementById('action-status');
const announce = (message: string) => { if (status) status.textContent = message; };
const saved = openSavedPlans(announce);
function renderSaved() {
  document.querySelectorAll<HTMLButtonElement>('[data-save]').forEach(button => {
    const slug = button.dataset.save!;
    const show = parseShow(button.dataset.show);
    const change = saved.has(slug) && show !== undefined && saved.show(slug) !== show;
    const active = saved.has(slug) && !change;
    button.setAttribute('aria-pressed', String(active));
    button.textContent = active ? 'Saved ✓' : change ? 'Update save' : 'Save';
  });
  let count = 0;
  let hasMatches = false;
  document.querySelectorAll<HTMLElement>('.discovery-card').forEach(card => {
    const pin = saved.show(card.dataset.slug!);
    if (pin === undefined) delete card.dataset.savedShow;
    else card.dataset.savedShow = String(pin);
    const excluded = savedOnly && !saved.has(card.dataset.slug!);
    card.classList.toggle('not-saved', excluded);
    if (!card.hidden) {
      hasMatches = true;
      if (!excluded) count++;
    }
  });
  const empty = document.getElementById('saved-empty');
  if (empty) empty.hidden = !savedOnly || count > 0 || !hasMatches;
  const result = document.getElementById('feed-result');
  if (result) result.textContent = savedOnly ? `${count} saved ${count === 1 ? 'item' : 'items'} · this browser` : result.getAttribute('data-base-text') ?? result.textContent;
}
renderSaved();
document.addEventListener('leescoop:show-changed', renderSaved);
document.addEventListener('leescoop:filtered', () => {
  savedOnly = document.getElementById('saved-filter')?.getAttribute('aria-pressed') === 'true';
  renderSaved();
});
function refreshBookmarks() {
  saved.sync();
  renderSaved();
  document.dispatchEvent(new Event('leescoop:bookmarks'));
}
window.addEventListener('pageshow', refreshBookmarks);
window.addEventListener('storage', event => { if (event.key === SAVED_PLANS_KEY || event.key === null) refreshBookmarks(); });
document.getElementById('saved-filter')?.addEventListener('click', event => {
  savedOnly = !savedOnly;
  (event.currentTarget as HTMLElement).setAttribute('aria-pressed', String(savedOnly));
  renderSaved();
});
document.getElementById('filter-clear-all')?.addEventListener('click', () => {
  savedOnly = false;
  document.getElementById('saved-filter')?.setAttribute('aria-pressed', 'false');
  renderSaved();
});
document.addEventListener('click', async event => {
  if (!(event.target instanceof Element)) return;
  const save = event.target.closest<HTMLButtonElement>('[data-save]');
  if (save) {
    const slug = save.dataset.save!;
    const added = saved.toggle(slug, parseShow(save.dataset.show));
    if (saved.persistent) announce(added ? 'Saved on this browser.' : 'Removed from saved.');
    renderSaved();
    document.dispatchEvent(new Event('leescoop:bookmarks'));
  }
  const share = event.target.closest<HTMLButtonElement>('[data-share]');
  if (!share) return;
  const url = new URL(share.dataset.share!, location.origin).href;
  const { title, invite, when } = share.dataset;
  const inviting = invite !== undefined;
  const result = inviting ? share.closest('article')?.querySelector<HTMLElement>('[data-invite-result]') ?? status : status;
  if (result) result.textContent = '';
  const text = inviting ? ['Want to go together?', title, when, invite].filter(Boolean).join('\n') : '';
  const message = text ? text + '\n' + url : url;
  if (navigator.share) {
    try {
      await navigator.share(text ? {title, text, url} : {title, url});
      return;
    } catch (error) {
      if ((error as {name?: string})?.name === 'AbortError') return;
    }
  }
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(message);
      if (result) result.textContent = inviting ? 'Invite copied. Paste it into a message.' : 'Link copied.';
      return;
    }
  } catch { /* Embedded browsers may block clipboard access. */ }
  if (result) {
    result.textContent = inviting ? 'Copy your invite below.' : 'Copy the link below.';
    const input = document.createElement(inviting ? 'textarea' : 'input');
    if (input instanceof HTMLTextAreaElement) input.rows = 5;
    input.value = message;
    input.readOnly = true;
    input.setAttribute('aria-label', inviting ? 'Invitation to copy' : 'Link to share');
    result.append(input);
    input.focus();
    input.select();
  }
});

export {};
