import { useEffect, useMemo, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent, WheelEvent as ReactWheelEvent } from "react";
import { copyToClipboard, figureImageUrl } from "../api";
import type { LightboxItem, PaperMeta } from "../lib/lightboxMeta";
import { clearRouteParams, readerHref, routeHref } from "../lib/router";
import type { ComparePreset, FigureAsset, FigureItem, FiguresResponse, NavigateCommand } from "../types";
import { Icon } from "./Icon";
import { ImageLightbox } from "./ImageLightbox";
import { MathText } from "./MathText";
import { NoteButton } from "./NoteButton";

interface FigureViewProps {
  data: FiguresResponse;
  navDirective?: NavigateCommand | null;
  onUiStateChange?: (state: { compare_figures: string[]; selected_figure: string | null }) => void;
  focusId?: string;
  showOrphansInitially?: boolean;
  paperMeta?: PaperMeta;
}

function figureDraft(fig: FigureItem) {
  return {
    id: `figure:${fig.id}`,
    kind: "figure" as const,
    title: `图 ${fig.number} ${fig.caption_zh || fig.caption_en}`.trim(),
    location: { file: fig.file, line: fig.line },
    href: routeHref("figures", { focus: fig.id }),
  };
}

type ScaleMode = "fit-width" | "fit-height" | "physical";

interface CompareSlot {
  fig: FigureItem;
  asset: FigureAsset;
  slotKey: string;
}

function formatDims(asset: FigureAsset | undefined): string {
  if (!asset || asset.width_mm === null || asset.height_mm === null) return "—";
  return `${asset.width_mm} × ${asset.height_mm} mm (${asset.width_pt} × ${asset.height_pt} pt)`;
}

function formatStale(sec: number): string {
  if (sec < 60) return `+${Math.round(sec)}s`;
  if (sec < 3600) return `+${Math.round(sec / 60)}m`;
  if (sec < 86400) return `+${(sec / 3600).toFixed(1)}h`;
  return `+${(sec / 86400).toFixed(1)}d`;
}

function resolveFigureByQuery(figures: FigureItem[], q: string): FigureItem | undefined {
  const s = q.trim();
  return figures.find(
    (f) =>
      f.id === s ||
      f.label === s ||
      f.number === s ||
      f.labels.includes(s) ||
      f.assets.some((a) => a.filename === s || a.rel_path === s),
  );
}

