/**
 * The page must give the same answers as the library. These receipts are the library's own test data, copied from
 * testdata/vectors in gainratio/avow: receipt_texts.json at commit fedf521, the others at v0.6.0. The tricks in
 * scripts/vectors/tricks.json need a real browser.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { SAMPLE, changeApprover, check, readJson, show } from "../assets/verify.js";

const vectors = (name) => JSON.parse(readFileSync(new URL(`./vectors/${name}.json`, import.meta.url), "utf8"));
const current = vectors("receipts");
const older = vectors("legacy_receipts");

const KEY = current.public_key;
const receipts = current.receipts.map((receipt) => ({ ...receipt, public_key: KEY }));
const [receipt, another] = receipts;

test("gives the library's answer to each of its 62 texts", async () => {
  const texts = vectors("receipt_texts");
  assert.equal(texts.length, 62);
  const answers = texts.map(async ({ name, public_key, text }) => [name, await check(readJson(text), public_key)]);
  assert.deepEqual(await Promise.all(answers), texts.map(({ name, code }) => [name, code]));
});

test("accepts every receipt the library made, in the current format and the older one", async () => {
  const genuine = [...receipts, ...older.python_receipts, ...older.typescript_receipts];
  assert.equal(genuine.length, 19);
  for (const each of genuine) assert.equal(await check(each, KEY), "avow.verify.ok", JSON.stringify(each.payload));
});

test("refuses records that the library never signs", async () => {
  const unsafe = [...vectors("invalid"), ...older.typescript_outside_json_domain];
  assert.equal(unsafe.length, 11);
  for (const { payload } of unsafe) {
    assert.equal(await check({ ...receipt, payload }, KEY), "avow.canonicalization_failed", JSON.stringify(payload));
  }
});

const { signature, ...unsigned } = receipt;
const BROKEN = [
  ["a changed record", { ...receipt, payload: another.payload }, KEY, "avow.payload_hash_mismatch"],
  ["a changed record with a new fingerprint", { ...another, signature }, KEY, "avow.signature_invalid"],
  ["half a signature", { ...receipt, signature: signature.slice(0, 64) }, KEY, "avow.signature_invalid"],
  ["the wrong key", receipt, SAMPLE.public_key, "avow.signer_mismatch"],
  ["a format from the future", { ...receipt, schema: "avow.receipt/v2" }, KEY, "avow.receipt_schema_mismatch"],
  ["a missing part", unsigned, KEY, "avow.input.invalid"],
  ["an added part", { ...receipt, note: "approved by the CEO" }, KEY, "avow.input.invalid"],
  ["a list", [receipt], KEY, "avow.input.invalid"],
  ["nothing", undefined, KEY, "avow.input.invalid"],
  ["half a key", receipt, KEY.slice(0, 32), "avow.key.invalid"],
];
for (const [what, broken, key, code] of BROKEN) {
  test(`answers ${code} for ${what}`, async () => assert.equal(await check(broken, key), code));
}

test("takes a key written in capital letters", async () => {
  assert.equal(await check(receipt, KEY.toUpperCase()), "avow.verify.ok");
});

const TRICKS = [
  ["a second approver in front of the real one", '"approved_by":', '"approved_by":"mallory","approved_by":'],
  ["a second record in front of the real one", '"payload":', '"payload":{"approved_by":"mallory"},"payload":'],
];
for (const [what, real, both] of TRICKS) {
  test(`refuses ${what}`, () => {
    const text = JSON.stringify(SAMPLE).replace(real, both);
    assert.deepEqual(JSON.parse(text), SAMPLE, "JSON.parse keeps the last copy, so the real record still passes");
    assert.equal(readJson(text), undefined);
  });
}

test("isn't confused by quotes and colons inside text", () => {
  const tricky = { "a\"b": ["x", ":", "\\"], c: { "a\"b": ":", d: [{ c: "\": " }] } };
  assert.deepEqual(readJson(JSON.stringify(tricky, null, 2)), tricky);
});

const HIDDEN = [
  ["a control character", "\u007f"],
  ["a line separator", "\u2028"],
  ["a space that isn't a plain one", "\u00a0"],
  ["a zero-width space", "\u200b"],
  ["a character that reverses the text after it", "\u202e"],
  ["a letter without a shape", "\u3164"],
  ["the tag form of a letter", "\u{e0041}"],
  ["a variation selector", "\ufe0f"],
  ["a character that every font draws differently", "\ue000"],
  ["a blank braille pattern", "\u2800"],
  ["a blank stand-in for a picture", "\ufffc"],
];
for (const [what, character] of HIDDEN) {
  test(`writes out ${what}`, () => {
    const record = { [`name${character}`]: `dana${character}` };
    const [shown, note] = show(record);
    assert.match(shown, /^[ -~\n]+$/, "only letters that every screen shows");
    assert.deepEqual(JSON.parse(shown), record, "still exactly the record");
    assert.match(note, /^Characters that a screen doesn’t show are written out/);
  });
}

test("leaves letters, signs and emoji as they are", () => {
  const record = { who: "Zoë, 太郎, דנה & co.", mood: "😀", path: "a/b\\c", lines: "one\ntwo" };
  assert.deepEqual(show(record), [JSON.stringify(record, null, 2)]);
});

test("the demo's record passes, and fails once the approver is changed", async () => {
  const demo = (payload) => check({ ...SAMPLE, payload }, SAMPLE.public_key);
  assert.equal(await demo(SAMPLE.payload), "avow.verify.ok");
  assert.equal(await demo(changeApprover(JSON.stringify(SAMPLE.payload))), "avow.payload_hash_mismatch");
  assert.equal(await demo(changeApprover("{not json")), "avow.payload_hash_mismatch");
});
