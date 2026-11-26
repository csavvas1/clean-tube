import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installHooks, lateAdVideo } from '../src/hooks.js';

function fakeWin() {
  class Response {
    constructor(body) { this.body = body; }
    json() { return Promise.resolve(JSON.parse(this.body)); }
  }
  return { JSON: { parse: JSON.parse, stringify: JSON.stringify }, Response };
}

const AD = JSON.stringify({ videoDetails: { videoId: 'x' }, adPlacements: [1], playerAds: [2] });

test('JSON.parse hook prunes ad keys', () => {
  const w = fakeWin(); installHooks(w);
  const r = w.JSON.parse(AD);
  assert.equal(r.videoDetails.videoId, 'x');
  assert.equal('adPlacements' in r, false);
  assert.equal('playerAds' in r, false);
});

test('JSON.parse hook keeps reviver and error behaviour', () => {
  const w = fakeWin(); installHooks(w);
  assert.deepEqual(w.JSON.parse('{"a":1}', (k, v) => (k === 'a' ? 2 : v)), { a: 2 });
  assert.throws(() => w.JSON.parse('{bad'), SyntaxError);
});

test('Response.prototype.json hook prunes', async () => {
  const w = fakeWin(); installHooks(w);
  const r = await new w.Response(AD).json();
  assert.equal('adPlacements' in r, false);
  assert.equal(r.videoDetails.videoId, 'x');
});

test('setter trap handles null-then-object ytInitialPlayerResponse', () => {
  const w = fakeWin(); installHooks(w);
  w.ytInitialPlayerResponse = null;
  assert.equal(w.ytInitialPlayerResponse, null);
  w.ytInitialPlayerResponse = { videoDetails: { videoId: 'y' }, adPlacements: [1] };
  assert.equal('adPlacements' in w.ytInitialPlayerResponse, false);
  assert.equal(w.ytInitialPlayerResponse.videoDetails.videoId, 'y');
});

test('setter trap prunes ytInitialData', () => {
  const w = fakeWin(); installHooks(w);
  w.ytInitialData = { contents: [{ adSlotRenderer: {} }, { videoRenderer: {} }] };
  assert.equal(w.ytInitialData.contents.length, 1);
});

test('pre-existing value is pruned when hooks install late', () => {
  const w = fakeWin();
  w.ytInitialPlayerResponse = { adSlots: [], n: 1 };
  installHooks(w);
  assert.equal('adSlots' in w.ytInitialPlayerResponse, false);
  assert.equal(w.ytInitialPlayerResponse.n, 1);
});

test('lateAdVideo: video id when the already-loaded response carries ads', () => {
  assert.equal(lateAdVideo({ ytInitialPlayerResponse: { videoDetails: { videoId: 'v1' }, adPlacements: [1] } }), 'v1');
  assert.equal(lateAdVideo({ ytInitialPlayerResponse: { videoDetails: { videoId: 'v2' }, playerAds: [] } }), 'v2');
});

test('lateAdVideo: null when early, ad-free, or heartbeat-only', () => {
  assert.equal(lateAdVideo({}), null);
  assert.equal(lateAdVideo({ ytInitialPlayerResponse: { videoDetails: { videoId: 'v' } } }), null);
  assert.equal(lateAdVideo({ ytInitialPlayerResponse: { videoDetails: { videoId: 'v' }, adBreakHeartbeatParams: 'x' } }), null);
  assert.equal(lateAdVideo({ ytInitialPlayerResponse: { adSlots: [] } }), null);
});
