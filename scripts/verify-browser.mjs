#!/usr/bin/env node
/**
 * Uses the site in the engines behind Chrome, Firefox and Safari: every page, the demo, and the receipt checker. The
 * checker gets the library's own test receipts (vectors/receipt_texts.json), the tricks that once fooled it
 * (vectors/tricks.json), and browsers that lack something.
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, firefox, webkit } from "playwright";
import { serveDist } from "./serve-dist.mjs";

const ENGINES = { Chromium: chromium, Firefox: firefox, WebKit: webkit };
const SCREENS = { desktop: { width: 1280, height: 800 }, phone: { width: 390, height: 844 } };
const PAGES = ["/", "/docs/", "/examples/", "/security/", "/changelog/", "/no-such-page"];
const MAX_LINES_IN_A_CELL = 8; // any more, and a sentence in a table turns into a tall, narrow column
const TOO_BIG = 6 * 1024 * 1024;
const LONG_TEXT = 1_300_000; // letters. Safari's engine gives up on some patterns before this, and doesn't say so
const TIME_TO_SHOW = 300; // milliseconds: long enough for a late answer to appear, or for a form to be sent
const TIME_TO_ANSWER = 10_000; // milliseconds: a slow computer needs a while for the longest receipts
const CANT_READ_AGAIN = /^Failed to load resource/; // what Safari notes in the console when a file has changed

const vectors = (name) => JSON.parse(readFileSync(`scripts/vectors/${name}.json`, "utf8"));
const tricks = vectors("tricks");
const KEY = tricks.genuine.public_key;
const GENUINE = JSON.stringify(tricks.genuine);
const CHANGED = GENUINE.replace("dana", "mallory");
const ANOTHER_KEY = KEY.replace("3", "4");

const ANSWER = "#check-result";
const PASSES = ["Nothing was changed. This is what was signed:", "avow.verify.ok"];
const IS_CHANGED = ["Something was changed. This isn’t what was signed. If you pasted it, open the file instead.", "avow.payload_hash_mismatch"];
const IS_BROKEN = ["Don’t trust this.", "avow.input.invalid"];
const PROVES_NOTHING = ["The signature is no good.", "avow.signature_invalid"];
const WRONG_KEY = ["This was signed with a different key.", "avow.signer_mismatch"];
const UNKNOWN_FORMAT = ["This receipt uses a format that this page doesn’t know.", "avow.receipt_schema_mismatch"];
const ANSWERS = [PASSES, IS_CHANGED, IS_BROKEN, PROVES_NOTHING, WRONG_KEY, UNKNOWN_FORMAT];
const IS_UNREADABLE = ["This page can’t read that file.", ""];
const CANT_CHECK = ["This browser can’t check it.", ""];
const WAITS = ["Press “Check the receipt”", ""];
const IS_CHECKING = ["Checking…", ""];

/** The two files that somebody opens, another version of each, and the answer to that one. */
const OPENED = [
  { picker: "#receipt-file", field: "#receipt-text", name: "receipt.json", good: GENUINE, other: CHANGED, answer: IS_CHANGED },
  { picker: "#key-file", field: "#sender-key", name: "signing.key.pub", good: KEY, other: ANOTHER_KEY, answer: WRONG_KEY },
];

const folder = mkdtempSync(join(tmpdir(), "avow-site-"));
const file = (name, content) => {
  const path = join(folder, name);
  writeFileSync(path, content);
  return path;
};

let site;
before(async () => {
  site = await serveDist();
});
after(() => {
  site.close();
  rmSync(folder, { recursive: true });
});

/** Waits for an answer that starts with these words and ends with this code, and says what was there instead. */
async function sees(page, box, [words, code]) {
  const starts = ([b, w]) => document.querySelector(b).textContent.startsWith(w);
  await page.waitForFunction(starts, [box, words], { timeout: TIME_TO_ANSWER }).catch(() => {});
  const answer = await page.locator(box).textContent();
  assert.ok(answer.startsWith(words) && answer.endsWith(code), `${box} should say "${words}" and ${code || "no code"}, but says: ${answer.slice(0, 200)}`);
}

