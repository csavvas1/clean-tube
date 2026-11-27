import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifySwipe, attachSwipe, shouldComplete, rectTransform, fitRect, needsRefit, barShift, settleMs } from '../src/gesture.js';

test('settleMs: flicks land at finger speed, slow releases use the full duration, clamped', () => {
  assert.equal(settleMs(600, 0), 260);
  assert.equal(settleMs(300, 1.5), 200);
  assert.equal(settleMs(300, -1.5), 200);
  assert.equal(settleMs(50, 0), 140);
  assert.equal(settleMs(2000, 3), 260);
});

test('barShift: dock bar rides alongside the moving player', () => {
  const full = { left: 0, top: 0, width: 390 };
  const mini = { left: 0, top: 700, width: 160 };
  assert.equal(barShift('dock', full, mini, 0), -700);
  assert.equal(barShift('dock', full, mini, 0.5), -350);
  assert.equal(barShift('dock', full, mini, 1), 0);
  assert.equal(barShift('undock', mini, full, 0), 0);
  assert.equal(barShift('undock', mini, full, 0.25), -175);
  assert.equal(barShift('undock', mini, full, 1), -700);
});

test('classifySwipe: down', () => {
  assert.equal(classifySwipe(0, 120, 200), 'down');
  assert.equal(classifySwipe(30, 100, 300), 'down');
});

test('classifySwipe: side (both directions)', () => {
  assert.equal(classifySwipe(120, 0, 200), 'side');
  assert.equal(classifySwipe(-120, 20, 200), 'side');
});

test('classifySwipe: up', () => {
  assert.equal(classifySwipe(0, -120, 200), 'up');
  assert.equal(classifySwipe(-30, -100, 300), 'up');
});

