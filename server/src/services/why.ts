// „Warum dieser Block?“: erklärt in ein paar Sätzen, warum der Planer einen Lernblock so gelegt hat.
// Die Sätze beschreiben die Regeln, nach denen planner.ts arbeitet, mit den Zahlen von diesem Block.
import type { Db } from "../db.js";
import { addDays, formatDuration, hm, parseYmd, startOfDay, ymd } from "../lib/time.js";
import { listSubjects, upcomingExams } from "./subjects.js";
import { calendarBusy, examStatus, getBlock, getRules, listBlocks } from "./study.js";
import { examProgress } from "./story.js";
import { listMilestones, projectWeeklyMinutes } from "./projects.js";
import { getSheet } from "./sheets.js";
import { sheetCreditMinutes, sheetEstimate, sheetLabel, subjectSheetMinutes, SHEET_DEFAULT_MINUTES } from "./sheet-plan.js";
import { SHEET_LEAD_DAYS } from "./planner.js";

export interface BlockWhy {
  blockId: number;
  title: string;
  sentences: string[];
  /** Kurze Fakten zum Fach, für eine Zeile unter dem Text */
  facts: { label: string; value: string }[];
  /** Verweis in der App, z. B. auf das Übungsblatt */
  link?: { label: string; url: string };
}

const dm = (d: Date) => `${d.getDate()}.${d.getMonth() + 1}.`;
const days = (n: number) => (n === 1 ? "1 Tag" : `${n} Tagen`);

