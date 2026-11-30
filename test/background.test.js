import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shouldResume, resumeOnHide, fsLockResume, lockBlur, claimActions, autoplayId, goNext, goPrevious, installKeepAlive, youThereButton, YOU_THERE_DIALOGS, YOU_THERE_RENDERERS } from '../src/background.js';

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

// Fullscreen lock: iOS pauses ~2s before the page reports hidden.
const hide = { paused: true, ended: false, pausedAt: 91500, now: 93400, lastUserAt: 0 };

test('resumeOnHide: system pause just before hiding is undone', () => {
  assert.equal(resumeOnHide(hide), true);
});

test('resumeOnHide: old pause is kept', () => {
  assert.equal(resumeOnHide({ ...hide, pausedAt: 80000 }), false);
});

test('resumeOnHide: user pause before hiding is kept', () => {
  assert.equal(resumeOnHide({ ...hide, lastUserAt: 91000 }), false);
});

test('resumeOnHide: video already playing or ended is left alone', () => {
  assert.equal(resumeOnHide({ ...hide, paused: false }), false);
  assert.equal(resumeOnHide({ ...hide, ended: true }), false);
});

const lock = { paused: true, ended: false, raf: 0, focus: false, pausedAt: 18600, lastUserAt: 15500 };

test('fsLockResume: fullscreen pause with screen dark and focus gone is undone', () => {
  assert.equal(fsLockResume(lock), true);
});

test('fsLockResume: page still drawing means the screen is on, so the pause is kept', () => {
  assert.equal(fsLockResume({ ...lock, raf: 20 }), false);
});

test('fsLockResume: page still focused means no lock, so the pause is kept', () => {
  assert.equal(fsLockResume({ ...lock, focus: true }), false);
});

test('fsLockResume: user pause or finished video is kept', () => {
  assert.equal(fsLockResume({ ...lock, lastUserAt: 18000 }), false);
  assert.equal(fsLockResume({ ...lock, ended: true }), false);
  assert.equal(fsLockResume({ ...lock, paused: false }), false);
});

test('fsLockResume: second pause soon after an auto-resume is kept, so a tap on the native pause button still works', () => {
  assert.equal(fsLockResume({ ...lock, lastAutoAt: 12000 }), false);
  assert.equal(fsLockResume({ ...lock, lastAutoAt: 1000 }), true);
});

test('lockBlur: window blur right after a fullscreen pause decides early', () => {
  assert.equal(lockBlur({ pausedAt: 12319, blurAt: 12470 }), true);
});

test('lockBlur: blur just before the pause also counts', () => {
  assert.equal(lockBlur({ pausedAt: 12319, blurAt: 12100 }), true);
});

test('lockBlur: unrelated blur long before or after waits for the full probe', () => {
  assert.equal(lockBlur({ pausedAt: 12319, blurAt: 5000 }), false);
  assert.equal(lockBlur({ pausedAt: 12319, blurAt: 13500 }), false);
});

test('installKeepAlive keeps the last-activity stamp fresh', () => {
  let tick = null;
  let every = 0;
  const win = { _lact: 1, setInterval: (fn, ms) => { tick = fn; every = ms; } };
  installKeepAlive(win);
  assert.ok(every > 0 && every <= 60000);
  const before = Date.now();
  tick();
  assert.ok(win._lact >= before);
});

const node = (text, buttons = []) => ({ textContent: text, querySelectorAll: (s) => (s === 'button' ? buttons : []) });
const rootWith = (map) => ({ querySelectorAll: (s) => map[s] || [] });

test('youThereButton finds the confirm button of the "still watching?" prompt', () => {
  const yes = { id: 'yes' };
  const dlg = node('Video paused. Continue watching?', [{ id: 'no' }, yes]);
  assert.equal(youThereButton(rootWith({ [YOU_THERE_DIALOGS]: [dlg] })), yes);
  const renderer = node('', [yes]);
  assert.equal(youThereButton(rootWith({ [YOU_THERE_RENDERERS]: [renderer] })), yes);
});

