import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRemoteLog, dayKey, rlog, rflush, pathTag, watchOpens } from '../src/remotelog.js';

function setup() {
  const calls = [];
  let t = 1000;
  const r = createRemoteLog({
    fetch: (u, o) => { calls.push({ u, o }); return Promise.resolve(); },
    url: 'https://db.example',
    now: () => t,
    rand: () => 0.5,
  });
  return { r, calls, tick: (ms) => { t += ms; } };
}

test('dayKey is UTC yyyy-mm-dd', () => {
  assert.equal(dayKey(new Date(Date.UTC(2026, 10, 27, 23, 59))), '2026-11-27');
});

test('flush posts one batch with session, sequence and offsets', () => {
  const { r, calls, tick } = setup();
  r.log('boot', { v: '1' });
  tick(250);
  r.log('nav');
  r.flush();
  assert.equal(calls.length, 1);
  assert.match(calls[0].u, /^https:\/\/db\.example\/logs\/\d{4}-\d{2}-\d{2}\.json$/);
  assert.equal(calls[0].o.method, 'POST');
  assert.equal(calls[0].o.keepalive, true);
  const body = JSON.parse(calls[0].o.body);
  assert.equal(body.s, r.sid);
  assert.deepEqual(body.at, { '.sv': 'timestamp' });
  assert.deepEqual(body.e, [{ n: 0, ms: 0, ev: 'boot', d: { v: '1' } }, { n: 1, ms: 250, ev: 'nav' }]);
});

test('flush with empty queue sends nothing', () => {
  const { r, calls } = setup();
  r.flush();
  assert.equal(calls.length, 0);
});

test('fetch failures are swallowed', () => {
  const r = createRemoteLog({ fetch: () => { throw new Error('blocked'); }, url: 'x' });
  r.log('a');
  assert.doesNotThrow(() => r.flush());
  const r2 = createRemoteLog({ fetch: () => Promise.reject(new Error('net')), url: 'x' });
  r2.log('a');
  assert.doesNotThrow(() => r2.flush());
});

test('caps events per page', () => {
  const { r, calls } = setup();
  for (let i = 0; i < 500; i++) r.log('x');
  r.flush();
  assert.equal(JSON.parse(calls[0].o.body).e.length, 400);
});

test('rlog is a no-op before start', () => {
  assert.doesNotThrow(() => rlog('x'));
});

test('rflush is a no-op before start', () => {
  assert.doesNotThrow(() => rflush());
});

test('pathTag keeps only the first path segment on-site and the host off-site', () => {
  const o = 'https://m.youtube.com';
  assert.equal(pathTag('/watch?v=abcdefghijk&t=5', o), '/watch');
  assert.equal(pathTag('/shorts/abcdefghijk', o), '/shorts');
  assert.equal(pathTag('/@somechannel/videos', o), '/@');
  assert.equal(pathTag('/', o), '/');
  assert.equal(pathTag('https://www.googleadservices.com/pagead/aclk?sa=L&ai=x', o), 'www.googleadservices.com');
  assert.equal(pathTag('vnd.youtube://watch/abc', o), 'vnd.youtube:');
  assert.equal(pathTag('', o), null);
  assert.equal(pathTag(undefined, o), null);
});

function fakeWin() {
  const listeners = {};
  const opened = [];
  const win = {
    location: { origin: 'https://m.youtube.com' },
    open: (u, t) => { opened.push([u, t]); return 'w'; },
    document: { addEventListener: (t, fn) => { listeners[t] = fn; } },
  };
  return { win, opened, click: (a) => listeners.click({ target: { closest: () => a } }) };
}

test('watchOpens logs window.open calls and still opens the window', () => {
  const { win, opened } = fakeWin();
  const logs = [];
  watchOpens(win, 'frame', (ev, d) => logs.push([ev, d]));
  assert.equal(win.open('https://ads.example/x?id=1', '_blank'), 'w');
  assert.deepEqual(opened, [['https://ads.example/x?id=1', '_blank']]);
  assert.deepEqual(logs, [['open', { to: 'ads.example', tgt: '_blank', in: 'frame' }]]);
});

test('watchOpens logs taps on links that open a new tab, not same-tab links', () => {
  const { win, click } = fakeWin();
  const logs = [];
  watchOpens(win, 'top', (ev, d) => logs.push([ev, d]));
  click({ target: '_blank', getAttribute: () => '/watch?v=abcdefghijk' });
  click({ target: '', getAttribute: () => '/feed' });
  click(null);
  assert.deepEqual(logs, [['blank-link', { to: '/watch', tgt: '_blank', in: 'top' }]]);
});
