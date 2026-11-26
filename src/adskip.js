import { player, findVideo } from './util.js';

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
  timer = setInterval(() => {
    const p = player();
    const v = findVideo();
    if (!p || !v) return;
    if (p.classList.contains('ad-showing')) {
      if (saved === null) saved = { muted: v.muted, rate: v.playbackRate };
      v.muted = true;
      if (v.playbackRate !== AD_RATE) {
        try { v.playbackRate = AD_RATE; } catch (e) { /* rate unsupported */ }
      }
      const btn = p.querySelector(SKIP_SELECTORS);
      if (btn) btn.click();
    } else if (saved !== null) {
      v.muted = saved.muted;
      v.playbackRate = saved.rate;
      saved = null;
    }
  }, 300);
}
