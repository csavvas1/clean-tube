import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pruneAds, hasAdText, AD_KEYS, AD_RENDERERS } from '../src/prune.js';

const playerResponse = () => ({
  responseContext: { serviceTrackingParams: [] },
  playabilityStatus: { status: 'OK' },
  streamingData: { expiresInSeconds: '21540', adaptiveFormats: [{ itag: 137 }] },
  videoDetails: { videoId: 'dQw4w9WgXcQ', title: 'Never Gonna Give You Up', author: 'Rick Astley' },
  adPlacements: [{ adPlacementRenderer: { config: { adPlacementConfig: { kind: 'AD_PLACEMENT_KIND_START' } } } }],
  playerAds: [{ playerLegacyDesktopWatchAdsRenderer: { playerAdParams: {} } }],
  adBreakHeartbeatParams: 'Q0FBJTNE',
  adSlots: [{ adSlotRenderer: { adSlotMetadata: {} } }],
});

const watchNext = () => ({
  contents: { singleColumnWatchNextResults: { results: { results: { contents: [
    { itemSectionRenderer: { contents: [
      { adSlotRenderer: { fulfillmentContent: {} } },
      { videoWithContextRenderer: { videoId: 'aaa' } },
      { compactPromotedVideoRenderer: { videoId: 'promo' } },
      { videoWithContextRenderer: { videoId: 'bbb' } },
    ] } },
  ] } } } },
});

const homeFeed = () => ({
  contents: { richGridRenderer: { contents: [
    { richItemRenderer: { content: { adSlotRenderer: {} } } },
    { richItemRenderer: { content: { videoRenderer: { videoId: 'ccc' } } } },
    { richItemRenderer: { content: { promotedSparklesWebRenderer: {} } } },
    { promotedVideoRenderer: {} },
  ] } },
});

test('removes top-level ad keys, keeps content', () => {
  const r = pruneAds(playerResponse());
  for (const k of AD_KEYS) assert.equal(k in r, false, k);
  assert.equal(r.videoDetails.videoId, 'dQw4w9WgXcQ');
  assert.equal(r.streamingData.adaptiveFormats[0].itag, 137);
  assert.equal(r.playabilityStatus.status, 'OK');
});

test('removes ad renderers from nested arrays', () => {
  const r = pruneAds(watchNext());
  const items = r.contents.singleColumnWatchNextResults.results.results.contents[0].itemSectionRenderer.contents;
  assert.deepEqual(items.map((i) => i.videoWithContextRenderer.videoId), ['aaa', 'bbb']);
});

test('removes richItemRenderer-wrapped ads', () => {
  const items = pruneAds(homeFeed()).contents.richGridRenderer.contents;
  assert.equal(items.length, 1);
  assert.equal(items[0].richItemRenderer.content.videoRenderer.videoId, 'ccc');
});

test('mutates in place and returns same reference', () => {
  const o = playerResponse();
  assert.equal(pruneAds(o), o);
});

test('no-op on clean object', () => {
  const clean = { a: 1, b: [{ videoRenderer: { videoId: 'x' } }], c: { d: 'adPlacements' } };
  const copy = structuredClone(clean);
  assert.deepEqual(pruneAds(clean), copy);
});

test('never throws on odd input, handles cycles', () => {
  for (const v of [null, undefined, 0, '', 'str', 42, true, [], [null, 1, 'x'], Object.create(null)]) {
    assert.doesNotThrow(() => pruneAds(v));
  }
  const cyc = { a: {} }; cyc.a.self = cyc; cyc.adSlots = [];
  assert.doesNotThrow(() => pruneAds(cyc));
  assert.equal('adSlots' in cyc, false);
});

test('hasAdText detects quoted ad keys only', () => {
  assert.equal(hasAdText('{"adPlacements":[]}'), true);
  assert.equal(hasAdText('{"x":{"compactPromotedVideoRenderer":{}}}'), true);
  assert.equal(hasAdText('{"title":"my adPlacements video"}'), false);
  assert.equal(hasAdText('{"a":1}'), false);
  assert.equal(hasAdText(null), false);
  assert.ok(AD_RENDERERS.size >= 4);
});

test('pruneAds counts removals in stats', () => {
  const stats = { removed: 0 };
  pruneAds({ adPlacements: [1], playerAds: [2], items: [{ adSlotRenderer: {} }, { videoRenderer: {} }] }, stats);
  assert.equal(stats.removed, 3);
});

test('removes the "still watching?" prompt from player messages', () => {
  const r = pruneAds({ messages: [{ youThereRenderer: { configData: {} } }, { mealbarPromoRenderer: {} }] });
  assert.deepEqual(r.messages, [{ mealbarPromoRenderer: {} }]);
  assert.equal(hasAdText('{"messages":[{"youThereRenderer":{}}]}'), true);
});
