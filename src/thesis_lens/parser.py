"""General read-only LaTeX thesis parser: chapters, figures, tables, BibTeX, macros, refs, and search."""

from __future__ import annotations

import re
from pathlib import Path
from typing import Any, Dict, List, Optional, Set, Tuple

from .config import ChapterBudget, ThesisConfig
from .pdf_assets import AssetManager, SourceIndex
from .table_parser import (
    extract_braced,
    extract_bracket,
    extract_numeric_tokens,
    normalize_latex_inline,
    normalize_search_text,
    parse_latex_table,
)

INPUT_CMD_RE = re.compile(r"\\(?:input|include)\s*\{([^}]+)\}")
GRAPHICSPATH_RE = re.compile(r"\\graphicspath\s*\{")
GRAPHICSEXT_RE = re.compile(r"\\DeclareGraphicsExtensions\s*\{([^}]+)\}")
ADDBIB_RE = re.compile(r"\\addbibresource(?:\[[^\]]*\])?\s*\{([^}]+)\}")
BIBLIO_RE = re.compile(r"\\bibliography\s*\{([^}]+)\}")

HEADING_RE = re.compile(r"\\(chapter|section|subsection|subsubsection|paragraph)(\*?)(?:\[[^\]]*\])?\s*\{")
ENV_START_RE = re.compile(r"\\begin\{(figure\*?|table\*?|sidewaystable\*?|longtable|equation|align|gather|multline|eqnarray)\}")
INCLUDEGRAPHICS_RE = re.compile(r"\\includegraphics(?:\[([^\]]*)\])?\s*\{([^}]+)\}")
LABEL_RE = re.compile(r"\\label\s*\{([^}]+)\}")
REF_RE = re.compile(r"\\(ref|autoref|cref|Cref|eqref|pageref)\s*\{([^}]+)\}")
CITE_RE = re.compile(r"\\(?:[a-zA-Z]*cite[a-zA-Z]*)\*?(?:\[[^\]]*\]){0,2}\s*\{([^}]+)\}")
MACRO_DEF_LINE_RE = re.compile(
    r"\\(?:new|renew|provide)command\*?|\\DeclareRobustCommand\*?|\\def\b|\\let\b"
)

CJK_CHAR_RE = re.compile(r"[\u4e00-\u9fff\u3400-\u4dbf]")
LATIN_WORD_RE = re.compile(r"[A-Za-z0-9]+(?:[-'.][A-Za-z0-9]+)*")
SENTENCE_SPLIT_RE = re.compile(r"(?<=[。！？；])\s*|(?<=[.!?;])(?:\s+|$)|\n{2,}")


def strip_latex_comments_preserve_lines(text: str) -> str:
    """Remove LaTeX % comments while preserving line count and escaped \\%."""
    out_lines: List[str] = []
    for line in text.splitlines():
        buf: List[str] = []
        i = 0
        n = len(line)
        while i < n:
            ch = line[i]
            if ch == "\\" and i + 1 < n:
                buf.append(line[i : i + 2])
                i += 2
                continue
            if ch == "%":
                break
            buf.append(ch)
            i += 1
        out_lines.append("".join(buf))
    return "\n".join(out_lines)


def _line_number_at(text: str, pos: int) -> int:
    return text.count("\n", 0, pos) + 1


def _find_matching_env_end(text: str, env_name: str, search_from: int) -> Optional[Tuple[int, int]]:
    token_re = re.compile(r"\\(begin|end)\{" + re.escape(env_name) + r"\}")
    depth = 1
    for m in token_re.finditer(text, search_from):
        if m.group(1) == "begin":
            depth += 1
        else:
            depth -= 1
            if depth == 0:
                return m.start(), m.end()
    return None


def _extract_caption_pair(block: str) -> Tuple[str, str, List[Dict[str, str]], List[Dict[str, str]]]:
    """Extract (zh_plain, en_plain, zh_segments, en_segments) from \\bicaption or \\caption."""
    m_bi = re.search(r"\\bicaption(?![A-Za-z])", block)
    if m_bi:
        cur = m_bi.end()
        opt = extract_bracket(block, cur)
        if opt:
            cur = opt[1]
        g1 = extract_braced(block, cur)
        if g1:
            cur = g1[1]
            opt2 = extract_bracket(block, cur)
            if opt2:
                cur = opt2[1]
            g2 = extract_braced(block, cur)
            zh_segs, zh_plain, _ = normalize_latex_inline(g1[0])
            en_segs, en_plain, _ = normalize_latex_inline(g2[0]) if g2 else ([], "", [])
            return zh_plain, en_plain, zh_segs, en_segs

    m_cap = re.search(r"\\caption\*?(?![A-Za-z])", block)
    if m_cap:
        cur = m_cap.end()
        opt = extract_bracket(block, cur)
        if opt:
            cur = opt[1]
        g1 = extract_braced(block, cur)
        if g1:
            segs, plain, _ = normalize_latex_inline(g1[0])
            return plain, "", segs, []

    return "", "", [], []


def _resolve_tex_include(tex_root: Path, current_dir: Path, raw_target: str) -> Optional[Path]:
    clean = raw_target.strip()
    if not clean:
        return None
    candidates: List[Path] = []
    for base in (tex_root, current_dir):
        p = base / clean
        candidates.append(p)
        if p.suffix != ".tex":
            candidates.append(Path(f"{p}.tex"))
    for cand in candidates:
        if cand.is_file():
            return cand.resolve()
    return None


def _extract_graphics_paths(text: str, tex_root: Path) -> List[Path]:
    paths: List[Path] = []
    for m in GRAPHICSPATH_RE.finditer(text):
        outer = extract_braced(text, m.end() - 1)
        if not outer:
            continue
        inner = outer[0]
        cur = 0
        while cur < len(inner):
            grp = extract_braced(inner, cur)
            if not grp:
                cur += 1
                continue
            raw_dir = grp[0].strip()
            if raw_dir:
                p = Path(raw_dir)
                resolved = p.resolve() if p.is_absolute() else (tex_root / p).resolve()
                if resolved.is_dir() and resolved not in paths:
                    paths.append(resolved)
            cur = grp[1]
    return paths


