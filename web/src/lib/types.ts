// Spiegel der Server-Antworten (vereinfacht)

export interface Subject {
  id: number;
  code: string;
  name: string;
  color: string;
  ects: number | null;
  ilias_match: string | null;
  archived: number;
  position: number;
  /** "exam" = Fach mit Klausur, "project" = Projektfach mit Fristen (z. B. PSE) */
  kind?: "exam" | "project";
  /** Beginn der letzten Klausur (aus /subjects) */
  lastExamAt?: string | null;
  /** Alle Klausuren des Fachs sind geschrieben */
  examsOver?: boolean;
}

export interface Milestone {
  id: number;
  subject_id: number;
  title: string;
  /** YYYY-MM-DD, null = Datum noch offen */
  due_date: string | null;
  note: string | null;
  done_at: string | null;
  created_at: string;
}

export interface ProjectView {
  start: string;
  end: string | null;
  ects: number | null;
  budgetMinutes: number | null;
  trackedMinutes: number;
  priorMinutes: number;
  totalMinutes: number;
  expectedMinutes: number | null;
  pace: "ahead" | "ok" | "behind" | null;
  remainingMinutes: number | null;
  weeksLeft: number | null;
  perWeekNeededMinutes: number | null;
  recentPerWeekMinutes: number;
  weeks: { week: string; minutes: number }[];
  byActivity: { activity: string; minutes: number }[];
  milestones: Milestone[];
  next: Milestone | null;
  weeklyMinutes?: number;
  weeklySet?: boolean;
}

export interface Exam {
  id: number;
  subject_id: number;
  title: string;
  starts_at: string;
  duration_min: number;
  location: string | null;
  review_days: number;
  effort_hours: number | null;
  notes: string | null;
  register_by: string | null;
  withdraw_by: string | null;
  registered: number;
  code: string;
  color: string;
  subject_name: string;
}

export interface ExamReport {
  examId: number;
  subjectId: number;
  label: string;
  neededMinutes: number;
  plannedMinutes: number;
  prepMinutes: number;
  status: "ok" | "knapp" | "rueckstand";
  learnDeadline: string;
}

export interface SubjectOverview extends Subject {
  progress: { total: number; done: number; minutes_total: number; minutes_done: number };
  nextExam: Exam | null;
  semesterMinutes: number;
  weekMinutes?: number;
  planStatus: ExamReport | null;
  cards?: { due: number; fresh: number; total: number; mature: number; resting: boolean } | null;
  practice?: PracticeSummary | null;
  nextMilestone?: Milestone | null;
}

export interface PracticeExam {
  id: number;
  subject_id: number;
  title: string;
  done_at: string;
  points: number | null;
  max_points: number | null;
  minutes: number | null;
  notes: string | null;
  block_id: number | null;
  pct: number | null;
}

/** PDF im ILIAS-Ordner, das nach Altklausur aussieht */
export interface PracticeFile {
  id: number;
  title: string;
  name: string;
  relPath: string;
  solutionId: number | null;
  done: boolean;
}

export interface PracticeSummary {
  subjectId: number;
  count: number;
  scored: number;
  avgPct: number | null;
  lastPct: number | null;
  bestPct: number | null;
  trend: number | null;
  lastAt: string | null;
}

export interface Topic {
  id: number;
  subject_id: number;
  title: string;
  est_minutes: number;
  done_at: string | null;
  position: number;
  source: string;
}

export type BlockStatus = "planned" | "done" | "partial" | "missed" | "skipped" | "cancelled";

export interface StudyBlock {
  id: number;
  subject_id: number;
  topic_id: number | null;
  kind: string;
  title: string;
  start_at: string;
  end_at: string;
  status: BlockStatus;
  gcal_event_id?: string | null;
  /** Bei Übungsblatt-Blöcken: das Blatt, an dem gearbeitet wird */
  sheet_id?: number | null;
  /** 1 = von Hand verschoben, bleibt beim Neuplanen liegen */
  pinned?: number;
  /** Bei „teilweise“: so viele Minuten wirklich gelernt */
  done_minutes?: number | null;
}

