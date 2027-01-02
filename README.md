# avow.gainratio.com

The website for [Avow](https://github.com/gainratio/avow). You can check a signed record on it without installing anything.

> A Python and TypeScript library that signs a JSON record, such as an approval, so anyone can check offline that it's exactly what you signed.

The site is plain HTML, CSS and one small script. On the home page you can change a name in a signed record and see the check fail. You can also check a receipt, which is the signed file that someone sent you. It all runs in your own browser and sends nothing anywhere.

## Run it

You need Node 22 or newer.

```sh
npm ci
npx playwright install chromium firefox webkit   # first time only
npm run gate
```

`npm run gate` builds the site into `dist/`, checks every page, tests the receipt checker, and uses the site in the browser engines behind Chrome, Firefox and Safari. To look at the site, serve that folder:

```sh
python3 -m http.server -d dist 8000   # then open http://localhost:8000
```

## Technical details

| Path | What it is |
|---|---|
| `index.html` | Home page with the demo and the receipt checker |
| `docs/`, `examples/`, `security/`, `changelog/` | The other pages |
| `404.html` | Shown for unknown addresses; not indexed |
| `assets/verify.js` | The receipt checker. Makes the same checks as `avow verify` with the browser's built-in WebCrypto, and also refuses what the next version of Avow will refuse |
| `llms.txt` | A plain-text summary of the site for AI tools |
| `_headers` | Security headers. The content security policy allows only files from this site and no network requests from the page |
| `scripts/build.mjs` | Copies a fixed list of files into `dist/`. Add new public files to that list |
| `scripts/check.mjs` | Checks titles, descriptions, links, structured data and headers. If you change a file in `assets/`, it tells you the new address to write, because browsers keep the old file for a year |
| `scripts/vectors/` | The library's own test receipts, and `tricks.json`: receipts that fooled an earlier version of the checker |
| `scripts/verify.test.mjs` | Tests the checker's code with those receipts |
| `scripts/verify-browser.mjs` | Uses the site in three browsers, on a desktop and a phone screen, and tries to fool the checker |
| `scripts/serve-dist.mjs` | Serves `dist/` with the real headers (all but one), for that test |
| `scripts/live-probe.mjs` | Checks the live site (`npm run probe:live`) |

Deploy:

```sh
npm run gate
npx wrangler pages deploy dist --project-name avow-docs --branch main
```

Library source: [gainratio/avow](https://github.com/gainratio/avow). Project page: [open-source.gainratio.com/avow](https://open-source.gainratio.com/avow/). License: [MIT](./LICENSE).
