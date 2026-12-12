"""Structured chapter reader and strictly read-only PDF/source/SyncTeX contracts."""

import hashlib
import json
from pathlib import Path
import subprocess
import threading
from types import SimpleNamespace
import urllib.error
import urllib.request

import pytest

from thesis_lens.config import ThesisConfig
from thesis_lens.parser import parse_thesis
from thesis_lens.pdf_assets import AssetManager
from thesis_lens.server import ThesisLensServer, ThesisWorkspace, build_reader_payload
from thesis_lens import synctex
from thesis_lens.table_parser import normalize_latex_inline, parse_latex_table


CHAPTER = r"""\chapter{Introduction}
\label{chap:intro}
Before equations with \emph{important} prose and \cite[see]{alpha}.
\begin{equation}
 a = b + \upmu \label{eq:first}
\end{equation}
Between equations.
\begin{equation*} UNIQUE_STAR = 7 \end{equation*}
\begin{align}
 UNIQUE_ALIGN &= 1 \label{eq:align} \\
 c &= 2 \notag
\end{align}
\[ UNIQUE_BRACKET = 3 \]
Before the list.
\begin{itemize}
\item FirstItem \textbf{bold} and $x$.
\item[Note] SecondItem \ref{eq:first}.
  \begin{enumerate}
  \item NestedItem \texttt{code}.
  \end{enumerate}
\end{itemize}
Between the lists.
\begin{enumerate}
\item OrderedOne \eqref{eq:first}.
\item OrderedTwo \todo{measure}.
\end{enumerate}
\begingroup
\tolerance=2000 \emergencystretch=2em \noindent
After all blocks with \textit{italic} and \texttt{code} and 35.15\,\%.
\relax\endgroup
\paragraph{Details}
Final paragraph with \pendingdata{pending}.
"""


@pytest.fixture
def thesis(tmp_path):
    root = tmp_path / "thesis"
    root.mkdir()
    (root / "contents").mkdir()
    (root / "figures").mkdir()
    (root / "main.tex").write_text(r"""\documentclass{book}
\addbibresource{refs.bib}
\begin{document}
\input{contents/ch01_intro}
\input{contents/ch02_results}
\end{document}
""", encoding="utf-8")
    (root / "contents/ch01_intro.tex").write_text(CHAPTER, encoding="utf-8")
    (root / "contents/ch02_results.tex").write_text(r"""\chapter{Results}
Short text.
\begin{equation} UNIQUE_SECOND = 9 \label{eq:second}\end{equation}
After chapter two.
""", encoding="utf-8")
    (root / "refs.bib").write_text(r"""@article{alpha,
 title={A {Structured} Reader}, author={Doe, Jane}, year={2024}, journal={Journal A}}
@inproceedings{beta, title="Conference", booktitle={Proceedings B}}
@book{gamma, title={Book}, publisher={Publisher C}}
@phdthesis{delta, title={Thesis}, school={School D}}
@techreport{epsilon, title={Report}, institution={Institute E}}
@misc{zeta, title={Misc}}
""", encoding="utf-8")
    return ThesisConfig(name="Reader fixture", tex_root=root, main_tex="main.tex",
                        config_path=None, config_dir=root, cache_dir=tmp_path / "cache")


def _compiled(config):
    content = b"%PDF-1.4\n" + bytes(range(256)) * 600
    config.main_tex_path.with_suffix(".pdf").write_bytes(content)
    config.main_tex_path.with_suffix(".synctex.gz").write_bytes(b"fixture-sync")
    return content


def _tree(root):
    return {p.relative_to(root).as_posix(): (p.stat().st_mtime_ns, hashlib.sha256(p.read_bytes()).hexdigest())
            for p in root.rglob("*") if p.is_file()}


