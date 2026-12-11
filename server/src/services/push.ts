import webpush from "web-push";
import type { Db } from "../db.js";
import { config } from "../config.js";

interface VapidKeys {
  publicKey: string;
  privateKey: string;
}

export function vapidKeys(db: Db): VapidKeys {
  let keys = db.getSetting<VapidKeys | null>("push.vapid", null);
  if (!keys) {
    keys = webpush.generateVAPIDKeys();
    db.setSetting("push.vapid", keys);
  }
  return keys;
}

export interface PushSubscriptionJson {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

export function saveSubscription(db: Db, sub: PushSubscriptionJson, userAgent?: string) {
  db.run(
    "INSERT INTO push_subscriptions(endpoint, keys, user_agent, created_at) VALUES(?, ?, ?, ?) ON CONFLICT(endpoint) DO UPDATE SET keys = excluded.keys, user_agent = excluded.user_agent",
    sub.endpoint,
    JSON.stringify(sub.keys),
    userAgent ?? null,
    new Date().toISOString(),
  );
}

export function removeSubscription(db: Db, endpoint: string) {
  db.run("DELETE FROM push_subscriptions WHERE endpoint = ?", endpoint);
}

export function listSubscriptions(db: Db) {
  return db.all<{ endpoint: string; keys: string; user_agent: string | null; created_at: string }>("SELECT * FROM push_subscriptions");
}

export interface PushPayload {
  title: string;
  body: string;
  url?: string;
  tag?: string;
  badge?: number;
}

/** Ruhezeiten: zwischen quietStart und quietEnd keine Nachrichten (außer force). */
export function inQuietHours(db: Db, now = new Date()): boolean {
  const q = db.getSetting<{ start: string; end: string } | null>("push.quiet", { start: "22:30", end: "06:45" });
  if (!q) return false;
  const toMin = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));
  const m = now.getHours() * 60 + now.getMinutes();
  const a = toMin(q.start);
  const b = toMin(q.end);
  return a < b ? m >= a && m < b : m >= a || m < b;
}

export async function sendPush(db: Db, payload: PushPayload, opts: { force?: boolean } = {}): Promise<{ sent: number; failed: number }> {
  if (!opts.force && inQuietHours(db)) return { sent: 0, failed: 0 };
  const keys = vapidKeys(db);
  webpush.setVapidDetails(config.vapidSubject, keys.publicKey, keys.privateKey);
  let sent = 0;
  let failed = 0;
  for (const s of listSubscriptions(db)) {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: JSON.parse(s.keys) }, JSON.stringify(payload), { TTL: 3600, urgency: "normal" });
      sent++;
    } catch (e) {
      failed++;
      const status = (e as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410) removeSubscription(db, s.endpoint);
      else console.warn("[push] Fehler:", status, (e as Error).message);
    }
  }
  db.setSetting("push.lastSent", { at: new Date().toISOString(), title: payload.title, sent, failed });
  return { sent, failed };
}
