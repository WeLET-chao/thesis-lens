import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  fetchAnalytics,
  fetchCitations,
  fetchEvolution,
  fetchFigures,
  fetchOverview,
  fetchReader,
  fetchReviews,
  fetchGraph,
  fetchAiAccess,
  postUiContext,
  fetchTables,
} from "./api";
import { AnalyticsView } from "./components/AnalyticsView";
import { ChecklistDrawer } from "./components/ChecklistDrawer";
import { CitationEvolutionView } from "./components/CitationEvolutionView";
import { CommandPalette } from "./components/CommandPalette";
import type { PaletteItem } from "./components/CommandPalette";
import { FigureView } from "./components/FigureView";
import { Icon } from "./components/Icon";
import type { IconName } from "./components/Icon";
import { OverviewView } from "./components/OverviewView";
import { ReaderView } from "./components/ReaderView";
import { AiAccessModal } from "./components/AiAccessModal";
import { GraphView } from "./components/GraphView";
import { ReviewsDrawer } from "./components/ReviewsDrawer";
import { SelfCheckView } from "./components/SelfCheckView";
import { TableView } from "./components/TableView";
import { extractYearFromText } from "./lib/lightboxMeta";
import { bindNotesProject, notesToMarkdown, useNotes } from "./lib/notes";
import { navigate, readerHref, routeHref, useRoute } from "./lib/router";
import type { ActiveView } from "./lib/router";
import { downloadText } from "./lib/storage";
import { THEMES, THEME_LABEL, useTheme } from "./lib/theme";
import { ThemePicker } from "./components/ThemePicker";
import type {
  AnalyticsResponse,
  CitationsResponse,
  EvolutionResponse,
  FiguresResponse,
  OverviewResponse,
  ReaderResponse,
  AiAccessResponse,
  GraphResponse,
  NavigateCommand,
  ReviewsResponse,
  TablesResponse,
} from "./types";

interface NavEntry {
  view: ActiveView;
  label: string;
  icon: IconName;
  count?: number | string;
}

const VIEW_TITLES: Record<ActiveView, { title: string; hint: string }> = {
  overview: { title: "总览", hint: "篇幅、图表、引文与待补概况" },
  selfcheck: { title: "答辩前自查", hint: "引用、图表、术语与待补规则核对" },
  reader: { title: "章节精读", hint: "按大纲阅读正文，图表与引用双向跳转" },
  figures: { title: "图库与对比", hint: "预览、源码溯源与 2–4 图同步对比" },
  tables: { title: "表格与数值", hint: "结构化表格、双表对照与全书数值检索" },
  analytics: { title: "文本与词云", hint: "词频、TF-IDF、相似度、长段与缩写" },
  citations: { title: "引文与演化", hint: "文献年代、章节引用矩阵与 Git 写作曲线" },
  graph: { title: "引用图谱", hint: "浏览交叉引用、孤立标签与悬空引用" },
};

