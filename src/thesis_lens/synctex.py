"""Read-only compiled PDF discovery, source access and SyncTeX CLI bridge."""

from __future__ import annotations

import math
import re
import shutil
import subprocess
from functools import lru_cache
from pathlib import Path
from typing import Any, Dict, Optional

from .config import ThesisConfig


def _is_contained_path(root: Path, path: Path) -> bool:
    """Accept canonical descendants only, including paths that do not exist yet."""
    if root not in path.parents or ".." in path.parts:
        return False
    try:
        return path.resolve() == path
    except (OSError, RuntimeError):
        return False


def _allowed_regular_file(config: ThesisConfig, path: Path) -> bool:
    return _is_contained_path(config.tex_root.resolve(), path) and path.is_file()


@lru_cache(maxsize=64)
def _page_count(path: str, mtime_ns: int, size: int) -> Optional[int]:
    # The stat fields intentionally participate in the cache key.
    try:
        result = subprocess.run(["pdfinfo", path], capture_output=True, text=True,
                                timeout=5, check=True)
    except (FileNotFoundError, subprocess.CalledProcessError, subprocess.TimeoutExpired):
        return None
    match = re.search(r"^Pages:\s*(\d+)", result.stdout, re.M)
    return int(match.group(1)) if match else None


def locate_compiled_pdf(config: ThesisConfig) -> Dict[str, Any]:
    main = config.tex_root.resolve() / config.main_tex
    pdf = main.with_suffix(".pdf")
    if not _allowed_regular_file(config, pdf):
        return {"available": False, "filename": None, "size_bytes": 0, "mtime_ns": 0,
                "page_count": None, "synctex_available": False, "pdf_path": None}
    stat = pdf.stat()
    # Match the CLI's preference for the compressed sidecar.
    sync = main.with_suffix(".synctex.gz")
    if not sync.is_symlink() and not sync.exists():
        sync = main.with_suffix(".synctex")
    return {"available": True, "filename": pdf.name, "size_bytes": stat.st_size,
            "mtime_ns": stat.st_mtime_ns,
            "page_count": _page_count(str(pdf), stat.st_mtime_ns, stat.st_size),
            "synctex_available": _allowed_regular_file(config, sync), "pdf_path": pdf}


def tex_source_path(config: ThesisConfig, rel_file: str) -> Path:
    """Validate source identity; distinguish forbidden paths from missing files."""
    if not rel_file:
        raise ValueError("Source file is required")
    relative = Path(rel_file)
    if relative.is_absolute() or ".." in relative.parts or "\x00" in rel_file:
        raise PermissionError("Forbidden source path")
    root = config.tex_root.resolve()
    candidate = root / relative
    if candidate.suffix.lower() != ".tex" or not _is_contained_path(root, candidate):
        raise PermissionError("Forbidden source path")
    return candidate


def read_tex_source(config: ThesisConfig, rel_file: str) -> Optional[Dict[str, Any]]:
    try:
        candidate = tex_source_path(config, rel_file)
    except (ValueError, PermissionError):
        return None
    if not candidate.is_file():
        return None
    lines = candidate.read_text(encoding="utf-8").splitlines()
    return {"file": rel_file, "line_count": len(lines), "lines": lines}


def _synctex_binary() -> Optional[str]:
    return shutil.which("synctex")


def _run(args: list[str], cwd: Path) -> str:
    try:
        result = subprocess.run(args, cwd=cwd, capture_output=True, text=True,
                                timeout=5, check=True)
    except (OSError, subprocess.CalledProcessError, subprocess.TimeoutExpired) as exc:
        raise RuntimeError("SyncTeX lookup failed") from exc
    return result.stdout


def _result_records(output: str) -> list[Dict[str, str]]:
    records = []
    for block in re.findall(r"SyncTeX result begin\s*(.*?)SyncTeX result end", output, re.S):
        record: Dict[str, str] = {}
        for line in block.splitlines():
            key, separator, value = line.partition(":")
            if not separator:
                continue
            key, value = key.strip(), value.strip()
            # A single result block can contain several boxes or source hits.
            if key in record:
                records.append(record)
                record = {}
            record[key] = value
        if record:
            records.append(record)
    return records


def forward_sync(config: ThesisConfig, rel_file: str, line: int, col: int = 1) -> Dict[str, Any]:
    candidate = tex_source_path(config, rel_file)
    if not candidate.is_file():
        raise FileNotFoundError("Source file not found")
    if line < 1 or col < 1:
        raise ValueError("Line and column must be positive")
    meta = locate_compiled_pdf(config)
    binary = _synctex_binary()
    if not meta["synctex_available"] or binary is None:
        return {"available": False, "page": None, "boxes": []}
    args = [binary, "view", "-i", f"{line}:{col}:{candidate}", "-o", str(meta["pdf_path"])]
    output = _run(args, config.tex_root)
    if not re.search(r"^Page:", output, re.M):
        args = args[:3] + [f"{line}:{col}:./{Path(rel_file).as_posix()}"] + args[4:]
        output = _run(args, config.tex_root)
    boxes = []
    seen = set()
    for record in _result_records(output):
        if "Page" not in record:
            continue
        box = {"page": int(record["Page"]), **{
            field: float(record[key]) for field, key in
            (("x", "x"), ("y", "y"), ("h", "h"), ("v", "v"), ("width", "W"), ("height", "H"))
        }}
        if box["page"] < 1 or not all(math.isfinite(value) for value in box.values()):
            raise ValueError("Invalid SyncTeX box")
        identity = tuple(box.values())
        if identity not in seen:
            seen.add(identity)
            boxes.append(box)
    return {"available": True, "page": boxes[0]["page"] if boxes else None, "boxes": boxes}


def backward_sync(config: ThesisConfig, page: int, x: float, y: float) -> Dict[str, Any]:
    if page < 1 or not math.isfinite(x) or not math.isfinite(y):
        raise ValueError("Invalid PDF position")
    empty = {"file": None, "line": None, "column": None}
    meta = locate_compiled_pdf(config)
    binary = _synctex_binary()
    if not meta["synctex_available"] or binary is None:
        return {"available": False, **empty}
    output = _run([binary, "edit", "-o", f"{page}:{x:.2f}:{y:.2f}:{meta['pdf_path']}"], config.tex_root)
    for record in _result_records(output):
        if "Input" not in record:
            continue
        raw = Path(record["Input"])
        requested = raw if raw.is_absolute() else config.tex_root.resolve() / raw
        try:
            # Reject links before resolving dot components returned by SyncTeX.
            rel = requested.relative_to(config.tex_root.resolve()).as_posix()
            candidate = tex_source_path(config, rel)
            rel = candidate.resolve().relative_to(config.tex_root.resolve()).as_posix()
        except (ValueError, PermissionError):
            return {"available": True, **empty}
        if not candidate.is_file():
            return {"available": True, **empty}
        line = int(record["Line"]) if "Line" in record else None
        column = int(record["Column"]) if "Column" in record else None
        return {"available": True, "file": rel, "line": line, "column": column}
    return {"available": True, **empty}
