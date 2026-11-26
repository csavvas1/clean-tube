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

export function skipTarget(t, segments) {
  for (const [a, b] of segments) {
    if (t >= a && t < b - 0.1) return b;
  }
  return null;
}

let detach = null;

export async function attachSponsorBlock(video, videoId) {
  if (detach) { detach(); detach = null; }
  if (!video || !videoId) return;
  let segments = [];
  try {
    const res = await fetch(segmentUrl(videoId));
    if (res.ok) segments = parseSegments(await res.json());
  } catch (e) { return; }
  if (!segments.length) return;
  const onTime = () => {
    const to = skipTarget(video.currentTime, segments);
    if (to != null) video.currentTime = to;
  };
  video.addEventListener('timeupdate', onTime);
  detach = () => video.removeEventListener('timeupdate', onTime);
}
