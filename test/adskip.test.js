import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adClassShowing, adSignals } from '../src/adskip.js';

const cls = (...c) => ({ contains: (x) => c.includes(x) });
const node = (shown) => ({ offsetWidth: shown ? 10 : 0, offsetHeight: 0, getClientRects: () => (shown ? [1] : []) });
const fakePlayer = (classes, adNodes = []) => ({ classList: cls(...classes), querySelectorAll: () => adNodes });

test('adClassShowing: desktop-style ad classes', () => {
  assert.equal(adClassShowing(cls('ad-showing')), true);
  assert.equal(adClassShowing(cls('ad-interrupting')), true);
  assert.equal(adClassShowing(cls('playing-mode')), false);
  assert.equal(adClassShowing(null), false);
});

test('adSignals: visible ad UI counts, hidden does not', () => {
  assert.deepEqual(adSignals(fakePlayer([], [node(false)])), []);
  assert.deepEqual(adSignals(fakePlayer([], [node(false), node(true)])), ['ui']);
  assert.deepEqual(adSignals(fakePlayer(['ad-showing'], [node(true)])), ['class', 'ui']);
});
