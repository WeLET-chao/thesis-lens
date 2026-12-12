import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { readStored, writeStored } from "../lib/storage";
import { Icon, type IconName } from "./Icon";
import "../styles/reader-split.css";

/** The three ways to look at a chapter: rendered reading text, LaTeX source, compiled PDF. */
export type ReaderPane = "reader" | "source" | "pdf";
export type ComparePane = Exclude<ReaderPane, "reader">;
export type SinglePaneWidth = number | "full";

/** Natural reading order: panes always render left → right in this order. */
export const PANE_ORDER: readonly ReaderPane[] = ["reader", "source", "pdf"];
export const PANE_LABEL: Record<ReaderPane, string> = { reader: "精读", source: "源码", pdf: "PDF" };
export const PANE_ICON: Record<ReaderPane, IconName> = { reader: "reader", source: "code", pdf: "pdf" };
export const PANE_DOM_ID: Record<ReaderPane, string> = { reader: "reader-pane-reader", source: "reader-pane-source", pdf: "reader-pane-pdf" };
const PANE_TITLE: Record<ComparePane, string> = { source: "LaTeX 源码", pdf: "PDF 成稿" };

const clamp = (n: number) => Math.min(.68, Math.max(.32, n));
const clampSingle = (n: number, maxW = 1600) => Math.min(Math.max(680, maxW), Math.max(680, Math.round(n)));
const PANES_KEY = "thesis-lens.reader-split.panes";
const PAIR_KEY = "thesis-lens.reader-split.lastPair";
const LEGACY_OPEN_KEY = "thesis-lens.reader-split.open";
const LEGACY_PREFS_KEY = "thesis-lens:reader-prefs";
const RATIO_KEY = "thesis-lens.reader-split.ratio";
const SINGLE_W_KEY = "thesis-lens.reader-split.singleWidth";
const WIDE_QUERY = "(min-width: 1200px)";
export const DEFAULT_SINGLE_W = 1080;
export const SINGLE_WIDTH_PRESETS: ReadonlyArray<{ label: string; val: SinglePaneWidth }> = [
  { label: "标准", val: 920 },
  { label: "宽栏", val: 1160 },
  { label: "铺满", val: "full" },
];

const isPane = (v: unknown): v is ReaderPane => v === "reader" || v === "source" || v === "pdf";
export const sortPanes = (list: readonly ReaderPane[]): ReaderPane[] => PANE_ORDER.filter(p => list.includes(p));
export const layoutLabel = (list: readonly ReaderPane[]) => sortPanes(list).map(p => PANE_LABEL[p]).join(" | ");

/** Keep 1–2 distinct panes, oldest activation first. */
function normalize(v: unknown): ReaderPane[] | null {
  if (!Array.isArray(v)) return null;
  const out: ReaderPane[] = [];
  for (const x of v) if (isPane(x) && !out.includes(x)) out.push(x);
  return out.length ? out.slice(-2) : null;
}

/**
 * Wide-screen segment click on an LRU list (most recent last): add a second pane,
 * replace the older of two, or close one of two. The last pane can never be closed.
 */
export function toggledOrder(order: readonly ReaderPane[], p: ReaderPane): ReaderPane[] {
  if (order.includes(p)) return order.length > 1 ? order.filter(x => x !== p) : [...order];
  return order.length < 2 ? [...order, p] : [order[order.length - 1], p];
}

function initialOrder(compare: ComparePane, wide: boolean): ReaderPane[] {
  const stored = normalize(readStored<unknown>(PANES_KEY, null));
  if (stored) return stored;
  // Seamless upgrade from the old "reader + optional right pane" model.
  const legacyOpen = readStored<unknown>(LEGACY_OPEN_KEY, null);
  const legacyPrefs = readStored<unknown>(LEGACY_PREFS_KEY, null);
  const legacyMode = legacyPrefs && typeof legacyPrefs === "object" ? (legacyPrefs as { rightMode?: unknown }).rightMode : undefined;
  const right: ComparePane = legacyMode === "pdf" || legacyMode === "source" ? legacyMode : compare;
  const open = typeof legacyOpen === "boolean" ? legacyOpen : wide;
  return open ? ["reader", right] : ["reader"];
}

/**
 * View state lives with the reader so one sticky control bar can always switch
 * layouts, no matter how far the user has scrolled.
 * Wide screens show 1–2 panes; narrow screens fall back to one pane at a time.
 */
