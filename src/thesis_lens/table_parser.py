"""LaTeX tabular/booktabs/multicolumn/multirow parser and numeric token extractor."""

from __future__ import annotations

import re
from typing import Any, Dict, List, Optional, Tuple

SI_UNIT_MAP = {
    r"\kilo\hertz": "kHz",
    r"\mega\hertz": "MHz",
    r"\giga\hertz": "GHz",
    r"\hertz": "Hz",
    r"\femto\second": "fs",
    r"\pico\second": "ps",
    r"\nano\second": "ns",
    r"\micro\second": "μs",
    r"\milli\second": "ms",
    r"\second": "s",
    r"\nano\meter": "nm",
    r"\micro\meter": "μm",
    r"\milli\meter": "mm",
    r"\centi\meter": "cm",
    r"\kilo\meter": "km",
    r"\meter": "m",
    r"\milli\volt": "mV",
    r"\micro\volt": "μV",
    r"\kilo\volt": "kV",
    r"\volt": "V",
    r"\femto\watt": "fW",
    r"\pico\watt": "pW",
    r"\nano\watt": "nW",
    r"\micro\watt": "μW",
    r"\milli\watt": "mW",
    r"\kilo\watt": "kW",
    r"\watt": "W",
    r"\femto\joule": "fJ",
    r"\pico\joule": "pJ",
    r"\nano\joule": "nJ",
    r"\micro\joule": "μJ",
    r"\milli\joule": "mJ",
    r"\joule": "J",
    r"\femto\farad": "fF",
    r"\pico\farad": "pF",
    r"\nano\farad": "nF",
    r"\micro\farad": "μF",
    r"\farad": "F",
    r"\nano\ampere": "nA",
    r"\micro\ampere": "μA",
    r"\milli\ampere": "mA",
    r"\ampere": "A",
    r"\milli\ohm": "mΩ",
    r"\kilo\ohm": "kΩ",
    r"\mega\ohm": "MΩ",
    r"\giga\ohm": "GΩ",
    r"\ohm": "Ω",
    r"\nano\henry": "nH",
    r"\micro\henry": "μH",
    r"\milli\henry": "mH",
    r"\henry": "H",
    r"\micro\siemens": "μS",
    r"\milli\siemens": "mS",
    r"\siemens": "S",
    r"\kilo\byte": "kB",
    r"\mega\byte": "MB",
    r"\giga\byte": "GB",
    r"\byte": "B",
    r"\decibel": "dB",
    r"\percent": "%",
    r"\celsius": "°C",
    r"\degree": "°",
    r"\kelvin": "K",
    r"\per": "/",
    r"\squared": "²",
    r"\cubed": "³",
    r"\femto": "f",
    r"\pico": "p",
    r"\nano": "n",
    r"\micro": "μ",
    r"\milli": "m",
    r"\centi": "c",
    r"\kilo": "k",
    r"\mega": "M",
    r"\giga": "G",
}

SAFE_INLINE_MACROS = {
    "textbf",
    "textit",
    "emph",
    "texttt",
    "textrm",
    "textsf",
    "textsc",
    "text",
    "mathrm",
    "mathbf",
    "mathit",
    "mathcal",
    "mathsf",
    "textsubscript",
    "textsuperscript",
    "makecell",
    "thead",
    "SI",
    "si",
    "qty",
    "num",
    "unit",
    "cite",
    "citep",
    "citet",
    "parencite",
    "textcite",
    "supercite",
    "ref",
    "eqref",
    "autoref",
    "cref",
    "pendingdata",
    "todo",
    "TODO",
    "textcolor",
    "color",
    "footnotesize",
    "scriptsize",
    "small",
    "tiny",
    "normalsize",
    "large",
    "bfseries",
    "itshape",
    "centering",
    "raggedright",
    "raggedleft",
    "newline",
    "quad",
    "qquad",
    "enspace",
    "thinspace",
    "cdot",
    "times",
    "pm",
    "mp",
    "le",
    "ge",
    "leq",
    "geq",
    "approx",
    "sim",
    "neq",
    "infty",
    "alpha",
    "beta",
    "gamma",
    "delta",
    "Delta",
    "eta",
    "theta",
    "lambda",
    "mu",
    "pi",
    "sigma",
    "phi",
    "omega",
    "Omega",
    "circ",
    "checkmark",
    "ding",
    "shortstack",
    "texorpdfstring",
    "textcircled",
    "upmu",
    "rightarrow",
    "leftarrow",
    "leftrightarrow",
    "Rightarrow",
    "Leftarrow",
    "to",
    "mapsto",
    "textnormal",
    "textup",
    "textsl",
    "underline",
}

