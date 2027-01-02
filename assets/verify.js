/** A real receipt, signed with Avow. The demo shows its record. */
export const SAMPLE = {
  payload: {
    approved_by: "dana",
    release: "checkout-api 2.4.1",
    tests_passed: true,
  },
  payload_hash: "sha256:64a2594744910b829fe6f712750b05f87e08313a5f98af6ce2d170116d2a3fc5",
  public_key: "47c7e14708f5e1acf35e998cc289997a19299ffef8fa86953fe99278c4ec6dd5",
  schema: "avow.receipt/v1",
  signature: "20e8b0a7310cbc640046ace3fedda22592fdb525d7bbf254036d61a184f6c9d7e6224187def7618791b9d5b0f39659ec8e8fe87e807307626b561d21150b4200",
};

const PASSED = "avow.verify.ok";
const RECEIPT_SCHEMA = "avow.receipt/v1";
const TEXT_PARTS = ["payload_hash", "public_key", "signature"];
const RECEIPT_PARTS = ["schema", "payload", ...TEXT_PARTS];
const KEY_HEX = /^[0-9a-f]{64}$/i;
const SIGNATURE_HEX = /^[0-9a-f]{128}$/i;
const HALF_A_CHARACTER = /\p{Cs}/u;

/**
 * The points of low order on the Ed25519 curve, in every way to write them. The top bit of the last byte doesn't matter.
 * Anyone can make a signature that fits such a public key. A signature that starts with one gives its private key away.
 * So neither proves who signed, and `avow verify` refuses both.
 */
const LOW_ORDER_POINTS = [
  "00".repeat(32),
  `01${"00".repeat(31)}`,
  "26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05",
  "c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a",
  `ec${"ff".repeat(30)}7f`,
  `ed${"ff".repeat(30)}7f`,
  `ee${"ff".repeat(30)}7f`,
];

/**
 * How many times a JSON text names a field. Without the escaped quotes, every second piece between quotes is outside a
 * text, and a colon out there always follows a name. A pattern would be shorter, but Safari gives up on a long text
 * without saying so, and a false record can hide behind that.
 */
function namesIn(text) {
  const plain = text.split("\\\\").join("").split('\\"').join("");
  return plain.split('"').filter((piece, i) => i % 2 === 0 && piece.includes(":")).length;
}

/**
 * Parses JSON, or returns undefined if it's broken or names a field twice. JSON.parse keeps the last copy and says
 * nothing, so a person who reads the file could see a value that was never signed. Avow 0.6.0 and older (0.5.3 on npm)
 * accept such a file.
 */
export function readJson(text) {
  let kept = 0;
  let value;
  try {
    value = JSON.parse(text, function count(_name, item) {
      if (!Array.isArray(this)) kept += 1;
      return item;
    });
  } catch {
    return undefined;
  }
  return namesIn(text) === kept - 1 ? value : undefined; // JSON.parse also counts the whole value once
}

/** Avow refuses to sign this value. */
class NotSignable extends Error {}

function isExact(number) {
  return Number.isFinite(number) && (!Number.isInteger(number) || Number.isSafeInteger(number));
}

