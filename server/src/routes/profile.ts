// Profil des angemeldeten Kontos: Name, Farbe, Bild und Passwort. Bilder anderer Konten liefert GET /avatar/:id.
import { Hono } from "hono";
import { z } from "zod";
import type { Db } from "../db.js";
import { body, HttpError } from "../lib/http.js";
import { config } from "../config.js";
import { currentAccount } from "../accounts.js";
import { changePassword } from "../auth.js";
import { PROFILE_COLORS, ProfileError, type ProfileStore } from "../profile.js";

export interface ProfileOpts {
  id: string;
  owner: boolean;
  profiles: ProfileStore;
  /** Namen ändern (prüft, ob es ihn schon gibt); liefert den sauberen Namen */
  rename: (name: string) => string;
}

function wrap<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    if (e instanceof ProfileError) throw new HttpError(400, e.message);
    throw e;
  }
}

export function profileRoutes(db: Db, opts: ProfileOpts) {
  const r = new Hono();
  const view = () => ({
    id: opts.id,
    name: currentAccount()?.name ?? config.userName,
    owner: opts.owner,
    ...opts.profiles.public(opts.id),
    colors: PROFILE_COLORS,
    // Hauptkonto: Passwort kommt ursprünglich aus der .env
    envPassword: opts.owner && Boolean(config.password),
    changedInApp: opts.owner && Boolean(db.getSetting<string | null>("auth.envAtAppChange", null)),
  });

  r.get("/", (c) => c.json(view()));

  r.put("/", async (c) => {
    const b = await body(c, z.object({ name: z.string().max(80).optional(), color: z.string().max(20).nullable().optional() }));
    if (b.name !== undefined) {
      try {
        opts.rename(b.name);
      } catch (e) {
        throw new HttpError(409, (e as Error).message);
      }
    }
    if (b.color !== undefined) wrap(() => opts.profiles.setColor(opts.id, b.color ?? null));
    return c.json(view());
  });

  r.put("/password", async (c) => {
    const b = await body(c, z.object({ current: z.string().min(1, "Gib dein jetziges Passwort ein.").max(200), next: z.string().min(8, "Das neue Passwort braucht mindestens 8 Zeichen.").max(200) }));
    if (b.current === b.next) throw new HttpError(400, "Das neue Passwort ist dasselbe wie das alte.");
    if (!changePassword(db, c, b.current, b.next, opts.owner)) throw new HttpError(403, "Das jetzige Passwort stimmt nicht.");
    return c.json({ ok: true });
  });

  r.put("/avatar", async (c) => {
    const b = await body(c, z.object({ data: z.string().min(1).max(900_000) }));
    const base64 = b.data.replace(/^data:[^;]+;base64,/, "");
    if (!/^[A-Za-z0-9+/]+=*$/.test(base64)) throw new HttpError(400, "Das Bild ist beschädigt.");
    wrap(() => opts.profiles.setAvatar(opts.id, new Uint8Array(Buffer.from(base64, "base64"))));
    return c.json(view());
  });

  r.delete("/avatar", (c) => {
    opts.profiles.removeAvatar(opts.id);
    return c.json(view());
  });

  // Bild eines Kontos (eigenes oder das von Freunden). Mit ?v=… darf der Browser es lange behalten.
  r.get("/avatar/:id", (c) => {
    const a = opts.profiles.avatar(c.req.param("id"));
    if (!a) return c.json({ error: "Kein Bild" }, 404);
    return c.body(Buffer.from(a.data), 200, {
      "content-type": a.mime,
      "cache-control": c.req.query("v") ? "private, max-age=31536000, immutable" : "private, no-cache",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
    });
  });

  return r;
}
