import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import { api, flushOutbox, refreshAll } from "./lib/api";
import { readOutbox } from "./lib/outbox";
import { clearApiCache } from "./lib/useApi";
import { useLocation } from "./lib/router";
import { StoreProvider } from "./lib/store";
import { Shell } from "./components/Shell";
import { Spinner, Toaster } from "./components/ui";
import { BusyBar, BusyButton } from "./components/Busy";
import { PageSkeleton } from "./components/Skeleton";
import { OUTBOX_KEY } from "./lib/busy";
import { Login } from "./pages/Login";
import { Today } from "./pages/Today";
import { Tasks } from "./pages/Tasks";
import { Palette } from "./components/Palette";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { PracticeSheetHost } from "./components/PracticeSheet";
import { BlockDoneSheetHost } from "./components/BlockDoneSheet";
import { LongTimerSheetHost } from "./components/LongTimerSheet";

// Seiten werden erst beim Öffnen geladen (die App startet schneller); offline liegen sie im Cache.
const Learn = lazy(() => import("./pages/Learn").then((m) => ({ default: m.Learn })));
const SubjectDetail = lazy(() => import("./pages/SubjectDetail").then((m) => ({ default: m.SubjectDetail })));
const Time = lazy(() => import("./pages/Time").then((m) => ({ default: m.Time })));
const Mensa = lazy(() => import("./pages/Mensa").then((m) => ({ default: m.Mensa })));
const More = lazy(() => import("./pages/More").then((m) => ({ default: m.More })));
const Connections = lazy(() => import("./pages/settings/Connections").then((m) => ({ default: m.Connections })));
const Notifications = lazy(() => import("./pages/settings/Notifications").then((m) => ({ default: m.Notifications })));
const SubjectsSettings = lazy(() => import("./pages/settings/SubjectsSettings").then((m) => ({ default: m.SubjectsSettings })));
const PlannerRulesPage = lazy(() => import("./pages/settings/PlannerRules").then((m) => ({ default: m.PlannerRulesPage })));
const MensaSettings = lazy(() => import("./pages/settings/MensaSettings").then((m) => ({ default: m.MensaSettings })));
const Shortcuts = lazy(() => import("./pages/settings/Shortcuts").then((m) => ({ default: m.Shortcuts })));
const Ilias = lazy(() => import("./pages/settings/Ilias").then((m) => ({ default: m.Ilias })));
const Cas = lazy(() => import("./pages/settings/Cas").then((m) => ({ default: m.Cas })));
const Briefings = lazy(() => import("./pages/settings/Briefings").then((m) => ({ default: m.Briefings })));
const Everyday = lazy(() => import("./pages/Everyday").then((m) => ({ default: m.Everyday })));
const Library = lazy(() => import("./pages/Library").then((m) => ({ default: m.Library })));
const BriefingPage = lazy(() => import("./pages/BriefingPage").then((m) => ({ default: m.BriefingPage })));
const WeatherPage = lazy(() => import("./pages/settings/WeatherPage").then((m) => ({ default: m.WeatherPage })));
const VoicePage = lazy(() => import("./pages/settings/Voice").then((m) => ({ default: m.VoicePage })));
const AiSettings = lazy(() => import("./pages/settings/AiSettings").then((m) => ({ default: m.AiSettings })));
const NotionSettings = lazy(() => import("./pages/settings/NotionSettings").then((m) => ({ default: m.NotionSettings })));
const ProfilePage = lazy(() => import("./pages/settings/Profile").then((m) => ({ default: m.ProfilePage })));
const AccountsPage = lazy(() => import("./pages/settings/Accounts").then((m) => ({ default: m.AccountsPage })));
const Studies = lazy(() => import("./pages/Studies").then((m) => ({ default: m.Studies })));
const Review = lazy(() => import("./pages/Review").then((m) => ({ default: m.Review })));
const BackupPage = lazy(() => import("./pages/settings/Backup").then((m) => ({ default: m.BackupPage })));
const SetupPage = lazy(() => import("./pages/settings/Setup").then((m) => ({ default: m.SetupPage })));
const Sheets = lazy(() => import("./pages/Sheets").then((m) => ({ default: m.Sheets })));
const Friends = lazy(() => import("./pages/Friends").then((m) => ({ default: m.Friends })));
const CardsHome = lazy(() => import("./pages/Cards").then((m) => ({ default: m.CardsHome })));
const CardsManage = lazy(() => import("./pages/Cards").then((m) => ({ default: m.CardsManage })));
const CardsStudy = lazy(() => import("./pages/Cards").then((m) => ({ default: m.CardsStudy })));

