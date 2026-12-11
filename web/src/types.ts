export interface ChapterBudget {
  min_chars: number | null;
  max_chars: number | null;
}

export type FileRole = "body" | "frontmatter" | "backmatter" | "hidden";

export interface ChapterInfo {
  id: string;
  number: number | null;
  is_numbered: boolean;
  zone: string;
  role?: FileRole;
  title: string;
  display_title?: string;
  file: string;
  section_count: number;
  char_count: number;
  cjk_chars: number;
  latin_words: number;
  word_equiv: number;
  figure_count: number;
  table_count: number;
  equation_count: number;
  cite_count: number;
  unique_cite_count: number;
  figure_density_per_10k: number;
  table_density_per_10k: number;
  cite_density_per_10k: number;
  budget: ChapterBudget | null;
}

export interface TodoItem {
  id: string;
  macro: string;
  text: string;
  text_segments?: TableSegment[];
  raw: string;
  file: string;
  line: number;
  chapter_id: string;
  chapter_num: number | null;
  chapter_title: string;
  section_title: string;
  context: string;
  context_segments?: TableSegment[];
  override_title?: string | null;
  priority?: string | null;
}

export interface ComparePreset {
  id: string;
  title: string;
  figures: string[];
}

export interface OverlayCuration {
  file_roles: Record<string, FileRole>;
  display_titles: Record<string, string>;
  exclude_files: string[];
  figure_tags: Record<string, string[]>;
  compare_presets: ComparePreset[];
  extra_stopwords: string[];
  term_aliases: Record<string, string>;
  todo_overrides: Record<string, { title?: string; priority?: string }>;
}

export type ReviewTargetType = "chapter" | "figure" | "table" | "citation" | "todo" | "global";
export type ReviewCategory = "visual" | "consistency" | "prose" | "structure" | "blind_review";
export type ReviewSeverity = "error" | "warn" | "suggestion";
export type ReviewStatus = "open" | "resolved" | "dismissed";

export interface ReviewItem {
  id: string;
  target_type: ReviewTargetType;
  target_id: string;
  category: ReviewCategory;
  severity: ReviewSeverity;
  summary: string;
  detail: string;
  evidence_quote: string;
  status: ReviewStatus;
  created_by: string;
  updated_at: string;
}

export interface ReviewSummary {
  total: number;
  open: number;
  resolved: number;
  dismissed: number;
  by_severity_open: Record<ReviewSeverity, number>;
  by_target: Record<string, number>;
}

export interface ReviewsResponse {
  reviews: ReviewItem[];
  summary: ReviewSummary;
  curation: OverlayCuration;
  overlay_updated_at: string;
  revision: number;
  updated_at: string;
}

export interface NavigateCommand {
  view?: "overview" | "figures" | "tables" | "analytics" | "citations" | "graph";
  compare_figures?: string[];
  figure?: string;
  table?: string;
  search_query?: string;
  analytics_scope?: string;
  open_reviews?: boolean;
  review_id?: string;
  _seq?: number;
}

export interface OverviewResponse {
  project: {
    name: string;
    tex_root: string;
    main_tex: string;
    config_path: string | null;
    cache_dir: string;
    todo_macros: string[];
  };
  summary: {
    tex_file_count: number;
    chapter_count: number;
    section_count: number;
    total_chars: number;
    total_cjk_chars: number;
    figure_count: number;
    figure_asset_count: number;
    multi_image_figure_count: number;
    orphan_figure_count: number;
    stale_figure_count: number;
    table_count: number;
    complex_table_count: number;
    equation_count: number;
    bib_entry_count: number;
    cited_bib_count: number;
    uncited_bib_count: number;
    missing_cite_count: number;
    todo_count: number;
  };
  chapters: ChapterInfo[];
  todos: TodoItem[];
  bib_summary: {
    entry_count: number;
    cited_count: number;
    uncited_count: number;
    missing_count: number;
    missing_keys: string[];
  };
  external_checks_configured: number;
  curation?: OverlayCuration;
  review_summary?: ReviewSummary;
  overlay_updated_at?: string;
  revision: number;
  updated_at: string;
}

export interface RefContext {
  file: string;
  line: number;
  chapter_id: string;
  chapter_num: number | null;
  chapter_title: string;
  section_title: string;
  snippet: string;
}

export interface FigureSourceAttribution {
  rel_path: string;
  name: string;
  ext: string;
  match_type: string;
  source_mtime: number;
  is_stale: boolean;
  stale_delta_sec: number;
}

