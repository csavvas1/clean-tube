import { dbg, debugEnabled, describe } from './debug.js';
import { rlog } from './remotelog.js';

const PIP = 'picture-in-picture';
const inPip = (v) => !!v && v.webkitPresentationMode === PIP;
const SWALLOW = new Set(['webkitpresentationmodechanged', 'webkitendfullscreen', 'enterpictureinpicture']);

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

// iPhone Safari has no element fullscreen, only the video's own native fullscreen.
export function enterFullscreen(node) {
  if (!node) return;
  const v = nativeFullscreenTarget(node);
  if (v) { v.webkitEnterFullscreen(); return; }
  if (typeof node.requestFullscreen === 'function') {
    const r = node.requestFullscreen();
    if (r && typeof r.catch === 'function') r.catch(() => {});
  }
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

// YouTube reacts to fullscreen ending (the swipe-home hand-off to PiP) by pulling the video back inline,
// which closes the PiP window. Hide those events from it and refuse its exit calls while in PiP.
export function guardPip(win) {
  const vproto = win.HTMLVideoElement && win.HTMLVideoElement.prototype;
  if (vproto && typeof vproto.webkitSetPresentationMode === 'function') {
    const set = vproto.webkitSetPresentationMode;
    vproto.webkitSetPresentationMode = function (mode) {
      if (inPip(this) && mode !== PIP) { rlog('pip-block', { call: 'setMode', to: mode }); return undefined; }
      return set.call(this, mode);
    };
  }
  if (vproto && typeof vproto.webkitExitFullscreen === 'function') {
    const exit = vproto.webkitExitFullscreen;
    vproto.webkitExitFullscreen = function () {
      if (inPip(this)) { rlog('pip-block', { call: 'exitFs' }); return undefined; }
      return exit.call(this);
    };
  }
  const dproto = win.Document && win.Document.prototype;
  if (dproto && typeof dproto.exitPictureInPicture === 'function') {
    const exitPip = dproto.exitPictureInPicture;
    dproto.exitPictureInPicture = function () {
      const vids = this.querySelectorAll ? this.querySelectorAll('video') : [];
      if (Array.prototype.some.call(vids, inPip)) { rlog('pip-block', { call: 'exitPip' }); return Promise.resolve(); }
      return exitPip.call(this);
    };
  }

  const hiddenDesc = dproto && Object.getOwnPropertyDescriptor(dproto, 'hidden');
  const realHidden = () => (hiddenDesc && hiddenDesc.get && win.document ? hiddenDesc.get.call(win.document) : null);
  const onEvent = (e) => {
    const v = e.target;
    if (!v || v.tagName !== 'VIDEO') return;
    rlog('pm', { t: e.type, m: v.webkitPresentationMode || null, h: realHidden() });
    if (inPip(v) && SWALLOW.has(e.type)) e.stopImmediatePropagation();
  };
  for (const t of ['webkitpresentationmodechanged', 'webkitbeginfullscreen', 'webkitendfullscreen', 'enterpictureinpicture', 'leavepictureinpicture']) {
    win.addEventListener(t, onEvent, true);
  }
}
