import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  copyToClipboard,
  fetchReaderSource,
  fetchSyncTexBackward,
  fetchSyncTexForward,
  figureImageUrl,
  readerPdfUrl,
} from "../api";
import { extractYearFromText } from "../lib/lightboxMeta";
import type { LightboxItem, PaperMeta } from "../lib/lightboxMeta";
import { toggleNote, useNotes } from "../lib/notes";
import { navigate, routeHref } from "../lib/router";
import { readStored, writeStored } from "../lib/storage";
import type {
  FigureItem,
  FiguresResponse,
  OutlineHeading,
  OverviewResponse,
  ReaderEquation,
  ReaderListBlock,
  ReaderParagraph,
  ReaderResponse,
  ReaderSourceResponse,
  SyncTexBox,
  TableItem,
  TableSegment,
  TablesResponse,
  TodoItem,
} from "../types";
import { Icon } from "./Icon";
import { ImageLightbox } from "./ImageLightbox";
import { LatexSourcePane } from "./LatexSourcePane";
import { MathText, formatCiteNumbers, splitCiteKeys } from "./MathText";
import type { ReaderRefInfo } from "./MathText";
import { NoteButton } from "./NoteButton";
import { ReaderEquationBlock } from "./ReaderEquationBlock";
import { ReaderFloatCard } from "./ReaderFloatCard";
import { ReaderPopover } from "./ReaderPopover";
import type { ReaderCiteItem, ReaderPopoverTarget } from "./ReaderPopover";
import {
  ReaderHighlightBar,
  ReaderSelectionToolbar,
} from "./ReaderSelectionToolbar";
import { PANE_DOM_ID, PANE_ICON, PANE_LABEL, PANE_ORDER, ReaderSplitPane, SINGLE_WIDTH_PRESETS, useReaderSplitState } from "./ReaderSplitPane";
import type { ComparePane } from "./ReaderSplitPane";

const PdfSyncPane = lazy(() => import("./PdfSyncPane").then(({ PdfSyncPane }) => ({ default: PdfSyncPane })));

interface ReaderViewProps {
  reader: ReaderResponse;
  overview: OverviewResponse;
  figures: FiguresResponse | null;
  tables: TablesResponse | null;
  file?: string;
  line?: number;
  longThreshold?: number;
  onOpenChecklist?: () => void;
}

type Block =
  | { kind: "heading"; line: number; endLine: number; heading: OutlineHeading }
  | { kind: "para"; line: number; endLine: number; para: ReaderParagraph; todos: TodoItem[] }
  | { kind: "list"; line: number; endLine: number; list: ReaderListBlock }
  | { kind: "equation"; line: number; endLine: number; equation: ReaderEquation }
  | { kind: "figure"; line: number; endLine: number; figure: FigureItem }
  | { kind: "table"; line: number; endLine: number; table: TableItem }
  | { kind: "todo"; line: number; endLine: number; todo: TodoItem };

interface LabelTarget {
  kind: "figure" | "table" | "equation";
  id: string;
  number: string;
  file: string;
  line: number;
  figure?: FigureItem;
  table?: TableItem;
  equation?: ReaderEquation;
}

interface ReaderPrefs {
  size: "s" | "m" | "l";
  font: "serif" | "sans";
  insights: boolean;
  outlineCollapsed: boolean;
  scrollFollow: boolean;
}

const PREFS_KEY = "thesis-lens:reader-prefs";
const LONG_SENTENCE = 120;
const SENTENCE_RE = /[^。！？；!?;]+[。！？；!?;]?/g;
const TOKEN_STRIP_RE = /#([A-Za-z][\w-]*:[\w:.-]*[\w])|\[([A-Za-z][\w:.-]*(?:\s*,\s*[A-Za-z][\w:.-]*)*)\]/g;
/** Double-clicks on these never trigger forward sync (they have their own click semantics). */
const DBL_IGNORE = "button, a, input, select, textarea, summary, label, .cite-chip, .ref-chip, .reader-hl-note, .para-gutter, .reader-eq-actions, .reader-float-actions";
const FLASH_MS = 1000;

function headingDepth(level: OutlineHeading["level"]): number {
  return level === "chapter" ? 0 : level === "section" ? 1 : level === "subsection" ? 2 : 3;
}

function splitSentences(text: string): string[] {
  return text.match(SENTENCE_RE) ?? [text];
}

function visibleLength(sentence: string): number {
  return sentence.replace(TOKEN_STRIP_RE, "").replace(/\s+/g, "").length;
}

