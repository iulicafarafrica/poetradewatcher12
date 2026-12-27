# Chrome Web Store notes (not shipped)

Working notes for the store dashboard. This file is not part of the packaged
extension.

## Permission justifications

- **`unlimitedStorage`** — the extension stores up to 2,000 saved items (each
  with its full modifier list, icon URL and price history), up to 200 builds with
  their imported gear, up to 300 watchers and a cache of item artwork. Chrome's
  default quota for `chrome.storage.local` (10 MB) is exhausted by a normal
  collection, and a full collection would silently stop saving.
- **`offscreen`** — plays a short two-tone alert when a watched listing's price
  changes. A service worker cannot use Web Audio, so an offscreen document with
  reason `AUDIO_PLAYBACK` is created on demand, plays two brief tones and closes
  itself. Nothing is rendered or read there, no data is stored, and it runs only
  while the user has the sound switch on (at most once every 5 seconds).
- **`notifications`** — desktop notification when a watched listing is sold,
  changes price, reaches the target price, or a whitelisted seller lists an item.
- **`alarms`** — re-checks the watched listings at the interval the user chooses
  (1–60 minutes).
- **`storage`** — keeps saved items, builds, watchers and settings locally.
- **`scripting`** — only for "Read page": reads the Mobalytics build tab the user
  has open and explicitly asks the extension to read. The optional host
  permission is requested at that click.
- **`sidePanel`** — the whole interface is a side panel.
- **Host permissions** — `https://www.pathofexile.com/*` hosts the original
  Path of Exile 1 and 2 trade sites and the public trade API the worker reads
  (listings, searches, watched searches, imports). `https://pathofexile2.com/*`
  is the second official Path of Exile 2 trade site; the content script runs
  there to add the row actions and may fetch a row from that page's own
  same-origin `/api/trade` endpoints using the site session the browser already
  has; PoE 1 URLs/API calls never use that host. `https://poe.ninja/*` supplies
  public currency exchange rates. No other site is read; Discord, ntfy, Craft
  of Exile and Mobalytics stay optional permissions requested on use.

## Open item

- The privacy policy links to GitHub issues for contact. A dedicated email
  address can replace that line, and add-ons.mozilla.org asks for a support
  email at submission time.
