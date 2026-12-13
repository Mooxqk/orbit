// Profil: Bild und Farbe pro Konto. Liegt in der Hauptdatenbank, weil Freunde die Bilder der anderen sehen.
// Name und Passwort gehören dem Konto selbst (Name in der Kontenliste bzw. .env, Passwort in der Konto-Datenbank).

import type { Db } from "./db.js";

export const PROFILE_COLORS = ["#5e8bff", "#ff8a5b", "#38c793", "#c77dff", "#ffbf3c", "#4cc9f0", "#ff6b8b", "#8e8e93"];
/** größtes Profilbild (die App verkleinert vorher auf 320 × 320) */
export const AVATAR_MAX_BYTES = 600 * 1024;

export class ProfileError extends Error {}

/** Bildtyp an den ersten Bytes erkennen (nur JPEG, PNG, WebP; kein SVG, das könnte Skripte enthalten) */
export function imageMime(b: Uint8Array): "image/jpeg" | "image/png" | "image/webp" | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return "image/png";
  if (b.length >= 12 && String.fromCharCode(...b.subarray(0, 4)) === "RIFF" && String.fromCharCode(...b.subarray(8, 12)) === "WEBP") return "image/webp";
  return null;
}

interface Row {
  account: string;
  color: string | null;
  avatar_mime: string | null;
  avatar: Uint8Array | null;
  avatar_at: string | null;
}

export class ProfileStore {
  constructor(private readonly main: Db) {}

  private row(id: string) {
    return this.main.get<Omit<Row, "avatar">>("SELECT account, color, avatar_mime, avatar_at FROM profiles WHERE account = ?", id);
  }

  private upsert(id: string, now: Date) {
    this.main.run("INSERT INTO profiles (account, updated_at) VALUES (?, ?) ON CONFLICT(account) DO UPDATE SET updated_at = excluded.updated_at", id, now.toISOString());
  }

  /** Was andere sehen: Bild-Adresse (mit Stand, damit der Browser-Cache passt) und Farbe */
  public(id: string): { avatar: string | null; color: string | null } {
    const r = this.row(id);
    return { avatar: r?.avatar_at ? `/api/profile/avatar/${encodeURIComponent(id)}?v=${encodeURIComponent(r.avatar_at)}` : null, color: r?.color ?? null };
  }

  setColor(id: string, color: string | null, now = new Date()) {
    if (color !== null && !PROFILE_COLORS.includes(color)) throw new ProfileError("Diese Farbe gibt es nicht.");
    this.upsert(id, now);
    this.main.run("UPDATE profiles SET color = ? WHERE account = ?", color, id);
  }

  setAvatar(id: string, bytes: Uint8Array, now = new Date()) {
    if (bytes.length === 0) throw new ProfileError("Das Bild ist leer.");
    if (bytes.length > AVATAR_MAX_BYTES) throw new ProfileError("Das Bild ist zu groß (höchstens 600 KB).");
    const mime = imageMime(bytes);
    if (!mime) throw new ProfileError("Bitte ein Foto als JPEG, PNG oder WebP.");
    this.upsert(id, now);
    this.main.run("UPDATE profiles SET avatar = ?, avatar_mime = ?, avatar_at = ? WHERE account = ?", bytes, mime, now.toISOString(), id);
  }

  removeAvatar(id: string) {
    this.main.run("UPDATE profiles SET avatar = NULL, avatar_mime = NULL, avatar_at = NULL WHERE account = ?", id);
  }

  avatar(id: string): { mime: string; data: Uint8Array; at: string } | null {
    const r = this.main.get<Row>("SELECT * FROM profiles WHERE account = ?", id);
    return r?.avatar && r.avatar_mime && r.avatar_at ? { mime: r.avatar_mime, data: r.avatar, at: r.avatar_at } : null;
  }

  forget(id: string) {
    this.main.run("DELETE FROM profiles WHERE account = ?", id);
  }
}
