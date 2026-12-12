import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties, RefObject } from "react";
import { createPortal } from "react-dom";
import type { FigureItem, TableItem } from "../types";
import { copyToClipboard, figureImageUrl } from "../api";
import { routeHref } from "../lib/router";
import type { ReaderEquation } from "./ReaderEquationBlock";
import { ReaderBooktabs } from "./ReaderFloatCard";
import { Icon } from "./Icon";
import { formatCiteNumbers, MathText } from "./MathText";
import "../styles/reader-rich.css";

export interface ReaderBibPreview {
  key: string;
  type: string;
  title: string;
  author: string;
  year: number | null;
  venue: string;
  cite_number?: number | null;
}

export interface ReaderCiteItem {
  key: string;
  bib?: ReaderBibPreview;
}

export interface ReaderPopoverTarget {
  kind: "figure" | "table" | "equation" | "cite" | "missing_cite";
  anchorRect: DOMRect;
  figure?: FigureItem;
  table?: TableItem;
  equation?: ReaderEquation;
  bib?: ReaderBibPreview;
  citeKey?: string;
  /** Every key of a grouped \cite{a,b,c}, in printed-number order. */
  cites?: ReaderCiteItem[];
  revision?: number;
}

export interface ReaderPopoverProps {
  target: ReaderPopoverTarget | null;
  onClose: () => void;
  onJumpToLine?: (line: number) => void;
  onPinNote?: () => void;
  /** Cancel the parent's deferred reference-leave close here (recommended delay: 150ms). */
  onMouseEnter?: () => void;
  /** Schedule that same deferred close here; keyboard focus within also keeps it open. */
  onMouseLeave?: () => void;
}

/** JS positioning is intentional: frozen contracts provide a DOMRect, not a DOM anchor.
 * Portals escape reading-column clipping; remeasure when images or the mini-form grow.
 */
export function useReaderOverlayPosition(ref: RefObject<HTMLElement | null>, anchor: DOMRect | null): CSSProperties {
  const [position, setPosition] = useState<CSSProperties>({ visibility: "hidden" });
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element || !anchor) return;
    function update() {
      if (!element || !anchor) return;
      const viewport = window.visualViewport;
      const leftEdge = (viewport?.offsetLeft ?? 0) + 8;
      const topEdge = (viewport?.offsetTop ?? 0) + 8;
      const width = viewport?.width ?? window.innerWidth;
      const height = viewport?.height ?? window.innerHeight;
      const rect = element.getBoundingClientRect();
      const rightEdge = leftEdge + width - 16;
      const bottomEdge = topEdge + height - 16;
      const actualHeight = Math.min(rect.height, height - 16);
      const above = anchor.top - topEdge - 8;
      const below = bottomEdge - anchor.bottom - 8;
      const preferAbove = above >= actualHeight || (below < actualHeight && above > below);
      const top = Math.max(topEdge, Math.min(preferAbove ? anchor.top - actualHeight - 8 : anchor.bottom + 8, bottomEdge - actualHeight));
      const left = Math.max(leftEdge, Math.min(anchor.left, rightEdge - rect.width));
      setPosition((previous) => previous.left === left && previous.top === top && previous.maxHeight === height - 16 && previous.maxWidth === width - 16
        ? previous : { position: "fixed", left, top, maxHeight: height - 16, maxWidth: width - 16, visibility: "visible" });
    }
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    window.addEventListener("resize", update);
    window.visualViewport?.addEventListener("resize", update);
    window.visualViewport?.addEventListener("scroll", update);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", update);
      window.visualViewport?.removeEventListener("resize", update);
      window.visualViewport?.removeEventListener("scroll", update);
    };
  }, [ref, anchor]);
  return position;
}

function CiteList({ items, onClose }: { items: ReaderCiteItem[]; onClose: () => void }) {
  const [copied, setCopied] = useState<string | null>(null);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(null), 1400);
    return () => window.clearTimeout(timer);
  }, [copied]);
  return <ol className="reader-cite-list">
    {items.map(({ key, bib }) => <li key={key} className={`reader-cite-item${bib ? "" : " is-missing"}`}>
      <span className="reader-cite-num">{typeof bib?.cite_number === "number" ? `[${bib.cite_number}]` : "[?]"}</span>
      <div className="reader-cite-body">
        {bib ? <>
          <h4>{bib.title || "（未提供题名）"}</h4>
          <p className="reader-cite-author">{bib.author || "（未提供作者）"}</p>
          <p className="reader-cite-meta">
            <span>{bib.year ?? "年份未知"}</span>
            {bib.venue && <span className="reader-cite-venue">{bib.venue}</span>}
            <span className="reader-bib-type">{bib.type}</span>
          </p>
        </> : <p className="reader-rich-warning">在 .bib 中未找到引文「{key}」，请核对引文键。</p>}
        <div className="reader-cite-actions">
          <button type="button" onClick={() => {
            void copyToClipboard(key).then(() => setCopied(key), () => setCopied(null));
          }} title="复制 BibTeX 引文键"><Icon name="copy" size={13} /><code>{copied === key ? "已复制" : key}</code></button>
          <a href={routeHref("citations", { key })} onClick={onClose}>在引文页查看<Icon name="arrow" size={13} /></a>
        </div>
      </div>
    </li>)}
  </ol>;
}

