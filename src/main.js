import { loadConfig } from './config.js';
import { safe, onReady, findVideo, player, currentVideoId, waitFor } from './util.js';
import { installHooks, lateAdVideo } from './hooks.js';
import { installVisibilityOverride, installKeepAlive, setupMediaSession } from './background.js';
import { startAdSkip } from './adskip.js';
import { enablePip, preferNativeFullscreen, guardPip } from './pip.js';
import { maxQuality } from './quality.js';
import { attachSponsorBlock } from './sponsorblock.js';
import { installUi, blockAppPrompts } from './ui.js';
import { startFrameMode } from './frame.js';
import { dbg, describe, installTouchProbe, showBadge, flushDebug } from './debug.js';
import { initMiniPlayer, undock, isDocked, isBrowsing, prewarmBrowse, attachDockGestures } from './miniplayer.js';
import { startRemoteLog, rlog, pathTag, watchOpens } from './remotelog.js';

let lateAd = null;
let badgeNote = '';

function badge(version) {
  safe('badge', () => showBadge(`Clean Tube ${version}${badgeNote}`));
  badgeNote = '';
}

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

async function onWatchPage(config, version) {
  const id = currentVideoId();
  rlog('nav', { path: location.pathname, watch: !!id });
  if (!id) {
    if (isDocked()) undock();
    return;
  }
  // Back-navigating onto a watch page from the closed-mini browse view shows the player again.
  if (isBrowsing()) undock();
  badge(version);
  const video = await waitFor(findVideo, 15000, 250);
  if (!video || currentVideoId() !== id) { rlog('no-video'); return; }

  safe('pip', () => enablePip(video, config.autoPip));
  if (config.miniPlayer) {
    safe('swipe', () => {
      const host = document.getElementById('player-container-id');
      dbg('attach', host ? describe(host) : 'NO-HOST', `video-in-host=${!!(host && host.contains(video))}`);
      attachDockGestures(host);
    });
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
  if (ready && currentVideoId() === id && lateAd === id) {
    lateAd = null;
    // Re-request the video so its player response comes through the hooks without ads.
    safe('late-reload', () => {
      const p = player();
      const t = p.getCurrentTime ? p.getCurrentTime() : 0;
      dbg('late-reload', id, `t=${t}`);
      rlog('late-reload', { t: Math.round(t) });
      p.loadVideoById({ videoId: id, startSeconds: p.classList.contains('ad-showing') ? 0 : t });
    });
  }
  if (ready && currentVideoId() === id) safe('mediasession', () => setupMediaSession(video, id));
  // Wait until the video has a head start before loading the browse frame alongside it.
  if (config.miniPlayer) setTimeout(() => safe('prewarm', prewarmBrowse), 4000);
}

function run() {
  if (location.hostname !== 'm.youtube.com') return;
  if (new URLSearchParams(location.search).get('cleantube') === 'off') return;

  // CT_CONFIG is a global var from the config block the build prepends.
  const config = loadConfig(typeof CT_CONFIG !== 'undefined' ? CT_CONFIG : undefined);

  const late = document.readyState !== 'loading' || !!window.ytInitialPlayerResponse;
  const version = typeof CT_VERSION !== 'undefined' ? CT_VERSION : '?';
  if (!inFrame()) {
    safe('remotelog', () => {
      const nav = performance.getEntriesByType ? performance.getEntriesByType('navigation')[0] : null;
      let op = false;
      try { op = !!window.opener; } catch { op = true; }
      startRemoteLog(window, {
        v: version, ready: document.readyState, late, ipr: !!window.ytInitialPlayerResponse, w: innerWidth, h: innerHeight,
        os: (navigator.userAgent.match(/OS (\d+[_\d]*)/) || [])[1] || null, wd: !!navigator.webdriver,
        nt: (nav && nav.type) || null, hl: history.length, op, ref: pathTag(document.referrer, location.origin),
      });
      watchOpens(window, 'top', rlog);
      window.addEventListener('message', (e) => {
        if (e.origin === location.origin && e.data && e.data.ct === 'log') rlog(String(e.data.ev), e.data.d);
      });
    });
  }
  if (!inFrame()) lateAd = safe('late', () => lateAdVideo(window)) || null;
  if (lateAd) rlog('late-ad');
  safe('hooks', () => installHooks(window));
  safe('appprompts', () => blockAppPrompts(document));
  onReady(() => safe('ui', () => installUi(config)));

  if (inFrame()) {
    let ours = false;
    try { ours = !!window.frameElement && window.frameElement.id === 'ct-browse'; } catch { /* cross-origin */ }
    if (ours) {
      safe('frame', () => startFrameMode(window));
      safe('frameopens', () => watchOpens(window, 'frame', (ev, d) => window.parent.postMessage({ ct: 'log', ev, d }, location.origin)));
    }
    return;
  }

  badgeNote = `${late ? ' · late' : ''}${lateAd ? ' · reloading ad-free' : ''}`;
  dbg(`clean-tube ${version}`, `${innerWidth}x${innerHeight}`, `ready=${document.readyState}`, `late=${late}`, `lateAd=${lateAd}`);
  onReady(() => {
    if (!currentVideoId()) badge(version);
    safe('flushdebug', flushDebug);
    safe('touchprobe', () => installTouchProbe(document));
  });
  if (config.autoPip) {
    safe('fullscreen', () => preferNativeFullscreen(window));
    safe('pipguard', () => guardPip(window));
  }
  safe('visibility', () => installVisibilityOverride(window));
  safe('keepalive', () => installKeepAlive(window));
  safe('adskip', () => startAdSkip());
  if (config.miniPlayer) onReady(() => safe('miniplayer', () => initMiniPlayer()));
  watchNavigation(() => onWatchPage(config, version));
}

run();
