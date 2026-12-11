import { useSyncExternalStore, type AnchorHTMLAttributes, type MouseEvent } from "react";

import { DEMO } from "../demo/boot";

const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
window.addEventListener("popstate", emit);

/** In der Beispielansicht liegt die Seite nicht unter „/“: Pfad nur im Speicher führen. */
const mem = { path: "/", search: "", stack: [] as string[] };
const curPath = () => (DEMO ? mem.path : location.pathname);
const curSearch = () => (DEMO ? mem.search : location.search);

export function navigate(to: string, opts: { replace?: boolean } = {}) {
  if (to === curPath() + curSearch()) return;
  if (DEMO) {
    const u = new URL(to, "http://demo");
    if (!opts.replace) mem.stack.push(mem.path + mem.search);
    mem.path = u.pathname;
    mem.search = u.search;
  } else if (opts.replace) history.replaceState(null, "", to);
  else history.pushState(null, "", to);
  emit();
  window.scrollTo(0, 0);
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useLocation() {
  const path = useSyncExternalStore(subscribe, curPath);
  const search = useSyncExternalStore(subscribe, curSearch);
  return { path, query: new URLSearchParams(search) };
}

export function Link({ to, onClick, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { to: string }) {
  return (
    <a
      href={to}
      onClick={(e: MouseEvent<HTMLAnchorElement>) => {
        onClick?.(e);
        if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        navigate(to);
      }}
      {...rest}
    />
  );
}

export function back(fallback = "/") {
  if (DEMO) {
    const prev = mem.stack.pop() ?? fallback;
    const u = new URL(prev, "http://demo");
    mem.path = u.pathname;
    mem.search = u.search;
    emit();
    window.scrollTo(0, 0);
    return;
  }
  if (history.length > 1) history.back();
  else navigate(fallback, { replace: true });
}

/** Zur Startseite und alles neu laden (in der Beispielansicht ohne Seitenwechsel). */
export function hardHome() {
  if (DEMO) navigate("/", { replace: true });
  else location.href = "/";
}