CIRCLED_DIGITS = {
    "1": "①",
    "2": "②",
    "3": "③",
    "4": "④",
    "5": "⑤",
    "6": "⑥",
    "7": "⑦",
    "8": "⑧",
    "9": "⑨",
    "10": "⑩",
    "11": "⑪",
    "12": "⑫",
    "13": "⑬",
    "14": "⑭",
    "15": "⑮",
    "16": "⑯",
    "17": "⑰",
    "18": "⑱",
    "19": "⑲",
    "20": "⑳",
}

MATH_SYMBOL_PLAIN_MAP = [
    (r"\leftrightarrow", "↔"),
    (r"\Leftrightarrow", "⇔"),
    (r"\rightarrow", "→"),
    (r"\leftarrow", "←"),
    (r"\Rightarrow", "⇒"),
    (r"\Leftarrow", "⇐"),
    (r"\mapsto", "↦"),
    (r"\upmu", "μ"),
    (r"\times", "×"),
    (r"\cdot", "·"),
    (r"\pm", "±"),
    (r"\mp", "∓"),
    (r"\leq", "≤"),
    (r"\geq", "≥"),
    (r"\le", "≤"),
    (r"\ge", "≥"),
    (r"\neq", "≠"),
    (r"\approx", "≈"),
    (r"\sim", "~"),
    (r"\infty", "∞"),
    (r"\circ", "°"),
    (r"\degree", "°"),
    (r"\Delta", "Δ"),
    (r"\Omega", "Ω"),
    (r"\alpha", "α"),
    (r"\beta", "β"),
    (r"\gamma", "γ"),
    (r"\delta", "δ"),
    (r"\eta", "η"),
    (r"\theta", "θ"),
    (r"\lambda", "λ"),
    (r"\mu", "μ"),
    (r"\pi", "π"),
    (r"\sigma", "σ"),
    (r"\phi", "φ"),
    (r"\omega", "ω"),
]

MATH_SPACING_RE = re.compile(r"\\[,;:!]\s*")


def _math_to_plain(inner_math: str) -> str:
    """Convert LaTeX math expression into clean human-readable plain text for search/snippets."""
    out = inner_math
    # Replace math symbols BEFORE unwrapping \mathrm{W} so \upmu\mathrm{W} doesn't glue into \upmuW
    for macro, sym in MATH_SYMBOL_PLAIN_MAP:
        out = re.sub(re.escape(macro) + r"(?![A-Za-z])", lambda _m, s=sym: s, out)
    out = re.sub(r"\\to(?![A-Za-z])", "→", out)
    out = _replace_macro_calls(out, "mathrm", 1, lambda a: a[0])
    out = _replace_macro_calls(out, "mathbf", 1, lambda a: a[0])
    out = _replace_macro_calls(out, "mathit", 1, lambda a: a[0])
    out = _replace_macro_calls(out, "mathsf", 1, lambda a: a[0])
    out = _replace_macro_calls(out, "mathcal", 1, lambda a: a[0])
    out = _replace_macro_calls(out, "text", 1, lambda a: a[0])
    out = _replace_macro_calls(out, "textrm", 1, lambda a: a[0])
    out = _replace_macro_calls(out, "textbf", 1, lambda a: a[0])
    out = out.replace(r"\,", " ").replace(r"\;", " ").replace(r"\:", " ").replace(r"\!", "")
    out = out.replace(r"\quad", " ").replace(r"\qquad", " ")
    out = out.replace(r"\%", "%").replace(r"\_", "_").replace(r"\&", "&").replace(r"\#", "#")
    out = re.sub(r"\s*%\b", "%", out)
    out = re.sub(r"(\d)\s+%", r"\1%", out)
    out = re.sub(r"[ \t]+", " ", out)
    return out.strip()


def normalize_search_text(text: str) -> str:
    """Normalize percentage/unit spacing and LaTeX escapes for consistent search matching."""
    out = text.replace(r"\%", "%").replace(r"\,", " ").replace(r"\;", " ").replace(r"\:", " ")
    out = out.replace(r"\quad", " ").replace(r"\qquad", " ").replace("~", " ")
    out = re.sub(r"(\d)\s+%", r"\1%", out)
    out = re.sub(r"[ \t]+", " ", out)
    return out.strip().lower()

