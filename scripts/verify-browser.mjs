#!/usr/bin/env node
/**
 * Serves dist/ with the real _headers and uses the site in Chromium, on a desktop and a phone screen: the demo, the
 * receipt checker (with files from disk, and with the keyboard alone), whether anything typed there is sent anywhere,
 * and whether any page cuts text off.
 */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { chromium } from "playwright";

const DIST = join(process.cwd(), "dist");
const MIME = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
};

function parseHeadersFile(raw) {
  const rules = [];
  let current = null;
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue;
    if (!line.startsWith(" ")) {
      current = { pattern: line.trim(), headers: [] };
      rules.push(current);
    } else if (current) {
      const idx = line.indexOf(":");
      if (idx > 0) current.headers.push([line.slice(0, idx).trim(), line.slice(idx + 1).trim()]);
    }
  }
  return rules;
}

function matchesPattern(pattern, pathname) {
  if (pattern === "/*") return true;
  if (pattern.endsWith("/*")) return pathname.startsWith(pattern.slice(0, -1));
  return pathname === pattern;
}

function resolveDistFile(pathname) {
  const clean = pathname.split("?")[0];
  if (clean === "/") return { file: join(DIST, "index.html"), status: 200 };
  const direct = join(DIST, clean.slice(1));
  if (existsSync(direct) && statSync(direct).isFile()) return { file: direct, status: 200 };
  const indexFile = join(direct, "index.html");
  if (existsSync(indexFile) && statSync(indexFile).isFile()) return { file: indexFile, status: 200 };
  return { file: join(DIST, "404.html"), status: 404 };
}

const headerRules = parseHeadersFile(readFileSync(join(DIST, "_headers"), "utf8"));
const server = createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  const { file, status } = resolveDistFile(url.pathname);
  for (const rule of headerRules) {
    if (matchesPattern(rule.pattern, status === 404 ? "/404.html" : url.pathname)) {
      for (const [k, v] of rule.headers) res.setHeader(k, v);
    }
  }
  res.statusCode = status;
  res.setHeader("Content-Type", MIME[extname(file)] ?? "application/octet-stream");
  res.end(readFileSync(file));
});

await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const baseUrl = `http://127.0.0.1:${server.address().port}`;

const SCREENS = { desktop: { width: 1280, height: 800 }, phone: { width: 390, height: 844 } };
const PAGES = ["/", "/docs/", "/examples/", "/security/", "/changelog/", "/no-such-page"];
const TOO_BIG = 6 * 1024 * 1024;
const MAX_LINES_IN_A_CELL = 8; // any more, and a sentence in a table turns into a tall, narrow column
const TIME_TO_SEND = 500; // milliseconds: long enough for a browser to send a form

// A genuine receipt from the library's test data, saved the way `avow sign` would leave it.
const { public_key: KEY, python_receipts: genuine } = JSON.parse(readFileSync("scripts/vectors/legacy_receipts.json", "utf8"));
const receiptText = JSON.stringify(genuine[0]);
// A second copy of a field in front of the real one. A person sees the false one, and avow 0.6.0 checks the real one.
const TRICKS = [
  ['"kind":', '"kind":"effect","kind":'],
  ['"payload":', '"payload":{"kind":"effect"},"payload":'],
];
const folder = mkdtempSync(join(tmpdir(), "avow-site-"));
const file = (name, content) => {
  const path = join(folder, name);
  writeFileSync(path, content);
  return path;
};

/** Waits for an answer that starts with these words and ends with this code, and says what was there instead. */
async function sees(page, box, words, code) {
  const starts = ([b, w]) => document.querySelector(b).textContent.startsWith(w);
  await page.waitForFunction(starts, [box, words], { timeout: 5_000 }).catch(() => {});
  const answer = await page.locator(box).textContent();
  assert.ok(answer.startsWith(words) && answer.endsWith(code), `${box} should say "${words}" and ${code || "no code"}, but says: ${answer}`);
}

async function demoWorks(page) {
  const answer = "#demo-result";
  await page.click("#verify");
  await sees(page, answer, "Nothing was changed.", "avow.verify.ok");
  await page.click("#tamper");
  await sees(page, answer, "Something was changed.", "avow.payload_hash_mismatch");
  assert.match(await page.inputValue("#receipt-payload"), /"approved_by": "mallory"/);
  await page.click("#reset");
  await sees(page, answer, "The original record is back.", "");
  assert.match(await page.inputValue("#receipt-payload"), /"approved_by": "dana"/);
}

/** From the first screen to the answer without a mouse: follow the link, pick the file, type the key, press Enter. */
async function checkerWorksWithTheKeyboard(page) {
  const picker = page.waitForEvent("filechooser"); // Playwright needs a moment to start listening, so ask before the keys
  await page.focus('a[href="#check"]');
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await (await picker).setFiles(file("receipt.json", `${receiptText}\n`));
  await page.waitForFunction(() => document.querySelector("#receipt-text").value !== "");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await page.keyboard.type(KEY);
  await page.keyboard.press("Enter");
  await sees(page, "#check-result", "Nothing was changed. This is what was signed:", "avow.verify.ok");
  assert.match(await page.locator("#check-result").textContent(), /"kind": "score"/);
}

