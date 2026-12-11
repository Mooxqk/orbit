import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

// Beispielansicht: eigener Titel und eine kurze Beschreibung für die Suche
const demoHtml = {
  name: "orbit-demo-html",
  transformIndexHtml: (html: string) =>
    html.replace(
      "<title>Orbit</title>",
      '<title>Orbit Beispielansicht</title>\n    <meta name="claude:search" content="Beispielansicht der Studien-App Orbit mit Beispieldaten: Tagesbriefing mit Lernblöcken, Terminen, Wetter und Mensa, Lernplan bis zu den Klausuren, Zeittracker mit Statistiken, Aufgaben und Karteikarten. Man klickt sich wie in der echten App durch, Timer, Lernblöcke, Aufgaben und Karten lassen sich ausprobieren. Dunkle, schlichte iPhone-Oberfläche in Schwarz, Weiß und Grau." />',
    ),
};

// Beispielansicht (npm run build:demo): relative Pfade, kein Service Worker, eigener Ordner
export default defineConfig(({ mode }) => ({
  base: mode === "demo" ? "./" : "/",
  plugins: [
    react(),
    mode === "demo" && demoHtml,
    mode !== "demo" && VitePWA({
      strategies: "injectManifest",
      srcDir: "src",
      filename: "sw.ts",
      registerType: "autoUpdate",
      injectRegister: false,
      injectManifest: { globPatterns: ["**/*.{js,css,html,svg,png,webmanifest}"] },
      manifest: {
        name: "Orbit",
        short_name: "Orbit",
        description: "Dein Studienassistent: Briefing, Lernplan, Zeittracker, Mensa",
        lang: "de",
        start_url: "/",
        scope: "/",
        display: "standalone",
        orientation: "any",
        background_color: "#000000",
        theme_color: "#000000",
        icons: [
          { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
          { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
        shortcuts: [
          { name: "Timer", url: "/zeit", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
          { name: "Mensa", url: "/mensa", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
        ],
      },
    }),
  ],
  server: {
    port: 5173,
    proxy: { "/api": "http://localhost:8080" },
  },
  build: {
    target: "es2020",
    sourcemap: false,
    outDir: mode === "demo" ? "dist-demo" : "dist",
    // Beispielansicht in einem Stück, damit sie auch als einzelne Datei läuft (beispiel/einzeldatei.mjs)
    ...(mode === "demo" ? { cssCodeSplit: false, rollupOptions: { output: { inlineDynamicImports: true } } } : {}),
  },
}));
