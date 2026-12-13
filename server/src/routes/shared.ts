import { z } from "zod";
import { endOfDay, parseYmd } from "../lib/time.js";
import { HttpError } from "../lib/http.js";

export const id = (s: string) => {
  const n = Number(s);
  if (!Number.isInteger(n) || n <= 0) throw new HttpError(400, "Ungültige ID");
  return n;
};

export function range(c: { req: { query: (k: string) => string | undefined } }, defFrom: Date, defTo: Date) {
  const f = c.req.query("from");
  const t = c.req.query("to");
  const from = f ? (/^\d{4}-\d{2}-\d{2}$/.test(f) ? parseYmd(f) : new Date(f)) : defFrom;
  const to = t ? (/^\d{4}-\d{2}-\d{2}$/.test(t) ? endOfDay(parseYmd(t)) : new Date(t)) : defTo;
  if (isNaN(from.getTime()) || isNaN(to.getTime())) throw new HttpError(400, "Ungültiger Zeitraum");
  return { from, to };
}

export const isoDate = z.string().refine((s) => !isNaN(new Date(s).getTime()), "kein gültiges Datum");

export const ymdSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Datum im Format JJJJ-MM-TT").refine((v) => !isNaN(parseYmd(v).getTime()), "kein gültiges Datum");
