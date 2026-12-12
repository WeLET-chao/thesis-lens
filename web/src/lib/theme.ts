import { useCallback, useEffect, useState } from "react";
import { readStored, writeStored } from "./storage";

/** Curated appearances; keep in sync with the token blocks in styles.css and the inline script in index.html. */
export const LIGHT_THEME_IDS = ["snow", "paper", "slate", "sage"] as const;
export const DARK_THEME_IDS = ["ink", "espresso"] as const;
export const THEME_IDS = [...LIGHT_THEME_IDS, ...DARK_THEME_IDS] as const;
export type LightThemeId = (typeof LIGHT_THEME_IDS)[number];
export type DarkThemeId = (typeof DARK_THEME_IDS)[number];
export type ThemeId = (typeof THEME_IDS)[number];
export type ThemePref = "system" | ThemeId;

export interface SystemThemePair {
  light: LightThemeId;
  dark: DarkThemeId;
}

export const DEFAULT_SYSTEM_PAIR: SystemThemePair = { light: "paper", dark: "ink" };

export interface ThemeMeta {
  id: ThemeId;
  name: string;
  en: string;
  scheme: "light" | "dark";
  /** Static preview colours (bg, surface, accent) so every card shows its own palette. */
  swatch: { bg: string; surface: string; accent: string; text: string };
}

export const THEMES: ThemeMeta[] = [
  { id: "snow", name: "雪白画廊", en: "Crisp Gallery White", scheme: "light", swatch: { bg: "#f8f9fb", surface: "#ffffff", accent: "#2651c2", text: "#171b24" } },
  { id: "paper", name: "暖纸墨韵", en: "Warm Paper", scheme: "light", swatch: { bg: "#f4f2ec", surface: "#fffefb", accent: "#2c4a9a", text: "#1d2129" } },
  { id: "slate", name: "冷石晴雾", en: "Nordic Slate", scheme: "light", swatch: { bg: "#edf1f5", surface: "#f7f9fb", accent: "#1f5c7a", text: "#1a2430" } },
  { id: "sage", name: "松纸护眼", en: "Sage Leaf", scheme: "light", swatch: { bg: "#eef3ee", surface: "#f7faf7", accent: "#256847", text: "#1b271e" } },
  { id: "ink", name: "深海暗夜", en: "Midnight Ink", scheme: "dark", swatch: { bg: "#111318", surface: "#191c23", accent: "#8ea8ff", text: "#e7e9ee" } },
  { id: "espresso", name: "暖炭柔暗", en: "Warm Espresso", scheme: "dark", swatch: { bg: "#191714", surface: "#221f1b", accent: "#d9a55b", text: "#e9e4db" } },
];

export const LIGHT_THEMES = THEMES.filter((t): t is ThemeMeta & { id: LightThemeId } => t.scheme === "light");
export const DARK_THEMES = THEMES.filter((t): t is ThemeMeta & { id: DarkThemeId } => t.scheme === "dark");

export const THEME_LABEL: Record<ThemePref, string> = {
  system: "跟随系统",
  ...(Object.fromEntries(THEMES.map((t) => [t.id, t.name])) as Record<ThemeId, string>),
};

const STORAGE_KEY = "thesis-lens:theme";
const PAIR_STORAGE_KEY = "thesis-lens:theme-pair";
export const THEME_COOKIE = "thesis_lens_theme";
export const THEME_PAIR_COOKIE = "thesis_lens_theme_pair";
const COOKIE_MAX_AGE = 31536000;
const DARK_QUERY = "(prefers-color-scheme: dark)";

/** Accept current ids plus legacy "light"/"dark"; anything else is rejected. */
export function normalizeThemePref(raw: unknown): ThemePref | null {
  if (typeof raw !== "string") return null;
  if (raw === "light") return "paper";
  if (raw === "dark") return "ink";
  if (raw === "system") return "system";
  return (THEME_IDS as readonly string[]).includes(raw) ? (raw as ThemeId) : null;
}

export function normalizeSystemPair(raw: unknown): SystemThemePair | null {
  let light: unknown;
  let dark: unknown;
  if (typeof raw === "string") {
    const parts = raw.split(":");
    light = parts[0];
    dark = parts[1];
  } else if (raw && typeof raw === "object") {
    light = (raw as { light?: unknown }).light;
    dark = (raw as { dark?: unknown }).dark;
  } else {
    return null;
  }
  const okLight = (LIGHT_THEME_IDS as readonly string[]).includes(String(light))
    ? (light as LightThemeId)
    : DEFAULT_SYSTEM_PAIR.light;
  const okDark = (DARK_THEME_IDS as readonly string[]).includes(String(dark))
    ? (dark as DarkThemeId)
    : DEFAULT_SYSTEM_PAIR.dark;
  return { light: okLight, dark: okDark };
}

function readCookie(name: string): string | null {
  try {
    for (const part of document.cookie.split(";")) {
      const [k, ...rest] = part.trim().split("=");
      if (k === name) return decodeURIComponent(rest.join("="));
    }
  } catch {
    /* cookies disabled */
  }
  return null;
}

function writeCookie(name: string, value: string): void {
  try {
    const secure = location.protocol === "https:" ? "; Secure" : "";
    document.cookie = `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=${COOKIE_MAX_AGE}; SameSite=Lax${secure}`;
  } catch {
    /* cookies disabled: localStorage mirror still applies */
  }
}

/** Cookie first, then localStorage, then "system". */
export function readThemePref(): ThemePref {
  return normalizeThemePref(readCookie(THEME_COOKIE)) ?? normalizeThemePref(readStored<unknown>(STORAGE_KEY, null)) ?? "system";
}

export function readSystemPair(): SystemThemePair {
  return (
    normalizeSystemPair(readCookie(THEME_PAIR_COOKIE)) ??
    normalizeSystemPair(readStored<unknown>(PAIR_STORAGE_KEY, null)) ??
    DEFAULT_SYSTEM_PAIR
  );
}

function resolveTheme(pref: ThemePref, pair: SystemThemePair, systemIsDark: boolean): ThemeId {
  if (pref !== "system") return pref;
  return systemIsDark ? pair.dark : pair.light;
}

export function useTheme(): [ThemePref, (pref: ThemePref) => void, SystemThemePair, (pair: SystemThemePair) => void] {
  const [pref, setPref] = useState<ThemePref>(readThemePref);
  const [systemPair, setSystemPairState] = useState<SystemThemePair>(readSystemPair);

  useEffect(() => {
    const mq = window.matchMedia(DARK_QUERY);
    const sync = () => {
      document.documentElement.setAttribute("data-theme", resolveTheme(pref, systemPair, mq.matches));
    };
    sync();
    writeCookie(THEME_COOKIE, pref);
    writeStored(STORAGE_KEY, pref);
    if (pref !== "system") return;
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, [pref, systemPair]);

  useEffect(() => {
    const encoded = `${systemPair.light}:${systemPair.dark}`;
    writeCookie(THEME_PAIR_COOKIE, encoded);
    writeStored(PAIR_STORAGE_KEY, encoded);
  }, [systemPair]);

  const choose = useCallback((next: ThemePref) => setPref(next), []);
  const setSystemPair = useCallback((next: SystemThemePair) => setSystemPairState(next), []);
  return [pref, choose, systemPair, setSystemPair];
}
