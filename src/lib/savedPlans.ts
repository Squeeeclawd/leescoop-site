import { parseShow } from './showtimes.ts';

// Keep the original array of bookmarks and write each time alongside its slug atomically.
// A legacy slug follows the next date. A slug?show=... pins one specific performance.
export const SAVED_PLANS_KEY = 'leescoop:saved:v1';

export function openSavedPlans(onStorageError?: (message: string) => void) {
  const saved = new Map<string, number | undefined>();
  // A null edit removes the bookmark, undefined saves the whole event.
  const pending = new Map<string, number | undefined | null>();
  let persistent = true;

  function apply(slug: string, show: number | undefined | null) {
    if (show === null) saved.delete(slug);
    else saved.set(slug, show);
  }

  function sync() {
    try {
      const value: unknown = JSON.parse(localStorage.getItem(SAVED_PLANS_KEY) ?? '[]');
      if (!Array.isArray(value)) throw new Error('Invalid bookmark list');
      saved.clear();
      for (const key of value) {
        if (typeof key !== 'string' || !key) continue;
        const [slug, param] = key.split('?show=');
        if (!slug) continue;
        if (param === undefined) saved.set(slug, undefined);
        else if (parseShow(param) !== undefined) saved.set(slug, parseShow(param));
      }
      pending.forEach((show, slug) => apply(slug, show));
      persistent = !pending.size;
    } catch {
      persistent = false;
      onStorageError?.('Browser storage unavailable. Saves may last for this page only.');
    }
  }

  function change(slug: string, requested?: boolean, show?: number) {
    sync();
    // Switching performances updates the existing save instead of removing it.
    const active = requested ?? (!saved.has(slug) || (show !== undefined && saved.get(slug) !== show));
    const value = active ? show : null;
    apply(slug, value);
    pending.set(slug, value);
    try {
      const keys = [...saved].map(([id, at]) => at === undefined ? id : id + '?show=' + at);
      localStorage.setItem(SAVED_PLANS_KEY, JSON.stringify(keys));
      pending.clear();
      persistent = true;
    } catch {
      persistent = false;
      onStorageError?.('Storage unavailable or full. Your change lasts on this page only.');
    }
    window.dispatchEvent(new Event('leescoop:saves-changed'));
    return active;
  }

  sync();
  return {
    sync,
    slugs: () => [...saved.keys()],
    shows: (): ReadonlyMap<string, number> => new Map([...saved].filter((entry): entry is [string, number] => entry[1] !== undefined)),
    has: (slug: string) => saved.has(slug),
    show: (slug: string) => saved.get(slug),
    get persistent() { return persistent; },
    toggle: (slug: string, show?: number) => change(slug, undefined, show),
    add: (slug: string, show?: number) => change(slug, true, show),
    remove: (slug: string) => change(slug, false)
  };
}