export interface FigureAsset {
  asset_id: string;
  exists: boolean;
  rel_path: string;
  filename: string;
  ext: string;
  size_bytes?: number;
  mtime?: number;
  pages?: number;
  width_pt: number | null;
  height_pt: number | null;
  width_mm: number | null;
  height_mm: number | null;
  aspect_ratio: number | null;
  index: number;
  raw_target: string;
  options: string;
  subcaption: string;
  sources: FigureSourceAttribution[];
  is_stale: boolean;
}

export interface FigureItem {
  id: string;
  number: string;
  label: string;
  labels: string[];
  caption_zh: string;
  caption_en: string;
  caption_zh_segments?: TableSegment[];
  caption_en_segments?: TableSegment[];
  file: string;
  line: number;
  chapter_id: string;
  chapter_num: number | null;
  chapter_title: string;
  section_title: string;
  is_multi_image: boolean;
  asset_count: number;
  assets: FigureAsset[];
  has_source: boolean;
  is_stale: boolean;
  refs: RefContext[];
  ref_count: number;
  tags?: string[];
  review_count?: number;
  open_review_count?: number;
}

export interface OrphanFigure {
  asset_id: string;
  rel_path: string;
  filename: string;
  ext: string;
  size_bytes: number;
  width_pt: number | null;
  height_pt: number | null;
  width_mm: number | null;
  height_mm: number | null;
  aspect_ratio: number | null;
}

export interface FiguresResponse {
  figures: FigureItem[];
  orphan_figures: OrphanFigure[];
  compare_presets?: ComparePreset[];
  chapters: { id: string; number: number | null; title: string }[];
  revision: number;
  updated_at: string;
}

export interface TableSegment {
  type: "text" | "math" | "bold" | "italic" | "code" | "todo" | "ref" | "eqref" | "cite";
  value: string;
  target?: string;
}

export interface TableCell {
  col_index: number;
  colspan: number;
  rowspan: number;
  align: "left" | "center" | "right";
  raw: string;
  plain: string;
  segments: TableSegment[];
  numbers: string[];
}

export interface TableItem {
  id: string;
  number: string;
  label: string;
  labels: string[];
  caption_zh: string;
  caption_en: string;
  caption_zh_segments?: TableSegment[];
  caption_en_segments?: TableSegment[];
  file: string;
  line: number;
  chapter_id: string;
  chapter_num: number | null;
  chapter_title: string;
  section_title: string;
  raw_latex: string;
  notes?: { raw: string; segments: TableSegment[] }[];
  env: string | null;
  col_count: number;
  row_count: number;
  header_rows: TableCell[][];
  body_rows: TableCell[][];
  has_complex_macros: boolean;
  fallback_reasons: string[];
  numeric_tokens: string[];
  refs: RefContext[];
  ref_count: number;
  review_count?: number;
  open_review_count?: number;
}

export interface TablesResponse {
  tables: TableItem[];
  chapters: { id: string; number: number | null; title: string }[];
  revision: number;
  updated_at: string;
}

export interface SearchTableHit {
  table_id: string;
  table_number: string;
  table_label: string;
  caption_zh: string;
  caption_en: string;
  chapter_id: string;
  chapter_title: string;
  file: string;
  line: number;
  row: number;
  col: number;
  is_header: boolean;
  cell_text: string;
  raw_latex?: string;
  numbers?: string[];
}

export interface SearchProseHit {
  numbers?: string[];
  file: string;
  line: number;
  chapter_id: string;
  chapter_num: number | null;
  chapter_title: string;
  text: string;
}

export interface SearchResponse {
  query: string;
  scope: "all" | "tables" | "prose";
  table_hits: SearchTableHit[];
  prose_hits: SearchProseHit[];
  total_hits: number;
}

export interface ExternalCheckResult {
  name: string;
  cmd: string[];
  status: "pass" | "warn" | "fail";
  returncode: number;
  duration_ms: number;
  ran_at: string;
  summary: string;
  format: "json" | "text";
  json_output: unknown;
  stdout: string;
  stderr: string;
}

export interface ChecksResponse {
  checks: ExternalCheckResult[];
  revision: number;
  updated_at: string;
}

export interface WordCloudTerm {
  word: string;
  count: number;
  weight: number;
  lang: "zh" | "en";
  is_acronym: boolean;
  chapter_count: number;
}

export interface ScopeOption {
  id: string;
  label: string;
}

export interface ChapterTfidf {
  chapter_id: string;
  chapter_num: number | null;
  chapter_title: string;
  top_terms: { word: string; score: number; count: number; lang: "zh" | "en" }[];
}

export interface SimilarityMatrix {
  chapters: { id: string; number: number | null; title: string }[];
  matrix: number[][];
}

export interface NgramRepetition {
  phrase: string;
  count: number;
  chapter_count: number;
  lang: "zh" | "en";
  samples: {
    file: string;
    line: number;
    chapter_id: string;
    chapter_num: number | null;
    chapter_title: string;
    text: string;
  }[];
}

