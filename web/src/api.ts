import type {
  AiAccessResponse,
  AnalyticsResponse,
  ChecksResponse,
  CitationsResponse,
  EvolutionResponse,
  FiguresResponse,
  GraphResponse,
  KwicResponse,
  OverviewResponse,
  ReviewItem,
  ReviewStatus,
  ReviewsResponse,
  ReaderResponse,
  ReaderSourceResponse,
  SyncTexBackwardResponse,
  SyncTexForwardResponse,
  SearchResponse,
  TablesResponse,
} from "./types";

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}: ${await res.text()}`);
  }
  return (await res.json()) as T;
}

export function fetchOverview(refresh = false): Promise<OverviewResponse> {
  return fetchJson<OverviewResponse>(refresh ? "/api/overview?refresh=1" : "/api/overview");
}

export function fetchFigures(): Promise<FiguresResponse> {
  return fetchJson<FiguresResponse>("/api/figures");
}

export function fetchTables(): Promise<TablesResponse> {
  return fetchJson<TablesResponse>("/api/tables");
}

export function fetchChecks(refresh = false): Promise<ChecksResponse> {
  return fetchJson<ChecksResponse>(refresh ? "/api/checks?refresh=1" : "/api/checks");
}

export function fetchAnalytics(scope = "all"): Promise<AnalyticsResponse> {
  return fetchJson<AnalyticsResponse>(`/api/analytics?scope=${encodeURIComponent(scope)}`);
}

export function fetchKwic(word: string, scope = "all"): Promise<KwicResponse> {
  const params = new URLSearchParams({ word, scope });
  return fetchJson<KwicResponse>(`/api/kwic?${params.toString()}`);
}

export function fetchReader(): Promise<ReaderResponse> {
  return fetchJson<ReaderResponse>("/api/reader");
}

export function fetchCitations(): Promise<CitationsResponse> {
  return fetchJson<CitationsResponse>("/api/citations");
}

export function fetchEvolution(): Promise<EvolutionResponse> {
  return fetchJson<EvolutionResponse>("/api/evolution");
}

export function fetchGraph(): Promise<GraphResponse> {
  return fetchJson<GraphResponse>("/api/graph");
}

export function fetchReviews(): Promise<ReviewsResponse> {
  return fetchJson<ReviewsResponse>("/api/reviews");
}

export function fetchAiAccess(): Promise<AiAccessResponse> {
  return fetchJson<AiAccessResponse>("/api/ai-access");
}

export async function updateReviewStatus(
  id: string,
  status: ReviewStatus,
): Promise<{ ok: boolean; review: ReviewItem }> {
  const res = await fetch("/api/reviews/status", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id, status }),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}: ${await res.text()}`);
  }
  return (await res.json()) as { ok: boolean; review: ReviewItem };
}

export async function postUiContext(payload: Record<string, unknown>): Promise<void> {
  try {
    await fetch("/api/ui-context", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  } catch {
    // Ignore transient network errors during background context reporting
  }
}

export function searchThesis(
  query: string,
  scope: "all" | "tables" | "prose" = "all",
): Promise<SearchResponse> {
  const params = new URLSearchParams({ q: query, scope });
  return fetchJson<SearchResponse>(`/api/search?${params.toString()}`);
}

export function figureImageUrl(assetId: string, dpi: 180 | 300 = 180, rev = 0): string {
  return `/api/figures/image?asset_id=${encodeURIComponent(assetId)}&dpi=${dpi}&r=${rev}`;
}

export function readerPdfUrl(rev = 0, mtimeNs = 0): string {
  return `/api/reader/pdf?r=${rev}&m=${mtimeNs}`;
}

export function fetchReaderSource(file: string): Promise<ReaderSourceResponse> {
  return fetchJson<ReaderSourceResponse>(`/api/reader/source?file=${encodeURIComponent(file)}`);
}

export function fetchSyncTexForward(file: string, line: number, col = 1): Promise<SyncTexForwardResponse> {
  const params = new URLSearchParams({ file, line: String(line), col: String(col) });
  return fetchJson<SyncTexForwardResponse>(`/api/reader/synctex/forward?${params.toString()}`);
}

export function fetchSyncTexBackward(page: number, x: number, y: number): Promise<SyncTexBackwardResponse> {
  const params = new URLSearchParams({ page: String(page), x: x.toFixed(2), y: y.toFixed(2) });
  return fetchJson<SyncTexBackwardResponse>(`/api/reader/synctex/backward?${params.toString()}`);
}

export async function copyToClipboard(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.style.position = "fixed";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.select();
  document.execCommand("copy");
  document.body.removeChild(ta);
}
