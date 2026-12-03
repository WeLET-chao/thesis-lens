import { useMemo, useState } from "react";
import { readerHref } from "../lib/router";
import type { CitationsResponse, EvolutionResponse } from "../types";

interface CitationEvolutionViewProps {
  citations: CitationsResponse;
  evolution: EvolutionResponse;
}

function buildPolyline(
  values: number[],
  width: number,
  height: number,
  padX: number,
  padY: number,
  maxVal: number,
): string {
  if (values.length === 0) return "";
  const safeMax = Math.max(1, maxVal);
  const usableW = Math.max(1, width - padX * 2);
  const usableH = Math.max(1, height - padY * 2);
  return values
    .map((v, i) => {
      const x =
        values.length === 1 ? padX + usableW / 2 : padX + (i / (values.length - 1)) * usableW;
      const y = height - padY - (v / safeMax) * usableH;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
}

export function CitationEvolutionView({ citations, evolution }: CitationEvolutionViewProps) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [evoMetric, setEvoMetric] = useState<"chars" | "assets">("chars");
  const [yearRange, setYearRange] = useState<"recent" | "all">("recent");

  const s = citations.summary;
  const displayedYears = useMemo(() => {
    const raw = citations.year_histogram;
    if (yearRange === "all" || raw.length <= 12) {
      return raw.map((item) => ({
        key: String(item.year),
        label: String(item.year).slice(-2),
        fullLabel: String(item.year),
        total: item.total,
        cited: item.cited,
      }));
    }
    const maxYear = raw[raw.length - 1].year;
    const cutoff = maxYear - 9; // Show last 10 years directly + aggregated older bucket
    let olderTotal = 0;
    let olderCited = 0;
    const recent: { key: string; label: string; fullLabel: string; total: number; cited: number }[] = [];
    for (const item of raw) {
      if (item.year < cutoff) {
        olderTotal += item.total;
        olderCited += item.cited;
      } else {
        recent.push({
          key: String(item.year),
          label: String(item.year).slice(-2),
          fullLabel: String(item.year),
          total: item.total,
          cited: item.cited,
        });
      }
    }
    if (olderTotal > 0) {
      return [
        {
          key: `le-${cutoff - 1}`,
          label: `≤${String(cutoff - 1).slice(-2)}`,
          fullLabel: `≤${cutoff - 1}`,
          total: olderTotal,
          cited: olderCited,
        },
        ...recent,
      ];
    }
    return recent;
  }, [citations.year_histogram, yearRange]);

  const maxYearCount = Math.max(1, ...displayedYears.map((y) => y.total));

  const maxHeatmapVal = useMemo(() => {
    let m = 1;
    for (const ref of citations.top_refs) {
      for (const v of Object.values(ref.chapter_counts)) {
        if (v > m) m = v;
      }
    }
    return m;
  }, [citations.top_refs]);

  const commits = evolution.commits;
  const chartW = 860;
  const chartH = 220;
  const padX = 36;
  const padY = 20;

  const maxChars = Math.max(1, ...commits.map((c) => c.estimated_chars));
  const maxAssets = Math.max(
    1,
    ...commits.map((c) => Math.max(c.figure_count, c.table_count, c.equation_count)),
  );

  const charsLine = useMemo(
    () =>
      buildPolyline(
        commits.map((c) => c.estimated_chars),
        chartW,
        chartH,
        padX,
        padY,
        maxChars,
      ),
    [commits, maxChars],
  );
  const figsLine = useMemo(
    () =>
      buildPolyline(
        commits.map((c) => c.figure_count),
        chartW,
        chartH,
        padX,
        padY,
        maxAssets,
      ),
    [commits, maxAssets],
  );
  const tabsLine = useMemo(
    () =>
      buildPolyline(
        commits.map((c) => c.table_count),
        chartW,
        chartH,
        padX,
        padY,
        maxAssets,
      ),
    [commits, maxAssets],
  );

  const activeCommit = hoverIdx !== null ? commits[hoverIdx] : commits[commits.length - 1] ?? null;

  return (
    <div className="view-stack">
      <section className="metric-grid" aria-label="Citation and Git summary">
        <div className="metric-card">
          <div className="metric-label">文献总数</div>
          <div className="metric-value">{s.entry_count}</div>
          <div className="metric-sub">已引 {s.cited_count} 条</div>
        </div>
        <div className="metric-card">
          <div className="metric-label">累计引用</div>
          <div className="metric-value">{s.total_cite_events}</div>
          <div className="metric-sub">{citations.chapters.length} 章节</div>
        </div>
        <div className="metric-card">
          <div className="metric-label">年代中位数</div>
          <div className="metric-value">{s.median_year ?? "—"}</div>
          <div className="metric-sub">近 5 年占比 {s.recent_5y_pct}%</div>
        </div>
        <div className={`metric-card ${s.uncited_count > 0 ? "metric-card-warn" : ""}`}>
          <div className="metric-label">零引用冗余</div>
          <div className="metric-value">{s.uncited_count}</div>
          <div className="metric-sub">BibTeX 未被 \cite</div>
        </div>
        <div className={`metric-card ${s.missing_count > 0 ? "metric-card-warn" : ""}`}>
          <div className="metric-label">悬空引用键</div>
          <div className="metric-value">{s.missing_count}</div>
          <div className="metric-sub">正文中未定义 key</div>
        </div>
        <div className="metric-card">
          <div className="metric-label">Git 提交</div>
          <div className="metric-value">{evolution.available ? evolution.commit_count : "—"}</div>
          <div className="metric-sub">
            {evolution.available
              ? `${evolution.branch ?? "HEAD"} · ${evolution.last_date ?? ""}`
              : "非 Git 仓库"}
          </div>
        </div>
      </section>

      <div className="two-col-grid">
        <section className="panel" aria-label="Publication year distribution">
          <div className="panel-header">
            <h2>文献发表年份分布</h2>
            <div className="compare-controls">
              {citations.year_histogram.length > 12 && (
                <div className="segmented" role="group" aria-label="年份范围">
                  <button
                    type="button"
                    aria-pressed={yearRange === "recent"}
                    onClick={() => setYearRange("recent")}
                  >
                    近10年
                  </button>
                  <button
                    type="button"
                    aria-pressed={yearRange === "all"}
                    onClick={() => setYearRange("all")}
                  >
                    全部 ({citations.year_histogram.length})
                  </button>
                </div>
              )}
              <span className="xsmall muted evo-legend"><i className="swatch swatch-accent" />已引用 <i className="swatch swatch-muted" />未引用</span>
            </div>
          </div>
          {displayedYears.length === 0 ? (
            <div className="empty-inline">无年份记录</div>
          ) : (
            <div className="year-hist-scroll">
              <div className="year-hist">
                {displayedYears.map((item) => {
                  const totalH = Math.max(6, Math.round((item.total / maxYearCount) * 100));
                  const citedH = Math.round((item.cited / maxYearCount) * 100);
                  return (
                    <div
                      key={item.key}
                      className="year-col"
                      title={`${item.fullLabel}: 共 ${item.total} 条（已引 ${item.cited}）`}
                    >
                      <span className="mono small">{item.total}</span>
                      <div className="year-bar-track">
                        <div className="year-bar-total" style={{ height: `${totalH}%` }}>
                          <div
                            className="year-bar-cited"
                            style={{ height: `${item.total ? Math.round((citedH / totalH) * 100) : 0}%` }}
                          />
                        </div>
                      </div>
                      <span className="mono year-label">{item.label}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
          <div className="type-pills">
            {citations.entry_types.map((et) => (
              <span key={et.type} className="badge badge-neutral mono">
                @{et.type}: {et.count}
              </span>
            ))}
          </div>
        </section>

        <section className="panel" aria-label="Chapter citation recency heatmap">
          <div className="panel-header">
            <h2 id="ch-year-title">章节引文年代热力图</h2>
          </div>
          {citations.chapter_year_heatmap.length === 0 ? (
            <div className="empty-inline">无章节引文</div>
          ) : (
            <div tabIndex={0} role="region" aria-labelledby="ch-year-title" className="table-scroll">
              <table className="data-table heatmap-table">
                <caption className="sr-only">各章节引文年代分布热力图</caption>
                <thead>
                  <tr>
                    <th scope="col">章节</th>
                    <th scope="col" className="num">≤2015</th>
                    <th scope="col" className="num">2016–19</th>
                    <th scope="col" className="num">2020–22</th>
                    <th scope="col" className="num">2023+</th>
                    <th scope="col" className="num">合计</th>
                  </tr>
                </thead>
                <tbody>
                  {citations.chapter_year_heatmap.map((row) => {
                    const rowMax = Math.max(1, ...Object.values(row.bands));
                    const keys = ["≤2015", "2016–2019", "2020–2022", "2023+"];
                    return (
                      <tr key={row.chapter_id}>
                        <th scope="row" title={row.chapter_title}>
                          {row.chapter_num !== null ? `第${row.chapter_num}章` : row.chapter_title}
                        </th>
                        {keys.map((k) => {
                          const v = row.bands[k] ?? 0;
                          const alpha = v > 0 ? 0.12 + 0.45 * (v / rowMax) : 0;
                          return (
                            <td
                              key={k}
                              className="num mono heat-cell"
                              style={{
                                backgroundColor: v > 0 ? `color-mix(in srgb, var(--heat-2) ${Math.round(alpha * 100)}%, transparent)` : undefined,
                                color: v / rowMax > 0.65 && v > 0 ? "var(--on-heat)" : "var(--text)",
                              }}
                            >
                              {v || "·"}
                            </td>
                          );
                        })}
                        <td className="num mono">
                          <strong>{row.total_cites}</strong>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      <section className="panel" aria-label="Chapter vs reference citation heatmap">
        <div className="panel-header">
          <h2 id="ref-heatmap-title">高频参考文献 × 章节引用矩阵</h2>
          <span className="badge badge-neutral">Top {citations.top_refs.length}</span>
        </div>
        {citations.top_refs.length === 0 ? (
          <div className="empty-inline">无引用记录</div>
        ) : (
          <div tabIndex={0} role="region" aria-labelledby="ref-heatmap-title" className="table-scroll table-scroll-compact">
            <table className="data-table heatmap-table">
              <caption className="sr-only">高频参考文献在各章节的引用频次矩阵</caption>
              <thead>
                <tr>
                  <th scope="col">文献键 / 标题</th>
                  <th scope="col" className="num">年份</th>
                  {citations.chapters.map((ch) => (
                    <th key={ch.id} scope="col" className="num" title={ch.title}>
                      {ch.number !== null ? `Ch${ch.number}` : ch.id}
                    </th>
                  ))}
                  <th scope="col" className="num">总计</th>
                </tr>
              </thead>
              <tbody>
                {citations.top_refs.map((ref) => (
                  <tr key={ref.key}>
                    <th scope="row" className="ref-key-cell">
                      <span className="mono">{ref.key}</span>
                      <span className="small muted truncate" title={ref.title}>
                        {ref.title || ref.author}
                      </span>
                    </th>
                    <td className="num mono muted">{ref.year ?? "—"}</td>
                    {citations.chapters.map((ch) => {
                      const cnt = ref.chapter_counts[ch.id] ?? 0;
                      const alpha = cnt > 0 ? 0.12 + 0.48 * (cnt / maxHeatmapVal) : 0;
                      return (
                        <td
                          key={ch.id}
                          className="num mono heat-cell"
                          style={{
                            backgroundColor: cnt > 0 ? `color-mix(in srgb, var(--heat) ${Math.round(alpha * 100)}%, transparent)` : undefined,
                            color: cnt / maxHeatmapVal > 0.6 && cnt > 0 ? "var(--on-heat)" : "var(--text)",
                          }}
                        >
                          {cnt || "·"}
                        </td>
                      );
                    })}
                    <td className="num mono">
                      <strong>{ref.total_cites}</strong>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <div className="two-col-grid">
        <section className="panel" aria-label="Uncited BibTeX entries">
          <div className="panel-header">
            <h2>零引用冗余文献</h2>
            <span className={`badge ${citations.uncited_entries.length > 0 ? "badge-warn" : "badge-ok"}`}>
              {citations.uncited_entries.length}
            </span>
          </div>
          {citations.uncited_entries.length === 0 ? (
            <div className="empty-inline">全部 BibTeX 条目均已引用</div>
          ) : (
            <ul className="hit-list compact-scroll-list">
              {citations.uncited_entries.map((e) => (
                <li key={e.key} className="hit-item">
                  <div className="todo-head">
                    <span className="mono">
                      <strong>{e.key}</strong>
                    </span>
                    <span className="badge badge-neutral mono">{e.year ?? "—"}</span>
                  </div>
                  <div className="small">{e.title || "(no title)"}</div>
                  <div className="small muted">{e.author}</div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="panel" aria-label="Missing citation keys">
          <div className="panel-header">
            <h2>悬空 \cite 键</h2>
            <span className={`badge ${citations.missing_citations.length > 0 ? "badge-err" : "badge-ok"}`}>
              {citations.missing_citations.length}
            </span>
          </div>
          {citations.missing_citations.length === 0 ? (
            <div className="empty-inline">无未定义 \cite 键</div>
          ) : (
            <ul className="hit-list compact-scroll-list">
              {citations.missing_citations.map((mc) => (
                <li key={mc.key} className="hit-item">
                  <div className="todo-head">
                    <span className="badge badge-err mono">{mc.key}</span>
                    <span className="mono small muted">{mc.count} 处引用</span>
                  </div>
                  <div className="mono xsmall muted" style={{ marginTop: 4 }}>
                    {mc.locations.map((l, k) => (
                      <a key={k} className="loc-link" href={readerHref(l.file, l.line)}>
                        {l.file}:{l.line}
                      </a>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section className="panel" aria-label="Git evolution timeline">
        <div className="panel-header">
          <h2>Git 写作演化曲线</h2>
          {evolution.available && commits.length > 0 && (
            <div className="segmented" role="group" aria-label="演化指标">
              <button
                type="button"
                aria-pressed={evoMetric === "chars"}
                onClick={() => setEvoMetric("chars")}
              >
                字数规模
              </button>
              <button
                type="button"
                aria-pressed={evoMetric === "assets"}
                onClick={() => setEvoMetric("assets")}
              >
                图 / 表数量
              </button>
            </div>
          )}
        </div>

        {!evolution.available ? (
          <div className="empty-inline">{evolution.reason ?? "目标目录未启用 Git 历史"}</div>
        ) : commits.length === 0 ? (
          <div className="empty-inline">未检测到 .tex/.bib 提交记录</div>
        ) : (
          <div className="evo-wrap">
            {activeCommit && (
              <div className="evo-readout">
                <span className="badge badge-neutral mono">{activeCommit.short_hash}</span>
                <span className="mono small">{activeCommit.date_day}</span>
                <strong className="truncate">{activeCommit.subject}</strong>
                <span className="mono small">
                  字符 {activeCommit.estimated_chars.toLocaleString("en-US")} · 图 {activeCommit.figure_count} · 表 {activeCommit.table_count} · +{activeCommit.added_lines}/-{activeCommit.deleted_lines}
                </span>
              </div>
            )}

            <div className="evo-chart-box">
              <svg
                viewBox={`0 0 ${chartW} ${chartH}`}
                className="evo-svg"
                role="img"
                aria-label="Git evolution line chart"
              >
                {[0.25, 0.5, 0.75, 1].map((f) => {
                  const y = chartH - padY - f * (chartH - padY * 2);
                  return (
                    <line
                      key={f}
                      x1={padX}
                      x2={chartW - padX}
                      y1={y}
                      y2={y}
                      stroke="var(--border)"
                      strokeDasharray="3 3"
                    />
                  );
                })}
                {evoMetric === "chars" ? (
                  <polyline
                    fill="none"
                    stroke="var(--accent)"
                    strokeWidth="2.4"
                    points={charsLine}
                  />
                ) : (
                  <>
                    <polyline fill="none" stroke="var(--accent)" strokeWidth="2.2" points={figsLine} />
                    <polyline fill="none" stroke="var(--ok)" strokeWidth="2.2" points={tabsLine} />
                  </>
                )}
                {commits.map((c, idx) => {
                  const x =
                    commits.length === 1
                      ? chartW / 2
                      : padX + (idx / (commits.length - 1)) * (chartW - padX * 2);
                  const yVal =
                    evoMetric === "chars"
                      ? c.estimated_chars / Math.max(1, maxChars)
                      : c.figure_count / Math.max(1, maxAssets);
                  const y = chartH - padY - yVal * (chartH - padY * 2);
                  return (
                    <g key={c.hash}>
                      <circle
                        cx={x}
                        cy={y}
                        r={hoverIdx === idx ? 5 : 2.8}
                        fill={hoverIdx === idx ? "var(--warn)" : "var(--accent)"}
                      />
                      <rect
                        x={x - 6}
                        y={0}
                        width={12}
                        height={chartH}
                        fill="transparent"
                        onMouseEnter={() => setHoverIdx(idx)}
                      />
                    </g>
                  );
                })}
              </svg>
              <div className="evo-axis-row mono small muted">
                <span>{evolution.first_date}</span>
                {evoMetric === "assets" && (
                  <span className="evo-legend"><i className="swatch swatch-accent" />图 ({commits[commits.length - 1].figure_count}) <i className="swatch swatch-heat2" />表 ({commits[commits.length - 1].table_count})</span>
                )}
                <span>{evolution.last_date}</span>
              </div>
            </div>

            <details className="ref-details">
              <summary>最近提交记录 ({commits.length})</summary>
              <div tabIndex={0} role="region" aria-label="Git commit history table" className="table-scroll table-scroll-compact" style={{ marginTop: 8 }}>
                <table className="data-table">
                  <thead>
                    <tr>
                      <th scope="col">Commit</th>
                      <th scope="col">日期</th>
                      <th scope="col">说明</th>
                      <th scope="col" className="num">改动行</th>
                      <th scope="col" className="num">估算字符</th>
                      <th scope="col" className="num">图 / 表</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...commits].reverse().slice(0, 30).map((c) => (
                      <tr key={c.hash}>
                        <td className="mono">{c.short_hash}</td>
                        <td className="mono muted">{c.date_day}</td>
                        <td>{c.subject}</td>
                        <td className="num mono">
                          <span style={{ color: "var(--ok)" }}>+{c.added_lines}</span> /{" "}
                          <span style={{ color: "var(--err)" }}>-{c.deleted_lines}</span>
                        </td>
                        <td className="num mono">{c.estimated_chars.toLocaleString("en-US")}</td>
                        <td className="num mono">
                          {c.figure_count} / {c.table_count}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          </div>
        )}
      </section>
    </div>
  );
}