def test_inline_semantics_and_plain_compatibility():
    segments, plain, notes = normalize_latex_inline(
        r"第~\ref{chap:intro}~章 \autoref{fig:a} \cref{tab:b} \eqref{eq:c} "
        r"\textbf{Bold\&} \textit{Italic\_} \emph{Emphasis} \texttt{code\#} "
        r"\cite[see][p. 2]{ alpha,beta, } \todo{test\%} \pendingdata{later} "
        r"35.15\,\% \(12\,\upmu\mathrm{W}\) \$literal --- end"
    )
    assert notes == []
    assert "第 #chap:intro 章" in plain
    assert "#fig:a #tab:b (eq:c)" in plain
    assert "[alpha, beta]" in plain and "35.15%" in plain
    assert "[TODO: test%]" in plain and "[PENDING: later]" in plain
    assert "12 μW" in plain and "$literal — end" in plain
    for kind, value in (("bold", "Bold&"), ("italic", "Italic_"), ("italic", "Emphasis"),
                        ("code", "code#"), ("todo", "test%"), ("todo", "later")):
        assert {"type": kind, "value": value} in segments
    for kind, value in (("ref", "chap:intro"), ("ref", "fig:a"), ("ref", "tab:b"),
                        ("eqref", "eq:c"), ("cite", "alpha, beta")):
        assert {"type": kind, "value": value, "target": value} in segments
    assert {"type": "math", "value": r"12\,\mu\mathrm{W}"} in segments
    nested, nested_plain, _ = normalize_latex_inline(r"\textbf{value $x_{i}$ and \ref{eq:a}}")
    assert {"type": "math", "value": "x_{i}"} in nested
    assert any(segment["type"] == "ref" for segment in nested)
    assert "x_{i}" in nested_plain


@pytest.mark.parametrize("macro", ["cite", "citep", "citet", "parencite", "textcite", "supercite"])
def test_all_citation_macros(macro):
    segments, plain, _ = normalize_latex_inline("\\" + macro + "[see]{ a, b,, }")
    assert segments == [{"type": "cite", "value": "a, b", "target": "a, b"}]
    assert plain == "[a, b]"


def test_reader_blocks_and_bibliography(thesis):
    before = _tree(thesis.tex_root)
    snap = parse_thesis(thesis, AssetManager(thesis))
    equations = snap["equations"]
    assert [eq["env"] for eq in equations] == ["equation", "equation*", "align", r"\[", "equation"]
    assert [eq["number"] for eq in equations] == ["1-1", None, "1-2", None, "2-1"]
    assert [eq["numbered"] for eq in equations] == [True, False, True, False, True]
    assert equations[0]["labels"] == ["eq:first"]
    assert equations[2]["labels"] == ["eq:align"]
    assert equations[0]["line"] == CHAPTER[:CHAPTER.index(r"\begin{equation}")].count("\n") + 1
    assert equations[0]["end_line"] == 6
    assert r"\mu" in equations[0]["latex"] and r"\upmu" not in equations[0]["latex"]
    assert equations[2]["latex"].startswith("\\begin{aligned}\n")
    assert all(r"\label" not in eq["latex"] and r"\notag" not in eq["latex"] for eq in equations)
    assert len({eq["id"] for eq in equations}) == len(equations)
    assert snap["summary"]["equation_count"] == 3
    eq_labels = {label["label"]: label for label in snap["labels_defined"] if label["kind"] == "equation"}
    assert eq_labels["eq:first"]["number"] == equations[0]["number"]
    assert eq_labels["eq:first"]["line"] == 5
    assert eq_labels["eq:align"]["number"] == equations[2]["number"]
    assert eq_labels["eq:second"]["number"] == equations[-1]["number"]
    lists = snap["lists"]
    assert [block["ordered"] for block in lists] == [False, True]
    assert [len(block["items"]) for block in lists] == [3, 2]
    assert lists[0]["line"] == 15 and lists[0]["end_line"] == 21
    assert lists[0]["items"][0]["line"] == 16
    assert lists[0]["items"][2]["line"] == 19
    assert any(seg["type"] == "math" for seg in lists[0]["items"][0]["segments"])
    assert any(seg["type"] == "ref" for seg in lists[0]["items"][1]["segments"])
    paragraphs = snap["paragraphs"]
    prose = " ".join(p["text"] for p in paragraphs)
    assert all(token not in prose for token in ("UNIQUE_", "FirstItem", "SecondItem", "NestedItem", "OrderedOne", "OrderedTwo"))
    assert any(p["text"] == "Between equations." for p in paragraphs)
    assert any(p["text"] == "Before the list." for p in paragraphs)
    after = next(p for p in paragraphs if p["text"].startswith("After all blocks"))
    assert after["line"] == 29 and "35.15%" in after["text"]
    assert all(token not in prose for token in ("begingroup", "endgroup", "tolerance", "emergencystretch", "relax"))
    assert all(p["segments"] and p["line"] <= p["end_line"] for p in paragraphs)
    assert any(h["level"] == "paragraph" and h["title"] == "Details" for h in snap["outline"])
    assert snap["bib_map"]["alpha"] == {"key": "alpha", "type": "article", "title": "A Structured Reader",
                                         "author": "Doe, Jane", "year": 2024, "venue": "Journal A",
                                         "cite_number": 1}
    assert snap["bib_map"]["beta"]["cite_number"] is None
    assert [snap["bib_map"][key]["venue"] for key in ("beta", "gamma", "delta", "epsilon", "zeta")] == [
        "Proceedings B", "Publisher C", "School D", "Institute E", ""]
    assert snap["bib_map"]["beta"]["year"] is None
    assert any("FirstItem" in sentence["text"] for sentence in snap["prose_sentences"])
    payload = build_reader_payload(snap)
    assert payload["paragraphs"][0]["segments"] == paragraphs[0]["segments"]
    assert payload["pdf"] == {"available": False, "filename": None, "size_bytes": 0, "mtime_ns": 0,
                              "page_count": None, "synctex_available": False}
    assert _tree(thesis.tex_root) == before


