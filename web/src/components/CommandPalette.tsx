import { useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "./Icon";
import type { IconName } from "./Icon";

export interface PaletteItem {
  id: string;
  group: string;
  title: string;
  subtitle?: string;
  keywords?: string;
  icon: IconName;
  href?: string;
  run?: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  items: PaletteItem[];
  onClose: () => void;
}

function score(item: PaletteItem, terms: string[]): number {
  if (!terms.length) return 1;
  const title = item.title.toLowerCase();
  const hay = `${title} ${(item.subtitle ?? "").toLowerCase()} ${(item.keywords ?? "").toLowerCase()} ${item.group.toLowerCase()}`;
  let total = 0;
  for (const t of terms) {
    const idx = hay.indexOf(t);
    if (idx < 0) return 0;
    total += title.startsWith(t) ? 6 : title.includes(t) ? 4 : 1;
  }
  return total;
}

const MAX_RESULTS = 60;

export function CommandPalette({ open, items, onClose }: CommandPaletteProps) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const listRef = useRef<HTMLUListElement | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (open && dialog && !dialog.open) {
      setQuery("");
      setActive(0);
      dialog.showModal();
    } else if (!open && dialog?.open) {
      dialog.close();
    }
  }, [open]);

  const results = useMemo(() => {
    const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const scored = items
      .map((item, i) => ({ item, s: score(item, terms), i }))
      .filter((x) => x.s > 0);
    if (terms.length) scored.sort((a, b) => b.s - a.s || a.i - b.i);
    return scored.slice(0, MAX_RESULTS).map((x) => x.item);
  }, [items, query]);

  useEffect(() => {
    setActive(0);
  }, [query]);

  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>(`[data-idx="${active}"]`);
    el?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const choose = (item: PaletteItem | undefined) => {
    if (!item) return;
    dialogRef.current?.close();
    if (item.run) item.run();
    else if (item.href) window.location.hash = item.href.replace(/^#/, "");
  };

  let lastGroup = "";

  return (
    <dialog
      ref={dialogRef}
      className="palette-layer"
      aria-label="命令面板"
      onClose={onClose}
      onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }}
    >
      <div className="palette">
        <div className="palette-input-row">
          <Icon name="search" size={18} />
          <input
            autoFocus
            aria-label="搜索命令"
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-list"
            aria-activedescendant={results[active] ? `palette-opt-${active}` : undefined}
            placeholder="跳转到章节、小节、图、表、待补项或执行操作…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setActive((a) => Math.max(0, Math.min(results.length - 1, a + 1)));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActive((a) => Math.max(0, a - 1));
              } else if (e.key === "Enter") {
                e.preventDefault();
                choose(results[active]);

              }
            }}
          />
          <kbd className="kbd">Esc</kbd>
        </div>
        <ul id="palette-list" ref={listRef} className="palette-list" role="listbox" aria-label="结果">
          {results.length === 0 && <li className="palette-empty">没有匹配项</li>}
          {results.map((item, idx) => {
            const header = item.group !== lastGroup ? item.group : null;
            lastGroup = item.group;
            return (
              <li key={item.id} role="presentation">
                {header && <div className="palette-group">{header}</div>}
                <div
                  id={`palette-opt-${idx}`}
                  data-idx={idx}
                  role="option"
                  aria-selected={idx === active}
                  className={`palette-item ${idx === active ? "is-active" : ""}`}
                  onMouseMove={() => setActive(idx)}
                  onClick={() => choose(item)}
                >
                  <Icon name={item.icon} size={16} />
                  <span className="palette-title">{item.title}</span>
                  {item.subtitle && <span className="palette-sub">{item.subtitle}</span>}
                  <Icon name="arrow" size={14} className="palette-enter" />
                </div>
              </li>
            );
          })}
        </ul>
        <div className="palette-foot xsmall muted">
          <span><kbd className="kbd">↑</kbd><kbd className="kbd">↓</kbd> 选择</span>
          <span><kbd className="kbd">Enter</kbd> 打开</span>
          <span>多个关键词用空格分隔</span>
        </div>
      </div>
    </dialog>
  );
}