/** Collects the address of everything the page asks for from now on, except its own icon, which Firefox may fetch late. */
function requestsFrom(page) {
  const sent = [];
  page.on("request", (request) => request.url().startsWith(`${site.url}/assets/favicon.svg`) || sent.push(request.url()));
  return sent;
}

/** Opens the home page, does something there, and makes sure that nothing was sent and nothing went wrong. */
async function visit(browser, use, { viewport = SCREENS.desktop, without = () => {}, expected } = {}) {
  const page = await browser.newPage({ viewport });
  const problems = [];
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("console", (message) => message.type() === "error" && !expected?.test(message.text()) && problems.push(message.text()));
  await page.addInitScript(without);
  await page.goto(site.url);
  const sent = requestsFrom(page);
  await use(page);
  assert.deepEqual(sent, [], "the demo and the checker should send nothing");
  assert.deepEqual(problems, [], "the console should stay clean");
  await page.close();
}

const press = (page) => page.click("#check-form button");

async function checks(page, receipt, key, answer) {
  await page.fill("#receipt-text", receipt);
  await page.fill("#sender-key", key);
  await sees(page, ANSWER, WAITS);
  await press(page);
  await sees(page, ANSWER, answer);
}

/** Picks a file, or nothing, in the browser's own dialog. */
async function picks(page, ask, files) {
  const dialog = page.waitForEvent("filechooser"); // Playwright needs a moment to start listening, so do that first
  await ask();
  await (await dialog).setFiles(files);
}

const chooses = (page, picker, path) => picks(page, () => page.click(picker), path);
const drops = (page, picker, path) => page.setInputFiles(picker, path); // without a click, and without a dialog

/** Waits until a field holds this text. */
async function holds(page, field, content) {
  const same = ([f, text]) => document.querySelector(f).value === text;
  await page.waitForFunction(same, [field, content], { timeout: TIME_TO_ANSWER }).catch(() => {});
  assert.ok((await page.inputValue(field)) === content, `${field} should hold the text of the file`);
}

/** Opens a receipt and waits until its text is in the box. */
async function opens(page, name, content) {
  await chooses(page, "#receipt-file", file(name, content));
  await holds(page, "#receipt-text", content);
}

/** Opens an honest receipt and its key, and checks them. */
async function passes(page) {
  for (const { picker, field, name, good } of OPENED) {
    await drops(page, picker, file(name, good));
    await holds(page, field, good);
  }
  await press(page);
  await sees(page, ANSWER, PASSES);
}

/** Tells the page that somebody drags, drops or pastes these files here. Returns whether the page takes them. */
const gives = (page, type, where, files, text = "") =>
  page.evaluate(
    ([type, where, files, text]) => {
      const given = new DataTransfer();
      for (const [name, content] of files) given.items.add(new File([content], name));
      if (text !== "") given.setData("text/plain", text);
      const event = new Event(type, { bubbles: true, cancelable: true });
      event[type === "paste" ? "clipboardData" : "dataTransfer"] = given;
      return !document.querySelector(where).dispatchEvent(event);
    },
    [type, where, files, text],
  );

/** No text runs off the side of the screen, no table squeezes a sentence into a tall, narrow column, and no option is cut. */
async function everyPageFits(browser, viewport) {
  const page = await browser.newPage({ viewport });
  for (const path of PAGES) {
    await page.goto(site.url + path);
    const misfits = await page.evaluate((maxLines) => {
      const wide = (box) => box.scrollWidth > box.clientWidth;
      const tall = (cell) => cell.clientHeight > maxLines * Number.parseFloat(getComputedStyle(cell).lineHeight);
      const cut = (option) => option.getClientRects().length > 1;
      const find = (selector, isWrong) => [...document.querySelectorAll(selector)].filter(isWrong);
      return [...find("html, pre, table, td", wide), ...find("td", tall), ...find(".opt", cut)]
        .map((box) => `${box.tagName}: ${box.textContent.trim().slice(0, 60)}`);
    }, MAX_LINES_IN_A_CELL);
    assert.deepEqual(misfits, [], `${path} doesn't fit a screen of ${viewport.width} pixels`);
  }
  await page.close();
}