export interface ParagraphStats {
  count: number;
  mean: number;
  median: number;
  p90: number;
  max: number;
  long_threshold: number;
  long_count: number;
  buckets: { label: string; count: number }[];
  long_paragraphs: {
    file: string;
    line: number;
    chapter_id: string;
    chapter_num: number | null;
    chapter_title: string;
    char_count: number;
    preview: string;
  }[];
}

export interface AcronymItem {
  acronym: string;
  definition: string;
  defined_in_nomenclature: boolean;
  total_mentions: number;
  chapters_used: number;
  expansion_count: number;
  status: "ok" | "repeated_expansion" | "used_before_expansion" | "undefined" | "unused";
  first_occurrence: {
    file: string;
    line: number;
    chapter_id: string;
    chapter_num: number | null;
    chapter_title: string;
  } | null;
  expansions: {
    file: string;
    line: number;
    chapter_id: string;
    chapter_num: number | null;
    chapter_title: string;
    full_form: string;
  }[];
}

export interface AnalyticsResponse {
  word_cloud: {
    scope: string;
    tokenizer: "jieba" | "fallback";
    custom_dict_size: number;
    available_scopes: ScopeOption[];
    zh_terms: WordCloudTerm[];
    en_terms: WordCloudTerm[];
    combined: WordCloudTerm[];
  };
  chapter_tfidf: ChapterTfidf[];
  similarity_matrix: SimilarityMatrix;
  ngram_repetitions: NgramRepetition[];
  paragraphs: ParagraphStats;
  acronyms: AcronymItem[];
  revision: number;
  updated_at: string;
}

export interface KwicResponse {
  word: string;
  scope: string;
  total_occurrences: number;
  chapter_counts: {
    chapter_id: string;
    chapter_num: number | null;
    chapter_title: string;
    count: number;
  }[];
  hits: {
    file: string;
    line: number;
    chapter_id: string;
    chapter_num: number | null;
    chapter_title: string;
    text: string;
    match_count: number;
  }[];
}

export interface CitationsResponse {
  summary: {
    entry_count: number;
    cited_count: number;
    uncited_count: number;
    missing_count: number;
    total_cite_events: number;
    median_year: number | null;
    recent_5y_pct: number;
    unknown_year_total: number;
    unknown_year_cited: number;
  };
  year_histogram: { year: number; total: number; cited: number }[];
  entry_types: { type: string; count: number }[];
  chapters: {
    id: string;
    number: number | null;
    title: string;
    cite_count: number;
    unique_cite_count: number;
    cite_density_per_10k: number;
  }[];
  top_refs: {
    key: string;
    title: string;
    author: string;
    year: number | null;
    type: string;
    total_cites: number;
    chapter_counts: Record<string, number>;
  }[];
  chapter_year_heatmap: {
    chapter_id: string;
    chapter_num: number | null;
    chapter_title: string;
    total_cites: number;
    bands: Record<string, number>;
  }[];
  uncited_entries: {
    key: string;
    type: string;
    year: number | null;
    title: string;
    author: string;
    file: string;
  }[];
  missing_citations: {
    key: string;
    count: number;
    locations: {
      file: string;
      line: number;
      chapter_id: string;
      chapter_num: number | null;
      chapter_title: string;
    }[];
  }[];
  revision: number;
  updated_at: string;
}

export interface EvolutionCommit {
  hash: string;
  short_hash: string;
  date: string;
  date_day: string;
  author: string;
  subject: string;
  added_lines: number;
  deleted_lines: number;
  files_changed: number;
  estimated_chars: number;
  figure_count: number;
  table_count: number;
  equation_count: number;
  net_lines: number;
}

export interface EvolutionResponse {
  available: boolean;
  reason: string | null;
  branch: string | null;
  commit_count: number;
  first_date?: string;
  last_date?: string;
  commits: EvolutionCommit[];
  revision: number;
  updated_at: string;
}

export type LabelKind = "figure" | "table" | "equation" | "chapter" | "section" | "other";

export interface GraphChapter {
  id: string;
  number: number | null;
  title: string;
  display_title?: string;
  file: string;
  label_count: number;
  outgoing_refs: number;
  incoming_refs: number;
  cross_outgoing: number;
  cross_incoming: number;
}

export interface GraphChapterEdge {
  source: string;
  target: string;
  count: number;
  is_cross_chapter: boolean;
  by_kind: Record<string, number>;
}

export interface GraphIncomingRef {
  file: string;
  line: number;
  chapter_id: string;
  chapter_num: number | null;
  chapter_title: string;
  section_title: string;
  cmd: string;
  is_cross_chapter: boolean;
  snippet: string;
}

