import { useEffect, useState } from "react";

export type ActiveView =
  | "overview"
  | "selfcheck"
  | "reader"
  | "figures"
  | "tables"
  | "analytics"
  | "citations"
  | "graph";

export const VIEW_IDS: ActiveView[] = [
  "overview",
  "selfcheck",
  "reader",
  "figures",
  "tables",
  "analytics",
  "citations",
  "graph",
];

export interface Route {
  view: ActiveView;
  params: Record<string, string>;
}

export function parseHash(hash: string): Route {
  const raw = hash.replace(/^#\/?/, "");
  const [path, query = ""] = raw.split("?");
  const view = (VIEW_IDS as string[]).includes(path) ? (path as ActiveView) : "overview";
  const params: Record<string, string> = {};
  new URLSearchParams(query).forEach((value, key) => {
    params[key] = value;
  });
  return { view, params };
}

export function routeHref(view: ActiveView, params: Record<string, string | number | undefined> = {}): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") search.set(key, String(value));
  }
  const qs = search.toString();
  return `#/${view}${qs ? `?${qs}` : ""}`;
}

export function navigate(view: ActiveView, params: Record<string, string | number | undefined> = {}): void {
  const href = routeHref(view, params);
  if (window.location.hash === href) {
    // Re-dispatch so focus targets (e.g. same paragraph) can be re-applied.
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    return;
  }
  window.location.hash = href;
}

export function useRoute(): Route {
  const [route, setRoute] = useState<Route>(() => parseHash(window.location.hash));
  useEffect(() => {
    const onChange = () => {
      if (window.location.hash === "#main") return;
      setRoute(parseHash(window.location.hash));
    };
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  return route;
}

/** Reader deep link for a file:line location. */
export function readerHref(file: string, line?: number): string {
  return routeHref("reader", { file, line });
}

/** Drop one-shot params (e.g. ?focus=) without adding a history entry. */
export function clearRouteParams(view: ActiveView): void {
  const href = routeHref(view);
  if (window.location.hash === href) return;
  window.history.replaceState(null, "", href);
  window.dispatchEvent(new HashChangeEvent("hashchange"));
}
