import { el, addStyle, findVideo, player, currentVideoId } from './util.js';
import { watchHrefFrom } from './frame.js';
import { dbg } from './debug.js';
import { attachSwipe, shouldComplete, rectTransform, fitRect, needsRefit, barShift } from './gesture.js';
import { rlog } from './remotelog.js';

const BAR_H = '90px';
const INSET = 'env(safe-area-inset-bottom, 0px)';
const ANIM_MS = 260;
const EASE = 'cubic-bezier(.2,.8,.2,1)';

export const DOCK_CSS = `
html.ct-docked, html.ct-docked body { overflow: hidden !important; }
html.ct-docked #player-container-id {
  position: fixed !important; left: 0 !important; top: auto !important; bottom: ${INSET} !important;
  width: 160px !important; height: 90px !important; z-index: 10000 !important;
  background: #000 !important; transform: none !important;
}
html.ct-docked #player-container-id #player,
html.ct-docked #player-container-id #movie_player,
html.ct-docked #player-container-id .html5-video-container {
  width: 160px !important; height: 90px !important; min-height: 0 !important; padding: 0 !important;
}
html.ct-docked #player-container-id video {
  width: 160px !important; height: 90px !important; left: 0 !important; top: 0 !important;
  object-fit: contain !important;
}
#ct-dock-tap { display: none; }
html.ct-docked #ct-dock-tap {
  display: block; position: absolute; inset: 0; z-index: 100; cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}
#ct-browse {
  position: fixed; top: 0; left: 0; width: 100%; height: calc(100% - ${BAR_H} - ${INSET});
  border: 0; z-index: 9998; background: #fff; visibility: hidden; pointer-events: none;
}
html.ct-docked #ct-browse { visibility: visible; pointer-events: auto; }
#ct-dockbar {
  position: fixed; left: 0; right: 0; bottom: 0; height: calc(${BAR_H} + ${INSET});
  padding: 0 8px ${INSET} 168px; box-sizing: border-box;
  display: flex; align-items: center; gap: 4px; z-index: 9999;
  background: #0f0f0f; color: #fff; font: 500 14px/1.3 -apple-system, system-ui, sans-serif;
}
#ct-dock-title {
  flex: 1; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical;
  cursor: pointer; -webkit-tap-highlight-color: transparent;
}
#ct-inset-probe {
  position: fixed; left: 0; bottom: ${INSET}; width: 0; height: 0; visibility: hidden; pointer-events: none;
}
html.ct-dragging #player-container-id { z-index: 10000 !important; transform-origin: 0 0 !important; will-change: transform; }
html.ct-dragging #ct-browse { visibility: visible; opacity: var(--ct-o, 1); }
html.ct-dragging #ct-dockbar {
  opacity: var(--ct-o, 1); transform: translate3d(0, var(--ct-bar-y, 0px), 0); will-change: transform, opacity;
}
html.ct-settling #ct-browse { transition: opacity ${ANIM_MS}ms ${EASE}; }
html.ct-settling #ct-dockbar { transition: opacity ${ANIM_MS}ms ${EASE}, transform ${ANIM_MS}ms ${EASE}; }
#ct-dockbar button {
  width: 44px; height: 44px; border: 0; background: transparent; color: #fff; font-size: 20px;
  cursor: pointer; -webkit-tap-highlight-color: transparent;
}
`;

let inited = false;
let dockBar = null;
let fullRect = null;
let gest = null;

export function isDocked() {
  return document.documentElement.classList.contains('ct-docked');
}

function relayout() {
  try { window.dispatchEvent(new Event('resize')); } catch (e) { /* ignore */ }
}

function titleText() {
  const p = player();
  const d = p && p.getVideoData ? p.getVideoData() : null;
  return (d && d.title) || document.title.replace(/ - YouTube$/, '');
}

function syncBar() {
  const bar = document.getElementById('ct-dockbar');
  if (!bar) return;
  const v = findVideo();
  bar.querySelector('#ct-dock-play').textContent = v && !v.paused ? '❚❚' : '▶';
  bar.querySelector('#ct-dock-title').textContent = titleText();
}

function togglePlay() {
  const v = findVideo();
  if (!v) return;
  if (v.paused) v.play().catch(() => {});
  else v.pause();
}

function buildBar() {
  const bar = el('div', { id: 'ct-dockbar' });
  const title = el('div', { id: 'ct-dock-title' });
  const play = el('button', { id: 'ct-dock-play', type: 'button', 'aria-label': 'Play/pause' });
  const close = el('button', { id: 'ct-dock-close', type: 'button', 'aria-label': 'Close mini player' }, '✕');
  title.addEventListener('click', () => animateUndock());
  play.addEventListener('click', (e) => { e.stopPropagation(); togglePlay(); syncBar(); });
  close.addEventListener('click', (e) => { e.stopPropagation(); closeMini(); });
  bar.append(title, play, close);
  attachDockGestures(bar);
  return bar;
}