export function useReaderSplitState(defaultCompare: ComparePane = "pdf") {
  const [wide, setWide] = useState(() => window.matchMedia(WIDE_QUERY).matches);
  const [order, setOrder] = useState<ReaderPane[]>(() => initialOrder(defaultCompare, window.matchMedia(WIDE_QUERY).matches));
  const [lastPair, setLastPair] = useState<ReaderPane[] | null>(() => {
    const v = normalize(readStored<unknown>(PAIR_KEY, null));
    return v && v.length === 2 ? v : null;
  });
  // Narrow screens start on the reading text.
  const [narrowPane, setNarrowPane] = useState<ReaderPane>("reader");
  const [singleWidth, setSingleWidthState] = useState<SinglePaneWidth>(() => {
    const value = readStored<unknown>(SINGLE_W_KEY, DEFAULT_SINGLE_W);
    if (value === "full") return "full";
    return typeof value === "number" && Number.isFinite(value) ? clampSingle(value) : DEFAULT_SINGLE_W;
  });
  const orderRef = useRef(order);
  orderRef.current = order;
  useEffect(() => {
    const mq = window.matchMedia(WIDE_QUERY);
    const change = () => {
      setWide(mq.matches);
      // Shrinking keeps the reading text when it was visible, otherwise the latest pane.
      if (!mq.matches) {
        const o = orderRef.current;
        setNarrowPane(o.includes("reader") ? "reader" : o[o.length - 1]);
      }
    };
    mq.addEventListener("change", change);
    return () => mq.removeEventListener("change", change);
  }, []);
  useEffect(() => { writeStored(SINGLE_W_KEY, singleWidth); }, [singleWidth]);
  useEffect(() => {
    writeStored(PANES_KEY, order);
    if (order.length === 2) { setLastPair(order); writeStored(PAIR_KEY, order); }
  }, [order]);

  const panes: ReaderPane[] = wide ? sortPanes(order) : [narrowPane];

  /** Segment click semantics (LRU add/replace/close on wide, three-way switch on narrow). */
  const toggle = useCallback((p: ReaderPane) => {
    if (wide) setOrder(o => toggledOrder(o, p)); else setNarrowPane(p);
  }, [wide]);
  /** Make `target` visible; with `companion`, show exactly that pair on wide screens. */
  const reveal = useCallback((target: ReaderPane, companion?: ReaderPane) => {
    if (!wide) { setNarrowPane(target); return; }
    setOrder(o => {
      if (companion && companion !== target) return [companion, target];
      if (o.includes(target)) return [...o.filter(x => x !== target), target];
      return toggledOrder(o, target);
    });
  }, [wide]);
  const solo = useCallback((p: ReaderPane) => {
    if (wide) setOrder([p]); else setNarrowPane(p);
  }, [wide]);
  const close = useCallback((p: ReaderPane) => {
    setOrder(o => (o.length > 1 ? o.filter(x => x !== p) : o));
  }, []);
  const pairFor = useCallback((s: ReaderPane): ReaderPane[] =>
    lastPair?.includes(s) ? lastPair : [s === "reader" ? defaultCompare : "reader", s],
  [lastPair, defaultCompare]);
  /** From a single full-width pane, return to the most recent two-pane layout containing it. */
  const restore = useCallback(() => {
    setOrder(o => {
      if (o.length !== 1) return o;
      const s = o[0];
      return [...pairFor(s).filter(x => x !== s), s];
    });
  }, [pairFor]);
  const restoreLabel = wide && order.length === 1 ? layoutLabel(pairFor(order[0])) : null;
  /** Compare pane last used next to the reading text (for one-gesture forward sync). */
  const lastCompare: ComparePane | null = (lastPair?.find(x => x !== "reader" && lastPair.includes("reader")) as ComparePane | undefined) ?? null;

  /** Tooltip describing exactly what a segment click will do. */
  const describe = (p: ReaderPane): string => {
    const name = PANE_LABEL[p];
    if (!wide) return narrowPane === p ? `当前视图：${name}` : `切换到${name}`;
    if (order.includes(p)) {
      if (order.length < 2) return `当前仅显示${name}（再选一项即可并排对照）`;
      return `关闭${name}，仅保留${PANE_LABEL[order.find(x => x !== p)!]}`;
    }
    const next = toggledOrder(order, p);
    return order.length < 2 ? `同时打开${name}对照（${layoutLabel(next)}）` : `以${name}替换${PANE_LABEL[order[0]]}（${layoutLabel(next)}）`;
  };

  const setSingleWidth = useCallback((value: SinglePaneWidth) => {
    setSingleWidthState(value === "full" ? "full" : clampSingle(value));
  }, []);
  return { wide, panes, toggle, reveal, solo, close, restore, restoreLabel, lastCompare, describe, singleWidth, setSingleWidth };
}

