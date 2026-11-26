import { player, findVideo } from './util.js';
import { dbg } from './debug.js';

const SKIP_SELECTORS = [
  '.ytp-ad-skip-button',
  '.ytp-ad-skip-button-modern',
  '.ytp-skip-ad-button',
  '.ytp-ad-skip-button-container button',
].join(',');

// Fast-forward instead of seeking: duration can't distinguish a standalone ad from a stitched program.
const AD_RATE = 16;

let timer = null;

export function startAdSkip() {
  if (timer) return;
  let saved = null;
  const restore = () => {
    if (!saved) return;
    saved.el.muted = saved.muted;
    try { saved.el.playbackRate = saved.rate; } catch (e) { /* rate unsupported */ }
    saved = null;
  };
  timer = setInterval(() => {
    const p = player();
    const v = findVideo();
    if (saved && saved.el !== v) restore();
    if (!p || !v) return;
    if (p.classList.contains('ad-showing')) {
      if (!saved) {
        saved = { el: v, muted: v.muted, rate: v.playbackRate };
        dbg('ad-showing', `dur=${v.duration}`, `t=${v.currentTime}`);
      }
      v.muted = true;
      if (v.playbackRate !== AD_RATE) {
        try { v.playbackRate = AD_RATE; } catch (e) { /* rate unsupported */ }
        if (!saved.logged) { saved.logged = true; dbg('ad-rate', v.playbackRate); }
      }
      const btn = p.querySelector(SKIP_SELECTORS);
      if (btn) { dbg('ad-skip-click'); btn.click(); }
    } else {
      restore();
    }
  }, 300);
}