export function explainBlock(db: Db, id: number, now = new Date()): BlockWhy | null {
  const b = getBlock(db, id);
  if (!b) return null;
  const rules = getRules(db);
  const subject = listSubjects(db).find((s) => s.id === b.subject_id);
  const code = subject?.code ?? "Das Fach";
  const start = new Date(b.start_at);
  const day = ymd(start);
  const report = examStatus(db);
  const rep = report?.exams.find((e) => e.subjectId === b.subject_id);
  const exam = upcomingExams(db, now).find((e) => e.subject_id === b.subject_id);
  const examAt = exam ? new Date(exam.starts_at) : null;
  const label = rep?.label ?? code;
  const sr = rules.subjectRules?.[String(b.subject_id)];
  const out: string[] = [];
  const facts: BlockWhy["facts"] = [];

  // Projektarbeit (PSE): eigene Erklärung
  if (b.kind === "project") {
    const weekly = projectWeeklyMinutes(db, b.subject_id, now);
    const next = listMilestones(db, b.subject_id).filter((m) => m.due_date && !m.done_at && m.due_date >= day).sort((a, c) => a.due_date!.localeCompare(c.due_date!))[0];
    if (b.pinned) out.push(`Diesen Block hast du selbst hierhin gezogen. Orbit lässt ihn beim Neuplanen da liegen.`);
    out.push(`Für ${code} plant Orbit etwa ${formatDuration(weekly)} Arbeitsblöcke pro Woche, verteilt über die Woche. Das Wochenziel kannst du bei ${code} unter „Projektzeit anpassen“ ändern.`);
    if (next) {
      const due = parseYmd(next.due_date!);
      facts.push({ label: next.title, value: dm(due) });
      out.push(
        /vorbereiten$/.test(b.title)
          ? `In der Woche vor der ${next.title} (${dm(due)}) gibt es 50 % mehr Projektzeit, auch in Fokuswochen.`
          : `Nächster Termin: ${next.title} am ${dm(due)}. In der Klausurphase ist es die Hälfte, in Fokuswochen gar nichts, damit die Klausuren vorgehen.`,
      );
    }
    out.push(`Die Uhrzeit ist eine freie Lücke in deinen Lernzeiten, mit ${rules.bufferMinutes} Minuten Abstand zu Terminen.`);
    facts.unshift({ label: "Block", value: `${day === ymd(now) ? "heute" : dm(start)} ${hm(start)}–${hm(new Date(b.end_at))}` }, { label: "Pro Woche", value: formatDuration(weekly) });
    return { blockId: b.id, title: b.title, sentences: out, facts };
  }

  // Übungsblatt: Abgabe, Aufwand und was noch offen ist
  if (b.kind === "sheet") return explainSheetBlock(db, b, now);

  // 1. Was für ein Block ist das?
  if (b.pinned) {
    out.push(`Diesen Block hast du selbst hierhin gezogen. Orbit lässt ihn beim Neuplanen da liegen.`);
  } else if (b.kind === "review") {
    out.push(`Das ist eine Wiederholung. Was du vor ein paar Tagen gelernt hast, bleibt besser hängen, wenn du es mit etwas Abstand noch einmal anschaust.`);
  } else if (b.kind === "exam_prep" && /altklausur rechnen$/i.test(b.title)) {
    out.push(`Jetzt rechnest du eine Altklausur für ${label}. So kennst du das Format, bevor es ernst wird.`);
  } else if (b.kind === "exam_prep") {
    out.push(`${rules.learnDoneDays} Tage vor der Klausur kommt kein neuer Stoff mehr dazu. Ab jetzt wiederholst du ${label} und rechnest Altklausuren.`);
  } else if (sr?.reviewOnly) {
    out.push(`${code} kennst du schon, deshalb wiederholst du nur und Orbit plant die halbe Zeit pro Thema.`);
  } else {
    const topic = b.title.includes(":") ? b.title.slice(b.title.indexOf(":") + 1).trim() : b.title;
    if (/\(Rest\)/.test(topic)) out.push(`Das ist der Rest von „${topic.replace(/ \(Rest\).*$/, "")}“. Den Block dazu hast du nur teilweise geschafft, deshalb kommt er in den nächsten Tagen zuerst dran.`);
    else out.push(`Neuer Stoff für ${label}: „${topic}“.`);
  }

  // 2. Zeitleiste bis zur Klausur
  if (examAt) {
    const left = Math.round((startOfDay(examAt).getTime() - startOfDay(start).getTime()) / 86_400_000);
    const examDay = startOfDay(examAt);
    const focusFrom = rules.focusDays > 0 ? addDays(examDay, -rules.focusDays) : null;
    facts.push({ label: "Klausur", value: `${dm(examAt)} ${hm(examAt)}` });
    if (focusFrom && start >= focusFrom && start < examDay) {
      out.push(`Die Klausur ist ${left === 1 ? "am nächsten Tag" : `in ${days(left)}`}. Die letzten ${rules.focusDays} Tage davor gehören nur ${code}, außer ein anderes Fach würde sonst nicht fertig.`);
    } else if (rep?.learnDeadline && b.kind === "learn") {
      const deadline = parseYmd(rep.learnDeadline);
      out.push(`Die Klausur ist am ${dm(examAt)}, neuer Stoff soll bis ${dm(deadline)} durch sein. So bleiben ${rules.learnDoneDays} Tage zum Wiederholen.`);
    } else {
      out.push(`${label} schreibst du am ${dm(examAt)}, das ist ${left === 1 ? "einen Tag" : `${left} Tage`} nach diesem Block.`);
    }
  }

  // 3. Wie viel ist noch offen, und warum gerade heute?
  const prog = examProgress(db, now, [], rules.learnDoneDays).find((p) => p.subjectId === b.subject_id);
  if (prog && prog.totalMinutes > 0) facts.push({ label: "Stoff durch", value: `${prog.percent} %` });
  if (b.kind === "learn" && !b.pinned && prog && prog.remainingMinutes > 0 && rep?.learnDeadline) {
    const until = parseYmd(rep.learnDeadline);
    const learnDays = Math.max(1, Math.round((until.getTime() - startOfDay(now).getTime()) / 86_400_000));
    const perDay = Math.round(prog.remainingMinutes / learnDays / 5) * 5;
    facts.push({ label: "Noch offen", value: formatDuration(Math.round(prog.remainingMinutes)) });
    out.push(
      rules.spread
        ? `Es sind noch ${formatDuration(Math.round(prog.remainingMinutes))} Stoff offen. Orbit verteilt das gleichmäßig auf die ${learnDays} Tage bis dahin, im Schnitt etwa ${formatDuration(Math.max(5, perDay))} am Tag. Liegt ${code} hinter diesem Schnitt, kommt es als Nächstes dran.`
        : `Es sind noch ${formatDuration(Math.round(prog.remainingMinutes))} Stoff offen. Orbit plant so früh wie möglich, damit hinten Luft bleibt.`,
    );
  }
  if (b.kind === "exam_prep" && prog && prog.remainingMinutes >= 30) {
    out.push(`Laut deinen Themen sind ${prog.percent} % vom Stoff durch. Was noch offen ist, holst du in diesen Blöcken mit nach.`);
  }
  if (rep?.status === "rueckstand") {
    const missing = Math.max(0, rep.neededMinutes - rep.plannedMinutes);
    out.push(`Bis zur Klausur fehlen im Plan ${formatDuration(missing)}. Deshalb darf ${code} gerade über das normale Tageslimit.`);
  } else if (rep?.status === "knapp") {
    out.push(`Es wird knapp, deshalb bekommt ${code} gerade etwas mehr Zeit.`);
  }

  // 4. Mehr Blöcke vom selben Fach als sonst?
  const own = listBlocks(db, startOfDay(start), addDays(startOfDay(start), 1)).filter((x) => x.subject_id === b.subject_id);
  if (own.length > rules.maxSameSubjectPerDay) {
    out.push(`An diesem Tag hast du ${own.length} Blöcke ${code}, mehr als die üblichen ${rules.maxSameSubjectPerDay}. Das erlaubt Orbit nur kurz vor der Klausur oder wenn ein Fach hinterher ist.`);
  }

  // 5. Zeitfenster
  if (sr?.only?.length) {
    const ranges = sr.only.map((r) => `${dm(parseYmd(r.from))}–${dm(parseYmd(r.to))}`).join(", ");
    out.push(`${code} plant Orbit nur in diesen Zeiträumen: ${ranges}.`);
  }
  if (!b.pinned) {
    out.push(`Die Uhrzeit ist eine freie Lücke in deinen Lernzeiten, mit ${rules.bufferMinutes} Minuten Abstand zu Terminen. Passt sie dir nicht, zieh den Block im Wochenplan woanders hin.`);
  }
  facts.unshift({ label: "Block", value: `${day === ymd(now) ? "heute" : dm(start)} ${hm(start)}–${hm(new Date(b.end_at))}` });
  return { blockId: b.id, title: b.title, sentences: out, facts };
}

