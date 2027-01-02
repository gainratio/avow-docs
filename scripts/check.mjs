import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const pages = [
  ["index.html", "https://avow.gainratio.com/"],
  ["docs/index.html", "https://avow.gainratio.com/docs/"],
  ["examples/index.html", "https://avow.gainratio.com/examples/"],
  ["security/index.html", "https://avow.gainratio.com/security/"],
  ["changelog/index.html", "https://avow.gainratio.com/changelog/"],
];

const failures = [];
function must(condition, message) {
  if (!condition) failures.push(message);
}

function hasHttpsUrl(text, expectedHost, expectedPath = "/") {
  for (const [raw] of text.matchAll(/https?:\/\/[^\s)>\]"`]+/g)) {
    try {
      const parsed = new URL(raw.replace(/[.,;:]+$/, ""));
      if (parsed.protocol === "https:" && parsed.hostname === expectedHost && parsed.pathname === expectedPath) {
        return true;
      }
    } catch {
      // ignore non-URL tokens
    }
  }
  return false;
}

const sitemap = readFileSync(join(root, "sitemap.xml"), "utf8");
const robots = readFileSync(join(root, "robots.txt"), "utf8");
const headers = readFileSync(join(root, "_headers"), "utf8");
const llmsPath = join(root, "llms.txt");
must(existsSync(llmsPath), "llms.txt missing");
must(existsSync(join(root, "assets/og-image.png")), "assets/og-image.png missing");
const llms = existsSync(llmsPath) ? readFileSync(llmsPath, "utf8") : "";
for (const [, canonical] of pages) {
  const target = new URL(canonical);
  must(hasHttpsUrl(llms, target.hostname, target.pathname), `llms.txt missing ${canonical}`);
}
must(hasHttpsUrl(llms, "open-source.gainratio.com", "/"), "llms.txt missing open-source.gainratio.com");
must(hasHttpsUrl(llms, "github.com", "/gainratio/avow"), "llms.txt missing github.com/gainratio/avow");

/* One sentence describes the project, word for word the same in every place. */
const home = readFileSync(join(root, "index.html"), "utf8");
const sentence = home.match(/<meta name="description" content="([^"]+)"/)?.[1] ?? "";
const copies = home.split(sentence).length - 1;
must(copies === 4, `index.html: ${copies} copies of the description; needs 4 (description, og, twitter, JSON-LD)`);
must(home.includes(`<strong>Avow</strong> is a${sentence.slice(1)}`), "index.html: the first screen doesn't say what Avow is in the words of the description");
must(llms.includes(`\n> ${sentence}`), "llms.txt: doesn't start with the home page's description");
must(readFileSync(join(root, "README.md"), "utf8").includes(`\n> ${sentence}`), "README.md: missing the home page's description");

must(robots.includes("Sitemap: https://avow.gainratio.com/sitemap.xml"), "robots.txt missing sitemap");
for (const req of [
  "default-src 'none'",
  "frame-ancestors 'none'",
  "object-src 'none'",
  "max-age=31536000; includeSubDomains",
  "script-src 'self'",
]) {
  must(headers.includes(req), `_headers missing ${req}`);
}

/** Browsers keep the files in assets/ for a year (see _headers). So a file that changed needs a new address. */
function addressOf(asset) {
  return `${asset}?v=${createHash("sha256").update(readFileSync(join(root, asset))).digest("hex").slice(0, 8)}`;
}

/* The only script on the site. Without type="module", browsers stop at its first "export". */
const checker = `<script type="module" src="/${addressOf("assets/verify.js")}">`;
must(home.includes(`${checker}</script>`), `index.html: the receipt checker should load with ${checker}</script>`);

