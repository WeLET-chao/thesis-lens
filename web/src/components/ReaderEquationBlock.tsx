import { useEffect, useMemo, useState } from "react";
import katex from "katex";
import { copyToClipboard } from "../api";
import { routeHref } from "../lib/router";
import { Icon } from "./Icon";
import { KATEX_MACROS } from "./MathText";
import { NoteButton } from "./NoteButton";
import "../styles/reader-rich.css";

export interface ReaderEquation {
  id: string;
  file: string;
  line: number;
  end_line: number;
  chapter_id: string;
  chapter_num: number | null;
  env: string;
  numbered: boolean;
  number: string | null;
  labels: string[];
  latex: string;
}

export interface ReaderEquationBlockProps {
  equation: ReaderEquation;
  file: string;
  flash?: boolean;
  onSyncRight?: (line: number) => void;
  /** Double-click anywhere non-interactive to locate the formula in PDF/source. */
  onDoubleClick?: (event: React.MouseEvent<HTMLElement>) => void;
}

export function ReaderEquationBlock({ equation, file, flash = false, onSyncRight, onDoubleClick }: ReaderEquationBlockProps) {
  const [feedback, setFeedback] = useState("");
  const html = useMemo(() => katex.renderToString(equation.latex, {
    displayMode: true, throwOnError: false, strict: false, macros: { ...KATEX_MACROS },
  }), [equation.latex]);
  useEffect(() => {
    if (!feedback) return;
    const timer = window.setTimeout(() => setFeedback(""), 2000);
    return () => window.clearTimeout(timer);
  }, [feedback]);
  async function copy(value: string) {
    try {
      await copyToClipboard(value);
      setFeedback("已复制");
    } catch {
      setFeedback("复制失败，请重试");
    }
  }
  const label = equation.number ?? `L${equation.line}`;
  return <div className={`reader-eq-block ${flash ? "is-flash" : ""}`} data-line={equation.line} id={`eq-${equation.id}`}
    onDoubleClick={onDoubleClick}>
    <div className="reader-eq-body" tabIndex={0} role="region" aria-label={`公式 ${label}`} dangerouslySetInnerHTML={{ __html: html }} />
    {equation.numbered && equation.number && <span className="reader-eq-num">({equation.number})</span>}
    <div className="reader-eq-actions" role="toolbar" aria-label={`公式 ${label} 操作`}>
      <button type="button" onClick={() => void copy(equation.latex)} title="复制 LaTeX" aria-label="复制 LaTeX"><Icon name="copy" size={13} /></button>
      <button type="button" className="reader-eq-line" onClick={() => void copy(`${file}:${equation.line}`)} title={`复制 ${file}:${equation.line}`}>L{equation.line}</button>
      {onSyncRight && <button type="button" onClick={() => onSyncRight(equation.line)} title="在右侧 PDF / 源码中定位" aria-label="右侧定位"><Icon name="locate" size={13} /></button>}
      <NoteButton compact draft={{
        id: `eq:${equation.id}`, kind: "paragraph", title: `式 (${label})`,
        location: { file, line: equation.line }, href: routeHref("reader", { file, line: equation.line }), excerpt: equation.latex.slice(0, 140),
      }} />
      <span className="reader-copy-feedback" role="status">{feedback}</span>
    </div>
  </div>;
}
