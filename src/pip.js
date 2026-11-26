import { dbg, debugEnabled, describe } from './debug.js';

const guarded = new WeakSet();

function apply(video, auto) {
  video.removeAttribute('disablepictureinpicture');
  video.disablePictureInPicture = false;
  if (auto) {
    video.setAttribute('autopictureinpicture', '');
    video.autoPictureInPicture = true;
  }
  video.setAttribute('playsinline', '');
}

function pipState(v) {
  return `pmode=${v.webkitPresentationMode} disable=${v.hasAttribute('disablepictureinpicture')} auto=${v.hasAttribute('autopictureinpicture')}`;
}

function logPresentation(video) {
  if (!debugEnabled()) return;
  for (const t of ['webkitpresentationmodechanged', 'webkitbeginfullscreen', 'webkitendfullscreen', 'enterpictureinpicture', 'leavepictureinpicture', 'pause']) {
    video.addEventListener(t, () => dbg(t, pipState(video)));
  }
  for (const t of ['fullscreenchange', 'webkitfullscreenchange']) {
    document.addEventListener(t, () => dbg(t, describe(document.fullscreenElement || document.webkitFullscreenElement)));
  }
}

export function enablePip(video, auto) {
  if (!video) return;
  apply(video, auto);
  if (guarded.has(video)) return;
  guarded.add(video);
  logPresentation(video);
  if (typeof MutationObserver === 'undefined') return;
  // YouTube can put disablepictureinpicture back when it reloads the player.
  new MutationObserver(() => {
    if (video.hasAttribute('disablepictureinpicture') || (auto && !video.hasAttribute('autopictureinpicture'))) {
      dbg('pip-reapply');
      apply(video, auto);
    }
  }).observe(video, { attributes: true, attributeFilter: ['disablepictureinpicture', 'autopictureinpicture'] });
}

// iOS only hands a video to PiP on swipe-home from WebKit's native video fullscreen,
// so YouTube's element-fullscreen request is routed there instead.
export function nativeFullscreenTarget(node) {
  if (!node) return null;
  const v = node.tagName === 'VIDEO' ? node : node.querySelector ? node.querySelector('video') : null;
  return v && typeof v.webkitSetPresentationMode === 'function' && typeof v.webkitEnterFullscreen === 'function' ? v : null;
}

export function preferNativeFullscreen(win) {
  const proto = win.Element && win.Element.prototype;
  if (!proto) return;
  for (const name of ['requestFullscreen', 'webkitRequestFullscreen', 'webkitRequestFullScreen']) {
    const orig = proto[name];
    if (typeof orig !== 'function') continue;
    proto[name] = function (...args) {
      const v = nativeFullscreenTarget(this);
      if (v) {
        dbg('fs-native', name, describe(this));
        try {
          v.webkitEnterFullscreen();
          return Promise.resolve();
        } catch (e) {
          dbg('fs-native-failed', String(e && e.message));
        }
      }
      return orig.apply(this, args);
    };
  }
}
