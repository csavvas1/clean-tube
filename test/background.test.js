import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shouldResume } from '../src/background.js';

const base = { ended: false, now: 10000, lastUserAt: 0, hidden: true, hiddenAt: 9900 };

test('shouldResume: system pause while hidden is undone', () => {
  assert.equal(shouldResume(base), true);
});

test('shouldResume: pause shortly before the page reports hidden is undone', () => {
  assert.equal(shouldResume({ ...base, hidden: false, hiddenAt: 9000 }), true);
});

test('shouldResume: user pause is kept', () => {
  assert.equal(shouldResume({ ...base, lastUserAt: 9500 }), false);
});

test('shouldResume: ended video is not restarted', () => {
  assert.equal(shouldResume({ ...base, ended: true }), false);
});

test('shouldResume: pause while visible and never hidden is kept', () => {
  assert.equal(shouldResume({ ...base, hidden: false, hiddenAt: 0 }), false);
});
