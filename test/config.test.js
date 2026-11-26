import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS, loadConfig } from '../src/config.js';

test('defaults when nothing given', () => {
  assert.deepEqual(loadConfig(undefined), DEFAULTS);
  assert.deepEqual(loadConfig(null), DEFAULTS);
  assert.deepEqual(loadConfig('junk'), DEFAULTS);
});

test('user values override defaults, unknown keys ignored', () => {
  const c = loadConfig({ hideShorts: true, miniPlayer: false, bogus: 1 });
  assert.equal(c.hideShorts, true);
  assert.equal(c.miniPlayer, false);
  assert.equal(c.sponsorBlock, true);
  assert.equal('bogus' in c, false);
});

test('non-boolean values ignored', () => {
  assert.equal(loadConfig({ sponsorBlock: 'no' }).sponsorBlock, true);
});