export interface Task {
  id: number;
  title: string;
  notes: string | null;
  subject_id: number | null;
  due_at: string | null;
  all_day: number;
  done_at: string | null;
  recurrence: "daily" | "weekly" | "biweekly" | null;
  priority: number;
  bucket: "ueberfaellig" | "heute" | "morgen" | "woche" | "spaeter" | "ohne" | "erledigt";
  notion_id?: string | null;
}

export interface TimeEntry {
  id: number;
  subject_id: number | null;
  activity: string;
  topic_id: number | null;
  task_id: number | null;
  block_id: number | null;
  start_at: string;
  end_at: string | null;
  note: string | null;
  source: string;
  pomodoro: number;
  /** Nur beim Stoppen: so lange lief ein vergessener Timer wirklich, bevor Orbit ihn gekürzt hat */
  ranMinutes?: number;
}

export interface TimeStats {
  range: { from: string; to: string };
  totalMinutes: number;
  /** gleicher Abschnitt davor (Woche: Vorwoche bis zur gleichen Uhrzeit); null im Semester */
  previousMinutes?: number | null;
  sessions: number;
  avgSessionMinutes: number;
  longestSessionMinutes: number;
  bySubject: { subjectId: number | null; code: string; color: string; minutes: number; ects: number | null; minutesPerEcts: number | null }[];
  byActivity: { activity: string; minutes: number; bySubject: Record<string, number> }[];
  byDay: { day: string; minutes: number; bySubject: Record<string, number> }[];
  byWeek: { week: string; minutes: number; bySubject: Record<string, number> }[];
  heatmap: number[][];
  planVsActual: { subjectId: number; code: string; plannedMinutes: number; actualMinutes: number }[];
  streakDays: number;
  semester: { start: string; bySubject: { code: string; minutes: number; ects: number | null; hoursPerEcts: number | null }[] };
  goals: { subjectId: number; code: string; goalMinutes: number; weekMinutes: number }[];
}

export interface Forecast {
  examId: number;
  code: string;
  color: string;
  daysLeft: number;
  /** Ø pro Tag in den letzten 14 Tagen, ohne Vorlesungen */
  avgDailyMinutes: number;
  projectedMinutes: number;
  /** offener Stoff laut Themenliste, erledigte Blöcke anteilig abgezogen */
  remainingMinutes: number;
  neededDailyMinutes: number;
  status: "ok" | "knapp" | "zu_wenig" | "fertig";
}

export interface MensaMeal {
  title: string;
  extra?: string;
  additives: string[];
  prices: { student: number | null; guest: number | null; staff: number | null; pupil: number | null };
  tags: string[];
}
export interface ScoredMeal extends MensaMeal {
  line: string;
  score: number;
  favorite: boolean;
  isMain: boolean;
}
export interface MensaLine {
  name: string;
  info?: string;
  meals: MensaMeal[];
  closed?: boolean;
}
export interface MensaDay {
  date: string;
  lines: MensaLine[];
  filtered: MensaDay;
  recommendation: ScoredMeal | null;
  note?: string | null;
  favorites: string[];
  /** An diesem Wochentag ist man an der Uni (sonst kein Tipp) */
  uniDay?: boolean;
}
export interface MensaPrefs {
  favorites: string[];
  hiddenLines: string[];
  avoidTags: string[];
  /** 0 = Sonntag … 6 = Samstag */
  uniDays?: number[];
}
export interface MensaResponse {
  canteen: string;
  canteenName: string;
  prefs: MensaPrefs;
  days: MensaDay[];
  /** Eingetragenes Essen der letzten Tage */
  eaten: EatenMeal[];
  fetchedAt: string | null;
  error?: string;
}

export interface EatenMeal {
  id: number;
  date: string;
  title: string;
  line: string | null;
}

export interface WeatherSummary {
  line: string;
  advice: string[];
  icon: string;
  temp: number;
  max: number;
  min: number;
  rain: { from: number; to: number }[];
}
export interface WeatherResponse {
  weather: {
    current: { time: string; temp: number; code: number; precip: number; wind: number; isDay: boolean };
    hourly: { time: string; temp: number; precipProb: number; precip: number; code: number }[];
    daily: { date: string; max: number; min: number; precipSum: number; precipProbMax: number; code: number; sunrise: string; sunset: string }[];
  } | null;
  fetchedAt: string | null;
  error?: string;
  location: string;
  summary: WeatherSummary | null;
  currentText: { text: string; icon: string } | null;
}