def _cite_numbers(snap):
    return {key: entry["cite_number"] for key, entry in snap["bib_map"].items()}


def test_cite_numbers_from_biblatex_bbl(thesis):
    (thesis.tex_root / "contents/ch02_results.tex").write_text(
        "\\chapter{Results}\nShort text \\cite{zeta, gamma}.\n", encoding="utf-8")
    thesis.main_tex_path.with_suffix(".bbl").write_text(r"""% $ biblatex bbl format version 3.3 $
\refsection{0}
  \datalist[entry]{none/global//global/global/global}
    \entry{gamma}{book}{}{}
      \field{title}{Book}
    \endentry
    \entry{alpha}{article}{}{}
      \name{author}{1}{}{%
        {{hash=x}{family={Doe}}}%
      }
    \endentry
    \entry{epsilon}{report}{}{}
    \endentry
  \enddatalist
  \datalist[entry]{nyt/global//global/global/global}
    \entry{epsilon}{report}{}{}
    \endentry
  \enddatalist
\endrefsection
\endinput
""", encoding="utf-8")
    snap = parse_thesis(thesis, AssetManager(thesis))
    numbers = _cite_numbers(snap)
    assert numbers["gamma"] == 1 and numbers["alpha"] == 2 and numbers["epsilon"] == 3
    # zeta is cited but absent from the .bbl: it continues after the compiled list.
    assert numbers["zeta"] == 4
    assert numbers["beta"] is None and numbers["delta"] is None
    assert build_reader_payload(snap)["bib_map"]["gamma"]["cite_number"] == 1


def test_cite_numbers_from_bibtex_bbl(thesis):
    thesis.main_tex_path.with_suffix(".bbl").write_text(r"""\begin{thebibliography}{10}
\bibitem[Delta(2020)]{delta}
D. Thesis.
\bibitem{beta}
B. Conference.
% \bibitem{gamma}
\bibitem[{Alpha et~al.(2024)}]{alpha}
J. Doe.
\end{thebibliography}
""", encoding="utf-8")
    numbers = _cite_numbers(parse_thesis(thesis, AssetManager(thesis)))
    assert (numbers["delta"], numbers["beta"], numbers["alpha"]) == (1, 2, 3)
    assert numbers["gamma"] is None


def test_cite_numbers_fallback_without_bbl(thesis):
    (thesis.tex_root / "contents/ch02_results.tex").write_text(
        "\\chapter{Results}\nText \\cite{delta,alpha, beta} and \\cite{delta}.\n", encoding="utf-8")
    numbers = _cite_numbers(parse_thesis(thesis, AssetManager(thesis)))
    assert (numbers["alpha"], numbers["delta"], numbers["beta"]) == (1, 2, 3)
    assert numbers["gamma"] is None and numbers["zeta"] is None


@pytest.mark.parametrize("env", ["equation", "equation*", "align", "align*", "gather", "gather*",
                                  "multline", "multline*", "eqnarray", "eqnarray*"])
