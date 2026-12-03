import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { readStored, writeStored } from "../lib/storage";
import { Icon } from "./Icon";
import "../styles/reader-split.css";

export type RightPaneMode = "pdf" | "source";
export type SinglePaneWidth = number | "full";

export interface ReaderSplitPaneProps {
  left: ReactNode; pdfPane: ReactNode; sourcePane: ReactNode;
  rightMode: RightPaneMode; onRightModeChange: (mode: RightPaneMode) => void;
  scrollFollow: boolean; onScrollFollowChange: (enabled: boolean) => void;
  outlineCollapsed: boolean; onToggleOutline: () => void;
  pdfAvailable: boolean; synctexAvailable: boolean; onOpenChange?: (open: boolean) => void;
  forceOpenSignal?: number;
}
const clamp = (n: number) => Math.min(.68, Math.max(.32, n));
const clampSingle = (n: number, maxW = 1600) => Math.min(Math.max(680, maxW), Math.max(680, Math.round(n)));
const OPEN_KEY = "thesis-lens.reader-split.open";
const RATIO_KEY = "thesis-lens.reader-split.ratio";
const SINGLE_W_KEY = "thesis-lens.reader-split.singleWidth";
const DEFAULT_SINGLE_W = 1080;

export function ReaderSplitPane(p: ReaderSplitPaneProps) {
  const [wide, setWide] = useState(() => window.matchMedia("(min-width: 1200px)").matches);
  const [preference, setPreference] = useState<boolean | null>(() => {
    const value = readStored<unknown>(OPEN_KEY, null);
    return typeof value === "boolean" ? value : null;
  });
  const open = preference ?? wide;
  const [ratio, setRatio] = useState(() => {
    const value = readStored<unknown>(RATIO_KEY, .52);
    return typeof value === "number" && Number.isFinite(value) ? clamp(value) : .52;
  });
  const [singleWidth, setSingleWidth] = useState<SinglePaneWidth>(() => {
    const value = readStored<unknown>(SINGLE_W_KEY, DEFAULT_SINGLE_W);
    if (value === "full") return "full";
    return typeof value === "number" && Number.isFinite(value) ? clampSingle(value) : DEFAULT_SINGLE_W;
  });
  const [dragging, setDragging] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const leftRef = useRef<HTMLDivElement>(null);
  const rightId = useId();
  const leftId = useId();
  const callback = useRef(p.onOpenChange);
  callback.current = p.onOpenChange;
  useEffect(() => { callback.current?.(open); }, [open]);
  useEffect(() => {
    if (p.forceOpenSignal) {
      setPreference(true);
      writeStored(OPEN_KEY, true);
    }
  }, [p.forceOpenSignal]);
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 1200px)");
    const change = () => setWide(mq.matches);
    mq.addEventListener("change", change);
    return () => mq.removeEventListener("change", change);
  }, []);
  useEffect(() => { writeStored(RATIO_KEY, ratio); }, [ratio]);
  useEffect(() => { writeStored(SINGLE_W_KEY, singleWidth); }, [singleWidth]);
  useEffect(() => {
    if (!dragging) return;
    const old = document.body.style.userSelect;
    document.body.style.userSelect = "none";
    const stop = () => setDragging(false);
    window.addEventListener("blur", stop);
    return () => { document.body.style.userSelect = old; window.removeEventListener("blur", stop); };
  }, [dragging]);
  useEffect(() => { if (!wide) setDragging(false); }, [wide]);
  const toggleOpen = (value: boolean) => { setPreference(value); writeStored(OPEN_KEY, value); };
  const choose = (mode: RightPaneMode) => { p.onRightModeChange(mode); toggleOpen(true); };
  const modeButtons = <>{(["pdf", "source"] as const).map(mode => <button type="button" key={mode} aria-pressed={open && p.rightMode === mode} aria-controls={rightId} onClick={() => choose(mode)} title={mode === "pdf" && !p.pdfAvailable ? "尚无已编译 PDF" : undefined}>{mode === "pdf" ? "PDF 成稿" : "LaTeX 源码"}</button>)}</>;

  const singleCssValue = singleWidth === "full" ? "100%" : `${singleWidth}px`;
  const styleVars = {
    "--reader-left": `${ratio * 100}%`,
    "--reader-single-w": singleCssValue,
  } as CSSProperties;

  return <div ref={root} className={`reader-split${open ? " is-open" : ""}${singleWidth === "full" && !open ? " is-single-full" : ""}${dragging ? " is-dragging" : ""}`} style={styleVars}>
    <div className="reader-split-actions">
      <button type="button" onClick={p.onToggleOutline} aria-pressed={p.outlineCollapsed}><Icon name="list" />{p.outlineCollapsed ? "展开目录" : "收起目录"}</button>
      {!wide && <div className="reader-segment" role="group" aria-label="阅读视图"><button type="button" aria-pressed={!open} aria-controls={leftId} onClick={() => toggleOpen(false)}>精读正文</button>{modeButtons}</div>}
      {wide && !open && <div className="reader-single-controls">
        <div className="reader-segment" role="group" aria-label="单栏阅读宽度">
          {([
            { label: "标准", val: 920 },
            { label: "宽栏", val: 1160 },
            { label: "铺满", val: "full" as const },
          ] as const).map(opt => (
            <button
              key={opt.label}
              type="button"
              aria-pressed={singleWidth === opt.val}
              title={typeof singleWidth === "number" ? `当前宽度 ${singleWidth}px（也可拖动右侧边条）` : "当前已铺满"}
              onClick={() => setSingleWidth(opt.val)}
            >{opt.label}</button>
          ))}
        </div>
        <button type="button" onClick={() => toggleOpen(true)} aria-expanded={false} aria-controls={rightId}><Icon name="compare" />展开双栏对照</button>
      </div>}
    </div>
    <div className="reader-split-body">
      <div id={leftId} ref={leftRef} className="reader-split-left" hidden={!wide && open}>{p.left}</div>
      {wide && !open && <div className="reader-split-handle reader-single-handle" role="separator" aria-label="拖拽调整单栏阅读宽度" aria-orientation="vertical" aria-valuemin={680} aria-valuemax={1600} aria-valuenow={singleWidth === "full" ? 1600 : singleWidth} aria-controls={leftId} tabIndex={0}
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
      {wide && open && <div className="reader-split-handle" role="separator" aria-label="调整正文与对照宽度" aria-orientation="vertical" aria-valuemin={32} aria-valuemax={68} aria-valuenow={Math.round(ratio * 100)} aria-controls={`${leftId} ${rightId}`} tabIndex={0}
        onDoubleClick={() => setRatio(.52)} onKeyDown={e => {
          if (["ArrowLeft", "ArrowRight", "Home", "End", "Enter"].includes(e.key)) {
            e.preventDefault(); setRatio(e.key === "Home" ? .32 : e.key === "End" ? .68 : e.key === "Enter" ? .52 : clamp(ratio + (e.key === "ArrowLeft" ? -.02 : .02)));
          }
        }} onPointerDown={e => { if (e.button !== 0) return; e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); setDragging(true); }}
        onPointerMove={e => { if (!dragging || !root.current) return; const rect = root.current.getBoundingClientRect(); setRatio(clamp((e.clientX - rect.left) / rect.width)); }}
        onPointerUp={e => { setDragging(false); e.currentTarget.releasePointerCapture(e.pointerId); }} onPointerCancel={() => setDragging(false)} onLostPointerCapture={() => setDragging(false)} />}
      <aside id={rightId} className="reader-split-right" hidden={!open} aria-label="论文对照">
        <div className="reader-right-toolbar">
          {wide && <div className="reader-segment" role="group" aria-label="对照内容">{modeButtons}</div>}
          {(p.synctexAvailable || p.rightMode === "source") && <label className="reader-follow"><input type="checkbox" role="switch" checked={p.scrollFollow} onChange={e => p.onScrollFollowChange(e.target.checked)} />滚动跟随</label>}
          <button type="button" onClick={() => toggleOpen(false)} aria-expanded={open} aria-controls={rightId}><Icon name="x" />收起对照</button>
        </div>
        <div className="reader-right-content">{open && (p.rightMode === "pdf" ? p.pdfPane : p.sourcePane)}</div>
      </aside>
    </div>
  </div>;
}
