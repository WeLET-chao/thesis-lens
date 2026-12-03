import { useMemo, useState } from "react";
import { SEVERITY_LABEL } from "../lib/notes";
import type { NoteSeverity } from "../lib/notes";
import { countFindings, runSelfCheck } from "../lib/selfcheck";
import type { CheckRule, SelfCheckInput } from "../lib/selfcheck";
import { Icon } from "./Icon";
import { NoteButton } from "./NoteButton";

const PREVIEW_LIMIT = 6;

function RuleCard({ rule }: { rule: CheckRule }) {
  const [expanded, setExpanded] = useState(false);
  const n = rule.findings.length;
  const shown = expanded ? rule.findings : rule.findings.slice(0, PREVIEW_LIMIT);
  const state = rule.pending ? "pending" : n === 0 ? "pass" : rule.severity;
  return (
    <article className={`rule-card state-${state}`} aria-labelledby={`rule-${rule.id}`}>
      <header className="rule-head">
        <span className={`rule-dot`} aria-hidden="true" />
        <div className="rule-title-block">
          <h3 id={`rule-${rule.id}`}>{rule.title}</h3>
          <p className="xsmall muted">{rule.description}</p>
        </div>
        <span className="rule-count mono" aria-label={rule.pending ? "加载中" : `${n} 项`}>
          {rule.pending ? "…" : n === 0 ? <Icon name="check" size={16} /> : n}
        </span>
      </header>
      {!rule.pending && n > 0 && (
        <>
          <ul className="finding-list">
            {shown.map((f) => (
              <li key={f.id} className="finding">
                <div className="finding-main">
                  {f.href ? (
                    <a href={f.href} className="finding-title">
                      {f.title}
                    </a>
                  ) : (
                    <span className="finding-title">{f.title}</span>
                  )}
                  {f.detail && <span className="finding-detail">{f.detail}</span>}
                  {f.location && (
                    <span className="mono xsmall muted finding-loc">
                      {f.location.file}:{f.location.line}
                    </span>
                  )}
                </div>
                <NoteButton
                  compact
                  draft={{
                    id: `issue:${f.id}`,
                    kind: "issue",
                    title: `${rule.title} · ${f.title}`,
                    location: f.location,
                    href: f.href,
                    excerpt: f.detail,
                    severity: rule.severity,
                  }}
                />
              </li>
            ))}
          </ul>
          {n > PREVIEW_LIMIT && (
            <button type="button" className="btn-link small rule-more" onClick={() => setExpanded((v) => !v)}>
              {expanded ? "收起" : `展开全部 ${n} 项`}
            </button>
          )}
        </>
      )}
    </article>
  );
}

export function SelfCheckView({ overview, figures, tables, citations, analytics }: SelfCheckInput) {
  const [hidePassed, setHidePassed] = useState(false);
  const rules = useMemo(
    () => runSelfCheck({ overview, figures, tables, citations, analytics }),
    [overview, figures, tables, citations, analytics],
  );
  const counts = countFindings(rules.filter((r) => !r.pending));
  const pending = rules.some((r) => r.pending);
  const passed = rules.filter((r) => !r.pending && r.findings.length === 0).length;
  const groups = [...new Set(rules.map((r) => r.group))];

  return (
    <div className="view-stack">
      <section className="selfcheck-hero">
        <div>
          <div className="eyebrow">答辩前自查</div>
          <h1 className="hero-title">逐项核对引用、图表、术语与待补内容</h1>
          <p className="muted small">
            规则只读取已解析的论文数据，不推断实验结论。点条目跳到原位置，点图钉把它放进审阅清单。
          </p>
        </div>
        <div className="sev-summary" role="group" aria-label="问题统计">
          {(["high", "medium", "low"] as NoteSeverity[]).map((s) => (
            <div key={s} className={`sev-tile sev-${s}`}>
              <span className="sev-tile-num mono">{counts[s]}</span>
              <span className="xsmall">{SEVERITY_LABEL[s]}优先级</span>
            </div>
          ))}
          <div className="sev-tile sev-pass">
            <span className="sev-tile-num mono">{passed}</span>
            <span className="xsmall">项通过</span>
          </div>
        </div>
      </section>

      <div className="selfcheck-tools">
        {pending && (
          <span className="xsmall muted" role="status">
            正在加载引文与文本分析…
          </span>
        )}
        <label className="switch">
          <input type="checkbox" checked={hidePassed} onChange={(e) => setHidePassed(e.target.checked)} />
          <span>隐藏已通过的规则</span>
        </label>
      </div>

      {groups.map((g) => {
        const list = rules.filter((r) => r.group === g && !(hidePassed && !r.pending && r.findings.length === 0));
        if (!list.length) return null;
        return (
          <section key={g} className="rule-group" aria-label={g}>
            <h2 className="group-title">{g}</h2>
            <div className="rule-grid">
              {list.map((r) => (
                <RuleCard key={r.id} rule={r} />
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}