export function ReaderPopover({ target, onClose, onJumpToLine, onPinNote, onMouseEnter, onMouseLeave }: ReaderPopoverProps) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const position = useReaderOverlayPosition(ref, target?.anchorRect ?? null);
  useEffect(() => {
    if (!target) return;
    function keydown(event: KeyboardEvent) {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onClose(); }
    }
    function outside(event: PointerEvent) {
      if (event.target instanceof Node && ref.current?.contains(event.target)) return;
      // Allow the invoking chip to receive its click; the click handler may pin/toggle it.
      if (event.target instanceof Element && event.target.closest(".ref-chip, .cite-chip")) return;
      onClose();
    }
    function scroll(event: Event) {
      if (event.target instanceof Node && ref.current?.contains(event.target)) return;
      onClose();
    }
    document.addEventListener("keydown", keydown);
    document.addEventListener("pointerdown", outside);
    document.addEventListener("scroll", scroll, true);
    return () => {
      document.removeEventListener("keydown", keydown);
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("scroll", scroll, true);
    };
  }, [target, onClose]);
  if (!target || typeof document === "undefined") return null;

  const { figure, table, equation, bib } = target;
  const citeItems: ReaderCiteItem[] = target.cites?.length ? target.cites
    : [{ key: target.citeKey ?? bib?.key ?? "未知", bib }];
  const isCite = target.kind === "cite" || target.kind === "missing_cite";
  const asset = figure?.assets.find((a) => a.exists);
  const title = target.kind === "figure" ? `图 ${figure?.number ?? "—"}`
    : target.kind === "table" ? `表 ${table?.number ?? "—"}`
      : target.kind === "equation" ? `式 ${equation?.number ? `(${equation.number})` : "（未编号）"}`
        : `参考文献 ${formatCiteNumbers(citeItems.map((c) => c.bib?.cite_number))}${citeItems.length > 1 ? ` · ${citeItems.length} 篇` : ""}`;
  const jump = (line: number, text: string) => onJumpToLine && <button type="button" onClick={() => { onJumpToLine(line); onClose(); }}><Icon name="locate" size={14} />{text}</button>;
  const caption = (item: FigureItem | TableItem) => <div className="reader-popover-caption">
    {item.caption_zh && <p lang="zh-CN"><MathText segments={item.caption_zh_segments ?? [{ type: "text", value: item.caption_zh }]} /></p>}
    {item.caption_en && <p lang="en"><MathText segments={item.caption_en_segments ?? [{ type: "text", value: item.caption_en }]} /></p>}
  </div>;
  return createPortal(<div ref={ref} className={`reader-popover${isCite ? " is-cite" : ""}`} role="region" aria-labelledby={titleId} style={position}
    onMouseEnter={onMouseEnter}
    onMouseLeave={() => { if (!ref.current?.contains(document.activeElement)) onMouseLeave?.(); }}
    onFocus={onMouseEnter}
    onBlur={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null) && !event.currentTarget.matches(":hover")) onMouseLeave?.();
    }}
  >
    <header className="reader-popover-head"><h3 id={titleId}>{title}</h3><button type="button" onClick={onClose} aria-label="关闭预览"><Icon name="x" size={16} /></button></header>
    {target.kind === "figure" && (figure ? <>
      {asset ? <img className="reader-popover-image" src={figureImageUrl(asset.asset_id, 180, target.revision ?? 0)} alt={asset.subcaption || figure.caption_zh || figure.caption_en || asset.filename} /> : <p className="reader-rich-warning">图像缺失</p>}
      {caption(figure)}
      <div className="reader-popover-actions">{jump(figure.line, "跳至正文")}<a href={routeHref("figures", { focus: figure.id })} onClick={onClose}>打开图库<Icon name="arrow" size={14} /></a></div>
    </> : <p className="reader-rich-warning">未找到图的信息</p>)}
    {target.kind === "table" && (table ? <>
      {caption(table)}<ReaderBooktabs table={table} previewRows={4} />
      <div className="reader-popover-actions">{jump(table.line, "跳至正文")}<a href={routeHref("tables", { focus: table.id })} onClick={onClose}>打开表库<Icon name="arrow" size={14} /></a></div>
    </> : <p className="reader-rich-warning">未找到表的信息</p>)}
    {target.kind === "equation" && (equation ? <>
      <div className="reader-popover-equation"><MathText displayMode segments={[{ type: "math", value: equation.latex }]} /></div>
      <div className="reader-popover-actions">{jump(equation.line, "跳至公式")}</div>
    </> : <p className="reader-rich-warning">未找到公式</p>)}
    {isCite && <CiteList items={citeItems} onClose={onClose} />}
    {onPinNote && <div className="reader-popover-actions"><button type="button" onClick={onPinNote}><Icon name="pin" size={14} />加入审阅清单</button></div>}
  </div>, document.body);
}
