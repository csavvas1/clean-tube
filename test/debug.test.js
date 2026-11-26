import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDebugFlag, describe, dbg } from '../src/debug.js';

test('parseDebugFlag: ?ctdebug=1 turns on and stores', () => {
  assert.deepEqual(parseDebugFlag('?v=x&ctdebug=1', null), { on: true, store: 'set' });
});

test('parseDebugFlag: ?ctdebug=0 turns off and clears', () => {
  assert.deepEqual(parseDebugFlag('?ctdebug=0', '1'), { on: false, store: 'clear' });
});

test('parseDebugFlag: no param follows the stored flag', () => {
  assert.deepEqual(parseDebugFlag('?v=x', '1'), { on: true, store: null });
  assert.deepEqual(parseDebugFlag('', null), { on: false, store: null });
});

test('describe: tag, id and first class', () => {
  assert.equal(describe({ tagName: 'DIV', id: 'player', className: ' a b ' }), 'div#player.a');
  assert.equal(describe({ tagName: 'VIDEO', id: '', className: '' }), 'video');
  assert.equal(describe(null), 'null');
});

test('dbg is a no-op without a browser', () => {
  assert.doesNotThrow(() => dbg('x'));
});
