import { el, addStyle, findVideo, player, currentVideoId } from './util.js';
import { watchHrefFrom } from './frame.js';
import { dbg } from './debug.js';
import { attachSwipe, shouldComplete, rectTransform, fitRect, needsRefit, barShift, settleMs } from './gesture.js';
import { markUserPause } from './background.js';
import { enterFullscreen } from './pip.js';
import { rlog } from './remotelog.js';

const BAR_H = 90;
const INSET = 'env(safe-area-inset-bottom, 0px)';
const DOCK_B = `var(--ct-dock-b, ${INSET})`;
const ANIM_MS = 260;
const EASE = 'cubic-bezier(.2,.8,.2,1)';
const SVG_NS = 'http://www.w3.org/2000/svg';

export const DOCK_CSS = `
html.ct-docked, html.ct-docked body, html.ct-browsing, html.ct-browsing body { overflow: hidden !important; }
html.ct-docked #player-container-id {
  position: fixed !important; left: 0 !important; top: auto !important; bottom: ${DOCK_B} !important;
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
  position: fixed; top: 0; left: 0; width: 100%; height: 100%;
  border: 0; z-index: 9998; background: #fff; visibility: hidden; pointer-events: none;
}
html.ct-docked #ct-browse, html.ct-browsing #ct-browse { visibility: visible; pointer-events: auto; }
#ct-dockbar {
  position: fixed; left: 0; right: 0; bottom: ${DOCK_B}; height: ${BAR_H}px;
  padding: 0 4px 0 168px; box-sizing: border-box;
  display: flex; align-items: center; gap: 0; z-index: 9999;
  background: #0f0f0f; color: #fff; font: 500 14px/1.3 -apple-system, system-ui, sans-serif;
}
#ct-dock-title {
  flex: 1; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical;
  cursor: pointer; -webkit-tap-highlight-color: transparent;
}
#ct-dockbar button {
  flex: none; width: 56px; height: 56px; padding: 0; border: 0; background: transparent; color: #fff;
  display: flex; align-items: center; justify-content: center;
  cursor: pointer; -webkit-tap-highlight-color: transparent; touch-action: manipulation;
}
#ct-dockbar button svg {
  width: 28px; height: 28px; fill: none; stroke: currentColor; stroke-width: 2.2;
  stroke-linecap: round; stroke-linejoin: round; pointer-events: none;
}
#ct-dock-play .ct-i-pause, #ct-dock-play[data-playing] .ct-i-play { display: none; }
#ct-dock-play[data-playing] .ct-i-pause { display: block; }
#ct-inset-probe, #ct-safe-probe {
  position: fixed; left: 0; bottom: 0; width: 0; visibility: hidden; pointer-events: none;
}
#ct-inset-probe { height: ${DOCK_B}; }
#ct-safe-probe { height: ${INSET}; }
html.ct-dragging #player-container-id { z-index: 10000 !important; transform-origin: 0 0 !important; will-change: transform; }
html.ct-dragging #ct-browse { visibility: visible; will-change: opacity; }
html.ct-dragging #ct-dockbar { will-change: transform, opacity; }
html.ct-resizing #player-container-id #player,
html.ct-resizing #movie_player,
html.ct-resizing #player-container-id .html5-video-container,
html.ct-resizing #player-container-id video { transition: none !important; }
`;

const ICONS = {
  play: 'M8 5.5v13l10.5-6.5z',
  pause: 'M9 5.5v13M15 5.5v13',
  close: 'M6.5 6.5l11 11M17.5 6.5l-11 11',
};

let inited = false;
let dockBar = null;
let fullRect = null;
let gest = null;
let ticker = 0;
let resizingTimer = 0;

// YouTube's sticky player animates #movie_player's inline width (transition: 0.2s), so a dock/undock
// resize would visibly shrink-then-grow and fitPlayer would measure mid-animation sizes.
function freezeResize() {
  document.documentElement.classList.add('ct-resizing');
  clearTimeout(resizingTimer);
  resizingTimer = setTimeout(() => document.documentElement.classList.remove('ct-resizing'), 2500);
}

