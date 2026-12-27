# Building Poe Trade Watcher 2.9.81

Requirements: Node.js 18 or newer. `npx web-ext` downloads the packer on first use.

## Firefox package

1. From this folder, generate the Firefox copy of the source:
   node tools/build-firefox.js
   It writes ../PoeTradeFirefox from the shared source, writes the Firefox
   manifest (name "Poe Trade Watcher", `sidebar_action`, event page and
   `gecko_android.strict_min_version: 142.0`), and drops every line marked
   "chrome-only". On Android there is no sidebar API, so the toolbar launcher
   (`mobile-launcher.html/.js`) opens the panel in a reusable tab. The script
   fails if a Chrome-only API (chrome.sidePanel / chrome.offscreen) survives.
2. Package it:
   cd ../PoeTradeFirefox
   npx web-ext build --source-dir . --artifacts-dir dist

The generated Firefox manifest keeps the three host permissions
(`https://www.pathofexile.com/*`, `https://pathofexile2.com/*`,
`https://poe.ninja/*`) and both PoE 2 content-script matches from the Chrome
source. Firefox 142+ lists both official trade sites as granted hosts at
install; existing Firefox installs from before 2.9.81 receive the standard
update prompt for the new `pathofexile2.com` host when the update is applied.

## Chrome / Edge package

The same files are loaded unpacked or zipped directly. No transform is applied.

## Third-party code

pako 2.1.0 (MIT AND Zlib), unmodified, from the official release:
  https://github.com/nodeca/pako/blob/2.1.0/dist/pako.min.js
  https://github.com/nodeca/pako/tree/2.1.0/lib
Shipped pako.min.js: 46,859 bytes, SHA-256
EDE2693A4A6A5126B9D35669062B358ECAB6AE7B9B86A1CF302FEB45A8514907
It inflates Path of Building codes. No other third-party code is included.
The Cinzel and Barlow Semi Condensed fonts are unmodified woff2 files with
their OFL licences in fonts/.
