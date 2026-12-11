// Baut aus dist-demo eine einzelne HTML-Datei (Skript, Stil, Daten und Bilder in der Seite),
// die sich ohne Server per Doppelklick im Browser öffnen lässt: dist-demo/orbit-beispiel.html
import fs from "node:fs";
import path from "node:path";

const dir = new URL("../dist-demo/", import.meta.url).pathname;
let html = fs.readFileSync(path.join(dir, "index.html"), "utf8");
const dataUri = (f) => `data:image/png;base64,${fs.readFileSync(path.join(dir, f)).toString("base64")}`;
const esc = (s) => s.replace(/<\/script/gi, "<\\/script");

// Stil
html = html.replace(/<link rel="stylesheet"[^>]*href="\.\/(assets\/[^"]+\.css)"[^>]*>/, (_, f) => `<style>${fs.readFileSync(path.join(dir, f), "utf8")}</style>`);
// Bilder im Kopf
html = html.replace(/href="\.\/(icons\/[^"]+\.png)"/g, (_, f) => `href="${dataUri(f)}"`);
// Daten
const data = fs.readFileSync(path.join(dir, "demo-data.json"), "utf8");
// Skript (ein Stück, siehe vite.config inlineDynamicImports im Demo-Modus); Logo im Code als data:-Adresse
html = html.replace(/<script type="module" crossorigin src="\.\/(assets\/[^"]+\.js)"><\/script>/, (_, f) => {
  let js = fs.readFileSync(path.join(dir, f), "utf8");
  for (const icon of ["icons/icon-192.png", "icons/icon-512.png"]) js = js.split(`./${icon}`).join(dataUri(icon)).split(icon).join(dataUri(icon));
  return `<script type="application/json" id="demo-data">${esc(data)}</script>\n<script type="module">${esc(js)}</script>`;
});
html = html.replace(/<link rel="modulepreload"[^>]*>/g, "");
if (/src="\.\/assets|href="\.\/assets/.test(html)) throw new Error("Es sind noch Dateien verlinkt");
fs.writeFileSync(path.join(dir, "orbit-beispiel.html"), html);
console.log(`orbit-beispiel.html: ${Math.round(Buffer.byteLength(html) / 1024)} KB`);
