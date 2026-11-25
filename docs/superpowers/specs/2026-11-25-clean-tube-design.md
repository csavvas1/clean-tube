# Clean Tube — Design

Date: 2026-11-25
Status: Approved 2026-11-25

## Goal

Ad-free YouTube on the user's iPhone, free forever (no subscription, no paid Apple
developer account, no Mac, no home server), as close to the YouTube app experience as
Safari allows.

## Constraints

- No always-on home hardware → no server-side video proxy.
- Vercel/data-centre extraction rejected: YouTube bot-blocks data-centre IPs and stream
  URLs are IP-bound, so all video bytes would need proxying (free bandwidth exhausted).
- Embedded-player PWA rejected: embedded player still serves ads.
- Built and tested on the user's Windows work PC; nothing server-like runs on it.

## Approach

A single userscript (`clean-tube.user.js`) run by the free, open-source **Userscripts**
Safari extension (App Store, by quoid) on `m.youtube.com`. The script removes ad data
before YouTube's player sees it (instead of hiding ads after load, which is what makes
Brave stall on the thumbnail), and adds app-like behaviour.

## User pain points addressed

| Pain (Brave today) | Fix |
|---|---|
| Video stuck on thumbnail, needs reload | Ad data pruned at source → player never waits on blocked ad requests |
| Stops when phone locks | Page-visibility override + Media Session controls |
| Looks like a website | Banner/upsell/ad-slot removal, Home Screen shortcut, auto-PiP |
| Clunky controls | Max quality, PiP button, swipe-down mini player, SponsorBlock auto-skip |

## Components

Source is split into small modules, bundled by esbuild into one IIFE userscript.

1. **`prune.js` — ad-data removal (core).**
   - Pure function `pruneAds(obj)` deletes ad keys anywhere in a YouTube JSON object:
     `adPlacements`, `adSlots`, `playerAds`, `adBreakHeartbeatParams`, and feed/watch-next
     items whose renderer is an ad (`adSlotRenderer`, `promotedSparklesWebRenderer`,
     `promotedVideoRenderer`, `compactPromotedVideoRenderer`).
   - Hooks (page context, `document-start`): `JSON.parse`, `Response.prototype.json`,
     and a setter trap on `window.ytInitialPlayerResponse` / `ytInitialData`. Every
     parsed object passes through `pruneAds` only if it contains a target key (cheap check).
2. **`adskip.js` — fallback for ads that still slip through** (e.g. server-stitched ads).
   Watches the player for the `ad-showing` class; when present: mute, jump to the ad's
   end, click any skip button, then restore volume.
3. **`background.js` — keep playing when locked/backgrounded.**
   Forces `document.hidden=false` and `visibilityState='visible'`; swallows
   `visibilitychange`/`webkitvisibilitychange`/`blur` at capture phase so YouTube never
   pauses itself. Sets `navigator.mediaSession` metadata (title, channel, thumbnail) and
   play/pause/seek handlers for lock-screen controls.
4. **`pip.js` — picture-in-picture like the app.**
   Sets `autopictureinpicture` on the `<video>` and removes `disablepictureinpicture`, so
   swiping home shrinks the video to a floating window. Adds a PiP button to the player
   (uses `webkitSetPresentationMode('picture-in-picture')`, fallback
   `requestPictureInPicture()`). Re-applies on every SPA navigation (new video element).
5. **`miniplayer.js` — swipe-down mini player like the app.**
   Vertical swipe-down gesture on the player (threshold ~80 px, ignores horizontal
   scrubbing) collapses the player into a fixed bar docked above the bottom nav
   (thumbnail-size video + title + play/pause + close). The page underneath navigates
   normally (home, search, channels) while the same `<video>` keeps playing. Tap bar →
   navigate back to the watch URL, expanded. Swipe bar sideways or tap ✕ → stop + close.
   Implementation (validated by spike 2026-11-25): YouTube's SPA destroys the `<video>`
   when leaving the watch page, so the watch page is never left. On dock, add class
   `ct-docked` to `<html>` (CSS pins `#player-container-id` as a 160×90 bar above the
   bottom edge) and open a same-origin `<iframe id="ct-browse">` (m.youtube.com allows
   SAMEORIGIN framing) covering the rest of the screen, starting at `/`. Browsing happens
   inside the frame; the parent's video keeps playing. The script also runs inside the
   frame (frame mode, `window.top !== window`): it only prunes ads, hides UI clutter and
   intercepts taps on `/watch` links, posting `{ct:'play', href}` to the parent. Parent
   then removes the frame, undocks and clicks a temporary `<a href>` so YouTube's own SPA
   loads the new video in the same player. Tap dock → undock (frame removed). ✕ → pause +
   undock. Must pass browser test (playback continues across 3 in-frame navigations) or
   ships disabled, with PiP as the fallback.
