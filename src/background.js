import { player, findVideo } from './util.js';

let realHiddenAt = 0;
let lastUserAt = 0;

const USER_MS = 1000;
const HIDDEN_MS = 2000;

export function markUserPause() {
  lastUserAt = Date.now();
}

// iOS may fire the lock-screen pause before visibilitychange, so "hidden" counts a little after the pause too.
export function shouldResume({ ended, now, lastUserAt: user, hidden, hiddenAt }) {
  if (ended || now - user < USER_MS) return false;
  return hidden || now - hiddenAt < HIDDEN_MS;
}

export function installVisibilityOverride(win) {
  const doc = win.document;
  const desc = Object.getOwnPropertyDescriptor(win.Document.prototype, 'hidden');
  const realHidden = () => (desc && desc.get ? desc.get.call(doc) : false);

  const force = (name, value) => {
    try { Object.defineProperty(doc, name, { configurable: true, get: () => value }); } catch (e) { /* ignore */ }
  };
  force('hidden', false);
  force('webkitHidden', false);
  force('visibilityState', 'visible');
  force('webkitVisibilityState', 'visible');
  try { doc.hasFocus = () => true; } catch (e) { /* ignore */ }

  let interrupted = null;
  const resume = (v) => { if (v.paused && !v.ended) v.play().catch(() => {}); };
  const check = (v) => shouldResume({
    ended: v.ended, now: Date.now(), lastUserAt, hidden: realHidden(), hiddenAt: realHiddenAt,
  });

  const swallow = (e) => {
    if (e.type !== 'blur') {
      if (realHidden()) {
        realHiddenAt = Date.now();
      } else if (interrupted) {
        // Back from lock/background: finish any resume iOS deferred.
        const v = interrupted;
        interrupted = null;
        if (Date.now() - lastUserAt >= USER_MS) resume(v);
      }
    }
    if (e.type === 'blur' && e.target !== win) return;
    e.stopImmediatePropagation();
  };
  for (const t of ['visibilitychange', 'webkitvisibilitychange', 'blur']) {
    win.addEventListener(t, swallow, true);
  }

  for (const t of ['touchend', 'click', 'keydown']) {
    doc.addEventListener(t, (e) => { if (e.isTrusted) lastUserAt = Date.now(); }, true);
  }

  doc.addEventListener('pause', (e) => {
    const v = e.target;
    if (!v || v.tagName !== 'VIDEO') return;
    if (check(v)) {
      interrupted = v;
      resume(v);
    } else if (!v.ended && Date.now() - lastUserAt >= USER_MS) {
      // Visibility may change just after the pause; look again once it has.
      setTimeout(() => { if (check(v)) { interrupted = v; resume(v); } }, 500);
    }
  }, true);
}

export function setupMediaSession(video, videoId) {
  const ms = navigator.mediaSession;
  if (!ms || !video) return;
  const p = player();
  const data = (p && p.getVideoData && p.getVideoData()) || {};
  ms.metadata = new MediaMetadata({
    title: data.title || document.title.replace(/ - YouTube$/, ''),
    artist: data.author || '',
    artwork: [{ src: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`, sizes: '480x360', type: 'image/jpeg' }],
  });
  const set = (action, fn) => { try { ms.setActionHandler(action, fn); } catch (e) { /* unsupported */ } };
  // YouTube may swap the <video> element; resolve it per action instead of capturing it.
  const v = () => findVideo() || video;
  set('play', () => v().play());
  set('pause', () => { markUserPause(); v().pause(); });
  set('seekbackward', (d) => { const x = v(); x.currentTime = Math.max(0, x.currentTime - ((d && d.seekOffset) || 10)); });
  set('seekforward', (d) => { const x = v(); x.currentTime = Math.min(x.duration || Infinity, x.currentTime + ((d && d.seekOffset) || 10)); });
  set('seekto', (d) => { if (d && typeof d.seekTime === 'number') v().currentTime = d.seekTime; });
}