test('youThereButton ignores unrelated dialogs', () => {
  const dlg = node('Save to playlist', [{ id: 'ok' }]);
  assert.equal(youThereButton(rootWith({ [YOU_THERE_DIALOGS]: [dlg] })), null);
  assert.equal(youThereButton(rootWith({})), null);
});

const fakePlayer = (index = -1) => {
  const log = [];
  return {
    log, nextVideo: () => log.push('next'), previousVideo: () => log.push('prev'),
    getPlaylistIndex: () => index, getPlaylist: () => (index >= 0 ? ['a', 'b', 'c', 'd'] : null),
  };
};

const watchData = { contents: { singleColumnWatchNextResults: { autoplay: { autoplay: { sets: [
  { mode: 'NORMAL', autoplayVideo: { watchEndpoint: { videoId: 'NEXTVID0001' } } },
] } } } } };

test('autoplayId reads the up-next video from watch data', () => {
  assert.equal(autoplayId(watchData), 'NEXTVID0001');
  assert.equal(autoplayId({ contents: {} }), null);
  assert.equal(autoplayId(null), null);
});

const fakeDoc = (data) => {
  const clicked = [];
  const app = { appendChild: (a) => { a.click = () => clicked.push(a.href); a.remove = () => {}; } };
  return {
    clicked,
    querySelector: (s) => (s === 'ytm-watch' ? { data } : s === 'ytm-app' ? app : null),
    createElement: () => ({}),
  };
};

test('goNext uses the playlist when there is one', () => {
  const p = fakePlayer(1);
  const doc = fakeDoc(watchData);
  goNext(p, doc);
  assert.deepEqual(p.log, ['next']);
  assert.deepEqual(doc.clicked, []);
});

test('goNext opens the up-next video when not in a playlist', () => {
  const p = fakePlayer();
  const doc = fakeDoc(watchData);
  goNext(p, doc);
  assert.deepEqual(p.log, []);
  assert.deepEqual(doc.clicked, ['/watch?v=NEXTVID0001']);
  assert.doesNotThrow(() => goNext(null, fakeDoc(null)));
});

test('goPrevious restarts the video unless near the start of a playlist item', () => {
  const v = { currentTime: 42 };
  const inList = fakePlayer(3);
  goPrevious(inList, v);
  assert.equal(v.currentTime, 0);
  assert.deepEqual(inList.log, []);
  goPrevious(inList, v);
  assert.deepEqual(inList.log, ['prev']);
});

test('goPrevious restarts when there is no earlier playlist item', () => {
  for (const idx of [-1, 0]) {
    const p = fakePlayer(idx);
    const v = { currentTime: 1 };
    goPrevious(p, v);
    assert.equal(v.currentTime, 0);
    assert.deepEqual(p.log, []);
  }
});

const fakeMs = () => {
  const set = {};
  let calls = 0;
  return { set, calls: () => calls, setActionHandler(a, fn) { calls++; set[a] = fn; } };
};

test('claimActions keeps our handlers when the page later replaces or clears them', () => {
  const ms = fakeMs();
  const next = () => 'ours';
  claimActions(ms, { nexttrack: next });
  assert.equal(ms.set.nexttrack, next);
  ms.setActionHandler('nexttrack', null);
  ms.setActionHandler('nexttrack', () => 'theirs');
  assert.equal(ms.set.nexttrack, next);
  const play = () => 'page';
  ms.setActionHandler('play', play);
  assert.equal(ms.set.play, play);
});

test('claimActions can be re-run with new handlers without stacking wrappers', () => {
  const ms = fakeMs();
  claimActions(ms, { nexttrack: () => 1 });
  const second = () => 2;
  claimActions(ms, { nexttrack: second });
  assert.equal(ms.set.nexttrack, second);
  const before = ms.calls();
  ms.setActionHandler('nexttrack', null);
  assert.equal(ms.calls() - before, 1);
  assert.equal(ms.set.nexttrack, second);
});

test('claimActions tolerates unsupported actions', () => {
  const ms = { setActionHandler(a) { if (a === 'nexttrack') throw new TypeError('unsupported'); } };
  assert.doesNotThrow(() => claimActions(ms, { nexttrack: () => {}, play: () => {} }));
});
