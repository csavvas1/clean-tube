export function watchHrefFrom(href, origin) {
  if (!href || typeof href !== 'string') return null;
  let u;
  try { u = new URL(href, origin); } catch { return null; }
  if (u.origin !== origin) return null;
  let id = null;
  if (u.pathname === '/watch') id = u.searchParams.get('v');
  else {
    const m = u.pathname.match(/^\/shorts\/([\w-]{6,})/);
    if (m) id = m[1];
  }
  if (!id || !/^[\w-]{6,}$/.test(id)) return null;
  const out = new URLSearchParams({ v: id });
  const t = u.pathname === '/watch' && u.searchParams.get('t');
  if (t) out.set('t', t);
  return `/watch?${out}`;
}

export function startFrameMode(win) {
  const origin = win.location.origin;
  win.addEventListener('click', (e) => {
    const a = e.target && typeof e.target.closest === 'function' ? e.target.closest('a[href]') : null;
    if (!a) return;
    const href = watchHrefFrom(a.getAttribute('href'), origin);
    if (!href) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    win.parent.postMessage({ ct: 'play', href }, origin);
  }, true);
  // Videos only play in the parent; feed previews here would waste data and fight for audio.
  if (win.document) {
    win.document.addEventListener('play', (e) => {
      if (e.target && e.target.tagName === 'VIDEO') e.target.pause();
    }, true);
  }
}
