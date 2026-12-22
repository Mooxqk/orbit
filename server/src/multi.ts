// Verteiler für mehrere Konten: jede Anfrage geht an die Orbit-App des passenden Kontos.
// Welches Konto: Kalender-Abo-Link, Google-Rückleitung (state), API-Token oder das Cookie orbit_acct.

import { createApp } from "./app.js";
import { clientIp } from "./lib/http.js";
import { config } from "./config.js";
import { Db } from "./db.js";
import { hashPassword, hashToken, loginAllowed, loginFailed } from "./auth.js";
import { checkFeedSecret } from "./services/ics.js";
import { AccountContext, AccountInfo, AccountsApi, accountDbPath, createAccount, envUserName, listAccounts, MAIN_ID, normName, removeAccount, runAs } from "./accounts.js";
import { setSocialHub, SocialHub } from "./social.js";
import { sendPush } from "./services/push.js";
import { replanIfCalendarChanged } from "./services/study.js";
import { syncMeetupsToGoogle } from "./services/meetup-sync.js";

type Fetcher = { fetch: (req: Request) => Response | Promise<Response> };
type Job = { stop: () => void };

interface Tenant {
  ctx: AccountContext;
  db: Db;
  app: Fetcher;
  jobs: Job[];
}

const ACCT_COOKIE = "orbit_acct";

