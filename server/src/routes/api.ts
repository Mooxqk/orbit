import { Hono } from "hono";
import { z } from "zod";
import type { Db } from "../db.js";
import { config } from "../config.js";
import * as auth from "../auth.js";
import * as google from "../services/google.js";
import { body, clientIp, HttpError, once, unexpectedErrorText } from "../lib/http.js";
import { notionRoutes } from "./notion.js";
import { cardRoutes } from "./cards.js";
import { practiceRoutes } from "./practice.js";
import { sheetRoutes } from "./sheets.js";
import { currentAccount, listAccounts } from "../accounts.js";
import type { AccountsApi } from "../accounts.js";
import type { SocialHub } from "../social.js";
import { socialRoutes } from "./social.js";
import { profileRoutes, type ProfileOpts } from "./profile.js";
import { buildIcs, checkFeedSecret } from "../services/ics.js";
import { syncMeetupsToGoogle } from "../services/meetup-sync.js";
import { accountRoutes } from "./accounts-routes.js";
import { briefingRoutes } from "./briefing.js";
import { alltagRoutes } from "./alltag.js";
import { subjectRoutes } from "./subjects.js";
import { studiesRoutes } from "./studies.js";
import { planRoutes } from "./plan.js";
import { taskRoutes } from "./tasks.js";
import { timeRoutes } from "./time.js";
import { calendarRoutes } from "./calendar.js";
import { settingsRoutes } from "./settings.js";
import { iliasRoutes } from "./ilias.js";
import { shortcutRoutes } from "./shortcuts.js";

export function apiRoutes(db: Db, opts: { accounts?: AccountsApi; social?: SocialHub; profile?: ProfileOpts } = {}) {
  const api = new Hono();

  api.onError((err, c) => {
    if (err instanceof HttpError) return c.json({ error: err.message }, err.status as 400);
    // SQLite-Fehler, die der Nutzer auslösen kann, verständlich melden statt „UNIQUE constraint failed“
    const msg = (err as Error).message ?? "";
    if (/UNIQUE constraint failed/.test(msg)) return c.json({ error: "Das gibt es schon." }, 409);
    if (/FOREIGN KEY constraint failed/.test(msg)) return c.json({ error: "Der verknüpfte Eintrag existiert nicht (mehr)." }, 409);
    console.error("[api]", c.req.method, c.req.path, err);
    return c.json({ error: unexpectedErrorText(err) }, 500);
  });

  // ---------- Öffentlich ----------
  api.get("/health", (c) => c.json({ ok: true, version: "0.1.0", time: new Date().toISOString() }));

  api.get("/auth/status", (c) => {
    const probe = auth.requireAuth(db);
    let ok = false;
    return probe(c, async () => {
      ok = true;
    }).then(() =>
      c.json({
        authenticated: ok,
        passwordConfigured: auth.passwordConfigured(db),
        name: config.userName,
        // Login-Seite: gibt es Freundeskonten, fragt sie nach dem Namen
        accounts: listAccounts(db).length,
        owner: currentAccount()?.owner !== false,
      }),
    );
  });

  api.post("/auth/login", async (c) => {
    const ip = clientIp(c.req.raw.headers);
    if (!auth.loginAllowed(ip)) return c.json({ error: "Zu viele Versuche. Bitte 15 Minuten warten." }, 429);
    const { password } = await body(c, z.object({ password: z.string().min(1) }));
    const stored = db.getSetting<string | null>("auth.passwordHash", null);
    if (!stored) return c.json({ error: "Kein Passwort eingerichtet. ORBIT_PASSWORD in der .env setzen und neu starten." }, 400);
    if (!auth.verifyPassword(password, stored)) {
      auth.loginFailed(ip);
      return c.json({ error: "Falsches Passwort" }, 401);
    }
    auth.loginSucceeded(ip);
    auth.createSession(db, c);
    return c.json({ ok: true });
  });

  api.post("/auth/logout", (c) => {
    auth.destroySession(db, c);
    return c.json({ ok: true });
  });

  // Google-Rückleitung: State-Prüfung statt Login, da Safari das Cookie beim Redirect manchmal nicht mitschickt
  api.get("/google/callback", async (c) => {
    const state = c.req.query("state");
    const expected = db.getSetting<{ value: string; at: number } | null>("google.oauthState", null);
    if (!state || !expected || expected.value !== state || Date.now() - expected.at > 15 * 60_000) {
      return c.html("<p>Ungültige oder abgelaufene Anmeldung. Bitte in Orbit erneut auf „Mit Google verbinden“ tippen.</p>", 400);
    }
    db.deleteSetting("google.oauthState");
    const err = c.req.query("error");
    if (err) return c.redirect(`/mehr/verbindungen?google=${encodeURIComponent(err)}`);
    const code = c.req.query("code");
    if (!code) return c.redirect("/mehr/verbindungen?google=kein_code");
    try {
      await google.exchangeCode(db, code);
      google.invalidateEventCache(db);
      void syncMeetupsToGoogle(db, { scanOrphans: true }); // schon zugesagte Treffen nachtragen
      return c.redirect("/mehr/verbindungen?google=ok");
    } catch (e) {
      return c.redirect(`/mehr/verbindungen?google=${encodeURIComponent((e as Error).message)}`);
    }
  });

  // Kalender-Abo: eigener geheimer Link, der nur diesen Kalender lesen darf
  api.get("/feed/:file", (c) => {
    const secret = c.req.param("file").replace(/\.ics$/, "");
    if (!checkFeedSecret(db, secret)) return c.text("Unbekannter Kalender-Link", 404);
    return c.body(buildIcs(db), 200, { "content-type": "text/calendar; charset=utf-8", "cache-control": "no-cache" });
  });

  // ---------- Ab hier nur angemeldet ----------
  api.use("*", auth.requireAuth(db));
  api.use("*", once());
  api.route("/notion", notionRoutes(db));
  api.route("/cards", cardRoutes(db));
  api.route("/practice", practiceRoutes(db));
  api.route("/sheets", sheetRoutes(db));

  // Freunde: Status, Treffen, Gruppen zwischen den Konten dieses Servers
  if (opts.social) api.route("/social", socialRoutes(opts.social));
  // Profil: Name, Bild, Farbe, Passwort
  if (opts.profile) api.route("/profile", profileRoutes(db, opts.profile));

  // Konten für Freunde (nur im Hauptkonto)
  if (opts.accounts) api.route("/", accountRoutes(opts.accounts));

  api.route("/", briefingRoutes(db));
  api.route("/", alltagRoutes(db));
  api.route("/", subjectRoutes(db));
  api.route("/", studiesRoutes(db));
  api.route("/", planRoutes(db));
  api.route("/", taskRoutes(db));
  api.route("/", timeRoutes(db));
  api.route("/", calendarRoutes(db));
  api.route("/", settingsRoutes(db));
  api.route("/", iliasRoutes(db));
  api.route("/", shortcutRoutes(db));

  return api;
}