/** Erklärung für einen Arbeitsblock an einem Übungsblatt */
function explainSheetBlock(db: Db, b: NonNullable<ReturnType<typeof getBlock>>, now: Date): BlockWhy {
  const rules = getRules(db);
  const code = listSubjects(db, true).find((s) => s.id === b.subject_id)?.code ?? "Das Fach";
  const start = new Date(b.start_at);
  const day = ymd(start);
  const out: string[] = [];
  const facts: BlockWhy["facts"] = [{ label: "Block", value: `${day === ymd(now) ? "heute" : dm(start)} ${hm(start)}–${hm(new Date(b.end_at))}` }];
  const sheet = b.sheet_id ? getSheet(db, b.sheet_id) : undefined;
  if (b.pinned) out.push(`Diesen Block hast du selbst hierhin gezogen. Orbit lässt ihn beim Neuplanen da liegen.`);
  if (!sheet) {
    out.push(`Das Übungsblatt zu diesem Block gibt es nicht mehr. Beim nächsten Neuplanen verschwindet der Block.`);
    return { blockId: b.id, title: b.title, sentences: out, facts };
  }
  const label = sheetLabel(sheet);
  const due = sheet.due_at ? new Date(sheet.due_at) : null;
  const est = sheetEstimate(sheet, subjectSheetMinutes(db));
  const done = Math.round(sheetCreditMinutes(db, now).get(sheet.id) ?? 0);
  const open = Math.max(0, est.minutes - done);
  if (due) {
    const left = Math.round((startOfDay(due).getTime() - startOfDay(start).getTime()) / 86_400_000);
    const when = sheet.due_all_day ? dm(due) : `${dm(due)} um ${hm(due)} Uhr`;
    facts.push({ label: "Abgabe", value: sheet.due_all_day ? dm(due) : `${dm(due)} ${hm(due)}` });
    out.push(`${code} ${label} ist am ${when} fällig, das ${left <= 0 ? "ist der Tag dieses Blocks" : left === 1 ? "ist einen Tag nach diesem Block" : `sind ${left} Tage nach diesem Block`}. Orbit legt die Arbeit davor, damit du nicht in der Nacht vor der Abgabe sitzt.`);
  }
  facts.push({ label: "Aufwand", value: formatDuration(est.minutes) }, { label: "Noch offen", value: formatDuration(open) });
  out.push(
    est.source === "sheet"
      ? `Der Aufwand von ${formatDuration(est.minutes)} ist deine Schätzung für dieses Blatt.`
      : est.source === "subject"
        ? `Der Aufwand von ${formatDuration(est.minutes)} ist deine Schätzung für Blätter in ${code}. Am Blatt selbst kannst du ihn anpassen.`
        : `Orbit rechnet ohne deine Angabe mit ${formatDuration(SHEET_DEFAULT_MINUTES)} pro Blatt. Trag am Blatt oder im Schein-Ziel von ${code} ein, wie lange du wirklich brauchst.`,
  );
  if (done > 0) out.push(`Davon sind schon ${formatDuration(done)} erledigt oder fest eingeplant.`);
  out.push(
    rules.spread
      ? `Die Blöcke verteilt Orbit auf die Tage bis zum Vortag der Abgabe, frühestens ${SHEET_LEAD_DAYS} Tage vorher (angefangene Blätter ab sofort). Wird die Zeit knapp, rückt es vor anderen Stoff.`
      : `Orbit plant das Blatt so früh wie möglich, frühestens ${SHEET_LEAD_DAYS} Tage vor der Abgabe.`,
  );
  out.push(`Sobald du das Blatt als abgegeben markierst, räumt Orbit die übrigen Blöcke weg.`);
  if (!b.pinned) out.push(`Die Uhrzeit ist eine freie Lücke in deinen Lernzeiten, mit ${rules.bufferMinutes} Minuten Abstand zu Terminen. Passt sie dir nicht, zieh den Block im Wochenplan woanders hin.`);
  return { blockId: b.id, title: b.title, sentences: out, facts, link: { label: `${code} ${label} öffnen`, url: `/blaetter?blatt=${sheet.id}` } };
}