def _clean_prose_text(raw: str) -> str:
    """Convert raw LaTeX prose chunk into readable plain text for counts, snippets, and search."""
    s = raw
    # Remove figure/table/equation blocks before counting prose
    for env in ("figure", "figure*", "table", "table*", "sidewaystable", "sidewaystable*", "equation", "equation*", "align", "align*", "gather", "gather*", "lstlisting", "verbatim"):
        s = re.sub(r"\\begin\{" + re.escape(env) + r"\}.*?\\end\{" + re.escape(env) + r"\}", " ", s, flags=re.S)
    # Remove environment begin/end wrappers so env names like enumerate/itemize/minipage never leak into prose
    s = re.sub(r"\\begin\{[A-Za-z0-9*_-]+\}(?:\[[^\]]*\])?(?:\{[^}]*\})?", " ", s)
    s = re.sub(r"\\end\{[A-Za-z0-9*_-]+\}", " ", s)
    # Remove cross-reference, label, citation, and formatting declarations with their key arguments
    s = re.sub(
        r"\\(?:label|ref|eqref|autoref|cref|Cref|pageref|[a-zA-Z]*cite[a-zA-Z]*)\*?(?:\[[^\]]*\]){0,2}\s*\{[^}]*\}",
        " ",
        s,
    )
    s = re.sub(r"\\(?:centering|vspace|hspace|noindent|clearpage|newpage|tableofcontents|listoffigures|listoftables|maketitle|copyrightpage|frontmatter|mainmatter|backmatter|printbibliography|item)\*?(?:\[[^\]]*\])?(?:\{[^}]*\})?", " ", s)
    _, plain, _ = normalize_latex_inline(s)
    # Remove remaining lone commands like \chapter{...} wrappers safely via lambda
    plain = re.sub(
        r"\\(?:chapter|section|subsection|subsubsection|paragraph)\*?(?:\[[^\]]*\])?\{([^}]*)\}",
        lambda m: m.group(1),
        plain,
    )
    plain = re.sub(r"\\[A-Za-z]+\*?(?:\[[^\]]*\])?", " ", plain)
    plain = plain.replace("{", "").replace("}", "")
    plain = re.sub(r"(\d)\s+%", r"\1%", plain)
    plain = re.sub(r"[ \t]+", " ", plain)
    return plain.strip()


def _count_text_metrics(cleaned_prose: str) -> Dict[str, int]:
    cjk_chars = len(CJK_CHAR_RE.findall(cleaned_prose))
    non_cjk = CJK_CHAR_RE.sub(" ", cleaned_prose)
    latin_words = len(LATIN_WORD_RE.findall(non_cjk))
    latin_chars = sum(len(w) for w in LATIN_WORD_RE.findall(non_cjk))
    # Bilingual char metric: CJK characters + Latin/numeric characters
    total_chars = cjk_chars + latin_chars
    return {
        "cjk_chars": cjk_chars,
        "latin_words": latin_words,
        "total_chars": total_chars,
        "word_equiv": cjk_chars + latin_words,
    }


def parse_bibtex_file(path: Path) -> List[Dict[str, Any]]:
    """Parse entries from a .bib file using balanced brace scanning."""
    if not path.is_file():
        return []
    text = path.read_text(encoding="utf-8", errors="ignore")
    entries: List[Dict[str, Any]] = []
    pos = 0
    n = len(text)
    entry_start_re = re.compile(r"@([A-Za-z]+)\s*([{(])")
    while pos < n:
        m = entry_start_re.search(text, pos)
        if not m:
            break
        etype = m.group(1).lower()
        open_ch = m.group(2)
        close_ch = "}" if open_ch == "{" else ")"
        # Scan balanced body
        depth = 0
        i = m.end() - 1
        while i < n:
            ch = text[i]
            if ch == open_ch:
                depth += 1
            elif ch == close_ch:
                depth -= 1
                if depth == 0:
                    break
            i += 1
        body = text[m.end() : i]
        pos = i + 1
        if etype in ("comment", "preamble", "string"):
            continue
        comma_idx = body.find(",")
        if comma_idx < 0:
            continue
        key = body[:comma_idx].strip()
        if not key:
            continue
        fields_raw = body[comma_idx + 1 :]
        year_m = re.search(r"\byear\s*=\s*[\{\"']?\s*(\d{4})", fields_raw, re.I)
        title_m = re.search(r"\btitle\s*=\s*(?:\{((?:[^{}]|\{[^{}]*\})*)\}|\"([^\"]*)\")", fields_raw, re.I | re.S)
        author_m = re.search(r"\bauthor\s*=\s*(?:\{((?:[^{}]|\{[^{}]*\})*)\}|\"([^\"]*)\")", fields_raw, re.I | re.S)
        title = (title_m.group(1) or title_m.group(2) or "").strip() if title_m else ""
        author = (author_m.group(1) or author_m.group(2) or "").strip() if author_m else ""
        venues = {}
        for field in ("journal", "booktitle", "publisher", "school", "institution"):
            match = re.search(r"\b" + field + r'\s*=\s*(?:\{((?:[^{}]|\{[^{}]*\})*)\}|"([^"]*)")', fields_raw, re.I | re.S)
            venues[field] = re.sub(r"\s+", " ", (match.group(1) or match.group(2) or "").replace("{", "").replace("}", "")).strip() if match else ""
        entries.append(
            {
                "key": key,
                "type": etype,
                "year": int(year_m.group(1)) if year_m else None,
                "title": re.sub(r"\s+", " ", title.replace("{", "").replace("}", "")),
                "author": re.sub(r"\s+", " ", author.replace("{", "").replace("}", "")),
                "file": path.name,
                **venues,
            }
        )
    return entries


_BBL_ENTRY_RE = re.compile(r"\\entry\{([^{}]+)\}\{[^{}]*\}")
_BBL_BIBITEM_RE = re.compile(r"\\bibitem\s*(?:\[(?:[^\[\]]|\[[^\]]*\])*\])?\s*\{([^{}]+)\}")


def parse_bbl_order(path: Path) -> List[str]:
    """Return cite keys in printed-bibliography order from a biblatex or BibTeX .bbl file.

    biblatex: ``\\entry{key}{type}`` inside the first ``\\datalist[entry]`` of each
    ``\\refsection`` (numbered from 1 in order of appearance). BibTeX:
    ``\\bibitem[opt]{key}`` in order. Duplicate keys keep their first position.
    """
    if not path.is_file():
        return []
    text = strip_latex_comments_preserve_lines(path.read_text(encoding="utf-8", errors="ignore"))
    keys: List[str] = []
    seen: Set[str] = set()
    if "\\entry{" in text:
        # Only the first data list carries the default (printed) sort order.
        start = text.find("\\datalist[entry]")
        if start >= 0:
            nxt = text.find("\\datalist[", start + 1)
            scope = text[start: nxt if nxt > 0 else len(text)]
        else:
            scope = text
        matches = [m.group(1).strip() for m in _BBL_ENTRY_RE.finditer(scope)]
    else:
        matches = [m.group(1).strip() for m in _BBL_BIBITEM_RE.finditer(text)]
    for key in matches:
        if key and key not in seen:
            seen.add(key)
            keys.append(key)
    return keys


def assign_cite_numbers(bbl_keys: List[str], cite_events: List[Dict[str, Any]]) -> Dict[str, int]:
    """Number keys as the compiled bibliography does; append unseen cited keys by first citation."""
    numbers: Dict[str, int] = {}
    for key in bbl_keys:
        numbers.setdefault(key, len(numbers) + 1)
    for event in cite_events:
        key = event.get("key")
        if key and key not in numbers:
            numbers[key] = len(numbers) + 1
    return numbers