function readCookie(req: Request, name: string): string | undefined {
  const raw = req.headers.get("cookie") ?? "";
  for (const part of raw.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return undefined;
}

function secure(req: Request): boolean {
  if (config.secureCookies === "true") return true;
  if (config.secureCookies === "false") return false;
  return (req.headers.get("x-forwarded-proto") ?? new URL(req.url).protocol.replace(":", "")) === "https";
}

export class MultiOrbit {
  readonly tenants = new Map<string, Tenant>();
  readonly social: SocialHub;

  constructor(
    private readonly main: Db,
    private readonly mainDbPath: string,
    private readonly opts: { webDist?: string; startJobs?: (db: Db) => Job[]; openDb?: (file: string) => Db } = {},
  ) {
    // Freunde: alle Konten teilen sich die Hauptdatenbank für Freundschaften, Status und Treffen
    this.social = new SocialHub(main, {
      tenants: () => [...this.tenants.values()].map((t) => ({ id: t.ctx.id, name: t.ctx.name, db: t.db })),
      notify: (id, payload) => {
        const t = this.tenants.get(id);
        if (t) void runAs(t.ctx, () => sendPush(t.db, payload)).catch((e) => console.warn("[freunde] Mitteilung:", (e as Error).message));
      },
      changed: (id) => {
        const t = this.tenants.get(id);
        if (!t) return;
        void runAs(t.ctx, () => replanIfCalendarChanged(t.db)).catch((e) => console.warn("[freunde] Lernplan:", (e as Error).message));
        // Ins Google des Kontos selbst, nie in das eines anderen (Zugangsdaten liegen in der Datenbank des Kontos)
        void runAs(t.ctx, () => syncMeetupsToGoogle(t.db)).then((r) => r.ok || /nicht verbunden/.test(r.error ?? "") || console.warn("[freunde] Google:", r.error));
      },
    });
    setSocialHub(this.social);
    const api: AccountsApi = {
      list: () =>
        listAccounts(this.main).map((a) => {
          const t = this.tenants.get(a.id);
          const seen = t?.db.get<{ s: string | null }>("SELECT MAX(last_seen) AS s FROM sessions")?.s ?? null;
          return { ...a, lastSeen: seen };
        }),
      create: (name, password) => {
        const { info, db } = createAccount(this.main, this.mainDbPath, name, password);
        this.add({ id: info.id, name: info.name, owner: false }, db);
        return info;
      },
      remove: (id) => {
        const t = this.tenants.get(id);
        if (!t || t.ctx.owner || !removeAccount(this.main, id)) return false;
        this.social.forgetAccount(id);
        for (const j of t.jobs) j.stop();
        this.tenants.delete(id);
        t.db.close();
        return true;
      },
      setPassword: (id, password) => {
        const t = this.tenants.get(id);
        if (!t || t.ctx.owner) return false;
        t.db.setSetting("auth.passwordHash", hashPassword(password));
        t.db.run("DELETE FROM sessions");
        return true;
      },
    };
    // In der App geänderter Name gilt, bis ORBIT_NAME in der .env geändert wird
    const saved = main.getSetting<{ name: string; env: string } | null>("profile.name", null);
    if (saved && saved.env === envUserName()) config.userName = saved.name;
    this.add({ id: MAIN_ID, name: config.userName, owner: true }, main, api);
    for (const a of listAccounts(main)) {
      const file = accountDbPath(mainDbPath, a.id);
      try {
        this.add({ id: a.id, name: a.name, owner: false }, this.opts.openDb ? this.opts.openDb(file) : new Db(file));
      } catch (e) {
        console.error(`[orbit] Konto ${a.name} lässt sich nicht öffnen:`, (e as Error).message);
      }
    }
  }

  private add(ctx: AccountContext, db: Db, accounts?: AccountsApi) {
    const profile = { id: ctx.id, owner: ctx.owner, profiles: this.social.profiles, rename: (name: string) => this.rename(ctx.id, name) };
    const app = runAs(ctx, () => createApp(db, this.opts.webDist, { social: this.social, profile, ...(accounts ? { accounts } : {}) }));
    const jobs = this.opts.startJobs ? runAs(ctx, () => this.opts.startJobs!(db)) : [];
    this.tenants.set(ctx.id, { ctx, db, app, jobs });
  }

  /** Anzeigenamen ändern: auch der Name zum Anmelden (Freunde) bzw. die Anrede im Briefing (Hauptkonto) */
  rename(id: string, name: string): string {
    const t = this.tenants.get(id);
    if (!t) throw new Error("Konto nicht gefunden");
    const clean = name.trim().replace(/\s+/g, " ");
    if (!clean || clean.length > 40) throw new Error("Der Name braucht 1 bis 40 Zeichen.");
    if ([...this.tenants.values()].some((x) => x.ctx.id !== id && normName(x.ctx.name) === normName(clean))) throw new Error(`„${clean}“ heißt hier schon jemand.`);
    if (t.ctx.owner) {
      config.userName = clean;
      this.main.setSetting("profile.name", { name: clean, env: envUserName() });
    } else {
      this.main.setSetting(
        "accounts",
        listAccounts(this.main).map((a) => (a.id === id ? { ...a, name: clean } : a)),
      );
    }
    t.ctx.name = clean;
    return clean;
  }

  private get mainTenant(): Tenant {
    return this.tenants.get(MAIN_ID)!;
  }

  /** Zu welchem Konto gehört die Anfrage? */
  resolve(req: Request): Tenant {
    const url = new URL(req.url);
    const all = [...this.tenants.values()];
    if (all.length === 1) return this.mainTenant;
    const feed = url.pathname.match(/^\/api\/feed\/([^/]+?)(?:\.ics)?$/);
    if (feed) return all.find((t) => checkFeedSecret(t.db, feed[1])) ?? this.mainTenant;
    if (url.pathname === "/api/google/callback") {
      const state = url.searchParams.get("state");
      const hit = state ? all.find((t) => t.db.getSetting<{ value: string } | null>("google.oauthState", null)?.value === state) : undefined;
      if (hit) return hit;
    }
    const header = req.headers.get("authorization");
    const token = header?.startsWith("Bearer ") ? header.slice(7) : url.searchParams.get("token");
    if (token) {
      const h = hashToken(token);
      const hit = all.find((t) => t.db.get("SELECT id FROM api_tokens WHERE token_hash = ?", h));
      if (hit) return hit;
    }
    const id = readCookie(req, ACCT_COOKIE);
    return (id && this.tenants.get(id)) || this.mainTenant;
  }

  fetch = async (req: Request): Promise<Response> => {
    const url = new URL(req.url);
    if (req.method === "POST" && url.pathname === "/api/auth/login") return this.login(req);
    const t = this.resolve(req);
    const res = await runAs(t.ctx, () => t.app.fetch(req));
    if (req.method === "POST" && url.pathname === "/api/auth/logout") return this.withAccountCookie(res, null, req);
    return res;
  };

  /** Anmeldung: mit Name ins Konto des Freundes, ohne Name (oder mit Max' Namen) ins Hauptkonto. */
  private async login(req: Request): Promise<Response> {
    const raw = await req.text();
    let name = "";
    try {
      name = String((JSON.parse(raw) as { name?: unknown }).name ?? "");
    } catch {
      // kaputtes JSON: die App meldet den Fehler
    }
    let t = this.mainTenant;
    if (name.trim() && normName(name) !== normName(config.userName)) {
      const info = listAccounts(this.main).find((a) => normName(a.name) === normName(name));
      const hit = info && this.tenants.get(info.id);
      if (!hit) {
        const ip = clientIp(req.headers);
        if (!loginAllowed(ip)) return Response.json({ error: "Zu viele Versuche. Bitte 15 Minuten warten." }, { status: 429 });
        loginFailed(ip);
        return Response.json({ error: "Name oder Passwort stimmt nicht" }, { status: 401 });
      }
      t = hit;
    }
    const fwd = new Request(req.url, { method: "POST", headers: req.headers, body: raw });
    const res = await runAs(t.ctx, () => t.app.fetch(fwd));
    return res.ok ? this.withAccountCookie(res, t.ctx.owner ? null : t.ctx.id, req) : res;
  }

  private withAccountCookie(res: Response, id: string | null, req: Request): Response {
    const out = new Response(res.body, res);
    const flags = `Path=/; HttpOnly; SameSite=Lax${secure(req) ? "; Secure" : ""}`;
    out.headers.append("set-cookie", id ? `${ACCT_COOKIE}=${encodeURIComponent(id)}; Max-Age=${180 * 86400}; ${flags}` : `${ACCT_COOKIE}=; Max-Age=0; ${flags}`);
    return out;
  }

  stop() {
    for (const t of this.tenants.values()) for (const j of t.jobs) j.stop();
  }

  close() {
    for (const t of this.tenants.values()) t.db.close();
  }
}
