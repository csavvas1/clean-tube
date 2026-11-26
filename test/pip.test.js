import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nativeFullscreenTarget, preferNativeFullscreen } from '../src/pip.js';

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
