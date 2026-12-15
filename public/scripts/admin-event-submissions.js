(() => {
  const root = document.querySelector('[data-admin-event-submissions]');
  if (!(root instanceof HTMLElement)) return;

  const escapeHtml = (value) => String(value || '').replace(/[&<>"]/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;'
  }[char]));

  const linkHtml = (url, label) => {
    if (!/^https?:\/\//i.test(url || '')) return '';
    return `<a class="read-link" href="${escapeHtml(url)}" target="_blank" rel="noopener">${escapeHtml(label)}</a>`;
  };

  const formatBytes = (bytes) => {
    const number = Number(bytes || 0);
    if (!Number.isFinite(number) || number <= 0) return '';
    if (number >= 1024 * 1024) return `${(number / 1024 / 1024).toFixed(1)} MB`;
    return `${Math.max(1, Math.round(number / 1024))} KB`;
  };

  const imageHtml = (item) => {
    const preference = item.imagePreference === 'provided' ? 'Submitter provided image' : 'Generate LeeScoop image';
    const uploadDetails = [
      item.imageUploadName,
      item.imageUploadWidth && item.imageUploadHeight ? `${item.imageUploadWidth} × ${item.imageUploadHeight}px` : '',
      formatBytes(item.imageUploadSize)
    ].filter(Boolean).join(' · ');
    const links = [
      linkHtml(item.imageUrl, 'Image / flyer link'),
      item.imageUploadDataUrl ? `<a class="read-link" href="${escapeHtml(item.imageUploadDataUrl)}" download="${escapeHtml(item.imageUploadName || 'event-image')}">Download uploaded image</a>` : ''
    ].filter(Boolean).join(' · ');
    const preview = item.imageUploadDataUrl
      ? `<figure class="admin-event-image-preview"><img src="${escapeHtml(item.imageUploadDataUrl)}" alt="Uploaded event image" loading="lazy"><figcaption>${escapeHtml(uploadDetails || 'Uploaded image')}</figcaption></figure>`
      : '';
    return `
      <div><dt>Image</dt><dd>${escapeHtml(preference)}${uploadDetails ? `<br>${escapeHtml(uploadDetails)}` : ''}${item.imageNotes ? `<br>${escapeHtml(item.imageNotes)}` : ''}${links ? `<br>${links}` : ''}${preview}</dd></div>
    `;
  };

  const render = (submissions) => {
    if (!submissions.length) {
      root.innerHTML = '<p class="small-note">No event submissions yet.</p>';
      return;
    }
    root.innerHTML = submissions.map((item) => `
      <article class="admin-event-submission-card">
        <div class="admin-event-submission-topline">
          <div>
            <p class="eyebrow">${escapeHtml(item.paymentStatus)} · ${escapeHtml(item.status)}</p>
            <h2>${escapeHtml(item.eventName)}</h2>
          </div>
          <time>${escapeHtml(item.eventDate)}${item.eventTime ? ` · ${escapeHtml(item.eventTime)}` : ''}</time>
        </div>
        <dl>
          <div><dt>Where</dt><dd>${escapeHtml(item.venue)}${item.city ? ` · ${escapeHtml(item.city)}` : ''}${item.address ? `<br>${escapeHtml(item.address)}` : ''}</dd></div>
          <div><dt>Organizer</dt><dd>${escapeHtml(item.organizerName)} · ${escapeHtml(item.organizerEmail || 'Contact missing · check the original payment record')}${item.organizerPhone ? ` · ${escapeHtml(item.organizerPhone)}` : ''}</dd></div>
          <div><dt>Description</dt><dd>${escapeHtml(item.description)}</dd></div>
          ${imageHtml(item)}
          ${item.notes ? `<div><dt>Notes</dt><dd>${escapeHtml(item.notes)}</dd></div>` : ''}
          <div><dt>Links</dt><dd>${[linkHtml(item.eventUrl, 'Event page'), linkHtml(item.ticketUrl, 'Tickets / RSVP')].filter(Boolean).join(' · ') || '—'}</dd></div>
        </dl>
        ${item.paymentStatus === 'paid' && item.status === 'paid_pending_review' ?
          `<button type="button" data-review="queued_for_article" data-id="${escapeHtml(item.id)}">Accept for writing</button>
           <button type="button" data-review="rejected" data-id="${escapeHtml(item.id)}">Decline</button>` :
          item.paymentStatus === 'paid' && item.status === 'queued_for_article' ?
          `<button type="button" data-review="published" data-id="${escapeHtml(item.id)}">Record as published</button>` : ''}
      </article>
    `).join('');
  };

  root.addEventListener('click', async event => {
    const btn = event.target.closest('button[data-review]');
    if (!btn || !confirm('Record “' + btn.textContent + '” for this submission? This only updates the review queue.')) return;
    btn.disabled = true;
    try {
      const res = await fetch('/api/admin/event-submissions',{method:'POST',headers:{'content-type':'application/json'},
        body:JSON.stringify({id:btn.dataset.id,status:btn.dataset.review})});
      const result = await res.json();
      if (!res.ok || !result.ok) throw Error(result.error || 'Could not update review.');
      location.reload();
    } catch (error) { btn.disabled = false; alert(error.message); }
  });

  fetch('/api/admin/event-submissions?limit=100', { headers: { accept: 'application/json' } })
    .then(async (response) => {
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) throw new Error(data.error || 'Unable to load event submissions.');
      render(data.submissions || []);
    })
    .catch((error) => {
      root.innerHTML = `<p class="small-note">${escapeHtml(error.message || 'Unable to load event submissions.')}</p>`;
    });
})();
