import { Hono } from "hono";
import { z } from "zod";
import { config } from "../config.js";
import { body, HttpError } from "../lib/http.js";
import type { AccountsApi } from "../accounts.js";

/** Konten für Freunde (nur im Hauptkonto) */
export function accountRoutes(accounts: AccountsApi) {
  const api = new Hono();
  const pw = z.string().min(8, "Das Passwort braucht mindestens 8 Zeichen").max(200);
  api.get("/accounts", (c) => c.json({ accounts: accounts.list(), url: config.publicUrl, googleTestUsers: Boolean(config.google.clientId) }));
  api.post("/accounts", async (c) => {
    const b = await body(c, z.object({ name: z.string().trim().min(1).max(40), password: pw }));
    try {
      return c.json(accounts.create(b.name, b.password), 201);
    } catch (e) {
      throw new HttpError(409, (e as Error).message);
    }
  });
  api.put("/accounts/:id/password", async (c) => {
    const b = await body(c, z.object({ password: pw }));
    return accounts.setPassword(c.req.param("id"), b.password) ? c.json({ ok: true }) : c.json({ error: "Nicht gefunden" }, 404);
  });
  api.delete("/accounts/:id", (c) => (accounts.remove(c.req.param("id")) ? c.json({ ok: true }) : c.json({ error: "Nicht gefunden" }, 404)));
  return api;
}
