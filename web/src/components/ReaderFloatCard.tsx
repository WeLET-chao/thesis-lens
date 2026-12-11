import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { FigureItem, TableItem } from "../types";
import { figureImageUrl } from "../api";
import { routeHref } from "../lib/router";
import { Icon } from "./Icon";
import { MathText } from "./MathText";
import { NoteButton } from "./NoteButton";
import "../styles/reader-rich.css";

export type ReaderFloatCardProps = (
  | { kind: "figure"; figure: FigureItem; revision: number }
  | { kind: "table"; table: TableItem }
) & { defaultExpanded?: boolean; flash?: boolean; onSyncRight?: (line: number) => void; onDoubleClick?: (event: React.MouseEvent<HTMLElement>) => void };

type FigureAsset = FigureItem["assets"][number];

/** Shared by the full card and the bounded table preview. */
export function ReaderBooktabs({ table, previewRows }: { table: TableItem; previewRows?: number }) {
  const rows = previewRows === undefined ? table.body_rows : table.body_rows.slice(0, previewRows);
  return <div className="reader-table-scroll" tabIndex={0} role="region" aria-label={`表 ${table.number}${previewRows === undefined ? "" : "预览"}`}>
    <table className="reader-booktabs">
      <caption className="sr-only">表 {table.number} {table.caption_zh || table.caption_en}</caption>
      {table.header_rows.length > 0 && <thead>{table.header_rows.map((row, r) => <tr key={r}>{row.map((cell, c) =>
        <th key={c} scope={cell.colspan > 1 ? "colgroup" : "col"} colSpan={cell.colspan} rowSpan={cell.rowspan} style={{ textAlign: cell.align }}>
          <MathText segments={cell.segments} />
        </th>,
      )}</tr>)}</thead>}
      <tbody>{rows.map((row, r) => <tr key={r}>{row.map((cell, c) =>
        <td key={c} colSpan={cell.colspan} rowSpan={previewRows === undefined ? cell.rowspan : Math.min(cell.rowspan || rows.length, rows.length - r)} style={{ textAlign: cell.align }}>
          <MathText segments={cell.segments} />
        </td>,
      )}</tr>)}</tbody>
    </table>
  </div>;
}

function FigureLightbox({ asset, figure, revision, onClose }: { asset: FigureAsset; figure: FigureItem; revision: number; onClose: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const pressedOutside = useRef(false);
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    dialog.showModal();
    return () => { if (dialog.open) dialog.close(); };
  }, []);
  function outside(event: React.PointerEvent<HTMLDialogElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    return event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom;
  }
  return createPortal(<dialog
    ref={dialogRef} className="reader-lightbox" aria-label={`图 ${figure.number} ${asset.subcaption || figure.caption_zh || figure.caption_en}`}
    onClose={onClose}
    onPointerDown={(event) => { pressedOutside.current = outside(event); }}
    onPointerUp={(event) => { if (pressedOutside.current && outside(event)) event.currentTarget.close(); pressedOutside.current = false; }}
  >
    <form method="dialog" className="reader-lightbox-head">
      <span>图 {figure.number}{asset.subcaption ? ` · ${asset.subcaption}` : ""}</span>
      <button type="submit" autoFocus aria-label="关闭大图"><Icon name="x" size={20} /></button>
    </form>
    <img src={figureImageUrl(asset.asset_id, 300, revision)} alt={asset.subcaption || figure.caption_zh || figure.caption_en || asset.filename} />
  </dialog>, document.body);
}

