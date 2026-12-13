// Profil des angemeldeten Kontos (Name, Bild, Farbe) und Hilfen fürs Profilbild.
import { useApi } from "./useApi";

export interface Profile {
  id: string;
  name: string;
  owner: boolean;
  avatar: string | null;
  color: string | null;
  colors: string[];
  envPassword: boolean;
  changedInApp: boolean;
}

export function useProfile() {
  return useApi<Profile>("/profile");
}

/** Ausschnitt eines Bildes als quadratisches JPEG (für das Profilbild) */
export function cropToJpeg(img: HTMLImageElement, view: { size: number; scale: number; x: number; y: number }, out = 320): string {
  const c = document.createElement("canvas");
  c.width = out;
  c.height = out;
  const ctx = c.getContext("2d")!;
  const k = out / view.size;
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, out, out);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, view.x * k, view.y * k, img.naturalWidth * view.scale * k, img.naturalHeight * view.scale * k);
  return c.toDataURL("image/jpeg", 0.86);
}
