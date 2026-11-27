import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nativeFullscreenTarget, preferNativeFullscreen, guardPip, enterFullscreen } from '../src/pip.js';

function fakePipWin() {
  const log = [];
  const listeners = {};
  function HTMLVideoElement() { this.tagName = 'VIDEO'; this.webkitPresentationMode = 'inline'; }
  HTMLVideoElement.prototype.webkitSetPresentationMode = function (m) { log.push(`set:${m}`); this.webkitPresentationMode = m; };
  HTMLVideoElement.prototype.webkitExitFullscreen = function () { log.push('exitFs'); };
  function Document() {}
  Document.prototype.exitPictureInPicture = function () { log.push('exitPip'); return Promise.resolve(); };
  const v = new HTMLVideoElement();
  const document = Object.assign(new Document(), { querySelectorAll: () => [v] });
  const win = {
    HTMLVideoElement, Document, document,
    addEventListener: (t, fn, cap) => { if (cap) (listeners[t] ||= []).push(fn); },
  };
  const fire = (type) => {
    let stopped = false;
    for (const fn of listeners[type] || []) fn({ type, target: v, stopImmediatePropagation: () => { stopped = true; } });
    return stopped;
  };
  return { win, v, document, log, fire };
}

test('guardPip: refuses exits from PiP but allows them otherwise', async () => {
  const { win, v, document, log } = fakePipWin();
  guardPip(win);
  v.webkitExitFullscreen();
  v.webkitSetPresentationMode('picture-in-picture');
  v.webkitSetPresentationMode('inline');
  v.webkitExitFullscreen();
  await document.exitPictureInPicture();
  assert.deepEqual(log, ['exitFs', 'set:picture-in-picture']);
  assert.equal(v.webkitPresentationMode, 'picture-in-picture');
});

test('guardPip: hides fullscreen-end events from the page only while in PiP', () => {
  const { win, v, fire } = fakePipWin();
  guardPip(win);
  assert.equal(fire('webkitendfullscreen'), false);
  v.webkitPresentationMode = 'picture-in-picture';
  assert.equal(fire('webkitendfullscreen'), true);
  assert.equal(fire('webkitpresentationmodechanged'), true);
  assert.equal(fire('leavepictureinpicture'), false);
});

const webkitVideo = (log = []) => ({
  tagName: 'VIDEO',
  webkitSetPresentationMode() {},
  webkitEnterFullscreen() { log.push('native'); },
});

test('nativeFullscreenTarget: finds a WebKit video in the element', () => {
  const v = webkitVideo();
  assert.equal(nativeFullscreenTarget({ tagName: 'DIV', querySelector: () => v }), v);
  assert.equal(nativeFullscreenTarget(v), v);
});

test('nativeFullscreenTarget: null without WebKit presentation API or video', () => {
  assert.equal(nativeFullscreenTarget({ tagName: 'DIV', querySelector: () => ({ tagName: 'VIDEO' }) }), null);
  assert.equal(nativeFullscreenTarget({ tagName: 'DIV', querySelector: () => null }), null);
  assert.equal(nativeFullscreenTarget(null), null);
});

test('preferNativeFullscreen: routes element fullscreen to native video fullscreen', async () => {
  const log = [];
  function Element() {}
  Element.prototype.requestFullscreen = function () { log.push('element'); return Promise.resolve(); };
  preferNativeFullscreen({ Element });
  const v = webkitVideo(log);
  const div = Object.assign(new Element(), { tagName: 'DIV', querySelector: () => v });
  await div.requestFullscreen();
  assert.deepEqual(log, ['native']);
});

test('preferNativeFullscreen: leaves non-video fullscreen alone', async () => {
  const log = [];
  function Element() {}
  Element.prototype.requestFullscreen = function () { log.push('element'); return Promise.resolve(); };
  preferNativeFullscreen({ Element });
  const div = Object.assign(new Element(), { tagName: 'DIV', querySelector: () => null });
  await div.requestFullscreen();
  assert.deepEqual(log, ['element']);
});

test('enterFullscreen: native video fullscreen on iOS, element fullscreen elsewhere', () => {
  const log = [];
  const v = webkitVideo(log);
  enterFullscreen({ tagName: 'DIV', querySelector: () => v, requestFullscreen: () => { log.push('element'); return Promise.resolve(); } });
  assert.deepEqual(log, ['native']);
  enterFullscreen({ tagName: 'DIV', querySelector: () => null, requestFullscreen: () => { log.push('element'); return Promise.reject(new Error('denied')); } });
  assert.deepEqual(log, ['native', 'element']);
  assert.doesNotThrow(() => enterFullscreen({ tagName: 'DIV', querySelector: () => null }));
  assert.doesNotThrow(() => enterFullscreen(null));
});
