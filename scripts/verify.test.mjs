/**
 * The page must give the same answers as the published library. The receipts in scripts/vectors are the library's own
 * test data, copied from testdata/vectors in gainratio/avow at v0.6.0.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { SAMPLE, changeApprover, check, readJson } from "../assets/verify.js";

const vectors = (name) => JSON.parse(readFileSync(new URL(`./vectors/${name}.json`, import.meta.url), "utf8"));
const current = vectors("receipts");
const older = vectors("legacy_receipts");

const KEY = current.public_key;
const receipts = current.receipts.map((receipt) => ({ ...receipt, public_key: KEY }));
const [receipt, another] = receipts;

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

test("the demo's record passes, and fails once the approver is changed", async () => {
  const demo = (payload) => check({ ...SAMPLE, payload }, SAMPLE.public_key);
  assert.equal(await demo(SAMPLE.payload), "avow.verify.ok");
  assert.equal(await demo(changeApprover(JSON.stringify(SAMPLE.payload))), "avow.payload_hash_mismatch");
  assert.equal(await demo(changeApprover("{not json")), "avow.payload_hash_mismatch");
});
