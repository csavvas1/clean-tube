import { currentVideoId, player } from './util.js';

export const CATEGORIES = ['sponsor', 'selfpromo', 'interaction'];

export function segmentUrl(videoId) {
  const q = new URLSearchParams({ videoID: videoId, categories: JSON.stringify(CATEGORIES) });
  return `https://sponsor.ajay.app/api/skipSegments?${q}`;
}

export function parseSegments(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((s) => s && (!s.actionType || s.actionType === 'skip') && Array.isArray(s.segment))
    .map((s) => s.segment)
    .filter(([a, b]) => typeof a === 'number' && typeof b === 'number' && b > a)
    .sort((x, y) => x[0] - y[0]);
}

export function skipTarget(t, segments, duration = Infinity) {
  const end = isFinite(duration) && duration > 0 ? duration : Infinity;
  if (t >= end - 0.5) return null;
  for (const [a, b] of segments) {
    if (t >= a && t < b - 0.1) return Math.min(b, end);
  }
  return null;
}

let detach = null;
let generation = 0;

export async function attachSponsorBlock(video, videoId) {
  const gen = ++generation;
  if (detach) { detach(); detach = null; }
  if (!video || !videoId) return;
  let segments = [];
  try {
    const res = await fetch(segmentUrl(videoId));
    if (res.ok) segments = parseSegments(await res.json());
  } catch (e) { return; }
  if (gen !== generation || !segments.length) return;
  const onTime = () => {
    // YouTube reuses the <video> element; ignore ticks after navigating to another video.
    if (currentVideoId() !== videoId) return;
    const p = player();
    if (p && p.classList && p.classList.contains('ad-showing')) return;
    const to = skipTarget(video.currentTime, segments, video.duration);
    if (to != null) video.currentTime = to;
  };
  video.addEventListener('timeupdate', onTime);
  detach = () => video.removeEventListener('timeupdate', onTime);
}