export function App() {
  const route = useRoute();
  const view = route.view;
  const [themePref, setThemePref, systemPair, setSystemPair] = useTheme();
  const notes = useNotes();

  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [graph, setGraph] = useState<GraphResponse | null>(null);
  const [reviews, setReviews] = useState<ReviewsResponse | null>(null);
  const [reviewsOpen, setReviewsOpen] = useState(false);
  const [highlightReviewId, setHighlightReviewId] = useState<string | null>(null);
  const [navDirective, setNavDirective] = useState<NavigateCommand | null>(null);
  const [aiAccessOpen, setAiAccessOpen] = useState(false);
  const [aiAccessData, setAiAccessData] = useState<AiAccessResponse | null>(null);
  const [aiAccessLoading, setAiAccessLoading] = useState(false);
  const [figures, setFigures] = useState<FiguresResponse | null>(null);
  const [tables, setTables] = useState<TablesResponse | null>(null);
  const [reader, setReader] = useState<ReaderResponse | null>(null);
  const [analytics, setAnalytics] = useState<AnalyticsResponse | null>(null);
  const [analyticsAll, setAnalyticsAll] = useState<AnalyticsResponse | null>(null);
  const [analyticsScope, setAnalyticsScope] = useState("all");
  const [citations, setCitations] = useState<CitationsResponse | null>(null);
  const [evolution, setEvolution] = useState<EvolutionResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sseState, setSseState] = useState<"connecting" | "live" | "offline">("connecting");
  const [navOpen, setNavOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [checklistOpen, setChecklistOpen] = useState(false);

  const revision = overview?.revision ?? 0;
  const projectName = overview?.project.name ?? "thesis";

  const report = useCallback((err: unknown) => setError(err instanceof Error ? err.message : String(err)), []);

  // Track interactive state for POST /api/ui-context
  const uiStateRef = useRef<{
    compare_figures: string[];
    selected_figure: string | null;
    search_query: string;
    selected_table: string | null;
  }>({
    compare_figures: [],
    selected_figure: null,
    search_query: "",
    selected_table: null,
  });
  const [uiPing, setUiPing] = useState(0);

  const loadCore = useCallback(async (forceRefresh = false) => {
    try {
      const ov = await fetchOverview(forceRefresh);
      const [figs, tabs, revs] = await Promise.all([fetchFigures(), fetchTables(), fetchReviews()]);
      setOverview(ov);
      setReviews(revs);
      setFigures(figs);
      setTables(tabs);
      setError(null);
    } catch (err) {
      report(err);
    } finally {
      setLoading(false);
    }
  }, [report]);

  useEffect(() => {
    void loadCore(false);
  }, [loadCore]);

  useEffect(() => {
    if (overview) bindNotesProject(overview.project.name);
  }, [overview]);

  useEffect(() => {
    document.title = overview ? `${VIEW_TITLES[view].title} · ${overview.project.name} · thesis-lens` : "thesis-lens";
  }, [view, overview]);

  // Lazy data per view; re-fetch when the snapshot revision changes.
  const needReader = view === "reader" || paletteOpen;
  useEffect(() => {
    if (!overview || !needReader) return;
    if (reader && reader.revision === revision) return;
    fetchReader().then(setReader).catch(report);
  }, [needReader, overview, revision, reader]);

  const needCitations = view === "citations" || view === "selfcheck";
  useEffect(() => {
    if (!overview || !needCitations) return;
    if (citations && citations.revision === revision) return;
    fetchCitations().then(setCitations).catch(report);
  }, [needCitations, overview, revision, citations]);

  useEffect(() => {
    if (!overview || view !== "citations") return;
    if (evolution && evolution.revision === revision) return;
    fetchEvolution().then(setEvolution).catch(report);
  }, [view, overview, revision, evolution]);

  useEffect(() => {
    if (!overview || view !== "analytics") return;
    fetchAnalytics(analyticsScope).then(setAnalytics).catch(report);
  }, [view, analyticsScope, overview, revision]);

  const needAnalyticsAll = view === "selfcheck" || view === "reader";
  useEffect(() => {
    if (!overview || !needAnalyticsAll) return;
    if (analyticsAll && analyticsAll.revision === revision) return;
    if (analytics && analyticsScope === "all" && analytics.revision === revision) {
      setAnalyticsAll(analytics);
      return;
    }
    fetchAnalytics("all").then(setAnalyticsAll).catch(report);
  }, [needAnalyticsAll, overview, revision, analyticsAll, analytics, analyticsScope]);

  const applyNavigate = useCallback((cmd: NavigateCommand) => {
    setNavDirective((previous) => ({ ...cmd, _seq: (previous?._seq ?? 0) + 1 }));
    if (cmd.view) {
      navigate(cmd.view);
    } else if (cmd.compare_figures?.length || cmd.figure) {
      navigate("figures");
    } else if (cmd.table || cmd.search_query) {
      navigate("tables");
    } else if (cmd.analytics_scope) {
      navigate("analytics");
    }
    if (cmd.analytics_scope) {
      setAnalyticsScope(cmd.analytics_scope);
    }
    if (typeof cmd.open_reviews === "boolean") {
      setReviewsOpen(cmd.open_reviews);
    }
    if (cmd.review_id) {
      setHighlightReviewId(cmd.review_id);
      setReviewsOpen(true);
    }
  }, []);

  const openAiAccess = useCallback(() => {
    setAiAccessOpen(true);
    setAiAccessLoading(true);
    fetchAiAccess()
      .then(setAiAccessData)
      .catch((err) => setError(err instanceof Error ? err.message : String(err)))
      .finally(() => setAiAccessLoading(false));
  }, []);

  useEffect(() => {
    if (!overview || view !== "graph") return;
    let active = true;
    fetchGraph().then((data) => { if (active) setGraph(data); }).catch((err) => { if (active) report(err); });
    return () => { active = false; };
  }, [view, overview, report]);

  useEffect(() => {
    const es = new EventSource("/api/events");
    es.addEventListener("ready", () => setSseState("live"));
    es.addEventListener("reload", () => {
      setSseState("live");
      void loadCore(false);
    });
    es.addEventListener("overlay_updated", () => {
      setSseState("live");
      void loadCore(false);
    });
    es.addEventListener("navigate", (ev) => {
      setSseState("live");
      try {
        const parsed = JSON.parse((ev as MessageEvent).data) as NavigateCommand;
        applyNavigate(parsed);
      } catch {
        // Ignore malformed navigate payloads
      }
    });
    es.onerror = () => setSseState("offline");
    return () => es.close();
  }, [loadCore, applyNavigate]);

  // Debounced UI context reporting to POST /api/ui-context
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void postUiContext({
        view,
        analytics_scope: analyticsScope,
        reviews_open: reviewsOpen,
        ...uiStateRef.current,
      });
    }, 220);
    return () => window.clearTimeout(timer);
  }, [view, analyticsScope, reviewsOpen, uiPing]);

  const handleFigureUiState = useCallback(
    (st: { compare_figures: string[]; selected_figure: string | null }) => {
      uiStateRef.current.compare_figures = st.compare_figures;
      uiStateRef.current.selected_figure = st.selected_figure;
      setUiPing((n) => n + 1);
    },
    [],
  );

  const handleTableUiState = useCallback(
    (st: { search_query: string; selected_table: string | null }) => {
      uiStateRef.current.search_query = st.search_query;
      uiStateRef.current.selected_table = st.selected_table;
      setUiPing((n) => n + 1);
    },
    [],
  );

  // Global shortcuts: ⌘K / Ctrl+K and "/" open the palette.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing = !!target && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      } else if (e.key === "/" && !typing && !paletteOpen) {
        e.preventDefault();
        setPaletteOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [paletteOpen]);

  useEffect(() => {
    setNavOpen(false);
  }, [route]);

  const s = overview?.summary;
  const openReviewCount = reviews?.summary.open ?? overview?.review_summary?.open ?? 0;
  const openNotes = notes.filter((n) => n.status === "open").length;

  const nav = useMemo<NavEntry[]>(() => [
    { view: "overview", label: "总览", icon: "overview" },
    { view: "selfcheck", label: "答辩前自查", icon: "check" },
    { view: "reader", label: "章节精读", icon: "reader" },
    { view: "figures", label: "图库与对比", icon: "figure", count: s?.figure_count },
    { view: "tables", label: "表格与数值", icon: "table", count: s?.table_count },
    { view: "analytics", label: "文本与词云", icon: "text" },
    { view: "citations", label: "引文与演化", icon: "cite", count: s?.bib_entry_count },
    { view: "graph", label: "引用图谱", icon: "graph" },
  ], [s]);

  const mainChapters = useMemo(
    () => (overview?.chapters ?? []).filter((c) => c.is_numbered && c.role !== "hidden"),
    [overview],
  );
  const maxChapterWords = Math.max(1, ...mainChapters.map((c) => c.word_equiv));

  const paletteItems = useMemo<PaletteItem[]>(() => {
    const items: PaletteItem[] = [];
    for (const n of nav) {
      items.push({ id: `view:${n.view}`, group: "视图", title: n.label, subtitle: VIEW_TITLES[n.view].hint, icon: n.icon, href: routeHref(n.view) });
    }
    const seenFiles = new Set<string>();
    for (const c of overview?.chapters ?? []) {
      if (c.role === "hidden" || seenFiles.has(c.file)) continue;
      seenFiles.add(c.file);
      items.push({
        id: `chapter:${c.file}`,
        group: "章节",
        title: `${c.number !== null ? `第${c.number}章 ` : ""}${c.display_title || c.title}`,
        subtitle: `${c.word_equiv.toLocaleString("en-US")} 字 · ${c.file}`,
        keywords: c.id,
        icon: "reader",
        href: readerHref(c.file),
      });
    }
    for (const h of reader?.outline ?? []) {
      if (h.level === "chapter") continue;
      items.push({
        id: `heading:${h.file}:${h.line}`,
        group: "小节",
        title: h.title,
        subtitle: `${h.chapter_num !== null ? `第${h.chapter_num}章` : h.chapter_id} · L${h.line}`,
        icon: "text",
        href: readerHref(h.file, h.line),
      });
    }
    for (const f of figures?.figures ?? []) {
      items.push({
        id: `figure:${f.id}`,
        group: "图",
        title: `图 ${f.number} ${f.caption_zh || f.caption_en}`,
        subtitle: f.label,
        keywords: f.assets.map((a) => a.filename).join(" "),
        icon: "figure",
        href: routeHref("figures", { focus: f.id }),
      });
    }
    for (const t of tables?.tables ?? []) {
      items.push({
        id: `table:${t.id}`,
        group: "表",
        title: `表 ${t.number} ${t.caption_zh || t.caption_en}`,
        subtitle: t.label,
        icon: "table",
        href: routeHref("tables", { focus: t.id }),
      });
    }
    for (const t of overview?.todos ?? []) {
      items.push({
        id: `todo:${t.id}`,
        group: "待补",
        title: t.override_title || t.text.slice(0, 80) || t.raw.slice(0, 80),
        subtitle: `${t.file}:${t.line}`,
        keywords: `${t.macro} ${t.section_title}`,
        icon: "flask",
        href: readerHref(t.file, t.line),
      });
    }
    items.push(
      { id: "action:reviews", group: "操作", title: "打开 AI 审阅", icon: "check", run: () => setReviewsOpen(true) },
      { id: "action:ai-access", group: "操作", title: "AI Access", icon: "lock", run: openAiAccess },
      { id: "action:checklist", group: "操作", title: "打开审阅清单", subtitle: `${openNotes} 条待处理`, icon: "list", run: () => setChecklistOpen(true) },
      {
        id: "action:export",
        group: "操作",
        title: "导出审阅清单为 Markdown",
        icon: "download",
        run: () => downloadText(`review-notes.md`, notesToMarkdown(notes, projectName), "text/markdown"),
      },
      {
        id: "theme:system",
        group: "外观",
        title: "切换外观：跟随系统",
        subtitle: themePref === "system" ? "当前外观" : `当前：${THEME_LABEL[themePref]}`,
        keywords: "theme appearance system auto 主题 外观 配色",
        icon: "monitor",
        run: () => setThemePref("system"),
      },
      ...THEMES.map<PaletteItem>((t) => ({
        id: `theme:${t.id}`,
        group: "外观",
        title: `切换外观：${t.name}`,
        subtitle: themePref === t.id ? "当前外观" : `${t.en} · ${t.scheme === "dark" ? "深色" : "浅色"}`,
        keywords: `theme appearance ${t.id} ${t.en} ${t.scheme} 主题 外观 配色`,
        icon: t.scheme === "dark" ? "moon" : "sun",
        run: () => setThemePref(t.id),
      })),
      { id: "action:refresh", group: "操作", title: "重新读取论文", icon: "refresh", run: () => void loadCore(true) },
    );
    return items;
  }, [overview, reader, figures, tables, notes, openNotes, themePref, nav, projectName, setThemePref, loadCore, openAiAccess]);

  const liveLabel = sseState === "live" ? "实时监听" : sseState === "connecting" ? "连接中" : "已断开";
  const title = VIEW_TITLES[view];

  let content: ReactNode = null;
  if (loading && !overview) {
    content = <div className="empty-state"><span className="spinner" aria-hidden="true" />正在解析 LaTeX 工程…</div>;
  } else if (overview) {
    switch (view) {
      case "overview":
        content = <OverviewView data={overview} figures={figures} tables={tables} />;
        break;
      case "selfcheck":
        content = (
          <SelfCheckView overview={overview} figures={figures} tables={tables} citations={citations} analytics={analyticsAll} />
        );
        break;
      case "reader":
        content = reader ? (
          <ReaderView
            reader={reader}
            overview={overview}
            figures={figures}
            tables={tables}
            file={route.params.file}
            line={route.params.line ? Number(route.params.line) : undefined}
            longThreshold={analyticsAll?.paragraphs.long_threshold}
            onOpenChecklist={() => setChecklistOpen(true)}
          />
        ) : (
          <div className="empty-state"><span className="spinner" aria-hidden="true" />正在载入章节正文…</div>
        );
        break;
      case "figures":
        content = figures && (
          <FigureView
            data={figures}
            focusId={route.params.focus}
            showOrphansInitially={route.params.orphans === "1"}
            navDirective={navDirective}
            onUiStateChange={handleFigureUiState}
            paperMeta={{ year: extractYearFromText(overview.updated_at), venue: "Thesis", title: overview.project.name }}
          />
        );
        break;
      case "tables":
        content = tables && <TableView data={tables} focusId={route.params.focus} navDirective={navDirective} onUiStateChange={handleTableUiState} />;
        break;
      case "analytics":
        content = analytics ? (
          <AnalyticsView data={analytics} scope={analyticsScope} onScopeChange={setAnalyticsScope} />
        ) : (
          <div className="empty-state"><span className="spinner" aria-hidden="true" />正在计算文本分析与词云…</div>
        );
        break;
      case "citations":
        content =
          citations && evolution ? (
            <CitationEvolutionView citations={citations} evolution={evolution} />
          ) : (
            <div className="empty-state"><span className="spinner" aria-hidden="true" />正在加载引文与 Git 演化数据…</div>
          );
        break;
      case "graph":
        content = graph ? <GraphView data={graph} /> : (
          <div className="empty-state"><span className="spinner" aria-hidden="true" />正在构建交叉引用图谱…</div>
        );
        break;
    }
  }

  return (
    <div className={`app-shell ${navOpen ? "nav-open" : ""}`}>
      <a className="skip-link" href="#main" onClick={(event) => {
        event.preventDefault();
        document.getElementById("main")?.focus();
      }}>跳到正文</a>
      <aside className="sidebar" aria-label="导航">
        <div className="sidebar-brand">
          <span className="brand-glyph" aria-hidden="true">
            <Icon name="reader" size={18} />
          </span>
          <div className="brand-text">
            <span className="brand-name">thesis-lens</span>
            <span className="brand-sub">
              <Icon name="lock" size={11} /> 只读审阅工作台
            </span>
          </div>
          <button type="button" className="icon-btn sidebar-close" aria-label="关闭导航" onClick={() => setNavOpen(false)}>
            <Icon name="x" />
          </button>
        </div>

        <div className="project-card">
          <div className="project-name" title={overview?.project.name}>{overview?.project.name ?? "载入中…"}</div>
          <div className="project-meta xsmall">
            <span className={`live-dot live-${sseState}`} />
            {liveLabel}
            {overview && <span className="mono">· r{overview.revision}</span>}
          </div>
        </div>

        <nav className="side-nav" aria-label="主视图">
          {nav.map((n) => (
            <a key={n.view} href={routeHref(n.view)} aria-current={view === n.view ? "page" : undefined}>
              <Icon name={n.icon} size={17} />
              <span className="side-nav-label">{n.label}</span>
              {n.count !== undefined && <span className="side-nav-count mono">{n.count}</span>}
            </a>
          ))}
        </nav>

        {mainChapters.length > 0 && (
          <div className="side-chapters">
            <div className="side-section-title">正文章节</div>
            <ol>
              {mainChapters.map((c) => (
                <li key={c.file}>
                  <a
                    href={readerHref(c.file)}
                    aria-current={view === "reader" && route.params.file === c.file ? "page" : undefined}
                  >
                    <span className="chapter-num mono">{c.number}</span>
                    <span className="chapter-name">{c.display_title || c.title}</span>
                    <span className="chapter-bar" aria-hidden="true">
                      <span style={{ width: `${Math.round((c.word_equiv / maxChapterWords) * 100)}%` }} />
                    </span>
                  </a>
                </li>
              ))}
            </ol>
          </div>
        )}

        <div className="sidebar-foot xsmall muted">
          {overview && <span>更新于 {new Date(overview.updated_at).toLocaleString("zh-CN", { hour12: false })}</span>}
        </div>
      </aside>
      <div className="nav-scrim" onClick={() => setNavOpen(false)} aria-hidden="true" />

      <div className="main-col">
        <header className="topbar">
          <button type="button" className="icon-btn menu-btn" aria-label="打开导航" onClick={() => setNavOpen(true)}>
            <Icon name="menu" />
          </button>
          <div className="topbar-title">
            <h1>{title.title}</h1>
            <span className="topbar-hint">{title.hint}</span>
          </div>
          <button type="button" className="palette-trigger" onClick={() => setPaletteOpen(true)} aria-label="打开命令面板 (⌘K)">
            <Icon name="search" size={15} />
            <span className="palette-trigger-text">搜索章节、图表、待补…</span>
            <kbd className="kbd">⌘K</kbd>
          </button>
          <div className="topbar-actions">
            <button type="button" className="topbar-btn ai-access-trigger" onClick={openAiAccess}>AI Access</button>
            <button type="button" className="topbar-btn with-badge reviews-trigger" aria-label={`AI 审阅，${openReviewCount} 条待处理`} title="AI 审阅" onClick={() => setReviewsOpen(true)}>
              <Icon name="check" size={16} />
              <span className="topbar-btn-label">审阅</span>
              {openReviewCount > 0 && <span className="badge-pill mono">{openReviewCount}</span>}
            </button>
            <button type="button" className="topbar-btn with-badge" aria-label={`审阅清单，${openNotes} 条待处理`} title="审阅清单" onClick={() => setChecklistOpen(true)}>
              <Icon name="list" size={16} />
              <span className="topbar-btn-label">清单</span>
              {openNotes > 0 && <span className="badge-pill mono">{openNotes}</span>}
            </button>
            <ThemePicker pref={themePref} onChange={setThemePref} systemPair={systemPair} onSystemPairChange={setSystemPair} />
            <button type="button" className="topbar-btn" aria-label="重新读取论文" title="重新读取论文" onClick={() => void loadCore(true)}>
              <Icon name="refresh" size={16} />
              <span className="topbar-btn-label">刷新</span>
            </button>
          </div>
        </header>

        <main id="main" className="main-content" tabIndex={-1}>
          {error && (
            <div className="error-box" role="alert">
              {error}
            </div>
          )}
          {content}
        </main>
      </div>

      <ReviewsDrawer
        open={reviewsOpen}
        data={reviews}
        highlightReviewId={highlightReviewId}
        onClose={() => {
          setReviewsOpen(false);
          setHighlightReviewId(null);
        }}
        onJump={applyNavigate}
        onRefresh={() => void loadCore(false)}
      />

      <AiAccessModal
        open={aiAccessOpen}
        data={aiAccessData}
        loading={aiAccessLoading}
        onClose={() => setAiAccessOpen(false)}
      />

      <CommandPalette open={paletteOpen} items={paletteItems} onClose={() => setPaletteOpen(false)} />
      <ChecklistDrawer open={checklistOpen} onClose={() => setChecklistOpen(false)} projectName={projectName} />
    </div>
  );
}
