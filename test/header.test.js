import { test } from 'node:test';
import assert from 'node:assert/strict';
import { header, CONFIG_BLOCK, RAW } from '../scripts/header.mjs';

test('header has required userscript keys', () => {
  const h = header('1.2.3');
  assert.match(h, /^\/\/ ==UserScript==\n/);
  assert.match(h, /\/\/ ==\/UserScript==\n$/);
  assert.match(h, /@version\s+1\.2\.3\n/);
  assert.match(h, /@match\s+\*:\/\/m\.youtube\.com\/\*\n/);
  assert.match(h, /@run-at\s+document-start\n/);
  assert.match(h, /@inject-into\s+page\n/);
  assert.match(h, /@grant\s+none\n/);
  assert.ok(h.includes(`@updateURL    ${RAW}/clean-tube.meta.js`));
  assert.ok(h.includes(`@downloadURL  ${RAW}/clean-tube.user.js`));
  assert.ok(!h.includes('@noframes'));
});

test('config block defines CT_CONFIG with all flags', () => {
  assert.match(CONFIG_BLOCK, /var CT_CONFIG = \{/);
  for (const k of ['hideShorts', 'sponsorBlock', 'maxQuality', 'autoPip', 'miniPlayer']) {
    assert.ok(CONFIG_BLOCK.includes(k), k);
  }
});
