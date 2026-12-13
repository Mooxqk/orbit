import { DEMO } from "./demo/boot";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { navigate } from "./lib/router";
import { clearPendingNav, setupPendingNav } from "./lib/pendingNav";
import "./styles.css";

if ("serviceWorker" in navigator && import.meta.env.PROD && !DEMO) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch((e) => console.warn("Service Worker:", e));
  });
  navigator.serviceWorker.addEventListener("message", (e) => {
    const d = e.data as { type?: string; url?: string } | undefined;
    if (d?.type === "navigate" && d.url) {
      navigate(d.url);
      void clearPendingNav();
    }
  });
  setupPendingNav();
}

// App-Badge zurücksetzen, sobald Orbit geöffnet ist
const nav = navigator as Navigator & { clearAppBadge?: () => Promise<void> };
const clearBadge = () => nav.clearAppBadge?.().catch(() => undefined);
clearBadge();
document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && clearBadge());

// Symbol-Knöpfe ohne Text: am Desktop beim Drüberfahren die Beschriftung zeigen (aus aria-label)
document.addEventListener("pointerover", (e) => {
  if ((e as PointerEvent).pointerType === "touch") return;
  const el = (e.target as Element | null)?.closest?.("button[aria-label], a[aria-label], [role=button][aria-label]");
  if (el && !el.hasAttribute("title")) el.setAttribute("title", el.getAttribute("aria-label")!);
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
