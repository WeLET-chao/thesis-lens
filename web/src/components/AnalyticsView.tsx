import { useEffect, useMemo, useState } from "react";
import { fetchKwic } from "../api";
import { readerHref } from "../lib/router";
import type { AnalyticsResponse, KwicResponse, WordCloudTerm } from "../types";

interface AnalyticsViewProps {
  data: AnalyticsResponse;
  scope: string;
  onScopeChange: (scope: string) => void;
}

const ACRONYM_STATUS_LABELS: Record<string, { label: string; cls: string }> = {
  repeated_expansion: { label: "重复展开", cls: "badge-warn" },
  used_before_expansion: { label: "先用后定义", cls: "badge-err" },
  undefined: { label: "未定义", cls: "badge-warn" },
  unused: { label: "未使用", cls: "badge-neutral" },
  ok: { label: "正常", cls: "badge-ok" },
};

function highlightWord(text: string, word: string) {
  if (!word.trim()) return text;
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(${escaped})`, "gi");
  const parts = text.split(re);
  return parts.map((p, i) =>
    p.toLowerCase() === word.toLowerCase() ? (
      <mark key={i} className="hl">
        {p}
      </mark>
    ) : (
      <span key={i}>{p}</span>
    ),
  );
}

export function AnalyticsView({ data, scope, onScopeChange }: AnalyticsViewProps) {
  const [langTab, setLangTab] = useState<"combined" | "zh" | "en">("combined");
  const [selectedWord, setSelectedWord] = useState<string | null>(null);
  const [kwic, setKwic] = useState<KwicResponse | null>(null);
  const [kwicLoading, setKwicLoading] = useState(false);
  const [acronymFilter, setAcronymFilter] = useState<"all" | "issues">("all");

  const terms: WordCloudTerm[] = useMemo(() => {
    if (langTab === "zh") return data.word_cloud.zh_terms;
    if (langTab === "en") return data.word_cloud.en_terms;
    return data.word_cloud.combined;
  }, [data.word_cloud, langTab]);

  useEffect(() => {
    if (!selectedWord) {
      setKwic(null);
      return;
    }
    let cancelled = false;
    setKwicLoading(true);
    fetchKwic(selectedWord, scope)
      .then((res) => {
        if (!cancelled) setKwic(res);
      })
      .finally(() => {
        if (!cancelled) setKwicLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedWord, scope, data.revision]);

  const maxBucket = Math.max(1, ...data.paragraphs.buckets.map((b) => b.count));
  const maxKwicCh = Math.max(1, ...(kwic?.chapter_counts.map((c) => c.count) ?? [1]));

  const filteredAcronyms = useMemo(() => {
    if (acronymFilter === "issues") {
      return data.acronyms.filter((a) => a.status !== "ok");
    }
    return data.acronyms;
  }, [data.acronyms, acronymFilter]);

  const issueAcronymCount = useMemo(
    () => data.acronyms.filter((a) => a.status !== "ok").length,
    [data.acronyms],
  );

  return (
    <div className="view-stack">
      <section className="toolbar" aria-label="Text analytics scope">
        <select
          aria-label="词云作用域"
          value={scope}
          onChange={(e) => onScopeChange(e.target.value)}
        >
          {data.word_cloud.available_scopes.map((sc) => (
            <option key={sc.id} value={sc.id}>
              {sc.label}
            </option>
          ))}
        </select>

        <div className="segmented" role="tablist" aria-label="语种分层">
          {(
            [
              ["combined", `双语 (${data.word_cloud.combined.length})`],
              ["zh", `中文 (${data.word_cloud.zh_terms.length})`],
              ["en", `英文/缩写 (${data.word_cloud.en_terms.length})`],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={langTab === id}
              onClick={() => setLangTab(id)}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="toolbar-spacer" />

        <span className="badge badge-neutral mono">
          {data.word_cloud.tokenizer} · 词典 {data.word_cloud.custom_dict_size}
        </span>
      </section>

      <div className={selectedWord ? "analytics-split" : undefined}>
        <section className="panel" aria-label="Interactive word cloud">
          <div className="panel-header">
            <h2>高频词云</h2>
            <span className="muted small">点击词条查看跨章分布与原文</span>
          </div>
          {terms.length === 0 ? (
            <div className="empty-inline">当前作用域无可用词条</div>
          ) : (
            <div className="word-cloud-box">
              {terms.map((t) => {
                const fontSize = Math.round(12 + t.weight * 18);
                const active = selectedWord === t.word;
                return (
                  <button
                    key={`${t.lang}-${t.word}`}
                    type="button"
                    className={`cloud-word lang-${t.lang} ${t.is_acronym ? "is-acronym" : ""} ${active ? "is-active" : ""}`}
                    style={{ fontSize: `${fontSize}px` }}
                    title={`${t.word}: ${t.count} 次 · ${t.chapter_count} 章`}
                    onClick={() => setSelectedWord((prev) => (prev === t.word ? null : t.word))}
                  >
                    <span>{t.word}</span>
                    <sup className="cloud-count">{t.count}</sup>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {selectedWord && (
          <aside className="panel kwic-drawer" aria-label="KWIC context drawer">
            <div className="panel-header">
              <h2>
                KWIC · <span className="mono">{selectedWord}</span>
              </h2>
              <button
                type="button"
                className="btn-ghost small"
                aria-label="关闭 KWIC"
                onClick={() => setSelectedWord(null)}
              >
                ✕
              </button>
            </div>

            {kwicLoading && !kwic ? (
              <div className="empty-inline">检索中…</div>
            ) : kwic ? (
              <div className="kwic-body">
                <div className="kwic-bars">
                  {kwic.chapter_counts.map((c) => (
                    <div key={c.chapter_id} className="kwic-bar-row">
                      <span className="kwic-ch-label truncate" title={c.chapter_title}>
                        {c.chapter_num !== null ? `第${c.chapter_num}章` : c.chapter_title}
                      </span>
                      <div className="mini-track">
                        <div
                          className="mini-fill"
                          style={{ width: `${Math.round((c.count / maxKwicCh) * 100)}%` }}
                        />
                      </div>
                      <span className="mono small num">{c.count}</span>
                    </div>
                  ))}
                </div>

                <div className="kwic-meta small muted">
                  当前作用域命中 <strong>{kwic.total_occurrences}</strong> 次（展示 {kwic.hits.length} 句）
                </div>

                <ul className="hit-list kwic-hits">
                  {kwic.hits.map((h, i) => (
                    <li key={`${h.file}-${h.line}-${i}`} className="hit-item">
                      <a className="mono xsmall muted" href={readerHref(h.file, h.line)}>
                        {h.chapter_num !== null ? `第${h.chapter_num}章 · ` : ""}
                        {h.file}:{h.line}
                      </a>
                      <div className="hit-text">{highlightWord(h.text, kwic.word)}</div>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </aside>
        )}
      </div>

      <section className="panel" aria-label="Chapter TF-IDF terms">
        <div className="panel-header">
          <h2>章节特征词 (TF-IDF)</h2>
          <span className="badge badge-neutral">{data.chapter_tfidf.length} 章</span>
        </div>
        <div className="tfidf-grid">
          {data.chapter_tfidf.map((ch) => (
            <div key={ch.chapter_id} className="tfidf-card">
              <div className="tfidf-ch-title">
                {ch.chapter_num !== null ? `第${ch.chapter_num}章 ` : ""}
                {ch.chapter_title}
              </div>
              <div className="tfidf-chips">
                {ch.top_terms.map((t) => (
                  <button
                    key={t.word}
                    type="button"
                    className={`tfidf-chip ${selectedWord === t.word ? "is-active" : ""}`}
                    title={`TF-IDF ${t.score} · ${t.count} 次`}
                    onClick={() => setSelectedWord(t.word)}
                  >
                    <span>{t.word}</span>
                    <span className="mono muted small">{t.count}</span>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </section>

      <div className="two-col-grid">
        <section className="panel" aria-label="Cross-chapter cosine similarity">
          <div className="panel-header">
            <h2 id="sim-matrix-title">跨章余弦相似度矩阵</h2>
          </div>
          {data.similarity_matrix.chapters.length === 0 ? (
            <div className="empty-inline">章节不足</div>
          ) : (
            <div tabIndex={0} role="region" aria-labelledby="sim-matrix-title" className="table-scroll">
              <table className="data-table heatmap-table">
                <caption className="sr-only">跨章余弦相似度矩阵</caption>
                <thead>
                  <tr>
                    <th scope="col">章节</th>
                    {data.similarity_matrix.chapters.map((c) => (
                      <th key={c.id} scope="col" className="num">
                        {c.number !== null ? `Ch${c.number}` : c.id}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.similarity_matrix.chapters.map((rowCh, i) => (
                    <tr key={rowCh.id}>
                      <th scope="row" title={rowCh.title}>
                        {rowCh.number !== null ? `第${rowCh.number}章` : rowCh.title}
                      </th>
                      {data.similarity_matrix.matrix[i].map((val, j) => {
                        const alpha = i === j ? 0.12 : Math.min(0.62, Math.max(0.06, val * 0.65));
                        return (
                          <td
                            key={`${i}-${j}`}
                            className="num mono heat-cell"
                            style={{
                              backgroundColor:
                                i === j
                                  ? "var(--surface-2)"
                                  : `color-mix(in srgb, var(--heat) ${Math.round(alpha * 100)}%, transparent)`,
                              color: i !== j && val > 0.55 ? "var(--on-heat)" : "var(--text)",
                            }}
                          >
                            {val.toFixed(2)}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="panel" aria-label="Paragraph length distribution">
          <div className="panel-header">
            <h2>段落长度分布</h2>
            <span className="mono small muted">
              共 {data.paragraphs.count} 段 · 均值 {data.paragraphs.mean} · P90 {data.paragraphs.p90} · 超长(&gt;{data.paragraphs.long_threshold}) {data.paragraphs.long_count}
            </span>
          </div>
          <div className="hist-bars">
            {data.paragraphs.buckets.map((b) => (
              <div key={b.label} className="hist-col">
                <span className="mono small">{b.count}</span>
                <div className="hist-bar-track">
                  <div
                    className={`hist-bar-fill ${b.label.includes("501") || b.label.includes(">800") ? "is-warn" : ""}`}
                    style={{ height: `${Math.max(4, Math.round((b.count / maxBucket) * 100))}%` }}
                  />
                </div>
                <span className="mono small muted">{b.label}</span>
              </div>
            ))}
          </div>
          {data.paragraphs.long_paragraphs.length > 0 && (
            <details className="ref-details" open={data.paragraphs.long_paragraphs.length <= 5}>
              <summary>超长段落清单 ({data.paragraphs.long_paragraphs.length})</summary>
              <ul className="hit-list" style={{ marginTop: 8 }}>
                {data.paragraphs.long_paragraphs.slice(0, 10).map((p, i) => (
                  <li key={`${p.file}-${p.line}-${i}`} className="hit-item">
                    <div className="todo-head">
                      <span className="badge badge-warn mono">{p.char_count} 字</span>
                      <a className="mono xsmall muted" href={readerHref(p.file, p.line)}>
                        {p.chapter_num !== null ? `第${p.chapter_num}章 · ` : ""}
                        {p.file}:{p.line}
                      </a>
                    </div>
                    <div className="small muted" style={{ marginTop: 4 }}>
                      {p.preview}
                    </div>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </section>
      </div>

      <div className="two-col-grid">
        <section className="panel" aria-label="N-gram repetitions">
          <div className="panel-header">
            <h2 id="ngram-title">高频重复短语 (N-gram)</h2>
            <span className="badge badge-neutral">{data.ngram_repetitions.length}</span>
          </div>
          {data.ngram_repetitions.length === 0 ? (
            <div className="empty-inline">未检出高频重复短语</div>
          ) : (
            <div tabIndex={0} role="region" aria-labelledby="ngram-title" className="table-scroll table-scroll-compact">
              <table className="data-table">
                <caption className="sr-only">高频重复短语检测</caption>
                <thead>
                  <tr>
                    <th scope="col">短语</th>
                    <th scope="col" className="num">频次</th>
                    <th scope="col" className="num">跨章</th>
                    <th scope="col">示例位置</th>
                  </tr>
                </thead>
                <tbody>
                  {data.ngram_repetitions.map((ng) => (
                    <tr key={ng.phrase}>
                      <td>
                        <button
                          type="button"
                          className="btn-link"
                          onClick={() => setSelectedWord(ng.phrase)}
                        >
                          {ng.phrase}
                        </button>
                      </td>
                      <td className="num mono">{ng.count}</td>
                      <td className="num mono">{ng.chapter_count}</td>
                      <td className="mono xsmall muted">
                        {ng.samples.map((s, k) => (
                          <a key={k} className="loc-link" href={readerHref(s.file, s.line)}>
                            {s.file}:{s.line}
                          </a>
                        ))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="panel" aria-label="Acronym lifecycle">
          <div className="panel-header">
            <h2 id="acronym-title">缩写生命周期矩阵</h2>
            <div className="segmented" role="group" aria-label="缩写筛选">
              <button
                type="button"
                aria-pressed={acronymFilter === "all"}
                onClick={() => setAcronymFilter("all")}
              >
                全部 ({data.acronyms.length})
              </button>
              <button
                type="button"
                aria-pressed={acronymFilter === "issues"}
                onClick={() => setAcronymFilter("issues")}
              >
                异常 ({issueAcronymCount})
              </button>
            </div>
          </div>
          {filteredAcronyms.length === 0 ? (
            <div className="empty-inline">无匹配缩写记录</div>
          ) : (
            <div tabIndex={0} role="region" aria-labelledby="acronym-title" className="table-scroll table-scroll-compact">
              <table className="data-table">
                <caption className="sr-only">缩写定义与展开生命周期</caption>
                <thead>
                  <tr>
                    <th scope="col">缩写</th>
                    <th scope="col">状态</th>
                    <th scope="col" className="num">频次</th>
                    <th scope="col">定义 / 首次出现</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredAcronyms.map((a) => {
                    const st = ACRONYM_STATUS_LABELS[a.status] ?? { label: a.status, cls: "badge-neutral" };
                    return (
                      <tr key={a.acronym}>
                        <th scope="row" className="mono">
                          <button
                            type="button"
                            className="btn-link mono"
                            onClick={() => setSelectedWord(a.acronym)}
                          >
                            {a.acronym}
                          </button>
                        </th>
                        <td>
                          <span className={`badge ${st.cls}`}>{st.label}</span>
                        </td>
                        <td className="num mono">
                          {a.total_mentions}
                          {a.expansion_count > 1 ? ` (${a.expansion_count}×)` : ""}
                        </td>
                        <td className="small">
                          <div>{a.definition || <span className="muted">—</span>}</div>
                          <div className="mono muted xsmall">
                            {a.first_occurrence ? (
                              <a className="loc-link" href={readerHref(a.first_occurrence.file, a.first_occurrence.line)}>
                                {a.first_occurrence.file}:{a.first_occurrence.line}
                              </a>
                            ) : (
                              "未在正文出现"
                            )}
                            {a.defined_in_nomenclature ? " · 符号表" : ""}
                          </div>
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
    </div>
  );
}
