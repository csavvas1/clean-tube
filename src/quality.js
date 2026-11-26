import { player, waitFor } from './util.js';

export function applyMaxQuality() {
  const p = player();
  if (!p || !p.getAvailableQualityLevels) return false;
  const levels = p.getAvailableQualityLevels().filter((q) => q !== 'auto');
  if (!levels.length) return false;
  const best = levels[0];
  if (p.setPlaybackQualityRange) p.setPlaybackQualityRange(best, best);
  if (p.setPlaybackQuality) p.setPlaybackQuality(best);
  return true;
}

export function maxQuality() {
  return waitFor(applyMaxQuality, 15000, 500);
}
