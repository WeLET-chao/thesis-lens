import type {
  AnalyticsResponse,
  CitationsResponse,
  FiguresResponse,
  OverviewResponse,
  TablesResponse,
} from "../types";
import type { NoteSeverity } from "./notes";
import { readerHref, routeHref } from "./router";

/**
 * Pre-defense self-check ("答辩前自查"): deterministic rules over data the
 * workbench already parsed. Nothing here is inferred beyond the source.
 */

export interface CheckFinding {
  id: string;
  title: string;
  detail?: string;
  location?: { file: string; line: number };
  href?: string;
}

export interface CheckRule {
  id: string;
  group: "引用与文献" | "图表" | "术语与表达" | "结构与篇幅" | "待补";
  title: string;
  description: string;
  severity: NoteSeverity;
  findings: CheckFinding[];
  /** Data the rule needs but that has not loaded yet. */
  pending?: boolean;
}

export interface SelfCheckInput {
  overview: OverviewResponse;
  figures: FiguresResponse | null;
  tables: TablesResponse | null;
  citations: CitationsResponse | null;
  analytics: AnalyticsResponse | null;
}

function chapterPrefix(num: number | null): string {
  return num !== null ? `第${num}章 · ` : "";
}

export function runSelfCheck(input: SelfCheckInput): CheckRule[] {
  const { overview, figures, tables, citations, analytics } = input;
  const rules: CheckRule[] = [];

  // ---- 引用与文献
  rules.push({
    id: "missing-cite",
    group: "引用与文献",
    title: "悬空 \\cite 键",
    description: "正文 \\cite 的键在 BibTeX 中不存在，编译后显示为 [?]。",
    severity: "high",
    pending: !citations,
    findings: (citations?.missing_citations ?? []).map((m) => ({
      id: `missing-cite:${m.key}`,
      title: m.key,
      detail: `${m.count} 处引用`,
      location: m.locations[0] ? { file: m.locations[0].file, line: m.locations[0].line } : undefined,
      href: m.locations[0] ? readerHref(m.locations[0].file, m.locations[0].line) : undefined,
    })),
  });
  rules.push({
    id: "uncited-bib",
    group: "引用与文献",
    title: "未被引用的文献条目",
    description: "BibTeX 中存在但正文未 \\cite；按学校模板通常不会出现在参考文献表中，确认是否遗漏引用。",
    severity: "medium",
    pending: !citations,
    findings: (citations?.uncited_entries ?? []).map((e) => ({
      id: `uncited-bib:${e.key}`,
      title: e.key,
      detail: [e.year, e.title].filter(Boolean).join(" · "),
      href: routeHref("citations"),
    })),
  });

  // ---- 图表
  const figList = figures?.figures ?? [];
  const tabList = tables?.tables ?? [];
  rules.push({
    id: "figure-unreferenced",
    group: "图表",
    title: "正文未引用的图",
    description: "图有编号但正文没有 \\ref 指向它。",
    severity: "medium",
    pending: !figures,
    findings: figList
      .filter((f) => f.ref_count === 0)
      .map((f) => ({
        id: `figure-unreferenced:${f.id}`,
        title: `图 ${f.number}`,
        detail: f.caption_zh || f.caption_en,
        location: { file: f.file, line: f.line },
        href: routeHref("figures", { focus: f.id }),
      })),
  });
  rules.push({
    id: "table-unreferenced",
    group: "图表",
    title: "正文未引用的表",
    description: "表有编号但正文没有 \\ref 指向它。",
    severity: "medium",
    pending: !tables,
    findings: tabList
      .filter((t) => t.ref_count === 0)
      .map((t) => ({
        id: `table-unreferenced:${t.id}`,
        title: `表 ${t.number}`,
        detail: t.caption_zh || t.caption_en,
        location: { file: t.file, line: t.line },
        href: routeHref("tables", { focus: t.id }),
      })),
  });

  const refAfterFloat = <T extends { id: string; number: string; file: string; line: number; refs: { file: string; line: number }[]; caption_zh: string; caption_en: string }>(
    items: T[],
    kind: "图" | "表",
    view: "figures" | "tables",
  ): CheckFinding[] =>
    items
      .filter((it) => {
        const sameFile = it.refs.filter((r) => r.file === it.file);
        if (!sameFile.length || sameFile.length !== it.refs.length) return false;
        return Math.min(...sameFile.map((r) => r.line)) > it.line;
      })
      .map((it) => {
        const first = Math.min(...it.refs.map((r) => r.line));
        return {
          id: `ref-order:${it.id}`,
          title: `${kind} ${it.number}`,
          detail: `定义于第 ${it.line} 行，首次引用在第 ${first} 行`,
          location: { file: it.file, line: first },
          href: routeHref(view, { focus: it.id }),
        };
      });
  rules.push({
    id: "float-ref-order",
    group: "图表",
    title: "先出现后引用的图表",
    description: "同一文件中所有 \\ref 都位于图表环境之后。多数学位论文规范要求“先文后图”，请核对排版位置。",
    severity: "low",
    pending: !figures || !tables,
    findings: [...refAfterFloat(figList, "图", "figures"), ...refAfterFloat(tabList, "表", "tables")],
  });

  rules.push({
    id: "figure-preview",
    group: "图表",
    title: "图源滞后或预览不可用",
    description: "导出文件比图源旧，或图像文件缺失；论文中的图可能不是最新版本。",
    severity: "medium",
    pending: !figures,
    findings: figList
      .filter((f) => f.is_stale || !f.assets.length || f.assets.some((a) => !a.exists))
      .map((f) => ({
        id: `figure-preview:${f.id}`,
        title: `图 ${f.number}`,
        detail: f.is_stale ? "图源已更新，导出滞后" : "预览不可用",
        location: { file: f.file, line: f.line },
        href: routeHref("figures", { focus: f.id }),
      })),
  });
  rules.push({
    id: "orphan-figure",
    group: "图表",
    title: "未被正文使用的图片文件",
    description: "图片目录中存在但没有被 \\includegraphics 或 \\input 使用。",
    severity: "low",
    pending: !figures,
    findings: (figures?.orphan_figures ?? []).map((o) => ({
      id: `orphan-figure:${o.rel_path}`,
      title: o.filename,
      detail: o.rel_path,
      href: routeHref("figures", { orphans: 1 }),
    })),
  });

  const bilingualMissing = <T extends { id: string; number: string; caption_zh: string; caption_en: string; file: string; line: number }>(
    items: T[],
    kind: "图" | "表",
    view: "figures" | "tables",
  ): CheckFinding[] => {
    const withEn = items.filter((it) => it.caption_en.trim()).length;
    if (withEn === 0 || withEn === items.length) return [];
    return items
      .filter((it) => !it.caption_en.trim() || !it.caption_zh.trim())
      .map((it) => ({
        id: `caption-bilingual:${it.id}`,
        title: `${kind} ${it.number}`,
        detail: it.caption_zh.trim() ? "缺英文题注" : "缺中文题注",
        location: { file: it.file, line: it.line },
        href: routeHref(view, { focus: it.id }),
      }));
  };
  rules.push({
    id: "caption-bilingual",
    group: "图表",
    title: "双语题注不一致",
    description: "部分图表使用了中英双语题注，以下条目只有一种语言。全部单语时不报告。",
    severity: "low",
    pending: !figures || !tables,
    findings: [...bilingualMissing(figList, "图", "figures"), ...bilingualMissing(tabList, "表", "tables")],
  });

  // ---- 术语与表达
  const acronymSeverity: Record<string, string> = {
    used_before_expansion: "先用后定义",
    undefined: "正文使用但未给出全称",
    repeated_expansion: "全称重复展开",
  };
  rules.push({
    id: "acronym",
    group: "术语与表达",
    title: "缩写定义与展开",
    description: "缩写首次出现应给出全称，之后不再重复展开。",
    severity: "medium",
    pending: !analytics,
    findings: (analytics?.acronyms ?? [])
      .filter((a) => a.status in acronymSeverity)
      .sort((a, b) => (a.status === "used_before_expansion" ? -1 : 0) - (b.status === "used_before_expansion" ? -1 : 0))
      .map((a) => ({
        id: `acronym:${a.acronym}`,
        title: a.acronym,
        detail: `${acronymSeverity[a.status]}${a.expansion_count > 1 ? ` · 展开 ${a.expansion_count} 次` : ""}`,
        location: a.first_occurrence ? { file: a.first_occurrence.file, line: a.first_occurrence.line } : undefined,
        href: a.first_occurrence ? readerHref(a.first_occurrence.file, a.first_occurrence.line) : routeHref("analytics"),
      })),
  });
  rules.push({
    id: "long-paragraph",
    group: "术语与表达",
    title: "超长段落",
    description: analytics
      ? `段落超过 ${analytics.paragraphs.long_threshold} 字（全文 P90 为 ${analytics.paragraphs.p90}）。考虑拆分或加小标题。`
      : "段落明显长于全文平均水平。",
    severity: "low",
    pending: !analytics,
    findings: (analytics?.paragraphs.long_paragraphs ?? []).map((p) => ({
      id: `long-paragraph:${p.file}:${p.line}`,
      title: `${chapterPrefix(p.chapter_num)}${p.char_count} 字`,
      detail: p.preview,
      location: { file: p.file, line: p.line },
      href: readerHref(p.file, p.line),
    })),
  });
  rules.push({
    id: "ngram",
    group: "术语与表达",
    title: "跨章重复短语",
    description: "同一长短语在多个章节反复出现，可能是模板化表述或复制段落。",
    severity: "low",
    pending: !analytics,
    findings: (analytics?.ngram_repetitions ?? [])
      .filter((n) => n.chapter_count >= 2)
      .map((n) => ({
        id: `ngram:${n.phrase}`,
        title: n.phrase,
        detail: `${n.count} 次 · ${n.chapter_count} 章`,
        location: n.samples[0] ? { file: n.samples[0].file, line: n.samples[0].line } : undefined,
        href: n.samples[0] ? readerHref(n.samples[0].file, n.samples[0].line) : undefined,
      })),
  });

  // ---- 结构与篇幅
  rules.push({
    id: "budget",
    group: "结构与篇幅",
    title: "章节篇幅超出预算",
    description: "按 thesis-lens.yaml 的 chapter_budgets（中文字 + 英文词口径）判断；未配置预算的章节不检查。",
    severity: "medium",
    findings: overview.chapters
      .filter((c) => c.budget && ((c.budget.min_chars !== null && c.word_equiv < c.budget.min_chars) || (c.budget.max_chars !== null && c.word_equiv > c.budget.max_chars)))
      .map((c) => ({
        id: `budget:${c.file}`,
        title: `${chapterPrefix(c.number)}${c.title}`,
        detail: `${c.word_equiv.toLocaleString("en-US")} 字（中+英词），预算 ${c.budget?.min_chars ?? 0}–${c.budget?.max_chars ?? "∞"}`,
        location: { file: c.file, line: 1 },
        href: readerHref(c.file),
      })),
  });

  // ---- 待补
  rules.push({
    id: "todo",
    group: "待补",
    title: "正文待补槽位",
    description: `配置的待补宏（${overview.project.todo_macros.map((m) => "\\" + m).join(" ") || "无"}）在正文中仍有占位。`,
    severity: "high",
    findings: overview.todos.map((t) => ({
      id: `todo:${t.id}`,
      title: `${chapterPrefix(t.chapter_num)}${t.section_title || t.chapter_title}`,
      detail: t.text,
      location: { file: t.file, line: t.line },
      href: readerHref(t.file, t.line),
    })),
  });
  return rules;
}

export function countFindings(rules: CheckRule[]): Record<NoteSeverity, number> {
  const out: Record<NoteSeverity, number> = { high: 0, medium: 0, low: 0 };
  for (const r of rules) out[r.severity] += r.findings.length;
  return out;
}
