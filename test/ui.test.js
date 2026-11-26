import { test } from 'node:test';
import assert from 'node:assert/strict';
import { UI_CSS, SHORTS_CSS, buildCss, isAppBanner, lockViewport } from '../src/ui.js';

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

test('UI_CSS stops browser pan/pull-to-refresh on the player and pinch/double-tap zoom', () => {
  assert.match(UI_CSS, /#player-container-id\s*\{[^}]*touch-action:\s*none/);
  assert.match(UI_CSS, /html\s*\{[^}]*touch-action:\s*pan-x pan-y/);
});

test('UI_CSS removes browser feel: bounce, callouts, selection, tap flash', () => {
  assert.match(UI_CSS, /overscroll-behavior:\s*none/);
  assert.match(UI_CSS, /-webkit-touch-callout:\s*none/);
  assert.match(UI_CSS, /-webkit-user-select:\s*none/);
  assert.match(UI_CSS, /-webkit-tap-highlight-color:\s*transparent/);
  assert.match(UI_CSS, /input,\s*textarea[^{]*\{[^}]*-webkit-user-select:\s*text/);
});

test('UI_CSS hides "Open App" links and app-promo bottom sheets', () => {
  assert.ok(UI_CSS.includes('a[href^="vnd.youtube"]'));
  assert.ok(UI_CSS.includes('ytm-bottom-sheet-renderer:has(a[href^="vnd.youtube"])'));
});

test('isAppBanner matches only the Safari smart app banner meta', () => {
  const meta = (name) => ({ nodeName: 'META', getAttribute: (k) => (k === 'name' ? name : null) });
  assert.equal(isAppBanner(meta('apple-itunes-app')), true);
  assert.equal(isAppBanner(meta('Apple-Itunes-App')), true);
  assert.equal(isAppBanner(meta('viewport')), false);
  assert.equal(isAppBanner({ nodeName: 'DIV', getAttribute: () => 'apple-itunes-app' }), false);
  assert.equal(isAppBanner(null), false);
});

test('lockViewport caps zoom without dropping existing viewport settings', () => {
  assert.equal(lockViewport('width=device-width,initial-scale=1'), 'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no');
  assert.equal(lockViewport('width=device-width, maximum-scale=5, user-scalable=yes'), 'width=device-width, maximum-scale=1, user-scalable=no');
  assert.equal(lockViewport(''), 'maximum-scale=1, user-scalable=no');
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
