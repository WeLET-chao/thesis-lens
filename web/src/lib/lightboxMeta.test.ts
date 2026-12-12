import test from "node:test";
import assert from "node:assert/strict";
import {
  clampZoom,
  computeDoubleClickScale,
  computeFitScale,
  extractFigureToken,
  extractYearFromText,
  formatLightboxFilename,
  isBackgroundCloseGesture,
  nextRotation,
  resolveCaptionText,
  resolveExtension,
  sanitizeFilenamePart,
  stepZoom,
} from "./lightboxMeta.ts";

test("extractFigureToken parses English and Chinese labels and falls back to imgNN", () => {
  assert.equal(extractFigureToken(["Fig. 3: Circuit diagram"], 0), "Fig3");
  assert.equal(extractFigureToken(["Figure 3a shows waveform"], 1), "Fig3a");
  assert.equal(extractFigureToken(["Fig 3-1 overview"], 2), "Fig3-1");
  assert.equal(extractFigureToken(["图 3 整体架构"], 0), "图3");
  assert.equal(extractFigureToken(["图3-1 同步降压转换器拓扑"], 0), "图3-1");
  assert.equal(extractFigureToken(["图 4.2(b) 仿真波形"], 0), "图4.2b");
  assert.equal(extractFigureToken(["no label here", undefined], 0), "img01");
  assert.equal(extractFigureToken([""], 8), "img09");
});

test("sanitizeFilenamePart strips illegal chars, collapses separators, and truncates cleanly", () => {
  assert.equal(sanitizeFilenamePart('Low/Power: SAR*ADC?"<test>|v1\n'), "Low_Power_SAR_ADC_test_v1");
  assert.equal(sanitizeFilenamePart("  ___Hello,   World!___  "), "Hello_World");
  const long = sanitizeFilenamePart("Very_Long_Academic_Paper_Title_About_Low_Power_Circuit_Synthesis_Automation", 30);
  assert.ok(long.length <= 30);
  assert.ok(!long.endsWith("_"));
});

test("resolveExtension prefers MIME type, falls back to filename/URL, defaults to png", () => {
  assert.equal(resolveExtension("image/png", "/api/img/1"), "png");
  assert.equal(resolveExtension("image/jpeg; charset=utf-8", "/api/img/1"), "jpg");
  assert.equal(resolveExtension("image/webp", "/api/img/1"), "webp");
  assert.equal(resolveExtension("image/svg+xml", "/api/img/1"), "svg");
  assert.equal(resolveExtension(null, "/assets/plot.webp?rev=2"), "webp");
  assert.equal(resolveExtension(null, "/api/figure/123", "layout.jpeg"), "jpg");
  assert.equal(resolveExtension(null, "/api/figure/123", "layout.pdf"), "png");
});

test("formatLightboxFilename builds clean academic filenames and omits missing parts", () => {
  assert.equal(
    formatLightboxFilename(
      { id: "1", src: "/api/img/1", figureLabel: "Fig. 3" },
      { year: 2024, venue: "JSSC", title: "LowPower SAR ADC" },
      0,
      "image/png",
    ),
    "2024_JSSC_LowPower_SAR_ADC_Fig3.png",
  );
  assert.equal(
    formatLightboxFilename(
      { id: "2", src: "/api/img/2", caption: "Figure 3a measured efficiency" },
      { year: "2024", paperId: "arXiv2403.01234v2", title: "LowPower SAR ADC" },
      0,
      "image/jpeg",
    ),
    "2024_arXiv2403.01234v2_LowPower_SAR_ADC_Fig3a.jpg",
  );
  assert.equal(
    formatLightboxFilename(
      { id: "3", src: "/api/img/3", figureLabel: "图 3-1" },
      { year: "2026-12-12T18:00:00Z", venue: "Thesis", title: "低功耗SAR ADC设计" },
      0,
    ),
    "2026_Thesis_低功耗SAR_ADC设计_图3-1.png",
  );
  // Missing year & venue -> no leading/double underscores
  const sparse = formatLightboxFilename(
    { id: "4", src: "/api/img/4", alt: "unlabeled chart" },
    { title: "Clean Title" },
    2,
  );
  assert.equal(sparse, "Clean_Title_img03.png");
  assert.ok(!sparse.includes("__"));
});

test("computeFitScale swaps dimensions at 90 and 270 degrees", () => {
  const fit0 = computeFitScale(2000, 1000, 1048, 848, 0);
  // padW = 1000, padH = 800 -> min(1000/2000, 800/1000) = 0.5
  assert.equal(fit0, 0.5);

  const fit90 = computeFitScale(2000, 1000, 1048, 848, 90);
  // swapped: effW = 1000, effH = 2000 -> min(1000/1000, 800/2000) = 0.4
  assert.equal(fit90, 0.4);

  const fit270 = computeFitScale(2000, 1000, 1048, 848, 270);
  assert.equal(fit270, 0.4);
});

test("zoom, rotation, double-click, anti-drag-close, and caption helpers", () => {
  assert.equal(clampZoom(0.05), 0.25);
  assert.equal(clampZoom(20), 8);
  assert.ok(stepZoom(1, 1) > 1);
  assert.ok(stepZoom(1, -1) < 1);
  assert.equal(nextRotation(0), 90);
  assert.equal(nextRotation(270), 0);

  // Double-click: large image (fit=0.5) toggles Fit <-> 1:1; small image (fit=1) toggles Fit <-> 200%
  assert.equal(computeDoubleClickScale(0.5, 0.5), 1);
  assert.equal(computeDoubleClickScale(1, 0.5), 0.5);
  assert.equal(computeDoubleClickScale(1, 1), 2);
  assert.equal(computeDoubleClickScale(2, 1), 1);

  // Anti-drag-close: only non-drag backdrop click closes
  assert.equal(isBackgroundCloseGesture(true, true, 0), true);
  assert.equal(isBackgroundCloseGesture(true, true, 4), true);
  assert.equal(isBackgroundCloseGesture(true, true, 12), false);
  assert.equal(isBackgroundCloseGesture(false, true, 0), false);
  assert.equal(isBackgroundCloseGesture(true, false, 0), false);

  assert.equal(extractYearFromText("2026-12-12T10:00:00Z"), "2026");
  assert.equal(resolveCaptionText({ id: "1", src: "x", caption: "主图注", subcaption: "(a) 子图" }), "主图注 · (a) 子图");
  assert.equal(resolveCaptionText({ id: "2", src: "x", alt: "回退说明" }), "回退说明");
});