COMPLEX_ENV_RE = re.compile(r"\\begin\{(tabular|tabularx|array|tikzpicture|minipage)\}")
NUMERIC_TOKEN_RE = re.compile(
    r"(?<![A-Za-z0-9_])([+-]?\d+(?:[.,]\d+)?(?:\s*[×xX]\s*10\^?\{?[+-]?\d+\}?)?(?:\s*%|\s*(?:kHz|MHz|GHz|Hz|ns|ps|us|μs|ms|s|nm|um|μm|mm|cm|m|mV|V|nW|uW|μW|mW|W|fJ|pJ|nJ|dB|°C|°|pF|fF|mA|μA|nA|A|Ω))?)"
)


def skip_whitespace(text: str, pos: int) -> int:
    n = len(text)
    while pos < n and text[pos].isspace():
        pos += 1
    return pos


def extract_delimited(text: str, pos: int, open_ch: str, close_ch: str) -> Optional[Tuple[str, int]]:
    """Extract balanced delimited group starting at text[pos] == open_ch."""
    pos = skip_whitespace(text, pos)
    if pos >= len(text) or text[pos] != open_ch:
        return None
    depth = 0
    i = pos
    n = len(text)
    while i < n:
        ch = text[i]
        if ch == "\\" and i + 1 < n:
            i += 2
            continue
        if ch == open_ch:
            depth += 1
        elif ch == close_ch:
            depth -= 1
            if depth == 0:
                return text[pos + 1 : i], i + 1
        i += 1
    return None


def extract_braced(text: str, pos: int) -> Optional[Tuple[str, int]]:
    return extract_delimited(text, pos, "{", "}")


def extract_bracket(text: str, pos: int) -> Optional[Tuple[str, int]]:
    return extract_delimited(text, pos, "[", "]")


def _format_si_unit(unit_raw: str) -> str:
    out = unit_raw.strip()
    for macro in sorted(SI_UNIT_MAP, key=len, reverse=True):
        out = out.replace(macro, SI_UNIT_MAP[macro])
    out = re.sub(r"\s+", "", out)
    out = out.replace("{", "").replace("}", "")
    return out


def _replace_macro_calls(text: str, macro_name: str, num_args: int, fn) -> str:
    pattern = re.compile(r"\\" + re.escape(macro_name) + r"(?![A-Za-z])")
    out: List[str] = []
    pos = 0
    n = len(text)
    while pos < n:
        m = pattern.search(text, pos)
        if not m:
            out.append(text[pos:])
            break
        out.append(text[pos : m.start()])
        cur = m.end()
        opt = extract_bracket(text, cur)
        if opt is not None:
            cur = opt[1]
        args: List[str] = []
        ok = True
        for _ in range(num_args):
            arg = extract_braced(text, cur)
            if arg is None:
                ok = False
                break
            args.append(arg[0])
            cur = arg[1]
        if ok:
            out.append(fn(args))
            pos = cur
        else:
            out.append(m.group(0))
            pos = m.end()
    return "".join(out)


def _expand_col_spec(spec: str) -> List[str]:
    """Parse LaTeX column alignment spec into ['left'|'center'|'right', ...]."""
    # Expand *{N}{...}
    expanded = spec
    for _ in range(5):
        m = re.search(r"\*\{(\d+)\}\{([^{}]*)\}", expanded)
        if not m:
            break
        expanded = expanded[: m.start()] + (m.group(2) * int(m.group(1))) + expanded[m.end() :]

    aligns: List[str] = []
    i = 0
    n = len(expanded)
    while i < n:
        ch = expanded[i]
        if ch in ("l", "L"):
            aligns.append("left")
            i += 1
        elif ch in ("c", "C"):
            aligns.append("center")
            i += 1
        elif ch in ("r", "R", "S"):
            aligns.append("right")
            i += 1
        elif ch in ("X", "Y"):
            aligns.append("left")
            i += 1
        elif ch in ("p", "m", "b", "P", "M", "B"):
            aligns.append("left")
            i += 1
            grp = extract_braced(expanded, i)
            if grp:
                i = grp[1]
        elif ch in ("@", "!", ">", "<"):
            i += 1
            grp = extract_braced(expanded, i)
            if grp:
                i = grp[1]
        else:
            i += 1
    return aligns