def test_display_variants_and_same_line_boundaries(thesis, env):
    thesis.main_tex_path.write_text(
        "\\begin{document}\n\\chapter{Only}\nLeft.\\begin{" + env + "}a=1\\\\b=2\\label{eq:a}\\end{" + env + "}Right.\n"
        r"\begin{equation} c=3 \end{equation}" + "\n\\end{document}", encoding="utf-8")
    snap = parse_thesis(thesis, AssetManager(thesis))
    first, second = snap["equations"]
    assert first["numbered"] == (not env.endswith("*"))
    assert first["number"] == (None if env.endswith("*") else "1-1")
    count = 0 if env.endswith("*") else (2 if env in ("align", "gather", "eqnarray") else 1)
    assert second["number"] == f"1-{count + 1}"
    if env.startswith(("gather", "multline")):
        assert first["latex"].startswith("\\begin{gathered}\n")
    assert [p["text"] for p in snap["paragraphs"]] == ["Left.", "Right."]
    assert first["line"] == 3 and first["end_line"] == 3


def test_notag_unscoped_and_literal_environments(thesis):
    thesis.main_tex_path.write_text(r"""\begin{document}
\chapter*{Unnumbered}
\begin{verbatim}
\begin{equation} FAKE = 1 \end{equation}
\begin{itemize}\item FakeItem\end{itemize}
\end{verbatim}
Left.\[bare = 1\]Right.
\begin{equation}hidden=0\nonumber\end{equation}
\begin{equation}real=1\end{equation}
\begin{align}a=1\notag\\b=2\nonumber\end{align}
\end{document}
""", encoding="utf-8")
    snap = parse_thesis(thesis, AssetManager(thesis))
    assert [eq["number"] for eq in snap["equations"]] == [None, None, "1", None]
    assert all(eq["chapter_num"] is None for eq in snap["equations"])
    assert snap["lists"] == []
    assert [p["text"] for p in snap["paragraphs"]] == ["Left.", "Right."]


def test_source_path_containment(thesis, tmp_path):
    root = thesis.tex_root
    outside = tmp_path / "outside.tex"
    outside.write_text("outside", encoding="utf-8")
    (root / "alias.tex").symlink_to(outside)
    (root / "linked").symlink_to(tmp_path, target_is_directory=True)
    (root / "cycle.tex").symlink_to(root / "cycle.tex")
    for rel in ("", "../outside.tex", "contents/../main.tex", str(root / "main.tex"),
                "alias.tex", "linked/outside.tex", "cycle.tex", "refs.bib", "missing.tex"):
        assert synctex.read_tex_source(thesis, rel) is None
    result = synctex.read_tex_source(thesis, "contents/ch01_intro.tex")
    assert result == {"file": "contents/ch01_intro.tex", "line_count": len(CHAPTER.splitlines()), "lines": CHAPTER.splitlines()}


BOX = "Page:2\nx:10.25\ny:20.5\nh:9\nv:21\nW:100\nH:12\n"


def _sync_mocks(monkeypatch, config, view=None, edit=None):
    calls = []
    monkeypatch.setattr(synctex.shutil, "which", lambda name: "/mock/synctex")

    def run(args, **kwargs):
        calls.append((args, kwargs))
        assert kwargs["timeout"] == 5 and kwargs["check"] is True
        if args[0] == "pdfinfo":
            return SimpleNamespace(stdout="Pages: 7\n")
        assert kwargs["cwd"] == config.tex_root
        if args[1] == "view":
            output = view(args) if callable(view) else view
        else:
            assert args[1] == "edit"
            output = edit(args) if callable(edit) else edit
        return SimpleNamespace(stdout=output or "SyncTeX result begin\nSyncTeX result end\n")

    monkeypatch.setattr(synctex.subprocess, "run", run)
    return calls