export interface BriefingEvent {
  title: string;
  start: string;
  end: string;
  allDay: boolean;
  location?: string;
  calendar?: string;
}
export type BriefingBlock = Pick<StudyBlock, "id" | "title" | "start_at" | "end_at" | "status" | "kind" | "subject_id"> & { code: string; color: string };

export interface Briefing {
  kind: "morning" | "evening";
  date: string;
  dateLabel: string;
  generatedAt: string;
  greeting: string;
  summary: string;
  weather: WeatherSummary | null;
  events: BriefingEvent[];
  blocks: BriefingBlock[];
  tasks: { id: number; title: string; due_at: string | null; all_day: number; bucket: string; code?: string }[];
  mensa: {
    recommendation: ScoredMeal | null;
    alternatives: ScoredMeal[];
    open: boolean;
    closed?: "weekend" | "noplan" | "away";
    next?: { date: string; title: string; line: string } | null;
    note?: string;
  } | null;
  exams: { id: number; title: string; code: string; color: string; startsAt: string; daysLeft: number; location?: string | null; notes?: string | null }[];
  /** Projekt-Fristen in den nächsten 14 Tagen (fehlt in älteren Briefings) */
  milestones?: { id: number; title: string; code: string; color: string; date: string; daysLeft: number }[];
  ilias: { count: number; files: { id: number; name: string; course: string }[] };
  cards?: { due: number; fresh: number };
  time: { todayMinutes: number; yesterdayMinutes: number; streak: number; bySubjectToday: { code: string; minutes: number }[] };
  tomorrow?: { events: BriefingEvent[]; blocks: BriefingBlock[]; mensa: Briefing["mensa"]; weather?: WeatherSummary | null };
  /** Letzte Klausur eines Fachs in den letzten 3 Tagen geschrieben */
  examsDone?: { id: number; subjectId?: number; code: string; title: string; color: string; startsAt: string; openTasks: { id: number; title: string }[] }[];
  /** Heute freigenommen: keine Lernblöcke */
  dayOff?: boolean;
  dayOffReason?: string;
  /** Fächer, für die nicht mehr aller Stoff vor die Klausur passt */
  behind?: { subjectId: number; code: string; missingMinutes: number }[];
  noPlan?: boolean;
  away?: { since: string; days: number; missed: number; tight: { code: string; status: "knapp" | "rueckstand" }[] };
  /** Nur abends: Uhrzeit des Nachtlaufs, null wenn automatisches Neuplanen aus ist */
  replanAt?: string | null;
  lectureFree?: { until: string; label?: string };
  hints?: { id: string; icon: "umbrella" | "frost" | "cold" | "heat" | "alarm" | "mensa" | "exam" | "task" | "free"; text: string; prio: number }[];
  /** Briefing als Text im Assistenten-Ton, Satz für Satz (fehlt in älteren Briefings) */
  story?: string[];
  /** Hinweise, die schon im Text stehen */
  storyHintIds?: string[];
  recap?: BriefingRecap;
  progress?: ExamProgress[];
  focus?: { kind: "exam" | "task" | "milestone" | "practice" | "block" | "cards"; text: string; url: string; color?: string } | null;
  wake?: WakeTip | null;
  week?: WeekPreview | null;
  specials?: { id: string; text: string; tone: "party" | "milestone" | "info" }[];
  sun?: { rise: string; set: string } | null;
  warnings: string[];
}

export interface BriefingRecap {
  day: "gestern" | "heute";
  date: string;
  minutes: number;
  avgMinutes: number;
  blocks: { done: number; partial: number; open: number; total: number };
  streak: number;
  bestStreak: number;
  bySubject: { code: string; color: string; minutes: number }[];
}

