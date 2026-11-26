import { player, waitFor } from './util.js';

export function applyMaxQuality(videoId) {
  const p = player();
  if (!p || !p.getAvailableQualityLevels) return false;
  // A reused player reports the previous video's levels until the new one loads.
  if (videoId) {
    const d = p.getVideoData ? p.getVideoData() : null;
    if (!d || d.video_id !== videoId) return false;
  }
  const levels = p.getAvailableQualityLevels().filter((q) => q !== 'auto');
  if (!levels.length) return false;
  const best = levels[0];
  if (p.setPlaybackQualityRange) p.setPlaybackQualityRange(best, best);
  if (p.setPlaybackQuality) p.setPlaybackQuality(best);
  return true;
}

export function maxQuality(videoId) {
  return waitFor(() => applyMaxQuality(videoId), 15000, 500);
}
