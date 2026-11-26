import { test } from 'node:test';
import assert from 'node:assert/strict';
import { segmentUrl, parseSegments, skipTarget, CATEGORIES } from '../src/sponsorblock.js';

test('segmentUrl encodes id and categories', () => {
  const u = new URL(segmentUrl('dQw4w9WgXcQ'));
  assert.equal(u.origin + u.pathname, 'https://sponsor.ajay.app/api/skipSegments');
  assert.equal(u.searchParams.get('videoID'), 'dQw4w9WgXcQ');
  assert.deepEqual(JSON.parse(u.searchParams.get('categories')), CATEGORIES);
});

test('parseSegments keeps valid skip segments sorted', () => {
  const raw = [
    { segment: [100, 130], category: 'sponsor', actionType: 'skip' },
    { segment: [10, 20], category: 'selfpromo' },
    { segment: [50, 40], category: 'sponsor' },
    { segment: [60, 70], category: 'sponsor', actionType: 'mute' },
    { segment: ['x', 5] },
    null,
  ];
  assert.deepEqual(parseSegments(raw), [[10, 20], [100, 130]]);
});

test('parseSegments tolerates non-array', () => {
  assert.deepEqual(parseSegments(null), []);
  assert.deepEqual(parseSegments({ message: 'Not Found' }), []);
});

test('skipTarget returns segment end when inside a segment', () => {
  const segs = [[10, 20], [100, 130]];
  assert.equal(skipTarget(5, segs), null);
  assert.equal(skipTarget(10.2, segs), 20);
  assert.equal(skipTarget(19.95, segs), null);
  assert.equal(skipTarget(115, segs), 130);
  assert.equal(skipTarget(131, segs), null);
});

test('skipTarget caps at duration and stops near the end', () => {
  const segs = [[100, 500]];
  assert.equal(skipTarget(110, segs, 300), 300);
  assert.equal(skipTarget(299.8, segs, 300), null);
  assert.equal(skipTarget(300, segs, 300), null);
  assert.equal(skipTarget(110, segs, NaN), 500);
});