interface AuthState {
  authenticated: boolean;
  passwordConfigured: boolean;
  name: string;
  /** Zahl der Freundeskonten (Login fragt dann nach dem Namen) */
  accounts?: number;
  owner?: boolean;
}

const routes: [RegExp, (m: RegExpMatchArray) => ReactNode][] = [
  [/^\/$/, () => <Today />],
  [/^\/lernen$/, () => <Learn />],
  [/^\/lernen\/plan$/, () => <Learn tab="woche" />],
  [/^\/lernen\/fach\/(\d+)$/, (m) => <SubjectDetail id={Number(m[1])} />],
  [/^\/zeit$/, () => <Time />],
  [/^\/aufgaben$/, () => <Tasks />],
  [/^\/mensa$/, () => <Mensa />],
  [/^\/mehr$/, () => <More />],
  [/^\/mehr\/verbindungen$/, () => <Connections />],
  [/^\/mehr\/benachrichtigungen$/, () => <Notifications />],
  [/^\/mehr\/faecher$/, () => <SubjectsSettings />],
  [/^\/mehr\/lernregeln$/, () => <PlannerRulesPage />],
  [/^\/mehr\/mensa$/, () => <MensaSettings />],
  [/^\/mehr\/kurzbefehle$/, () => <Shortcuts />],
  [/^\/mehr\/ilias$/, () => <Ilias />],
  [/^\/mehr\/campus$/, () => <Cas />],
  [/^\/mehr\/briefings$/, () => <Briefings />],
  [/^\/mehr\/briefings\/(\d+)$/, (m) => <BriefingPage key={m[1]} id={Number(m[1])} />],
  [/^\/briefing$/, () => <BriefingPage />],
  [/^\/briefing\/archiv$/, () => <Briefings />],
  [/^\/bib$/, () => <Library />],
  [/^\/alltag$/, () => <Everyday />],
  [/^\/freunde$/, () => <Friends />],
  [/^\/blaetter$/, () => <Sheets />],
  [/^\/briefing\/(\d+)$/, (m) => <BriefingPage key={m[1]} id={Number(m[1])} />],
  [/^\/mehr\/wetter$/, () => <WeatherPage />],
  [/^\/mehr\/notion$/, () => <NotionSettings />],
  [/^\/mehr\/ki$/, () => <AiSettings />],
  [/^\/mehr\/stimme$/, () => <VoicePage />],
  [/^\/mehr\/einrichtung$/, () => <SetupPage />],
  [/^\/mehr\/sicherung$/, () => <BackupPage />],
  [/^\/mehr\/studium$/, () => <Studies />],
  [/^\/mehr\/konten$/, () => <AccountsPage />],
  [/^\/mehr\/profil$/, () => <ProfilePage />],
  [/^\/rueckblick$/, () => <Review />],
  [/^\/karten$/, () => <CardsHome />],
  [/^\/karten\/lernen$/, () => <StudyRoute />],
  [/^\/karten\/fach\/(\d+)$/, (m) => <CardsManage subjectId={Number(m[1])} />],
];

function StudyRoute() {
  const { query } = useLocation();
  const fach = Number(query.get("fach")) || undefined;
  return <CardsStudy key={fach ?? 0} subjectId={fach} />;
}

function Router() {
  const { path } = useLocation();
  let page: ReactNode = <Today />;
  for (const [re, render] of routes) {
    const m = path.match(re);
    if (m) {
      page = render(m);
      break;
    }
  }
  return (
    <ErrorBoundary key={path}>
      <Suspense fallback={<PageSkeleton />}>{page}</Suspense>
    </ErrorBoundary>
  );
}

