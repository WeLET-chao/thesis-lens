import { useCallback, useEffect, useState } from "react";
import { readStored, writeStored } from "./storage";

export type ThemePref = "system" | "light" | "dark";

const KEY = "thesis-lens:theme";

function initialPreference(): ThemePref {
  const saved = readStored<unknown>(KEY, null);
  if (saved === "system" || saved === "light" || saved === "dark") return saved;
  try {
    if (localStorage.getItem("thesis-lens-theme") === "light") return "light";
  } catch {
    // The default also works without access to local storage.
  }
  return "dark";
}

export function useTheme(): [ThemePref, () => void] {
  const [pref, setPref] = useState<ThemePref>(initialPreference);
  useEffect(() => {
    const light = window.matchMedia("(prefers-color-scheme: light)");
    const apply = () => {
      const theme = pref === "system" ? (light.matches ? "light" : "dark") : pref;
      document.documentElement.dataset.theme = theme;
      document.querySelector('meta[name="color-scheme"]')?.setAttribute("content", theme);
    };
    apply();
    writeStored(KEY, pref);
    if (pref === "system") {
      light.addEventListener("change", apply);
      return () => light.removeEventListener("change", apply);
    }
  }, [pref]);
  const cycle = useCallback(() => {
    setPref((p) => (p === "system" ? "light" : p === "light" ? "dark" : "system"));
  }, []);
  return [pref, cycle];
}

export const THEME_LABEL: Record<ThemePref, string> = {
  system: "跟随系统",
  light: "浅色",
  dark: "深色",
};