export function ReaderView({
  reader,
  overview,
  figures,
  tables,
  file,
  line,
  longThreshold = 450,
  onOpenChecklist,
}: ReaderViewProps) {
  const [prefs, setPrefs] = useState<ReaderPrefs>(() => ({
    size: "m",
    font: "serif",
    insights: true,
    outlineCollapsed: false,
    scrollFollow: false,
    ...readStored<Partial<ReaderPrefs>>(PREFS_KEY, {}),
  }));
  const [query, setQuery] = useState("");
  const [hitIdx, setHitIdx] = useState(0);
  const [hitCount, setHitCount] = useState(0);
  const [activeHeading, setActiveHeading] = useState<number | null>(null);
  const [flashLine, setFlashLine] = useState<number | null>(null);
  const [copied, setCopied] = useState<number | null>(null);
  const split = useReaderSplitState(reader.pdf?.available ? "pdf" : "source");
  const panes = split.panes;
  const readerVisible = panes.includes("reader");
  const sourceVisible = panes.includes("source");
  const pdfVisible = panes.includes("pdf");
  const isDual = panes.length === 2;
  /** Reader line to focus once the reading pane has been revealed by a layout switch. */
  const [pendingFocus, setPendingFocus] = useState<{ line: number; key: number } | null>(null);
  const [typoOpen, setTypoOpen] = useState(false);
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);
  const typoRef = useRef<HTMLDivElement | null>(null);
  const flashTimer = useRef<number | null>(null);
  const flashFrame = useRef<number | null>(null);

  // SyncTeX & right-pane state
  const [syncBoxes, setSyncBoxes] = useState<SyncTexBox[]>([]);
  const [syncTargetPage, setSyncTargetPage] = useState<number | null>(null);
  const [syncPulseKey, setSyncPulseKey] = useState(0);
  const [syncRequestedAt, setSyncRequestedAt] = useState(0);
  const [syncStatus, setSyncStatus] = useState<string | null>(null);
  const [sourceActiveLine, setSourceActiveLine] = useState<number | null>(null);
  const [sourceActiveEndLine, setSourceActiveEndLine] = useState<number | null>(null);
  const [sourcePulseKey, setSourcePulseKey] = useState(0);
  const [sourceData, setSourceData] = useState<ReaderSourceResponse | null>(null);
  const [sourceLoading, setSourceLoading] = useState(false);
  const [sourceError, setSourceError] = useState<string | null>(null);

  // Popover state
  const [popover, setPopover] = useState<ReaderPopoverTarget | null>(null);
  const [popoverPinned, setPopoverPinned] = useState(false);
  const hoverCloseTimer = useRef<number | null>(null);

  const bodyRef = useRef<HTMLDivElement | null>(null);
  const suppressFollowUntilRef = useRef(0);
  const notes = useNotes();

  useEffect(() => writeStored(PREFS_KEY, prefs), [prefs]);

  const docs = useMemo(() => {
    const seen = new Map<string, { file: string; label: string; number: number | null; zone: string }>();
    const withContent = new Set([
      ...reader.paragraphs.map((p) => p.file),
      ...reader.outline.map((h) => h.file),
      ...(reader.equations ?? []).map((e) => e.file),
      ...(reader.lists ?? []).map((l) => l.file),
    ]);
    for (const ch of reader.chapters) {
      if (!withContent.has(ch.file)) continue;
      const prev = seen.get(ch.file);
      if (!prev || (prev.number === null && ch.number !== null)) {
        seen.set(ch.file, {
          file: ch.file,
          number: ch.number,
          zone: ch.zone,
          label: `${ch.number !== null ? `第${ch.number}章 ` : ""}${ch.title}`,
        });
      }
    }
    return [...seen.values()];
  }, [reader]);

  const currentFile = useMemo(() => {
    if (file && docs.some((d) => d.file === file)) return file;
    return (docs.find((d) => d.number !== null) ?? docs[0])?.file ?? "";
  }, [file, docs]);
  const docIdx = docs.findIndex((d) => d.file === currentFile);
  const doc = docs[docIdx];

  const labels = useMemo(() => {
    const map = new Map<string, LabelTarget>();
    for (const f of figures?.figures ?? []) {
      for (const l of f.labels) {
        map.set(l, { kind: "figure", id: f.id, number: f.number, file: f.file, line: f.line, figure: f });
      }
    }
    for (const t of tables?.tables ?? []) {
      for (const l of t.labels) {
        map.set(l, { kind: "table", id: t.id, number: t.number, file: t.file, line: t.line, table: t });
      }
    }
    for (const eq of reader.equations ?? []) {
      for (const l of eq.labels) {
        map.set(l, {
          kind: "equation",
          id: eq.id,
          number: eq.number ?? `L${eq.line}`,
          file: eq.file,
          line: eq.line,
          equation: eq,
        });
      }
    }
    return map;
  }, [figures, tables, reader.equations]);

  const highlightByLine = useMemo(() => {
    const map = new Map<number, Array<{ id: string; text: string; severity: "high" | "medium" | "low" }>>();
    for (const n of notes) {
      if (n.kind !== "highlight" || !n.quote || n.quote.file !== currentFile) continue;
      const list = map.get(n.quote.line) ?? [];
      list.push({ id: n.id, text: n.quote.text, severity: n.severity });
      map.set(n.quote.line, list);
    }
    return map;
  }, [notes, currentFile]);

  const { blocks, headings, stats } = useMemo(() => {
    const hs = reader.outline.filter((h) => h.file === currentFile);
    const paras = reader.paragraphs.filter((p) => p.file === currentFile);
    const eqs = (reader.equations ?? []).filter((e) => e.file === currentFile);
    const listBlocks = (reader.lists ?? []).filter((l) => l.file === currentFile);
    const todos = overview.todos.filter((t) => t.file === currentFile);
    const placed = new Set<string>();
    const out: Block[] = [];

    for (const h of hs) {
      out.push({ kind: "heading", line: h.line, endLine: h.line, heading: h });
    }
    for (const p of paras) {
      const inside = todos.filter((t) => t.line >= p.line && t.line <= p.end_line);
      inside.forEach((t) => placed.add(t.id));
      out.push({ kind: "para", line: p.line, endLine: p.end_line, para: p, todos: inside });
    }
    for (const lb of listBlocks) {
      out.push({ kind: "list", line: lb.line, endLine: lb.end_line, list: lb });
    }
    for (const eq of eqs) {
      out.push({ kind: "equation", line: eq.line, endLine: eq.end_line, equation: eq });
    }
    for (const t of todos) {
      if (!placed.has(t.id)) out.push({ kind: "todo", line: t.line, endLine: t.line, todo: t });
    }
    for (const f of figures?.figures ?? []) {
      if (f.file === currentFile) out.push({ kind: "figure", line: f.line, endLine: f.line, figure: f });
    }
    for (const t of tables?.tables ?? []) {
      if (t.file === currentFile) out.push({ kind: "table", line: t.line, endLine: t.line, table: t });
    }

    const order: Record<Block["kind"], number> = {
      heading: 0,
      todo: 1,
      para: 2,
      list: 2,
      equation: 2,
      figure: 3,
      table: 3,
    };
    out.sort((a, b) => a.line - b.line || order[a.kind] - order[b.kind]);

    let longParas = 0;
    let longSentences = 0;
    let chars = 0;
    for (const p of paras) {
      chars += p.char_count;
      if (p.char_count > longThreshold) longParas += 1;
      longSentences += splitSentences(p.text).filter((s) => visibleLength(s) > LONG_SENTENCE).length;
    }
    for (const lb of listBlocks) {
      for (const item of lb.items) {
        longSentences += splitSentences(item.text).filter((s) => visibleLength(s) > LONG_SENTENCE).length;
      }
    }
    return {
      blocks: out,
      headings: hs,
      stats: {
        chars,
        paragraphs: paras.length,
        longParas,
        longSentences,
        equations: eqs.length,
        figures: out.filter((b) => b.kind === "figure").length,
        tables: out.filter((b) => b.kind === "table").length,
        todos: todos.length,
      },
    };
  }, [reader, overview.todos, figures, tables, currentFile, longThreshold]);

  const paperMeta = useMemo<PaperMeta>(
    () => ({
      year: extractYearFromText(overview.updated_at),
      venue: "Thesis",
      title: overview.project.name,
    }),
    [overview.updated_at, overview.project.name],
  );

  const chapterLightboxItems = useMemo<LightboxItem[]>(() => {
    const rev = figures?.revision ?? 0;
    const out: LightboxItem[] = [];
    for (const b of blocks) {
      if (b.kind !== "figure") continue;
      for (const a of b.figure.assets) {
        if (!a.exists || !a.asset_id) continue;
        out.push({
          id: `${b.figure.id}::${a.asset_id}`,
          src: figureImageUrl(a.asset_id, 300, rev),
          figureLabel: `图 ${b.figure.number}`,
          caption: b.figure.caption_zh || b.figure.caption_en || "",
          subcaption: a.subcaption || "",
          alt: a.subcaption || b.figure.caption_zh || b.figure.caption_en || a.filename,
          filenameHint: a.filename,
        });
      }
    }
    return out;
  }, [blocks, figures?.revision]);

  const openChapterLightbox = useCallback(
    (figureId: string, assetId: string) => {
      const idx = chapterLightboxItems.findIndex((x) => x.id === `${figureId}::${assetId}`);
      if (idx >= 0) setLightboxIdx(idx);
    },
    [chapterLightboxItems],
  );

  const q = query.trim().toLowerCase();

  // Count search hits after render and keep the active one in view.
  useLayoutEffect(() => {
    const marks = bodyRef.current?.querySelectorAll<HTMLElement>("mark.reader-hit, mark.hl") ?? [];
    setHitCount(marks.length);
    marks.forEach((m, i) => m.classList.toggle("is-current", i === hitIdx));
    if (marks.length && q) {
      marks[Math.min(hitIdx, marks.length - 1)]?.scrollIntoView({ block: "center", behavior: "smooth" });
    }
  }, [q, hitIdx, blocks]);

  useEffect(() => setHitIdx(0), [q, currentFile]);

  const focusLeftLine = useCallback(
    (targetLine: number) => {
      if (!bodyRef.current) return;
      const direct = bodyRef.current.querySelector<HTMLElement>(`[data-line="${targetLine}"]`);
      let chosen = direct;
      let chosenLine = targetLine;
      if (!chosen) {
        const candidates = blocks.filter((b) => b.line <= targetLine);
        const containing =
          blocks.find((b) => b.line <= targetLine && b.endLine >= targetLine) ??
          candidates[candidates.length - 1] ??
          blocks[0];
        if (!containing) return;
        chosenLine = containing.line;
        chosen = bodyRef.current.querySelector<HTMLElement>(`[data-line="${containing.line}"]`);
      }
      if (chosen) {
        chosen.scrollIntoView({ block: "center", behavior: "smooth" });
        // Restart the double flash even when the same block is targeted twice in a row.
        if (flashTimer.current !== null) window.clearTimeout(flashTimer.current);
        if (flashFrame.current !== null) window.cancelAnimationFrame(flashFrame.current);
        setFlashLine(null);
        flashFrame.current = window.requestAnimationFrame(() => {
          flashFrame.current = null;
          setFlashLine(chosenLine);
          flashTimer.current = window.setTimeout(() => {
            flashTimer.current = null;
            setFlashLine((cur) => (cur === chosenLine ? null : cur));
          }, FLASH_MS);
        });
      }
    },
    [blocks],
  );

  useEffect(() => () => {
    if (flashTimer.current !== null) window.clearTimeout(flashTimer.current);
    if (flashFrame.current !== null) window.cancelAnimationFrame(flashFrame.current);
  }, []);

  // Deep-link: scroll to the block that contains the requested line.
  useEffect(() => {
    if (!line || !bodyRef.current) return;
    const t = window.setTimeout(() => focusLeftLine(line), 40);
    return () => window.clearTimeout(t);
  }, [line, currentFile, focusLeftLine]);

  useEffect(() => {
    if (!line) window.scrollTo({ top: 0 });
  }, [currentFile, line]);

  // Load LaTeX source whenever the source pane is part of the layout.
  useEffect(() => {
    if (!sourceVisible || !currentFile) return;
    let cancelled = false;
    setSourceLoading(true);
    setSourceError(null);
    fetchReaderSource(currentFile)
      .then((res) => {
        if (!cancelled) setSourceData(res);
      })
      .catch((err) => {
        if (!cancelled) setSourceError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancelled) setSourceLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [sourceVisible, currentFile, reader.revision]);

  // Track the heading currently in view for the outline.
  useEffect(() => {
    const root = bodyRef.current;
    if (!root || !("IntersectionObserver" in window)) return;
    const els = [...root.querySelectorAll<HTMLElement>("[data-heading-line]")];
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.filter((e) => e.isIntersecting);
        if (visible.length) {
          const top = visible.sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
          setActiveHeading(Number(top.target.getAttribute("data-heading-line")));
        }
      },
      { rootMargin: "-12% 0px -70% 0px" },
    );
    els.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [blocks]);

  /** Forward SyncTeX: locate a source line of the current chapter on the PDF and double-flash it. */
  const queryPdf = useCallback(
    async (targetLine: number, silent?: boolean) => {
      if (!reader.pdf?.synctex_available) {
        if (!silent) setSyncStatus("SyncTeX 不可用（请检查 main.synctex.gz）");
        return;
      }
      try {
        if (!silent) setSyncStatus(`正在定位 ${currentFile}:${targetLine}…`);
        const res = await fetchSyncTexForward(currentFile, targetLine, 1);
        if (res.boxes.length > 0) {
          setSyncBoxes(res.boxes);
          setSyncTargetPage(res.page);
          setSyncRequestedAt(Date.now());
          setSyncPulseKey((k) => k + 1);
          setSyncStatus(`已定位至第 ${res.page} 页（${currentFile}:${targetLine}）`);
        } else if (!silent) {
          setSyncStatus(`SyncTeX 未返回 ${currentFile}:${targetLine} 的页坐标`);
        }
      } catch (err) {
        if (!silent) {
          setSyncStatus(`SyncTeX 查询失败：${err instanceof Error ? err.message : String(err)}`);
        }
      }
    },
    [currentFile, reader.pdf?.synctex_available],
  );

  // Compare pane to unfold from the single reading column: last one used next to it, else PDF.
  const preferredCompare: ComparePane = !reader.pdf?.available ? "source" : split.lastCompare ?? "pdf";

  const handleForwardSync = useCallback(
    async (targetLine: number, options?: { openPane?: boolean; endLine?: number; silent?: boolean }) => {
      const openPane = options?.openPane ?? true;
      let showPdf = pdfVisible;
      if (openPane && readerVisible && panes.length === 1) {
        // Only the reading text is showing: unfold the preferred comparison pane next to it.
        split.reveal(preferredCompare, "reader");
        showPdf = preferredCompare === "pdf";
      }
      setSourceActiveLine(targetLine);
      setSourceActiveEndLine(options?.endLine ?? targetLine);
      setSourcePulseKey((k) => k + 1);
      if (showPdf) await queryPdf(targetLine, options?.silent);
    },
    [pdfVisible, readerVisible, panes.length, preferredCompare, split.reveal, queryPdf],
  );

  const blockDoubleClick = useCallback(
    (targetLine: number, endLine?: number) => (event: React.MouseEvent<HTMLElement>) => {
      if (event.target instanceof Element && event.target.closest(DBL_IGNORE)) return;
      event.stopPropagation();
      // The native double-click word selection is not a quote; drop it.
      window.getSelection()?.removeAllRanges();
      void handleForwardSync(targetLine, { openPane: true, endLine: endLine ?? targetLine });
    },
    [handleForwardSync],
  );

  const handleBackwardSync = useCallback(
    async (page: number, xPt: number, yPt: number) => {
      try {
        setSyncStatus(`正在反查第 ${page} 页…`);
        const res = await fetchSyncTexBackward(page, xPt, yPt);
        if (!res.file || !res.line) {
          setSyncStatus(`第 ${page} 页该位置暂无对应的源码行`);
          return;
        }
        suppressFollowUntilRef.current = Date.now() + 1200;
        setSyncStatus(`已定位至 ${res.file}:${res.line}`);
        setSourceActiveLine(res.line);
        setSourceActiveEndLine(res.line);
        setSourcePulseKey((k) => k + 1);
        const known = res.file === currentFile || docs.some((d) => d.file === res.file);
        // Pure PDF has nothing to point at: unfold the reading text beside it (精读 | PDF).
        const revealReader = !readerVisible && !sourceVisible && known;
        if (revealReader) split.reveal("reader", "pdf");
        if (res.file === currentFile) {
          if (readerVisible) focusLeftLine(res.line);
          else if (revealReader) setPendingFocus({ line: res.line, key: Date.now() });
        } else if (known) {
          // Other chapter: switch first; reader deep-link and the source reload follow the route.
          navigate("reader", { file: res.file, line: res.line });
        }
      } catch (err) {
        setSyncStatus(`反查失败：${err instanceof Error ? err.message : String(err)}`);
      }
    },
    [currentFile, docs, focusLeftLine, readerVisible, sourceVisible, split.reveal],
  );

  // Focus the reading text once a layout switch has made it visible.
  useEffect(() => {
    if (!pendingFocus || !readerVisible) return;
    const timer = window.setTimeout(() => {
      focusLeftLine(pendingFocus.line);
      setPendingFocus(null);
    }, 40);
    return () => window.clearTimeout(timer);
  }, [pendingFocus, readerVisible, focusLeftLine]);

  // The typography menu only concerns the reading text.
  useEffect(() => {
    if (!readerVisible) setTypoOpen(false);
  }, [readerVisible]);

  // Optional scroll-follow mode (reading text + one comparison pane): sync to the topmost visible block (400ms debounce).
  useEffect(() => {
    if (!readerVisible || !isDual || !prefs.scrollFollow || !bodyRef.current) return;
    const root = bodyRef.current;
    let timer: number | null = null;
    const observer = new IntersectionObserver(
      (entries) => {
        if (Date.now() < suppressFollowUntilRef.current) return;
        const visible = entries.filter((e) => e.isIntersecting);
        if (!visible.length) return;
        const top = visible.sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
        const ln = Number(top.target.getAttribute("data-line"));
        if (!Number.isSafeInteger(ln) || ln < 1) return;
        if (timer !== null) window.clearTimeout(timer);
        timer = window.setTimeout(() => {
          void handleForwardSync(ln, { openPane: false, silent: true });
        }, 400);
      },
      { rootMargin: "-15% 0px -70% 0px" },
    );
    const items = root.querySelectorAll<HTMLElement>("[data-line]");
    items.forEach((el) => observer.observe(el));
    return () => {
      if (timer !== null) window.clearTimeout(timer);
      observer.disconnect();
    };
  }, [readerVisible, isDual, prefs.scrollFollow, blocks, handleForwardSync]);

  // Popover builders & hover coordination
  const cancelPopoverClose = useCallback(() => {
    if (hoverCloseTimer.current !== null) {
      window.clearTimeout(hoverCloseTimer.current);
      hoverCloseTimer.current = null;
    }
  }, []);

  const schedulePopoverClose = useCallback(() => {
    if (popoverPinned) return;
    cancelPopoverClose();
    hoverCloseTimer.current = window.setTimeout(() => {
      setPopover(null);
    }, 150);
  }, [popoverPinned, cancelPopoverClose]);

  const buildPopoverTarget = useCallback(
    (info: ReaderRefInfo): ReaderPopoverTarget | null => {
      if (info.kind === "cite") {
        const keys = splitCiteKeys(info.target);
        const cites: ReaderCiteItem[] = keys
          .map((key) => ({ key, bib: reader.bib_map?.[key] }))
          .sort((a, b) => (a.bib?.cite_number ?? Infinity) - (b.bib?.cite_number ?? Infinity));
        const first = cites[0];
        const anyFound = cites.some((c) => c.bib);
        return {
          kind: anyFound ? "cite" : "missing_cite",
          anchorRect: info.rect,
          bib: first?.bib,
          citeKey: info.target,
          cites,
        };
      }
      const target = labels.get(info.target);
      if (!target) return null;
      if (target.kind === "figure" && target.figure) {
        return {
          kind: "figure",
          anchorRect: info.rect,
          figure: target.figure,
          revision: figures?.revision ?? 0,
        };
      }
      if (target.kind === "table" && target.table) {
        return { kind: "table", anchorRect: info.rect, table: target.table };
      }
      if (target.kind === "equation" && target.equation) {
        return { kind: "equation", anchorRect: info.rect, equation: target.equation };
      }
      return null;
    },
    [labels, reader.bib_map, figures?.revision],
  );

  const handleRefHover = useCallback(
    (info: ReaderRefInfo) => {
      // Citations are click-only; figure/table/equation refs keep hover previews.
      if (popoverPinned || info.kind === "cite") return;
      cancelPopoverClose();
      const built = buildPopoverTarget(info);
      if (built) setPopover(built);
    },
    [popoverPinned, cancelPopoverClose, buildPopoverTarget],
  );

  const handleRefClick = useCallback(
    (info: ReaderRefInfo, event: React.MouseEvent) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      cancelPopoverClose();
      const built = buildPopoverTarget(info);
      if (!built) return;
      setPopover((prev) => {
        if (popoverPinned && prev?.kind === built.kind && prev.anchorRect.top === built.anchorRect.top && prev.anchorRect.left === built.anchorRect.left) {
          setPopoverPinned(false);
          return null;
        }
        setPopoverPinned(true);
        return built;
      });
    },
    [cancelPopoverClose, buildPopoverTarget, popoverPinned],
  );

  const resolveRefChip = useCallback(
    (label: string, kind: "ref" | "eqref") => {
      const target = labels.get(label);
      if (!target) {
        return {
          labelText: kind === "eqref" ? `(${label})` : label,
          chipKind: "other" as const,
        };
      }
      if (target.kind === "figure") {
        return {
          labelText: `图 ${target.number}`,
          chipKind: "figure" as const,
          href: routeHref("figures", { focus: target.id }),
        };
      }
      if (target.kind === "table") {
        return {
          labelText: `表 ${target.number}`,
          chipKind: "table" as const,
          href: routeHref("tables", { focus: target.id }),
        };
      }
      return {
        labelText: `式 (${target.number})`,
        chipKind: "equation" as const,
      };
    },
    [labels],
  );

  const resolveCite = useCallback(
    (keys: string[]) => {
      const entries = keys.map((key) => reader.bib_map?.[key]);
      const label = formatCiteNumbers(entries.map((e) => e?.cite_number));
      const title = keys
        .map((key, i) => {
          const e = entries[i];
          return e ? `${typeof e.cite_number === "number" ? `[${e.cite_number}] ` : ""}${e.title || key}` : `未找到：${key}`;
        })
        .join("\n");
      return { label, title };
    },
    [reader.bib_map],
  );

  const jumpToRefLocation = useCallback(
    (targetLine: number) => {
      if (!popover) return;
      const targetFile =
        popover.figure?.file ??
        popover.table?.file ??
        popover.equation?.file ??
        currentFile;
      if (targetFile === currentFile) {
        focusLeftLine(targetLine);
      } else {
        navigate("reader", { file: targetFile, line: targetLine });
      }
    },
    [popover, currentFile, focusLeftLine],
  );

  const pinPopoverNote = useCallback(() => {
    if (!popover) return;
    if (popover.figure) {
      const f = popover.figure;
      toggleNote({
        id: `figure:${f.id}`,
        kind: "figure",
        title: `图 ${f.number} ${f.caption_zh || f.caption_en}`.trim(),
        location: { file: f.file, line: f.line },
        href: routeHref("figures", { focus: f.id }),
      });
    } else if (popover.table) {
      const t = popover.table;
      toggleNote({
        id: `table:${t.id}`,
        kind: "table",
        title: `表 ${t.number} ${t.caption_zh || t.caption_en}`.trim(),
        location: { file: t.file, line: t.line },
        href: routeHref("tables", { focus: t.id }),
      });
    } else if (popover.equation) {
      const eq = popover.equation;
      toggleNote({
        id: `eq:${eq.id}`,
        kind: "paragraph",
        title: `式 (${eq.number ?? `L${eq.line}`})`,
        location: { file: eq.file, line: eq.line },
        href: routeHref("reader", { file: eq.file, line: eq.line }),
        excerpt: eq.latex.slice(0, 140),
      });
    } else {
      const keys = popover.cites?.map((c) => c.key) ?? [popover.citeKey ?? popover.bib?.key ?? "unknown"];
      const key = keys.join(",");
      const numbers = popover.cites ? formatCiteNumbers(popover.cites.map((c) => c.bib?.cite_number)) : "";
      toggleNote({
        id: `cite:${key}`,
        kind: "custom",
        title: `引文 ${numbers} ${keys.join(", ")}${keys.length === 1 && popover.bib?.title ? ` ${popover.bib.title}` : ""}`.replace(/\s+/g, " ").trim(),
        href: routeHref("citations"),
      });
    }
    setPopoverPinned(false);
    setPopover(null);
    onOpenChecklist?.();
  }, [popover, onOpenChecklist]);

  // Light-dismiss for the typography panel (outside press or Escape).
  useEffect(() => {
    if (!typoOpen) return;
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && typoRef.current?.contains(event.target)) return;
      setTypoOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setTypoOpen(false);
      typoRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [typoOpen]);

  const goDoc = (target: string) => navigate("reader", { file: target });

  const copyLoc = async (ln: number) => {
    await copyToClipboard(`${currentFile}:${ln}`);
    setCopied(ln);
    window.setTimeout(() => setCopied((c) => (c === ln ? null : c)), 1300);
  };

  if (!doc) {
    return <div className="empty-state">当前论文没有可阅读的正文段落。</div>;
  }

  const outlineNav = (
    <nav className="outline" aria-label="本章大纲">
      <div className="outline-title">大纲</div>
      {headings.length === 0 ? (
        <div className="muted xsmall">此文件没有章节标题</div>
      ) : (
        <ol>
          {headings.map((h) => (
            <li key={`${h.line}-${h.title}`} className={`depth-${headingDepth(h.level)}`}>
              <a
                href={routeHref("reader", { file: currentFile, line: h.line })}
                aria-current={activeHeading === h.line ? "location" : undefined}
                onClick={(e) => {
                  e.preventDefault();
                  if (readerVisible) focusLeftLine(h.line);
                  // Pure source / pure PDF: the outline drives the visible pane directly.
                  if (sourceVisible || pdfVisible) void handleForwardSync(h.line, { openPane: false });
                }}
              >
                {h.title}
              </a>
            </li>
          ))}
        </ol>
      )}
    </nav>
  );

  const renderSegments = (segs: TableSegment[] | undefined, fallbackText: string, ln: number) => (
    <MathText
      segments={segs?.length ? segs : [{ type: "text", value: fallbackText }]}
      highlight={q}
      resolveRef={resolveRefChip}
      onRefHover={handleRefHover}
      onRefLeave={schedulePopoverClose}
      onRefClick={handleRefClick}
      resolveCite={resolveCite}
      noteHighlights={highlightByLine.get(ln)}
      onNoteHighlightClick={() => onOpenChecklist?.()}
    />
  );

  const pdfMeta = reader.pdf ?? {
    available: false,
    filename: null,
    size_bytes: 0,
    mtime_ns: 0,
    page_count: null,
    synctex_available: false,
  };

  const viewName = panes.map((x) => PANE_LABEL[x]).join(" | ");

  const controlBar = (
    <div className="reader-bar" role="toolbar" aria-label="精读控制栏">
      <div className="reader-bar-start">
        <button
          type="button"
          className="reader-bar-btn"
          aria-pressed={!prefs.outlineCollapsed}
          aria-label={prefs.outlineCollapsed ? "展开目录" : "收起目录"}
          title={prefs.outlineCollapsed ? "展开目录" : "收起目录"}
          onClick={() => setPrefs((p) => ({ ...p, outlineCollapsed: !p.outlineCollapsed }))}
        >
          <Icon name="sidebar" size={16} />
          <span className="reader-bar-label">{prefs.outlineCollapsed ? "展开目录" : "目录"}</span>
        </button>
        {prefs.outlineCollapsed && (
          <select
            className="reader-bar-doc"
            value={currentFile}
            onChange={(e) => goDoc(e.target.value)}
            aria-label="切换章节文档"
          >
            {docs.map((d) => (
              <option key={d.file} value={d.file}>
                {d.label}
              </option>
            ))}
          </select>
        )}
        {!readerVisible && !prefs.outlineCollapsed && (
          <span className="reader-bar-context" title={`${doc.label} · ${currentFile}`}>
            <span className="reader-bar-context-doc">{doc.label}</span>
            <span className="reader-bar-context-view">{viewName}</span>
          </span>
        )}
        {readerVisible && (
        <div className="reader-search">
          <Icon name="search" size={14} />
          <input
            type="search"
            value={query}
            placeholder="在本章中查找"
            aria-label="在本章中查找"
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && hitCount) {
                e.preventDefault();
                setHitIdx((i) => (e.shiftKey ? (i - 1 + hitCount) % hitCount : (i + 1) % hitCount));
              }
            }}
          />
          {q && (
            <span className="reader-search-count mono" role="status">
              {hitCount ? `${Math.min(hitIdx + 1, hitCount)}/${hitCount}` : "0"}
            </span>
          )}
          {q && (
            <>
              <button
                type="button"
                className="reader-bar-icon is-small"
                aria-label="上一个匹配"
                disabled={!hitCount}
                onClick={() => setHitIdx((i) => (i - 1 + hitCount) % hitCount)}
              >
                <Icon name="up" size={14} />
              </button>
              <button
                type="button"
                className="reader-bar-icon is-small"
                aria-label="下一个匹配"
                disabled={!hitCount}
                onClick={() => setHitIdx((i) => (i + 1) % hitCount)}
              >
                <Icon name="down" size={14} />
              </button>
            </>
          )}
        </div>
        )}
      </div>
      <div className="reader-bar-end">
        {readerVisible && (
        <div className="reader-typo" ref={typoRef}>
          <button
            type="button"
            className="reader-bar-btn"
            aria-expanded={typoOpen}
            aria-controls="reader-typo-panel"
            onClick={() => setTypoOpen((v) => !v)}
            title="排版设置"
          >
            <Icon name="typography" size={16} />
            <span className="reader-bar-label">排版</span>
          </button>
          {typoOpen && (
            <div id="reader-typo-panel" className="reader-typo-panel" role="group" aria-label="排版设置">
              <div className="reader-typo-row">
                <span>字号</span>
                <div className="segmented" role="group" aria-label="字号">
                  {(["s", "m", "l"] as const).map((sz) => (
                    <button key={sz} type="button" aria-pressed={prefs.size === sz} onClick={() => setPrefs((p) => ({ ...p, size: sz }))}>
                      {sz === "s" ? "小" : sz === "m" ? "中" : "大"}
                    </button>
                  ))}
                </div>
              </div>
              <div className="reader-typo-row">
                <span>字体</span>
                <div className="segmented" role="group" aria-label="字体">
                  <button type="button" aria-pressed={prefs.font === "serif"} onClick={() => setPrefs((p) => ({ ...p, font: "serif" }))}>
                    宋体
                  </button>
                  <button type="button" aria-pressed={prefs.font === "sans"} onClick={() => setPrefs((p) => ({ ...p, font: "sans" }))}>
                    黑体
                  </button>
                </div>
              </div>
              {split.wide && panes.length === 1 && readerVisible && (
                <div className="reader-typo-row">
                  <span>栏宽</span>
                  <div className="segmented" role="group" aria-label="单栏阅读宽度">
                    {SINGLE_WIDTH_PRESETS.map((opt) => (
                      <button
                        key={opt.label}
                        type="button"
                        aria-pressed={split.singleWidth === opt.val}
                        onClick={() => split.setSingleWidth(opt.val)}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <label className="reader-typo-row reader-typo-switch">
                <span>可读性提示</span>
                <input
                  type="checkbox"
                  role="switch"
                  checked={prefs.insights}
                  onChange={(e) => setPrefs((p) => ({ ...p, insights: e.target.checked }))}
                />
              </label>
              <p className="reader-typo-hint">双击正文任意段落、公式或图表，可在对照栏（PDF / 源码）中定位；仅精读时会自动展开上次的对照栏。</p>
            </div>
          )}
        </div>
        )}
        <div className={`reader-mode-seg${isDual ? " is-dual" : ""}`} role="group" aria-label={`视图：${viewName}`}>
          {PANE_ORDER.map((pane) => {
            const noPdf = pane === "pdf" && !pdfMeta.available;
            return (
              <button
                key={pane}
                type="button"
                aria-pressed={panes.includes(pane)}
                aria-controls={PANE_DOM_ID[pane]}
                onClick={() => split.toggle(pane)}
                title={`${split.describe(pane)}${noPdf ? "（尚无已编译 PDF）" : ""}`}
              >
                <Icon name={PANE_ICON[pane]} size={15} />
                <span>{PANE_LABEL[pane]}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );

  const leftReadingColumn = (
    <div className="reader-main">
      <header className="reader-head">
        <div className="eyebrow mono">{currentFile}</div>
        <h1>{doc.label}</h1>
        <dl className="reader-stats">
          <div><dt>字数</dt><dd>{stats.chars.toLocaleString("en-US")}</dd></div>
          <div><dt>段落</dt><dd>{stats.paragraphs}</dd></div>
          <div><dt>公式</dt><dd>{stats.equations}</dd></div>
          <div className={stats.longParas ? "is-warn" : ""}><dt>超长段 &gt;{longThreshold}</dt><dd>{stats.longParas}</dd></div>
          <div className={stats.longSentences ? "is-warn" : ""}><dt>长句 &gt;{LONG_SENTENCE}</dt><dd>{stats.longSentences}</dd></div>
          <div><dt>图 / 表</dt><dd>{stats.figures} / {stats.tables}</dd></div>
          <div className={stats.todos ? "is-alert" : ""}><dt>待补</dt><dd>{stats.todos}</dd></div>
        </dl>
      </header>

      <div className="reader-body" ref={bodyRef}>
        {blocks.map((b) => {
          const flash = flashLine === b.line ? "is-flash" : "";
          if (b.kind === "heading") {
            const depth = headingDepth(b.heading.level);
            if (depth === 0) return null;
            const Tag = depth === 1 ? "h2" : depth === 2 ? "h3" : "h4";
            return (
              <Tag
                key={`h-${b.line}`}
                className={`reader-h depth-${depth} ${flash}`}
                data-line={b.line}
                onDoubleClick={blockDoubleClick(b.line)}
                data-heading-line={b.line}
                id={`h-${b.line}`}
              >
                {b.heading.title}
              </Tag>
            );
          }
          if (b.kind === "para") {
            const p = b.para;
            const isLong = p.char_count > longThreshold;
            const longSents = splitSentences(p.text).filter((s) => visibleLength(s) > LONG_SENTENCE);
            return (
              <div
                key={`p-${p.line}`}
                className={`reader-para ${isLong ? "is-long" : ""} ${b.todos.length ? "has-todo" : ""} ${flash}`}
                data-line={p.line}
                onDoubleClick={blockDoubleClick(p.line, p.end_line)}
              >
                <div className="para-gutter">
                  <button
                    type="button"
                    className="line-btn mono"
                    title={`复制 ${currentFile}:${p.line}`}
                    onClick={() => void copyLoc(p.line)}
                  >
                    {copied === p.line ? "已复制" : `L${p.line}`}
                  </button>
                  <button
                    type="button"
                    className="line-btn"
                    title="在右侧 PDF/源码中定位"
                    aria-label={`定位 L${p.line}`}
                    onClick={() => void handleForwardSync(p.line, { openPane: true, endLine: p.end_line })}
                  >
                    <Icon name="locate" size={12} />
                  </button>
                  <NoteButton
                    compact
                    draft={{
                      id: `para:${currentFile}:${p.line}`,
                      kind: "paragraph",
                      title: `${doc.label} · L${p.line}`,
                      location: { file: currentFile, line: p.line },
                      href: routeHref("reader", { file: currentFile, line: p.line }),
                      excerpt: p.text.slice(0, 160),
                    }}
                  />
                </div>
                <div className="para-content">
                  {b.todos.map((t) => (
                    <div key={t.id} className="todo-callout">
                      <span className="tag tag-alert mono">\{t.macro}</span>
                      <span>{t.text_segments?.length ? <MathText segments={t.text_segments} /> : t.text}</span>
                    </div>
                  ))}
                  <p>{renderSegments(p.segments, p.text, p.line)}</p>
                  <ReaderHighlightBar file={currentFile} line={p.line} onOpenChecklist={onOpenChecklist} />
                  {(isLong || longSents.length > 0) && (
                    <div className="para-flag xsmall">
                      {isLong ? `${p.char_count} 字 · 超过 ${longThreshold}` : ""}
                      {isLong && longSents.length > 0 ? " · " : ""}
                      {longSents.length > 0 ? `含 ${longSents.length} 句长句 (>${LONG_SENTENCE}字)` : ""}
                    </div>
                  )}
                </div>
              </div>
            );
          }
          if (b.kind === "list") {
            const lb = b.list;
            const ListTag = lb.ordered ? "ol" : "ul";
            return (
              <div key={lb.id} className={`reader-para is-list ${flash}`} data-line={lb.line} onDoubleClick={blockDoubleClick(lb.line, lb.end_line)}>
                <div className="para-gutter">
                  <button
                    type="button"
                    className="line-btn mono"
                    title={`复制 ${currentFile}:${lb.line}`}
                    onClick={() => void copyLoc(lb.line)}
                  >
                    {copied === lb.line ? "已复制" : `L${lb.line}`}
                  </button>
                  <button
                    type="button"
                    className="line-btn"
                    title="在右侧 PDF/源码中定位"
                    aria-label={`定位列表 L${lb.line}`}
                    onClick={() => void handleForwardSync(lb.line, { openPane: true, endLine: lb.end_line })}
                  >
                    <Icon name="locate" size={12} />
                  </button>
                  <NoteButton
                    compact
                    draft={{
                      id: lb.id,
                      kind: "paragraph",
                      title: `${doc.label} · 列表 L${lb.line}`,
                      location: { file: currentFile, line: lb.line },
                      href: routeHref("reader", { file: currentFile, line: lb.line }),
                      excerpt: lb.items[0]?.text.slice(0, 140),
                    }}
                  />
                </div>
                <div className="para-content">
                  <ListTag className="reader-list">
                    {lb.items.map((item) => (
                      <li key={item.line} className="reader-list-item" data-line={item.line} onDoubleClick={blockDoubleClick(item.line, item.end_line)}>
                        {renderSegments(item.segments, item.text, item.line)}
                        <ReaderHighlightBar file={currentFile} line={item.line} onOpenChecklist={onOpenChecklist} />
                      </li>
                    ))}
                  </ListTag>
                </div>
              </div>
            );
          }
          if (b.kind === "equation") {
            return (
              <ReaderEquationBlock
                key={b.equation.id}
                equation={b.equation}
                file={currentFile}
                flash={flashLine === b.line}
                onSyncRight={(ln) => void handleForwardSync(ln, { openPane: true, endLine: b.equation.end_line })}
                onDoubleClick={blockDoubleClick(b.equation.line, b.equation.end_line)}
              />
            );
          }
          if (b.kind === "todo") {
            return (
              <div key={`t-${b.todo.id}`} className={`reader-todo ${flash}`} data-line={b.line} onDoubleClick={blockDoubleClick(b.line)}>
                <span className="tag tag-alert mono">\{b.todo.macro}</span>
                <span>{b.todo.text_segments?.length ? <MathText segments={b.todo.text_segments} /> : b.todo.text}</span>
                <span className="mono xsmall muted">L{b.line}</span>
              </div>
            );
          }
          if (b.kind === "figure") {
            return (
              <ReaderFloatCard
                key={`f-${b.figure.id}`}
                kind="figure"
                figure={b.figure}
                revision={figures?.revision ?? 0}
                paperMeta={paperMeta}
                onOpenLightbox={openChapterLightbox}
                flash={flashLine === b.line}
                onSyncRight={(ln) => void handleForwardSync(ln, { openPane: true })}
                onDoubleClick={blockDoubleClick(b.figure.line)}
              />
            );
          }
          return (
            <ReaderFloatCard
              key={`tb-${b.table.id}`}
              kind="table"
              table={b.table}
              flash={flashLine === b.line}
              onSyncRight={(ln) => void handleForwardSync(ln, { openPane: true })}
              onDoubleClick={blockDoubleClick(b.table.line)}
            />
          );
        })}
      </div>

      <ReaderSelectionToolbar
        containerRef={bodyRef}
        currentFile={currentFile}
        docLabel={doc.label}
        onSyncRight={(ln) => void handleForwardSync(ln, { openPane: true })}
      />

      {lightboxIdx !== null && chapterLightboxItems.length > 0 && (
        <ImageLightbox
          items={chapterLightboxItems}
          initialIndex={lightboxIdx}
          meta={paperMeta}
          onClose={() => setLightboxIdx(null)}
        />
      )}

      <ReaderPopover
        target={popover}
        onClose={() => {
          setPopoverPinned(false);
          setPopover(null);
        }}
        onJumpToLine={jumpToRefLocation}
        onPinNote={pinPopoverNote}
        onMouseEnter={cancelPopoverClose}
        onMouseLeave={schedulePopoverClose}
      />

      <nav className="reader-pager" aria-label="章节翻页">
        {docIdx > 0 ? (
          <a className="pager-link" href={routeHref("reader", { file: docs[docIdx - 1].file })}>
            <span className="xsmall muted">上一篇</span>
            <span>{docs[docIdx - 1].label}</span>
          </a>
        ) : (
          <span />
        )}
        {docIdx < docs.length - 1 && (
          <a className="pager-link is-next" href={routeHref("reader", { file: docs[docIdx + 1].file })}>
            <span className="xsmall muted">下一篇</span>
            <span>{docs[docIdx + 1].label}</span>
          </a>
        )}
      </nav>
    </div>
  );


  return (
    <div
      className={`reader-layout size-${prefs.size} font-${prefs.font} ${prefs.insights ? "with-insights" : ""} ${
        prefs.outlineCollapsed ? "is-outline-collapsed" : ""
      } ${isDual ? "is-split-open" : ""} is-view-${panes.join("-")}`}
    >
      <aside className="reader-side">
        <label className="field">
          <span className="field-label">文档</span>
          <select value={currentFile} onChange={(e) => goDoc(e.target.value)} aria-label="选择章节文档">
            {docs.map((d) => (
              <option key={d.file} value={d.file}>
                {d.label}
              </option>
            ))}
          </select>
        </label>
        <div className="outline-desktop">{outlineNav}</div>
        <details className="outline-mobile">
          <summary>大纲 · {headings.length} 个标题</summary>
          {outlineNav}
        </details>
      </aside>

      <ReaderSplitPane
        toolbar={controlBar}
        reader={leftReadingColumn}
        pdf={
          <Suspense fallback={<div className="reader-pane-message">正在载入 PDF…</div>}>
            <PdfSyncPane
              pdfUrl={readerPdfUrl(reader.revision, pdfMeta.mtime_ns)}
              pdfMeta={pdfMeta}
              highlightBoxes={syncBoxes}
              targetPage={syncTargetPage}
              syncPulseKey={syncPulseKey}
              syncRequestedAt={syncRequestedAt}
              onBackwardSync={(pg, x, y) => void handleBackwardSync(pg, x, y)}
              statusMessage={syncStatus}
            />
          </Suspense>
        }
        source={
          <LatexSourcePane
            source={sourceData}
            loading={sourceLoading}
            error={sourceError}
            activeLine={sourceActiveLine}
            activeEndLine={sourceActiveEndLine}
            pulseKey={sourcePulseKey}
            hideFileLabel
            onSelectLine={(ln, via) => {
              suppressFollowUntilRef.current = Date.now() + 1200;
              setSourceActiveLine(ln);
              setSourceActiveEndLine(ln);
              if (readerVisible) focusLeftLine(ln);
              if (pdfVisible) void queryPdf(ln);
              // Pure source: a click only marks the line; a double-click unfolds a partner pane.
              if (!readerVisible && !pdfVisible && via === "dblclick") {
                if (pdfMeta.available) {
                  split.reveal("pdf", "source");
                  void queryPdf(ln);
                } else {
                  split.reveal("reader", "source");
                  setPendingFocus({ line: ln, key: Date.now() });
                }
              }
            }}
          />
        }
        panes={panes}
        wide={split.wide}
        onClose={split.close}
        onSolo={split.solo}
        onRestore={split.restore}
        restoreLabel={split.restoreLabel}
        paneMeta={{
          source: (
            <>
              <span className="mono">{sourceData?.file ?? currentFile}</span>
              {panes.length === 1 && (
                <span className="reader-dock-hint">双击代码行在{pdfMeta.available ? " PDF " : "精读"}中定位</span>
              )}
            </>
          ),
          pdf: pdfMeta.filename ? <span className="mono">{pdfMeta.filename}</span> : null,
        }}
        scrollFollow={prefs.scrollFollow}
        onScrollFollowChange={(enabled) => setPrefs((p) => ({ ...p, scrollFollow: enabled }))}
        followAvailable={{ source: true, pdf: pdfMeta.synctex_available }}
        singleWidth={split.singleWidth}
        onSingleWidthChange={split.setSingleWidth}
        resetKey={currentFile}
      />
    </div>
  );
}
