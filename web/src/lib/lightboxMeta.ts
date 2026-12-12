export type CanvasBg = "white" | "gray" | "dark";

export interface LightboxItem {
  id: string;
  src: string;
  /** Explicit figure label if known from structured metadata, e.g. "图 3-1" or "Fig. 3". */
  figureLabel?: string;
  /** Full caption text (ZH / EN combined or primary). */
  caption?: string;
  /** Optional subfigure caption. */
  subcaption?: string;
  /** Fallback alt text when caption is absent. */
  alt?: string;
  /** Original filename hint for extension fallback. */
  filenameHint?: string;
}

export interface PaperMeta {
  year?: string | number | null;
  venue?: string | null;
  paperId?: string | null;
  title?: string | null;
}

export const MIN_ZOOM = 0.25;
export const MAX_ZOOM = 8;
export const DRAG_CLOSE_THRESHOLD_PX = 5;

const MIME_EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/webp": "webp",
  "image/svg+xml": "svg",
  "image/gif": "gif",
  "image/avif": "avif",
};

const VALID_EXT = new Set(["png", "jpg", "jpeg", "webp", "svg", "gif", "avif"]);

export function extractYearFromText(input?: string | number | null): string {
  if (input === null || input === undefined) return "";
  const match = String(input).match(/\b(19|20)\d{2}\b/);
  return match ? match[0] : "";
}

/**
 * Clean a filename segment: strip illegal OS characters and control chars,
 * collapse whitespace/punctuation into single underscores, and cap length cleanly.
 */