def _extract_tabular_block(raw_table: str) -> Optional[Tuple[str, str, str, int, int]]:
    """Return (env_name, col_spec, inner_body) for the primary tabular-like environment."""
    m = re.search(r"\\begin\{(tabular\*?|tabularx|tabulary|longtable)\}", raw_table)
    if not m:
        return None
    env_name = m.group(1)
    start_body = m.end()

    # Find matching \end{env_name} accounting for nesting
    token_re = re.compile(r"\\(begin|end)\{" + re.escape(env_name) + r"\}")
    depth = 1
    end_pos = -1
    for tm in token_re.finditer(raw_table, start_body):
        if tm.group(1) == "begin":
            depth += 1
        else:
            depth -= 1
            if depth == 0:
                end_pos = tm.start()
                break
    if end_pos < 0:
        return None

    inner = raw_table[start_body:end_pos]
    cur = skip_whitespace(inner, 0)
    # Optional placement bracket [t]/[c]/[b]
    opt = extract_bracket(inner, cur)
    if opt is not None:
        cur = opt[1]

    # tabular*, tabularx, tabulary take a width argument before col spec
    if env_name in ("tabular*", "tabularx", "tabulary"):
        width_grp = extract_braced(inner, cur)
        if width_grp is not None:
            cur = width_grp[1]

    col_grp = extract_braced(inner, cur)
    if col_grp is None:
        return env_name, "", inner[cur:], start_body + cur, end_pos
    col_spec, body_start = col_grp
    return env_name, col_spec, inner[body_start:], start_body + body_start, end_pos


def _split_top_level_rows(body: str) -> List[Tuple[int, str]]:
    """Split tabular body on top-level \\\\ (outside braces and nested envs)."""
    rows: List[Tuple[int, str]] = []
    start = 0
    buf: List[str] = []
    brace_depth = 0
    env_depth = 0
    i = 0
    n = len(body)
    while i < n:
        ch = body[i]
        if ch == "\\":
            if i + 1 < n and body[i + 1] == "\\" and brace_depth == 0 and env_depth == 0:
                rows.append((start, "".join(buf)))
                buf = []
                i += 2
                # Skip optional * and [spacing]
                if i < n and body[i] == "*":
                    i += 1
                opt = extract_bracket(body, i)
                if opt is not None:
                    i = opt[1]
                start = i
                continue
            if body.startswith(r"\begin{", i):
                env_depth += 1
                buf.append(r"\begin{")
                i += 7
                continue
            if body.startswith(r"\end{", i):
                env_depth = max(0, env_depth - 1)
                buf.append(r"\end{")
                i += 5
                continue
            if i + 1 < n:
                buf.append(body[i : i + 2])
                i += 2
                continue
        if ch == "{":
            brace_depth += 1
        elif ch == "}":
            brace_depth = max(0, brace_depth - 1)
        buf.append(ch)
        i += 1
    tail = "".join(buf)
    if tail.strip():
        rows.append((start, tail))
    return rows


def _split_top_level_cells(row: str) -> List[str]:
    """Split a single row on unescaped top-level &."""
    cells: List[str] = []
    buf: List[str] = []
    brace_depth = 0
    i = 0
    n = len(row)
    while i < n:
        ch = row[i]
        if ch == "\\" and i + 1 < n:
            buf.append(row[i : i + 2])
            i += 2
            continue
        if ch == "{":
            brace_depth += 1
        elif ch == "}":
            brace_depth = max(0, brace_depth - 1)
        elif ch == "&" and brace_depth == 0:
            cells.append("".join(buf).strip())
            buf = []
            i += 1
            continue
        buf.append(ch)
        i += 1
    cells.append("".join(buf).strip())
    return cells


