import type { FocusEvent, MouseEvent, ReactNode } from "react";
import katex from "katex";
import type { TableSegment } from "../types";

import "../styles/reader-rich.css";

export interface ReaderNoteHighlight {
  id: string;
  text: string;
  severity: "high" | "medium" | "low";
}

export interface ReaderRefInfo {
  kind: "ref" | "eqref" | "cite";
  target: string;
  rect: DOMRect;
}

export interface MathTextProps {
  segments: TableSegment[];
  highlight?: string;
  displayMode?: boolean;
  resolveRef?: (label: string, kind: "ref" | "eqref") => {
    labelText: string;
    chipKind: "figure" | "table" | "equation" | "other";
    href?: string;
  } | null;
  onRefHover?: (info: ReaderRefInfo) => void;
  onRefLeave?: () => void;
  onRefClick?: (info: ReaderRefInfo, event: MouseEvent) => void;
  /** Map cite keys to a compact numeric label such as "[1, 3]" or "[2–4]". */
  resolveCite?: (keys: string[]) => { label: string; title?: string } | null;
  noteHighlights?: ReaderNoteHighlight[];
  onNoteHighlightClick?: (id: string) => void;
}

export const KATEX_MACROS: Record<string, string> = {
  "\\dd": "\\mathop{}\\!\\mathrm{d}",
  "\\ee": "\\mathrm{e}",
  "\\ii": "\\mathrm{i}",
  "\\jj": "\\mathrm{j}",
  "\\SI": "#1\\,#2",
  "\\qty": "#1\\,#2",
  "\\num": "#1",
  "\\si": "#1",
  "\\unit": "#1",
  "\\upmu": "\\mu",
  "\\um": "\\,\\mu\\mathrm{m}",
  "\\degree": "^\\circ",
  "\\ohm": "\\,\\Omega",
  "\\giga": "\\mathrm{G}",
  "\\mega": "\\mathrm{M}",
  "\\kilo": "\\mathrm{k}",
  "\\milli": "\\mathrm{m}",
  "\\micro": "\\mu",
  "\\nano": "\\mathrm{n}",
  "\\pico": "\\mathrm{p}",
  "\\femto": "\\mathrm{f}",
  "\\decibel": "\\mathrm{dB}",
  "\\siemens": "\\mathrm{S}",
  "\\byte": "\\mathrm{B}",
  "\\percent": "\\%",
  "\\per": "/",
  "\\celsius": "^\\circ\\mathrm{C}",
  "\\kelvin": "\\mathrm{K}",
  "\\volt": "\\mathrm{V}",
  "\\ampere": "\\mathrm{A}",
  "\\watt": "\\mathrm{W}",
  "\\hertz": "\\mathrm{Hz}",
  "\\second": "\\mathrm{s}",
  "\\farad": "\\mathrm{F}",
  "\\henry": "\\mathrm{H}",
};

/** Split a raw cite target ("a, b,c") into trimmed keys. */
export function splitCiteKeys(target: string): string[] {
  return target.split(",").map((k) => k.trim()).filter(Boolean);
}

/**
 * Format resolved citation numbers like a numeric bibliography style:
 * sorted, de-duplicated, runs of three or more collapsed to "a–b";
 * unresolved keys are kept visible as "?".
 */
export function formatCiteNumbers(numbers: Array<number | null | undefined>): string {
  const known = [...new Set(numbers.filter((n): n is number => typeof n === "number" && Number.isFinite(n)))].sort((a, b) => a - b);
  const parts: string[] = [];
  for (let i = 0; i < known.length;) {
    let j = i;
    while (j + 1 < known.length && known[j + 1] === known[j] + 1) j += 1;
    if (j - i >= 2) parts.push(`${known[i]}\u2013${known[j]}`);
    else for (let k = i; k <= j; k += 1) parts.push(String(known[k]));
    i = j + 1;
  }
  if (numbers.some((n) => typeof n !== "number" || !Number.isFinite(n))) parts.push("?");
  return `[${parts.join(", ") || "?"}]`;
}

interface TextRange {
  start: number;
  end: number;
  note?: ReaderNoteHighlight;
}

const isPlain = (seg: TableSegment) =>
  seg.type !== "math" && seg.type !== "ref" && seg.type !== "eqref" && seg.type !== "cite";

function matches(text: string, query: string, note?: ReaderNoteHighlight): TextRange[] {
  if (!query.trim()) return [];
  const result: TextRange[] = [];
  let start = text.indexOf(query);
  while (start !== -1) {
    result.push({ start, end: start + query.length, note });
    start = text.indexOf(query, start + 1);
  }
  return result;
}

