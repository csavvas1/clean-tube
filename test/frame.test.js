import { test } from 'node:test';
import assert from 'node:assert/strict';
import { watchHrefFrom, startFrameMode } from '../src/frame.js';

const O = 'https://m.youtube.com';

test('watchHrefFrom: keeps v and t, drops tracking params', () => {
  assert.equal(watchHrefFrom('/watch?v=abc123DEF45&t=30s&pp=xyz', O), '/watch?v=abc123DEF45&t=30s');
  assert.equal(watchHrefFrom('https://m.youtube.com/watch?v=abc123DEF45&list=PL1', O), '/watch?v=abc123DEF45');
});

test('watchHrefFrom: shorts become watch URLs', () => {
  assert.equal(watchHrefFrom('/shorts/abc123DEF45', O), '/watch?v=abc123DEF45');
});

test('watchHrefFrom: rejects non-video and foreign links', () => {
  for (const h of ['https://evil.example/watch?v=abc123DEF45', '/results?search_query=x', '/watch', '/watch?v=', '/@channel', null, undefined, 42]) {
    assert.equal(watchHrefFrom(h, O), null, String(h));
  }
});

function fakeWin() {
  const ls = [];
  const posted = [];
  return {
    ls, posted,
    location: { origin: O },
    parent: { postMessage: (msg, origin) => posted.push([msg, origin]) },
    addEventListener: (t, fn, capture) => ls.push({ t, fn, capture }),
  };
}
function clickOn(href) {
  const calls = { prevent: 0, stop: 0 };
  const a = { getAttribute: (n) => (n === 'href' ? href : null) };
  const e = {
    target: { closest: (sel) => (href != null && sel === 'a[href]' ? a : null) },
    preventDefault: () => calls.prevent++,
    stopImmediatePropagation: () => calls.stop++,
  };
  return { e, calls };
}

test('startFrameMode: one capture click listener', () => {
  const w = fakeWin();
  startFrameMode(w);
  assert.equal(w.ls.length, 1);
  assert.equal(w.ls[0].t, 'click');
  assert.equal(w.ls[0].capture, true);
});

test('startFrameMode: feed previews in the browse frame are paused', () => {
  const w = fakeWin();
  const docLs = [];
  w.document = { addEventListener: (t, fn, capture) => docLs.push({ t, fn, capture }) };
  startFrameMode(w);
  const play = docLs.find((l) => l.t === 'play');
  assert.ok(play && play.capture === true);
  let paused = 0;
  play.fn({ target: { tagName: 'VIDEO', pause: () => paused++ } });
  play.fn({ target: { tagName: 'AUDIO', pause: () => paused++ } });
  assert.equal(paused, 1);
});

test('startFrameMode: video tap posts play to parent and is cancelled', () => {
  const w = fakeWin();
  startFrameMode(w);
  const { e, calls } = clickOn('/watch?v=abc123DEF45&pp=1');
  w.ls[0].fn(e);
  assert.deepEqual(w.posted, [[{ ct: 'play', href: '/watch?v=abc123DEF45' }, O]]);
  assert.deepEqual(calls, { prevent: 1, stop: 1 });
});

test('startFrameMode: other clicks pass through untouched', () => {
  const w = fakeWin();
  startFrameMode(w);
  const { e, calls } = clickOn('/results?search_query=x');
  w.ls[0].fn(e);
  const plain = clickOn(null);
  w.ls[0].fn(plain.e);
  w.ls[0].fn({ target: {}, preventDefault() { throw new Error('no'); } });
  assert.deepEqual(w.posted, []);
  assert.deepEqual(calls, { prevent: 0, stop: 0 });
});
