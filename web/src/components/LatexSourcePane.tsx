import { useEffect, useRef, type ReactNode } from "react";
import type { ReaderSourceResponse } from "../types";
import "../styles/reader-split.css";

export interface LatexSourcePaneProps {
  source: ReaderSourceResponse | null;
  loading?: boolean;
  error?: string | null;
  activeLine?: number | null;
  activeEndLine?: number | null;
  pulseKey?: number;
  onSelectLine?: (line: number) => void;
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

export function LatexSourcePane({ source, loading, error, activeLine, activeEndLine, pulseKey, onSelectLine }: LatexSourcePaneProps) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!activeLine || loading || error) return;
    const row = root.current?.querySelector<HTMLElement>(`[data-line="${activeLine}"]`);
    const viewport = root.current;
    if (row && viewport) viewport.scrollTo({ top: row.offsetTop - viewport.clientHeight / 2 + row.offsetHeight / 2, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
  }, [source, activeLine, activeEndLine, pulseKey, loading, error]);
  return <section className="latex-source-pane" aria-label="LaTeX 源码">
    <div className="latex-file-label">{source?.file ?? "LaTeX 源码"}</div>
    {loading ? <p className="reader-pane-message" role="status">正在加载源码…</p> : error ? <p className="reader-pane-message" role="alert">{error}</p> : !source ? <p className="reader-pane-message">暂无可显示的 LaTeX 源码</p> :
      <div className="latex-source-scroll" ref={root} tabIndex={0} aria-label="只读源码，点击行号同步">
        {Array.from({ length: source.line_count }, (_, index) => {
          const n = index + 1;
          const active = activeLine != null && n >= activeLine && n <= Math.max(activeLine, activeEndLine ?? activeLine);
          return <div key={`${n}-${active ? pulseKey : ""}`} data-line={n} className={`latex-line${active ? " is-active" : ""}`}>
            <button type="button" className="latex-line-number" onClick={() => onSelectLine?.(n)} aria-label={`同步第 ${n} 行`} aria-current={active ? "location" : undefined}>{n}</button>
            <code onDoubleClick={() => onSelectLine?.(n)}>{tint(source.lines[index] ?? "")}{!source.lines[index] && "\u200b"}</code>
          </div>;
        })}
      </div>}
  </section>;
}
