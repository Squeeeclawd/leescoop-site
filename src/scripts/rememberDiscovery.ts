// Store the return destination in this tab, leaving shared article URLs clean.
document.addEventListener('click', event => {
  if (!(event.target instanceof Element)) return;
  const story = event.target.closest<HTMLAnchorElement>('a[data-story]');
  if (!story || story.origin !== location.origin) return;
  const id = story.closest('article')?.id;
  const fragment = id ? '#' + id : location.hash;
  try { sessionStorage.setItem('leescoop-return', location.pathname + location.search + fragment); }
  catch { /* Browsing and native Back still work when storage is disabled. */ }
});