def _strip_row_rules(raw_row: str) -> Tuple[str, List[str]]:
    """Strip leading/trailing rule macros from a row chunk and record which rules appeared."""
    rules: List[str] = []
    text = raw_row.strip()

    rule_patterns = [
        ("toprule", r"\\toprule(?:\[[^\]]*\])?"),
        ("midrule", r"\\midrule(?:\[[^\]]*\])?"),
        ("bottomrule", r"\\bottomrule(?:\[[^\]]*\])?"),
        ("hline", r"\\hline\b"),
        ("endfirsthead", r"\\endfirsthead\b"),
        ("endhead", r"\\endhead\b"),
        ("endfoot", r"\\endfoot\b"),
        ("endlastfoot", r"\\endlastfoot\b"),
        ("addlinespace", r"\\addlinespace(?:\[[^\]]*\])?"),
        ("cmidrule", r"\\cmidrule(?:\([^)]*\))?(?:\[[^\]]*\])?\{[^}]*\}"),
        ("cline", r"\\cline\{[^}]*\}"),
        ("rowcolor", r"\\rowcolor(?:\[[^\]]*\])?\{[^}]*\}"),
        ("caption_inline", r"\\(?:bi)?caption(?:\[[^\]]*\])?\{[^{}]*\}(?:\{[^{}]*\})?"),
        ("label_inline", r"\\label\{[^}]*\}"),
    ]

    changed = True
    while changed:
        changed = False
        text = text.strip()
        for name, pat in rule_patterns:
            m = re.match(pat, text)
            if m:
                rules.append(name)
                text = text[m.end() :].strip()
                changed = True
                break
        if not changed:
            for name, pat in rule_patterns:
                m = re.search(pat + r"\s*$", text)
                if m:
                    rules.append(name)
                    text = text[: m.start()].strip()
                    changed = True
                    break

    # Also remove any stray mid-row \cline or \cmidrule or \hline
    for name, pat in rule_patterns[:11]:
        if re.search(pat, text):
            rules.append(name)
            text = re.sub(pat, " ", text).strip()

    return text, rules


def _parse_cell_span(raw_cell: str) -> Tuple[int, int, Optional[str], str]:
    """Unwrap \\multicolumn and \\multirow wrappers, returning (colspan, rowspan, align, inner_tex)."""
    colspan = 1
    rowspan = 1
    align: Optional[str] = None
    content = raw_cell.strip()

    for _ in range(3):
        if content.startswith(r"\multicolumn"):
            cur = len(r"\multicolumn")
            g1 = extract_braced(content, cur)
            g2 = extract_braced(content, g1[1]) if g1 else None
            g3 = extract_braced(content, g2[1]) if g2 else None
            if g1 and g2 and g3:
                try:
                    colspan = max(1, int(g1[0].strip()))
                except ValueError:
                    colspan = 1
                spec_aligns = _expand_col_spec(g2[0])
                if spec_aligns:
                    align = spec_aligns[0]
                content = g3[0].strip()
                continue
        if content.startswith(r"\multirow"):
            cur = len(r"\multirow")
            opt1 = extract_bracket(content, cur)
            if opt1:
                cur = opt1[1]
            g1 = extract_braced(content, cur)
            if not g1:
                break
            cur = g1[1]
            opt2 = extract_bracket(content, cur)
            if opt2:
                cur = opt2[1]
            g2 = extract_braced(content, cur)
            if not g2:
                break
            cur = g2[1]
            opt3 = extract_bracket(content, cur)
            if opt3:
                cur = opt3[1]
            g3 = extract_braced(content, cur)
            if g1 and g2 and g3:
                try:
                    span_val = int(float(g1[0].strip()))
                    rowspan = max(1, abs(span_val))
                except ValueError:
                    rowspan = 1
                content = g3[0].strip()
                continue
        break

    return colspan, rowspan, align, content


