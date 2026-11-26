import { test } from 'node:test';
import assert from 'node:assert/strict';
import { UI_CSS, SHORTS_CSS, buildCss } from '../src/ui.js';

test('UI_CSS hides upsells and ad containers', () => {
  for (const sel of ['ytm-mealbar-promo-renderer', 'ytm-statement-banner-renderer', 'ytm-promoted-sparkles-web-renderer', 'ytm-companion-ad-renderer', '.ytp-ad-module']) {
    assert.ok(UI_CSS.includes(sel), sel);
  }
  assert.match(UI_CSS, /display:\s*none\s*!important/);
});

test('UI_CSS styles the player buttons', () => {
  assert.ok(UI_CSS.includes('#ct-buttons'));
  assert.ok(UI_CSS.includes('#ct-pip'));
  assert.ok(UI_CSS.includes('#ct-dock-btn'));
});

test('UI_CSS keeps our buttons top-left, clear of YouTube top-right controls', () => {
  const rule = UI_CSS.match(/#ct-buttons\s*\{([^}]*)\}/)[1];
  assert.match(rule, /left:\s*8px/);
  assert.doesNotMatch(rule, /right:/);
});

test('UI_CSS stops browser pan/pull-to-refresh on the player and double-tap zoom', () => {
  assert.match(UI_CSS, /#player-container-id\s*\{[^}]*touch-action:\s*none/);
  assert.match(UI_CSS, /html\s*\{[^}]*touch-action:\s*manipulation/);
});

test('SHORTS_CSS targets shorts shelves and links', () => {
  assert.ok(SHORTS_CSS.includes('ytm-reel-shelf-renderer'));
  assert.ok(SHORTS_CSS.includes('a[href^="/shorts"]'));
});

test('buildCss adds shorts rules only when hideShorts is on', () => {
  assert.equal(buildCss({ hideShorts: false }), UI_CSS);
  assert.equal(buildCss({ hideShorts: true }), UI_CSS + SHORTS_CSS);
  assert.equal(buildCss({}), UI_CSS);
});

test('no HTML injection APIs in ui.js', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../src/ui.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /innerHTML|outerHTML|insertAdjacentHTML/);
});
