import fs from "node:fs";
import path from "node:path";
import type { Context } from "hono";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
  ".pdf": "application/pdf",
};

export function contentType(file: string): string {
  return TYPES[path.extname(file).toLowerCase()] ?? "application/octet-stream";
}

/** Liefert die gebaute Web-App aus; unbekannte Pfade bekommen index.html (Single-Page-App). */
export function serveWeb(root: string) {
  const absRoot = path.resolve(root);
  return async (c: Context) => {
    const urlPath = decodeURIComponent(new URL(c.req.url).pathname);
    let file = path.resolve(absRoot, "." + urlPath);
    if (!file.startsWith(absRoot)) return c.text("Nicht gefunden", 404);
    let isFallback = false;
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      if (path.extname(urlPath)) return c.text("Nicht gefunden", 404);
      file = path.join(absRoot, "index.html");
      isFallback = true;
    }
    if (!fs.existsSync(file)) {
      return c.html(
        "<!doctype html><meta charset=utf-8><title>Orbit</title><body style='font-family:system-ui;background:#000;color:#fff;padding:2rem'><h1>Orbit-Server läuft</h1><p>Die Web-App wurde noch nicht gebaut. <code>npm run build</code> im Projektordner ausführen.</p></body>",
      );
    }
    const base = path.basename(file);
    let cache = "public, max-age=3600";
    if (isFallback || base === "index.html" || base === "sw.js" || base.endsWith(".webmanifest") || base === "registerSW.js") cache = "no-cache";
    else if (urlPath.startsWith("/assets/")) cache = "public, max-age=31536000, immutable";
    const body = fs.readFileSync(file);
    return c.body(body, 200, { "content-type": contentType(file), "cache-control": cache });
  };
}