def _extract_subcaptions(fig_body: str, num_images: int) -> List[str]:
    """Best-effort extraction of subfigure captions (\\subfloat, subfigure env, or minipage \\centerline)."""
    caps: List[str] = []
    for m in re.finditer(r"\\subfloat\s*\[([^\]]*)\]", fig_body):
        _, plain, _ = normalize_latex_inline(m.group(1))
        caps.append(plain)
    if len(caps) == num_images:
        return caps

    caps = []
    for m in re.finditer(r"\\centerline\s*\{([^}]*)\}", fig_body):
        _, plain, _ = normalize_latex_inline(m.group(1))
        caps.append(plain)
    if len(caps) == num_images:
        return caps

    caps = []
    for m in re.finditer(r"\\begin\{subfigure\}.*?\\end\{subfigure\}", fig_body, re.S):
        c1, _, _, _ = _extract_caption_pair(m.group(0))
        caps.append(c1)
    if len(caps) == num_images:
        return caps

    return [""] * num_images


def _match_budget(budgets: Dict[str, ChapterBudget], rel_file: str) -> Optional[ChapterBudget]:
    if not budgets:
        return None
    if rel_file in budgets:
        return budgets[rel_file]
    base = Path(rel_file).name
    if base in budgets:
        return budgets[base]
    stem = Path(rel_file).stem
    if stem in budgets:
        return budgets[stem]
    return None


def _snap_snippet_bounds(text: str, pos: int, span_len: int) -> Tuple[int, int]:
    """Select a slice around pos without cutting inside a \\macro or $...$ math span."""
    n = len(text)
    start = max(0, pos - span_len)
    end = min(n, pos + span_len)

    # Prefer snapping start to paragraph boundary inside [start, pos]
    prev_para = text.rfind("\n\n", start, pos)
    if prev_para >= 0:
        start = prev_para + 2
    elif start > 0:
        # Snap backward past any mid-command letters/backslash or inside $...$
        # First check if start landed inside a \macro name
        probe = start
        while probe > 0 and text[probe - 1].isalpha():
            probe -= 1
        if probe > 0 and text[probe - 1] == "\\":
            start = probe - 1
        # If start sits inside an inline $...$ span (odd number of unescaped $ from line start),
        # move start back to the opening $ (or forward past closing $)
        line_start = text.rfind("\n", 0, start) + 1
        dollars_before = len(re.findall(r"(?<!\\)\$", text[line_start:start]))
        if dollars_before % 2 == 1:
            open_dollar = text.rfind("$", line_start, start)
            if open_dollar >= 0:
                start = open_dollar

    next_para = text.find("\n\n", pos, end)
    if next_para >= 0:
        end = next_para
    elif end < n:
        # Don't cut inside a \macro
        while end < n and text[end].isalpha():
            end += 1
        # Close inline $...$ if open
        dollars_in = len(re.findall(r"(?<!\\)\$", text[start:end]))
        if dollars_in % 2 == 1:
            close_dollar = text.find("$", end, min(n, end + 80))
            if close_dollar >= 0:
                end = close_dollar + 1

    return start, end


def _extract_context_snippet(
    text: str,
    pos: int,
    span_len: int = 160,
    mask_span: Optional[Tuple[int, int]] = None,
    mask_token: str = "【待补】",
) -> Tuple[str, List[Dict[str, str]]]:
    start, end = _snap_snippet_bounds(text, pos, span_len)
    if mask_span is not None:
        m_start, m_end = mask_span
        start = min(start, m_start)
        end = max(end, m_end)
        chunk = (text[start:m_start] + mask_token + text[m_end:end]).strip()
        # Strip any neighboring todo/pending macros in the same paragraph so raw [PENDING: ...] never leaks
        chunk = re.sub(r"\\(?:pendingdata|todo|TODO)(?:\[[^\]]*\])?\{[^{}]*\}", "【待补】", chunk)
    else:
        chunk = text[start:end].strip()
    # Strip outer environment wrappers and labels/refs if any
    chunk = re.sub(r"\\begin\{[A-Za-z0-9*_-]+\}(?:\[[^\]]*\])?(?:\{[^}]*\})?", " ", chunk)
    chunk = re.sub(r"\\end\{[A-Za-z0-9*_-]+\}", " ", chunk)
    chunk = re.sub(r"\\(?:label|centering|vspace|hspace|noindent|item)\*?(?:\[[^\]]*\])?(?:\{[^}]*\})?", " ", chunk)
    segs, plain, _ = normalize_latex_inline(chunk)
    plain = re.sub(r"\\[A-Za-z]+\*?(?:\[[^\]]*\])?", " ", plain)
    plain = plain.replace("{", "").replace("}", "")
    plain = re.sub(r"(\d)\s+%", r"\1%", plain)
    plain = re.sub(r"[ \t]+", " ", plain).strip()
    return plain[:280], segs


DISPLAY_ENVS = ("equation", "equation*", "align", "align*", "gather", "gather*",
                "multline", "multline*", "eqnarray", "eqnarray*")
READER_REMOVED_ENVS = ("figure", "figure*", "table", "table*", "sidewaystable",
                       "sidewaystable*", "longtable", "verbatim", "lstlisting")


def _reader_blocks(text: str) -> List[Tuple[int, int, str, str]]:
    """Find display blocks, skipping floats and literal environments as a whole."""
    pattern = re.compile(r"\\begin\{(" + "|".join(re.escape(e) for e in
                         DISPLAY_ENVS + READER_REMOVED_ENVS) + r")\}|\\\[")
    blocks = []
    pos = 0
    while True:
        match = pattern.search(text, pos)
        if match is None:
            break
        env = match.group(1)
        if env is None:
            close = re.search(r"\\\]", text[match.end():])
            bounds = ((match.end() + close.start(), match.end() + close.end())
                      if close else None)
            env = "\\["
        else:
            bounds = _find_matching_env_end(text, env, match.end())
        if bounds is None:
            pos = match.end()
            continue
        body_end, end = bounds
        blocks.append((match.start(), end, env, text[match.end():body_end]))
        pos = end
    return blocks


def _mask_reader_spans(text: str, spans: List[Tuple[int, int]]) -> str:
    # Preserve both line offsets and break boundaries, even for same-line blocks.
    for start, end in sorted(spans, reverse=True):
        masked = re.sub(r"[^\n]", " ", text[start:end])
        if masked:
            masked = "\0" + masked[1:-1] + ("\0" if len(masked) > 1 else "")
        text = text[:start] + masked + text[end:]
    return text


def _reader_layout(raw: str) -> str:
    """Blank layout syntax while retaining all source positions and newlines."""
    pattern = (
        r"\\(?:tolerance|emergencystretch)\s*=\s*[+-]?[\d.]+[ \t]*(?:pt|em|ex|cm|mm|in)?"
        r"|\\(?:begingroup|endgroup|relax|noindent|allowbreak|centering)\b(?:\{\})?"
        r"|\\(?:label|vspace|hspace)\*?[ \t]*\{[^}]*\}"
    )
    return re.sub(pattern, lambda m: re.sub(r"[^\n]", " ", m.group(0)), raw)


def _reader_inline(raw: str) -> Tuple[List[Dict[str, str]], str, List[str]]:
    """Remove harmless layout declarations without flattening inline semantics."""
    return normalize_latex_inline(re.sub(r"\s+", " ", _reader_layout(raw)).strip())


