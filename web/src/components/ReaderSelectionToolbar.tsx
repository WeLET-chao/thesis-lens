import { useEffect, useId, useRef, useState } from "react";
import type { RefObject } from "react";
import { createPortal } from "react-dom";
import { copyToClipboard } from "../api";
import { addHighlightNote, SEVERITY_LABEL, useNotes } from "../lib/notes";
import type { NoteSeverity } from "../lib/notes";
import { routeHref } from "../lib/router";
import { Icon } from "./Icon";
import { useReaderOverlayPosition } from "./ReaderPopover";
import "../styles/reader-rich.css";

export interface ReaderSelectionToolbarProps {
  containerRef: RefObject<HTMLElement | null>;
  currentFile: string;
  docLabel: string;
  onSyncRight?: (line: number) => void;
}

interface SelectedQuote {
  text: string;
  line: number;
  rect: DOMRect;
}

const PROSE_BLOCKED = "input, textarea, select, [role='toolbar'], .reader-sel-toolbar, .reader-popover, .reader-lightbox, .reader-eq-actions, .reader-float-actions, .para-gutter";
const elementFor = (node: Node) => node instanceof Element ? node : node.parentElement;

export function ReaderSelectionToolbar({ containerRef, currentFile, docLabel, onSyncRight }: ReaderSelectionToolbarProps) {
  const toolbarRef = useRef<HTMLDivElement>(null);
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const [selected, setSelected] = useState<SelectedQuote | null>(null);
  const [editing, setEditing] = useState(false);
  const [comment, setComment] = useState("");
  const [severity, setSeverity] = useState<NoteSeverity>("medium");
  const [feedback, setFeedback] = useState("");
  const formId = useId();
  const severityId = useId();
  const noteId = useId();
  const position = useReaderOverlayPosition(toolbarRef, selected?.rect ?? null);

  useEffect(() => {
    setSelected(null);
    setEditing(false);
    const container = containerRef.current;
    if (!container) return;
    function capture(event: Event) {
      if (event instanceof KeyboardEvent && event.key === "Escape") return;
      // A double-click is the "locate in PDF/source" gesture, not a quote selection.
      if (event instanceof MouseEvent && event.detail === 2) { setSelected(null); setEditing(false); return; }
      if (event.target instanceof Element && event.target.closest(PROSE_BLOCKED)) {
        setSelected(null); setEditing(false); return;
      }
      const selection = window.getSelection();
      if (!selection || selection.isCollapsed || !selection.rangeCount || selection.toString().trim().length < 2) {
        setSelected(null); setEditing(false); return;
      }
      const range = selection.getRangeAt(0);
      if (!container?.contains(range.startContainer) || !container.contains(range.endContainer)) {
        setSelected(null); setEditing(false); return;
      }
      const start = elementFor(range.startContainer);
      const end = elementFor(range.endContainer);
      if (start?.closest(PROSE_BLOCKED) || end?.closest(PROSE_BLOCKED) ||
          [...container.querySelectorAll(PROSE_BLOCKED)].some((element) => range.intersectsNode(element))) {
        setSelected(null); setEditing(false); return;
      }
      const source = start?.closest<HTMLElement>("[data-line]");
      const line = Number(source?.dataset.line);
      if (!source || !container.contains(source) || !Number.isSafeInteger(line) || line < 1) {
        setSelected(null); setEditing(false); return;
      }
      const rect = range.getBoundingClientRect();
      if (!rect.width && !rect.height) return;
      setSelected({ text: selection.toString().trim(), line, rect });
      setEditing(false); setComment(""); setSeverity("medium"); setFeedback("");
    }
    function closeOnOutside(event: PointerEvent) {
      if (event.target instanceof Node && (toolbarRef.current?.contains(event.target) || container?.contains(event.target))) return;
      setSelected(null); setEditing(false);
    }
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape" && toolbarRef.current) {
        event.preventDefault(); event.stopPropagation(); setSelected(null); setEditing(false);
      }
    }
    function closeOnScroll(event: Event) {
      if (event.target instanceof Node && toolbarRef.current?.contains(event.target)) return;
      // A viewport keyboard resize is handled by the positioning hook, not by dismissing the form.
      setSelected(null); setEditing(false);
    }
    container.addEventListener("mouseup", capture);
    container.addEventListener("keyup", capture);
    document.addEventListener("pointerdown", closeOnOutside);
    document.addEventListener("keydown", closeOnEscape);
    document.addEventListener("scroll", closeOnScroll, true);
    return () => {
      container.removeEventListener("mouseup", capture);
      container.removeEventListener("keyup", capture);
      document.removeEventListener("pointerdown", closeOnOutside);
      document.removeEventListener("keydown", closeOnEscape);
      document.removeEventListener("scroll", closeOnScroll, true);
    };
  }, [containerRef, currentFile]);
  useEffect(() => { if (editing) noteRef.current?.focus({ preventScroll: true }); }, [editing]);
  useEffect(() => {
    if (!feedback) return;
    const timer = window.setTimeout(() => setFeedback(""), 2200);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  if (!selected || typeof document === "undefined") return null;
  async function copyQuote() {
    if (!selected) return;
    try {
      await copyToClipboard(`“${selected.text}” (${currentFile}:${selected.line})`);
      setFeedback("已复制引用");
    } catch {
      setFeedback("复制失败，请重试");
    }
  }
  return createPortal(<div ref={toolbarRef} className="reader-sel-toolbar" style={position} role="group" aria-label="划词操作">
    <div className="reader-sel-actions">
      <button type="button" aria-expanded={editing} aria-controls={formId} onClick={() => setEditing(!editing)}><Icon name="pin" size={14} />高亮并批注</button>
      <button type="button" onClick={() => void copyQuote()}><Icon name="copy" size={14} />复制引用</button>
      {onSyncRight && <button type="button" onClick={() => onSyncRight(selected.line)}><Icon name="locate" size={14} />右侧定位</button>}
      <button type="button" aria-label="关闭划词工具" onClick={() => { setSelected(null); setEditing(false); }}><Icon name="x" size={14} /></button>
    </div>
    {editing && <form id={formId} className="reader-sel-form" onSubmit={(event) => {
      event.preventDefault();
      addHighlightNote({
        title: `${docLabel} · L${selected.line} · ${selected.text.slice(0, 40)}`,
        location: { file: currentFile, line: selected.line },
        quote: { file: currentFile, line: selected.line, text: selected.text },
        href: routeHref("reader", { file: currentFile, line: selected.line }), excerpt: selected.text,
      }, comment, severity);
      window.getSelection()?.removeAllRanges();
      setSelected(null); setEditing(false);
    }}>
      <blockquote>{selected.text}</blockquote>
      <label htmlFor={severityId}>优先级</label>
      <select id={severityId} value={severity} onChange={(event) => setSeverity(event.target.value as NoteSeverity)}>
        <option value="high">高</option><option value="medium">中</option><option value="low">低</option>
      </select>
      <label htmlFor={noteId}>批注（可选）</label>
      <textarea ref={noteRef} id={noteId} rows={3} value={comment} onChange={(event) => setComment(event.target.value)} />
      <div className="reader-sel-actions"><button type="submit">保存批注</button><button type="button" onClick={() => setEditing(false)}>取消</button></div>
    </form>}
    <span className="reader-copy-feedback" role="status">{feedback}</span>
  </div>, document.body);
}

/** Pass directly as MathText.noteHighlights; extra note metadata is available for a local detail UI. */
export function useParagraphHighlights(file: string, line: number) {
  return useNotes().filter((note) => note.kind === "highlight" && note.quote?.file === file && note.quote.line === line)
    .map((note) => ({ id: note.id, text: note.quote!.text, severity: note.severity, note: note.note, status: note.status }));
}

/** Optional inline detail UI; onOpenChecklist can connect the owner's existing drawer state. */
export function ReaderHighlightBar({ file, line, onOpenChecklist }: { file: string; line: number; onOpenChecklist?: (id: string) => void }) {
  const highlights = useParagraphHighlights(file, line);
  const [active, setActive] = useState<string | null>(null);
  const detailId = useId();
  const current = highlights.find((note) => note.id === active);
  if (!highlights.length) return null;
  return <div className="reader-highlight-bar">
    <div className="reader-sel-actions">{highlights.map((note) => <button key={note.id} type="button" aria-expanded={active === note.id} aria-controls={detailId} onClick={() => setActive(active === note.id ? null : note.id)}>
      <Icon name="pin" size={12} />{SEVERITY_LABEL[note.severity]} · {note.text.slice(0, 24)}{note.text.length > 24 ? "…" : ""}
    </button>)}</div>
    <div id={detailId} hidden={!current}>{current && <><blockquote>{current.text}</blockquote><p>{current.note || "（仅高亮，暂无批注）"}</p>
      {onOpenChecklist && <button type="button" onClick={() => onOpenChecklist(current.id)}>在审阅清单查看</button>}
    </>}</div>
  </div>;
}
