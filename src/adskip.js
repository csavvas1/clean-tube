import { player, findVideo, currentVideoId } from './util.js';
import { dbg } from './debug.js';
import { rlog } from './remotelog.js';

const SKIP_SELECTORS = [
  '.ytp-ad-skip-button',
  '.ytp-ad-skip-button-modern',
  '.ytp-skip-ad-button',
  '.ytp-ad-skip-button-container button',
].join(',');

// The mobile plasma player has no ad-showing class in its source; these are the ad UI parts it does render.
const AD_UI = '.ytp-ad-progress,.ytp-ad-skip-button-container,.ytp-skip-ad-button,.ytp-ad-player-overlay,.ytp-ad-text';

// Fast-forward instead of seeking: duration can't distinguish a standalone ad from a stitched program.
const AD_RATE = 16;

function visible(n) {
  return !!n && (n.offsetWidth > 0 || n.offsetHeight > 0 || n.getClientRects().length > 0);
}

export function adClassShowing(classList) {
  return !!classList && (classList.contains('ad-showing') || classList.contains('ad-interrupting'));
}

export function adSignals(p) {
  const s = [];
  if (adClassShowing(p.classList)) s.push('class');
  for (const n of p.querySelectorAll(AD_UI)) if (visible(n)) { s.push('ui'); break; }
  return s;
}

// Compact description of the player for remote logs, to learn what the mobile ad state looks like.
export function snapshot(p, v) {
  const out = { cls: (typeof p.className === 'string' ? p.className : '').split(/\s+/).filter((c) => c && !/^ytp-(autohide|hide-info|small-mode|touch-mode)/.test(c)).slice(0, 25).join(' ') };
  const adish = new Set();
  for (const n of p.querySelectorAll('[class*="ad"]')) {
    for (const c of n.classList) if (/(^|-)ad(-|$)/.test(c)) adish.add(c);
    if (adish.size > 15) break;
  }
  out.adEls = [...adish].join(' ');
  if (v) out.v = { dur: Math.round(v.duration || 0), t: Math.round(v.currentTime || 0), muted: v.muted, rate: v.playbackRate };
  try {
    const d = p.getVideoData && p.getVideoData();
    if (d) out.vidMatch = d.video_id === currentVideoId();
  } catch { /* ignore */ }
  return out;
}

let timer = null;

export function startAdSkip() {
  if (timer) return;
  let saved = null;
  const restore = () => {
    if (!saved) return;
    saved.el.muted = saved.muted;
    try { saved.el.playbackRate = saved.rate; } catch (e) { /* rate unsupported */ }
    rlog('ad-end', { ms: Date.now() - saved.since, skipped: !!saved.clicked });
    saved = null;
  };
  timer = setInterval(() => {
    const p = player();
    const v = findVideo();
    if (saved && saved.el !== v) restore();
    if (!p || !v) return;
    const sig = adSignals(p);
    if (sig.length) {
      if (!saved) {
        saved = { el: v, muted: v.muted, rate: v.playbackRate, since: Date.now() };
        dbg('ad-showing', sig.join('+'), `dur=${v.duration}`, `t=${v.currentTime}`);
        rlog('ad-start', { sig, ...snapshot(p, v) });
      }
      v.muted = true;
      if (v.playbackRate !== AD_RATE) {
        try { v.playbackRate = AD_RATE; } catch (e) { /* rate unsupported */ }
        if (!saved.logged) { saved.logged = true; dbg('ad-rate', v.playbackRate); rlog('ad-rate', v.playbackRate); }
      }
      const btn = p.querySelector(SKIP_SELECTORS);
      if (btn) { dbg('ad-skip-click'); if (!saved.clicked) rlog('ad-skip-click'); saved.clicked = true; btn.click(); }
    } else {
      restore();
    }
  }, 300);
}