async function checkerRefusesEverythingElse(page) {
  const answer = "#check-result";
  const press = () => page.click("#check-form button");

  await page.fill("#receipt-text", receiptText.replace('"score":0.5', '"score":0.9'));
  await sees(page, answer, "Press", "");
  await press();
  await sees(page, answer, "Something was changed.", "avow.payload_hash_mismatch");

  for (const [real, both] of TRICKS) {
    await page.fill("#receipt-text", receiptText.replace(real, both));
    await press();
    await sees(page, answer, "Don’t trust this.", "avow.input.invalid");
  }

  await page.fill("#receipt-text", receiptText);
  await page.fill("#sender-key", KEY.replace("8", "9"));
  await press();
  await sees(page, answer, "This was signed with a different key.", "avow.signer_mismatch");

  await page.fill("#sender-key", ` ${KEY} `);
  for (const broken of [receiptText.slice(0, 200), Uint8Array.from({ length: 2_000 }, (_, i) => i % 256)]) {
    await page.setInputFiles("#receipt-file", file("broken", broken));
    await page.waitForFunction((old) => document.querySelector("#receipt-text").value !== old, receiptText);
    await press();
    await sees(page, answer, "Don’t trust this.", "avow.input.invalid");
  }

  await page.setInputFiles("#receipt-file", file("video.mp4", new Uint8Array(TOO_BIG)));
  await sees(page, answer, "This page can’t open that file.", "");
  assert.equal(await page.inputValue("#receipt-text"), "");
  await press();
  await sees(page, answer, "This page can’t open that file.", "");

  await page.setInputFiles("#receipt-file", file("receipt.json", receiptText));
  await page.waitForFunction(() => document.querySelector("#receipt-text").value !== "");
  await page.setInputFiles("#receipt-file", []); // some browsers do this when you open the file picker again and cancel
  await sees(page, answer, "Press", "");
  assert.equal(await page.inputValue("#receipt-text"), "");
}

/** Collects the address of everything the page asks for from now on. */
function requestsFrom(page) {
  const sent = [];
  page.on("request", (request) => sent.push(request.url()));
  return sent;
}

/** If the script doesn't load, the browser would put the receipt in the address and send it. The _headers stop that. */
async function nothingIsSentWithoutTheScript(browser) {
  const page = await browser.newPage({ javaScriptEnabled: false });
  await page.goto(baseUrl, { waitUntil: "networkidle" });
  const sent = requestsFrom(page);
  await page.fill("#receipt-text", receiptText);
  await page.fill("#sender-key", KEY);
  await page.click("#check-form button", { noWaitAfter: true }); // a blocked form never finishes loading
  await page.waitForTimeout(TIME_TO_SEND);
  assert.deepEqual(sent, [], "the receipt should stay in the page when its script is off");
  await page.close();
}

/** No text runs off the side of the screen, and no table squeezes a sentence into a tall, narrow column. */
async function everythingFits(page) {
  const misfits = await page.evaluate((maxLines) => {
    const wide = (box) => box.scrollWidth > box.clientWidth;
    const tall = (cell) => cell.clientHeight > maxLines * Number.parseFloat(getComputedStyle(cell).lineHeight);
    return [...document.querySelectorAll("html, pre, table, td")]
      .filter((box) => wide(box) || (box.tagName === "TD" && tall(box)))
      .map((box) => `${box.tagName}: ${box.textContent.trim().slice(0, 60)}`);
  }, MAX_LINES_IN_A_CELL);
  assert.deepEqual(misfits, [], `${page.url()} doesn't fit a screen of ${page.viewportSize().width} pixels`);
}

const browser = await chromium.launch();
try {
  for (const viewport of Object.values(SCREENS)) {
    const page = await browser.newPage({ viewport });
    const problems = [];
    page.on("pageerror", (error) => problems.push(error.message));
    page.on("console", (message) => message.type() === "error" && problems.push(message.text()));
    for (const path of PAGES.toReversed()) {
      await page.goto(baseUrl + path, { waitUntil: "networkidle" });
      await everythingFits(page);
    }
    const expected = ["Failed to load resource: the server responded with a status of 404 (Not Found)"];
    const sent = requestsFrom(page);
    await demoWorks(page);
    await checkerWorksWithTheKeyboard(page);
    await checkerRefusesEverythingElse(page);
    assert.deepEqual(sent, [], "the demo and the checker should send nothing");
    assert.deepEqual(problems, expected, "the console should show nothing but the missing page");
    await page.close();
  }
  await nothingIsSentWithoutTheScript(browser);
  console.log(`Chromium: the demo and the receipt checker work and send nothing, and ${PAGES.length} pages fit, on ${Object.keys(SCREENS).join(" and ")}.`);
} finally {
  await browser.close();
  server.close();
  rmSync(folder, { recursive: true });
}
