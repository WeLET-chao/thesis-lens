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
}

export function ReaderEquationBlock({ equation, file, flash = false, onSyncRight }: ReaderEquationBlockProps) {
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
  return <div className={`reader-eq-block ${flash ? "is-flash" : ""}`} data-line={equation.line} id={`eq-${equation.id}`}>
    <div className="reader-eq-body" tabIndex={0} role="region" aria-label={`公式 ${equation.number ?? `L${equation.line}`}`} dangerouslySetInnerHTML={{ __html: html }} />
    {equation.numbered && equation.number && <span className="reader-eq-num">({equation.number})</span>}
    <div className="reader-eq-actions">
      <button type="button" onClick={() => void copy(equation.latex)}><Icon name="copy" size={14} />复制 LaTeX</button>
      <button type="button" onClick={() => void copy(`${file}:${equation.line}`)}>L{equation.line}</button>
      {onSyncRight && <button type="button" onClick={() => onSyncRight(equation.line)}><Icon name="locate" size={14} />右侧定位</button>}
      <NoteButton compact draft={{
        id: `eq:${equation.id}`, kind: "paragraph", title: `式 (${equation.number ?? `L${equation.line}`})`,
        location: { file, line: equation.line }, href: routeHref("reader", { file, line: equation.line }), excerpt: equation.latex.slice(0, 140),
      }} />
    </div>
    <span className="reader-copy-feedback" role="status">{feedback}</span>
  </div>;
}