export function sanitizeFilenamePart(raw: string, maxLen = 48): string {
  const cleaned = raw
    .replace(/[\x00-\x1f\x7f]/g, "")
    .replace(/[/\\:*?"<>|]/g, " ")
    .replace(/[\s,;:!?()[\]{}（）【】《》「」『』、，。；：！？·•—–~`'"]+/g, "_")
    .replace(/\.{2,}/g, ".")
    .replace(/_+/g, "_")
    .replace(/^[_.\s]+|[_.\s]+$/g, "");
  if (!cleaned) return "";
  if (cleaned.length <= maxLen) return cleaned;
  return cleaned.slice(0, maxLen).replace(/[_.]+$/g, "");
}

/**
 * Extract a normalized figure token from structured label, caption, or alt text.
 * Examples:
 * - "Fig. 3" / "Figure 3a" -> "Fig3" / "Fig3a"
 * - "图 3" / "图3-1" / "图 3.2(b)" -> "图3" / "图3-1" / "图3.2b"
 * Falls back to "img01", "img02", ... when no figure number is recognizable.
 */
export function extractFigureToken(
  sources: Array<string | undefined | null>,
  fallbackIndex = 0,
): string {
  for (const raw of sources) {
    if (!raw) continue;
    const text = raw.trim();
    if (!text) continue;

    // English: Fig. 3 / Figure 3a / Fig 3-1 / Fig. 3.2(a)
    const en = text.match(/\b(?:fig(?:ure)?\.?)\s*(\d+(?:[.-]\d+)*)\s*(?:\(([a-z])\)|([a-z])(?![a-z]))?/i);
    if (en) {
      const sub = en[2] || en[3] || "";
      return `Fig${en[1]}${sub.toLowerCase()}`;
    }

    // Chinese: 图 3 / 图3-1 / 图 3.2(a) / 图3a
    const zh = text.match(/图\s*(\d+(?:[.-]\d+)*)\s*(?:[（(]([a-z])[）)]|([a-z])(?![a-z]))?/i);
    if (zh) {
      const sub = zh[2] || zh[3] || "";
      return `图${zh[1]}${sub.toLowerCase()}`;
    }
  }
  return `img${String(Math.max(1, fallbackIndex + 1)).padStart(2, "0")}`;
}

export function resolveExtension(
  mime?: string | null,
  url?: string | null,
  filenameHint?: string | null,
): string {
  if (mime) {
    const base = mime.split(";")[0].trim().toLowerCase();
    if (MIME_EXT[base]) return MIME_EXT[base];
  }
  for (const candidate of [filenameHint, url]) {
    if (!candidate) continue;
    const pathPart = candidate.split(/[?#]/)[0];
    const match = pathPart.match(/\.([a-zA-Z0-9]+)$/);
    if (match) {
      const ext = match[1].toLowerCase();
      if (VALID_EXT.has(ext)) return ext === "jpeg" ? "jpg" : ext;
    }
  }
  return "png";
}

/**
 * Format download filename:
 *   年份_刊会简称或编号_论文短标题_图号.扩展名
 * Missing fields are omitted with zero redundant underscores.
 */
export function formatLightboxFilename(
  item: LightboxItem,
  meta: PaperMeta,
  index: number,
  mime?: string | null,
): string {
  const year = extractYearFromText(meta.year);
  const venueOrId = sanitizeFilenamePart(String(meta.venue || meta.paperId || ""), 28);
  const title = sanitizeFilenamePart(String(meta.title || ""), 40);
  const figToken = sanitizeFilenamePart(
    extractFigureToken([item.figureLabel, item.subcaption, item.caption, item.alt], index),
    24,
  );
  const ext = resolveExtension(mime, item.src, item.filenameHint);
  const parts = [year, venueOrId, title, figToken].filter(Boolean);
  const stem = parts.length ? parts.join("_") : `img${String(index + 1).padStart(2, "0")}`;
  return `${stem}.${ext}`;
}

export function clampZoom(scale: number): number {
  if (!Number.isFinite(scale)) return 1;
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, scale));
}

export function stepZoom(current: number, direction: 1 | -1): number {
  const factor = direction > 0 ? 1.25 : 0.8;
  return clampZoom(Math.round(current * factor * 100) / 100);
}

export function nextRotation(deg: number): number {
  return ((deg % 360) + 360 + 90) % 360;
}

/**
 * Compute scale to fit an image inside a viewport, automatically swapping
 * natural width and height when rotated 90° or 270°.
 */
export function computeFitScale(
  naturalWidth: number,
  naturalHeight: number,
  viewportWidth: number,
  viewportHeight: number,
  rotationDeg: number,
): number {
  if (naturalWidth <= 0 || naturalHeight <= 0 || viewportWidth <= 0 || viewportHeight <= 0) {
    return 1;
  }
  const swapped = Math.abs(rotationDeg % 180) === 90;
  const effW = swapped ? naturalHeight : naturalWidth;
  const effH = swapped ? naturalWidth : naturalHeight;
  const padW = Math.max(40, viewportWidth - 48);
  const padH = Math.max(40, viewportHeight - 48);
  return clampZoom(Math.min(padW / effW, padH / effH, 1));
}

/**
 * Double-click target scale: if currently near Fit, zoom to 1:1 (or 200% if the
 * natural image is already smaller than the viewport); otherwise return to Fit.
 */
export function computeDoubleClickScale(
  currentScale: number,
  fitScale: number,
): number {
  const nearFit = Math.abs(currentScale - fitScale) < 0.06;
  if (!nearFit) return fitScale;
  return fitScale >= 0.96 ? 2 : 1;
}

/** Only close on backdrop click when pointer started & ended on backdrop without dragging. */
export function isBackgroundCloseGesture(
  downOnBackdrop: boolean,
  upOnBackdrop: boolean,
  distancePx: number,
): boolean {
  return downOnBackdrop && upOnBackdrop && distancePx <= DRAG_CLOSE_THRESHOLD_PX;
}

/** Best-effort caption text for display and clipboard copy. */
export function resolveCaptionText(item: LightboxItem): string {
  const parts: string[] = [];
  if (item.caption?.trim()) parts.push(item.caption.trim());
  if (item.subcaption?.trim() && !item.caption?.includes(item.subcaption.trim())) {
    parts.push(item.subcaption.trim());
  }
  if (parts.length > 0) return parts.join(" · ");
  if (item.alt?.trim()) return item.alt.trim();
  return "";
}
