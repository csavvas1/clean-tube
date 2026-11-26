import { el, addStyle, findVideo, player, currentVideoId } from './util.js';
import { watchHrefFrom } from './frame.js';
import { attachSwipe } from './gesture.js';

const BAR_H = '90px';
const INSET = 'env(safe-area-inset-bottom, 0px)';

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
html.ct-docked #ct-buttons { display: none !important; }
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
#ct-dockbar button {
  width: 44px; height: 44px; border: 0; background: transparent; color: #fff; font-size: 20px;
  cursor: pointer; -webkit-tap-highlight-color: transparent;
}
`;

let inited = false;
let dockBar = null;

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
  title.addEventListener('click', () => undock());
  play.addEventListener('click', (e) => { e.stopPropagation(); togglePlay(); syncBar(); });
  close.addEventListener('click', (e) => { e.stopPropagation(); closeMini(); });
  bar.append(title, play, close);
  attachSwipe(bar, { onSide: closeMini });
  return bar;
}

function ensureTapLayer(host) {
  if (host.querySelector('#ct-dock-tap')) return;
  const tap = el('div', { id: 'ct-dock-tap' });
  tap.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); undock(); });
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
  if (!host || !currentVideoId() || !findVideo()) return;
  ensureTapLayer(host);
  // Reuse one bar so attachSwipe's listeners are registered only once per session.
  if (!dockBar) dockBar = buildBar();
  document.body.appendChild(dockBar);
  prewarmBrowse();
  document.documentElement.classList.add('ct-docked');
  syncBar();
  relayout();
}

export function undock() {
  const bar = document.getElementById('ct-dockbar');
  if (bar) bar.remove();
  document.documentElement.classList.remove('ct-docked');
  relayout();
}

export function closeMini() {
  const v = findVideo();
  if (v) v.pause();
  undock();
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