export function ReaderFloatCard(props: ReaderFloatCardProps) {
  const [expanded, setExpanded] = useState(props.defaultExpanded ?? false);
  const [lightbox, setLightbox] = useState<FigureAsset | null>(null);
  const contentId = useId();
  const item = props.kind === "figure" ? props.figure : props.table;
  const label = props.kind === "figure" ? "图" : "表";
  const asset = props.kind === "figure" ? props.figure.assets.find((a) => a.exists) : undefined;
  const href = routeHref(props.kind === "figure" ? "figures" : "tables", { focus: item.id });
  const meta = [
    props.kind === "table" ? `${props.table.row_count}×${props.table.col_count}` : "",
    `L${item.line}`,
    item.ref_count ? `引用 ${item.ref_count}` : "未被引用",
  ].filter(Boolean).join(" · ");
  const expandedContent = <div id={contentId} hidden={!expanded} className="reader-float-expanded">
    {expanded && (props.kind === "figure" ? <div className={props.figure.is_multi_image ? "reader-subfig-grid" : "reader-single-figure"}>
      {props.figure.assets.length === 0 && <p className="reader-rich-warning">图像缺失</p>}
      {props.figure.assets.map((image) => <figure key={`${image.asset_id}:${image.index}`}>
        {image.exists ? <button type="button" className="reader-image-open" onClick={() => setLightbox(image)} aria-label={`查看大图：图 ${item.number} ${image.subcaption || image.filename}`}>
          <img src={figureImageUrl(image.asset_id, 300, props.revision)} alt={image.subcaption || item.caption_zh || item.caption_en || image.filename} loading="lazy" />
        </button> : <p className="reader-rich-warning">图像缺失：{image.filename}</p>}
        {image.subcaption && <figcaption>{image.subcaption}</figcaption>}
      </figure>)}
    </div> : <>
      <ReaderBooktabs table={props.table} />
      {!!props.table.notes?.length && <div className="reader-table-notes">{props.table.notes.map((note, i) => <p key={i}><MathText segments={note.segments} /></p>)}</div>}
      {props.table.has_complex_macros && <p className="reader-rich-warning">表格包含复杂宏，可核对原始 LaTeX。</p>}
      <details className="reader-table-source"><summary>查看原始 LaTeX</summary><pre>{props.table.raw_latex}</pre></details>
    </>)}
  </div>;
  const caption = <figcaption className="reader-float-head">
    {!expanded && <button type="button" className="reader-float-thumbnail" aria-label={`原地展开${label} ${item.number}`} aria-expanded={false} aria-controls={contentId} onClick={() => setExpanded(true)}>
      {props.kind === "figure" ? asset
        ? <img src={figureImageUrl(asset.asset_id, 180, props.revision)} alt="" loading="lazy" />
        : <span>图像缺失</span>
        : <span><Icon name="table" size={18} />{props.table.row_count}×{props.table.col_count}</span>}
    </button>}
    <div className="reader-float-caption">
      <p className="reader-float-title" lang="zh-CN">
        <span className="reader-float-label">{label}&nbsp;{item.number}</span>
        {item.caption_zh && <MathText segments={item.caption_zh_segments ?? [{ type: "text", value: item.caption_zh }]} />}
      </p>
      {item.caption_en && <p lang="en" className="reader-caption-en"><MathText segments={item.caption_en_segments ?? [{ type: "text", value: item.caption_en }]} /></p>}
      <div className="reader-float-actions">
        <button type="button" aria-expanded={expanded} aria-controls={contentId} onClick={() => setExpanded(!expanded)}><Icon name={expanded ? "up" : "down"} size={13} />{expanded ? "收起" : "展开"}</button>
        {props.onSyncRight && <button type="button" onClick={() => props.onSyncRight?.(item.line)} title="在右侧 PDF / 源码中定位" aria-label="右侧定位"><Icon name="locate" size={13} /></button>}
        <a href={href}>{props.kind === "figure" ? "图库" : "表库"}<Icon name="arrow" size={13} /></a>
        <NoteButton compact draft={{ id: `${props.kind}:${item.id}`, kind: props.kind, title: `${label} ${item.number} ${item.caption_zh || item.caption_en}`.trim(), location: { file: item.file, line: item.line }, href }} />
        <span className="reader-float-meta">{meta}</span>
      </div>
    </div>
  </figcaption>;
  // Paper convention: figure captions sit below the figure, table captions above the table.
  return <figure className={`reader-float-card is-${props.kind} ${expanded ? "is-expanded" : ""} ${props.flash ? "is-flash" : ""}`} data-line={item.line}
    onDoubleClick={props.onDoubleClick}>
    {props.kind === "figure" ? <>{expandedContent}{caption}</> : <>{caption}{expandedContent}</>}
    {lightbox && props.kind === "figure" && <FigureLightbox asset={lightbox} figure={props.figure} revision={props.revision} onClose={() => setLightbox(null)} />}
  </figure>;
}
