/// <reference types="vite/client" />
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent, type RefObject } from "react";
import { getDocument, GlobalWorkerOptions, TextLayer, type PDFDocumentProxy, type RenderTask } from "pdfjs-dist";
import workerSrc from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { Icon } from "./Icon";
import "../styles/reader-split.css";

GlobalWorkerOptions.workerSrc = workerSrc;
export interface ReaderPdfMeta { available: boolean; filename: string | null; size_bytes: number; mtime_ns: number; page_count: number | null; synctex_available: boolean }
export interface SyncTexBox { page: number; x: number; y: number; h: number; v: number; width: number; height: number }
export interface SyncTexForwardResult { available: boolean; page: number | null; boxes: SyncTexBox[] }
export interface SyncTexBackwardResult { available: boolean; file: string | null; line: number | null; column: number | null }
export interface PdfSyncPaneProps {
  pdfUrl: string; pdfMeta: ReaderPdfMeta; highlightBoxes: SyncTexBox[];
  targetPage?: number | null; syncPulseKey?: number;
  /** Date.now() of the forward-sync request; stale requests scroll but never re-flash. */
  syncRequestedAt?: number;
  onBackwardSync?: (page: number, xPt: number, yPt: number) => void;
  statusMessage?: string | null;
}
interface PageSize { width: number; height: number }
const behavior = () => matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" as const : "smooth" as const;
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);
/** Double flash runs ~0.9s; drop the boxes right after so nothing ever lingers on the page. */
const FLASH_CLEAR_MS = 1050;
/** A request may wait this long for a cold PDF load and still flash once it is shown. */
const FLASH_FRESH_MS = 20000;

function PageSurface({ doc, page, scale, scrollRoot, onSize }: {
  doc: PDFDocumentProxy; page: number; scale: number;
  scrollRoot: RefObject<HTMLDivElement | null>; onSize: (page: number, size: PageSize) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const node = root.current;
    if (!node) return;
    const observer = new IntersectionObserver(entries => setVisible(entries[0].isIntersecting), { root: scrollRoot.current, rootMargin: "600px 0px" });
    observer.observe(node);
    return () => observer.disconnect();
  }, [scrollRoot]);
  useEffect(() => {
    if (!visible || !root.current) return;
    const host = root.current;
    let cancelled = false;
    let render: RenderTask | undefined;
    let text: TextLayer | undefined;
    // Each generation owns its canvas: a cancelled task never races a new zoom render.
    const canvas = document.createElement("canvas");
    canvas.setAttribute("aria-hidden", "true");
    const layer = document.createElement("div");
    layer.className = "pdf-text-layer";
    host.replaceChildren(canvas, layer);
    setError(null);
    void (async () => {
      const pdfPage = await doc.getPage(page);
      if (cancelled) return;
      const base = pdfPage.getViewport({ scale: 1 });
      onSize(page, { width: base.width, height: base.height });
      const viewport = pdfPage.getViewport({ scale });
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.ceil(viewport.width * dpr);
      canvas.height = Math.ceil(viewport.height * dpr);
      canvas.style.width = `${viewport.width}px`;
      canvas.style.height = `${viewport.height}px`;
      layer.style.setProperty("--total-scale-factor", String(scale));
      render = pdfPage.render({ canvas, viewport, transform: [dpr, 0, 0, dpr, 0, 0] });
      text = new TextLayer({ textContentSource: pdfPage.streamTextContent(), container: layer, viewport });
      await Promise.all([render.promise, text.render()]);
    })().catch(error => { if (!cancelled) setError(errorText(error)); });
    return () => { cancelled = true; render?.cancel(); text?.cancel(); host.replaceChildren(); canvas.width = canvas.height = 0; };
  }, [doc, page, scale, visible, onSize]);
  return <><div className="pdf-page-surface" ref={root} />{error && <p className="pdf-page-error" role="alert">第 {page} 页加载失败：{error}</p>}</>;
}

