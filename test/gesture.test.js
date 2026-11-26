import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifySwipe, attachSwipe } from '../src/gesture.js';

test('classifySwipe: down', () => {
  assert.equal(classifySwipe(0, 120, 200), 'down');
  assert.equal(classifySwipe(30, 100, 300), 'down');
});

test('classifySwipe: side (both directions)', () => {
  assert.equal(classifySwipe(120, 0, 200), 'side');
  assert.equal(classifySwipe(-120, 20, 200), 'side');
});

test('classifySwipe: rejects short, diagonal, upward and slow swipes', () => {
  assert.equal(classifySwipe(0, 50, 200), null);
  assert.equal(classifySwipe(90, 90, 200), null);
  assert.equal(classifySwipe(0, -150, 200), null);
  assert.equal(classifySwipe(0, 150, 1200), null);
});

function fakeTarget() {
  const ls = {};
  return {
    ls,
    addEventListener(t, fn, opts) { (ls[t] ||= []).push({ fn, opts }); },
    fire(t, e) { for (const { fn } of ls[t] || []) fn(e); },
  };
}
const touch = (x, y) => ({ clientX: x, clientY: y });

test('attachSwipe: passive touch listeners, fires onDown / onSide', () => {
  const t = fakeTarget();
  const calls = [];
  attachSwipe(t, { onDown: () => calls.push('down'), onSide: () => calls.push('side') });
  assert.equal(t.ls.touchstart.length, 1);
  assert.equal(t.ls.touchend.length, 1);
  assert.equal(t.ls.touchstart[0].opts.passive, true);

  t.fire('touchstart', { touches: [touch(100, 100)] });
  t.fire('touchend', { changedTouches: [touch(105, 260)] });
  t.fire('touchstart', { touches: [touch(100, 100)] });
  t.fire('touchend', { changedTouches: [touch(260, 110)] });
  t.fire('touchstart', { touches: [touch(100, 100)] });
  t.fire('touchend', { changedTouches: [touch(102, 110)] });
  assert.deepEqual(calls, ['down', 'side']);
});

test('attachSwipe: ignores multi-touch and missing handlers', () => {
  const t = fakeTarget();
  const calls = [];
  attachSwipe(t, { onSide: () => calls.push('side') });
  t.fire('touchstart', { touches: [touch(0, 0), touch(50, 50)] });
  t.fire('touchend', { changedTouches: [touch(200, 0)] });
  t.fire('touchstart', { touches: [touch(100, 100)] });
  t.fire('touchend', { changedTouches: [touch(100, 300)] });
  assert.deepEqual(calls, []);
});

test('attachSwipe: touchmove cancels native scroll only for downward drags', () => {
  const t = fakeTarget();
  attachSwipe(t, {});
  assert.equal(t.ls.touchmove[0].opts.passive, false);
  let prevented = 0;
  const move = (x, y) => ({ touches: [touch(x, y)], cancelable: true, preventDefault: () => { prevented++; } });
  t.fire('touchstart', { touches: [touch(100, 100)] });
  t.fire('touchmove', move(100, 101));
  assert.equal(prevented, 1);
  t.fire('touchmove', move(102, 130));
  assert.equal(prevented, 2);
  t.fire('touchmove', move(100, 60));
  t.fire('touchmove', move(160, 105));
  assert.equal(prevented, 2);
});

test('attachSwipe: a second finger landing outside the target invalidates the swipe', () => {
  const doc = fakeTarget();
  const t = fakeTarget();
  t.ownerDocument = doc;
  const calls = [];
  attachSwipe(t, { onDown: () => calls.push('down') });
  assert.equal(doc.ls.touchstart[0].opts.capture, true);
  t.fire('touchstart', { touches: [touch(100, 100)] });
  doc.fire('touchstart', { touches: [touch(100, 100), touch(300, 300)] });
  t.fire('touchend', { changedTouches: [touch(100, 260)], touches: [] });
  assert.deepEqual(calls, []);
});

test('attachSwipe: a second finger mid-gesture invalidates the swipe', () => {
  const t = fakeTarget();
  const calls = [];
  attachSwipe(t, { onDown: () => calls.push('down') });
  t.fire('touchstart', { touches: [touch(100, 100)] });
  t.fire('touchmove', { touches: [touch(100, 150), touch(300, 300)], cancelable: true, preventDefault() {} });
  t.fire('touchend', { changedTouches: [touch(100, 260)], touches: [] });
  t.fire('touchstart', { touches: [touch(100, 100)] });
  t.fire('touchend', { changedTouches: [touch(100, 260)], touches: [touch(300, 300)] });
  assert.deepEqual(calls, []);
});

test('attachSwipe: second call swaps handlers without adding listeners', () => {
  const t = fakeTarget();
  const calls = [];
  attachSwipe(t, { onDown: () => calls.push('old') });
  attachSwipe(t, { onDown: () => calls.push('new') });
  assert.equal(t.ls.touchstart.length, 1);
  t.fire('touchstart', { touches: [touch(0, 0)] });
  t.fire('touchend', { changedTouches: [touch(0, 200)] });
  assert.deepEqual(calls, ['new']);
});