6. **`ui.css` + `ui.js` — app-like screen.**
   Hides: "Open app" / Premium mealbar upsells, statement banners, leftover ad
   containers, promoted items. Optional Shorts hiding (config flag, default off).
7. **`quality.js` — highest available quality** on each video via the player API
   (`setPlaybackQualityRange`), best effort.
8. **`sponsorblock.js` — auto-skip sponsor segments.**
   Fetches `https://sponsor.ajay.app/api/skipSegments?videoID=…` (categories: sponsor,
   selfpromo, interaction) via plain `fetch` (GM APIs are unavailable with
   `@inject-into page`; m.youtube.com CSP has no `connect-src`, API sends CORS headers);
   seeks past segments on `timeupdate`. Failure = silent no-op.
9. **`config.js`** — flags at top of the built script: `hideShorts`, `sponsorBlock`,
   `maxQuality`, `autoPip`, `miniPlayer`. Editable in the Userscripts app on the phone.
10. **`main.js`** — wires modules; re-runs per-video modules on YouTube SPA navigation
   (`yt-navigate-finish` / `state-navigateend` events + URL change fallback).

Userscript header: `@match *://m.youtube.com/*`, `@run-at document-start`,
`@inject-into page`, `@grant none`, `@version` (bumped every build),
`@updateURL` → raw `dist/clean-tube.meta.js`, `@downloadURL` → raw
`dist/clean-tube.user.js`. Runs in subframes too (needed for frame mode).

m.youtube.com enforces Trusted Types (`require-trusted-types-for 'script'`): the script
never uses `innerHTML`; all DOM is built with `createElement`/`textContent`, CSS via a
`<style>` element's `textContent`.

## Data flow

Safari loads m.youtube.com → script installs hooks before YouTube's code runs →
YouTube fetches player/next JSON → hooks prune ad keys → player starts content
immediately → per-video modules (PiP, quality, SponsorBlock, Media Session) attach to the
new `<video>` → on navigation, repeat.

## Error handling

Every module is wrapped in try/catch and fails independently; a broken module must
never block playback. Prune hooks always return the original object if pruning throws.
`?cleantube=off` URL param disables the script for quick A/B debugging.

## Distribution & install

- Repo: pushed to a **public** GitHub repo
  (`csavvas1/clean-tube`) so Userscripts can auto-update from the raw URL without a token.
- Built files committed at `dist/clean-tube.user.js` + `dist/clean-tube.meta.js`.
- Early smoke test: before full build-out, a minimal script confirms on the real iPhone
  that page-context injection works under Trusted Types and hooks install before
  YouTube's scripts (shows a small badge with the result).
- iPhone setup (one-time): install Userscripts → enable it in Safari → open the raw
  `.user.js` link in Safari → Install. Settings → Apps → Safari → enable extension for
  youtube.com ("Allow"). Settings → General → Picture in Picture → Start Automatically
  on. Add m.youtube.com to Home Screen with "Open as Web App" **off** (extensions don't run
  in standalone web apps).

## Testing

- **Unit (node:test):** `pruneAds` against saved fixture JSON (player response with
  `adPlacements`/`playerAds`, watch-next with promoted items) — ad keys gone, content
  keys untouched; no-op on clean objects; never throws on odd input.
- **Browser (Playwright, iPhone 15 device profile, WebKit; fallback system Chrome if
  WebKit download is blocked by corporate TLS):** load a known monetized video on
  m.youtube.com with the built script injected; assert (a) no `adPlacements` reach the
  player, (b) `video.currentTime` advances within 10 s without reload, (c) dispatching a
  hidden-visibility event does not pause playback, (d) PiP attributes present, (e) upsell
  banners hidden, (f) swipe-down docks the mini player and playback continues across 3
  SPA navigations.
- **Real device:** user confirms on iPhone — first-tap playback, lock-screen play,
  auto-PiP on swipe home, no ads across ~5 videos.

## Known limits

- Runs inside Safari: a slim Safari bar remains (minimises on scroll).
- YouTube changes can break pieces; fix = edit script, push, phone auto-updates.
- Server-stitched ads (if YouTube rolls them out to the user) can only be fast-skipped,
  not removed.

## Out of scope

TV (SmartTube already recommended), Android, desktop YouTube, downloads, standalone
native app.