def normalize_latex_inline(raw: str) -> Tuple[List[Dict[str, str]], str, List[str]]:
    """Convert inline LaTeX cell/caption text into KaTeX-ready segments + plain text + complex notes."""
    notes: List[str] = []
    s = re.sub(r"\\allowbreak\b(?:\{\})?", "", raw.strip())

    if COMPLEX_ENV_RE.search(s):
        notes.append("nested environment inside cell")
    if r"\rotatebox" in s or r"\includegraphics" in s:
        notes.append("graphics or rotated box inside cell")

    # Normalize common text/PDF macros before math tokenization
    s = _replace_macro_calls(s, "texorpdfstring", 2, lambda a: a[0])
    s = _replace_macro_calls(
        s, "textcircled", 1, lambda a: CIRCLED_DIGITS.get(a[0].strip(), f"({a[0].strip()})")
    )

    # Normalize siunitx macros first
    def _join_si(val: str, unit_raw: str) -> str:
        u = _format_si_unit(unit_raw)
        return f"{val.strip()}{u}" if u == "%" else f"{val.strip()} {u}"

    s = _replace_macro_calls(s, "SIlist", 2, lambda a: "、".join(
        _join_si(n, a[1]) for n in a[0].split(";")
    ))
    s = _replace_macro_calls(s, "SI", 2, lambda a: _join_si(a[0], a[1]))
    s = _replace_macro_calls(s, "qty", 2, lambda a: _join_si(a[0], a[1]))
    s = _replace_macro_calls(s, "num", 1, lambda a: a[0].strip())
    s = _replace_macro_calls(s, "si", 1, lambda a: _format_si_unit(a[0]))
    s = _replace_macro_calls(s, "unit", 1, lambda a: _format_si_unit(a[0]))

    # Unwrap common layout/formatting macros
    s = _replace_macro_calls(s, "makecell", 1, lambda a: a[0].replace(r"\\", "\n"))
    s = _replace_macro_calls(s, "thead", 1, lambda a: a[0].replace(r"\\", "\n"))
    s = _replace_macro_calls(s, "shortstack", 1, lambda a: a[0].replace(r"\\", "\n"))
    s = _replace_macro_calls(s, "textcolor", 2, lambda a: a[1])
    s = _replace_macro_calls(s, "underline", 1, lambda a: a[0])
    # Detect unknown argument-taking macros outside math mode
    math_stripped = re.sub(r"\$[^$]*\$", " ", s)
    for m in re.finditer(r"\\([A-Za-z]+)\s*\{", math_stripped):
        cmd = m.group(1)
        if cmd not in SAFE_INLINE_MACROS:
            notes.append(f"unrecognized macro \\{cmd}")

    # Tokenize math ($...$ or \(...\)) and inline formatting
    segments: List[Dict[str, str]] = []
    plain_parts: List[str] = []

    def _clean_text(chunk: str) -> str:
        t = chunk
        t = _replace_macro_calls(t, "texorpdfstring", 2, lambda a: a[0])
        t = _replace_macro_calls(
            t, "textcircled", 1, lambda a: CIRCLED_DIGITS.get(a[0].strip(), f"({a[0].strip()})")
        )
        t = _replace_macro_calls(t, "textbf", 1, lambda a: a[0])
        t = _replace_macro_calls(t, "textit", 1, lambda a: a[0])
        t = _replace_macro_calls(t, "emph", 1, lambda a: a[0])
        t = _replace_macro_calls(t, "texttt", 1, lambda a: a[0])
        t = _replace_macro_calls(t, "textrm", 1, lambda a: a[0])
        t = _replace_macro_calls(t, "textsf", 1, lambda a: a[0])
        t = _replace_macro_calls(t, "textnormal", 1, lambda a: a[0])
        t = _replace_macro_calls(t, "textup", 1, lambda a: a[0])
        t = _replace_macro_calls(t, "textsl", 1, lambda a: a[0])
        t = _replace_macro_calls(t, "text", 1, lambda a: a[0])
        t = _replace_macro_calls(t, "textsubscript", 1, lambda a: a[0])
        t = _replace_macro_calls(t, "textsuperscript", 1, lambda a: a[0])
        t = _replace_macro_calls(t, "pendingdata", 1, lambda a: f"[PENDING: {a[0]}]")
        t = _replace_macro_calls(t, "todo", 1, lambda a: f"[TODO: {a[0]}]")
        t = _replace_macro_calls(t, "ref", 1, lambda a: f"#{a[0]}")
        t = _replace_macro_calls(t, "eqref", 1, lambda a: f"({a[0]})")
        t = re.sub(r"\\(?:footnotesize|scriptsize|small|tiny|normalsize|large|bfseries|itshape|centering|raggedright|raggedleft)\b", "", t)
        t = t.replace(r"\qquad", " ").replace(r"\quad", " ").replace(r"\enspace", " ").replace(r"\thinspace", " ")
        t = t.replace(r"\%", "%").replace(r"\_", "_").replace(r"\&", "&").replace(r"\#", "#").replace(r"\$", "$")
        t = t.replace(r"\,", " ").replace(r"\;", " ").replace(r"\:", " ").replace(r"\!", "")
        for macro, sym in MATH_SYMBOL_PLAIN_MAP:
            t = re.sub(re.escape(macro) + r"(?![A-Za-z])", lambda _m, rep=sym: rep, t)
        t = t.replace(r"\newline", "\n").replace(r"\\", "\n")
        t = t.replace("~", " ").replace("---", "—").replace("--", "–")
        t = re.sub(r"(\d)\s+%", r"\1%", t)
        t = re.sub(r"[ \t]+", " ", t)
        return t

    # Balanced arguments keep nested groups and escaped delimiters intact.
    token_re = re.compile(
        r"(?<!\\)\$(?:\\.|[^$\\])*\$|\\\((?:\\.|[^\\])*?\\\)"
        r"|\\(eqref|autoref|cref|ref|citep|citet|parencite|textcite|supercite|cite|"
        r"pendingdata|todo|TODO|textbf|textit|emph|texttt)(?![A-Za-z])\*?"
    )
    styles = {"textbf": "bold", "textit": "italic", "emph": "italic", "texttt": "code"}
    last = 0
    pos = 0

    def append_text(chunk: str) -> None:
        cleaned = _clean_text(chunk)
        if cleaned:
            segments.append({"type": "text", "value": cleaned})
            plain_parts.append(cleaned)

    while True:
        m = token_re.search(s, pos)
        if m is None:
            break
        cmd = m.group(1)
        if cmd is None:
            append_text(s[last:m.start()])
            expr = m.group(0)
            inner = (expr[1:-1] if expr.startswith("$") else expr[2:-2]).strip()
            if inner:
                math_val = re.sub(r"\\upmu(?![A-Za-z])", lambda _m: r"\mu", inner)
                math_val = re.sub(r"(?<!\\)%", r"\\%", math_val)
                segments.append({"type": "math", "value": math_val})
                plain_parts.append(_math_to_plain(inner))
            last = pos = m.end()
            continue
        cur = m.end()
        while True:
            opt = extract_bracket(s, cur)
            if opt is None:
                break
            cur = opt[1]
        arg = extract_braced(s, cur)
        if arg is None:
            pos = m.end()
            continue
        append_text(s[last:m.start()])
        inner, end = arg
        if cmd in ("eqref", "ref", "autoref", "cref"):
            value = inner.strip()
            kind = "eqref" if cmd == "eqref" else "ref"
            segments.append({"type": kind, "value": value, "target": value})
            plain_parts.append(f"({value})" if kind == "eqref" else f"#{value}")
        elif "cite" in cmd:
            value = ", ".join(k.strip() for k in inner.split(",") if k.strip())
            segments.append({"type": "cite", "value": value, "target": value})
            plain_parts.append(f"[{value}]")
        else:
            inner_segments, value, inner_notes = normalize_latex_inline(inner)
            notes.extend(inner_notes)
            if cmd in styles:
                # The flat contract cannot nest styles; retain inner semantic tokens.
                for segment in inner_segments:
                    segments.append({**segment, "type": styles[cmd]} if segment["type"] == "text" else segment)
                plain_parts.append(value)
            else:
                segments.append({"type": "todo", "value": value})
                marker = "PENDING" if cmd == "pendingdata" else "TODO"
                plain_parts.append(f"[{marker}: {value}]")
        last = pos = end
    append_text(s[last:])

    plain = re.sub(r"[ \t]+", " ", " ".join(p.strip() for p in plain_parts if p.strip())).strip()
    plain = re.sub(r"(\d)\s+%", r"\1%", plain)
    dedup_notes = list(dict.fromkeys(notes))
    return segments, plain, dedup_notes


