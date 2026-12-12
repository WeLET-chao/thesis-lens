import { useEffect, useRef, type ReactNode } from "react";
import "../styles/reader-split.css";

export interface ReaderSourceResponse { file: string; line_count: number; lines: string[] }
export interface LatexSourcePaneProps {
  source: ReaderSourceResponse | null;
  loading?: boolean;
  error?: string | null;
  activeLine?: number | null;
  activeEndLine?: number | null;
  pulseKey?: number;
  /** `via` lets the host give a plain click and a double-click different reach. */
  onSelectLine?: (line: number, via: "click" | "dblclick") => void;
  /** Hide the inline file label when the host header already shows it. */
  hideFileLabel?: boolean;
}

/** Tokenize original characters without HTML parsing or rewriting the source. */
function tint(line: string): ReactNode[] {
  const tokens = /\\(?:begin|end)\{[^}]*\}|\\(?:[a-zA-Z@]+\*?|[^a-zA-Z])|%.*$|\$(?:\\.|[^$])*\$|\{[^{}]*\}/g;
  const parts: ReactNode[] = [];
  let end = 0;
  for (const match of line.matchAll(tokens)) {
    const at = match.index!;
    if (at > end) parts.push(line.slice(end, at));
    const value = match[0];
    const kind = value.startsWith("%") ? "comment" : /^\\(begin|end)\{/.test(value) ? "environment" : value.startsWith("\\") ? "command" : value.startsWith("$") ? "math" : "argument";
    parts.push(<span key={at} className={`latex-${kind}`}>{value}</span>);
    end = at + value.length;
  }
  parts.push(line.slice(end));
  return parts;
}

export function LatexSourcePane({ source, loading, error, activeLine, activeEndLine, pulseKey, onSelectLine, hideFileLabel }: LatexSourcePaneProps) {
  const root = useRef<HTMLDivElement>(null);
  const savedTop = useRef(0);
  /** A jump requested while the pane was hidden runs as soon as it is shown again. */
  const pendingJump = useRef(false);
  const scrollToActive = (smooth: boolean) => {
    const viewport = root.current;
    const row = activeLine ? viewport?.querySelector<HTMLElement>(`[data-line="${activeLine}"]`) : null;
    if (!row || !viewport) return false;
    if (viewport.clientHeight === 0) { pendingJump.current = true; return false; }
    pendingJump.current = false;
    viewport.scrollTo({ top: row.offsetTop - viewport.clientHeight / 2 + row.offsetHeight / 2, behavior: smooth && !matchMedia("(prefers-reduced-motion: reduce)").matches ? "smooth" : "instant" });
    return true;
  };
  useEffect(() => {
    if (!activeLine || loading || error) return;
    scrollToActive(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, activeLine, activeEndLine, pulseKey, loading, error]);
  useEffect(() => { savedTop.current = 0; }, [source?.file]);
  // display:none drops scroll offsets; restore them (or run the pending jump) when shown again.
  useEffect(() => {
    const viewport = root.current;
    if (!viewport) return;
    let hidden = viewport.clientHeight === 0;
    const observer = new ResizeObserver(() => {
      if (viewport.clientHeight === 0) { hidden = true; return; }
      if (!hidden) return;
      hidden = false;
      if (!(pendingJump.current && scrollToActive(false))) viewport.scrollTop = savedTop.current;
    });
    observer.observe(viewport);
    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, loading, error, activeLine]);
  return <section className="latex-source-pane" aria-label="LaTeX 源码">
    {!hideFileLabel && <div className="latex-file-label">{source?.file ?? "LaTeX 源码"}</div>}
    {loading ? <p className="reader-pane-message" role="status">正在加载源码…</p> : error ? <p className="reader-pane-message" role="alert">{error}</p> : !source ? <p className="reader-pane-message">暂无可显示的 LaTeX 源码</p> :
      <div className="latex-source-scroll" ref={root} tabIndex={0} aria-label="只读源码，点击行号或双击代码行同步" onScroll={e => { if (e.currentTarget.clientHeight > 0) savedTop.current = e.currentTarget.scrollTop; }}>
        {Array.from({ length: source.line_count }, (_, index) => {
          const n = index + 1;
          const active = activeLine != null && n >= activeLine && n <= Math.max(activeLine, activeEndLine ?? activeLine);
          return <div key={`${n}-${active ? pulseKey : ""}`} data-line={n} className={`latex-line${active ? " is-active" : ""}`}>
            <button type="button" className="latex-line-number" onClick={() => onSelectLine?.(n, "click")} aria-label={`同步第 ${n} 行`} aria-current={active ? "location" : undefined}>{n}</button>
            <code onDoubleClick={() => { window.getSelection()?.removeAllRanges(); onSelectLine?.(n, "dblclick"); }}>{tint(source.lines[index] ?? "")}{!source.lines[index] && "\u200b"}</code>
          </div>;
        })}
      </div>}
  </section>;
}
