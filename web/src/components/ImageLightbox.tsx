import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent, WheelEvent as ReactWheelEvent } from "react";
import { createPortal } from "react-dom";
import { copyToClipboard } from "../api";
import { copyImageToClipboard, downloadLightboxImage } from "../lib/lightboxActions";
import {
  clampZoom,
  computeDoubleClickScale,
  computeFitScale,
  formatLightboxFilename,
  isBackgroundCloseGesture,
  nextRotation,
  resolveCaptionText,
  stepZoom,
} from "../lib/lightboxMeta";
import type { CanvasBg, LightboxItem, PaperMeta } from "../lib/lightboxMeta";
import { Icon } from "./Icon";
import "../styles/image-lightbox.css";

export interface ImageLightboxProps {
  items: LightboxItem[];
  initialIndex: number;
  meta: PaperMeta;
  onClose: () => void;
}

const CANVAS_BG_OPTIONS: ReadonlyArray<{ id: CanvasBg; label: string }> = [
  { id: "white", label: "白底" },
  { id: "gray", label: "浅灰" },
  { id: "dark", label: "深色" },
];

export function ImageLightbox({ items, initialIndex, meta, onClose }: ImageLightboxProps) {
  const safeInitial = Math.min(Math.max(0, initialIndex), Math.max(0, items.length - 1));
  const [index, setIndex] = useState(safeInitial);
  const [canvasBg, setCanvasBg] = useState<CanvasBg>("white");
  const [rotation, setRotation] = useState(0);
  const [scale, setScale] = useState(1);
  const [isFitMode, setIsFitMode] = useState(true);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const [natSize, setNatSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [stageSize, setStageSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [captionExpanded, setCaptionExpanded] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ text: string; ok: boolean } | null>(null);
  const [captionCopied, setCaptionCopied] = useState(false);
  const [busyAction, setBusyAction] = useState<"copy" | "download" | null>(null);

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const statusTimerRef = useRef<number | null>(null);
  const captionTimerRef = useRef<number | null>(null);

  // Pointer gesture tracking (prevents drag-to-pan release from ever closing the lightbox).
  const gestureRef = useRef<{
    active: boolean;
    pointerId: number;
    downOnBackdrop: boolean;
    startX: number;
    startY: number;
    origPanX: number;
    origPanY: number;
    maxDist: number;
  }>({
    active: false,
    pointerId: -1,
    downOnBackdrop: false,
    startX: 0,
    startY: 0,
    origPanX: 0,
    origPanY: 0,
    maxDist: 0,
  });

  const item = items[index] ?? items[0];
  const count = items.length;
  const captionText = useMemo(() => (item ? resolveCaptionText(item) : ""), [item]);
  const formattedFilename = useMemo(
    () => (item ? formatLightboxFilename(item, meta, index) : "image.png"),
    [item, meta, index],
  );
  const fitScale = useMemo(
    () => computeFitScale(natSize.w, natSize.h, stageSize.w, stageSize.h, rotation),
    [natSize.w, natSize.h, stageSize.w, stageSize.h, rotation],
  );

  const showStatus = useCallback((text: string, ok = true) => {
    setStatusMsg({ text, ok });
    if (statusTimerRef.current !== null) window.clearTimeout(statusTimerRef.current);
    statusTimerRef.current = window.setTimeout(() => setStatusMsg(null), 2600);
  }, []);

  // Lock body scroll & manage focus save/restore.
  useEffect(() => {
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeBtnRef.current?.focus();
    return () => {
      document.body.style.overflow = prevOverflow;
      if (statusTimerRef.current !== null) window.clearTimeout(statusTimerRef.current);
      if (captionTimerRef.current !== null) window.clearTimeout(captionTimerRef.current);
      previousFocusRef.current?.focus?.();
    };
  }, []);

  // Measure central stage viewport for responsive Fit calculations.
  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      setStageSize({ w: rect.width, h: rect.height });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Keep scale synced to fitScale while in Fit mode (on load, resize, or rotation).
  useEffect(() => {
    if (isFitMode && natSize.w > 0 && stageSize.w > 0) {
      setScale(fitScale);
      setPan({ x: 0, y: 0 });
    }
  }, [isFitMode, fitScale, natSize.w, stageSize.w]);

  const resetTransformForSlide = useCallback(() => {
    setRotation(0);
    setPan({ x: 0, y: 0 });
    setIsFitMode(true);
    setNatSize({ w: 0, h: 0 });
    setCaptionExpanded(false);
  }, []);

  const goPrev = useCallback(() => {
    if (count <= 1) return;
    setIndex((i) => (i - 1 + count) % count);
    resetTransformForSlide();
  }, [count, resetTransformForSlide]);

  const goNext = useCallback(() => {
    if (count <= 1) return;
    setIndex((i) => (i + 1) % count);
    resetTransformForSlide();
  }, [count, resetTransformForSlide]);

  const zoomIn = useCallback(() => {
    setIsFitMode(false);
    setScale((s) => stepZoom(s, 1));
  }, []);

  const zoomOut = useCallback(() => {
    setIsFitMode(false);
    setScale((s) => stepZoom(s, -1));
  }, []);

  const applyFit = useCallback(() => {
    setIsFitMode(true);
    setScale(fitScale);
    setPan({ x: 0, y: 0 });
  }, [fitScale]);

  const applyOneToOne = useCallback(() => {
    setIsFitMode(false);
    setScale(1);
    setPan({ x: 0, y: 0 });
  }, []);

  const rotateCw = useCallback(() => {
    setRotation((r) => nextRotation(r));
    setPan({ x: 0, y: 0 });
  }, []);

  const handleDoubleClick = useCallback(() => {
    const next = computeDoubleClickScale(scale, fitScale);
    const goingFit = Math.abs(next - fitScale) < 0.01;
    setIsFitMode(goingFit);
    setScale(next);
    setPan({ x: 0, y: 0 });
  }, [scale, fitScale]);

  // Keyboard shortcuts (ignore Ctrl / Meta / Alt combos).
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      switch (e.key) {
        case "Escape":
          e.preventDefault();
          e.stopPropagation();
          onClose();
          break;
        case "ArrowLeft":
          e.preventDefault();
          goPrev();
          break;
        case "ArrowRight":
          e.preventDefault();
          goNext();
          break;
        case "+":
        case "=":
          e.preventDefault();
          zoomIn();
          break;
        case "-":
        case "_":
          e.preventDefault();
          zoomOut();
          break;
        case "0":
          e.preventDefault();
          applyFit();
          break;
        case "1":
          e.preventDefault();
          applyOneToOne();
          break;
        case "r":
        case "R":
          e.preventDefault();
          rotateCw();
          break;
        default:
          break;
      }
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [onClose, goPrev, goNext, zoomIn, zoomOut, applyFit, applyOneToOne, rotateCw]);

  const handleWheel = (e: ReactWheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.14 : 0.88;
    setIsFitMode(false);
    setScale((s) => clampZoom(Math.round(s * factor * 100) / 100));
  };

  const handleStagePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (target.closest("button, a, input, select")) return;
    const downOnBackdrop = target === stageRef.current || target.classList.contains("lb-stage-inner");
    gestureRef.current = {
      active: true,
      pointerId: e.pointerId,
      downOnBackdrop,
      startX: e.clientX,
      startY: e.clientY,
      origPanX: pan.x,
      origPanY: pan.y,
      maxDist: 0,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
    if (!downOnBackdrop) setDragging(true);
  };

  const handleStagePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const g = gestureRef.current;
    if (!g.active || g.pointerId !== e.pointerId) return;
    const dx = e.clientX - g.startX;
    const dy = e.clientY - g.startY;
    const dist = Math.hypot(dx, dy);
    if (dist > g.maxDist) g.maxDist = dist;
    if (!g.downOnBackdrop) {
      setPan({ x: g.origPanX + dx, y: g.origPanY + dy });
    }
  };

  const handleStagePointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const g = gestureRef.current;
    if (!g.active || g.pointerId !== e.pointerId) return;
    gestureRef.current.active = false;
    setDragging(false);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    const target = e.target as HTMLElement;
    const upOnBackdrop = target === stageRef.current || target.classList.contains("lb-stage-inner");
    if (isBackgroundCloseGesture(g.downOnBackdrop, upOnBackdrop, g.maxDist)) {
      onClose();
    }
  };

  const handleStagePointerCancel = () => {
    gestureRef.current.active = false;
    setDragging(false);
  };

  const handleCopyImage = async () => {
    if (!item || busyAction) return;
    setBusyAction("copy");
    const result = await copyImageToClipboard(item.src);
    setBusyAction(null);
    showStatus(result.message, result.ok);
  };

  const handleDownload = async () => {
    if (!item || busyAction) return;
    setBusyAction("download");
    const result = await downloadLightboxImage(item, meta, index);
    setBusyAction(null);
    showStatus(result.message, result.ok);
  };

  const handleCopyCaption = async () => {
    if (!captionText) return;
    try {
      await copyToClipboard(captionText);
      setCaptionCopied(true);
      if (captionTimerRef.current !== null) window.clearTimeout(captionTimerRef.current);
      captionTimerRef.current = window.setTimeout(() => setCaptionCopied(false), 1800);
    } catch {
      showStatus("复制图注失败", false);
    }
  };

  if (!item || typeof document === "undefined") return null;

  const pct = Math.round(scale * 100);
  const headingLabel = item.figureLabel || `图 ${index + 1}`;
  const isOneToOne = !isFitMode && Math.abs(scale - 1) < 0.02;

  return createPortal(
    <div
      ref={dialogRef}
      className="lb-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={`图表看台：${headingLabel}`}
    >
      <header className="lb-topbar">
        <div className="lb-topbar-left" title={`下载文件名预览：${formattedFilename}`}>
          <span className="lb-fig-label">{headingLabel}</span>
          <span className="lb-sep" aria-hidden="true">·</span>
          <span className="lb-counter">{index + 1} / {count}</span>
        </div>

        <div className="lb-topbar-right">
          {statusMsg && (
            <span className={`lb-status ${statusMsg.ok ? "is-ok" : "is-err"}`} role="status" aria-live="polite">
              {statusMsg.text}
            </span>
          )}
          <div className="lb-bg-seg" role="group" aria-label="画布底色">
            {CANVAS_BG_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                className={`lb-seg-btn ${canvasBg === opt.id ? "is-active" : ""}`}
                aria-pressed={canvasBg === opt.id}
                onClick={() => setCanvasBg(opt.id)}
              >
                <span className={`lb-swatch is-${opt.id}`} aria-hidden="true" />
                <span>{opt.label}</span>
              </button>
            ))}
          </div>
          <button
            type="button"
            className="lb-action-btn"
            onClick={() => void handleCopyImage()}
            disabled={busyAction !== null}
            title="复制图片到剪贴板（PNG）"
          >
            <Icon name="copy" size={15} />
            <span className="lb-btn-text">复制图片</span>
          </button>
          <button
            type="button"
            className="lb-action-btn"
            onClick={() => void handleDownload()}
            disabled={busyAction !== null}
            title={`下载为 ${formattedFilename}`}
          >
            <Icon name="download" size={15} />
            <span className="lb-btn-text">下载</span>
          </button>
          <button
            ref={closeBtnRef}
            type="button"
            className="lb-action-btn is-close"
            onClick={onClose}
            aria-label="关闭看台 (Esc)"
            title="关闭看台 (Esc)"
          >
            <Icon name="x" size={16} />
            <span className="lb-btn-text">关闭</span>
          </button>
        </div>
      </header>

      <div
        ref={stageRef}
        className={`lb-stage ${dragging ? "is-dragging" : ""}`}
        onWheel={handleWheel}
        onPointerDown={handleStagePointerDown}
        onPointerMove={handleStagePointerMove}
        onPointerUp={handleStagePointerUp}
        onPointerCancel={handleStagePointerCancel}
      >
        <div className="lb-stage-inner">
          <div
            className={`lb-mat is-bg-${canvasBg}${natSize.w === 0 ? " is-loading" : ""}`}
            style={{
              transform: `translate3d(calc(-50% + ${pan.x}px), calc(-50% + ${pan.y}px), 0) scale(${scale}) rotate(${rotation}deg)`,
            }}
            onDoubleClick={handleDoubleClick}
          >
            <img
              key={item.id}
              src={item.src}
              alt={item.alt || captionText || headingLabel}
              draggable={false}
              onLoad={(e) => {
                const img = e.currentTarget;
                setNatSize({ w: img.naturalWidth, h: img.naturalHeight });
              }}
            />
          </div>
        </div>

        {count > 1 && (
          <>
            <button
              type="button"
              className="lb-nav is-prev"
              onClick={goPrev}
              aria-label="上一张图 (←)"
              title="上一张图 (←)"
            >
              <Icon name="chevronLeft" size={22} />
            </button>
            <button
              type="button"
              className="lb-nav is-next"
              onClick={goNext}
              aria-label="下一张图 (→)"
              title="下一张图 (→)"
            >
              <Icon name="chevron" size={22} />
            </button>
          </>
        )}
      </div>

      <footer className="lb-bottom">
        <div className="lb-pill" role="toolbar" aria-label="缩放与旋转控制">
          <button type="button" className="lb-pill-btn" onClick={zoomOut} aria-label="缩小 (-)" title="缩小 (-)">
            <Icon name="minus" size={15} />
          </button>
          <span className="lb-zoom-readout" aria-live="polite">{pct}%</span>
          <button type="button" className="lb-pill-btn" onClick={zoomIn} aria-label="放大 (+)" title="放大 (+)">
            <Icon name="plus" size={15} />
          </button>
          <span className="lb-pill-divider" aria-hidden="true" />
          <button
            type="button"
            className={`lb-pill-btn is-text ${isFitMode ? "is-active" : ""}`}
            aria-pressed={isFitMode}
            onClick={applyFit}
            title="适应屏幕 (0)"
          >
            <Icon name="fitScreen" size={14} />
            <span>适应</span>
          </button>
          <button
            type="button"
            className={`lb-pill-btn is-text ${isOneToOne ? "is-active" : ""}`}
            aria-pressed={isOneToOne}
            onClick={applyOneToOne}
            title="1:1 原始尺寸 (1)"
          >
            <span>1:1</span>
          </button>
          <button
            type="button"
            className="lb-pill-btn is-text"
            onClick={rotateCw}
            aria-label="顺时针旋转 90° (R)"
            title="顺时针旋转 90° (R)"
          >
            <Icon name="rotateCw" size={14} />
            <span>旋转</span>
          </button>
        </div>

        {captionText && (
          <div className={`lb-caption-bar ${captionExpanded ? "is-expanded" : ""}`}>
            <button
              type="button"
              className="lb-caption-toggle"
              aria-expanded={captionExpanded}
              onClick={() => setCaptionExpanded((v) => !v)}
              title={captionExpanded ? "收起图注" : "展开完整图注"}
            >
              <span className="lb-caption-text">{captionText}</span>
              <Icon name={captionExpanded ? "down" : "up"} size={14} className="lb-caption-chevron" />
            </button>
            <button
              type="button"
              className={`lb-caption-copy ${captionCopied ? "is-copied" : ""}`}
              onClick={() => void handleCopyCaption()}
              title="复制图注文字"
            >
              <Icon name={captionCopied ? "tick" : "copy"} size={13} />
              <span>{captionCopied ? "已复制" : "复制图注"}</span>
            </button>
          </div>
        )}
      </footer>
    </div>,
    document.body,
  );
}