/** Split original text nodes, never generated KaTeX. Offsets span typography boundaries. */
function renderHighlightedText(text: string, offset: number, ranges: TextRange[], onNoteClick?: (id: string) => void): ReactNode {
  const local = ranges.filter((r) => r.start < offset + text.length && r.end > offset);
  if (!local.length) return text;
  const cuts = [...new Set([0, text.length, ...local.flatMap((r) => [
    Math.max(0, r.start - offset), Math.min(text.length, r.end - offset),
  ])])].sort((a, b) => a - b);
  return cuts.slice(0, -1).map((start, i) => {
    const end = cuts[i + 1];
    const active = local.filter((r) => r.start <= offset + start && r.end >= offset + end);
    let child: ReactNode = text.slice(start, end);
    if (active.some((r) => !r.note)) child = <mark className="hl">{child}</mark>;
    // Keep all overlapping quotes, with independent keyboard and click activation.
    for (const { note } of active.filter((r) => r.note).reverse()) {
      if (!note) continue;
      child = <mark
        className={`reader-hl-note sev-${note.severity}`} data-note-id={note.id} title={note.text}
        role={onNoteClick ? "button" : undefined} tabIndex={onNoteClick ? 0 : undefined}
        aria-label={onNoteClick ? `查看划词批注：${note.text}` : undefined}
        onClick={onNoteClick ? (event) => { event.stopPropagation(); onNoteClick(note.id); } : undefined}
        onKeyDown={onNoteClick ? (event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault(); event.stopPropagation(); onNoteClick(note.id);
          }
        } : undefined}
      >{child}</mark>;
    }
    return <span key={start}>{child}</span>;
  });
}

export function MathText({
  segments, highlight = "", displayMode = false, resolveRef,
  onRefHover, onRefLeave, onRefClick, resolveCite, noteHighlights = [], onNoteHighlightClick,
}: MathTextProps) {
  if (!segments.length) return <span className="muted">—</span>;
  // Sentinels prevent quotes from matching across formulas or reference chips.
  const plain = segments.map((seg) => isPlain(seg) ? seg.value : "\0").join("");
  const ranges = [
    ...matches(plain.toLowerCase(), highlight.toLowerCase()),
    ...noteHighlights.flatMap((note) => matches(plain, note.text, note)),
  ];
  let offset = 0;
  return <span className="math-text">{segments.map((seg, i) => {
    const currentOffset = offset;
    offset += isPlain(seg) ? seg.value.length : 1;
    if (seg.type === "math") {
      const html = katex.renderToString(seg.value, {
        throwOnError: false, displayMode: !!displayMode, strict: false, macros: { ...KATEX_MACROS },
      });
      return <span key={i} className="katex-inline" dangerouslySetInnerHTML={{ __html: html }} />;
    }
    if (seg.type === "cite") {
      const target = seg.target ?? seg.value;
      const cite = resolveCite?.(splitCiteKeys(target));
      if (!cite) {
        const plainLabel = `[${target}]`;
        if (!onRefClick) return <span key={i} className="cite-chip">{plainLabel}</span>;
        return <button key={i} type="button" className="cite-chip"
          onClick={(event) => onRefClick({ kind: "cite", target, rect: event.currentTarget.getBoundingClientRect() }, event)}
        >{plainLabel}</button>;
      }
      // Citations open only on click: hovering prose must never spawn popovers.
      return <sup key={i} className="cite-sup">
        <button type="button" className="cite-chip" title={cite.title} aria-haspopup="dialog"
          aria-label={`参考文献 ${cite.label}${cite.title ? `：${cite.title}` : ""}`}
          onClick={(event) => onRefClick?.({ kind: "cite", target, rect: event.currentTarget.getBoundingClientRect() }, event)}
        >{cite.label}</button>
      </sup>;
    }
    if (seg.type === "ref" || seg.type === "eqref") {
      const kind = seg.type;
      const target = seg.target ?? seg.value;
      const resolved = resolveRef?.(target, kind);
      const label = resolved?.labelText ?? (kind === "eqref" ? `(${target})` : target);
      const props = {
        className: `ref-chip ref-${resolved?.chipKind ?? "other"}`,
        onMouseEnter: (event: MouseEvent<HTMLElement>) => onRefHover?.({ kind, target, rect: event.currentTarget.getBoundingClientRect() }),
        onMouseLeave: () => onRefLeave?.(),
        onFocus: (event: FocusEvent<HTMLElement>) => onRefHover?.({ kind, target, rect: event.currentTarget.getBoundingClientRect() }),
        onBlur: (event: FocusEvent<HTMLElement>) => {
          if (!(event.relatedTarget instanceof Element) || !event.relatedTarget.closest(".reader-popover")) onRefLeave?.();
        },
        onClick: (event: MouseEvent<HTMLElement>) => onRefClick?.({ kind, target, rect: event.currentTarget.getBoundingClientRect() }, event),
      };
      if (resolved?.href) return <a key={i} href={resolved.href} {...props}>{label}</a>;
      if (!resolveRef && !onRefHover && !onRefClick) return <span key={i} className={props.className}>{label}</span>;
      return <button key={i} type="button" {...props}>{label}</button>;
    }
    const content = renderHighlightedText(seg.value, currentOffset, ranges, onNoteHighlightClick);
    switch (seg.type) {
      case "bold": return <strong key={i}>{content}</strong>;
      case "italic": return <em key={i}>{content}</em>;
      case "code": return <code key={i} className="inline-code">{content}</code>;
      case "todo": return <span key={i} className="cell-todo">{content}</span>;
      default: return <span key={i}>{content}</span>;
    }
  })}</span>;
}
