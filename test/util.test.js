import { test } from 'node:test';
import assert from 'node:assert/strict';
import { currentVideoId, waitFor, safe } from '../src/util.js';

test('currentVideoId reads v param', () => {
  assert.equal(currentVideoId({ pathname: '/watch', search: '?v=dQw4w9WgXcQ&t=3' }), 'dQw4w9WgXcQ');
  assert.equal(currentVideoId({ pathname: '/results', search: '?search_query=x' }), null);
  assert.equal(currentVideoId({ pathname: '/shorts/abc123', search: '' }), null);
});

test('waitFor resolves with first truthy value', async () => {
  let n = 0;
  const v = await waitFor(() => (++n >= 3 ? 'ok' : null), 1000, 5);
  assert.equal(v, 'ok');
});

test('waitFor resolves null on timeout', async () => {
  assert.equal(await waitFor(() => null, 30, 5), null);
});

test('waitFor treats throwing fn as falsy', async () => {
  assert.equal(await waitFor(() => { throw new Error('x'); }, 30, 5), null);
});

test('safe swallows errors', () => {
  const orig = console.warn; console.warn = () => {};
  try {
    assert.equal(safe('t', () => { throw new Error('boom'); }), undefined);
    assert.equal(safe('t', () => 5), 5);
  } finally { console.warn = orig; }
});