/** The text that Avow signs for a value, as RFC 8785 defines it. */
export function canonical(value) {
  if (Array.isArray(value)) return `[${value.map((item) => canonical(item)).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const fields = Object.keys(value).sort().map((name) => `${canonical(name)}:${canonical(value[name])}`);
    return `{${fields.join(",")}}`;
  }
  if (typeof value === "string" && HALF_A_CHARACTER.test(value)) throw new NotSignable("half a character");
  if (typeof value === "number" && !isExact(value)) throw new NotSignable("a number that isn't exact");
  return JSON.stringify(value);
}

/** Any other error means that this browser lacks something, and that must never look like a changed record. */
function signedBytes(payload) {
  try {
    return new TextEncoder().encode(canonical(payload));
  } catch (error) {
    if (error instanceof NotSignable) return undefined;
    throw error;
  }
}

function fromHex(hex) {
  return Uint8Array.from(hex.match(/../g), (byte) => Number.parseInt(byte, 16));
}

function toHex(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function fingerprint(bytes) {
  return `sha256:${toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)))}`;
}

function isLowOrder(point) {
  return LOW_ORDER_POINTS.includes(toHex(point.with(31, point[31] & 0x7f)));
}

async function signatureFits(signatureHex, bytes, keyHex) {
  if (!SIGNATURE_HEX.test(signatureHex)) return false;
  const signature = fromHex(signatureHex);
  const publicKey = fromHex(keyHex);
  if (isLowOrder(publicKey) || isLowOrder(signature.slice(0, 32))) return false;
  const key = await crypto.subtle.importKey("raw", publicKey, "Ed25519", false, ["verify"]);
  return crypto.subtle.verify("Ed25519", key, signature, bytes);
}

function isWhole(receipt) {
  return (
    receipt.payload !== undefined &&
    TEXT_PARTS.every((part) => typeof receipt[part] === "string") &&
    Object.keys(receipt).every((part) => RECEIPT_PARTS.includes(part))
  );
}

/** Makes the same checks as `avow verify`, in the same order, and returns the code that the command prints. */
export async function check(receipt, publicKey) {
  if (receipt === null || typeof receipt !== "object") return "avow.input.invalid";
  if (Object.hasOwn(receipt, "schema") && receipt.schema !== RECEIPT_SCHEMA) return "avow.receipt_schema_mismatch";
  if (!isWhole(receipt)) return "avow.input.invalid";
  if (!KEY_HEX.test(publicKey)) return "avow.key.invalid";
  const bytes = signedBytes(receipt.payload);
  if (!bytes) return "avow.canonicalization_failed";
  if ((await fingerprint(bytes)) !== receipt.payload_hash) return "avow.payload_hash_mismatch";
  if (receipt.public_key.toLowerCase() !== publicKey.toLowerCase()) return "avow.signer_mismatch";
  return (await signatureFits(receipt.signature, bytes, publicKey)) ? PASSED : "avow.signature_invalid";
}

/** The demo's record with another approver. Falls back to the sample if the text in the box is broken. */
export function changeApprover(text) {
  return { ...SAMPLE.payload, ...readJson(text), approved_by: "mallory" };
}

/**
 * What a screen hides, or shows differently in each browser: control and format characters (some reverse the text after
 * them), odd spaces, fillers, and two symbols that are blank. Plain spaces and line ends are fine.
 */
const HIDDEN = /(?![ \n])[\p{C}\p{Z}\p{DI}\u2800\ufffc]/gu;

function writeOut(character) {
  return character.split("").map((unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, "0")}`).join("");
}

/** The record as JSON, with hidden characters written out, and a note if there were any. */
export function show(record) {
  const text = JSON.stringify(record, null, 2);
  const shown = text.replace(HIDDEN, writeOut);
  return shown === text ? [text] : [shown, "Characters that a screen doesn’t show are written out, such as \\u200b."];
}

const CHANGED = "Something was changed. This isn’t what was signed.";
const PASTED = "If you pasted it, open the file instead.";
const WHAT_WENT_WRONG = {
  "avow.payload_hash_mismatch": `${CHANGED} ${PASTED}`,
  "avow.canonicalization_failed": `${CHANGED} ${PASTED}`,
  "avow.signature_invalid": "The signature is no good. Don’t trust this receipt.",
  "avow.signer_mismatch": "This was signed with a different key. Check that you have the right one. If you do, don’t trust this receipt.",
  "avow.receipt_schema_mismatch": "This receipt uses a format that this page doesn’t know.",
  "avow.input.invalid": `Don’t trust this. Part of it is missing, was added or appears twice, or it isn’t a receipt at all. ${PASTED}`,
  "avow.key.invalid": "That isn’t a public key. A public key has 64 characters, and only uses 0–9 and a–f.",
};