async function demoWorks(page) {
  const answer = "#demo-result";
  await page.click("#verify");
  await sees(page, answer, ["Nothing was changed.", "avow.verify.ok"]);
  await page.click("#tamper");
  await sees(page, answer, ["Something was changed. This isn’t what was signed.\n", "avow.payload_hash_mismatch"]);
  assert.match(await page.inputValue("#receipt-payload"), /"approved_by": "mallory"/);
  await page.fill("#receipt-payload", '{"approved_by": "dana",');
  await page.click("#verify");
  await sees(page, answer, ["The text is broken.", "avow.input.invalid"]);
  await page.click("#reset");
  await sees(page, answer, ["The original record is back.", ""]);
  assert.match(await page.inputValue("#receipt-payload"), /"approved_by": "dana"/);
}

/** From the first screen to the answer without a mouse: follow the link, pick both files, press Enter. */
const checkerWorksWithTheKeyboard = (nextField) => async (page) => {
  const pressSpace = () => page.keyboard.press("Space");
  await page.focus('a[href="#check"]');
  await page.keyboard.press("Enter");
  await page.keyboard.press(nextField);
  await picks(page, pressSpace, file("receipt.json", GENUINE));
  await page.keyboard.press(nextField);
  await page.keyboard.press(nextField);
  await picks(page, pressSpace, file("signing.key.pub", KEY));
  await page.waitForFunction(() => document.querySelector("#sender-key").value !== "");
  await page.keyboard.press(nextField);
  await page.keyboard.press("Enter");
  await sees(page, ANSWER, PASSES);
  assert.match(await page.locator(ANSWER).textContent(), /"approved_by": "dana"/);
};

async function refusesWhatIsNotRight(page) {
  await checks(page, CHANGED, KEY, IS_CHANGED);
  await checks(page, GENUINE.slice(0, 200), KEY, IS_BROKEN);
  await checks(page, GENUINE, ANOTHER_KEY, WRONG_KEY);
  await checks(page, GENUINE, KEY.slice(1), ["That isn’t a public key.", "avow.key.invalid"]);
}

/** People paste a key with spaces around it, or in groups. */
async function takesAKeyWithSpaces(page) {
  await checks(page, GENUINE, ` ${KEY.slice(0, 32)} ${KEY.slice(32)}\t`, PASSES);
}

/** A file that isn't whole, plain text never ends up in the box, and the last one doesn't stay there. */
async function refusesFilesItCannotRead(page) {
  const unreadable = {
    "one-broken-byte.json": Buffer.from(GENUINE.replace("dana", "dan\xe9"), "latin1"),
    "utf-16.json": Buffer.from(`\ufeff${GENUINE}`, "utf16le"),
    "video.mp4": Buffer.alloc(TOO_BIG, "{}"),
  };
  for (const [name, content] of Object.entries(unreadable)) {
    await opens(page, "receipt.json", GENUINE);
    await chooses(page, "#receipt-file", file(name, content));
    await sees(page, ANSWER, IS_UNREADABLE);
    assert.equal(await page.inputValue("#receipt-text"), "", name);
  }
}

/** Chrome and Safari don't call it a change when the new file has the name of the last one. */
async function opensAReplacedFile(page) {
  for (const { picker, field, name, other, answer } of OPENED) {
    for (const again of [chooses, drops]) {
      await passes(page);
      await again(page, picker, file(name, other));
      await sees(page, ANSWER, WAITS);
      await holds(page, field, other);
      await press(page);
      await sees(page, ANSWER, answer);
    }
  }
}

