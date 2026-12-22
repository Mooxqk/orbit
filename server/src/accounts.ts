// Mehrere Konten: jedes Konto hat seine eigene Datenbank (eigene Fächer, Pläne, Google-Verbindung),
// alle laufen im selben Orbit-Server. Das Hauptkonto (Max) hat zusätzlich ILIAS/PFERD und Notion aus der .env.
// Welches Konto eine Anfrage betrifft, steht in einem AsyncLocalStorage; config liest daraus
// Name, Notion-Token und ILIAS-Ordner, damit ein Freund nie die Daten des Hauptkontos sieht.

import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { config } from "./config.js";
import { Db } from "./db.js";
import { hashPassword } from "./auth.js";
import { vapidKeys } from "./services/push.js";

export interface AccountContext {
  id: string;
  name: string;
  owner: boolean;
}

export interface AccountInfo {
  id: string;
  name: string;
  created_at: string;
}

export interface AccountsApi {
  list(): (AccountInfo & { lastSeen: string | null })[];
  create(name: string, password: string): AccountInfo;
  remove(id: string): boolean;
  setPassword(id: string, password: string): boolean;
}

export const MAIN_ID = "main";
const als = new AsyncLocalStorage<AccountContext>();

export function currentAccount(): AccountContext | undefined {
  return als.getStore();
}

export function runAs<T>(ctx: AccountContext, fn: () => T): T {
  return als.run(ctx, fn);
}

/** Name des Hauptkontos aus der .env (ORBIT_NAME), so wie er beim Start war */
let envName: string | null = null;
export function envUserName(): string {
  return envName ?? config.userName;
}

/** Konfiguration, die vom Konto abhängt: für Freunde kein Notion, kein ILIAS, eigener Name. */
let installed = false;
export function installAccountConfig() {
  if (installed) return;
  installed = true;
  envName = config.userName;
  const base = { userName: config.userName, password: config.password, iliasDir: config.iliasDir, pferdDir: config.pferdDir, notionToken: config.notion.token };
  const friend = () => currentAccount()?.owner === false;
  Object.defineProperty(config, "userName", {
    get: () => (friend() ? currentAccount()!.name : base.userName),
    set: (v: string) => (base.userName = v),
    enumerable: true,
  });
  Object.defineProperty(config, "password", {
    get: () => (friend() ? undefined : base.password),
    set: (v: string | undefined) => (base.password = v),
    enumerable: true,
  });
  Object.defineProperty(config, "iliasDir", {
    get: () => (friend() ? undefined : base.iliasDir),
    set: (v: string | undefined) => (base.iliasDir = v),
    enumerable: true,
  });
  Object.defineProperty(config, "pferdDir", {
    get: () => (friend() ? undefined : base.pferdDir),
    set: (v: string | undefined) => (base.pferdDir = v),
    enumerable: true,
  });
  Object.defineProperty(config.notion, "token", {
    get: () => (friend() ? undefined : base.notionToken),
    set: (v: string | undefined) => (base.notionToken = v),
    enumerable: true,
  });
}

/** Ordner der Konten neben der Hauptdatenbank */
export function accountDbPath(mainDbPath: string, id: string): string {
  return path.join(path.dirname(mainDbPath), "konten", id, "orbit.db");
}

export function listAccounts(main: Db): AccountInfo[] {
  return main.getSetting<AccountInfo[]>("accounts", []);
}

export const normName = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

/** Neues Konto: leere Datenbank (ohne Max' Fächer), Passwort gesetzt. */
export function createAccount(main: Db, mainDbPath: string, name: string, password: string, now = new Date()): { info: AccountInfo; db: Db } {
  const clean = name.trim().replace(/\s+/g, " ");
  if (!clean) throw new Error("Name fehlt");
  const list = listAccounts(main);
  if (normName(clean) === normName(config.userName) || list.some((a) => normName(a.name) === normName(clean))) {
    throw new Error(`Ein Konto „${clean}“ gibt es schon.`);
  }
  const info: AccountInfo = { id: randomBytes(5).toString("hex"), name: clean, created_at: now.toISOString() };
  const db = new Db(mainDbPath === ":memory:" ? ":memory:" : accountDbPath(mainDbPath, info.id));
  db.setSetting("seeded", true);
  db.setSetting("auth.passwordHash", hashPassword(password));
  vapidKeys(db);
  main.setSetting("accounts", [...list, info]);
  return { info, db };
}

/** Konto aus der Liste nehmen. Die Datenbank bleibt als Datei liegen (nichts geht verloren). */
export function removeAccount(main: Db, id: string): boolean {
  const list = listAccounts(main);
  const next = list.filter((a) => a.id !== id);
  if (next.length === list.length) return false;
  main.setSetting("accounts", next);
  return true;
}
