import { loadConfig } from './config.js';
import { safe, onReady, findVideo, player, currentVideoId, waitFor } from './util.js';
import { installHooks } from './hooks.js';
import { installVisibilityOverride, setupMediaSession } from './background.js';
import { startAdSkip } from './adskip.js';
import { enablePip, installButtons } from './pip.js';
import { maxQuality } from './quality.js';
import { attachSponsorBlock } from './sponsorblock.js';
import { installUi } from './ui.js';
import { attachSwipe } from './gesture.js';
import { startFrameMode } from './frame.js';
import { initMiniPlayer, dock, undock, closeMini, isDocked, prewarmBrowse } from './miniplayer.js';

function inFrame() {
  try { return window.top !== window; } catch { return true; }
}

function watchNavigation(fn) {
  let last = null;
  const check = () => {
    // Key on page + video, not href: YouTube rewrites hash/query (#menu, &pp=) on the same video.
    const key = `${location.pathname}|${currentVideoId() || ''}`;
    if (key === last) return;
    last = key;
    const r = safe('nav', fn);
    if (r && typeof r.catch === 'function') r.catch((e) => console.warn('[clean-tube] nav', e));
  };
  for (const t of ['yt-navigate-finish', 'state-navigateend']) {
    document.addEventListener(t, check);
    window.addEventListener(t, check);
  }
  window.addEventListener('popstate', check);
  setInterval(check, 1000);
  onReady(check);
}

async function onWatchPage(config) {
  const id = currentVideoId();
  if (!id) {
    if (isDocked()) undock();
    return;
  }
  const video = await waitFor(findVideo, 15000, 250);
  if (!video || currentVideoId() !== id) return;

  safe('pip', () => enablePip(video, config.autoPip));
  safe('buttons', () => installButtons({ getVideo: findVideo, onDock: dock, showDock: config.miniPlayer }));
  if (config.miniPlayer) {
    safe('swipe', () => attachSwipe(document.getElementById('player-container-id'), {
      onDown: () => { if (!isDocked()) dock(); },
      onSide: () => { if (isDocked()) closeMini(); },
    }));
  }
  if (config.sponsorBlock) {
    safe('sponsorblock', () => attachSponsorBlock(video, id).catch(() => {}));
  }
  if (config.maxQuality) {
    safe('quality', () => { const r = maxQuality(id); if (r && r.catch) r.catch(() => {}); });
  }

  const ready = await waitFor(() => {
    const p = player();
    const d = p && p.getVideoData ? p.getVideoData() : null;
    return d && d.video_id === id;
  }, 10000, 250);
  if (ready && currentVideoId() === id) safe('mediasession', () => setupMediaSession(video, id));
  // Wait until the video has a head start before loading the browse frame alongside it.
  if (config.miniPlayer) setTimeout(() => safe('prewarm', prewarmBrowse), 4000);
}

function run() {
  if (location.hostname !== 'm.youtube.com') return;
  if (new URLSearchParams(location.search).get('cleantube') === 'off') return;

  // CT_CONFIG is a global var from the config block the build prepends.
  const config = loadConfig(typeof CT_CONFIG !== 'undefined' ? CT_CONFIG : undefined);

  safe('hooks', () => installHooks(window));
  onReady(() => safe('ui', () => installUi(config)));

  if (inFrame()) {
    let ours = false;
    try { ours = !!window.frameElement && window.frameElement.id === 'ct-browse'; } catch { /* cross-origin */ }
    if (ours) safe('frame', () => startFrameMode(window));
    return;
  }

  safe('visibility', () => installVisibilityOverride(window));
  safe('adskip', () => startAdSkip());
  if (config.miniPlayer) onReady(() => safe('miniplayer', () => initMiniPlayer()));
  watchNavigation(() => onWatchPage(config));
}

run();
