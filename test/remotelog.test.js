import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRemoteLog, dayKey, rlog } from '../src/remotelog.js';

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
