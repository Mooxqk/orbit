import { Hono } from "hono";
import { secureHeaders } from "hono/secure-headers";
import type { Db } from "./db.js";
import { apiRoutes } from "./routes/api.js";
import { serveWeb } from "./static.js";
import { config } from "./config.js";
import type { AccountsApi } from "./accounts.js";
import type { SocialHub } from "./social.js";
import type { ProfileOpts } from "./routes/profile.js";

export function createApp(db: Db, webDist = config.webDist, opts: { accounts?: AccountsApi; social?: SocialHub; profile?: ProfileOpts } = {}) {
  const app = new Hono();
  // App-Symbol, Favicon und Manifest holt iOS (Zum Home-Bildschirm) bzw. der Browser beim Installieren
  // als „cross-site“-Anfrage. Mit Cross-Origin-Resource-Policy: same-origin kann das scheitern, dann zeigt iOS nur einen Buchstaben.
  app.use("*", async (c, next) => {
    await next(); // läuft nach secureHeaders (das weiter innen sitzt) und überschreibt nur hier
    if (/^\/(icons\/|apple-touch-icon|favicon|manifest\.webmanifest)/.test(c.req.path)) c.res.headers.set("Cross-Origin-Resource-Policy", "cross-origin");
  });
  app.use(
    "*",
    secureHeaders({
      contentSecurityPolicy: undefined,
      crossOriginEmbedderPolicy: false,
      referrerPolicy: "same-origin",
    }),
  );
  app.route("/api", apiRoutes(db, opts));
  app.all("/api/*", (c) => c.json({ error: "Unbekannte Adresse" }, 404));
  app.get("*", serveWeb(webDist));
  return app;
}
