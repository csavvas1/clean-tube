import { player, findVideo } from './util.js';

const SKIP_SELECTORS = [
  '.ytp-ad-skip-button',
  '.ytp-ad-skip-button-modern',
  '.ytp-skip-ad-button',
  '.ytp-ad-skip-button-container button',
].join(',');

const MAX_AD_SECONDS = 180;

let timer = null;

export function startAdSkip() {
  if (timer) return;
  let wasMuted = null;
  timer = setInterval(() => {
    const p = player();
    const v = findVideo();
    if (!p || !v) return;
    if (p.classList.contains('ad-showing')) {
      if (wasMuted === null) wasMuted = v.muted;
      v.muted = true;
      // Stitched mid-rolls report the whole program's duration; only seek on standalone short ads.
      if (isFinite(v.duration) && v.duration > 0 && v.duration <= MAX_AD_SECONDS && v.currentTime < v.duration - 0.2) {
        v.currentTime = v.duration - 0.1;
      }
      const btn = p.querySelector(SKIP_SELECTORS);
      if (btn) btn.click();
    } else if (wasMuted !== null) {
      v.muted = wasMuted;
      wasMuted = null;
    }
  }, 300);
}