def _reader_lists(text: str, rel_file: str, chapter_id: str,
                  line_offset: int) -> Tuple[List[Dict[str, Any]], str]:
    tokens = re.compile(r"\\(begin|end)\{(itemize|enumerate)\}")
    stack: List[re.Match] = []
    spans = []
    blocks = []
    for token in tokens.finditer(text):
        if token.group(1) == "begin":
            stack.append(token)
            continue
        if not stack or stack[-1].group(2) != token.group(2):
            continue
        opening = stack.pop()
        if stack:
            continue
        start, end = opening.start(), token.end()
        body = text[opening.end():token.start()]
        # Flatten nested lists into source-ordered items. Blanking environment
        # markers retains the exact original item line numbers.
        body = tokens.sub(lambda m: " " * len(m.group(0)), body)
        item_tokens = list(re.finditer(r"\\item(?![A-Za-z])", body))
        items = []
        for idx, item in enumerate(item_tokens):
            item_end = item_tokens[idx + 1].start() if idx + 1 < len(item_tokens) else len(body)
            cur = item.end()
            optional = extract_bracket(body, cur)
            prefix = ""
            if optional:
                prefix, cur = optional
                prefix += " "
            content = body[cur:item_end]
            segments, plain, _ = _reader_inline(prefix + content)
            if not plain:
                continue
            items.append({
                "line": _line_number_at(text, opening.end() + item.start()) + line_offset,
                "end_line": _line_number_at(text, opening.end() + cur + len(content.rstrip())) + line_offset,
                "text": plain, "segments": segments,
            })
        line = _line_number_at(text, start) + line_offset
        blocks.append({"id": f"list:{rel_file}:{line}", "file": rel_file,
                       "line": line, "end_line": _line_number_at(text, end - 1) + line_offset,
                       "chapter_id": chapter_id, "ordered": opening.group(2) == "enumerate",
                       "items": items})
        spans.append((start, end))
    return blocks, _mask_reader_spans(text, spans)