export interface GraphOutgoingRef {
  target: string;
  target_kind: LabelKind;
  target_title: string;
  target_number: string;
  target_chapter_id: string;
  target_chapter_num: number | null;
  target_chapter_title: string;
  file: string;
  line: number;
  section_title: string;
  cmd: string;
  is_cross_chapter: boolean;
  snippet: string;
}

export interface GraphNode {
  id: string;
  label: string;
  kind: LabelKind;
  number: string;
  title: string;
  file: string;
  line: number;
  chapter_id: string;
  chapter_num: number | null;
  chapter_title: string;
  section_title: string;
  incoming_count: number;
  cross_incoming_count: number;
  is_orphan: boolean;
  incoming_refs: GraphIncomingRef[];
}

export interface OrphanLabelItem {
  label: string;
  kind: LabelKind;
  number: string;
  title: string;
  file: string;
  line: number;
  chapter_id: string;
  chapter_num: number | null;
  chapter_title: string;
  section_title: string;
}

export interface DanglingRefItem {
  label: string;
  count: number;
  locations: {
    file: string;
    line: number;
    chapter_id: string;
    chapter_num: number | null;
    chapter_title: string;
    section_title: string;
    cmd: string;
    snippet: string;
  }[];
}

export interface GraphResponse {
  summary: {
    total_labels: number;
    total_refs: number;
    resolved_refs: number;
    cross_chapter_refs: number;
    same_chapter_refs: number;
    orphan_label_count: number;
    dangling_ref_count: number;
    by_kind: Record<LabelKind, number>;
  };
  chapters: GraphChapter[];
  chapter_edges: GraphChapterEdge[];
  nodes: GraphNode[];
  outgoing_by_chapter: Record<string, GraphOutgoingRef[]>;
  orphan_labels: OrphanLabelItem[];
  dangling_refs: DanglingRefItem[];
  revision: number;
  updated_at: string;
}

export interface AiAccessToolInfo {
  name: string;
  description: string;
}

export interface AiAccessResponse {
  mcp_url: string;
  protocol_version: string;
  skill_path: string | null;
  skill_content: string;
  config_path: string | null;
  stdio_cmd: string;
  connected_browsers: number;
  total_tools: number;
  tool_groups: {
    read: AiAccessToolInfo[];
    curate_review: AiAccessToolInfo[];
    paired_ui: AiAccessToolInfo[];
  };
}

export interface OutlineHeading {
  level: "chapter" | "section" | "subsection" | "subsubsection" | "paragraph";
  starred: boolean;
  title: string;
  file: string;
  line: number;
  chapter_id: string;
  chapter_num: number | null;
  zone: string;
}

export interface ReaderParagraph {
  file: string;
  line: number;
  end_line: number;
  chapter_id: string;
  char_count: number;
  text: string;
  segments?: TableSegment[];
}

export interface ReaderEquation {
  id: string;
  file: string;
  line: number;
  end_line: number;
  chapter_id: string;
  chapter_num: number | null;
  env: string;
  numbered: boolean;
  number: string | null;
  labels: string[];
  latex: string;
}

export interface ReaderListItem {
  line: number;
  end_line: number;
  text: string;
  segments: TableSegment[];
}

export interface ReaderListBlock {
  id: string;
  file: string;
  line: number;
  end_line: number;
  chapter_id: string;
  ordered: boolean;
  items: ReaderListItem[];
}

export interface ReaderBibPreview {
  key: string;
  type: string;
  title: string;
  author: string;
  year: number | null;
  venue: string;
  /** Printed bibliography number (from main.bbl, else first-citation order). */
  cite_number?: number | null;
}

export interface ReaderPdfMeta {
  available: boolean;
  filename: string | null;
  size_bytes: number;
  mtime_ns: number;
  page_count: number | null;
  synctex_available: boolean;
}

export interface SyncTexBox {
  page: number;
  x: number;
  y: number;
  h: number;
  v: number;
  width: number;
  height: number;
}

export interface SyncTexForwardResponse {
  available: boolean;
  page: number | null;
  boxes: SyncTexBox[];
}

export interface SyncTexBackwardResponse {
  available: boolean;
  file: string | null;
  line: number | null;
  column: number | null;
}

export interface ReaderSourceResponse {
  file: string;
  line_count: number;
  lines: string[];
}

export interface ReaderResponse {
  chapters: {
    id: string;
    number: number | null;
    title: string;
    file: string;
    zone: string;
    char_count: number;
  }[];
  outline: OutlineHeading[];
  paragraphs: ReaderParagraph[];
  equations: ReaderEquation[];
  lists: ReaderListBlock[];
  bib_map: Record<string, ReaderBibPreview>;
  pdf: ReaderPdfMeta;
  revision: number;
  updated_at: string;
}