export function isDocked() {
  return document.documentElement.classList.contains('ct-docked');
}

function relayout() {
  try { window.dispatchEvent(new Event('resize')); } catch (e) { /* ignore */ }
}

function icon(name) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', `ct-i-${name}`);
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', ICONS[name]);
  svg.appendChild(path);
  return svg;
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
  const playing = !!v && !v.paused && !v.ended;
  const btn = bar.querySelector('#ct-dock-play');
  if (btn.hasAttribute('data-playing') !== playing) {
    btn.toggleAttribute('data-playing', playing);
    btn.setAttribute('aria-label', playing ? 'Pause' : 'Play');
  }
  const title = bar.querySelector('#ct-dock-title');
  const t = titleText();
  if (title.textContent !== t) title.textContent = t;
}

function togglePlay() {
  const v = findVideo();
  if (!v) return;
  if (v.paused) {
    const r = v.play();
    if (r && typeof r.then === 'function') r.then(syncBar, syncBar);
  } else {
    markUserPause();
    v.pause();
  }
  syncBar();
}

// The bar cancels downward touchmoves for the drag, which makes iOS drop the click on a slightly
// shaky tap, so taps are taken from touchend; anything that moved far enough to start a drag isn't one.
function onTap(node, fn) {
  let t0 = null;
  let tapped = 0;
  node.addEventListener('touchstart', (e) => {
    const t = e.touches && e.touches.length === 1 ? e.touches[0] : null;
    t0 = t ? { x: t.clientX, y: t.clientY } : null;
  }, { passive: true });
  node.addEventListener('touchend', (e) => {
    const s = t0;
    t0 = null;
    const t = e.changedTouches && e.changedTouches[0];
    if (!s || !t || Math.max(Math.abs(t.clientX - s.x), Math.abs(t.clientY - s.y)) >= 8) return;
    if (e.cancelable) e.preventDefault();
    e.stopPropagation();
    tapped = Date.now();
    fn();
  });
  node.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (Date.now() - tapped > 600) fn();
  });
}

function buildBar() {
  const bar = el('div', { id: 'ct-dockbar' });
  const title = el('div', { id: 'ct-dock-title' });
  const play = el('button', { id: 'ct-dock-play', type: 'button', 'aria-label': 'Play' });
  play.append(icon('play'), icon('pause'));
  const close = el('button', { id: 'ct-dock-close', type: 'button', 'aria-label': 'Close' });
  close.append(icon('close'));
  onTap(title, () => animateUndock());
  onTap(play, togglePlay);
  onTap(close, closeMini);
  bar.append(title, play, close);
  attachDockGestures(bar);
  return bar;
}

function ensureTapLayer(host) {
  if (host.querySelector('#ct-dock-tap')) return;
  const tap = el('div', { id: 'ct-dock-tap' });
  onTap(tap, () => animateUndock());
  host.appendChild(tap);
}

function probe(id) {
  let n = document.getElementById(id);
  if (!n) {
    n = el('div', { id });
    document.body.appendChild(n);
  }
  return n;
}

function frameDoc() {
  const f = document.getElementById('ct-browse');
  try { return f && f.contentDocument; } catch { return null; }
}

// Like the app, the mini player rides on top of the browse page's bottom nav (Home, Shorts, ...).
// The frame gets no safe-area inset of its own, so its nav is padded down over the home indicator here.
function layoutFrame() {
  const inset = probe('ct-safe-probe').offsetHeight;
  const frame = document.getElementById('ct-browse');
  const doc = frameDoc();
  const pivot = doc && doc.querySelector('ytm-pivot-bar-renderer');
  let b = inset;
  if (pivot && doc.head) {
    let s = doc.getElementById('ct-frame-dock');
    if (!s) {
      s = doc.createElement('style');
      s.id = 'ct-frame-dock';
      doc.head.appendChild(s);
    }
    const nav = `ytm-pivot-bar-renderer { padding-bottom: max(env(safe-area-inset-bottom, 0px), ${inset}px) !important; }`;
    if (!s.textContent.startsWith(nav)) s.textContent = nav;
    const r = pivot.getBoundingClientRect();
    if (r.height > 0) b = Math.max(inset, Math.round(frame.getBoundingClientRect().height - r.top));
    const css = `${nav}\nytm-app { padding-bottom: ${b + BAR_H}px !important; }`;
    if (s.textContent !== css) s.textContent = css;
  }
  const root = document.documentElement.style;
  if (root.getPropertyValue('--ct-dock-b') !== `${b}px`) root.setProperty('--ct-dock-b', `${b}px`);
  return b;
}

