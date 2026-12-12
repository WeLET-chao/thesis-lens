import { formatLightboxFilename } from "./lightboxMeta";
import type { LightboxItem, PaperMeta } from "./lightboxMeta";

export interface ActionFeedback {
  ok: boolean;
  message: string;
}

async function blobToPng(blob: Blob): Promise<Blob> {
  if (blob.type === "image/png") return blob;
  const bitmapUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.crossOrigin = "anonymous";
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("decode failed"));
      el.src = bitmapUrl;
    });
    const w = img.naturalWidth || img.width || 1;
    const h = img.naturalHeight || img.height || 1;
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("canvas unavailable");
    ctx.drawImage(img, 0, 0, w, h);
    const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!png) throw new Error("png encode failed");
    return png;
  } finally {
    URL.revokeObjectURL(bitmapUrl);
  }
}

/** Copy image directly to clipboard as image/png (converting JPEG/WebP/SVG via offscreen canvas). */
export async function copyImageToClipboard(src: string): Promise<ActionFeedback> {
  if (typeof navigator === "undefined" || !navigator.clipboard?.write || typeof ClipboardItem === "undefined") {
    return { ok: false, message: "当前浏览器不支持复制图片" };
  }
  try {
    const res = await fetch(src, { credentials: "same-origin" });
    if (!res.ok) return { ok: false, message: `读取图片失败（${res.status}）` };
    const blob = await res.blob();
    const pngBlob = await blobToPng(blob);
    await navigator.clipboard.write([new ClipboardItem({ "image/png": pngBlob })]);
    return { ok: true, message: "已复制图片" };
  } catch (err) {
    if (err instanceof DOMException && err.name === "NotAllowedError") {
      return { ok: false, message: "剪贴板权限被拒绝" };
    }
    return { ok: false, message: "复制图片失败" };
  }
}

/** Reliable same-origin Blob download with formatted filename and timely ObjectURL cleanup. */
export async function downloadLightboxImage(
  item: LightboxItem,
  meta: PaperMeta,
  index: number,
): Promise<ActionFeedback & { filename: string }> {
  const fallbackName = formatLightboxFilename(item, meta, index);
  try {
    const res = await fetch(item.src, { credentials: "same-origin" });
    if (!res.ok) {
      return { ok: false, filename: fallbackName, message: `下载失败（${res.status}）` };
    }
    const blob = await res.blob();
    const filename = formatLightboxFilename(item, meta, index, blob.type || res.headers.get("content-type"));
    const objectUrl = URL.createObjectURL(blob);
    try {
      const a = document.createElement("a");
      a.href = objectUrl;
      a.download = filename;
      a.rel = "noopener";
      document.body.appendChild(a);
      a.click();
      a.remove();
    } finally {
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
    }
    return { ok: true, filename, message: `已开始下载 ${filename}` };
  } catch {
    return { ok: false, filename: fallbackName, message: "下载图片失败" };
  }
}