test('classifySwipe: rejects short, diagonal and slow swipes', () => {
  assert.equal(classifySwipe(0, 50, 200), null);
  assert.equal(classifySwipe(0, -50, 200), null);
  assert.equal(classifySwipe(90, 90, 200), null);
  assert.equal(classifySwipe(90, -90, 200), null);
  assert.equal(classifySwipe(0, 150, 1200), null);
  assert.equal(classifySwipe(0, -150, 1200), null);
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

test('attachSwipe: fires onUp for an upward swipe and blocks the page scroll it would cause', () => {
  const t = fakeTarget();
  const calls = [];
  attachSwipe(t, { onUp: () => calls.push('up'), onDown: () => calls.push('down') });
  let prevented = 0;
  t.fire('touchstart', { touches: [touch(100, 300)] });
  t.fire('touchmove', { touches: [touch(100, 290)], cancelable: true, preventDefault: () => { prevented++; } });
  t.fire('touchend', { changedTouches: [touch(102, 160)], touches: [] });
  assert.deepEqual(calls, ['up']);
  assert.equal(prevented, 1);
});

test('attachSwipe: target listeners use capture so player overlays that stop propagation cannot swallow the swipe', () => {
  const t = fakeTarget();
  attachSwipe(t, {});
  for (const type of ['touchstart', 'touchmove', 'touchend', 'touchcancel']) {
    assert.equal(t.ls[type][0].opts.capture, true, type);
  }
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

test('shouldComplete: far enough or flicked fast enough', () => {
  assert.equal(shouldComplete(0.35, 0), true);
  assert.equal(shouldComplete(0.1, 0.6), true);
  assert.equal(shouldComplete(0.1, 0.1), false);
  assert.equal(shouldComplete(0.02, 1), false);
  assert.equal(shouldComplete(0.5, -1), false);
});

test('rectTransform interpolates position and uniform scale from top-left', () => {
  const full = { left: 0, top: 48, width: 400 };
  const mini = { left: 0, top: 548, width: 160 };
  assert.equal(rectTransform(full, mini, 0), 'translate3d(0px, 0px, 0) scale(1)');
  assert.equal(rectTransform(full, mini, 1), 'translate3d(0px, 500px, 0) scale(0.4)');
  assert.equal(rectTransform(full, mini, 0.5), 'translate3d(0px, 250px, 0) scale(0.7)');
  assert.equal(rectTransform(mini, full, 1), 'translate3d(0px, -500px, 0) scale(2.5)');
});

test('fitRect: contain-fits media in box, centred', () => {
  assert.deepEqual(fitRect({ width: 400, height: 225 }, { width: 1920, height: 1080 }), { left: 0, top: 0, width: 400, height: 225 });
  assert.deepEqual(fitRect({ width: 400, height: 300 }, { width: 1600, height: 900 }), { left: 0, top: 37.5, width: 400, height: 225 });
  assert.deepEqual(fitRect({ width: 400, height: 225 }, { width: 1080, height: 1920 }), { left: 136.719, top: 0, width: 126.563, height: 225 });
});

test('fitRect: unknown media size fills the box', () => {
  assert.deepEqual(fitRect({ width: 400, height: 225 }, { width: 0, height: 0 }), { left: 0, top: 0, width: 400, height: 225 });
});

test('needsRefit: video clearly narrower than its contain-fit width', () => {
  assert.equal(needsRefit(160, 393), true);
  assert.equal(needsRefit(300, 393), true);
  assert.equal(needsRefit(393, 393), false);
  assert.equal(needsRefit(126, 126.563), false);
  assert.equal(needsRefit(160, 0), false);
});

function dragSpy(dir = 'down', startResult) {
  const log = [];
  return {
    log,
    drag: {
      dir: () => dir,
      start: (d) => { log.push(['start', d]); return startResult; },
      move: (d) => log.push(['move', d]),
      end: (d, v) => log.push(['end', d, v > 0]),
    },
  };
}
const mv = (x, y) => ({ touches: [touch(x, y)], cancelable: true, preventDefault() {} });

test('attachSwipe drag: follows a downward drag and reports end distance + velocity', () => {
  const t = fakeTarget();
  const calls = [];
  const { log, drag } = dragSpy('down');
  attachSwipe(t, { onDown: () => calls.push('down'), drag });
  t.fire('touchstart', { touches: [touch(100, 100)] });
  t.fire('touchmove', mv(100, 104));
  assert.deepEqual(log, []);
  t.fire('touchmove', mv(101, 120));
  t.fire('touchmove', mv(101, 180));
  t.fire('touchend', { changedTouches: [touch(101, 200)], touches: [] });
  assert.deepEqual(log, [['start', 'down'], ['move', 20], ['move', 80], ['end', 100, true]]);
  assert.deepEqual(calls, []);
});

test('attachSwipe drag: upward drag when dir is up, distance stays positive', () => {
  const t = fakeTarget();
  const { log, drag } = dragSpy('up');
  attachSwipe(t, { drag });
  t.fire('touchstart', { touches: [touch(50, 500)] });
  t.fire('touchmove', mv(50, 480));
  t.fire('touchmove', mv(50, 520));
  t.fire('touchend', { changedTouches: [touch(50, 400)], touches: [] });
  assert.deepEqual(log.slice(0, 3), [['start', 'up'], ['move', 20], ['move', 0]]);
  assert.equal(log[3][0], 'end');
  assert.equal(log[3][1], 100);
});

test('attachSwipe drag: wrong direction, null dir or refused start fall back to swipes', () => {
  for (const [dir, res] of [['up', undefined], [null, undefined], ['down', false]]) {
    const t = fakeTarget();
    const calls = [];
    const { log, drag } = dragSpy(dir, res);
    attachSwipe(t, { onDown: () => calls.push('down'), drag });
    t.fire('touchstart', { touches: [touch(100, 100)] });
    t.fire('touchmove', mv(100, 150));
    t.fire('touchend', { changedTouches: [touch(100, 260)], touches: [] });
    assert.deepEqual(log.filter((l) => l[0] !== 'start'), [], String(dir));
    assert.deepEqual(calls, ['down'], String(dir));
  }
});

test('attachSwipe drag: horizontal drags never start a drag, side swipe still fires', () => {
  const t = fakeTarget();
  const calls = [];
  const { log, drag } = dragSpy('down');
  attachSwipe(t, { onSide: () => calls.push('side'), drag });
  t.fire('touchstart', { touches: [touch(100, 100)] });
  t.fire('touchmove', mv(130, 105));
  t.fire('touchmove', mv(160, 140));
  t.fire('touchend', { changedTouches: [touch(260, 110)], touches: [] });
  assert.deepEqual(log, []);
  assert.deepEqual(calls, ['side']);
});

test('attachSwipe drag: second finger or touchcancel cancels with distance 0', () => {
  for (const finish of ['finger', 'cancel']) {
    const t = fakeTarget();
    const { log, drag } = dragSpy('down');
    attachSwipe(t, { drag });
    t.fire('touchstart', { touches: [touch(100, 100)] });
    t.fire('touchmove', mv(100, 150));
    if (finish === 'finger') t.fire('touchmove', { touches: [touch(100, 160), touch(300, 300)], cancelable: true, preventDefault() {} });
    else t.fire('touchcancel', {});
    t.fire('touchend', { changedTouches: [touch(100, 260)], touches: [] });
    assert.deepEqual(log, [['start', 'down'], ['move', 50], ['end', 0, false]], finish);
  }
});

test('attachSwipe drag: every move of an active drag cancels native handling', () => {
  const t = fakeTarget();
  const { drag } = dragSpy('up');
  attachSwipe(t, { drag });
  let prevented = 0;
  const pm = (x, y) => ({ touches: [touch(x, y)], cancelable: true, preventDefault: () => { prevented++; } });
  t.fire('touchstart', { touches: [touch(100, 500)] });
  t.fire('touchmove', pm(100, 470));
  t.fire('touchmove', pm(100, 400));
  assert.equal(prevented, 2);
});