const WD = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];

/**
 * Text zum Kopieren, wenn ein Block komisch wirkt: der Block, die Erklärung, alle Blöcke und Termine
 * des Tages (nur Uhrzeiten, keine Titel) und die Lernregeln. Max kann ihn in den Chat einfügen.
 */
export async function blockReport(db: Db, id: number, now = new Date()): Promise<string | null> {
  const why = explainBlock(db, id, now);
  const b = getBlock(db, id);
  if (!why || !b) return null;
  const start = new Date(b.start_at);
  const from = startOfDay(start);
  const to = addDays(from, 1);
  const codes = new Map(listSubjects(db).map((s) => [s.id, s.code]));
  const rules = getRules(db);
  const { busy, calendarError } = await calendarBusy(db, from, to);
  const span = (a: Date | string, z: Date | string) => `${hm(new Date(a))}–${hm(new Date(z))}`;
  const lines = [
    `Orbit-Lernplan, Block ${b.id}: ${b.title}`,
    `${WD[start.getDay()]} ${dm(start)} ${span(b.start_at, b.end_at)} · Art ${b.kind}${b.pinned ? " · angeheftet" : ""} · Status ${b.status}`,
    "",
    "Erklärung von Orbit:",
    ...why.sentences.map((x) => `- ${x}`),
    "",
    "Blöcke an dem Tag:",
    ...listBlocks(db, from, to).map((x) => `- ${span(x.start_at, x.end_at)} ${codes.get(x.subject_id) ?? "?"} ${x.kind}${x.pinned ? " (angeheftet)" : ""}${x.status !== "planned" ? ` (${x.status})` : ""}`),
    "",
    "Termine an dem Tag (nur Uhrzeiten):",
    ...(busy.length ? busy.map((x) => `- ${span(x.start, x.end)}`) : [calendarError ? `- ${calendarError}` : "- keine"]),
    "",
    `Regeln: Lernzeit ${rules.dayStart}–${rules.dayEnd} (Wochenende ab ${rules.weekendStart}), Block ${rules.blockMinutes} min (mind. ${rules.minBlockMinutes}), Pause ${rules.breakMinutes} min, Puffer ${rules.bufferMinutes} min, ` +
      `höchstens ${rules.maxBlocksPerDay} Blöcke am Tag und ${rules.maxSameSubjectPerDay} pro Fach, gleichmäßig ${rules.spread ? "an" : "aus"}, Mittagspause ${rules.lunchBreak ? "an" : "aus"}, ` +
      `Stoff durch ${rules.learnDoneDays} Tage vorher, Fokuswoche ${rules.focusDays} Tage, Faktor ${rules.effortFactor}, freie Wochentage ${rules.freeWeekdays.map((d) => WD[d]).join(", ") || "keine"}.`,
    `Stand: ${dm(now)} ${hm(now)}`,
  ];
  return lines.join("\n");
}
