/** Serves dist/ on this computer the way the live site does: with the real _headers, but one, and 404.html for unknown addresses. */
import { existsSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join } from "node:path";

const DIST = join(process.cwd(), "dist");
// On Linux, WebKit now and then never opens a page that has this header: https://bugs.webkit.org/show_bug.cgi?id=325840
const LEFT_OUT = "Cross-Origin-Opener-Policy";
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
  if (pathname === "/") return { file: join(DIST, "index.html"), status: 200 };
  const direct = join(DIST, pathname.slice(1));
  if (existsSync(direct) && statSync(direct).isFile()) return { file: direct, status: 200 };
  const indexFile = join(direct, "index.html");
  if (existsSync(indexFile) && statSync(indexFile).isFile()) return { file: indexFile, status: 200 };
  return { file: join(DIST, "404.html"), status: 404 };
}

/** Starts the server on a free port. */
export async function serveDist() {
  const headerRules = parseHeadersFile(readFileSync(join(DIST, "_headers"), "utf8"));
  const server = createServer((req, res) => {
    const { pathname } = new URL(req.url ?? "/", "http://127.0.0.1");
    const { file, status } = resolveDistFile(pathname);
    for (const rule of headerRules) {
      if (matchesPattern(rule.pattern, status === 404 ? "/404.html" : pathname)) {
        for (const [k, v] of rule.headers) if (k !== LEFT_OUT) res.setHeader(k, v);
      }
    }
    res.statusCode = status;
    res.setHeader("Content-Type", MIME[extname(file)] ?? "application/octet-stream");
    res.end(readFileSync(file));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}
