import { addStyle } from './util.js';

const HIDE = [
  'ytm-mealbar-promo-renderer',
  'ytm-statement-banner-renderer',
  'ytm-promoted-sparkles-web-renderer',
  'ytm-promoted-video-renderer',
  'ytm-companion-ad-renderer',
  'ytm-ad-slot-renderer',
  'ad-slot-renderer',
  'ytm-paid-content-overlay-renderer',
  'ytm-engagement-panel-section-list-renderer[target-id="engagement-panel-ads"]',
  '.ytp-ad-module',
  '.ytp-ad-overlay-container',
  '.ad-container',
  '.upsell-dialog-renderer',
  'ytm-upsell-dialog-renderer',
];

export const UI_CSS = `
${HIDE.join(',\n')} { display: none !important; }
html { touch-action: manipulation; }
#player-container-id { touch-action: none; }
#ct-buttons { position: absolute; top: 8px; left: 8px; z-index: 60; display: flex; gap: 6px; }
#ct-pip, #ct-dock-btn {
  min-width: 36px; height: 30px; padding: 0 8px; border: 0; border-radius: 15px;
  background: rgba(0,0,0,.55); color: #fff; font: 600 13px/30px -apple-system, system-ui, sans-serif;
  -webkit-tap-highlight-color: transparent; cursor: pointer;
}
`;

export const SHORTS_CSS = `
ytm-reel-shelf-renderer,
ytm-shorts-lockup-view-model,
ytm-rich-section-renderer:has(ytm-shorts-lockup-view-model),
ytm-pivot-bar-item-renderer:has(.pivot-shorts),
ytm-video-with-context-renderer:has(a[href^="/shorts"]),
ytm-compact-video-renderer:has(a[href^="/shorts"]) { display: none !important; }
`;

export function buildCss(config) {
  return config && config.hideShorts ? UI_CSS + SHORTS_CSS : UI_CSS;
}

export function installUi(config) {
  addStyle(buildCss(config), 'ct-ui');
  // iOS ignores user-scalable=no; cancelling Safari's gesture events is what blocks pinch-zoom.
  for (const t of ['gesturestart', 'gesturechange']) {
    document.addEventListener(t, (e) => e.preventDefault(), { passive: false });
  }
}
