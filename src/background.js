import { player, findVideo } from './util.js';
import { rlog, rflush } from './remotelog.js';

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

const PENDING_MS = 4000;

// Locking from fullscreen pauses the video ~2s before the page reports hidden.
export function resumeOnHide({ paused, ended, pausedAt, now, lastUserAt: user }) {
  if (!paused || ended) return false;
  return now - pausedAt < PENDING_MS && pausedAt - user >= USER_MS;
}

const FS_REPEAT_MS = 10000;
// A lit screen draws ~15 frames in 250ms; a locked one draws none.
const FS_PROBE_MS = 250;

// Locking from native fullscreen never fires visibilitychange; a page that stopped drawing and lost focus is the tell.
// One auto-resume per 10s, so a deliberate second pause is never fought.
export function fsLockResume({ paused, ended, raf, focus, pausedAt, lastUserAt: user, lastAutoAt = 0 }) {
  if (!paused || ended || pausedAt - lastAutoAt < FS_REPEAT_MS) return false;
  return raf === 0 && focus === false && pausedAt - user >= USER_MS;
}

// The lock blurs the window ~150ms after its pause, so a blur that close stands in for the 1s dark-screen probe.
export function lockBlur({ pausedAt, blurAt }) {
  const d = blurAt - pausedAt;
  return d >= -500 && d <= 700;
}

// YouTube's "still watching?" check compares now against _lact, its last user-activity stamp.
export function installKeepAlive(win) {
  win.setInterval(() => { win._lact = Date.now(); }, 30000);
}

export const YOU_THERE_RENDERERS = 'ytm-you-there-renderer, yt-you-there-renderer';
export const YOU_THERE_DIALOGS = '[role="dialog"], dialog, ytm-dialog, tp-yt-paper-dialog, bottom-sheet-container';
const YOU_THERE_TEXT = /continue watching|still watching/i;