export function PdfSyncPane({ pdfUrl, pdfMeta, highlightBoxes, targetPage, syncPulseKey, syncRequestedAt, onBackwardSync, statusMessage }: PdfSyncPaneProps) {
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [sizes, setSizes] = useState<Record<number, PageSize>>({});
  const [error, setError] = useState<string | null>(null);
  const [width, setWidth] = useState(600);
  const [height, setHeight] = useState(800);
  /** Bumps each time the pane comes back from display:none (which drops scroll offsets). */
  const [shownTick, setShownTick] = useState(0);
  const scrollRatio = useRef(0);
  const [zoom, setZoom] = useState("fit");
  const [page, setPage] = useState(1);
  const [pageInput, setPageInput] = useState("1");
  const [clickMode, setClickMode] = useState(false);
  const [ripple, setRipple] = useState<{ page: number; x: number; y: number; key: number } | null>(null);
  const [flash, setFlash] = useState<{ key: number; boxes: SyncTexBox[] } | null>(null);
  const flashedPulse = useRef<number | null>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const pages = useRef(new Map<number, HTMLDivElement>());
  const rememberSize = useRef((n: number, size: PageSize) => setSizes(old => old[n]?.width === size.width && old[n]?.height === size.height ? old : { ...old, [n]: size })).current;
  useEffect(() => {
    setDoc(null); setSizes({}); setError(null); setPage(1); setRipple(null);
    if (!pdfMeta.available) return;
    let cancelled = false;
    const task = getDocument({
      url: pdfUrl,
      cMapUrl: "/pdfjs/cmaps/",
      cMapPacked: true,
      standardFontDataUrl: "/pdfjs/standard_fonts/",
      wasmUrl: "/pdfjs/wasm/",
    });
    void (async () => {
      const loaded = await task.promise;
      const first = await loaded.getPage(1);
      if (cancelled) return;
      const viewport = first.getViewport({ scale: 1 });
      setSizes({ 1: { width: viewport.width, height: viewport.height } });
      setDoc(loaded);
      // Measure mixed-size pages in bounded batches; page 1 supplies immediate placeholders.
      for (let start = 2; start <= loaded.numPages && !cancelled; start += 8) {
        const measured = await Promise.all(Array.from({ length: Math.min(8, loaded.numPages - start + 1) }, async (_, i) => {
          const n = start + i;
          const p = await loaded.getPage(n);
          const v = p.getViewport({ scale: 1 });
          return [n, { width: v.width, height: v.height }] as const;
        }));
        if (!cancelled) setSizes(old => ({ ...old, ...Object.fromEntries(measured) }));
      }
    })().catch(err => { if (!cancelled) setError(errorText(err)); });
    return () => { cancelled = true; void task.destroy().catch(err => console.error("PDF cleanup failed", err)); };
  }, [pdfUrl, pdfMeta.mtime_ns, pdfMeta.available]);
  useEffect(() => {
    const node = scroll.current;
    if (!node) return;
    let hidden = node.clientWidth === 0;
    const observer = new ResizeObserver(() => {
      if (node.clientWidth === 0) { hidden = true; return; }
      setWidth(Math.max(1, node.clientWidth - 32));
      setHeight(Math.max(1, node.clientHeight - 40));
      if (hidden) { hidden = false; setShownTick(t => t + 1); }
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [pdfMeta.available]);
  const baseWidth = sizes[1]?.width ?? 612;
  const baseHeight = sizes[1]?.height ?? 792;
  const scale = zoom === "fit" ? width / baseWidth : zoom === "page" ? Math.min(width / baseWidth, height / baseHeight) : Number(zoom);
  // Keep the reading position when the pane is resized, re-zoomed or shown again.
  useLayoutEffect(() => {
    const viewport = scroll.current;
    if (!viewport || !doc || viewport.clientHeight === 0) return;
    viewport.scrollTop = scrollRatio.current * viewport.scrollHeight;
  }, [scale, shownTick, doc]);
  useEffect(() => { setPageInput(String(page)); }, [page]);
  useEffect(() => {
    if (!ripple) return;
    const timer = window.setTimeout(() => setRipple(null), 800);
    return () => clearTimeout(timer);
  }, [ripple]);
  const firstBox = highlightBoxes[0];
  useEffect(() => {
    if (!doc) return;
    const n = firstBox?.page ?? targetPage;
    if (!n) return;
    const node = pages.current.get(n);
    const viewport = scroll.current;
    if (!node || !viewport) return;
    const top = node.offsetTop + (firstBox ? Math.max(0, firstBox.v - firstBox.height) * scale : 0);
    viewport.scrollTo({ top: Math.max(0, top - (firstBox ? viewport.clientHeight / 2 : 0)), behavior: behavior() });
    setPage(n);
    // Flash once per request, even when the PDF finished loading after the request.
    const pulse = syncPulseKey ?? 0;
    if (highlightBoxes.length && flashedPulse.current !== pulse && Date.now() - (syncRequestedAt ?? 0) < FLASH_FRESH_MS) {
      flashedPulse.current = pulse;
      setFlash({ key: pulse, boxes: highlightBoxes });
    }
    // Zoom and lazy measurements must not re-trigger user-requested synchronization.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, highlightBoxes, targetPage, syncPulseKey]);
  useEffect(() => {
    if (!flash) return;
    const key = flash.key;
    const timer = window.setTimeout(() => setFlash(cur => (cur?.key === key ? null : cur)), FLASH_CLEAR_MS);
    return () => window.clearTimeout(timer);
  }, [flash]);
  const jump = (n: number) => {
    if (!doc) return;
    const next = Math.min(doc.numPages, Math.max(1, Math.trunc(n) || 1));
    const node = pages.current.get(next);
    if (node) scroll.current?.scrollTo({ top: node.offsetTop, behavior: behavior() });
    setPage(next); setPageInput(String(next));
  };
  const backward = (event: MouseEvent<HTMLDivElement>, n: number) => {
    if (!onBackwardSync || !pdfMeta.synctex_available) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const x = Math.max(0, Math.min(rect.width, event.clientX - rect.left)) / scale;
    const y = Math.max(0, Math.min(rect.height, event.clientY - rect.top)) / scale;
    setRipple({ page: n, x, y, key: performance.now() });
    onBackwardSync(n, x, y);
  };
  if (!pdfMeta.available) return <div className="reader-pane-message">当前论文尚未检测到已编译的 PDF（main.pdf）</div>;
  return <section className="pdf-sync-pane" aria-label="PDF 成稿">
    <div className="pdf-toolbar">
      <span className="pdf-pager">
        <button type="button" aria-label="上一页" title="上一页" disabled={!doc || page <= 1} onClick={() => jump(page - 1)}><Icon name="up" size={14} /></button>
        <form onSubmit={e => { e.preventDefault(); jump(Number(pageInput)); }}><input aria-label="跳转 PDF 页码" type="number" min={1} max={doc?.numPages ?? 1} value={pageInput} onChange={e => setPageInput(e.target.value)} disabled={!doc} /><span className="pdf-page-total">/ {doc?.numPages ?? "—"}</span></form>
        <button type="button" aria-label="下一页" title="下一页" disabled={!doc || page >= doc.numPages} onClick={() => jump(page + 1)}><Icon name="down" size={14} /></button>
      </span>
      <select aria-label="PDF 缩放" value={zoom} onChange={e => setZoom(e.target.value)}><option value="fit">适应宽度</option><option value="page">整页</option>{[.75, 1, 1.25, 1.5, 2].map(n => <option key={n} value={n}>{n * 100}%</option>)}</select>
      <button type="button" aria-pressed={clickMode} disabled={!onBackwardSync || !pdfMeta.synctex_available} onClick={() => setClickMode(!clickMode)} title={clickMode ? "当前：单击页面即反查（点此恢复双击反查与文字选择）" : "当前：双击页面反查，可正常选择文字（点此改为单击反查）"}>单击反查</button>
      <span className="pdf-sync-status" role="status" title={statusMessage ?? undefined}>{statusMessage || (doc ? clickMode ? "单击页面定位源码" : "双击页面定位源码 · 可选择复制文字" : "正在加载 PDF…")}</span>
    </div>
    {error && <p className="reader-pane-message" role="alert">PDF 加载失败：{error}</p>}
    <div className={`pdf-scroll-viewport${clickMode ? " is-click-sync" : ""}`} ref={scroll} tabIndex={0} aria-label="PDF 页面" onScroll={() => {
      const viewport = scroll.current;
      if (!viewport || viewport.clientHeight === 0) return;
      if (viewport.scrollHeight > 0) scrollRatio.current = viewport.scrollTop / viewport.scrollHeight;
      const center = viewport.scrollTop + viewport.clientHeight / 2;
      for (const [n, node] of pages.current) if (node.offsetTop + node.offsetHeight >= center) { setPage(n); break; }
    }}>
      {doc && Array.from({ length: doc.numPages }, (_, index) => {
        const n = index + 1;
        const size = sizes[n] ?? sizes[1];
        return <div key={n} className="pdf-page-sheet" data-page={n} aria-label={`第 ${n} 页`} ref={node => { if (node) pages.current.set(n, node); else pages.current.delete(n); }} style={{ width: size.width * scale, height: size.height * scale, aspectRatio: `${size.width} / ${size.height}` }} onClick={e => { if (clickMode) backward(e, n); }} onDoubleClick={e => { if (!clickMode) backward(e, n); }}>
          <PageSurface doc={doc} page={n} scale={scale} scrollRoot={scroll} onSize={rememberSize} />
          <div className="pdf-sync-overlays" aria-hidden="true">
            {flash?.boxes.filter(box => box.page === n).map((box, i) => <div key={`${flash.key}-${i}`} className="synctex-highlight-box" style={{ left: Math.max(0, box.h) * scale, top: Math.max(0, box.v - Math.max(0, box.height)) * scale, width: Math.max(12, box.width) * scale, height: (box.height <= 0 ? 14 : Math.max(10, box.height)) * scale } as CSSProperties} />)}
            {ripple?.page === n && <span key={ripple.key} className="synctex-ripple" style={{ left: ripple.x * scale, top: ripple.y * scale }} />}
          </div>
        </div>;
      })}
    </div>
  </section>;
}