/** A place on the page for answers. Until this script runs, the page itself says there that the browser can't check. */
function answerBox(selector, waiting) {
  const box = document.querySelector(selector);
  const [first, rest] = box.children; // translators skip the rest, so that a record stays as it was signed
  const cannotCheck = first.textContent;
  const say = (kind, sentence, ...details) => {
    first.textContent = sentence;
    rest.textContent = ["", ...details].join("\n\n");
    box.className = `demo-result ${kind}`;
  };
  const wait = () => say("idle", waiting);

  /** Says what `ask` finds out about the text in these fields, unless they hold something else by then. */
  const answer = async (fields, ask) => {
    const asked = fields.map((field) => field.value);
    const words = await ask(...asked).catch(() => ["bad", cannotCheck]);
    if (fields.every((field, i) => field.value === asked[i])) say(...words);
  };

  wait();
  return { say, wait, answer };
}

const BROKEN = "The text is broken. Maybe a quote or a comma is missing, or a field is there twice. Fix it, or press Reset.";

function startDemo() {
  const record = document.querySelector("#receipt-payload");
  const box = answerBox("#demo-result", "Press “Check the record” to start.");
  const write = (payload) => {
    record.value = JSON.stringify(payload, null, 2);
  };
  const checkRecord = () =>
    box.answer([record], async (text) => {
      const payload = readJson(text);
      const code = await check({ ...SAMPLE, payload }, SAMPLE.public_key);
      if (code === PASSED) return ["ok", "Nothing was changed. This is exactly what was signed.", code];
      return ["bad", payload === undefined ? BROKEN : CHANGED, code];
    });

  write(SAMPLE.payload);
  record.addEventListener("input", box.wait);
  document.querySelector("#verify").addEventListener("click", checkRecord);
  document.querySelector("#tamper").addEventListener("click", () => {
    write(changeApprover(record.value));
    return checkRecord();
  });
  document.querySelector("#reset").addEventListener("click", () => {
    write(SAMPLE.payload);
    box.say("idle", "The original record is back. Check it again.");
  });
}

/** Receipts and keys are small. Anything bigger is some other file, and reading it could freeze the page. */
const MAX_FILE_BYTES = 5 * 1024 * 1024;

/** The text in a file, or nothing if it's too big, can't be read, or isn't whole UTF-8 text. */
async function textOf(file) {
  if (file.size > MAX_FILE_BYTES) return "";
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
  } catch {
    return "";
  }
}

/** Puts the text of a chosen file in a field, where the person can read it. */
function fillFrom(picker, field, box) {
  const forget = () => {
    picker.value = "";
  };
  picker.addEventListener("click", forget); // or else Chrome and Safari ignore a new file with the same name
  field.addEventListener("input", forget); // what somebody types isn't in the file they chose
  picker.addEventListener("change", async () => {
    field.value = ""; // the last text must not stay if this file can't be read
    const [chosen] = picker.files;
    if (!chosen) return;
    const text = await textOf(chosen);
    if (picker.files[0] !== chosen) return; // something newer is in the field by now
    field.value = text;
    if (text === "") box.say("bad", "This page can’t read that file. It’s too big, it’s damaged, or it isn’t a text file.");
  });
}

function startChecker() {
  const form = document.querySelector("#check-form");
  const { receiptFile, receipt, keyFile, key } = form.elements;
  const box = answerBox("#check-result", "Press “Check the receipt” when both are in.");

  form.addEventListener("input", box.wait);
  fillFrom(receiptFile, receipt, box);
  fillFrom(keyFile, key, box);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    void box.answer([receipt, key], async (text, sender) => {
      const sent = readJson(text);
      const code = await check(sent, sender.replace(/\s/g, ""));
      if (code === PASSED) return ["ok", "Nothing was changed. This is what was signed:", ...show(sent.payload), code];
      return ["bad", WHAT_WENT_WRONG[code], code];
    });
  });
}

if (typeof document !== "undefined") {
  startDemo();
  startChecker();
}