export interface ExamProgress {
  examId: number;
  subjectId: number;
  code: string;
  color: string;
  startsAt: string;
  daysLeft: number;
  percent: number;
  totalMinutes: number;
  remainingMinutes: number;
  status: "fertig" | "im_plan" | "hinterher" | "ohne_themen";
  behindMinutes?: number;
  learnDoneBy?: string;
}

export interface WakeTip {
  wake?: string;
  bed?: string;
  leave?: string;
  first: { title: string; at: string; out: boolean };
  late: boolean;
}

export interface WeekPreview {
  label: "Diese Woche" | "Nächste Woche";
  from: string;
  to: string;
  blocks: number;
  minutes: number;
  bySubject: { code: string; color: string; minutes: number }[];
  deadlines: { title: string; date: string; code?: string }[];
  exams: { code: string; color: string; startsAt: string }[];
  daysOff: number;
}

export interface BriefingPrefs {
  commuteMin: number;
  readyMin: number;
  sleepHours: number;
  birthday: string | null;
  leaveReminderMin?: number | null;
  rainAlerts?: boolean;
  bedReminder?: boolean;
  frostEvening?: boolean;
  frostScrapeMin?: number;
}

export interface PlanResult {
  blocks: { subjectId: number; topicId: number | null; kind: string; title: string; start: string; end: string }[];
  exams: ExamReport[];
  unplaced: { topicId: number | null; subjectId: number; title: string; minutes: number }[];
  capacityMinutes: number;
  calendarError?: string;
  diff?: PlanDiff;
  hasPlan?: boolean;
}

export interface PlanDiffBlock {
  subjectId: number;
  title: string;
  start: string;
  end: string;
}

export interface PlanDiff {
  added: PlanDiffBlock[];
  removed: PlanDiffBlock[];
  moved: { subjectId: number; title: string; from: { start: string; end: string }; to: { start: string; end: string } }[];
  kept: number;
}

export interface PlannerRules {
  dayStart: string;
  dayEnd: string;
  weekendStart: string;
  blockMinutes: number;
  minBlockMinutes: number;
  breakMinutes: number;
  maxBlocksPerDay: number;
  maxSameSubjectPerDay: number;
  freeWeekdays: number[];
  bufferMinutes: number;
  reviewBlocksPerDay: number;
  spacedReview: boolean;
  examPhaseDays: number;
  examPhaseMaxBlocksPerDay: number;
  restOnExamDay: boolean;
  practiceDays: number;
  /** Gleichmäßig verteilen (Standard) statt so früh wie möglich */
  spread?: boolean;
  /** Mittags 45 Minuten zwischen 11:30 und 14 Uhr freihalten */
  lunchBreak?: boolean;
  learnDoneDays: number;
  focusDays: number;
  effortFactor: number;
  subjectRules?: Record<string, { only: { from: string; to: string }[]; skip: { from: string; to: string }[]; reviewOnly: boolean }>;
}

export interface NotifySettings {
  morningTime: string | null;
  weekendMorningTime: string | null;
  eveningTime: string | null;
  blockReminderMin: number | null;
  taskReminders: boolean;
  timerNagHours: number | null;
  mensaReminderTime: string | null;
  weeklyReviewTime: string | null;
  smartHints?: boolean;
  mensaFavoriteTime?: string | null;
}

export interface Settings {
  name: string;
  notify: NotifySettings;
  quiet: { start: string; end: string } | null;
  semesterStart: string | null;
  hideTitles: string[];
  iliasDir: string | null;
  iliasLastScan: { at: string; scanned: number; added: number } | null;
  publicUrl: string;
  lastPush: { at: string; title: string } | null;
}

export interface IliasFile {
  id: number;
  rel_path: string;
  course: string;
  name: string;
  size: number;
  mtime: string;
  first_seen: string;
  read_at: string | null;
  subject_id: number | null;
  notion_url?: string | null;
  kind: IliasKind | null;
}

export type IliasKind = "slides" | "script" | "sheet" | "sheet_solution" | "exam" | "exam_solution" | "tutorial" | "link" | "other";

