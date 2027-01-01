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

const RECEIPT_SCHEMA = "avow.receipt/v1";
const TEXT_PARTS = ["payload_hash", "public_key", "signature"];
const RECEIPT_PARTS = ["schema", "payload", ...TEXT_PARTS];
const KEY_HEX = /^[0-9a-f]{64}$/i;
const SIGNATURE_HEX = /^[0-9a-f]{128}$/i;

/** Every string in a JSON text. A colon after it means that it's the name of a field. */
const JSON_STRING = /"(?:[^"\\]|\\.)*"(\s*:)?/g;

/**
 * Parses JSON, or returns undefined if it's broken or names a field twice. JSON.parse keeps the last copy and says
 * nothing, so a person who reads the file could see a value that was never signed. Avow 0.6.0 and older (0.5.3 on npm)
 * accept such a file. The next version refuses it too.
 */
export function readJson(text) {
  let kept = 0;
  try {
    const value = JSON.parse(text, function count(_name, item) {
      if (!Array.isArray(this)) kept += 1;
      return item;
    });
    const written = [...text.matchAll(JSON_STRING)].filter(([, colon]) => colon).length;
    return written === kept - 1 ? value : undefined; // JSON.parse also counts the whole value once
  } catch {
    return undefined;
  }
}

function isExact(number) {
  return Number.isFinite(number) && (!Number.isInteger(number) || Number.isSafeInteger(number));
}

/** The text that Avow signs for a value, as RFC 8785 defines it. Throws if Avow would refuse to sign the value. */
export function canonical(value) {
  if (Array.isArray(value)) return `[${value.map((item) => canonical(item)).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const fields = Object.keys(value).sort().map((name) => `${canonical(name)}:${canonical(value[name])}`);
    return `{${fields.join(",")}}`;
  }
  if (typeof value === "string" && !value.isWellFormed()) throw new RangeError("half a character");
  if (typeof value === "number" && !isExact(value)) throw new RangeError("a number that isn't exact");
  return JSON.stringify(value);
}

function signedBytes(payload) {
  try {
    return new TextEncoder().encode(canonical(payload));
  } catch {
    return undefined;
  }
}

function fromHex(hex) {
  return Uint8Array.from(hex.match(/../g), (byte) => Number.parseInt(byte, 16));
}

async function fingerprint(bytes) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return `sha256:${Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

async function signatureFits(signature, bytes, publicKey) {
  if (!SIGNATURE_HEX.test(signature)) return false;
  const key = await crypto.subtle.importKey("raw", fromHex(publicKey), "Ed25519", false, ["verify"]);
  return crypto.subtle.verify("Ed25519", key, fromHex(signature), bytes);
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
  return (await signatureFits(receipt.signature, bytes, publicKey)) ? "avow.verify.ok" : "avow.signature_invalid";
}

/** The demo's record with another approver. Falls back to the sample if the text in the box is broken. */
export function changeApprover(text) {
  return { ...SAMPLE.payload, ...readJson(text), approved_by: "mallory" };
}

const CHANGED = "Something was changed. This isn’t what was signed.";
const WHAT_WENT_WRONG = {
  "avow.payload_hash_mismatch": CHANGED,
  "avow.canonicalization_failed": CHANGED,
  "avow.signature_invalid": CHANGED,
  "avow.signer_mismatch": "This was signed with a different key. Check that you have the right one. If you do, don’t trust this receipt.",
  "avow.receipt_schema_mismatch": "This receipt uses a format that this page doesn’t know.",
  "avow.input.invalid": "Don’t trust this. Part of it is missing, was added or appears twice, or it isn’t a receipt at all.",
  "avow.key.invalid": "That isn’t a public key. A public key has 64 characters, and only uses 0–9 and a–f.",
};

/** A receipt is a small text file. Anything bigger is some other file, and reading it could freeze the page. */
const MAX_RECEIPT_BYTES = 5 * 1024 * 1024;

function say(box, kind, sentence, ...details) {
  const first = document.createElement("strong");
  first.textContent = sentence;
  box.className = `demo-result ${kind}`;
  box.replaceChildren(first, ...details.map((detail) => `\n\n${detail}`));
}

/** Checks a receipt and shows the answer: first in words, then the code that `avow verify` prints. */
async function answer(box, receipt, publicKey, ...whenGood) {
  try {
    const code = await check(receipt, publicKey);
    if (code === "avow.verify.ok") say(box, "ok", ...whenGood, code);
    else say(box, "bad", WHAT_WENT_WRONG[code], code);
  } catch {
    say(box, "bad", "This browser can’t check signatures. Try a newer one.");
  }
}

function startDemo() {
  const record = document.querySelector("#receipt-payload");
  const result = document.querySelector("#demo-result");
  const waiting = result.textContent;
  const write = (payload) => {
    record.value = JSON.stringify(payload, null, 2);
  };
  const checkRecord = () => {
    const receipt = { ...SAMPLE, payload: readJson(record.value) };
    return answer(result, receipt, SAMPLE.public_key, "Nothing was changed. This is exactly what was signed.");
  };

  write(SAMPLE.payload);
  record.addEventListener("input", () => say(result, "idle", waiting));
  document.querySelector("#verify").addEventListener("click", checkRecord);
  document.querySelector("#tamper").addEventListener("click", () => {
    write(changeApprover(record.value));
    return checkRecord();
  });
  document.querySelector("#reset").addEventListener("click", () => {
    write(SAMPLE.payload);
    say(result, "idle", "The original record is back. Check it again.");
  });
}

/** The text in a file, or nothing if it's too big to be a receipt or can't be read. */
async function textOf(file) {
  return file.size > MAX_RECEIPT_BYTES ? "" : file.text().catch(() => "");
}

function startChecker() {
  const form = document.querySelector("#check-form");
  const { file, receipt, key } = form.elements;
  const result = document.querySelector("#check-result");
  const waiting = result.textContent;

  form.addEventListener("input", () => say(result, "idle", waiting));
  file.addEventListener("change", async () => {
    receipt.value = ""; // the last receipt must not stay in the box if this file can't be opened
    const [chosen] = file.files;
    if (!chosen) return;
    receipt.value = await textOf(chosen);
    if (receipt.value === "") say(result, "bad", "This page can’t open that file. A receipt is a small text file.");
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const sent = readJson(receipt.value);
    const signed = JSON.stringify(sent?.payload, null, 2);
    void answer(result, sent, key.value.trim(), "Nothing was changed. This is what was signed:", signed);
  });
}

if (typeof document !== "undefined") {
  startDemo();
  startChecker();
}