def test_pdf_metadata_cache_and_missing_tools(thesis, monkeypatch):
    assert not synctex.locate_compiled_pdf(thesis)["available"]
    content = _compiled(thesis)
    calls = _sync_mocks(monkeypatch, thesis)
    meta = synctex.locate_compiled_pdf(thesis)
    assert meta["available"] and meta["synctex_available"] and meta["page_count"] == 7
    assert meta["size_bytes"] == len(content) and meta["filename"] == "main.pdf"
    assert synctex.locate_compiled_pdf(thesis) == meta
    assert len(calls) == 1
    meta["pdf_path"].write_bytes(content + b"changed")
    assert synctex.locate_compiled_pdf(thesis)["size_bytes"] == len(content) + 7
    assert len(calls) == 2
    thesis.main_tex_path.with_suffix(".synctex.gz").unlink()
    thesis.main_tex_path.with_suffix(".synctex").write_text("sync")
    assert synctex.locate_compiled_pdf(thesis)["synctex_available"]
    sync = thesis.main_tex_path.with_suffix(".synctex")
    sync.unlink()
    outside = thesis.tex_root.parent / "outside.synctex"
    outside.write_text("outside")
    sync.symlink_to(outside)
    assert not synctex.locate_compiled_pdf(thesis)["synctex_available"]
    sync.unlink()
    sync.write_text("sync")
    thesis.main_tex_path.with_suffix(".synctex.gz").symlink_to(outside)
    assert not synctex.locate_compiled_pdf(thesis)["synctex_available"]

    def missing(*args, **kwargs):
        raise FileNotFoundError("pdfinfo missing")
    monkeypatch.setattr(synctex.subprocess, "run", missing)
    meta["pdf_path"].write_bytes(content + b"new size")
    assert synctex.locate_compiled_pdf(thesis)["page_count"] is None
    meta["pdf_path"].unlink()
    meta["pdf_path"].symlink_to(thesis.main_tex_path)
    assert not synctex.locate_compiled_pdf(thesis)["available"]


def test_forward_sync_retry_multiple_boxes_and_dedup(thesis, monkeypatch):
    _compiled(thesis)
    def output(args):
        if not args[3].startswith("8:2:./"):
            return "No result\n"
        return "SyncTeX result begin\n" + BOX + BOX + BOX.replace("Page:2", "Page:3") + "SyncTeX result end\n"
    calls = _sync_mocks(monkeypatch, thesis, view=output)
    before = _tree(thesis.tex_root)
    result = synctex.forward_sync(thesis, "contents/ch01_intro.tex", 8, 2)
    assert result == {"available": True, "page": 2, "boxes": [
        {"page": page, "x": 10.25, "y": 20.5, "h": 9.0, "v": 21.0, "width": 100.0, "height": 12.0}
        for page in (2, 3)]}
    view_calls = [args for args, kwargs in calls if args[0] != "pdfinfo"]
    assert len(view_calls) == 2
    assert view_calls[0][3] == f"8:2:{thesis.tex_root}/contents/ch01_intro.tex"
    assert view_calls[1][3] == "8:2:./contents/ch01_intro.tex"
    assert _tree(thesis.tex_root) == before


@pytest.mark.parametrize("outside", [False, True, "symlink", "traversal"])
def test_backward_sync_normalizes_and_filters(thesis, monkeypatch, outside):
    _compiled(thesis)
    raw = str(thesis.tex_root) + "/./contents/ch01_intro.tex"
    config = thesis
    if outside is True:
        raw = str(thesis.tex_root.parent / "outside.tex")
        Path(raw).write_text("outside")
    elif outside == "symlink":
        (thesis.tex_root / "alias.tex").symlink_to(thesis.tex_root / "contents/ch01_intro.tex")
        raw = str(thesis.tex_root / "alias.tex")
    elif outside == "traversal":
        raw = str(thesis.tex_root / "contents/../main.tex")
    output = f"SyncTeX result begin\nInput:{raw}\nLine:8\nColumn:2\nSyncTeX result end\n"
    calls = _sync_mocks(monkeypatch, config, edit=output)
    before = _tree(config.tex_root)
    result = synctex.backward_sync(config, 2, 10.25, 20.5)
    expected = {"file": None, "line": None, "column": None} if outside else {
        "file": "contents/ch01_intro.tex", "line": 8, "column": 2}
    assert result == {"available": True, **expected}
    assert calls[-1][0][-1] == f"2:10.25:20.50:{config.main_tex_path.with_suffix('.pdf')}"
    assert _tree(config.tex_root) == before