/** Stand des PFERD-Containers (GET /ilias/status) */
export interface PferdStatus {
  available: boolean;
  state: "unbekannt" | "wartet" | "laeuft" | "fehler" | "pausiert" | "haengt" | "ohne-config";
  ok: boolean | null;
  startedAt: string | null;
  finishedAt: string | null;
  nextRunAt: string | null;
  intervalMinutes: number | null;
  trigger: "zeitplan" | "manuell" | "start" | null;
  added: number;
  changed: number;
  deleted: number;
  addedFiles: string[];
  problem: { code: string; title: string; hint: string } | null;
  tail: string[];
  runRequested: boolean;
  textBacklog: number;
}

export interface CalendarEvent {
  id: string;
  calendarId: string;
  calendarName?: string;
  title: string;
  start: string;
  end: string;
  allDay: boolean;
  location?: string;
  color?: string;
}

// ---------- Notion ----------

export interface NotionProp {
  name: string;
  type: string;
  options?: string[];
  groups?: { name: string; options: string[] }[];
}

export interface NotionSource {
  id: string;
  title: string;
  url?: string;
  properties: NotionProp[];
}

export interface NotesMapping {
  sourceId: string;
  sourceName: string;
  title: string;
  subject: string | null;
  kind: string | null;
  date: string | null;
  summaryKind: string | null;
  template: { id: string; name: string } | null;
  defaults: Record<string, string>;
  props: NotionProp[];
}

export interface TasksMapping {
  sourceId: string;
  sourceName: string;
  title: string;
  done: string;
  doneType: "checkbox" | "status";
  doneOptions: string[];
  doneOption: string | null;
  openOption: string | null;
  due: string | null;
  subject: string | null;
  pushNew: boolean;
  props: NotionProp[];
}

export interface NotionStatus {
  configured: boolean;
  bot: { name: string; workspace: string | null } | null;
  error: string | null;
  notes: NotesMapping | null;
  tasks: TasksMapping | null;
  noteCount: number;
  linkedTasks: number;
  lastSync: { at: string; notes: number; tasks: { imported: number; updated: number; completed: number } | null; error?: string } | null;
  lastError: { at: string; message: string } | null;
}

export interface NotionNote {
  id: string;
  title: string;
  url: string;
  subject_id: number | null;
  kind: string | null;
  date: string | null;
  edited_at: string;
}

export interface TopicSuggestion {
  title: string;
  source: "ilias" | "notion";
  file?: string;
  url?: string;
  note?: string;
}

export interface FlashCard {
  id: number;
  subject_id: number;
  topic_id: number | null;
  front: string;
  back: string;
  source: string;
  ease: number;
  interval_days: number;
  reps: number;
  lapses: number;
  due_at: string;
  last_reviewed: string | null;
  suspended: number;
  created_at: string;
}

export type CardRating = 1 | 2 | 3 | 4;
export type QueueCard = FlashCard & { previews: Record<CardRating, string> };

export interface CardSummary {
  due: number;
  fresh: number;
  room?: number;
  reviewedToday: number;
  total: number;
  newPerDay: number;
  bySubject: { subjectId: number; code: string; color: string; due: number; fresh: number; total: number; mature: number; resting?: boolean }[];
}

export interface SubjectTemplate {
  note: string;
  topics: { title: string; minutes: number; exists: boolean }[];
  cards: { front: string; back: string; exists: boolean }[];
  topicsText: string;
  cardsText: string;
}

export type ModuleStatus = "passed" | "planned" | "failed";

export interface StudyModule {
  id: number;
  semester: string;
  title: string;
  ects: number;
  grade: number | null;
  status: ModuleStatus;
  counts: boolean;
  subject_id: number | null;
  note: string | null;
  created_at: string;
}

export interface StudiesSummary {
  current: string;
  targetEcts: number;
  passedEcts: number;
  plannedEcts: number;
  average: number | null;
  averageTruncated: number | null;
  gradedEcts: number;
  failed: number;
  semesters: { semester: string; passedEcts: number; plannedEcts: number; average: number | null; modules: number }[];
  pace: { semesters: number; ectsPerSemester: number; semestersLeft: number | null } | null;
  missing: { id: number; code: string; name: string; ects: number }[];
  semesterOptions: string[];
}
