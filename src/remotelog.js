// Firebase Realtime Database REST endpoint; empty string disables remote logging.
export const LOG_URL = 'https://clean-tube-bab8e-default-rtdb.europe-west1.firebasedatabase.app';

const FLUSH_MS = 4000;
const MAX_EVENTS = 400;

export function dayKey(d = new Date()) {
  return d.toISOString().slice(0, 10);
}

export function createRemoteLog({ fetch, url, now = Date.now, rand = Math.random }) {
  const sid = rand().toString(36).slice(2, 10);
  const t0 = now();
  const queue = [];
  let seq = 0;
  let timer = null;

  function flush() {
    if (timer) { clearTimeout(timer); timer = null; }
    if (!queue.length) return;
    const body = JSON.stringify({ s: sid, at: { '.sv': 'timestamp' }, e: queue.splice(0) });
    try {
      const r = fetch(`${url}/logs/${dayKey(new Date(now()))}.json`, {
        method: 'POST', body, keepalive: true, credentials: 'omit',
      });
      if (r && typeof r.catch === 'function') r.catch(() => {});
    } catch { /* offline or blocked */ }
  }

  function log(ev, data) {
    if (seq >= MAX_EVENTS) return;
    const e = { n: seq++, ms: now() - t0, ev };
    if (data !== undefined) e.d = data;
    queue.push(e);
    if (!timer) timer = setTimeout(flush, FLUSH_MS);
  }

  return { sid, log, flush };
}

let active = null;

export function startRemoteLog(win, meta) {
  if (active || !LOG_URL || typeof win.fetch !== 'function') return;
  // Keep the native fetch: YouTube may wrap window.fetch later.
  const f = win.fetch.bind(win);
  active = createRemoteLog({ fetch: f, url: LOG_URL });
  active.log('boot', meta);
  win.addEventListener('pagehide', active.flush);
  // The visibility override swallows this event and fakes the state, so read the prototype getter at window capture.
  const desc = win.Document && Object.getOwnPropertyDescriptor(win.Document.prototype, 'hidden');
  const doc = win.document;
  win.addEventListener('visibilitychange', () => {
    const hidden = desc && desc.get ? desc.get.call(doc) : doc.hidden;
    if (hidden) active.flush();
  }, true);
}

export function rlog(ev, data) {
  if (active) active.log(ev, data);
}

// iOS can freeze the page right after hiding, stranding anything still queued.
export function rflush() {
  if (active) active.flush();
}

// Anonymous destination: first path segment on-site, host off-site, never IDs or queries.
export function pathTag(href, origin) {
  if (!href || typeof href !== 'string') return null;
  let u;
  try { u = new URL(href, origin); } catch { return null; }
  if (!/^https?:$/.test(u.protocol)) return u.protocol;
  if (u.origin !== origin) return u.host;
  const seg = u.pathname.split('/')[1] || '';
  return `/${seg.startsWith('@') ? '@' : seg}`;
}

export function watchOpens(win, where, log) {
  const origin = win.location.origin;
  if (typeof win.open === 'function') {
    const open = win.open;
    win.open = function (url, target, ...rest) {
      log('open', { to: pathTag(url == null ? '' : String(url), origin), tgt: target || null, in: where });
      return open.call(this, url, target, ...rest);
    };
  }
  win.document.addEventListener('click', (e) => {
    const a = e.target && typeof e.target.closest === 'function' ? e.target.closest('a[href]') : null;
    if (!a || !a.target || a.target === '_self') return;
    log('blank-link', { to: pathTag(a.getAttribute('href'), origin), tgt: a.target, in: where });
  }, true);
}
