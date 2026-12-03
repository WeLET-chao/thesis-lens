import { useEffect, useState } from "react";
import { copyToClipboard, fetchChecks } from "../api";
import { readerHref, routeHref } from "../lib/router";
import type { ExternalCheckResult, FiguresResponse, OverviewResponse, TablesResponse } from "../types";
import { Icon } from "./Icon";
import { MathText } from "./MathText";
import { NoteButton } from "./NoteButton";

interface OverviewViewProps {
  data: OverviewResponse;
  figures: FiguresResponse | null;
  tables: TablesResponse | null;
}

function formatNum(n: number): string {
  return n.toLocaleString("en-US");
}

function budgetState(chars: number, min: number | null, max: number | null): "ok" | "under" | "over" {
  if (min !== null && chars < min) return "under";
  if (max !== null && chars > max) return "over";
  return "ok";
}

const ROLE_LABELS: Record<string, string> = {
  body: "正文",
  frontmatter: "前置",
  backmatter: "后置",
};

export function OverviewView({ data, figures, tables }: OverviewViewProps) {
  const [checks, setChecks] = useState<ExternalCheckResult[]>([]);
  const [checksLoading, setChecksLoading] = useState(false);
  const [checksError, setChecksError] = useState<string | null>(null);
  const [expandedCheck, setExpandedCheck] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [chapterRoleFilter, setChapterRoleFilter] = useState<"body" | "all">("body");
  const [todoChapter, setTodoChapter] = useState("all");

  const loadChecks = async (refresh = false) => {
    if (data.external_checks_configured === 0) return;
    setChecksLoading(true);
    setChecksError(null);
    try {
      const res = await fetchChecks(refresh);
      setChecks(res.checks);
    } catch (err) {
      setChecksError(err instanceof Error ? err.message : String(err));
    } finally {
      setChecksLoading(false);
    }
  };

  useEffect(() => {
    void loadChecks(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.revision, data.external_checks_configured]);

  const s = data.summary;
  const visibleChapters = data.chapters.filter((c) => c.role !== "hidden");
  const mainChapters = visibleChapters.filter((c) => (c.role ?? (c.is_numbered ? "body" : "frontmatter")) === "body");
  const otherChapters = visibleChapters.filter((c) => !mainChapters.includes(c));
  const shownChapters = chapterRoleFilter === "body" && mainChapters.length
    ? mainChapters
    : [...mainChapters, ...otherChapters];
  const maxChapterWords = Math.max(
    1,
    ...shownChapters.map((c) => Math.max(c.word_equiv, c.budget?.max_chars ?? 0)),
  );
  const mainTotal = (mainChapters.length ? mainChapters : visibleChapters).reduce((acc, c) => acc + c.word_equiv, 0);

  const unrefFigures = figures?.figures.filter((f) => f.ref_count === 0).length ?? 0;
  const unrefTables = tables?.tables.filter((t) => t.ref_count === 0).length ?? 0;
  const quickIssues = [
    { label: "待补槽位", value: s.todo_count, tone: s.todo_count ? "alert" : "ok" },
    { label: "悬空引用键", value: s.missing_cite_count, tone: s.missing_cite_count ? "alert" : "ok" },
    { label: "未引文献", value: s.uncited_bib_count, tone: s.uncited_bib_count ? "warn" : "ok" },
    { label: "未引用图表", value: unrefFigures + unrefTables, tone: unrefFigures + unrefTables ? "warn" : "ok" },
    { label: "滞后图源", value: s.stale_figure_count, tone: s.stale_figure_count ? "warn" : "ok" },
    { label: "未使用图片", value: s.orphan_figure_count, tone: s.orphan_figure_count ? "warn" : "ok" },
  ];

  const handleCopy = async (id: string, value: string) => {
    await copyToClipboard(value);
    setCopiedId(id);
    window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1500);
  };

  const todoChapters = [...new Map(data.todos.map((t) => [t.chapter_id, t.chapter_num !== null ? `第${t.chapter_num}章` : t.chapter_title])).entries()];
  const todos = data.todos.filter((t) => todoChapter === "all" || t.chapter_id === todoChapter);

  return (
    <div className="view-stack">
      <section className="overview-hero">
        <div className="hero-main">
          <div className="eyebrow">
            {data.project.main_tex}
          </div>
          <h1 className="hero-title">{data.project.name}</h1>
          <div className="hero-figure">
            <span
              className="hero-num mono"
              title={`正文 ${formatNum(mainTotal)} 字（中文字 + 英文词）；全书字符 ${formatNum(s.total_chars)}`}
            >
              {formatNum(mainTotal)}
            </span>
            <span className="hero-unit">正文字数</span>
            <span className="hero-aside muted small">
              {s.chapter_count} 章 · {s.section_count} 节 · {s.tex_file_count} 个 .tex
            </span>
          </div>
          {mainChapters.length > 0 && (
            <div className="chapter-ribbon" aria-label="各章篇幅占比">
              {mainChapters.map((c, i) => (
                <a
                  key={c.id}
                  href={readerHref(c.file)}
                  className={`ribbon-seg tone-${i % 6}`}
                  style={{ flexGrow: c.word_equiv / Math.max(1, mainTotal) }}
                  title={`第${c.number}章 ${c.display_title || c.title} · ${formatNum(c.word_equiv)} 字`}
                >
                  <span>{c.number}</span>
                </a>
              ))}
            </div>
          )}
        </div>
        <dl className="hero-stats">
          <a href={routeHref("figures")} className="stat">
            <dt>插图</dt>
            <dd className="mono">{s.figure_count}</dd>
            <span className="xsmall muted">{s.figure_asset_count} 个资源</span>
          </a>
          <a href={routeHref("tables")} className="stat">
            <dt>表格</dt>
            <dd className="mono">{s.table_count}</dd>
            <span className="xsmall muted">{s.complex_table_count ? `${s.complex_table_count} 含复杂宏` : "全部结构化"}</span>
          </a>
          <div className="stat">
            <dt>编号公式</dt>
            <dd className="mono">{s.equation_count}</dd>
            <span className="xsmall muted">equation / align</span>
          </div>
          <a href={routeHref("citations")} className="stat">
            <dt>参考文献</dt>
            <dd className="mono">{s.bib_entry_count}</dd>
            <span className="xsmall muted">已引 {s.cited_bib_count}</span>
          </a>
        </dl>
      </section>

      <div className="entry-grid">
        <a className="entry-card entry-check" href={routeHref("selfcheck")}>
          <div className="entry-head">
            <Icon name="check" size={20} />
            <h2>答辩前自查</h2>
            <Icon name="arrow" size={16} className="entry-arrow" />
          </div>
          <ul className="quick-issues">
            {quickIssues.map((q) => (
              <li key={q.label} className={`tone-${q.tone}`}>
                <span className="mono">{q.value}</span>
                <span className="xsmall">{q.label}</span>
              </li>
            ))}
          </ul>
        </a>
        <a className="entry-card" href={routeHref("reader")}>
          <div className="entry-head">
            <Icon name="reader" size={20} />
            <h2>章节精读</h2>
            <Icon name="arrow" size={16} className="entry-arrow" />
          </div>
          <p className="small muted">按大纲逐段阅读，图表定义与 \ref 互相跳转，标出超长段落与长句。</p>
        </a>
        <a className="entry-card" href={routeHref("figures")}>
          <div className="entry-head">
            <Icon name="compare" size={20} />
            <h2>图表对照</h2>
            <Icon name="arrow" size={16} className="entry-arrow" />
          </div>
          <p className="small muted">2–4 图同步缩放对比，双表对照，跨表格与正文检索数值。</p>
        </a>
      </div>

      <section className="panel">
        <div className="panel-header">
          <h2 id="chapter-stats-caption">章节体量与密度</h2>
          {mainChapters.length > 0 && otherChapters.length > 0 && (
            <div className="segmented" role="group" aria-label="文档范围">
              <button type="button" aria-pressed={chapterRoleFilter === "body"} onClick={() => setChapterRoleFilter("body")}>
                正文 ({mainChapters.length})
              </button>
              <button type="button" aria-pressed={chapterRoleFilter === "all"} onClick={() => setChapterRoleFilter("all")}>
                全部 ({visibleChapters.length})
              </button>
            </div>
          )}
        </div>
        <div tabIndex={0} role="region" aria-labelledby="chapter-stats-caption" className="table-scroll">
          <table className="data-table chapter-table">
            <caption className="sr-only">章节体量、预算与密度统计</caption>
            <thead>
              <tr>
                <th scope="col">章节</th>
                <th scope="col" className="num" title="中文字 + 英文词（word_equiv）">字数</th>
                <th scope="col" className="budget-col">篇幅</th>
                <th scope="col" className="num">图</th>
                <th scope="col" className="num">表</th>
                <th scope="col" className="num">公式</th>
                <th scope="col" className="num">引文</th>
                <th scope="col" className="num">每万字符 图/表/引</th>
              </tr>
            </thead>
            <tbody>
              {shownChapters.map((ch, idx) => {
                const state = ch.budget ? budgetState(ch.word_equiv, ch.budget.min_chars, ch.budget.max_chars) : "ok";
                const fillPct = Math.min(100, (ch.word_equiv / maxChapterWords) * 100);
                const minPct = ch.budget?.min_chars ? Math.min(100, (ch.budget.min_chars / maxChapterWords) * 100) : null;
                const maxPct = ch.budget?.max_chars ? Math.min(100, (ch.budget.max_chars / maxChapterWords) * 100) : null;
                const isFirstOther = idx === mainChapters.length && otherChapters.length > 0 && mainChapters.length > 0;
                return (
                  <tr key={`${ch.file}-${ch.id}-${idx}`} className={`${ch.is_numbered ? "" : "is-aux"} ${isFirstOther ? "group-start" : ""}`}>
                    <th scope="row" className="chapter-cell">
                      <a href={readerHref(ch.file)} className="chapter-title">
                        {ch.number !== null ? <span className="chapter-no mono">{ch.number}</span> : null}
                        {ch.display_title || ch.title}
                        {chapterRoleFilter === "all" && ch.role && ch.role !== "body" && (
                          <span className="badge badge-neutral">{ROLE_LABELS[ch.role] ?? ch.role}</span>
                        )}
                      </a>
                      <span className="mono muted xsmall">{ch.file}</span>
                    </th>
                    <td
                      className="num mono"
                      title={`字符 ${formatNum(ch.char_count)}（中 ${formatNum(ch.cjk_chars)} / 英词 ${formatNum(ch.latin_words)}）`}
                    >
                      {formatNum(ch.word_equiv)}
                    </td>
                    <td className="budget-col">
                      {ch.budget && <div
                        className="budget-track"
                        title={ch.budget ? `预算 ${ch.budget.min_chars ?? 0}–${ch.budget.max_chars ?? "∞"}` : undefined}
                      >
                        {minPct !== null && maxPct !== null && (
                          <div className="budget-band" style={{ left: `${minPct}%`, width: `${Math.max(1, maxPct - minPct)}%` }} />
                        )}
                        <div className={`budget-fill budget-${state}`} style={{ width: `${fillPct}%` }} />
                      </div>}
                      {ch.budget ? (
                        <div className="budget-meta mono">
                          {formatNum(ch.budget.min_chars ?? 0)}–{ch.budget.max_chars ? formatNum(ch.budget.max_chars) : "∞"}
                        </div>
                      ) : <span className="muted">—</span>}
                    </td>
                    <td className="num mono">{ch.figure_count || <span className="muted">·</span>}</td>
                    <td className="num mono">{ch.table_count || <span className="muted">·</span>}</td>
                    <td className="num mono">{ch.equation_count || <span className="muted">·</span>}</td>
                    <td className="num mono">{ch.cite_count || <span className="muted">·</span>}</td>
                    <td className="num mono muted">
                      {ch.figure_density_per_10k} / {ch.table_density_per_10k} / {ch.cite_density_per_10k}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <div className="two-col-grid">
        <section className="panel">
          <div className="panel-header">
            <h2>待补槽位</h2>
            <div className="panel-tools">
              {todoChapters.length > 1 && (
                <select aria-label="按章节筛选待补" value={todoChapter} onChange={(e) => setTodoChapter(e.target.value)} className="select-sm">
                  <option value="all">全部 ({data.todos.length})</option>
                  {todoChapters.map(([id, label]) => (
                    <option key={id} value={id}>
                      {label}
                    </option>
                  ))}
                </select>
              )}
              <span className={`badge ${data.todos.length > 0 ? "badge-warn" : "badge-ok"}`}>{todos.length}</span>
            </div>
          </div>
          {todos.length === 0 ? (
            <div className="empty-inline">无待补宏</div>
          ) : (
            <ul className="todo-list">
              {todos.map((item) => {
                const loc = `${item.file}:${item.line}`;
                return (
                  <li key={item.id} className="todo-item">
                    <div className="todo-head">
                      <div className="todo-head-main">
                        {item.priority && (
                          <span className={`badge mono ${item.priority === "P0" ? "badge-err" : "badge-warn"}`}>
                            {item.priority}
                          </span>
                        )}
                        <span className="tag tag-alert mono">\{item.macro}</span>
                        <a className="todo-section" href={readerHref(item.file, item.line)}>
                          {item.override_title || `${item.chapter_num !== null ? `第${item.chapter_num}章 · ` : ""}${item.section_title}`}
                        </a>
                      </div>
                      <div className="todo-actions">
                        <button type="button" className="btn-ghost mono xsmall todo-loc-btn" title={`复制 ${loc}`} onClick={() => void handleCopy(item.id, loc)}>
                          {copiedId === item.id ? "已复制" : loc}
                        </button>
                        <NoteButton
                          compact
                          draft={{
                            id: `todo:${item.id}`,
                            kind: "todo",
                            title: `${item.chapter_num !== null ? `第${item.chapter_num}章 ` : ""}${item.section_title} 待补`,
                            location: { file: item.file, line: item.line },
                            href: readerHref(item.file, item.line),
                            excerpt: item.text,
                            severity: "high",
                          }}
                        />
                      </div>
                    </div>
                    <div className="todo-text">
                      {item.text_segments?.length ? <MathText segments={item.text_segments} /> : item.text}
                    </div>
                    {item.context && (
                      <div className="todo-context">
                        {item.context_segments?.length ? <MathText segments={item.context_segments} /> : item.context}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section className="panel">
          <div className="panel-header">
            <h2>外部只读审计</h2>
            {data.external_checks_configured > 0 && (
              <button type="button" className="btn-secondary small" disabled={checksLoading} onClick={() => void loadChecks(true)}>
                {checksLoading ? "运行中…" : "重新运行"}
              </button>
            )}
          </div>
          {data.external_checks_configured === 0 ? (
            <div className="empty-inline">
              未配置 <code>external_checks</code>。可在 thesis-lens.yaml 声明只读检查脚本。
            </div>
          ) : checksError ? (
            <div className="error-box">{checksError}</div>
          ) : checksLoading && checks.length === 0 ? (
            <div className="empty-inline">正在执行只读审计…</div>
          ) : (
            <div className="check-list">
              {checks.map((chk) => {
                const open = !!expandedCheck[chk.name];
                return (
                  <div key={chk.name} className="check-card">
                    <div className="check-row">
                      <span className={`badge badge-${chk.status === "pass" ? "ok" : chk.status === "warn" ? "warn" : "err"}`}>
                        {chk.status.toUpperCase()}
                      </span>
                      <strong className="check-name">{chk.name}</strong>
                      <span className="mono muted xsmall">{chk.duration_ms} ms</span>
                      <button
                        type="button"
                        className="btn-ghost small"
                        onClick={() => setExpandedCheck((prev) => ({ ...prev, [chk.name]: !prev[chk.name] }))}
                      >
                        {open ? "收起" : "详情"}
                      </button>
                    </div>
                    <div className="check-summary">{chk.summary}</div>
                    {open && <pre className="code-pre">{chk.stdout || chk.stderr || "(no output)"}</pre>}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
