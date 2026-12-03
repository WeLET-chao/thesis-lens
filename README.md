# thesis-lens

**Read-only local dynamic aggregation and inspection workbench for multi-chapter LaTeX theses.**

**面向多章节 LaTeX 学位论文的本地纯只读动态聚合与核查工作台。**

---

## Architecture / 架构与只读边界

```text
Target LaTeX Repo (.tex, .bib, figures/, .git)  ──(read-only)──▶  thesis-lens Python Engine
Optional thesis-lens.yaml + read-only checks    ───────────────▶  (parser / analytics / graph / git)
External Overlay (~/.cache/thesis-lens/<hash>/overlay.json) ───▶          │
                                                                         ├──▶ Local HTTP + SSE (127.0.0.1:18180) ──▶ React 19 SPA
AI Agent + skills/thesis-lens/SKILL.md  ◀── POST /mcp or stdio ──────────┘
```

- **Zero Writes to Target Repo / 目标仓库零写入**: All `pdftoppm` renders, metadata caches, and external curation/review overlays live under `~/.cache/thesis-lens/<hash>/` (or an explicit `overlay_file` outside `tex_root`).
- **Strict Read-Only Target Boundary / 严格隔离写边界**: Target `tex_root` is never written to. HTTP `POST` is allowed only on `/mcp`, `/api/reviews/status`, and `/api/ui-context` (all other `POST`/`PUT`/`DELETE`/`PATCH` routes return `405 Method Not Allowed`). No LaTeX compile triggers or arbitrary command inputs exist in the UI.
- **AI Access (Overlay + MCP + Paired Browser Sync) / AI 协同接入**: Zero-extra-dependency JSON-RPC 2.0 MCP server (`POST /mcp` Streamable HTTP & `thesis-lens mcp` stdio) exposing 12 tools so external agents can curate views, inspect rendered PNG figures, record review findings, and navigate the paired browser live over SSE.

---

## Workbench Views / 工作台视图

1. **Overview（总览）** shows thesis metrics, chapter budgets, figure/table/citation density, configurable pending macros with rendered context, and external read-only checks. The displayed word count (`word_equiv`) is Chinese characters plus English words. The API also reports raw character counts and the separate Chinese and English counts per chapter.
2. **Figures & Compare（图库与对比）**: Incremental `180 dpi` gallery thumbnails and `300 dpi` detail/compare renders via `pdftoppm`, `pdfinfo` physical dimensions (`pt`/`mm`) and aspect ratio, interactive **2–4 figure side-by-side compare workbench** with synchronized pan & zoom (`fit-width`, `fit-height`, `physical-scale`), bilingual `\bicaption`/`\caption`, in-text `\ref` contexts, `.py`/`.svg` source attribution, stale export detection, and orphan figure listing.
3. **Tables & Numeric Search（表格与数值）**: Structured parser for `tabular`/`tabularx`/`tabulary`/`longtable` + `booktabs` + `\multicolumn`/`\multirow` + `siunitx` + KaTeX math rendering, honest `complex macro` fallback badge with Raw LaTeX toggle, **2-table side-by-side/stacked compare**, and unified numeric/metric search across both table cells and prose sentences.
4. **Text & Word Cloud（文本与词云）**: Bilingual tokenization (`jieba` + auto-loaded `custom_dict_files`/`nomenclature.tex` with deterministic no-`jieba` fallback), scope switcher (full text / abstract / chapter), clickable word cloud linked to per-chapter bar chart and KWIC sentences, chapter TF-IDF distinctive terms, cross-chapter cosine similarity matrix, n-gram repetition detector, paragraph length histogram & long-paragraph flags, and acronym lifecycle diagnostics.
5. **Citations & Evolution（引文与演化）**: BibTeX publication year distribution (recent 10-year default + full-range toggle), chapter-by-year recency matrix, top-reference × chapter citation heatmap, zero-citation redundant entries and undefined `\cite` key diagnostics, plus read-only `git log` evolution curves tracking character scale, figures, and tables across commits.
6. **Reference Graph（引用图谱）**: Directed `\label` ↔ `\ref`/`\eqref`/`\autoref`/`\pageref` dependency graph across chapters, interactive SVG chapter-flow diagram with kind filters (`fig`/`tab`/`eq`/`sec`), node inspector showing incoming & outgoing reference contexts, and orphan-label / dangling-ref audit tables.
7. **Rich Reader（章节精读）** renders source-linked headings, paragraphs, lists, figures, tables, citations and numbered display equations with KaTeX and common `siunitx` units. Follow cross-references inline and highlight a passage to save it to the checklist.
8. **Pre-defense Self-check（答辩前自查）** surfaces deterministic findings from citation, figure, table, acronym, prose, chapter-budget and pending-macro data. Finding links lead to the corresponding view or source location.