export function App() {
  // Schneller Start: wer schon angemeldet war, sieht sofort die App (mit dem letzten Stand),
  // die Anmeldung wird im Hintergrund geprüft
  const [auth, setAuth] = useState<AuthState | null>(() =>
    localStorage.getItem("orbit.authed") === "1" ? { authenticated: true, passwordConfigured: true, name: localStorage.getItem("orbit.name") ?? "" } : null,
  );
  const [offline, setOffline] = useState(false);

  const check = () =>
    api<AuthState>("/auth/status").then(
      (a) => {
        setAuth(a);
        setOffline(false);
        localStorage.setItem("orbit.authed", a.authenticated ? "1" : "0");
        if (a.authenticated) localStorage.setItem("orbit.owner", a.owner === false ? "0" : "1");
        return true;
      },
      () => {
        // Offline: mit dem letzten Stand weiterarbeiten
        setOffline(true);
        setAuth((cur) => cur ?? { authenticated: true, passwordConfigured: true, name: localStorage.getItem("orbit.name") ?? "" });
        return false;
      },
    );

  useEffect(() => {
    void check();
    const h = () => {
      localStorage.setItem("orbit.authed", "0");
      clearApiCache();
      setAuth((a) => (a ? { ...a, authenticated: false } : a));
    };
    window.addEventListener("orbit:unauthorized", h);
    const on = () => {
      setOffline(false);
      void flushOutbox();
    };
    const off = () => setOffline(true);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("orbit:unauthorized", h);
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, []);

  // Solange Orbit nicht erreichbar ist: alle 15 s und beim Öffnen der App nachsehen, ob der Pi wieder da ist
  useEffect(() => {
    if (!offline) return;
    const retry = () => {
      if (document.visibilityState !== "visible") return;
      void check().then(async (back) => {
        if (!back) return;
        await flushOutbox();
        refreshAll(); // wieder da: alles frisch laden statt des gespeicherten Stands
      });
    };
    const t = setInterval(retry, 15_000);
    document.addEventListener("visibilitychange", retry);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", retry);
    };
  }, [offline]);

  // Gemerkte Aktionen senden: beim Start, wenn das Netz zurückkommt, beim Öffnen der App und alle 30 s
  const [pending, setPending] = useState(() => readOutbox().length);
  useEffect(() => {
    if (!auth?.authenticated) return;
    const count = () => setPending(readOutbox().length);
    const tryFlush = () => {
      if (readOutbox().length) void flushOutbox().then(count);
    };
    tryFlush();
    const vis = () => document.visibilityState === "visible" && tryFlush();
    const t = setInterval(tryFlush, 30_000);
    window.addEventListener("orbit:outbox", count);
    document.addEventListener("visibilitychange", vis);
    return () => {
      clearInterval(t);
      window.removeEventListener("orbit:outbox", count);
      document.removeEventListener("visibilitychange", vis);
    };
  }, [auth?.authenticated]);

  useEffect(() => {
    if (auth?.name) localStorage.setItem("orbit.name", auth.name);
  }, [auth?.name]);

  if (!auth) return <Spinner />;
  if (!auth.authenticated) return <Login passwordConfigured={auth.passwordConfigured} askName={(auth.accounts ?? 0) > 0} onDone={() => void check()} />;
  return (
    <StoreProvider name={auth.name}>
      <Shell>
        {(offline || pending > 0) && (
          <div className="warn-box hstack between" role="status" style={{ marginBottom: 12, flexWrap: "nowrap" }}>
            <span>
              {offline
                ? navigator.onLine
                  ? "Orbit ist gerade nicht erreichbar (läuft der Server?). Du siehst den letzten gespeicherten Stand."
                  : "Offline: du siehst den letzten gespeicherten Stand."
                : "Orbit ist gerade nicht erreichbar."}
              {pending > 0 && ` ${pending === 1 ? "Eine gemerkte Aktion wird" : `${pending} gemerkte Aktionen werden`} gesendet, sobald es wieder geht.`}
            </span>
            {pending > 0 && !offline && (
              <BusyButton className="btn small" style={{ flex: "none" }} op={OUTBOX_KEY} busyText="Sende …" onClick={() => void flushOutbox().then(() => setPending(readOutbox().length))}>
                Senden
              </BusyButton>
            )}
          </div>
        )}
        <Router />
      </Shell>
      <Palette />
      <PracticeSheetHost />
      <BlockDoneSheetHost />
      <LongTimerSheetHost />
      <BusyBar />
      <Toaster />
    </StoreProvider>
  );
}
