"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const https = require("node:https");

const mime = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json",
  ".zip": "application/zip", ".mnbackup": "application/octet-stream",
};

async function main() {
  const [directory, certificate, privateKey, port = "8443"] = process.argv.slice(2);
  assert.ok(directory && certificate && privateKey, "usage: node serve.cjs <bundle> <cert.pem> <key.pem> [port]");
  const root = await fs.realpath(directory);
  const version = JSON.parse(await fs.readFile(path.join(root, "trial-version.json"), "utf8"));
  assert.match(version.head, /^[a-f0-9]{40}$/);
  const options = { cert: await fs.readFile(certificate), key: await fs.readFile(privateKey) };
  const server = https.createServer(options, async (request, response) => {
    if (!["GET", "HEAD"].includes(request.method)) {
      response.writeHead(405, { Allow: "GET, HEAD" }).end();
      return;
    }
    try {
      const pathname = new URL(request.url, "https://127.0.0.1").pathname;
      const filename = await fs.realpath(path.join(root, pathname === "/" ? "index.html" : pathname.slice(1)));
      const type = mime[path.extname(filename)];
      if (!filename.startsWith(root + path.sep) || !type) {
        response.writeHead(404).end();
        return;
      }
      const bytes = await fs.readFile(filename);
      response.writeHead(200, {
        "Content-Type": type,
        "Content-Length": bytes.length,
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; worker-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
      }).end(request.method === "HEAD" ? undefined : bytes);
    } catch {
      response.writeHead(404).end();
    }
  });
  server.listen(Number(port), "127.0.0.1", () => {
    console.log("https://127.0.0.1:" + server.address().port + "/");
  });
}

main().catch(error => { console.error(error); process.exitCode = 1; });
