# avow.gainratio.com

The website for [Avow](https://github.com/gainratio/avow): home page, documentation, examples, security page and changelog.

**What Avow does.** You approve a release and send the customer a record of it. It gets forwarded, copied into tickets and saved in someone else's system. Three months later, there is an argument about what you approved.

With Avow, you sign the record when you make it. The customer gets a small file, called a receipt, and your public key. They can check on their own computer, with no internet, that it is exactly what you signed. If one word was changed on the way, the check fails. One catch: nothing stops you signing a different version later. So send the receipt the same day, and the customer holds that day's version.

**What is in this repo.** Plain HTML, CSS and one small script, which does two things on the home page. You can change a name in a signed record and see the check fail. And you can check a receipt that someone sent you, without installing anything. It all runs in your browser and sends nothing anywhere.

## Run it

You need Node 22 or newer.

```sh
npm ci
npx playwright install chromium   # first time only
npm run gate
```

`npm run gate` builds the site into `dist/`, checks every page, tests the receipt checker, and uses the site in a real Chromium browser. To look at the site, serve that folder:

```sh
python3 -m http.server -d dist 8000   # then open http://localhost:8000
```

## Technical details

| Path | What it is |
|---|---|
| `index.html` | Home page with the demo and the receipt checker |
| `docs/`, `examples/`, `security/`, `changelog/` | The other pages |
| `404.html` | Shown for unknown addresses; not indexed |
| `assets/verify.js` | The receipt checker. Makes the same checks as `avow verify`, with the browser's built-in WebCrypto |
| `llms.txt` | A plain-text summary of the site for AI tools |
| `_headers` | Security headers. The content security policy allows only files from this site and no network requests from the page |
| `scripts/build.mjs` | Copies a fixed list of files into `dist/`. Add new public files to that list |
| `scripts/check.mjs` | Checks titles, descriptions, links, structured data and headers |
| `scripts/verify.test.mjs` | Tests the receipt checker with the library's own test receipts, in `scripts/vectors/` |
| `scripts/verify-browser.mjs` | Serves `dist/` with the real headers and uses the site in Chromium, on a desktop and a phone screen |
| `scripts/live-probe.mjs` | Checks the live site (`npm run probe:live`) |

Deploy:

```sh
npm run gate
npx wrangler pages deploy dist --project-name avow-docs --branch main
```

Library source: [gainratio/avow](https://github.com/gainratio/avow). Project page: [open-source.gainratio.com/avow](https://open-source.gainratio.com/avow/). License: [MIT](./LICENSE).
