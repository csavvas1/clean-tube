export const DEFAULTS = Object.freeze({
  hideShorts: false,
  sponsorBlock: true,
  maxQuality: true,
  autoPip: true,
  miniPlayer: true,
});

export function loadConfig(raw) {
  const out = { ...DEFAULTS };
  if (raw && typeof raw === 'object') {
    for (const k of Object.keys(DEFAULTS)) {
      if (typeof raw[k] === 'boolean') out[k] = raw[k];
    }
  }
  return out;
}