/** Somebody edits a file and just presses Check again. Firefox reads the new text, and the others say that they can't. */
async function neverPassesAnEditedFile(page) {
  const later = Date.now() / 1000 + 60; // browsers tell by the time, in seconds
  for (const { name, other } of OPENED) {
    await passes(page);
    utimesSync(file(name, other), later, later);
    await press(page);
    await page.waitForSelector(`${ANSWER}.bad`, { timeout: TIME_TO_ANSWER });
  }
}

/** Without the page's help, a browser ignores a file that lands on the text, or opens it and leaves the page. */
async function takesAFileOnTheText(page) {
  for (const { picker, field, good, other, answer } of OPENED) {
    const files = [["first.txt", other], ["second.txt", good]];
    assert.ok(await gives(page, "dragover", field, files), "the browser may open the files if the page doesn't say that it takes them");
    for (const [type, path] of [["drop", "file:///first.txt"], ["paste", ""]]) { // on Linux, its path comes with a file
      await passes(page);
      assert.ok(await gives(page, type, field, files, path), `the page should take files on a ${type}`);
      await sees(page, ANSWER, WAITS);
      await holds(page, field, other);
      assert.deepEqual(await page.$eval(picker, (p) => Array.from(p.files, (f) => f.name)), ["first.txt"]);
      await press(page);
      await sees(page, ANSWER, answer);
    }
  }
  const picture = [["cells.png", "a picture of the text"]];
  assert.ok(!(await gives(page, "paste", "#receipt-text", picture, GENUINE)), "Excel copies text with a picture of it, and the text counts");
}

/** An answer is about what was checked. So it goes when somebody does something else, even if nothing comes of it. */
async function putsTheOldAnswerAway(page) {
  for (const action of ["dragenter", "paste"]) {
    await checks(page, GENUINE, KEY, PASSES);
    await gives(page, action, "h1", [], CHANGED); // it misses the form
    await sees(page, ANSWER, WAITS);
  }
  await checks(page, GENUINE, KEY, PASSES);
  const dialog = page.waitForEvent("filechooser");
  await page.click("#receipt-file");
  await dialog;
  await sees(page, ANSWER, WAITS);
  await page.dispatchEvent("#receipt-file", "cancel");
  assert.equal(await page.inputValue("#receipt-text"), GENUINE, "typed text should stay when somebody cancels the dialog");
}

/** A person who reads the file sees the false copy, but JSON.parse keeps the signed one, so the signature still fits. */
async function refusesAFalseCopy(page) {
  await checks(page, GENUINE.replace('"approved_by":', '"approved_by":"mallory","approved_by":'), KEY, IS_BROKEN);
  for (const { what, letter, text } of tricks.long_copies) {
    await opens(page, "receipt.json", text.replace("<LONG>", () => letter.repeat(LONG_TEXT)));
    await press(page);
    await sees(page, ANSWER, IS_BROKEN).catch((problem) => assert.fail(`${what}: ${problem.message}`));
  }
}

/** The library's own test receipts, each opened as a file. Browsers don't agree about some of the strange keys in there. */
async function answersLikeTheLibrary(page) {
  for (const { name, code, public_key, text } of vectors("receipt_texts")) {
    await opens(page, `${name}.json`, text);
    await page.fill("#sender-key", public_key);
    await press(page);
    const answer = ANSWERS.find((each) => each.includes(code));
    await sees(page, ANSWER, answer).catch((problem) => assert.fail(`${name}: ${problem.message}`));
  }
}

