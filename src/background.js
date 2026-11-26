import { player, findVideo } from './util.js';

let realHiddenAt = 0;

export function installVisibilityOverride(win) {
  const doc = win.document;
  const desc = Object.getOwnPropertyDescriptor(win.Document.prototype, 'hidden');
  const realHidden = () => (desc && desc.get ? desc.get.call(doc) : false);

  const force = (name, value) => {
    try { Object.defineProperty(doc, name, { configurable: true, get: () => value }); } catch (e) { /* ignore */ }
  };
  force('hidden', false);
  force('webkitHidden', false);
  force('visibilityState', 'visible');
  force('webkitVisibilityState', 'visible');
  try { doc.hasFocus = () => true; } catch (e) { /* ignore */ }

  const swallow = (e) => {
    if (e.type !== 'blur' && realHidden()) realHiddenAt = Date.now();
    if (e.type === 'blur' && e.target !== win) return;
    e.stopImmediatePropagation();
  };
  for (const t of ['visibilitychange', 'webkitvisibilitychange', 'blur', 'pagehide']) {
    win.addEventListener(t, swallow, true);
  }

  doc.addEventListener('pause', (e) => {
    const v = e.target;
    if (v && v.tagName === 'VIDEO' && Date.now() - realHiddenAt < 2000) {
      v.play().catch(() => {});
    }
  }, true);
}

export function setupMediaSession(video, videoId) {
  const ms = navigator.mediaSession;
  if (!ms || !video) return;
  const p = player();
  const data = (p && p.getVideoData && p.getVideoData()) || {};
  ms.metadata = new MediaMetadata({
    title: data.title || document.title.replace(/ - YouTube$/, ''),
    artist: data.author || '',
    artwork: [{ src: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`, sizes: '480x360', type: 'image/jpeg' }],
  });
  const set = (action, fn) => { try { ms.setActionHandler(action, fn); } catch (e) { /* unsupported */ } };
  // YouTube may swap the <video> element; resolve it per action instead of capturing it.
  const v = () => findVideo() || video;
  set('play', () => v().play());
  set('pause', () => v().pause());
  set('seekbackward', (d) => { const x = v(); x.currentTime = Math.max(0, x.currentTime - ((d && d.seekOffset) || 10)); });
  set('seekforward', (d) => { const x = v(); x.currentTime = Math.min(x.duration || Infinity, x.currentTime + ((d && d.seekOffset) || 10)); });
  set('seekto', (d) => { if (d && typeof d.seekTime === 'number') v().currentTime = d.seekTime; });
}