function ensureTapLayer(host) {
  if (host.querySelector('#ct-dock-tap')) return;
  const tap = el('div', { id: 'ct-dock-tap' });
  tap.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); animateUndock(); });
  host.appendChild(tap);
}

// The browse frame loads hidden ahead of time and stays alive, so docking is instant and keeps its scroll spot.
export function prewarmBrowse() {
  if (!inited || document.getElementById('ct-browse') || !document.body) return;
  document.body.appendChild(el('iframe', { id: 'ct-browse', src: '/', title: 'Browse' }));
}

export function dock() {
  if (isDocked()) return;
  const host = document.getElementById('player-container-id');
  if (!host || !currentVideoId() || !findVideo()) {
    dbg('dock-refused', `host=${!!host} id=${currentVideoId()} video=${!!findVideo()}`);
    return;
  }
  dbg('DOCKED');
  ensureTapLayer(host);
  // Reuse one bar so attachSwipe's listeners are registered only once per session.
  if (!dockBar) dockBar = buildBar();
  document.body.appendChild(dockBar);
  prewarmBrowse();
  document.documentElement.classList.add('ct-docked');
  syncBar();
  relayout();
}

const sizeOf = (n) => (n ? [n.offsetWidth, n.offsetHeight] : null);

// The player resizes itself while docked and keeps those inline mini sizes after expanding,
// so the chain down to the <video> is restored to the host's width.
function fitPlayer(tag) {
  if (isDocked() || gest) return;
  const host = hostEl();
  const v = findVideo();
  if (!host || !v || !host.offsetWidth) return;
  const w = host.offsetWidth;
  const fixed = [];
  for (const sel of ['#player', '#movie_player', '.html5-video-container']) {
    const n = host.querySelector(sel);
    if (!n || !needsRefit(n.offsetWidth, w)) continue;
    n.style.removeProperty('width');
    n.style.removeProperty('height');
    const parent = n.parentElement;
    if (needsRefit(n.offsetWidth, w) && parent) {
      n.style.setProperty('width', `${parent.clientWidth}px`);
      n.style.setProperty('height', `${parent.clientHeight}px`);
    }
    fixed.push(sel);
  }
  const box = host.querySelector('#movie_player') || host;
  const want = fitRect({ width: box.offsetWidth, height: box.offsetHeight }, { width: v.videoWidth, height: v.videoHeight });
  if (needsRefit(v.offsetWidth, want.width)) {
    for (const k of ['width', 'height', 'left', 'top']) v.style.setProperty(k, `${want[k]}px`);
    fixed.push('video');
  }
  if (fixed.length) dbg('fit', tag, fixed.join(','));
  if (tag !== null) {
    rlog('fit', { at: tag, host: [w, host.offsetHeight], mp: sizeOf(host.querySelector('#movie_player')), v: sizeOf(v), vs: [v.videoWidth, v.videoHeight], fixed });
  }
}

export function undock() {
  const was = isDocked();
  dbg('undock', `was=${was}`);
  const bar = document.getElementById('ct-dockbar');
  if (bar) bar.remove();
  document.documentElement.classList.remove('ct-docked');
  relayout();
  if (!was) return;
  fitPlayer('0');
  requestAnimationFrame(() => fitPlayer(null));
  // YouTube can re-apply its stale size from a delayed resize handler, so keep checking briefly.
  for (const ms of [150, 400, 1000]) setTimeout(() => fitPlayer(null), ms);
  setTimeout(() => fitPlayer('2000'), 2000);
}

export function closeMini() {
  const v = findVideo();
  if (v) v.pause();
  undock();
}

function hostEl() {
  return document.getElementById('player-container-id');
}

function rectOf(n) {
  const r = n.getBoundingClientRect();
  return { left: r.left, top: r.top, width: r.width };
}

function miniRect() {
  let probe = document.getElementById('ct-inset-probe');
  if (!probe) {
    probe = el('div', { id: 'ct-inset-probe' });
    document.body.appendChild(probe);
  }
  return { left: 0, top: probe.getBoundingClientRect().top - 90, width: 160 };
}

function paint(g, p) {
  g.p = p;
  g.host.style.setProperty('transform', rectTransform(g.from, g.to, p), 'important');
  const s = document.documentElement.style;
  s.setProperty('--ct-o', String(g.mode === 'dock' ? p : 1 - p));
  s.setProperty('--ct-bar-y', `${barShift(g.mode, g.from, g.to, p)}px`);
}