def parse_thesis(config: ThesisConfig, asset_manager: AssetManager) -> Dict[str, Any]:
    """Parse an entire LaTeX thesis project read-only and return structured snapshot."""
    main_path = config.main_tex_path
    if not main_path.is_file():
        raise FileNotFoundError(f"Main TeX file not found: {main_path}")

    tex_root = config.tex_root.resolve()
    graphics_paths: List[Path] = []
    graphics_exts: List[str] = []
    bib_files: List[Path] = []
    visited_tex: List[Path] = []
    visited_set: Set[Path] = set()

    # Traverse main.tex in document order, tracking preamble vs body zones
    ordered_docs: List[Dict[str, Any]] = []
    state = {"zone": "preamble"}

    def _walk_tex(path: Path, is_root: bool = False) -> None:
        resolved = path.resolve()
        if resolved in visited_set:
            return
        visited_set.add(resolved)
        visited_tex.append(resolved)

        raw = resolved.read_text(encoding="utf-8", errors="ignore")
        uncommented = strip_latex_comments_preserve_lines(raw)

        # Gather preamble/global directives from every included file
        for gp in _extract_graphics_paths(uncommented, tex_root):
            if gp not in graphics_paths:
                graphics_paths.append(gp)
        for ext_m in GRAPHICSEXT_RE.finditer(uncommented):
            for part in ext_m.group(1).split(","):
                e = part.strip()
                if e and e not in graphics_exts:
                    graphics_exts.append(e)
        for bib_m in ADDBIB_RE.finditer(uncommented):
            bpath = (tex_root / bib_m.group(1).strip()).resolve()
            if bpath.is_file() and bpath not in bib_files:
                bib_files.append(bpath)
        for bib_m in BIBLIO_RE.finditer(uncommented):
            for part in bib_m.group(1).split(","):
                name = part.strip()
                if not name:
                    continue
                if not name.endswith(".bib"):
                    name += ".bib"
                bpath = (tex_root / name).resolve()
                if bpath.is_file() and bpath not in bib_files:
                    bib_files.append(bpath)

        # Scan sequentially for zone switches and \input/\include
        directive_re = re.compile(
            r"\\begin\{document\}|\\frontmatter\b|\\mainmatter\b|\\backmatter\b|\\(?:input|include)\s*\{([^}]+)\}"
        )

        # Split non-include body segments if this file has inline content
        pos = 0
        own_chunks: List[Tuple[str, str, int]] = []
        for dm in directive_re.finditer(uncommented):
            chunk = uncommented[pos : dm.start()]
            if chunk.strip() and state["zone"] != "preamble":
                own_chunks.append((state["zone"], chunk, _line_number_at(uncommented, pos)))
            tok = dm.group(0)
            if tok == r"\begin{document}":
                state["zone"] = "mainmatter"
            elif tok.startswith(r"\frontmatter"):
                state["zone"] = "frontmatter"
            elif tok.startswith(r"\mainmatter"):
                state["zone"] = "mainmatter"
            elif tok.startswith(r"\backmatter"):
                state["zone"] = "backmatter"
            else:
                target = dm.group(1)
                inc_path = _resolve_tex_include(tex_root, resolved.parent, target)
                if inc_path is not None:
                    if own_chunks:
                        ordered_docs.append(
                            {
                                "path": resolved,
                                "rel_path": str(resolved.relative_to(tex_root)),
                                "zone": own_chunks[0][0],
                                "raw": raw,
                                "text": "\n".join(c[1] for c in own_chunks),
                                "line_offset": own_chunks[0][2] - 1,
                                "is_fragment": True,
                            }
                        )
                        own_chunks = []
                    _walk_tex(inc_path, is_root=False)
            pos = dm.end()

        tail = uncommented[pos:]
        if not is_root and state["zone"] != "preamble":
            ordered_docs.append(
                {
                    "path": resolved,
                    "rel_path": str(resolved.relative_to(tex_root)),
                    "zone": state["zone"],
                    "raw": raw,
                    "text": uncommented,
                    "line_offset": 0,
                    "is_fragment": False,
                }
            )
        elif is_root and tail.strip() and state["zone"] != "preamble":
            own_chunks.append((state["zone"], tail, _line_number_at(uncommented, pos)))
            ordered_docs.append(
                {
                    "path": resolved,
                    "rel_path": str(resolved.relative_to(tex_root)),
                    "zone": own_chunks[0][0],
                    "raw": raw,
                    "text": "\n".join(c[1] for c in own_chunks),
                    "line_offset": own_chunks[0][2] - 1,
                    "is_fragment": True,
                }
            )

    _walk_tex(main_path, is_root=True)

    # Default graphics path if not declared
    if not graphics_paths:
        for fallback in (tex_root / "figures", tex_root / "figs", tex_root / "images", tex_root):
            if fallback.is_dir():
                graphics_paths.append(fallback.resolve())
                if fallback != tex_root:
                    break

    # Build figure source index
    source_index = SourceIndex(config.figure_source_dirs, config.config_dir)

    # Parse BibTeX entries
    bib_entries: List[Dict[str, Any]] = []
    seen_bib_keys: Set[str] = set()
    for bpath in bib_files:
        for entry in parse_bibtex_file(bpath):
            if entry["key"] not in seen_bib_keys:
                seen_bib_keys.add(entry["key"])
                bib_entries.append(entry)

    # Parse chapters, headings, figures, tables, equations, todos, cites, refs, prose
    chapters: List[Dict[str, Any]] = []
    figures: List[Dict[str, Any]] = []
    tables: List[Dict[str, Any]] = []
    todos: List[Dict[str, Any]] = []
    prose_sentences: List[Dict[str, Any]] = []
    paragraphs: List[Dict[str, Any]] = []
    equations: List[Dict[str, Any]] = []
    lists: List[Dict[str, Any]] = []
    outline: List[Dict[str, Any]] = []
    cite_events: List[Dict[str, Any]] = []
    labels_defined: List[Dict[str, Any]] = []
    ref_events: List[Dict[str, Any]] = []
    refs_by_label: Dict[str, List[Dict[str, Any]]] = {}
    all_cited_keys: Set[str] = set()
    referenced_fig_paths: Set[Path] = set()
    total_equations = 0
    total_sections = 0

    numbered_chapter_counter = 0
    fig_counter_per_ch: Dict[int, int] = {}
    tab_counter_per_ch: Dict[int, int] = {}
    eq_counter_per_ch: Dict[int, int] = {}

    todo_pattern: Optional[re.Pattern[str]] = None
    if config.todo_macros:
        escaped = "|".join(re.escape(m) for m in config.todo_macros)
        todo_pattern = re.compile(r"\\(" + escaped + r")(?![A-Za-z])")

    for doc in ordered_docs:
        rel_file = doc["rel_path"]
        doc_path: Path = doc["path"]
        text: str = doc["text"]
        zone: str = doc["zone"]
        line_offset: int = doc["line_offset"]

        # Find all headings in this document with positions
        headings: List[Dict[str, Any]] = []
        for hm in HEADING_RE.finditer(text):
            level = hm.group(1)
            starred = bool(hm.group(2))
            grp = extract_braced(text, hm.end() - 1)
            if not grp:
                continue
            _, title_plain, _ = normalize_latex_inline(grp[0])
            headings.append(
                {
                    "level": level,
                    "starred": starred,
                    "title": title_plain,
                    "pos": hm.start(),
                    "line": _line_number_at(text, hm.start()) + line_offset,
                }
            )
            if level in ("section", "subsection", "subsubsection"):
                total_sections += 1

        # Determine chapter metadata for this file
        ch_headings = [h for h in headings if h["level"] == "chapter"]
        if ch_headings:
            primary_ch = ch_headings[0]
            is_numbered = (not primary_ch["starred"]) and zone == "mainmatter"
            if is_numbered:
                numbered_chapter_counter += 1
                ch_num: Optional[int] = numbered_chapter_counter
                ch_id = f"ch{numbered_chapter_counter:02d}"
            else:
                ch_num = None
                ch_id = Path(rel_file).stem
            ch_title = primary_ch["title"] or Path(rel_file).stem
        else:
            is_numbered = False
            ch_num = None
            ch_id = Path(rel_file).stem
            ch_title = Path(rel_file).stem

        def _section_at(pos: int) -> str:
            sec = ch_title
            for h in headings:
                if h["pos"] <= pos and h["level"] in ("chapter", "section", "subsection"):
                    sec = h["title"]
            return sec

        # Compute prose metrics and cites for this document
        cleaned_prose = _clean_prose_text(text)
        text_metrics = _count_text_metrics(cleaned_prose)

        for h in headings:
            outline.append(
                {
                    "level": h["level"],
                    "starred": h["starred"],
                    "title": ch_title if h["level"] == "chapter" and h is ch_headings[0] else h["title"],
                    "file": rel_file,
                    "line": h["line"],
                    "chapter_id": ch_id,
                    "chapter_num": ch_num,
                    "zone": zone,
                }
            )

        doc_cite_keys: List[str] = []
        for cm in CITE_RE.finditer(text):
            cite_line = _line_number_at(text, cm.start()) + line_offset
            for k in cm.group(1).split(","):
                key = k.strip()
                if key:
                    doc_cite_keys.append(key)
                    all_cited_keys.add(key)
                    cite_events.append(
                        {
                            "key": key,
                            "file": rel_file,
                            "line": cite_line,
                            "chapter_id": ch_id,
                            "chapter_num": ch_num,
                            "chapter_title": ch_title,
                        }
                    )

        # Collect in-text \ref occurrences (outside \label)
        for rm in REF_RE.finditer(text):
            ref_cmd = rm.group(1)
            labels = [lbl.strip() for lbl in rm.group(2).split(",") if lbl.strip()]
            line_no = _line_number_at(text, rm.start()) + line_offset
            sec_title = _section_at(rm.start())
            snippet, _ = _extract_context_snippet(text, rm.start(), span_len=140)
            for lbl in labels:
                ref_rec = {
                    "target": lbl,
                    "cmd": ref_cmd,
                    "file": rel_file,
                    "line": line_no,
                    "chapter_id": ch_id,
                    "chapter_num": ch_num,
                    "chapter_title": ch_title,
                    "section_title": sec_title,
                    "snippet": snippet,
                }
                ref_events.append(ref_rec)
                refs_by_label.setdefault(lbl, []).append(ref_rec)

        # Collect todo_macros (skip macro definition lines)
        if todo_pattern is not None:
            for tm in todo_pattern.finditer(text):
                line_start = text.rfind("\n", 0, tm.start()) + 1
                line_end = text.find("\n", tm.start())
                if line_end < 0:
                    line_end = len(text)
                line_str = text[line_start:line_end]
                if MACRO_DEF_LINE_RE.search(line_str[: max(0, tm.start() - line_start)]):
                    continue
                cur = tm.end()
                opt = extract_bracket(text, cur)
                if opt:
                    cur = opt[1]
                grp = extract_braced(text, cur)
                if not grp:
                    continue
                content_segs, content_plain, _ = normalize_latex_inline(grp[0])
                ctx_plain, ctx_segs = _extract_context_snippet(
                    text,
                    tm.start(),
                    span_len=150,
                    mask_span=(tm.start(), grp[1]),
                    mask_token="【待补】",
                )
                todos.append(
                    {
                        "id": f"todo-{len(todos) + 1}",
                        "macro": tm.group(1),
                        "text": content_plain,
                        "text_segments": content_segs,
                        "raw": grp[0].strip(),
                        "file": rel_file,
                        "line": _line_number_at(text, tm.start()) + line_offset,
                        "chapter_id": ch_id,
                        "chapter_num": ch_num,
                        "chapter_title": ch_title,
                        "section_title": _section_at(tm.start()),
                        "context": ctx_plain,
                        "context_segments": ctx_segs,
                    }
                )

        # Scan top-level environments in this document
        doc_fig_count = 0
        doc_tab_count = 0
        doc_eq_count = 0
        pos = 0
        n = len(text)
        while pos < n:
            em = ENV_START_RE.search(text, pos)
            if not em:
                break
            env_name = em.group(1)
            end_bounds = _find_matching_env_end(text, env_name, em.end())
            if end_bounds is None:
                pos = em.end()
                continue
            body_end, env_end = end_bounds
            env_block = text[em.start() : env_end]
            env_body = text[em.end() : body_end]
            line_no = _line_number_at(text, em.start()) + line_offset
            sec_title = _section_at(em.start())

            if env_name in ("figure", "figure*"):
                doc_fig_count += 1
                ch_key = ch_num or 0
                fig_counter_per_ch[ch_key] = fig_counter_per_ch.get(ch_key, 0) + 1
                fig_number = (
                    f"{ch_num}-{fig_counter_per_ch[ch_key]}" if ch_num is not None else str(len(figures) + 1)
                )
                cap_zh, cap_en, cap_zh_segs, cap_en_segs = _extract_caption_pair(env_body)
                labels = [lm.group(1).strip() for lm in LABEL_RE.finditer(env_body)]
                primary_label = labels[-1] if labels else ""
                for lm in LABEL_RE.finditer(env_body):
                    lbl_key = lm.group(1).strip()
                    if lbl_key:
                        labels_defined.append(
                            {
                                "label": lbl_key,
                                "kind": "figure",
                                "number": fig_number,
                                "title": cap_zh or cap_en or f"图 {fig_number}",
                                "file": rel_file,
                                "line": _line_number_at(text, em.end() + lm.start()) + line_offset,
                                "chapter_id": ch_id,
                                "chapter_num": ch_num,
                                "chapter_title": ch_title,
                                "section_title": sec_title,
                            }
                        )

                inc_matches = list(INCLUDEGRAPHICS_RE.finditer(env_body))
                subcaps = _extract_subcaptions(env_body, len(inc_matches))
                assets: List[Dict[str, Any]] = []
                any_stale = False
                any_source = False
                for idx, im in enumerate(inc_matches):
                    raw_target = im.group(2).strip()
                    resolved_asset = asset_manager.resolve_figure_path(
                        raw_target, doc_path.parent, graphics_paths, graphics_exts
                    )
                    if resolved_asset is not None:
                        referenced_fig_paths.add(resolved_asset)
                        meta = asset_manager.inspect_asset(resolved_asset)
                        sources = source_index.match_asset(resolved_asset, meta.get("mtime", 0.0))
                    else:
                        meta = {
                            "asset_id": "",
                            "exists": False,
                            "rel_path": raw_target,
                            "filename": Path(raw_target).name,
                            "ext": Path(raw_target).suffix.lower(),
                            "width_pt": None,
                            "height_pt": None,
                            "width_mm": None,
                            "height_mm": None,
                            "aspect_ratio": None,
                        }
                        sources = []
                    if sources:
                        any_source = True
                    if any(s["is_stale"] for s in sources):
                        any_stale = True
                    assets.append(
                        {
                            **meta,
                            "index": idx,
                            "raw_target": raw_target,
                            "options": (im.group(1) or "").strip(),
                            "subcaption": subcaps[idx] if idx < len(subcaps) else "",
                            "sources": sources,
                            "is_stale": any(s["is_stale"] for s in sources),
                        }
                    )

                figures.append(
                    {
                        "id": f"fig-{len(figures) + 1}",
                        "number": fig_number,
                        "label": primary_label,
                        "labels": labels,
                        "caption_zh": cap_zh,
                        "caption_en": cap_en,
                        "caption_zh_segments": cap_zh_segs,
                        "caption_en_segments": cap_en_segs,
                        "file": rel_file,
                        "line": line_no,
                        "chapter_id": ch_id,
                        "chapter_num": ch_num,
                        "chapter_title": ch_title,
                        "section_title": sec_title,
                        "is_multi_image": len(assets) > 1,
                        "asset_count": len(assets),
                        "assets": assets,
                        "has_source": any_source,
                        "is_stale": any_stale,
                        "refs": [],
                    }
                )
            elif env_name in ("table", "table*", "sidewaystable", "sidewaystable*") or (
                env_name == "longtable" and (r"\caption" in env_body or r"\bicaption" in env_body)
            ):
                doc_tab_count += 1
                ch_key = ch_num or 0
                tab_counter_per_ch[ch_key] = tab_counter_per_ch.get(ch_key, 0) + 1
                tab_number = (
                    f"{ch_num}-{tab_counter_per_ch[ch_key]}" if ch_num is not None else str(len(tables) + 1)
                )
                cap_zh, cap_en, cap_zh_segs, cap_en_segs = _extract_caption_pair(env_body)
                labels = [lm.group(1).strip() for lm in LABEL_RE.finditer(env_body)]
                primary_label = labels[0] if labels else ""
                for lm in LABEL_RE.finditer(env_body):
                    lbl_key = lm.group(1).strip()
                    if lbl_key:
                        labels_defined.append(
                            {
                                "label": lbl_key,
                                "kind": "table",
                                "number": tab_number,
                                "title": cap_zh or cap_en or f"表 {tab_number}",
                                "file": rel_file,
                                "line": _line_number_at(text, em.end() + lm.start()) + line_offset,
                                "chapter_id": ch_id,
                                "chapter_num": ch_num,
                                "chapter_title": ch_title,
                                "section_title": sec_title,
                            }
                        )
                parsed_tab = parse_latex_table(env_block)
                tables.append(
                    {
                        "id": f"tab-{len(tables) + 1}",
                        "number": tab_number,
                        "label": primary_label,
                        "labels": labels,
                        "caption_zh": cap_zh,
                        "caption_en": cap_en,
                        "caption_zh_segments": cap_zh_segs,
                        "caption_en_segments": cap_en_segs,
                        "file": rel_file,
                        "line": line_no,
                        "chapter_id": ch_id,
                        "chapter_num": ch_num,
                        "chapter_title": ch_title,
                        "section_title": sec_title,
                        "raw_latex": env_block.strip(),
                        "refs": [],
                        **parsed_tab,
                    }
                )
            pos = env_end

        reader_blocks = _reader_blocks(text)
        for start, end, env, body in reader_blocks:
            if env not in DISPLAY_ENVS and env != r"\[":
                continue
            count = 0
            if env in DISPLAY_ENVS and not env.endswith("*"):
                rows = re.split(r"\\\\(?:\[[^\]]*\])?", body) if env in ("align", "gather", "eqnarray") else [body]
                count = sum(1 for row in rows if LABEL_RE.sub("", row).strip()
                            and not re.search(r"\\(?:nonumber|notag)\b", row))
            key = ch_num or 0
            first = eq_counter_per_ch.get(key, 0) + 1
            eq_counter_per_ch[key] = first - 1 + count
            number = (f"{ch_num}-{first}" if ch_num is not None else str(total_equations + 1)) if count else None
            doc_eq_count += count
            total_equations += count
            labels = []
            body_start = end - len(body) - (2 if env == r"\[" else len(r"\end{" + env + "}"))
            row_offset = 0
            rows = re.split(r"(\\\\(?:\[[^\]]*\])?)", body) if env.rstrip("*") in ("align", "gather", "eqnarray") else [body]
            numbered_rows = 0
            for index, row in enumerate(rows):
                if index % 2:
                    row_offset += len(row)
                    continue
                numbered_row = count and LABEL_RE.sub("", row).strip() and not re.search(r"\\(?:nonumber|notag)\b", row)
                if numbered_row:
                    numbered_rows += 1
                for lm in LABEL_RE.finditer(row):
                    label = lm.group(1).strip()
                    if not label:
                        continue
                    labels.append(label)
                    label_pos = body_start + row_offset + lm.start()
                    row_number = ""
                    if numbered_row:
                        row_number = (f"{ch_num}-{first + numbered_rows - 1}" if ch_num is not None
                                      else str(total_equations - count + numbered_rows))
                    labels_defined.append({
                        "label": label, "kind": "equation", "number": row_number,
                        "title": f"式 ({row_number})" if row_number else _section_at(label_pos),
                        "file": rel_file, "line": _line_number_at(text, label_pos) + line_offset,
                        "chapter_id": ch_id, "chapter_num": ch_num, "chapter_title": ch_title,
                        "section_title": _section_at(label_pos),
                    })
                row_offset += len(row)
            latex = LABEL_RE.sub("", body)
            latex = re.sub(r"\\(?:nonumber|notag)\b", "", latex).strip()
            latex = re.sub(r"\\upmu(?![A-Za-z])", lambda _m: r"\mu", latex)
            if env in ("align", "align*", "eqnarray", "eqnarray*"):
                latex = "\\begin{aligned}\n" + latex + "\n\\end{aligned}"
            elif env in ("gather", "gather*", "multline", "multline*"):
                latex = "\\begin{gathered}\n" + latex + "\n\\end{gathered}"
            line = _line_number_at(text, start) + line_offset
            equations.append({"id": f"eq:{rel_file}:{line}:{start}", "file": rel_file,
                              "line": line, "end_line": _line_number_at(text, end - 1) + line_offset,
                              "chapter_id": ch_id, "chapter_num": ch_num, "env": env,
                              "numbered": bool(count), "number": number,
                              "labels": labels, "latex": latex})

        # Collect non-environment labels (chapter / section / subsection / other)
        for lm in LABEL_RE.finditer(text):
            lpos = lm.start()
            if any(s <= lpos < e for s, e, _, _ in reader_blocks):
                continue
            lbl_key = lm.group(1).strip()
            if not lbl_key:
                continue
            # Find closest preceding heading
            nearest_h: Optional[Dict[str, Any]] = None
            for h in headings:
                if h["pos"] <= lpos:
                    nearest_h = h
                else:
                    break
            low = lbl_key.lower()
            if low.startswith(("fig:", "fig_")):
                kind = "figure"
            elif low.startswith(("tab:", "tab_", "tbl:")):
                kind = "table"
            elif low.startswith(("eq:", "eq_", "eqn:")):
                kind = "equation"
            elif low.startswith(("chap:", "ch:", "chapter:")) or (nearest_h and nearest_h["level"] == "chapter"):
                kind = "chapter"
            elif low.startswith(("sec:", "subsec:", "ss:", "ssec:")) or (
                nearest_h and nearest_h["level"] in ("section", "subsection", "subsubsection", "paragraph")
            ):
                kind = "section"
            else:
                kind = "other"
            labels_defined.append(
                {
                    "label": lbl_key,
                    "kind": kind,
                    "number": str(ch_num) if (kind == "chapter" and ch_num is not None) else "",
                    "title": (nearest_h["title"] if nearest_h else ch_title) or lbl_key,
                    "file": rel_file,
                    "line": _line_number_at(text, lpos) + line_offset,
                    "chapter_id": ch_id,
                    "chapter_num": ch_num,
                    "chapter_title": ch_title,
                    "section_title": _section_at(lpos),
                }
            )

        # Lists and display blocks never appear a second time as prose.
        prose_text_no_floats = _mask_reader_spans(text, [(a, b) for a, b, _, _ in reader_blocks])
        sentence_text = prose_text_no_floats
        doc_lists, prose_text_no_floats = _reader_lists(prose_text_no_floats, rel_file, ch_id, line_offset)
        lists.extend(doc_lists)
        # Heading commands (including titled paragraphs) are already in outline.
        heading_spans = []
        for match in HEADING_RE.finditer(prose_text_no_floats):
            group = extract_braced(prose_text_no_floats, match.end() - 1)
            if group:
                heading_spans.append((match.start(), group[1]))
        paragraph_text = _reader_layout(_mask_reader_spans(prose_text_no_floats, heading_spans))
        boundary = re.compile(r"\0|\n\s*\n|\\(?:begin|end)\{[^}]*\}|\\[\[\]]")
        pos = 0
        for match in list(boundary.finditer(paragraph_text)) + [None]:
            end = match.start() if match else len(paragraph_text)
            chunk = paragraph_text[pos:end]
            if chunk.strip():
                start = pos + len(chunk) - len(chunk.lstrip())
                last = pos + len(chunk.rstrip()) - 1
                segments, p_clean, _ = _reader_inline(chunk)
                p_metrics = _count_text_metrics(p_clean)
                if p_clean and p_metrics["total_chars"]:
                    paragraphs.append({"file": rel_file,
                                       "line": _line_number_at(paragraph_text, start) + line_offset,
                                       "end_line": _line_number_at(paragraph_text, last) + line_offset,
                                       "chapter_id": ch_id, "chapter_num": ch_num,
                                       "chapter_title": ch_title, "zone": zone,
                                       "char_count": p_metrics["total_chars"],
                                       "text": p_clean, "segments": segments})
            if match:
                pos = match.end()

        # Retain the existing sentence normalization for search and analytics.
        all_lines = sentence_text.replace("\0", " ").splitlines()
        for line_idx, raw_line in enumerate(all_lines, start=1):
            stripped = raw_line.strip()
            if not stripped or stripped.startswith(r"\chapter") or stripped.startswith(r"\section"):
                continue
            cleaned_line = _clean_prose_text(stripped)
            if len(cleaned_line) < 4:
                continue
            for sent in SENTENCE_SPLIT_RE.split(cleaned_line):
                sent = sent.strip()
                if len(sent) >= 4:
                    prose_sentences.append(
                        {
                            "file": rel_file,
                            "line": line_idx + line_offset,
                            "chapter_id": ch_id,
                            "chapter_num": ch_num,
                            "chapter_title": ch_title,
                            "zone": zone,
                            "text": sent,
                            "numbers": extract_numeric_tokens(sent),
                        }
                    )

        # Record chapter entry (group mainmatter/frontmatter docs cleanly)
        budget = _match_budget(config.chapter_budgets, rel_file)
        if not doc["is_fragment"] or ch_headings or text_metrics["total_chars"] > 0:
            char_k = max(text_metrics["total_chars"] / 1000.0, 0.1)
            chapters.append(
                {
                    "id": ch_id,
                    "number": ch_num,
                    "is_numbered": is_numbered,
                    "zone": zone,
                    "title": ch_title,
                    "file": rel_file,
                    "section_count": sum(1 for h in headings if h["level"] in ("section", "subsection", "subsubsection")),
                    "char_count": text_metrics["total_chars"],
                    "cjk_chars": text_metrics["cjk_chars"],
                    "latin_words": text_metrics["latin_words"],
                    "word_equiv": text_metrics["word_equiv"],
                    "figure_count": doc_fig_count,
                    "table_count": doc_tab_count,
                    "equation_count": doc_eq_count,
                    "cite_count": len(doc_cite_keys),
                    "unique_cite_count": len(set(doc_cite_keys)),
                    "figure_density_per_10k": round(doc_fig_count / char_k * 10, 2),
                    "table_density_per_10k": round(doc_tab_count / char_k * 10, 2),
                    "cite_density_per_10k": round(len(doc_cite_keys) / char_k * 10, 2),
                    "budget": {
                        "min_chars": budget.min_chars,
                        "max_chars": budget.max_chars,
                    }
                    if budget
                    else None,
                }
            )

    # Attach cross-reference contexts to figures and tables
    for fig in figures:
        merged_refs: List[Dict[str, Any]] = []
        seen_ref_keys: Set[Tuple[str, int]] = set()
        for lbl in fig["labels"]:
            for r in refs_by_label.get(lbl, []):
                k = (r["file"], r["line"])
                if k not in seen_ref_keys:
                    seen_ref_keys.add(k)
                    merged_refs.append(r)
        fig["refs"] = merged_refs
        fig["ref_count"] = len(merged_refs)

    for tab in tables:
        merged_refs = []
        seen_ref_keys = set()
        for lbl in tab["labels"]:
            for r in refs_by_label.get(lbl, []):
                k = (r["file"], r["line"])
                if k not in seen_ref_keys:
                    seen_ref_keys.add(k)
                    merged_refs.append(r)
        tab["refs"] = merged_refs
        tab["ref_count"] = len(merged_refs)

    # Orphan figures
    orphans = asset_manager.find_orphan_figures(referenced_fig_paths, graphics_paths)

    # Citation numbers: printed order from main.bbl when present, else first-citation order.
    bbl_path = main_path.with_suffix(".bbl")
    bbl_keys = parse_bbl_order(bbl_path)
    cite_numbers = assign_cite_numbers(bbl_keys, cite_events)

    # Bib summary
    defined_bib_keys = {e["key"] for e in bib_entries}
    uncited_keys = sorted(defined_bib_keys - all_cited_keys)
    missing_bib_keys = sorted(all_cited_keys - defined_bib_keys)

    total_chars = sum(c["char_count"] for c in chapters if c["zone"] == "mainmatter") or sum(
        c["char_count"] for c in chapters
    )
    total_cjk = sum(c["cjk_chars"] for c in chapters if c["zone"] == "mainmatter") or sum(
        c["cjk_chars"] for c in chapters
    )
    stale_fig_count = sum(1 for f in figures if f["is_stale"])
    multi_fig_count = sum(1 for f in figures if f["is_multi_image"])

    return {
        "project": config.to_public_dict(),
        "summary": {
            "tex_file_count": len(visited_tex),
            "chapter_count": sum(1 for c in chapters if c["is_numbered"]),
            "section_count": total_sections,
            "total_chars": total_chars,
            "total_cjk_chars": total_cjk,
            "figure_count": len(figures),
            "figure_asset_count": sum(f["asset_count"] for f in figures),
            "multi_image_figure_count": multi_fig_count,
            "orphan_figure_count": len(orphans),
            "stale_figure_count": stale_fig_count,
            "table_count": len(tables),
            "complex_table_count": sum(1 for t in tables if t["has_complex_macros"]),
            "equation_count": total_equations,
            "bib_entry_count": len(bib_entries),
            "cited_bib_count": len(all_cited_keys & defined_bib_keys),
            "uncited_bib_count": len(uncited_keys),
            "missing_cite_count": len(missing_bib_keys),
            "todo_count": len(todos),
        },
        "chapters": chapters,
        "figures": figures,
        "orphan_figures": orphans,
        "tables": tables,
        "todos": todos,
        "bib": {
            "entry_count": len(bib_entries),
            "cited_count": len(all_cited_keys & defined_bib_keys),
            "uncited_keys": uncited_keys,
            "missing_keys": missing_bib_keys,
            "entries": bib_entries,
        },
        "prose_sentences": prose_sentences,
        "paragraphs": paragraphs,
        "equations": equations,
        "lists": lists,
        "bib_map": {entry["key"]: {
            **{key: entry[key] for key in ("key", "type", "title", "author", "year")},
            "venue": next((entry[field] for field in
                           ("journal", "booktitle", "publisher", "school", "institution") if entry.get(field)), ""),
            "cite_number": cite_numbers.get(entry["key"]),
        } for entry in bib_entries},
        "outline": outline,
        "cite_events": cite_events,
        "labels_defined": labels_defined,
        "ref_events": ref_events,
        "watched_files": [str(p) for p in visited_tex + bib_files + ([bbl_path] if bbl_keys else [])],
        "graphics_paths": [str(p) for p in graphics_paths],
    }


