#!/usr/bin/env node
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";

const root = join(process.cwd(), "dist");
const archiveRoot = join(process.cwd(), "var", "archive");
const portIndex = process.argv.indexOf("--port");
const port = portIndex > 0 ? Number(process.argv[portIndex + 1]) : 4175;

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
};

function send(res, status, body, type = "text/plain; charset=utf-8") {
  res.writeHead(status, { "content-type": type, "cache-control": "no-store" });
  res.end(body);
}

createServer((req, res) => {
  const url = decodeURIComponent((req.url ?? "/").split("?")[0] ?? "/");
  if (url.startsWith("/archive/")) {
    const name = normalize(url.slice("/archive/".length));
    if (name.includes("..") || !name.endsWith(".json")) return send(res, 404, "not found");
    const file = join(archiveRoot, name);
    if (!existsSync(file)) return send(res, 404, "not found");
    res.writeHead(200, { "content-type": TYPES[".json"], "cache-control": "no-store" });
    createReadStream(file).pipe(res);
    return;
  }
  const relative = url === "/" ? "index.html" : normalize(url.slice(1));
  if (relative.includes("..")) return send(res, 404, "not found");
  const file = join(root, relative);
  if (!existsSync(file) || !statSync(file).isFile()) return send(res, 404, "not found");
  res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream", "cache-control": "no-store" });
  createReadStream(file).pipe(res);
}).listen(port, "127.0.0.1", () => {
  console.log(`[days] http://127.0.0.1:${port}/days.html  (dist + var/archive)`);
});