function startTicker() {
  if (ticker) return;
  // Media events can be missed when YouTube swaps the <video>, so the bar also re-reads state.
  ticker = setInterval(() => {
    if (!isDocked()) return;
    syncBar();
    if (!gest) layoutFrame();
  }, 1000);
}

function stopTicker() {
  clearInterval(ticker);
  ticker = 0;
}

// The browse frame loads hidden ahead of time and stays alive, so docking is instant and keeps its scroll spot.
export function prewarmBrowse() {
  if (!inited || document.getElementById('ct-browse') || !document.body) return;
  const frame = el('iframe', { id: 'ct-browse', src: '/', title: 'Browse' });
  frame.addEventListener('load', () => {
    if (isDocked() || isBrowsing()) layoutFrame();
  });
  document.body.appendChild(frame);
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
  layoutFrame();
  freezeResize();
  document.documentElement.classList.add('ct-docked');
  syncBar();
  startTicker();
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

export function isBrowsing() {
  return document.documentElement.classList.contains('ct-browsing');
}

export function undock() {
  const html = document.documentElement;
  const was = isDocked() || html.classList.contains('ct-browsing');
  dbg('undock', `was=${was}`);
  stopTicker();
  const bar = document.getElementById('ct-dockbar');
  if (bar) bar.remove();
  if (was) freezeResize();
  html.classList.remove('ct-docked', 'ct-browsing');
  relayout();
  if (!was) return;
  fitPlayer('0');
  requestAnimationFrame(() => fitPlayer(null));
  // YouTube can re-apply its stale size from a delayed resize handler, so keep checking briefly.
  for (const ms of [150, 400, 1000]) setTimeout(() => fitPlayer(null), ms);
  setTimeout(() => fitPlayer('2000'), 2000);
}

function spaNavigate(href, landed) {
  const before = location.href;
  const a = el('a', { href, style: 'display:none' });
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Only fall back if the SPA click went nowhere; don't yank the user back if they moved on.
  setTimeout(() => { if (location.href === before && !landed()) location.assign(href); }, 3000);
}

function browseHref() {
  const frame = document.getElementById('ct-browse');
  try {
    const l = frame.contentWindow.location;
    if (l.origin === location.origin && !watchHrefFrom(l.href, location.origin)) return l.pathname + l.search;
  } catch { /* not loaded */ }
  return '/';
}

// Closing the mini player leaves the browse page exactly as it was; the watch page underneath
// is navigated away so the video really stops and the address matches what's on screen.
export function closeMini() {
  if (gest) return;
  const v = findVideo();
  markUserPause();
  if (v) v.pause();
  const frame = document.getElementById('ct-browse');
  if (!isDocked() || !frame) { undock(); return; }
  stopTicker();
  if (dockBar) dockBar.remove();
  const html = document.documentElement;
  html.classList.add('ct-browsing');
  html.classList.remove('ct-docked');
  layoutFrame();
  try { if (navigator.mediaSession) navigator.mediaSession.metadata = null; } catch { /* unsupported */ }
  const href = browseHref();
  rlog('close-mini');
  spaNavigate(href, () => !currentVideoId());
}

function hostEl() {
  return document.getElementById('player-container-id');
}

function rectOf(n) {
  const r = n.getBoundingClientRect();
  return { left: r.left, top: r.top, width: r.width };
}

function miniRect() {
  return { left: 0, top: probe('ct-inset-probe').getBoundingClientRect().top - BAR_H, width: 160 };
}

function paint(g, p) {
  g.p = p;
  g.host.style.setProperty('transform', rectTransform(g.from, g.to, p), 'important');
  const o = String(g.mode === 'dock' ? p : 1 - p);
  g.bar.style.transform = `translate3d(0, ${barShift(g.mode, g.from, g.to, p)}px, 0)`;
  g.bar.style.opacity = o;
  if (g.frame) g.frame.style.opacity = o;
}

function clearPaint(g) {
  g.host.style.removeProperty('transform');
  g.host.style.removeProperty('transition');
  for (const n of [g.bar, g.frame]) {
    if (!n) continue;
    n.style.removeProperty('transform');
    n.style.removeProperty('opacity');
    n.style.removeProperty('transition');
  }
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
    prewarmBrowse();
    layoutFrame();
    to = miniRect();
    ensureTapLayer(host);
    if (!dockBar) dockBar = buildBar();
    document.body.appendChild(dockBar);
    syncBar();
  } else {
    from = rectOf(host);
    to = fullRect || { left: 0, top: 0, width: window.innerWidth };
  }
  dbg('begin', mode, `from.top=${Math.round(from.top)} to.top=${Math.round(to.top)} w=${Math.round(from.width)}`);
  gest = {
    host, mode, from, to, p: 0,
    span: Math.max(1, Math.abs(to.top - from.top)),
    bar: dockBar,
    frame: document.getElementById('ct-browse'),
  };
  document.documentElement.classList.add('ct-dragging');
  paint(gest, 0);
  return true;
}