/** The record looks the same in every browser, and says exactly what was signed. */
async function writesOutHiddenCharacters(page) {
  const note = "Characters that a screen doesn’t show are written out, such as \\u200b.";
  for (const { what, receipt, shown } of tricks.hidden_characters) {
    await checks(page, JSON.stringify(receipt), receipt.public_key, PASSES);
    assert.equal(await page.locator(ANSWER).textContent(), [PASSES[0], shown, note, PASSES[1]].join("\n\n"), what);
  }
  await checks(page, GENUINE, KEY, PASSES);
  assert.ok(!(await page.locator(ANSWER).textContent()).includes(note), "an ordinary record needs no note");
}

/** A stand-in for Chrome's translator: it changes every word on the page, except where the page says not to. */
const translate = (page) =>
  page.evaluate(() => {
    const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (texts.nextNode()) {
      const text = texts.currentNode;
      if (text.parentElement.translate) text.data = text.data.toUpperCase();
    }
  });

/** "This is what was signed" must not stand above words that nobody signed. */
async function keepsTheRecordAsItWasSigned(page) {
  await checks(page, GENUINE, KEY, PASSES);
  await translate(page);
  await sees(page, ANSWER, [PASSES[0].toUpperCase(), PASSES[1]]);
  assert.match(await page.locator(ANSWER).textContent(), /"approved_by": "dana"/);
}

/** Makes the next call of this browser function wait until the test calls window.letGo(). */
const hold = (page, owner, method) =>
  page.evaluate(
    ([owner, method]) => {
      const { prototype } = window[owner];
      const real = prototype[method];
      prototype[method] = async function (...args) {
        prototype[method] = real;
        await new Promise((resolve) => {
          window.letGo = resolve;
        });
        return real.apply(this, args);
      };
    },
    [owner, method],
  );
const letGo = async (page) => {
  await page.evaluate(() => window.letGo());
  await page.waitForTimeout(TIME_TO_SHOW);
};

async function dropsALateAnswer(page) {
  await hold(page, "SubtleCrypto", "digest");
  await checks(page, GENUINE, KEY, IS_CHECKING);
  await opens(page, "changed.json", CHANGED);
  await letGo(page);
  await sees(page, ANSWER, WAITS);

  await hold(page, "SubtleCrypto", "digest");
  await checks(page, GENUINE, KEY, IS_CHECKING);
  await page.fill("#sender-key", KEY.slice(1));
  await letGo(page);
  await sees(page, ANSWER, WAITS);

  await hold(page, "SubtleCrypto", "digest");
  await checks(page, GENUINE, KEY, IS_CHECKING);
  await checks(page, CHANGED, KEY, IS_CHANGED);
  await letGo(page);
  await sees(page, ANSWER, IS_CHANGED);

  await hold(page, "SubtleCrypto", "digest");
  await page.click("#tamper");
  await page.click("#reset");
  await letGo(page);
  await sees(page, "#demo-result", ["The original record is back.", ""]);
}

async function dropsALateFile(page) {
  await hold(page, "Blob", "arrayBuffer");
  await chooses(page, "#receipt-file", file("slow.json", GENUINE));
  await opens(page, "changed.json", CHANGED);
  await letGo(page);
  assert.equal(await page.inputValue("#receipt-text"), CHANGED, "the last file chosen should win");

  await hold(page, "Blob", "arrayBuffer");
  await chooses(page, "#receipt-file", file("slow.json", GENUINE));
  await checks(page, CHANGED, KEY, IS_CHANGED);
  await letGo(page);
  assert.equal(await page.inputValue("#receipt-text"), CHANGED, "text typed in the meantime should win");
  assert.equal(await page.evaluate(() => document.querySelector("#receipt-file").files.length), 0, "the picker shouldn't name a file that isn't in the box");
  await sees(page, ANSWER, IS_CHANGED);
}