export function youThereButton(root) {
  const last = (n) => { const b = n.querySelectorAll('button'); return b.length ? b[b.length - 1] : null; };
  for (const n of root.querySelectorAll(YOU_THERE_RENDERERS)) { const b = last(n); if (b) return b; }
  for (const n of root.querySelectorAll(YOU_THERE_DIALOGS)) {
    if (YOU_THERE_TEXT.test(n.textContent || '')) { const b = last(n); if (b) return b; }
  }
  return null;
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
  let pending = null;
  const resume = (v, why) => {
    if (!v.paused || v.ended) return;
    const done = (d) => { rlog('bg-play', { why, h: realHidden(), ...d }); rflush(); };
    v.play().then(() => done({ ok: true }), (e) => done({ ok: false, err: e && e.name }));
  };
  const check = (v) => shouldResume({
    ended: v.ended, now: Date.now(), lastUserAt, hidden: realHidden(), hiddenAt: realHiddenAt,
  });
  const ago = (t) => Math.min(99999, Date.now() - t);
  const state = (v) => ({ h: realHidden(), hid: ago(realHiddenAt), usr: ago(lastUserAt), pm: v.webkitPresentationMode || null });

  // Diagnostics: locking from native fullscreen pauses without hiding the page; find what tells it from a tap.
  const focusFn = win.Document.prototype.hasFocus;
  const realFocus = () => (typeof focusFn === 'function' ? focusFn.call(doc) : null);
  let blurAt = 0;
  let probed = null;
  let lastAutoAt = 0;
  let fsPending = null;
  const probe = (v) => {
    const at = Date.now();
    probed = { v, at };
    let raf = 0;
    let done = false;
    const tick = () => { raf++; if (Date.now() - at < FS_PROBE_MS) win.requestAnimationFrame(tick); };
    win.requestAnimationFrame(tick);
    const decide = (early) => {
      if (done) return;
      done = true;
      fsPending = null;
      const focus = realFocus();
      const go = fsLockResume({ paused: v.paused, ended: v.ended, raf: early ? 0 : raf, focus, pausedAt: at, lastUserAt, lastAutoAt });
      rlog('fs-probe', { raf, early, blur: blurAt >= at - 1000 ? blurAt - at : null, focus, paused: v.paused, pm: v.webkitPresentationMode || null, act: go ? 'resume' : 'keep' });
      if (go) { lastAutoAt = Date.now(); interrupted = v; resume(v, early ? 'fslock-blur' : 'fslock'); }
      rflush();
    };
    fsPending = { at, decide };
    if (lockBlur({ pausedAt: at, blurAt })) win.setTimeout(() => decide(true), 0);
    win.setTimeout(() => decide(false), FS_PROBE_MS);
  };
  const life = (e) => { rlog('life', { t: e.type, h: realHidden(), focus: realFocus() }); rflush(); };
  win.addEventListener('pagehide', life, true);
  win.addEventListener('pageshow', life, true);
  win.addEventListener('focus', (e) => { if (e.target === win) life(e); }, true);
  doc.addEventListener('freeze', life, true);
  doc.addEventListener('resume', life, true);

  const swallow = (e) => {
    if (e.type === 'blur' && e.target === win) {
      blurAt = Date.now();
      life(e);
      if (fsPending && lockBlur({ pausedAt: fsPending.at, blurAt })) fsPending.decide(true);
    }
    if (e.type !== 'blur') {
      rlog('vis', { h: realHidden(), ip: interrupted ? interrupted.paused : null });
      if (realHidden()) {
        realHiddenAt = Date.now();
        const p = pending;
        pending = null;
        if (p) {
          const go = resumeOnHide({ paused: p.v.paused, ended: p.v.ended, pausedAt: p.at, now: realHiddenAt, lastUserAt });
          rlog('bg-hide', { ago: ago(p.at), usr: ago(lastUserAt), paused: p.v.paused, pm: p.v.webkitPresentationMode || null, act: go ? 'resume' : 'keep' });
          if (go) { interrupted = p.v; resume(p.v, 'hidden'); }
        }
        rflush();
      } else if (interrupted) {
        // Back from lock/background: finish any resume iOS deferred.
        const v = interrupted;
        interrupted = null;
        if (Date.now() - lastUserAt >= USER_MS) resume(v, 'return');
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

  for (const t of ['play', 'playing']) {
    doc.addEventListener(t, (e) => {
      if (!e.target || e.target.tagName !== 'VIDEO') return;
      if (realHidden()) { rlog('bg-ev', { t, hid: ago(realHiddenAt) }); rflush(); }
      if (t === 'play' && probed && probed.v === e.target) {
        rlog('replay', { after: ago(probed.at), usr: ago(lastUserAt), focus: realFocus(), pm: e.target.webkitPresentationMode || null });
        rflush();
        probed = null;
      }
    }, true);
  }

  doc.addEventListener('pause', (e) => {
    const v = e.target;
    if (!v || v.tagName !== 'VIDEO') return;
    if (check(v)) {
      rlog('bg-pause', { ...state(v), act: 'resume' });
      interrupted = v;
      resume(v, 'pause');
    } else if (!v.ended && Date.now() - lastUserAt >= USER_MS) {
      rlog('bg-pause', { ...state(v), act: 'later' });
      pending = { v, at: Date.now() };
      if (v.webkitPresentationMode === 'fullscreen') probe(v);
      // Visibility may change just after the pause; look again once it has.
      setTimeout(() => {
        if (check(v)) { rlog('bg-pause2', { ...state(v), act: 'resume' }); interrupted = v; resume(v, 'later'); return; }
        rlog('bg-pause2', { ...state(v), act: 'keep' });
        const yes = youThereButton(doc);
        if (yes) { yes.click(); resume(v, 'youthere'); rlog('youthere'); }
      }, 500);
    } else {
      rlog('bg-pause', { ...state(v), act: v.ended ? 'ended' : 'user' });
    }
  }, true);
}

const claimed = new WeakMap();

// YouTube re-registers every media action on each player state change, clearing next/previous.
export function claimActions(ms, handlers) {
  let c = claimed.get(ms);
  if (!c) {
    const orig = ms.setActionHandler.bind(ms);
    const own = new Map();
    ms.setActionHandler = (a, fn) => orig(a, own.has(a) ? own.get(a) : fn);
    c = { orig, own };
    claimed.set(ms, c);
  }
  for (const [a, fn] of Object.entries(handlers)) {
    try { c.orig(a, fn); c.own.set(a, fn); } catch (e) { /* unsupported */ }
  }
}

const RESTART_S = 3;

export function autoplayId(data) {
  const r = data && data.contents && data.contents.singleColumnWatchNextResults;
  const sets = r && r.autoplay && r.autoplay.autoplay && r.autoplay.autoplay.sets;
  const ep = Array.isArray(sets) && sets[0] && sets[0].autoplayVideo && sets[0].autoplayVideo.watchEndpoint;
  return (ep && ep.videoId) || null;
}

// nextVideo() is a no-op outside a playlist, so fall back to the up-next video.
export function goNext(p, doc) {
  const list = p && typeof p.getPlaylist === 'function' ? p.getPlaylist() : null;
  if (list && list.length && typeof p.nextVideo === 'function') { p.nextVideo(); return; }
  const w = doc.querySelector('ytm-watch');
  const id = autoplayId(w && w.data);
  const app = doc.querySelector('ytm-app');
  if (!id || !app) return;
  // YouTube routes clicks on in-app watch links as SPA navigation, keeping playback alive.
  const a = doc.createElement('a');
  a.href = `/watch?v=${id}`;
  app.appendChild(a);
  a.click();
  a.remove();
}

// Music-player convention: "previous" restarts the track unless already at its start.
export function goPrevious(p, v) {
  const index = p && typeof p.getPlaylistIndex === 'function' ? p.getPlaylistIndex() : -1;
  if (v.currentTime <= RESTART_S && index > 0 && typeof p.previousVideo === 'function') p.previousVideo();
  else v.currentTime = 0;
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
  // YouTube may swap the <video> element; resolve it per action instead of capturing it.
  const v = () => findVideo() || video;
  claimActions(ms, {
    play: () => v().play(),
    pause: () => { markUserPause(); v().pause(); },
    seekbackward: (d) => { const x = v(); x.currentTime = Math.max(0, x.currentTime - ((d && d.seekOffset) || 10)); },
    seekforward: (d) => { const x = v(); x.currentTime = Math.min(x.duration || Infinity, x.currentTime + ((d && d.seekOffset) || 10)); },
    seekto: (d) => { if (d && typeof d.seekTime === 'number') v().currentTime = d.seekTime; },
    nexttrack: () => goNext(player(), document),
    previoustrack: () => goPrevious(player(), v()),
  });
}