export function FigureView({ data, navDirective, onUiStateChange, focusId, showOrphansInitially = false, paperMeta }: FigureViewProps) {
  const [chapterFilter, setChapterFilter] = useState("all");
  const [tagFilter, setTagFilter] = useState("all");
  const [multiOnly, setMultiOnly] = useState(false);
  const [sourceFilter, setSourceFilter] = useState<"all" | "with-source" | "stale" | "no-source">("all");
  const [search, setSearch] = useState("");
  const [showOrphans, setShowOrphans] = useState(showOrphansInitially);

  // Compare workbench state (2-4 items, identified by "figId::assetIdx")
  const [compareKeys, setCompareKeys] = useState<string[]>([]);
  const [compareOpen, setCompareOpen] = useState(false);
  const [scaleMode, setScaleMode] = useState<ScaleMode>("fit-width");
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const dragRef = useRef<{ active: boolean; startX: number; startY: number; origX: number; origY: number }>({
    active: false,
    startX: 0,
    startY: 0,
    origX: 0,
    origY: 0,
  });

  // Detail modal state (native <dialog>)
  const [detailFig, setDetailFig] = useState<FigureItem | null>(null);
  const [detailAssetIdx, setDetailAssetIdx] = useState(0);
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDialogElement | null>(null);

  // Deep link (#/figures?focus=<id>) opens the detail dialog once.
  useEffect(() => {
    if (!focusId) return;
    const fig = data.figures.find((f) => f.id === focusId);
    if (fig) {
      setDetailFig(fig);
      setDetailAssetIdx(0);
    }
  }, [focusId, data.figures]);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (detailFig && !dlg.open) {
      dlg.showModal();
    } else if (!detailFig && dlg.open) {
      dlg.close();
    }
  }, [detailFig]);

  // Progressive fallback for <dialog closedby="any"> when unsupported
  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg || "closedBy" in HTMLDialogElement.prototype) return;
    let pressedOutside = false;
    const isOutside = (e: globalThis.PointerEvent) => {
      const r = dlg.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    const onDown = (e: globalThis.PointerEvent) => {
      pressedOutside = isOutside(e);
    };
    const onUp = (e: globalThis.PointerEvent) => {
      if (pressedOutside && isOutside(e) && dlg.open) {
        dlg.close();
      }
    };
    dlg.addEventListener("pointerdown", onDown);
    dlg.addEventListener("pointerup", onUp);
    return () => {
      dlg.removeEventListener("pointerdown", onDown);
      dlg.removeEventListener("pointerup", onUp);
    };
  }, []);

  const allTags = useMemo(() => {
    const s = new Set<string>();
    for (const f of data.figures) {
      for (const t of f.tags ?? []) s.add(t);
    }
    return Array.from(s).sort();
  }, [data.figures]);

  useEffect(() => {
    if (!navDirective) return;
    if (navDirective.compare_figures && navDirective.compare_figures.length >= 2) {
      const keys: string[] = [];
      for (const q of navDirective.compare_figures.slice(0, 4)) {
        const found = resolveFigureByQuery(data.figures, q);
        if (found) keys.push(`${found.id}::0`);
      }
      if (keys.length >= 2) {
        setCompareKeys(keys);
        setCompareOpen(true);
      }
    }
    if (navDirective.figure) {
      const found = resolveFigureByQuery(data.figures, navDirective.figure);
      if (found) {
        setDetailFig(found);
        setDetailAssetIdx(0);
      }
    }
  }, [navDirective, data.figures]);

  useEffect(() => {
    onUiStateChange?.({
      compare_figures: compareKeys.map((k) => {
        const fid = k.split("::")[0];
        const found = data.figures.find((f) => f.id === fid);
        return found?.label || fid;
      }),
      selected_figure: detailFig ? detailFig.label || detailFig.id : null,
    });
  }, [compareKeys, detailFig, data.figures, onUiStateChange]);

  const applyPreset = (preset: ComparePreset) => {
    const keys: string[] = [];
    for (const q of preset.figures.slice(0, 4)) {
      const found = resolveFigureByQuery(data.figures, q);
      if (found) keys.push(`${found.id}::0`);
    }
    if (keys.length >= 2) {
      setCompareKeys(keys);
      setCompareOpen(true);
      setZoom(1);
      setPan({ x: 0, y: 0 });
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return data.figures.filter((f) => {
      if (chapterFilter !== "all" && f.chapter_id !== chapterFilter) return false;
      if (tagFilter !== "all" && !(f.tags ?? []).includes(tagFilter)) return false;
      if (multiOnly && !f.is_multi_image) return false;
      if (sourceFilter === "with-source" && !f.has_source) return false;
      if (sourceFilter === "stale" && !f.is_stale) return false;
      if (sourceFilter === "no-source" && f.has_source) return false;
      if (q) {
        const hay = `${f.number} ${f.label} ${f.caption_zh} ${f.caption_en} ${f.file} ${(f.tags ?? []).join(" ")} ${f.assets.map((a) => a.rel_path).join(" ")}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [data.figures, chapterFilter, tagFilter, multiOnly, sourceFilter, search]);

  const galleryLightboxItems = useMemo<LightboxItem[]>(() => {
    const out: LightboxItem[] = [];
    for (const fig of filtered) {
      for (const a of fig.assets) {
        if (!a.exists || !a.asset_id) continue;
        out.push({
          id: `${fig.id}::${a.asset_id}`,
          src: figureImageUrl(a.asset_id, 300, data.revision),
          figureLabel: `图 ${fig.number}`,
          caption: fig.caption_zh || fig.caption_en || "",
          subcaption: a.subcaption || "",
          alt: a.subcaption || fig.caption_zh || fig.caption_en || a.filename,
          filenameHint: a.filename,
        });
      }
    }
    return out;
  }, [filtered, data.revision]);

  const openGalleryLightbox = (figId: string, assetId: string) => {
    const idx = galleryLightboxItems.findIndex((x) => x.id === `${figId}::${assetId}`);
    if (idx >= 0) {
      dialogRef.current?.close();
      setLightboxIdx(idx);
    }
  };

  const compareSlots = useMemo<CompareSlot[]>(() => {
    const byId = new Map(data.figures.map((f) => [f.id, f]));
    const out: CompareSlot[] = [];
    for (const key of compareKeys) {
      const [figId, idxStr] = key.split("::");
      const fig = byId.get(figId);
      const idx = Number(idxStr) || 0;
      const asset = fig?.assets[idx] ?? fig?.assets[0];
      if (fig && asset) {
        out.push({ fig, asset, slotKey: key });
      }
    }
    return out;
  }, [compareKeys, data.figures]);

  const maxPhysicalWidthMm = useMemo(() => {
    const widths = compareSlots.map((s) => s.asset.width_mm ?? 100);
    return Math.max(1, ...widths);
  }, [compareSlots]);

  const toggleCompare = (figId: string, assetIdx = 0) => {
    const key = `${figId}::${assetIdx}`;
    setCompareKeys((prev) => {
      if (prev.includes(key)) {
        const next = prev.filter((k) => k !== key);
        if (next.length < 2) setCompareOpen(false);
        return next;
      }
      if (prev.length >= 4) return prev;
      return [...prev, key];
    });
  };

  const resetTransform = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  const handleWheel = (e: ReactWheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.14 : 1 / 1.14;
    setZoom((z) => Math.min(6, Math.max(0.25, Number((z * factor).toFixed(3)))));
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      origX: pan.x,
      origY: pan.y,
    };
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragRef.current.active) return;
    setPan({
      x: dragRef.current.origX + (e.clientX - dragRef.current.startX),
      y: dragRef.current.origY + (e.clientY - dragRef.current.startY),
    });
  };

  const handlePointerUp = () => {
    dragRef.current.active = false;
  };

  const handleCopy = async (key: string, text: string) => {
    await copyToClipboard(text);
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1400);
  };

  return (
    <div className="view-stack">
      <section className="toolbar" aria-label="Figure filters">
        <select
          aria-label="按章节筛选"
          value={chapterFilter}
          onChange={(e) => setChapterFilter(e.target.value)}
        >
          <option value="all">全部章节 ({data.figures.length})</option>
          {data.chapters.map((ch) => (
            <option key={ch.id} value={ch.id}>
              {ch.number !== null ? `第${ch.number}章 ` : ""}
              {ch.title}
            </option>
          ))}
        </select>

        <select
          aria-label="源码状态筛选"
          value={sourceFilter}
          onChange={(e) => setSourceFilter(e.target.value as typeof sourceFilter)}
        >
          <option value="all">全部源码状态</option>
          <option value="with-source">已关联源码</option>
          <option value="stale">导出滞后 (Stale)</option>
          <option value="no-source">无关联源码</option>
        </select>

        {allTags.length > 0 && (
          <select
            aria-label="按语义标签筛选"
            value={tagFilter}
            onChange={(e) => setTagFilter(e.target.value)}
          >
            <option value="all">全部标签 ({allTags.length})</option>
            {allTags.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        )}

        <label className="checkbox-pill">
          <input
            type="checkbox"
            checked={multiOnly}
            onChange={(e) => setMultiOnly(e.target.checked)}
          />
          仅多子图
        </label>

        <input
          type="search"
          aria-label="检索图号、图题或文件名"
          placeholder="图号 / 图题 / label / 文件名"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="search-input"
        />

        <div className="toolbar-spacer" />

        {data.orphan_figures.length > 0 && (
          <button
            type="button"
            className={`btn-secondary ${showOrphans ? "is-active" : ""}`}
            onClick={() => setShowOrphans((v) => !v)}
          >
            孤儿图 ({data.orphan_figures.length})
          </button>
        )}

        <button
          type="button"
          className="btn-primary"
          disabled={compareSlots.length < 2}
          onClick={() => setCompareOpen((v) => !v)}
        >
          {compareOpen ? "退出对比" : `并排对比 (${compareSlots.length}/4)`}
        </button>

        {compareSlots.length > 0 && (
          <button
            type="button"
            className="btn-ghost"
            onClick={() => {
              setCompareKeys([]);
              setCompareOpen(false);
            }}
          >
            清空
          </button>
        )}
      </section>

      {(data.compare_presets?.length ?? 0) > 0 && (
        <section className="preset-bar" aria-label="Curated compare presets">
          <span className="small muted">预设对比：</span>
          {data.compare_presets!.map((preset) => (
            <button
              key={preset.id}
              type="button"
              className="btn-secondary small"
              onClick={() => applyPreset(preset)}
            >
              {preset.title} ({preset.figures.length})
            </button>
          ))}
        </section>
      )}

      {compareOpen && compareSlots.length >= 2 && (
        <section className="panel compare-workbench" aria-label="Side-by-side figure compare">
          <div className="panel-header">
            <div className="compare-controls">
              <h2>并排对比台 ({compareSlots.length} 图同步缩放)</h2>
              <div className="segmented" role="group" aria-label="对齐尺度">
                <button
                  type="button"
                  aria-pressed={scaleMode === "fit-width"}
                  onClick={() => {
                    setScaleMode("fit-width");
                    resetTransform();
                  }}
                >
                  等宽
                </button>
                <button
                  type="button"
                  aria-pressed={scaleMode === "fit-height"}
                  onClick={() => {
                    setScaleMode("fit-height");
                    resetTransform();
                  }}
                >
                  等高
                </button>
                <button
                  type="button"
                  aria-pressed={scaleMode === "physical"}
                  onClick={() => {
                    setScaleMode("physical");
                    resetTransform();
                  }}
                >
                  物理比例 (mm)
                </button>
              </div>
            </div>
            <div className="compare-controls">
              <button type="button" className="btn-secondary" onClick={() => setZoom((z) => Math.max(0.25, Number((z / 1.25).toFixed(2))))}>
                −
              </button>
              <span className="mono zoom-readout">{Math.round(zoom * 100)}%</span>
              <button type="button" className="btn-secondary" onClick={() => setZoom((z) => Math.min(6, Number((z * 1.25).toFixed(2))))}>
                +
              </button>
              <button type="button" className="btn-secondary" onClick={resetTransform}>
                重置视图
              </button>
            </div>
          </div>

          <div className={`compare-grid compare-cols-${compareSlots.length}`}>
            {compareSlots.map(({ fig, asset, slotKey }) => {
              const physRatio =
                scaleMode === "physical" && asset.width_mm
                  ? Math.max(0.2, asset.width_mm / maxPhysicalWidthMm)
                  : 1;
              return (
                <div key={slotKey} className="compare-pane">
                  <div className="compare-pane-head">
                    <div>
                      <strong>图 {fig.number}</strong>
                      {fig.is_multi_image && <span className="badge badge-neutral">子图 #{asset.index + 1}</span>}
                      <span className="mono muted small"> {asset.filename}</span>
                    </div>
                    <button
                      type="button"
                      className="btn-ghost small"
                      onClick={() => toggleCompare(fig.id, asset.index)}
                    >
                      移除
                    </button>
                  </div>

                  <div
                    className={`compare-viewport mode-${scaleMode}`}
                    onWheel={handleWheel}
                    onPointerDown={handlePointerDown}
                    onPointerMove={handlePointerMove}
                    onPointerUp={handlePointerUp}
                    onPointerCancel={handlePointerUp}
                  >
                    <div
                      className="compare-stage"
                      style={{
                        transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                      }}
                    >
                      {asset.exists && asset.asset_id ? (
                        <img
                          src={figureImageUrl(asset.asset_id, 300, data.revision)}
                          alt={fig.caption_zh || fig.caption_en || fig.number}
                          draggable={false}
                          style={
                            scaleMode === "physical"
                              ? { width: `${Math.round(physRatio * 100)}%`, height: "auto" }
                              : undefined
                          }
                        />
                      ) : (
                        <div className="missing-img">无预览 · {asset.rel_path}</div>
                      )}
                    </div>
                  </div>

                  <div className="compare-meta">
                    <div className="caption-zh">
                      {fig.caption_zh_segments?.length ? (
                        <MathText segments={fig.caption_zh_segments} />
                      ) : (
                        fig.caption_zh || fig.caption_en || "(无图题)"
                      )}
                    </div>
                    {fig.caption_en && fig.caption_zh && (
                      <div className="caption-en">
                        {fig.caption_en_segments?.length ? (
                          <MathText segments={fig.caption_en_segments} />
                        ) : (
                          fig.caption_en
                        )}
                      </div>
                    )}
                    <div className="meta-line mono small">
                      <span>{formatDims(asset)}</span>
                      {asset.aspect_ratio && <span>AR {asset.aspect_ratio}</span>}
                      {fig.label && <span>\ref&#123;{fig.label}&#125;</span>}
                    </div>
                    {asset.sources.length > 0 && (
                      <div className="source-row">
                        {asset.sources.map((src) => (
                          <span
                            key={src.rel_path}
                            className={`badge mono ${src.is_stale ? "badge-warn" : "badge-ok"}`}
                            title={`${src.rel_path} (${src.match_type})`}
                          >
                            {src.name}
                            {src.is_stale ? ` 滞后 ${formatStale(src.stale_delta_sec)}` : ""}
                          </span>
                        ))}
                      </div>
                    )}
                    {fig.refs.length > 0 && (
                      <details className="ref-details">
                        <summary>正文引用 ({fig.refs.length})</summary>
                        <ul>
                          {fig.refs.map((r, i) => (
                            <li key={`${r.file}-${r.line}-${i}`}>
                              <a className="ref-jump" href={readerHref(r.file, r.line)}>
                                <span className="mono muted xsmall">
                                  {r.file}:{r.line}
                                </span>
                                <span>{r.snippet}</span>
                              </a>
                            </li>
                          ))}
                        </ul>
                      </details>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {showOrphans && data.orphan_figures.length > 0 && (
        <section className="panel" aria-label="Orphan figure files">
          <div className="panel-header">
            <h2>未引用孤儿图片 ({data.orphan_figures.length})</h2>
          </div>
          <div className="orphan-grid">
            {data.orphan_figures.map((o) => (
              <div key={o.asset_id || o.rel_path} className="orphan-card">
                <div className="thumb-box thumb-box-sm">
                  {o.asset_id ? (
                    <img src={figureImageUrl(o.asset_id, 180, data.revision)} alt={o.filename} loading="lazy" />
                  ) : (
                    <span className="missing-img">无预览</span>
                  )}
                </div>
                <div className="mono small truncate" title={o.rel_path}>
                  {o.rel_path}
                </div>
                <div className="mono muted small">
                  {o.width_mm && o.height_mm ? `${o.width_mm}×${o.height_mm} mm` : o.ext}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="figure-grid" aria-label="Figure gallery">
        {filtered.map((fig) => {
          const primary = fig.assets[0];
          const isSelected = compareKeys.some((k) => k.startsWith(`${fig.id}::`));
          return (
            <article key={fig.id} className={`figure-card ${isSelected ? "is-selected" : ""}`}>
              <div className="figure-card-top">
                <span className="fig-num">图 {fig.number}</span>
                <div className="badge-row">
                  {fig.is_multi_image && <span className="badge badge-neutral">{fig.asset_count} 子图</span>}
                  {fig.is_stale && <span className="badge badge-warn">滞后</span>}
                  {!fig.is_stale && fig.has_source && <span className="badge badge-ok">有源码</span>}
                  {(fig.open_review_count ?? 0) > 0 && (
                    <span className="badge badge-err">审阅 {fig.open_review_count}</span>
                  )}
                </div>
                <NoteButton compact draft={figureDraft(fig)} />
                <button
                  type="button"
                  className={`btn-compare-toggle ${isSelected ? "is-active" : ""}`}
                  aria-pressed={isSelected}
                  disabled={!isSelected && compareKeys.length >= 4}
                  onClick={() => toggleCompare(fig.id, 0)}
                >
                  {isSelected ? "已选" : "+ 对比"}
                </button>
              </div>

              <button
                type="button"
                className="thumb-box"
                aria-label={`查看图 ${fig.number} 详情`}
                onClick={() => {
                  setDetailFig(fig);
                  setDetailAssetIdx(0);
                }}
              >
                {primary?.exists && primary.asset_id ? (
                  <img
                    src={figureImageUrl(primary.asset_id, 180, data.revision)}
                    alt={fig.caption_zh || fig.caption_en || fig.number}
                    loading="lazy"
                  />
                ) : (
                  <div className="missing-img">无预览{primary && " · " + primary.rel_path}</div>
                )}
              </button>

              <div className="figure-card-body">
                <div className="caption-zh clamp-2" title={fig.caption_zh}>
                  {fig.caption_zh_segments?.length ? (
                    <MathText segments={fig.caption_zh_segments} />
                  ) : (
                    fig.caption_zh || fig.caption_en || "(无图题)"
                  )}
                </div>
                {fig.caption_en && fig.caption_zh && (
                  <div className="caption-en clamp-1" title={fig.caption_en}>
                    {fig.caption_en_segments?.length ? (
                      <MathText segments={fig.caption_en_segments} />
                    ) : (
                      fig.caption_en
                    )}
                  </div>
                )}
                {(fig.tags?.length ?? 0) > 0 && (
                  <div className="tag-row">
                    {fig.tags!.map((tag) => (
                      <span key={tag} className="badge badge-readonly">
                        {tag}
                      </span>
                    ))}
                  </div>
                )}
                <div className="figure-card-foot mono small muted">
                  <span>
                    {primary?.width_mm && primary?.height_mm
                      ? `${primary.width_mm}×${primary.height_mm} mm`
                      : "—"}
                  </span>
                  <span>AR {primary?.aspect_ratio ?? "—"}</span>
                  <span>{fig.ref_count} 引用</span>
                </div>
              </div>
            </article>
          );
        })}
      </section>

      <dialog
        ref={dialogRef}
        className="detail-dialog"
        aria-labelledby="fig-detail-title"
        {...({ closedby: "any" } as Record<string, string>)}
        onClose={() => {
          setDetailFig(null);
          if (focusId) clearRouteParams("figures");
        }}
      >
        {detailFig && (
          <div className="detail-dialog-inner">
            <header className="detail-header">
              <div>
                <h1 id="fig-detail-title">
                  图 {detailFig.number} · {detailFig.chapter_title}
                </h1>
                <div className="mono muted small">
                  {detailFig.file}:{detailFig.line}
                  {detailFig.label ? ` · \\label{${detailFig.label}}` : ""}
                </div>
              </div>
              <div className="detail-actions">
                <a className="btn-secondary small" href={readerHref(detailFig.file, detailFig.line)}>
                  <Icon name="locate" size={14} /> 精读定位
                </a>
                <NoteButton draft={figureDraft(detailFig)} />
                {detailFig.label && (
                  <button
                    type="button"
                    className="btn-secondary small"
                    onClick={() => void handleCopy("ref", `\\ref{${detailFig.label}}`)}
                  >
                    {copiedKey === "ref" ? "已复制" : "复制 \\ref"}
                  </button>
                )}
                <button
                  type="button"
                  className="btn-secondary small"
                  onClick={() => void handleCopy("loc", `${detailFig.file}:${detailFig.line}`)}
                >
                  {copiedKey === "loc" ? "已复制" : "复制位置"}
                </button>
                <button
                  type="button"
                  className="btn-secondary small"
                  disabled={
                    !compareKeys.includes(`${detailFig.id}::${detailAssetIdx}`) &&
                    compareKeys.length >= 4
                  }
                  onClick={() => toggleCompare(detailFig.id, detailAssetIdx)}
                >
                  {compareKeys.includes(`${detailFig.id}::${detailAssetIdx}`) ? "移出对比" : "加入对比台"}
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label="关闭详情"
                  onClick={() => dialogRef.current?.close()}
                >
                  <Icon name="x" />
                </button>
              </div>
            </header>

            {detailFig.assets.length > 1 && (
              <div className="subasset-bar">
                {detailFig.assets.map((a, idx) => (
                  <button
                    key={`${a.asset_id}-${idx}`}
                    type="button"
                    className={`btn-secondary small ${detailAssetIdx === idx ? "is-active" : ""}`}
                    onClick={() => setDetailAssetIdx(idx)}
                  >
                    #{idx + 1} {a.subcaption || a.filename}
                  </button>
                ))}
              </div>
            )}

            {(() => {
              const cur = detailFig.assets[detailAssetIdx] ?? detailFig.assets[0];
              if (!cur) return null;
              return (
                <div className="detail-body">
                  <div className="detail-preview">
                    {cur.exists && cur.asset_id ? (
                      <button
                        type="button"
                        className="detail-preview-open"
                        onClick={() => openGalleryLightbox(detailFig.id, cur.asset_id)}
                        title="在暗房看台中全屏查看（支持缩放、旋转、复制与格式化下载）"
                        aria-label={`在看台中查看大图 ${detailFig.number}`}
                        style={{ display: "block", width: "100%", padding: 0, border: 0, background: "transparent", cursor: "zoom-in" }}
                      >
                        <img
                          src={figureImageUrl(cur.asset_id, 300, data.revision)}
                          alt={detailFig.caption_zh || detailFig.number}
                        />
                      </button>
                    ) : (
                      <div className="missing-img">无预览 · {cur.rel_path}</div>
                    )}
                  </div>
                  <div className="detail-side">
                    <div className="detail-block">
                      <div className="detail-k">图题</div>
                      <div className="caption-zh">
                        {detailFig.caption_zh_segments?.length ? (
                          <MathText segments={detailFig.caption_zh_segments} />
                        ) : (
                          detailFig.caption_zh || "—"
                        )}
                      </div>
                      {detailFig.caption_en && (
                        <div className="caption-en">
                          {detailFig.caption_en_segments?.length ? (
                            <MathText segments={detailFig.caption_en_segments} />
                          ) : (
                            detailFig.caption_en
                          )}
                        </div>
                      )}
                    </div>
                    <div className="detail-block">
                      <div className="detail-k">资源与物理尺寸</div>
                      <div className="mono small">{cur.rel_path}</div>
                      <div className="mono small muted">
                        {formatDims(cur)} · AR {cur.aspect_ratio ?? "—"}
                      </div>
                    </div>
                    <div className="detail-block">
                      <div className="detail-k">源码溯源</div>
                      {cur.sources.length === 0 ? (
                        <div className="muted small">未匹配源码</div>
                      ) : (
                        <ul className="source-list">
                          {cur.sources.map((src) => (
                            <li key={src.rel_path} className="mono small">
                              <span>{src.rel_path}</span>{" "}
                              <span className={`badge ${src.is_stale ? "badge-warn" : "badge-ok"}`}>
                                {src.is_stale ? `滞后 ${formatStale(src.stale_delta_sec)}` : "已同步"}
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                    <div className="detail-block">
                      <div className="detail-k">正文引用 ({detailFig.refs.length})</div>
                      {detailFig.refs.length === 0 ? (
                        <div className="muted small">无正文 \ref</div>
                      ) : (
                        <ul className="ref-list">
                          {detailFig.refs.map((r, i) => (
                            <li key={`${r.file}-${r.line}-${i}`}>
                              <a className="ref-jump" href={readerHref(r.file, r.line)}>
                                <span className="mono muted xsmall">
                                  {r.file}:{r.line} · {r.section_title}
                                </span>
                                <span className="small">{r.snippet}</span>
                              </a>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </div>
                </div>
              );
            })()}
          </div>
        )}
      </dialog>
      {lightboxIdx !== null && galleryLightboxItems.length > 0 && (
        <ImageLightbox
          items={galleryLightboxItems}
          initialIndex={lightboxIdx}
          meta={paperMeta ?? {}}
          onClose={() => setLightboxIdx(null)}
        />
      )}
    </div>
  );
}