/** Takes something away that older browsers don't have, or that a page only gets over HTTPS. */
const NEEDED = {
  "Ed25519 signatures": () => {
    SubtleCrypto.prototype.importKey = async () => {
      throw new DOMException("Unrecognized name.", "NotSupportedError");
    };
  },
  "crypto.subtle": () => Object.defineProperty(Crypto.prototype, "subtle", { value: undefined }),
  TextEncoder: () => delete window.TextEncoder,
  "Object.hasOwn": () => delete Object.hasOwn,
};
async function saysThatItCannotCheck(page) {
  await page.click("#verify");
  await sees(page, "#demo-result", CANT_CHECK);
  await checks(page, GENUINE, KEY, CANT_CHECK);
}

/** Nice to have, so a browser without these still gives the right answer. */
function withoutTheNewest() {
  delete String.prototype.isWellFormed;
  delete Element.prototype.replaceChildren;
}

/** If the script doesn't load, the browser would put the receipt in the address and send it. The _headers stop that. */
async function staysQuietWithoutTheScript(browser) {
  const page = await browser.newPage({ javaScriptEnabled: false });
  await page.goto(site.url);
  const sent = requestsFrom(page);
  await page.fill("#receipt-text", GENUINE);
  await page.fill("#sender-key", KEY);
  await page.click("#check-form button", { noWaitAfter: true }); // a blocked form never finishes loading
  await page.waitForTimeout(TIME_TO_SHOW);
  assert.deepEqual(sent, [], "the receipt should stay in the page when its script is off");
  for (const box of ["#demo-result", ANSWER]) assert.match(await page.locator(box).textContent(), /^This browser can’t check it\./);
  await page.close();
}

for (const [name, engine] of Object.entries(ENGINES)) {
  describe(name, () => {
    let browser;
    before(async () => {
      browser = await engine.launch();
    });
    after(() => browser.close());
    // On a Mac, Tab in Safari skips buttons and file pickers, unless Option is held too.
    const nextField = name === "WebKit" && process.platform === "darwin" ? "Alt+Tab" : "Tab";

    for (const [screen, viewport] of Object.entries(SCREENS)) {
      test(`every page fits a ${screen}`, () => everyPageFits(browser, viewport));
      test(`the demo works on a ${screen}`, () => visit(browser, demoWorks, { viewport }));
      test(`the checker works on a ${screen}, with the keyboard alone`, () => visit(browser, checkerWorksWithTheKeyboard(nextField), { viewport }));
    }
    test("refuses a changed record, half a file, the wrong key and half a key", () => visit(browser, refusesWhatIsNotRight));
    test("takes a key with spaces in it", () => visit(browser, takesAKeyWithSpaces));
    test("refuses files it can't read", () => visit(browser, refusesFilesItCannotRead));
    test("opens a new file with the same name", () => visit(browser, opensAReplacedFile));
    test("never passes a file that was edited after it was opened", () => visit(browser, neverPassesAnEditedFile, { expected: CANT_READ_AGAIN }));
    test("takes a file that is dropped or pasted on the text", () => visit(browser, takesAFileOnTheText));
    test("puts the old answer away when somebody does something else", () => visit(browser, putsTheOldAnswerAway));
    test("refuses a false copy in front of the signed one, however long it is", () => visit(browser, refusesAFalseCopy));
    test("gives the library's answer to each of its texts", () => visit(browser, answersLikeTheLibrary));
    test("writes out what a screen hides", () => visit(browser, writesOutHiddenCharacters));
    test("shows the record as it was signed on a page that was translated", () => visit(browser, keepsTheRecordAsItWasSigned));
    test("never shows an answer under something else", () => visit(browser, dropsALateAnswer));
    test("never puts an old file in the box", () => visit(browser, dropsALateFile));
    for (const [what, without] of Object.entries(NEEDED)) {
      test(`without ${what}, says that it can't check`, () => visit(browser, saysThatItCannotCheck, { without }));
    }
    test("gives the right answer in a browser from before 2023", () => visit(browser, (page) => checks(page, GENUINE, KEY, PASSES), { without: withoutTheNewest }));
    test("sends nothing and says that it can't check when scripts are off", () => staysQuietWithoutTheScript(browser));
  });
}