function moveGesture(d) {
  if (gest) paint(gest, Math.min(1, d / gest.span));
}

function settle(g, complete, v = 0) {
  const target = complete ? 1 : 0;
  const ms = settleMs(Math.abs(target - g.p) * g.span, v, ANIM_MS);
  const tr = (...props) => props.map((p) => `${p} ${ms}ms ${EASE}`).join(', ');
  void g.host.offsetWidth;
  g.host.style.setProperty('transition', tr('transform'), 'important');
  g.bar.style.transition = tr('transform', 'opacity');
  if (g.frame) g.frame.style.transition = tr('opacity');
  paint(g, target);
  setTimeout(() => {
    // Clear the transform first so YouTube's resize handler measures the real layout, not a scaled one.
    clearPaint(g);
    document.documentElement.classList.remove('ct-dragging');
    gest = null;
    if (g.mode === 'dock') {
      if (complete) dock();
      else g.bar.remove();
    } else if (complete) {
      undock();
    }
  }, ms + 20);
}

function endGesture(d, v) {
  if (!gest) return;
  const complete = shouldComplete(Math.min(1, d / gest.span), v);
  dbg('end', `d=${Math.round(d)} span=${Math.round(gest.span)} v=${v.toFixed(2)} complete=${complete}`);
  settle(gest, complete, v);
}

export function animateUndock() {
  if (beginGesture('undock')) settle(gest, true);
  else if (!gest && isDocked()) undock();
}

// Full player: drag down to dock, swipe up for fullscreen. Mini player (video or bar): drag up to expand, swipe sideways to close.
export function attachDockGestures(target) {
  attachSwipe(target, {
    onSide: () => { if (isDocked() && !gest) closeMini(); },
    onUp: () => { if (!isDocked() && !gest) { rlog('fs-swipe'); enterFullscreen(hostEl()); } },
    drag: {
      dir: () => (gest ? null : isDocked() ? 'up' : 'down'),
      start: (dir) => beginGesture(dir === 'down' ? 'dock' : 'undock'),
      move: moveGesture,
      end: endGesture,
    },
  });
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
    const want = new URL(href, location.origin).searchParams.get('v');
    spaNavigate(href, () => currentVideoId() === want);
  });
  for (const t of ['play', 'playing', 'pause', 'ended', 'emptied']) document.addEventListener(t, syncBar, true);
}
