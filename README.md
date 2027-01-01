# avow.gainratio.com

The website for [Avow](https://github.com/gainratio/avow): home page, documentation, examples, security page and changelog.

**What Avow does.** You approve a release and send the approval to a customer. It gets forwarded, copied into tickets and saved in someone else's system. Three months later, there is an argument about what you approved.

With Avow, you sign the approval when you make it. The customer gets one small file, the receipt, and your public key. They can check on their own computer, with no internet, that it is exactly what you signed. If one word was changed on the way, the check fails. You could still sign a different version yourself later, so give people the receipt on the day you sign it if they need to rule that out.

**What is in this repo.** Plain HTML, CSS and one small script. The script runs the demo on the home page, where you can check a real receipt, change a name in it, and see the check fail. It runs in your browser and sends nothing anywhere.

## Run it

You need Node 22 or newer.

```sh
npm ci
npx playwright install chromium   # first time only
npm run gate
```

`npm run gate` builds the site into `dist/`, checks every page, and runs the demo in a real Chromium browser. To look at the site, serve that folder:

```sh
python3 -m http.server -d dist 8000   # then open http://localhost:8000
```

## Technical details

| Path | What it is |
|---|---|
| `index.html` | Home page with the receipt demo |
| `docs/`, `examples/`, `security/`, `changelog/` | The other pages |
| `404.html` | Shown for unknown addresses; not indexed |
| `assets/verify.js` | The demo. Checks the SHA-256 fingerprint and Ed25519 signature with the browser's built-in WebCrypto |
| `llms.txt` | A plain-text summary of the site for AI tools |
| `_headers` | Security headers. The content security policy allows only files from this site and no network requests from the page |
| `scripts/build.mjs` | Copies a fixed list of files into `dist/`. Add new public files to that list |
| `scripts/check.mjs` | Checks titles, descriptions, links, structured data and headers, and runs the demo's check in Node |
| `scripts/verify-browser.mjs` | Serves `dist/` with the real headers and clicks through the demo in Chromium |
| `scripts/live-probe.mjs` | Checks the live site (`npm run probe:live`) |

Deploy:

```sh
npm run gate
npx wrangler pages deploy dist --project-name avow-docs --branch main
```

Library source: [gainratio/avow](https://github.com/gainratio/avow). Project page: [open-source.gainratio.com/avow](https://open-source.gainratio.com/avow/). License: [MIT](./LICENSE).