def test_sync_unavailable_validation_and_command_failure(thesis, monkeypatch):
    assert not synctex.forward_sync(thesis, "main.tex", 1)["available"]
    assert not synctex.backward_sync(thesis, 1, 0, 0)["available"]
    for args in (("main.tex", 0, 1), ("main.tex", 1, 0)):
        with pytest.raises(ValueError):
            synctex.forward_sync(thesis, *args)
    with pytest.raises(PermissionError):
        synctex.forward_sync(thesis, "../outside.tex", 1)
    with pytest.raises(FileNotFoundError):
        synctex.forward_sync(thesis, "missing.tex", 1)
    for page, x, y in ((0, 0, 0), (1, float("nan"), 0), (1, 0, float("inf"))):
        with pytest.raises(ValueError):
            synctex.backward_sync(thesis, page, x, y)
    _compiled(thesis)
    _sync_mocks(monkeypatch, thesis)
    assert synctex.forward_sync(thesis, "main.tex", 1) == {"available": True, "page": None, "boxes": []}
    assert synctex.backward_sync(thesis, 1, 0, 0) == {"available": True, "file": None, "line": None, "column": None}
    def timeout(*args, **kwargs):
        raise subprocess.TimeoutExpired("synctex", 5)
    monkeypatch.setattr(synctex.subprocess, "run", timeout)
    with pytest.raises(RuntimeError, match="SyncTeX lookup failed") as failure:
        synctex.forward_sync(thesis, "main.tex", 1)
    assert isinstance(failure.value.__cause__, subprocess.TimeoutExpired)


def test_workspace_pdf_and_sync_changes_invalidate_fingerprint(thesis, monkeypatch):
    _sync_mocks(monkeypatch, thesis)
    workspace = ThesisWorkspace(thesis, watch=False)
    try:
        initial = workspace._collect_fingerprint()
        assert not workspace.get_reader()["pdf"]["available"]
        _compiled(thesis)
        assert workspace._collect_fingerprint() != initial
        assert workspace.refresh_snapshot()
        fingerprint = workspace._collect_fingerprint()
        thesis.main_tex_path.with_suffix(".synctex.gz").write_bytes(b"new sync")
        assert workspace._collect_fingerprint() != fingerprint
        pdf = workspace.get_reader()["pdf"]
        assert pdf["available"] and pdf["synctex_available"] and "pdf_path" not in pdf
    finally:
        workspace.close()


