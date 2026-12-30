import type { PlannerEntry } from './planner.ts';
import { groupLink, sendToGroup } from './groupPlans.ts';

export function mountGroupChooser(root: HTMLElement) {
  const launch = root.querySelector<HTMLElement>('[data-group-launch]')!;
  const hint = launch.querySelector<HTMLElement>('[data-group-hint]')!;
  const open = launch.querySelector<HTMLButtonElement>('[data-group-open]')!;
  const sheet = root.querySelector<HTMLDialogElement>('[data-group-sheet]')!;
  const choices = sheet.querySelector<HTMLElement>('[data-choices]')!;
  const template = root.querySelector<HTMLTemplateElement>('#group-option')!;
  const count = sheet.querySelector<HTMLElement>('[data-choice-count]')!;
  const send = sheet.querySelector<HTMLButtonElement>('[data-send-list]')!;
  const copy = sheet.querySelector<HTMLButtonElement>('[data-copy-list]')!;
  const status = sheet.querySelector<HTMLElement>('[data-share-status]')!;
  let eligible: PlannerEntry[] = [];
  const selected = new Set<string>();
  const id = (entry: PlannerEntry) => entry.slug + '.' + entry.startsAt;

  function updateCount() {
    const total = selected.size;
    count.textContent = total + ' selected' + (total === 3 ? ' · Deselect one to switch.' : '');
    send.disabled = copy.disabled = total < 2 || total > 3;
    for (const input of choices.querySelectorAll('input')) input.disabled = !input.checked && total >= 3;
  }

  function populate() {
    choices.replaceChildren(...eligible.map(entry => {
      const row = template.content.cloneNode(true) as DocumentFragment;
      const box = row.querySelector('input')!;
      box.value = id(entry);
      box.checked = selected.has(box.value);
      row.querySelector('[data-choice-title]')!.textContent = entry.title;
      row.querySelector('[data-choice-date]')!.textContent = [entry.dateText, entry.schedule].filter(Boolean).join(' · ');
      row.querySelector('[data-choice-place]')!.textContent = [entry.place, entry.cost].filter(Boolean).join(' · ');
      return row;
    }));
    status.replaceChildren();
    updateCount();
  }

  choices.addEventListener('change', event => {
    const box = event.target;
    if (!(box instanceof HTMLInputElement)) return;
    if (box.checked) selected.add(box.value);
    else selected.delete(box.value);
    status.replaceChildren();
    updateCount();
  });
  open.addEventListener('click', () => {
    selected.clear();
    populate();
    sheet.showModal();
    choices.scrollTop = 0;
  });
  sheet.querySelector('[data-group-close]')!.addEventListener('click', () => sheet.close());
  function share(copyOnly: boolean) {
    const picks = eligible.filter(entry => selected.has(id(entry)));
    const link = groupLink(picks, location.origin);
    if (!link || picks.some(p => (p.sessions?.find(s => s.startsAt === p.startsAt)?.endsAt ?? p.endsAt ?? 0) <= Date.now())) {
      status.textContent = 'These dates have changed. Close this window and choose again.';
      return;
    }
    void sendToGroup('Who’s in? | LeeScoop', 'Which outing sounds good? Send your vote back to this chat.', link, status, copyOnly);
  }
  send.addEventListener('click', () => share(false));
  copy.addEventListener('click', () => share(true));

  return (upcoming: readonly PlannerEntry[]) => {
    const next = upcoming.filter(p => p.startsAt !== null && p.endsAt !== null);
    const changed = next.map(id).join() !== eligible.map(id).join();
    eligible = next;
    launch.hidden = !eligible.length;
    open.hidden = eligible.length < 2;
    hint.textContent = eligible.length < 2 ? 'Save one more outing to share options with friends.'
      : 'Pick two or three outings and ask friends to vote in your group chat.';
    if (!sheet.open || !changed) return;
    if (eligible.length < 2) { sheet.close(); return; }
    for (const key of selected) if (!eligible.some(entry => id(entry) === key)) selected.delete(key);
    populate();
  };
}
