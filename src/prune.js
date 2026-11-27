export const AD_KEYS = ['adPlacements', 'adSlots', 'playerAds', 'adBreakHeartbeatParams'];

export const AD_RENDERERS = new Set([
  'adSlotRenderer',
  'promotedSparklesWebRenderer',
  'promotedVideoRenderer',
  'compactPromotedVideoRenderer',
  'youThereRenderer',
]);

const AD_TEXT = new RegExp('"(' + [...AD_KEYS, ...AD_RENDERERS].join('|') + ')"');

export function hasAdText(str) {
  return typeof str === 'string' && AD_TEXT.test(str);
}

function hasAdRenderer(o) {
  if (!o || typeof o !== 'object') return false;
  for (const k of Object.keys(o)) if (AD_RENDERERS.has(k)) return true;
  return false;
}

function isAdItem(x) {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return false;
  return hasAdRenderer(x) || hasAdRenderer(x.richItemRenderer && x.richItemRenderer.content);
}

export function pruneAds(root, stats) {
  if (!root || typeof root !== 'object') return root;
  const seen = new WeakSet();
  const stack = [root];
  while (stack.length) {
    const node = stack.pop();
    if (!node || typeof node !== 'object' || seen.has(node)) continue;
    seen.add(node);
    if (Array.isArray(node)) {
      for (let i = node.length - 1; i >= 0; i--) {
        if (isAdItem(node[i])) { node.splice(i, 1); if (stats) stats.removed++; }
        else if (node[i] && typeof node[i] === 'object') stack.push(node[i]);
      }
    } else {
      for (const k of AD_KEYS) if (k in node) { delete node[k]; if (stats) stats.removed++; }
      for (const k of Object.keys(node)) {
        const v = node[k];
        if (v && typeof v === 'object') stack.push(v);
      }
    }
  }
  return root;
}
