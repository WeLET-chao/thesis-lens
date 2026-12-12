import { useEffect, useId, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { Icon } from "./Icon";
import { DARK_THEMES, LIGHT_THEMES, THEMES, THEME_LABEL } from "../lib/theme";
import type { SystemThemePair, ThemeMeta, ThemePref } from "../lib/theme";

interface ThemePickerProps {
  pref: ThemePref;
  onChange: (pref: ThemePref) => void;
  systemPair: SystemThemePair;
  onSystemPairChange: (pair: SystemThemePair) => void;
}

function swatchStyle(t: ThemeMeta): CSSProperties {
  return {
    "--sw-bg": t.swatch.bg,
    "--sw-surface": t.swatch.surface,
    "--sw-accent": t.swatch.accent,
    "--sw-text": t.swatch.text,
  } as CSSProperties;
}

/** Topbar appearance trigger plus a light popover: "follow system" (with custom light/dark pairing) and a 2-column grid of curated themes. */
export function ThemePicker({ pref, onChange, systemPair, onSystemPairChange }: ThemePickerProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const panelId = useId();

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey, true);
    panelRef.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus();
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  const current = THEMES.find((t) => t.id === pref);
  const lightMeta = THEMES.find((t) => t.id === systemPair.light) ?? LIGHT_THEMES[1];
  const darkMeta = THEMES.find((t) => t.id === systemPair.dark) ?? DARK_THEMES[0];

  return (
    <div className="theme-picker" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className={`topbar-btn theme-trigger ${open ? "is-open" : ""}`}
        aria-label={`外观：${THEME_LABEL[pref]}`}
        title={`外观：${THEME_LABEL[pref]}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="theme-trigger-icon">
          <Icon name="palette" size={16} />
          <span
            className={`theme-trigger-dot ${current ? "" : "is-system"}`}
            style={
              current
                ? ({ "--sw-accent": current.swatch.accent, "--sw-surface": current.swatch.surface } as CSSProperties)
                : ({ "--sw-light": lightMeta.swatch.bg, "--sw-dark": darkMeta.swatch.bg } as CSSProperties)
            }
            aria-hidden="true"
          />
        </span>
        <span className="topbar-btn-label">外观</span>
      </button>
      {open && (
        <div className="theme-popover" id={panelId} ref={panelRef} role="dialog" aria-label="外观">
          <div className="theme-popover-head">
            <span className="theme-popover-title">外观</span>
            <span className="theme-popover-sub">偏好保存在本浏览器</span>
          </div>
          <div role="radiogroup" aria-label="选择外观" className="theme-choices">
            <div className={`theme-system-wrap ${pref === "system" ? "is-selected" : ""}`}>
              <button
                type="button"
                role="radio"
                aria-checked={pref === "system"}
                className={`theme-system ${pref === "system" ? "is-selected" : ""}`}
                onClick={() => onChange("system")}
              >
                <span className="theme-system-swatch" aria-hidden="true">
                  <span style={swatchStyle(lightMeta)} />
                  <span style={swatchStyle(darkMeta)} />
                </span>
                <span className="theme-card-text">
                  <span className="theme-card-name">跟随系统</span>
                  <span className="theme-card-en">
                    浅色 {lightMeta.name} · 深色 {darkMeta.name}
                  </span>
                </span>
                <span className="theme-check" aria-hidden="true">
                  <Icon name="tick" size={14} />
                </span>
              </button>
              {pref === "system" && (
                <div className="theme-system-pairs" aria-label="跟随系统配色搭配">
                  <div className="theme-pair-row">
                    <span className="theme-pair-label">浅色时</span>
                    <div className="theme-pair-opts" role="group" aria-label="系统浅色时使用的外观">
                      {LIGHT_THEMES.map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          className={`theme-pair-opt ${systemPair.light === t.id ? "is-active" : ""}`}
                          aria-pressed={systemPair.light === t.id}
                          onClick={() => onSystemPairChange({ ...systemPair, light: t.id })}
                        >
                          <span className="theme-pair-dot" style={swatchStyle(t)} aria-hidden="true" />
                          <span>{t.name}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="theme-pair-row">
                    <span className="theme-pair-label">深色时</span>
                    <div className="theme-pair-opts" role="group" aria-label="系统深色时使用的外观">
                      {DARK_THEMES.map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          className={`theme-pair-opt ${systemPair.dark === t.id ? "is-active" : ""}`}
                          aria-pressed={systemPair.dark === t.id}
                          onClick={() => onSystemPairChange({ ...systemPair, dark: t.id })}
                        >
                          <span className="theme-pair-dot" style={swatchStyle(t)} aria-hidden="true" />
                          <span>{t.name}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>
            <div className="theme-grid">
              {THEMES.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  role="radio"
                  aria-checked={pref === t.id}
                  data-theme-id={t.id}
                  className={`theme-card ${pref === t.id ? "is-selected" : ""}`}
                  onClick={() => onChange(t.id)}
                >
                  <span className="theme-swatch" style={swatchStyle(t)} aria-hidden="true">
                    <span className="theme-swatch-sheet">
                      <span className="theme-swatch-line" />
                      <span className="theme-swatch-line is-short" />
                      <span className="theme-swatch-accent" />
                    </span>
                  </span>
                  <span className="theme-card-text">
                    <span className="theme-card-name">{t.name}</span>
                    <span className="theme-card-en">{t.en}</span>
                  </span>
                  <span className="theme-check" aria-hidden="true">
                    <Icon name="tick" size={14} />
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