def search_thesis_numbers_and_text(
    snapshot: Dict[str, Any],
    query: str,
    scope: str = "all",
    limit: int = 200,
) -> Dict[str, Any]:
    """Search across table cells and prose sentences for numeric values or keywords."""
    q = query.strip()
    if not q:
        return {"query": "", "scope": scope, "table_hits": [], "prose_hits": [], "total_hits": 0}

    q_norm = normalize_search_text(q)
    table_hits: List[Dict[str, Any]] = []
    prose_hits: List[Dict[str, Any]] = []

    if scope in ("all", "tables"):
        for tab in snapshot.get("tables", []):
            for cell in tab.get("plain_cells", []):
                if q_norm in normalize_search_text(cell["text"]):
                    table_hits.append(
                        {
                            "table_id": tab["id"],
                            "table_number": tab["number"],
                            "table_label": tab["label"],
                            "caption_zh": tab["caption_zh"],
                            "caption_en": tab["caption_en"],
                            "chapter_id": tab["chapter_id"],
                            "chapter_title": tab["chapter_title"],
                            "file": tab["file"],
                            "line": tab["line"] + cell.get("line_offset", 0),
                            "raw_latex": cell.get("raw"),
                            "numbers": cell.get("numbers", []),
                            "row": cell["row"],
                            "col": cell["col"],
                            "is_header": cell["is_header"],
                            "cell_text": cell["text"],
                        }
                    )
                    if len(table_hits) >= limit:
                        break
            if len(table_hits) >= limit:
                break

    if scope in ("all", "prose"):
        for sent in snapshot.get("prose_sentences", []):
            if q_norm in normalize_search_text(sent["text"]):
                prose_hits.append(
                    {
                        "file": sent["file"],
                        "line": sent["line"],
                        "chapter_id": sent["chapter_id"],
                        "chapter_num": sent["chapter_num"],
                        "chapter_title": sent["chapter_title"],
                        "text": sent["text"],
                        "numbers": sent.get("numbers", []),
                    }
                )
                if len(prose_hits) >= limit:
                    break

    return {
        "query": q,
        "scope": scope,
        "table_hits": table_hits,
        "prose_hits": prose_hits,
        "total_hits": len(table_hits) + len(prose_hits),
    }