const idsByFile = new Map();
for (const [file] of [...pages, ["404.html", ""]]) {
  const html = readFileSync(join(root, file), "utf8");
  for (const [, address, asset] of html.matchAll(/\/((assets\/[\w.-]+)[^"]*)"/g)) {
    must(address === addressOf(asset), `${file}: change ${address} to ${addressOf(asset)}`);
  }
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
  must(ids.length === new Set(ids).size, `${file}: duplicate id`);
  idsByFile.set(file, new Set(ids));
}

const titles = new Set();
const descriptions = new Set();

for (const [file, canonical] of pages) {
  const html = readFileSync(join(root, file), "utf8");
  const title = html.match(/<title>([^<]+)<\/title>/)?.[1]?.trim() ?? "";
  const description = html.match(/<meta name="description" content="([^"]+)"/)?.[1]?.trim() ?? "";
  const canonicalHref = html.match(/<link rel="canonical" href="([^"]+)"/)?.[1] ?? "";
  const h1Count = [...html.matchAll(/<h1[\s>]/g)].length;

  must(title.length >= 20 && title.length <= 75, `${file}: title length ${title.length}`);
  must(description.length >= 60 && description.length <= 170, `${file}: description length ${description.length}`);
  must(!titles.has(title), `${file}: duplicate title`);
  must(!descriptions.has(description), `${file}: duplicate description`);
  titles.add(title);
  descriptions.add(description);

  must(canonicalHref === canonical, `${file}: canonical ${canonicalHref} !== ${canonical}`);
  must(h1Count === 1, `${file}: expected 1 h1, found ${h1Count}`);
  must(html.includes('name="robots" content="index,follow"'), `${file}: missing index,follow`);
  must(html.includes('href="#main"'), `${file}: missing skip link`);
  must(/<main\b[^>]*\bid="main"/.test(html), `${file}: missing <main id="main">`);
  for (const og of ["og:type", "og:title", "og:description", "og:url", "og:image"]) {
    must(html.includes(`property="${og}"`), `${file}: missing ${og}`);
  }
  const ldMatch = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  must(Boolean(ldMatch), `${file}: missing JSON-LD`);
  if (ldMatch) {
    try {
      const ld = JSON.parse(ldMatch[1]);
      must(ld["@context"] === "https://schema.org", `${file}: JSON-LD missing schema.org context`);
    } catch {
      failures.push(`${file}: invalid JSON-LD`);
    }
  }
  must(sitemap.includes(`<loc>${canonical}</loc>`), `${file}: missing from sitemap.xml`);
  const samples = [...html.matchAll(/<pre\b[\s\S]*?<\/pre>/g)].join("");
  must(!/ --\w/.test(samples), `${file}: put each command option in <span class="opt">, or a phone cuts it after the dashes`);
  must(!/\sstyle="/i.test(html), `${file}: inline style attribute violates CSP`);
  must(!/\son[a-z]+="/i.test(html), `${file}: inline event handler violates CSP`);
  for (const [tag] of html.matchAll(/<script\b[^>]*>/gi)) {
    const isJsonLd = /\btype="application\/ld\+json"/i.test(tag);
    must(isJsonLd || (file === "index.html" && tag === checker), `${file}: disallowed script tag ${tag}`);
  }

  for (const match of html.matchAll(/href="([^"]+)"/g)) {
    const href = match[1];
    if (href.startsWith("http://") || href.startsWith("https://") || href.startsWith("mailto:")) continue;
    const [pathWithQuery, hash] = href.split("#");
    const rawPath = pathWithQuery.split("?")[0];
    const targetFile =
      rawPath === ""
        ? file
        : rawPath === "/"
          ? "index.html"
          : rawPath.endsWith("/")
            ? `${rawPath.slice(1)}index.html`
            : rawPath.slice(1);
    must(existsSync(join(root, targetFile)), `${file}: broken link ${href}`);
    if (hash) {
      must(idsByFile.get(targetFile)?.has(hash), `${file}: missing anchor #${hash} in ${targetFile}`);
    }
  }
}

const notFound = readFileSync(join(root, "404.html"), "utf8");
must(notFound.includes('name="robots" content="noindex,follow"'), "404.html: missing noindex,follow");
must(notFound.includes('href="#main"'), "404.html: missing skip link");
must(/<main\b[^>]*\bid="main"/.test(notFound), "404.html: missing <main id=\"main\">");
must(!sitemap.includes("404.html"), "sitemap.xml must not list 404.html");

const distDir = join(root, "dist");
if (existsSync(distDir)) {
  must(existsSync(join(distDir, "llms.txt")), "dist/: missing llms.txt");
  for (const forbidden of [
    "package.json",
    "package-lock.json",
    "README.md",
    "CLAUDE.md",
    "SECURITY.md",
    "LICENSE",
    "scripts",
  ]) {
    must(!readdirSync(distDir).includes(forbidden), `dist/: leaked non-public file ${forbidden}`);
  }
}

if (failures.length > 0) {
  console.error(failures.join("\n"));
  process.exit(1);
}
console.log(`Checked ${pages.length} pages + 404.html + headers; 0 issues.`);