// The player is moved with a transform that tracks the finger; the real dock/undock layout swap
// happens only once the animation lands exactly on the target rect, so the swap is invisible.
function beginGesture(mode) {
  const host = hostEl();
  if (gest || !host || !currentVideoId() || !findVideo() || (mode === 'dock' ? isDocked() : !isDocked())) {
    dbg('begin-refused', mode, `gest=${!!gest} host=${!!host} id=${currentVideoId()} video=${!!findVideo()} docked=${isDocked()}`);
    return false;
  }
  host.style.removeProperty('transform');
  host.style.removeProperty('transition');
  let from;
  let to;
  if (mode === 'dock') {
    fullRect = rectOf(host);
    from = fullRect;
    to = miniRect();
    ensureTapLayer(host);
    if (!dockBar) dockBar = buildBar();
    document.body.appendChild(dockBar);
    syncBar();
    prewarmBrowse();
  } else {
    from = rectOf(host);
    to = fullRect || { left: 0, top: 0, width: window.innerWidth };
  }
  dbg('begin', mode, `from.top=${Math.round(from.top)} to.top=${Math.round(to.top)} w=${Math.round(from.width)}`);
  gest = { host, mode, from, to, span: Math.max(1, Math.abs(to.top - from.top)), p: 0, next: 0, raf: 0 };
  document.documentElement.classList.add('ct-dragging');
  paint(gest, 0);
  return true;
}

function moveGesture(d) {
  const g = gest;
  if (!g) return;
  g.next = Math.min(1, d / g.span);
  if (!g.raf) g.raf = requestAnimationFrame(() => { g.raf = 0; if (gest === g) paint(g, g.next); });
}

function settle(g, complete) {
  if (g.raf) { cancelAnimationFrame(g.raf); g.raf = 0; }
  const html = document.documentElement;
  void g.host.offsetWidth;
  html.classList.add('ct-settling');
  g.host.style.setProperty('transition', `transform ${ANIM_MS}ms ${EASE}`, 'important');
  paint(g, complete ? 1 : 0);
  setTimeout(() => {
    // Clear the transform first so YouTube's resize handler measures the real layout, not a scaled one.
    g.host.style.removeProperty('transform');
    g.host.style.removeProperty('transition');
    html.classList.remove('ct-dragging', 'ct-settling');
    html.style.removeProperty('--ct-o');
    html.style.removeProperty('--ct-bar-y');
    gest = null;
    if (g.mode === 'dock') {
      if (complete) dock();
      else if (dockBar) dockBar.remove();
    } else if (complete) {
      undock();
    }
  }, ANIM_MS + 20);
}

function endGesture(d, v) {
  if (gest) dbg('end', `d=${Math.round(d)} span=${Math.round(gest.span)} v=${v.toFixed(2)} complete=${shouldComplete(Math.min(1, d / gest.span), v)}`);
  if (gest) settle(gest, shouldComplete(Math.min(1, d / gest.span), v));
}

export function animateUndock() {
  if (beginGesture('undock')) settle(gest, true);
  else if (!gest && isDocked()) undock();
}

// Full player: drag down to dock. Mini player (video or bar): drag up to expand, swipe sideways to close.
export function attachDockGestures(target) {
  attachSwipe(target, {
    onSide: () => { if (isDocked() && !gest) closeMini(); },
    drag: {
      dir: () => (gest ? null : isDocked() ? 'up' : 'down'),
      start: (dir) => beginGesture(dir === 'down' ? 'dock' : 'undock'),
      move: moveGesture,
      end: endGesture,
    },
  });
}

function openWatch(href) {
  const want = new URL(href, location.origin).searchParams.get('v');
  const before = location.href;
  const a = el('a', { href, style: 'display:none' });
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Only fall back if the SPA click went nowhere; don't yank the user back if they moved on.
  setTimeout(() => { if (location.href === before && currentVideoId() !== want) location.assign(href); }, 3000);
}

export function initMiniPlayer() {
  if (inited) return;
  inited = true;
  addStyle(DOCK_CSS, 'ct-dock');
  window.addEventListener('message', (e) => {
    const frame = document.getElementById('ct-browse');
    if (!frame || e.source !== frame.contentWindow) return;
    if (e.origin !== location.origin || !e.data || e.data.ct !== 'play') return;
    const href = watchHrefFrom(e.data.href, location.origin);
    if (!href) return;
    undock();
    openWatch(href);
  });
  document.addEventListener('play', syncBar, true);
  document.addEventListener('pause', syncBar, true);
}