def extract_numeric_tokens(text: str) -> List[str]:
    """Extract numeric / metric tokens from plain text for search indexing."""
    tokens: List[str] = []
    for m in NUMERIC_TOKEN_RE.finditer(text):
        tok = m.group(1).strip()
        if tok:
            tokens.append(tok)
    return tokens


def parse_latex_table(raw_table: str) -> Dict[str, Any]:
    """Parse a LaTeX table environment into structured headers/rows with spans & KaTeX segments."""
    extracted = _extract_tabular_block(raw_table)
    if extracted is None:
        return {
            "env": None,
            "col_count": 0,
            "col_aligns": [],
            "header_rows": [],
            "body_rows": [],
            "has_complex_macros": True,
            "fallback_reasons": ["no tabular/tabularx/longtable environment detected"],
            "numeric_tokens": [],
            "plain_cells": [],
        }

    env_name, col_spec, body, body_start, body_end = extracted
    col_aligns = _expand_col_spec(col_spec)
    raw_rows = _split_top_level_rows(body)

    parsed_rows: List[Dict[str, Any]] = []
    fallback_reasons: List[str] = []
    first_midrule_idx: Optional[int] = None
    first_interior_hline_idx: Optional[int] = None

    for row_offset, chunk in raw_rows:
        cleaned_row, rules = _strip_row_rules(chunk)
        has_midrule = "midrule" in rules or "endhead" in rules or "endfirsthead" in rules
        has_hline = "hline" in rules

        if has_midrule and parsed_rows and first_midrule_idx is None:
            first_midrule_idx = len(parsed_rows)
        if has_hline and parsed_rows and first_interior_hline_idx is None:
            first_interior_hline_idx = len(parsed_rows)

        if not cleaned_row:
            continue

        first_text = cleaned_row.splitlines()[0]
        position = row_offset + max(0, chunk.find(first_text))
        line_offset = raw_table.count("\n", 0, body_start + position)
        raw_cells = _split_top_level_cells(cleaned_row)
        row_cells: List[Dict[str, Any]] = []
        col_cursor = 0
        for raw_cell in raw_cells:
            colspan, rowspan, cell_align, inner = _parse_cell_span(raw_cell)
            segments, plain, notes = normalize_latex_inline(inner)
            for note in notes:
                if note not in fallback_reasons:
                    fallback_reasons.append(note)
            default_align = col_aligns[col_cursor] if col_cursor < len(col_aligns) else "left"
            row_cells.append(
                {
                    "col_index": col_cursor,
                    "colspan": colspan,
                    "rowspan": rowspan,
                    "align": cell_align or default_align,
                    "raw": raw_cell,
                    "plain": plain,
                    "segments": segments,
                    "numbers": extract_numeric_tokens(plain),
                    "line_offset": line_offset,
                }
            )
            col_cursor += colspan

        parsed_rows.append({"cells": row_cells, "col_total": col_cursor})

    # Resolve multirow coverage so HTML rendering drops shadowed placeholder cells
    num_rows = len(parsed_rows)
    col_count = max([len(col_aligns)] + [r["col_total"] for r in parsed_rows]) if parsed_rows else len(col_aligns)
    occupied: Dict[Tuple[int, int], bool] = {}

    final_rows: List[List[Dict[str, Any]]] = []
    for r_idx, row in enumerate(parsed_rows):
        resolved_cells: List[Dict[str, Any]] = []
        c_cursor = 0
        for cell in row["cells"]:
            # If this logical column is already covered by a previous rowspan and the cell is empty, skip it
            if occupied.get((r_idx, c_cursor)) and not cell["plain"] and cell["colspan"] == 1 and cell["rowspan"] == 1:
                c_cursor += 1
                continue
            while occupied.get((r_idx, c_cursor)):
                c_cursor += 1
            colspan = cell["colspan"]
            rowspan = min(cell["rowspan"], num_rows - r_idx)
            for dr in range(rowspan):
                for dc in range(colspan):
                    if dr > 0 or dc > 0:
                        occupied[(r_idx + dr, c_cursor + dc)] = True
            cell_out = dict(cell)
            cell_out["col_index"] = c_cursor
            cell_out["rowspan"] = max(1, rowspan)
            resolved_cells.append(cell_out)
            c_cursor += colspan
        final_rows.append(resolved_cells)

    if first_midrule_idx is not None:
        split_at = first_midrule_idx
    elif first_interior_hline_idx is not None:
        split_at = first_interior_hline_idx
    elif len(final_rows) >= 2:
        split_at = 1
    else:
        split_at = 0

    header_rows = final_rows[:split_at]
    body_rows = final_rows[split_at:]

    all_numbers: List[str] = []
    plain_cells: List[Dict[str, Any]] = []
    for r_i, r_cells in enumerate(final_rows):
        for cell in r_cells:
            if cell["numbers"]:
                all_numbers.extend(cell["numbers"])
            if cell["plain"]:
                plain_cells.append(
                    {
                        "raw": cell["raw"],
                        "numbers": cell["numbers"],
                        "line_offset": cell["line_offset"],
                        "row": r_i,
                        "col": cell["col_index"],
                        "is_header": r_i < split_at,
                        "text": cell["plain"],
                    }
                )

    notes = []
    trailing = raw_table[body_end:]
    for match in re.finditer(r"\\parbox(?![A-Za-z])", trailing):
        optional = extract_bracket(trailing, match.end())
        width = extract_braced(trailing, optional[1] if optional else match.end())
        if width:
            note = extract_braced(trailing, width[1])
            if note:
                segments, _, _ = normalize_latex_inline(note[0])
                notes.append({"raw": note[0].strip(), "segments": segments})
    return {
        "notes": notes,
        "env": env_name,
        "col_count": col_count,
        "col_aligns": col_aligns,
        "header_rows": header_rows,
        "body_rows": body_rows,
        "row_count": len(final_rows),
        "has_complex_macros": bool(fallback_reasons),
        "fallback_reasons": fallback_reasons,
        "numeric_tokens": list(dict.fromkeys(all_numbers)),
        "plain_cells": plain_cells,
    }