Open the **Command Palette** with `Ctrl+K`, `⌘K`, or `/` to find chapters, headings, figures, tables, and pending items. The **Checklist（审阅清单）** stores notes and highlights in the current browser, supports JSON import/export, and exports Markdown. The **AI Reviews** drawer reads and updates the external overlay. The **AI Access** dialog provides MCP connection details, the agent skill, and the tool list. The slate theme supports light, dark, and system preferences across the workbench.

### PDF and LaTeX source split pane / 成稿与源码对照

Compile the thesis with your existing LaTeX workflow and enable SyncTeX with `-synctex=1`. Place the compiled PDF and its `.synctex.gz` or `.synctex` sidecar beside the configured entrypoint, using the same basename. The reader serves these existing files.

Use the split pane to view PDF.js or original LaTeX lines alongside the reader. Forward sync highlights the matching PDF area, and a PDF double click jumps back to the source location. Narrow layouts use view tabs. Wide layouts support a draggable divider and single-pane width presets. The rich text and source views remain available when a compiled PDF or SyncTeX sidecar is missing.

---

## Requirements / 环境要求

- Python `>= 3.9`
- Poppler utilities (`pdftoppm`, `pdfinfo`) for PDF figure inspection and rendering
- Node.js `22.13+` and `pnpm` to build the frontend SPA in `web/`
- `synctex` on `PATH` for PDF-to-source and source-to-PDF synchronization
- `git` (optional; enables the Git evolution curve when the target thesis is a Git repository)

---

## Quick Start / 快速开始

```bash
# 1. Create an isolated virtual environment and install with Chinese NLP support
python3 -m venv .venv
.venv/bin/pip install -e ".[nlp]"

# 2. Build the frontend SPA (served directly by thesis-lens)
pnpm --dir web install --frozen-lockfile
pnpm --dir web build

# 3. Launch against the bundled synthetic bilingual demo thesis
.venv/bin/thesis-lens serve --config examples/demo_thesis/thesis-lens.yaml
# Open http://127.0.0.1:18180
```

Zero-config launch on any standard LaTeX thesis directory:

```bash
.venv/bin/thesis-lens serve --root /path/to/latex/thesis --host 127.0.0.1 --port 18180
```

Headless CLI inspection (useful in scripts or CI):

```bash
.venv/bin/thesis-lens inspect --config examples/demo_thesis/thesis-lens.yaml --render-all --run-checks
```

---

## Configuration Reference (`thesis-lens.yaml`) / 声明式配置参考

```yaml
project:
  name: "Demo Acoustic Metasurface Thesis"
  tex_root: "thesis"                    # Relative to this YAML file or absolute path
  main_tex: "main.tex"                  # Entrypoint .tex file inside tex_root
  figure_source_dirs:                   # Optional directories containing .py/.svg figure sources
    - "figure_sources"
  todo_macros:                          # Macros tracked in Overview pending-slot panel
    - "pendingdata"
    - "todo"
  custom_dict_files:                    # Optional nomenclature.tex / terminology.md for NLP & acronyms
    - "thesis/contents/nomenclature.tex"
  chapter_budgets:                      # Optional Chinese character + English word budget per chapter file
    ch01_intro.tex:
      min_chars: 400
      max_chars: 1200
  external_checks:                      # Optional read-only CLI checks (shell=False, JSON or text stdout)
    - name: "Demo Static Sanity Check"
      cmd: ["python3", "scripts/demo_check.py", "--json"]
      timeout: 60
```

---

## AI Agent & MCP Integration / MCP 与 Skill 接入

`thesis-lens` ships a zero-extra-dependency JSON-RPC 2.0 MCP server (12 tools) plus a standard agent skill at [skills/thesis-lens/SKILL.md](skills/thesis-lens/SKILL.md).

### Option A: Streamable HTTP (shared with the live workbench & browser SSE)

When `thesis-lens serve` is running on `http://127.0.0.1:18180`, connect any Streamable HTTP MCP client directly to `http://127.0.0.1:18180/mcp`:

```json
{
  "mcpServers": {
    "thesis-lens": {
      "url": "http://127.0.0.1:18180/mcp"
    }
  }
}
```

### Option B: Stdio MCP (`thesis-lens mcp`)

For stdio-only MCP clients (Claude Code, Cursor, Codex, Antigravity), either attach directly to a config or proxy to a running workbench via `--server-url` (preserving live `thesis_navigate` and `thesis_get_ui_context`):

