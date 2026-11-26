# Clean Tube

Ad-free, app-like YouTube in iPhone Safari. One userscript for m.youtube.com:

- ads removed before the player sees them (plus a fast-skip fallback)
- keeps playing with the screen locked or Safari in the background, with lock-screen controls
- Picture in Picture when you leave Safari from YouTube's full-screen view
- swipe the video down for a mini player and keep browsing
- SponsorBlock skips sponsor segments
- highest available quality

## Install (iPhone, ~3 minutes)

1. Install **Userscripts** (free, by Justin Wasack) from the App Store.
2. **Settings → Apps → Safari → Extensions → Userscripts**: turn it **On**, set **m.youtube.com** to **Allow**.
3. In Safari open
   `https://raw.githubusercontent.com/csavvas1/clean-tube/main/dist/clean-tube.user.js`
   → tap the **Userscripts** icon in the address bar → **Install**.
4. **Settings → General → Picture in Picture → Start PiP Automatically**: On.
5. Optional app icon: open m.youtube.com → Share → **Add to Home Screen**, with **Open as Web App OFF** (extensions don't run in web-app mode).

## Using it

| Do this | Get this |
|---|---|
| Lock the phone / switch app while a video plays | Audio keeps going; control it from the lock screen |
| Tap YouTube's full-screen button, then swipe home | Floating video (iOS only does PiP from full screen) |
| Swipe the video **down** | Mini player at the bottom; browse above it |
| Tap or swipe up on the mini video or its title | Back to full size |
| Tap a video while browsing in mini mode | It opens full size |
| Tap **✕** or swipe the mini bar sideways | Stop and close the mini player |

## Settings

Open the Userscripts app → **Clean Tube** → edit the block at the top:

```js
var CT_CONFIG = {
  hideShorts: false,   // true = hide Shorts shelves and tab
  sponsorBlock: true,  // skip sponsor / self-promo / "subscribe" segments
  maxQuality: true,    // pick the highest quality
  autoPip: true,       // PiP when you leave Safari
  miniPlayer: true     // swipe-down mini player
};
```

Automatic updates overwrite these edits — re-apply them after an update, or turn off updates for this script in the Userscripts app.

## Updates

The Userscripts app checks `clean-tube.meta.js` and only updates when `@version` increases. Every change to this repo bumps `version` in `package.json` and rebuilds `dist/`.

## Kill switch

Add `&cleantube=off` (or `?cleantube=off`) to any m.youtube.com URL to load that page without Clean Tube. Useful to tell whether a problem is YouTube's or ours.

## Troubleshooting

| Problem | Fix |
|---|---|
| Nothing changes, ads still show | Userscripts must be **Allowed** for m.youtube.com (step 2); make sure you're on **m.**youtube.com, not the YouTube app. |
| Stops when locked | Start playback first, then lock. If iOS still pauses it, press play on the lock screen once. |
| No PiP when leaving Safari | Go full screen first (YouTube's button), then leave. Check `autoPip` / PiP in iOS settings (step 4). |
| Mini player missing | Check `miniPlayer` is `true` in the config block. Swipe down on the video itself. |
| Something broke after a YouTube change | Use the kill switch to confirm, then open an issue on the repo. |

## Development

```bash
npm install
npm test            # unit tests (node:test)
npm run build       # dist/clean-tube.user.js + dist/clean-tube.meta.js
py e2e/e2e.py       # Playwright checks against live m.youtube.com (CT_HEADED=1 to watch)
```

Release: bump `version` in `package.json`, `npm test && npm run build && py e2e/e2e.py`, commit `dist/`, push.