def test_reader_http_read_only_ranges_and_sync(thesis, monkeypatch):
    content = _compiled(thesis)
    _sync_mocks(monkeypatch, thesis, view="SyncTeX result begin\n" + BOX + "SyncTeX result end\n",
                edit=f"SyncTeX result begin\nInput:{thesis.tex_root}/./contents/ch01_intro.tex\nLine:8\nColumn:2\nSyncTeX result end\n")
    server = ThesisLensServer(thesis, port=0, watch=False)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    outside = thesis.tex_root.parent / "outside.tex"
    outside.write_text("outside", encoding="utf-8")
    (thesis.tex_root / "escape.tex").symlink_to(outside)
    before = _tree(thesis.tex_root)
    base = f"http://127.0.0.1:{server.bound_port}"
    def request(path, method="GET", headers=None):
        req = urllib.request.Request(base + path, method=method, headers=headers or {})
        try:
            response = urllib.request.urlopen(req, timeout=5)
        except urllib.error.HTTPError as exc:
            response = exc
        with response:
            return response.status, response.headers, response.read()
    try:
        status, _, data = request("/api/reader")
        reader = json.loads(data)
        assert status == 200 and reader["equations"] and reader["lists"] and reader["bib_map"]
        assert reader["paragraphs"][0]["segments"] and reader["pdf"]["page_count"] == 7
        assert "pdf_path" not in reader["pdf"]
        status, _, data = request("/api/reader/source?file=contents/ch01_intro.tex")
        assert status == 200 and json.loads(data)["lines"] == CHAPTER.splitlines()
        for path, code in (("/source", 400), ("/source?file=../secret.tex", 403),
                           ("/source?file=%2Fetc%2Fpasswd", 403), ("/source?file=escape.tex", 403),
                           ("/source?file=missing.tex", 404)):
            assert request("/api/reader" + path)[0] == code
        assert request("/api/source?file=main.tex")[0] == 200
        status, headers, data = request("/api/reader/pdf")
        assert status == 200 and data == content and headers["Accept-Ranges"] == "bytes"
        assert headers["Content-Type"] == "application/pdf"
        assert request("/api/pdf")[2] == content
        etag = headers["ETag"]
        for range_value, expected in (("bytes=0-15", content[:16]), ("bytes=-8", content[-8:]),
                                      ("bytes=16-", content[16:]), ("bytes=0-999999", content)):
            status, headers, data = request("/api/reader/pdf", headers={"Range": range_value})
            assert status == 206 and data == expected
            assert headers["Content-Range"].endswith(f"/{len(content)}")
        status, headers, data = request("/api/reader/pdf", headers={"Range": "bytes=0-15"})
        assert headers["Content-Range"] == f"bytes 0-15/{len(content)}"
        status, headers, data = request("/api/reader/pdf", method="HEAD", headers={"Range": "bytes=0-15"})
        assert status == 206 and data == b"" and headers["Content-Length"] == "16"
        assert request("/api/reader/pdf", headers={"If-None-Match": etag})[0] == 304
        assert request("/api/reader/pdf", headers={"If-None-Match": "W/" + etag})[0] == 304
        for bad in ("bytes=99-2", "bytes=999999-", "bytes=-0", "bytes=abc-def", "bytes=0-1,4-5", "bytes=-"):
            status, headers, _ = request("/api/reader/pdf", headers={"Range": bad})
            assert status == 416 and headers["Content-Range"] == f"bytes */{len(content)}"
        for suffix in ("/source?file=main.tex", "/pdf", "/synctex/forward?file=main.tex&line=1",
                       "/synctex/backward?page=2&x=1&y=2"):
            for method in ("POST", "PUT", "PATCH", "DELETE"):
                assert request("/api/reader" + suffix, method=method)[0] == 405
        for suffix in ("forward", "forward?file=main.tex&line=0", "forward?file=main.tex&line=x",
                       "forward?file=main.tex&line=1&col=0", "backward?page=0&x=1&y=2",
                       "backward?page=1&x=nan&y=2", "backward?page=1&x=2&y=inf", "backward"):
            assert request("/api/reader/synctex/" + suffix)[0] == 400
        assert request("/api/reader/synctex/forward?file=../secret.tex&line=1")[0] == 403
        assert request("/api/reader/synctex/forward?file=missing.tex&line=1")[0] == 404
        status, _, data = request("/api/reader/synctex/forward?file=main.tex&line=1")
        assert status == 200 and json.loads(data)["boxes"][0]["page"] == 2
        assert request("/api/synctex/forward?file=escape.tex&line=1")[0] == 403
        status, _, data = request("/api/reader/synctex/backward?page=2&x=10.25&y=20.5")
        assert status == 200 and json.loads(data)["file"] == "contents/ch01_intro.tex"
        assert request("/api/reader/source?file=main.tex", method="HEAD")[2] == b""
        assert _tree(thesis.tex_root) == before
        thesis.main_tex_path.with_suffix(".pdf").unlink()
        assert request("/api/reader/pdf")[0] == 404
    finally:
        server.close()
        thread.join(timeout=5)


def test_siunitx_and_percent_math_segments() -> None:
    sample = r"$\SI{1}{\giga\ohm}$ $\SI{0.1}{\milli\ohm}$ $\SI{1}{\milli\siemens}$ $\SI{32}{\giga\byte}$ $\ee^{-6} = \SI{0.248}{\percent} < \SI{1}{\percent}$"
    segs, plain, _ = normalize_latex_inline(sample)
    math_vals = [s["value"] for s in segs if s["type"] == "math"]
    assert any("GΩ" in v for v in math_vals)
    assert any("mΩ" in v for v in math_vals)
    assert any("mS" in v for v in math_vals)
    assert any("GB" in v for v in math_vals)
    assert any(r"0.248\%" in v and r"1\%" in v for v in math_vals)
    assert "0.248%" in plain


def test_table_unit_list_trailing_notes_and_line_offset() -> None:
    raw = r"""\begin{table}
\begin{tabular}{ll}
Parameter & Range \\
\midrule
Operating\allowbreak voltage & \SIlist{1;2}{\volt} \\
\end{tabular}
\parbox[t]{\linewidth}{Rated at \SI{25}{\celsius}.}
\end{table}"""
    table = parse_latex_table(raw)
    row = table["body_rows"][0]
    assert [cell["plain"] for cell in row] == ["Operating voltage", "1 V、2 V"]
    assert row[1]["line_offset"] == 4
    assert table["notes"][0]["segments"] == [{"type": "text", "value": "Rated at 25 °C."}]
