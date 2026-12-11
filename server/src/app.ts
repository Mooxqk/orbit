import { Hono } from "hono";
import { secureHeaders } from "hono/secure-headers";
import type { Db } from "./db.js";
import { apiRoutes } from "./routes/api.js";
import { serveWeb } from "./static.js";
import { config } from "./config.js";

export function createApp(db: Db, webDist = config.webDist) {
  const app = new Hono();
  app.use(
    "*",
    secureHeaders({
      contentSecurityPolicy: undefined,
      crossOriginEmbedderPolicy: false,
      referrerPolicy: "same-origin",
    }),
  );
  app.route("/api", apiRoutes(db));
  app.all("/api/*", (c) => c.json({ error: "Unbekannte Adresse" }, 404));
  app.get("*", serveWeb(webDist));
  return app;
}