```json
{
  "mcpServers": {
    "thesis-lens": {
      "command": "/path/to/thesis-lens/.venv/bin/thesis-lens",
      "args": ["mcp", "--config", "/path/to/thesis-lens.yaml"]
    }
  }
}
```

Or proxy stdio to an already running local workbench:

```bash
.venv/bin/thesis-lens mcp --server-url http://127.0.0.1:18180
```

### Exposed MCP Tools (12)

- **Read**: `thesis_get_overview`, `thesis_get_chapter`, `thesis_list_figures`, `thesis_inspect_figure` (optional `include_image=true` PNG block), `thesis_list_tables`, `thesis_search`, `thesis_get_diagnostics`
- **External Overlay Write**: `thesis_update_curation`, `thesis_upsert_reviews`, `thesis_update_review_status`
- **Paired Browser UI**: `thesis_navigate`, `thesis_get_ui_context`

---

## Read-Only REST & SSE API

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/health` | Server health, version, revision, and read-only status |
| `GET` | `/api/overview` | Project summary, curated chapters, budgets, densities, pending macros, and review summary |
| `GET` | `/api/reader` | Chapter outline, source spans, rich blocks, bibliography previews, and PDF metadata |
| `GET` / `HEAD` | `/api/reader/pdf` | Compiled PDF with byte ranges and ETag validation |
| `GET` / `HEAD` | `/api/reader/source?file=...` | UTF-8 source lines for a relative `.tex` path under `tex_root` |
| `GET` | `/api/reader/synctex/forward?file=...&line=...&col=...` | PDF page and rectangles for a source position |
| `GET` | `/api/reader/synctex/backward?page=...&x=...&y=...` | Source file, line, and column for a PDF position |
| `GET` | `/api/figures` | Parsed figures, physical dims, tags, compare presets, refs, source attributions, and orphan files |
| `GET` | `/api/figures/image?asset_id=...&dpi=180\|300` | Cached PNG render or raster figure image |
| `GET` | `/api/tables` | Parsed tables with spans, KaTeX segments, complex-macro flags, and raw LaTeX |
| `GET` | `/api/search?q=...&scope=all\|tables\|prose` | Normalized numeric & keyword search across tables and prose |
| `GET` | `/api/checks?refresh=0\|1` | Cached or freshly executed declarative read-only external checks |
| `GET` | `/api/analytics?scope=all\|abstract\|<ch>` | Word cloud, TF-IDF, cosine similarity, n-grams, paragraphs, and acronyms |
| `GET` | `/api/kwic?word=...&scope=...` | Per-chapter term frequency and KWIC in-context sentences |
| `GET` | `/api/citations` | BibTeX year distribution, chapter heatmaps, uncited & missing keys |
| `GET` | `/api/evolution` | Read-only Git commit history tracking chars, figures, and tables |
| `GET` | `/api/graph` | Cross-reference `\label` ↔ `\ref` dependency graph, orphan labels, and dangling refs |
| `GET` | `/api/reviews` | External overlay review ledger and curation snapshot |
| `POST` | `/api/reviews/status` | Update review status (`open`/`resolved`/`dismissed`) in external `overlay.json` |
| `POST` / `GET` | `/api/ui-context` | Paired browser UI context reporting / inspection |
| `GET` | `/api/ai-access` | Dynamic MCP URL, `SKILL.md` path/content, CLI snippets, and grouped tool list |
| `POST` / `GET` / `DELETE` | `/mcp` | Streamable HTTP JSON-RPC 2.0 MCP endpoint |
| `GET` | `/api/events` | Server-Sent Events stream (`ready`, `reload`, `overlay_updated`, `navigate`) |

The PDF, source, and SyncTeX routes also accept `/api/pdf`, `/api/source`, and `/api/synctex/...`.

---

## Bundled Demo & Tests / 内置样例与测试

`examples/demo_thesis/` is a fully synthetic bilingual (ZH+EN) multi-chapter LaTeX fixture containing vector PDF figures, a multi-panel figure, an orphan PDF, `.py`/`.svg` figure sources, `booktabs`/`\multicolumn`/`\multirow`/`siunitx` tables, equations, BibTeX entries, `nomenclature.tex`, and sample pending macros.

GitHub Actions verifies the frozen frontend lockfile and SPA build, runs the full pytest suite, and runs the CLI demo with figure rendering and external checks.

```bash
.venv/bin/pip install -e ".[dev,nlp]"
.venv/bin/pytest -v tests/
pnpm --dir web install --frozen-lockfile
pnpm --dir web build
```

## License

MIT License — see [LICENSE](LICENSE).