export interface ReaderSplitPaneProps {
  /** Single sticky control bar spanning the reading area. */
  toolbar: ReactNode;
  reader: ReactNode; source: ReactNode; pdf: ReactNode;
  panes: ReaderPane[]; wide: boolean;
  onClose: (p: ReaderPane) => void;
  onSolo: (p: ReaderPane) => void;
  onRestore: () => void;
  /** Label of the two-pane layout the restore button returns to (null hides it). */
  restoreLabel: string | null;
  /** Quiet secondary text in a pane header (file name, page count…). */
  paneMeta?: Partial<Record<ComparePane, ReactNode>>;
  scrollFollow: boolean; onScrollFollowChange: (enabled: boolean) => void;
  /** Whether scroll-follow makes sense for each comparison pane (PDF needs SyncTeX). */
  followAvailable: Record<ComparePane, boolean>;
  singleWidth: SinglePaneWidth; onSingleWidthChange: (width: SinglePaneWidth) => void;
  /** Changing this (e.g. the chapter file) forgets the remembered reading scroll offset. */
  resetKey?: string;
}

export function ReaderSplitPane(p: ReaderSplitPaneProps) {
  const { panes, wide, singleWidth, onSingleWidthChange: setSingleWidth } = p;
  const [ratio, setRatio] = useState(() => {
    const value = readStored<unknown>(RATIO_KEY, .52);
    return typeof value === "number" && Number.isFinite(value) ? clamp(value) : .52;
  });
  const [dragging, setDragging] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const leftRef = useRef<HTMLDivElement>(null);
  // Panes mount on first show and then stay mounted (hidden) so PDF / source never reload on a switch.
  const everShown = useRef(new Set<ReaderPane>());
  for (const pane of panes) everShown.current.add(pane);
  const dual = panes.length === 2;
  const solo = panes.length === 1 ? panes[0] : null;
  const readerVisible = panes.includes("reader");
  const readerSolo = wide && solo === "reader";

  useEffect(() => { writeStored(RATIO_KEY, ratio); }, [ratio]);
  useEffect(() => {
    if (!dragging) return;
    const old = document.body.style.userSelect;
    document.body.style.userSelect = "none";
    const stop = () => setDragging(false);
    window.addEventListener("blur", stop);
    return () => { document.body.style.userSelect = old; window.removeEventListener("blur", stop); };
  }, [dragging]);
  useEffect(() => { if (!wide) setDragging(false); }, [wide]);

  // The reading text scrolls with the window: remember where it was while another view takes over.
  const readerScroll = useRef(0);
  const readerWasVisible = useRef(readerVisible);
  useLayoutEffect(() => { readerScroll.current = 0; }, [p.resetKey]);
  useLayoutEffect(() => {
    if (!readerVisible) return;
    const remember = () => { readerScroll.current = window.scrollY; };
    window.addEventListener("scroll", remember, { passive: true });
    return () => window.removeEventListener("scroll", remember);
  }, [readerVisible]);
  useLayoutEffect(() => {
    if (readerVisible && !readerWasVisible.current) window.scrollTo({ top: readerScroll.current });
    readerWasVisible.current = readerVisible;
  }, [readerVisible]);

  const singleCssValue = singleWidth === "full" ? "100%" : `${singleWidth}px`;
  const styleVars = {
    "--reader-left": `${ratio * 100}%`,
    "--reader-single-w": singleCssValue,
  } as CSSProperties;
  const slot = (pane: ReaderPane) => ({ order: Math.max(0, panes.indexOf(pane)) * 2 });
  const layoutClass = solo ? (solo === "reader" ? " is-solo-reader" : " is-solo-dock") : " is-dual";

  const dock = (pane: ComparePane, content: ReactNode) => {
    const visible = panes.includes(pane);
    return <section id={PANE_DOM_ID[pane]} className={`reader-dock is-${pane}`} hidden={!visible} style={slot(pane)} aria-label={PANE_TITLE[pane]}>
      <header className="reader-dock-head">
        <span className="reader-dock-title"><Icon name={PANE_ICON[pane]} size={14} />{PANE_TITLE[pane]}</span>
        {p.paneMeta?.[pane] != null && <span className="reader-dock-meta">{p.paneMeta[pane]}</span>}
        <span className="reader-dock-actions">
          {dual && readerVisible && p.followAvailable[pane] && <label className="reader-follow" title="精读正文滚动时，此栏自动跟随定位">
            <input type="checkbox" role="switch" checked={p.scrollFollow} onChange={e => p.onScrollFollowChange(e.target.checked)} />
            <span>滚动跟随</span>
          </label>}
          {wide && dual && <button type="button" className="reader-dock-btn" onClick={() => p.onSolo(pane)} aria-label={`${PANE_LABEL[pane]}全宽独占`} title={`${PANE_LABEL[pane]}全宽独占`}>
            <Icon name="maximize" size={14} />
            <span>全宽</span>
          </button>}
          {wide && !dual && p.restoreLabel && <button type="button" className="reader-dock-btn" onClick={p.onRestore} aria-label={`恢复双栏：${p.restoreLabel}`} title={`恢复双栏（${p.restoreLabel}）`}>
            <Icon name="compare" size={14} />
            <span>双栏</span>
          </button>}
          {wide && dual && <button type="button" className="reader-dock-btn" onClick={() => p.onClose(pane)} aria-label={`关闭${PANE_LABEL[pane]}栏`} title={`关闭${PANE_LABEL[pane]}，另一栏铺满`}>
            <Icon name="x" size={14} />
            <span>收起</span>
          </button>}
        </span>
      </header>
      <div className="reader-dock-content">{everShown.current.has(pane) && content}</div>
    </section>;
  };

  return <div ref={root} className={`reader-split${layoutClass}${readerSolo && singleWidth === "full" ? " is-single-full" : ""}${dragging ? " is-dragging" : ""}`} style={styleVars} data-layout={panes.join("-")}>
    {p.toolbar}
    <div className="reader-split-body">
      <div id={PANE_DOM_ID.reader} ref={leftRef} className="reader-split-left" hidden={!readerVisible} style={slot("reader")}>{p.reader}</div>
      {readerSolo && <div className="reader-split-handle reader-single-handle" style={{ order: 1 }} role="separator" aria-label="拖拽调整单栏阅读宽度" aria-orientation="vertical" aria-valuemin={680} aria-valuemax={1600} aria-valuenow={singleWidth === "full" ? 1600 : singleWidth} aria-controls={PANE_DOM_ID.reader} tabIndex={0}
        title="左右拖拽调整单栏宽度（双击恢复默认）"
        onDoubleClick={() => setSingleWidth(DEFAULT_SINGLE_W)}
        onKeyDown={e => {
          if (["ArrowLeft", "ArrowRight", "Home", "End", "Enter"].includes(e.key)) {
            e.preventDefault();
            if (e.key === "Home") setSingleWidth(680);
            else if (e.key === "End") setSingleWidth("full");
            else if (e.key === "Enter") setSingleWidth(DEFAULT_SINGLE_W);
            else {
              const base = singleWidth === "full" ? (leftRef.current?.getBoundingClientRect().width ?? DEFAULT_SINGLE_W) : singleWidth;
              setSingleWidth(clampSingle(base + (e.key === "ArrowLeft" ? -40 : 40)));
            }
          }
        }}
        onPointerDown={e => { if (e.button !== 0) return; e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); setDragging(true); }}
        onPointerMove={e => {
          if (!dragging || !root.current || !leftRef.current) return;
          const rootRect = root.current.getBoundingClientRect();
          const leftRect = leftRef.current.getBoundingClientRect();
          const raw = Math.round(e.clientX - leftRect.left);
          if (raw >= rootRect.width - 36) setSingleWidth("full");
          else setSingleWidth(clampSingle(raw, Math.round(rootRect.width - 16)));
        }}
        onPointerUp={e => { setDragging(false); e.currentTarget.releasePointerCapture(e.pointerId); }}
        onPointerCancel={() => setDragging(false)}
        onLostPointerCapture={() => setDragging(false)} />}
      {wide && dual && <div className="reader-split-handle" style={{ order: 1 }} role="separator" aria-label={`调整${layoutLabel(panes)}两栏宽度`} aria-orientation="vertical" aria-valuemin={32} aria-valuemax={68} aria-valuenow={Math.round(ratio * 100)} aria-controls={panes.map(x => PANE_DOM_ID[x]).join(" ")} tabIndex={0}
        title="左右拖拽调整两栏比例（双击恢复默认）"
        onDoubleClick={() => setRatio(.52)} onKeyDown={e => {
          if (["ArrowLeft", "ArrowRight", "Home", "End", "Enter"].includes(e.key)) {
            e.preventDefault(); setRatio(e.key === "Home" ? .32 : e.key === "End" ? .68 : e.key === "Enter" ? .52 : clamp(ratio + (e.key === "ArrowLeft" ? -.02 : .02)));
          }
        }} onPointerDown={e => { if (e.button !== 0) return; e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); setDragging(true); }}
        onPointerMove={e => { if (!dragging || !root.current) return; const rect = root.current.getBoundingClientRect(); setRatio(clamp((e.clientX - rect.left) / rect.width)); }}
        onPointerUp={e => { setDragging(false); e.currentTarget.releasePointerCapture(e.pointerId); }} onPointerCancel={() => setDragging(false)} onLostPointerCapture={() => setDragging(false)} />}
      {dock("source", p.source)}
      {dock("pdf", p.pdf)}
    </div>
  </div>;
}
