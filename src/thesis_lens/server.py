"""Strictly read-only local HTTP + SSE workbench server for thesis-lens."""

from __future__ import annotations

import hashlib
import json
import math
import mimetypes
import os
import queue
import re
import threading
import time
from datetime import datetime, timezone
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import parse_qs, urlparse

from . import __version__
from .analytics import compute_analytics, compute_citation_analytics, query_kwic
from .checks import run_external_checks
from .config import ThesisConfig
from .git_history import compute_git_evolution
from .graph import compute_reference_graph
from .mcp_server import (
    MCP_PROTOCOL_VERSION,
    TOOL_DEFINITIONS,
    ThesisLensMCP,
    get_grouped_tools,
    locate_skill_file,
)
from .overlay import (
    OverlayStore,
    infer_file_role,
    resolve_display_title,
    resolve_figure_tags,
    resolve_todo_override,
    summarize_reviews,
)
from .parser import parse_thesis, search_thesis_numbers_and_text
from .pdf_assets import AssetManager
from .synctex import backward_sync, forward_sync, locate_compiled_pdf, read_tex_source, tex_source_path


def locate_web_dist() -> Optional[Path]:
    """Locate built SPA assets under web/dist relative to package or repository root."""
    pkg_dir = Path(__file__).resolve().parent
    candidates = [
        pkg_dir.parent.parent / "web" / "dist",
        pkg_dir / "web_dist",
        Path.cwd() / "web" / "dist",
    ]
    for cand in candidates:
        if (cand / "index.html").is_file():
            return cand.resolve()
    return None


def build_reader_payload(snap: Dict[str, Any]) -> Dict[str, Any]:
    """Assemble the chapter reader view from an existing snapshot (no file access)."""
    chapters = [
        {
            "id": c["id"],
            "number": c["number"],
            "title": c["title"],
            "file": c["file"],
            "zone": c["zone"],
            "char_count": c["char_count"],
        }
        for c in snap.get("chapters", [])
    ]
    paragraphs = [
        {
            "file": p["file"],
            "line": p["line"],
            "end_line": p.get("end_line", p["line"]),
            "chapter_id": p["chapter_id"],
            "char_count": p["char_count"],
            "text": p["text"],
            "segments": p.get("segments", []),
        }
        for p in snap.get("paragraphs", [])
    ]
    return {"chapters": chapters, "outline": list(snap.get("outline", [])), "paragraphs": paragraphs,
            "equations": list(snap.get("equations", [])), "lists": list(snap.get("lists", [])),
            "bib_map": dict(snap.get("bib_map", {})),
            "pdf": {"available": False, "filename": None, "size_bytes": 0, "mtime_ns": 0,
                    "page_count": None, "synctex_available": False}}


class ThesisWorkspace:
    """Thread-safe read-only workspace state with background file-change watcher & SSE fanout."""

    def __init__(self, config: ThesisConfig, watch: bool = True, poll_interval: float = 1.0):
        self.config = config
        self.asset_manager = AssetManager(config)
        self.overlay = OverlayStore(config.overlay_path)
        self._lock = threading.RLock()
        self._snapshot: Dict[str, Any] = {}
        self._checks_cache: Optional[List[Dict[str, Any]]] = None
        self._analytics_cache: Dict[str, Dict[str, Any]] = {}
        self._citations_cache: Optional[Dict[str, Any]] = None
        self._evolution_cache: Optional[Dict[str, Any]] = None
        self._graph_cache: Optional[Dict[str, Any]] = None
        self._ui_context: Dict[str, Any] = {}
        self._fingerprint: str = ""
        self._updated_at: str = ""
        self._revision: int = 0
        self._subscribers: List[queue.Queue[str]] = []
        self._sub_lock = threading.Lock()
        self._stop_event = threading.Event()
        self._watch = watch
        self._poll_interval = poll_interval
        self._watcher_thread: Optional[threading.Thread] = None
        self.mcp = ThesisLensMCP(self)

        self.refresh_snapshot(force=True)
        if self._watch:
            self._watcher_thread = threading.Thread(
                target=self._watch_loop, name="thesis-lens-watcher", daemon=True
            )
            self._watcher_thread.start()

    def _collect_fingerprint(self) -> str:
        """Compute lightweight read-only mtime/size fingerprint across watched dirs."""
        entries: List[str] = []

        def _scan_dir(root: Path, exts: Tuple[str, ...]) -> None:
            if not root.is_dir():
                return
            for dirpath, dirs, filenames in os.walk(root):
                dirs[:] = sorted(d for d in dirs if not d.startswith(".") and d != "__pycache__")
                for fname in sorted(filenames):
                    if exts and not fname.lower().endswith(exts):
                        continue
                    p = Path(dirpath) / fname
                    try:
                        st = p.stat()
                        entries.append(f"{p}:{st.st_mtime_ns}:{st.st_size}")
                    except OSError:
                        continue

        _scan_dir(self.config.tex_root, (".tex", ".bib", ".bbl", ".pdf", ".synctex.gz", ".synctex", ".png", ".jpg", ".jpeg", ".svg", ".eps"))
        for src_dir in self.config.figure_source_dirs:
            _scan_dir(src_dir, (".py", ".svg", ".m", ".r", ".tikz", ".drawio"))
        if self.config.config_path and self.config.config_path.is_file():
            try:
                st = self.config.config_path.stat()
                entries.append(f"{self.config.config_path}:{st.st_mtime_ns}:{st.st_size}")
            except OSError:
                pass
        return hashlib.sha1("\n".join(entries).encode("utf-8")).hexdigest()

    def refresh_snapshot(self, force: bool = False) -> bool:
        fp = self._collect_fingerprint()
        with self._lock:
            if not force and fp == self._fingerprint and self._snapshot:
                return False
            snap = parse_thesis(self.config, self.asset_manager)
            self._snapshot = snap
            self._fingerprint = fp
            self._revision += 1
            self._updated_at = datetime.now(timezone.utc).isoformat()
            self._checks_cache = None
            self._analytics_cache = {}
            self._citations_cache = None
            self._evolution_cache = None
            self._graph_cache = None
            return True

    def get_snapshot(self) -> Dict[str, Any]:
        with self._lock:
            return self._snapshot

    def get_meta(self) -> Dict[str, Any]:
        with self._lock:
            return {
                "revision": self._revision,
                "updated_at": self._updated_at,
                "fingerprint": self._fingerprint,
            }

    def get_checks(self, refresh: bool = False) -> List[Dict[str, Any]]:
        with self._lock:
            if not refresh and self._checks_cache is not None:
                return self._checks_cache
        results = run_external_checks(self.config)
        with self._lock:
            self._checks_cache = results
        return results

    def get_analytics(self, scope: str = "all") -> Dict[str, Any]:
        curation = self.overlay.get_curation()
        with self._lock:
            cached = self._analytics_cache.get(scope)
            if cached is not None:
                return cached
            snap = self._snapshot
        result = compute_analytics(snap, self.config, scope=scope, curation=curation)
        with self._lock:
            self._analytics_cache[scope] = result
        return result

    def get_reader(self) -> Dict[str, Any]:
        """Read-only chapter reader payload: heading outline plus cleaned prose paragraphs."""
        snap = self.get_snapshot()
        payload = build_reader_payload(snap)
        payload["pdf"] = {key: value for key, value in locate_compiled_pdf(self.config).items()
                          if key != "pdf_path"}
        return payload

    def get_kwic(self, word: str, scope: str = "all") -> Dict[str, Any]:
        snap = self.get_snapshot()
        return query_kwic(snap, word=word, scope=scope)

    def get_citations(self) -> Dict[str, Any]:
        with self._lock:
            if self._citations_cache is not None:
                return self._citations_cache
            snap = self._snapshot
        result = compute_citation_analytics(snap)
        with self._lock:
            self._citations_cache = result
        return result

    def get_evolution(self) -> Dict[str, Any]:
        with self._lock:
            if self._evolution_cache is not None:
                return self._evolution_cache
            summary = self._snapshot.get("summary")
        result = compute_git_evolution(self.config, current_summary=summary)
        with self._lock:
            self._evolution_cache = result
        return result

    def get_graph(self) -> Dict[str, Any]:
        with self._lock:
            if self._graph_cache is not None:
                return self._graph_cache
            snap = self._snapshot
        result = compute_reference_graph(snap)
        curation = self.overlay.get_curation()
        for ch in result.get("chapters", []):
            ch["display_title"] = resolve_display_title(ch["file"], ch["title"], curation)
        with self._lock:
            self._graph_cache = result
        return result

    def get_overview_payload(self) -> Dict[str, Any]:
        snap = self.get_snapshot()
        meta = self.get_meta()
        ov_data = self.overlay.get()
        curation = ov_data["curation"]
        reviews = ov_data["reviews"]

        enriched_chapters: List[Dict[str, Any]] = []
        for ch in snap["chapters"]:
            role = infer_file_role(ch["file"], ch["zone"], ch["is_numbered"], curation)
            display_title = resolve_display_title(ch["file"], ch["title"], curation)
            enriched_chapters.append({**ch, "role": role, "display_title": display_title})

        enriched_todos: List[Dict[str, Any]] = []
        for td in snap["todos"]:
            override = resolve_todo_override(td, curation)
            enriched_todos.append(
                {
                    **td,
                    "override_title": override.get("title") if override else None,
                    "priority": override.get("priority") if override else None,
                }
            )

        return {
            "project": snap["project"],
            "summary": snap["summary"],
            "chapters": enriched_chapters,
            "todos": enriched_todos,
            "bib_summary": {
                "entry_count": snap["bib"]["entry_count"],
                "cited_count": snap["bib"]["cited_count"],
                "uncited_count": len(snap["bib"]["uncited_keys"]),
                "missing_count": len(snap["bib"]["missing_keys"]),
                "missing_keys": snap["bib"]["missing_keys"],
            },
            "external_checks_configured": len(self.config.external_checks),
            "curation": curation,
            "review_summary": summarize_reviews(reviews),
            "overlay_updated_at": ov_data["updated_at"],
            **meta,
        }

    def get_figures_payload(self) -> Dict[str, Any]:
        snap = self.get_snapshot()
        ov_data = self.overlay.get()
        curation = ov_data["curation"]
        reviews = ov_data["reviews"]
        open_revs_by_key: Dict[str, int] = {}
        all_revs_by_key: Dict[str, int] = {}
        for r in reviews:
            if r.get("target_type") == "figure":
                tid = str(r.get("target_id", ""))
                all_revs_by_key[tid] = all_revs_by_key.get(tid, 0) + 1
                if r.get("status") == "open":
                    open_revs_by_key[tid] = open_revs_by_key.get(tid, 0) + 1

        enriched_figs: List[Dict[str, Any]] = []
        for fig in snap["figures"]:
            keys = {fig["id"], fig["label"], fig["number"], *fig.get("labels", [])}
            keys.discard("")
            tags = resolve_figure_tags(fig, curation)
            enriched_figs.append(
                {
                    **fig,
                    "tags": tags,
                    "review_count": sum(all_revs_by_key.get(k, 0) for k in keys),
                    "open_review_count": sum(open_revs_by_key.get(k, 0) for k in keys),
                }
            )

        return {
            "figures": enriched_figs,
            "orphan_figures": snap["orphan_figures"],
            "compare_presets": curation.get("compare_presets", []),
            "chapters": [
                {
                    "id": c["id"],
                    "number": c["number"],
                    "title": resolve_display_title(c["file"], c["title"], curation),
                }
                for c in snap["chapters"]
                if c["figure_count"] > 0
            ],
            **self.get_meta(),
        }

    def get_tables_payload(self) -> Dict[str, Any]:
        snap = self.get_snapshot()
        ov_data = self.overlay.get()
        curation = ov_data["curation"]
        reviews = ov_data["reviews"]
        open_revs_by_key: Dict[str, int] = {}
        all_revs_by_key: Dict[str, int] = {}
        for r in reviews:
            if r.get("target_type") == "table":
                tid = str(r.get("target_id", ""))
                all_revs_by_key[tid] = all_revs_by_key.get(tid, 0) + 1
                if r.get("status") == "open":
                    open_revs_by_key[tid] = open_revs_by_key.get(tid, 0) + 1

        enriched_tabs: List[Dict[str, Any]] = []
        for tab in snap["tables"]:
            keys = {tab["id"], tab["label"], tab["number"], *tab.get("labels", [])}
            keys.discard("")
            enriched_tabs.append(
                {
                    **tab,
                    "review_count": sum(all_revs_by_key.get(k, 0) for k in keys),
                    "open_review_count": sum(open_revs_by_key.get(k, 0) for k in keys),
                }
            )

        return {
            "tables": enriched_tabs,
            "chapters": [
                {
                    "id": c["id"],
                    "number": c["number"],
                    "title": resolve_display_title(c["file"], c["title"], curation),
                }
                for c in snap["chapters"]
                if c["table_count"] > 0
            ],
            **self.get_meta(),
        }

    def get_reviews_payload(self) -> Dict[str, Any]:
        ov_data = self.overlay.get()
        reviews = ov_data["reviews"]
        return {
            "reviews": reviews,
            "summary": summarize_reviews(reviews),
            "curation": ov_data["curation"],
            "overlay_updated_at": ov_data["updated_at"],
            **self.get_meta(),
        }

    def _on_overlay_mutated(self) -> None:
        with self._lock:
            self._analytics_cache = {}
            self._graph_cache = None
            self._revision += 1
            self._updated_at = datetime.now(timezone.utc).isoformat()
        self.broadcast("overlay_updated", self.get_meta())

    def update_curation(self, patch: Dict[str, Any], replace: bool = False) -> Dict[str, Any]:
        updated = self.overlay.update_curation(patch, replace=replace)
        self._on_overlay_mutated()
        return updated

    def upsert_reviews(self, items: List[Dict[str, Any]]) -> Tuple[Dict[str, Any], List[Dict[str, Any]]]:
        updated, upserted = self.overlay.upsert_reviews(items)
        self._on_overlay_mutated()
        return updated, upserted

    def update_review_status(self, review_id: str, status: str) -> Dict[str, Any]:
        item = self.overlay.update_review_status(review_id, status)
        self._on_overlay_mutated()
        return item

    def dispatch_navigate(self, payload: Dict[str, Any]) -> int:
        with self._sub_lock:
            count = len(self._subscribers)
        self.broadcast("navigate", payload)
        return count

    def set_ui_context(self, ctx: Dict[str, Any]) -> Dict[str, Any]:
        with self._lock:
            self._ui_context = {
                **ctx,
                "reported_at": datetime.now(timezone.utc).isoformat(),
            }
            return dict(self._ui_context)

    def get_ui_context(self) -> Dict[str, Any]:
        with self._sub_lock:
            connected = len(self._subscribers)
        with self._lock:
            return {
                "connected_browsers": connected,
                "context": dict(self._ui_context),
            }

    def get_ai_access_payload(self, origin: str) -> Dict[str, Any]:
        clean_origin = origin.rstrip("/")
        mcp_url = f"{clean_origin}/mcp"
        skill_file = locate_skill_file()
        skill_content = ""
        if skill_file is not None:
            try:
                skill_content = skill_file.read_text(encoding="utf-8")
            except OSError:
                skill_content = ""

        if self.config.config_path is not None:
            stdio_cmd = f'thesis-lens mcp --config "{self.config.config_path}" --server-url "{clean_origin}"'
        else:
            stdio_cmd = f'thesis-lens mcp --root "{self.config.tex_root}" --server-url "{clean_origin}"'

        with self._sub_lock:
            connected = len(self._subscribers)

        return {
            "mcp_url": mcp_url,
            "protocol_version": MCP_PROTOCOL_VERSION,
            "skill_path": str(skill_file) if skill_file is not None else None,
            "skill_content": skill_content,
            "config_path": str(self.config.config_path) if self.config.config_path is not None else None,
            "stdio_cmd": stdio_cmd,
            "connected_browsers": connected,
            "total_tools": len(TOOL_DEFINITIONS),
            "tool_groups": get_grouped_tools(),
        }

    def subscribe(self) -> queue.Queue[str]:
        q: queue.Queue[str] = queue.Queue(maxsize=32)
        with self._sub_lock:
            self._subscribers.append(q)
        return q

    def unsubscribe(self, q: queue.Queue[str]) -> None:
        with self._sub_lock:
            if q in self._subscribers:
                self._subscribers.remove(q)

    def broadcast(self, event_name: str, payload: Dict[str, Any]) -> None:
        msg = f"event: {event_name}\ndata: {json.dumps(payload, ensure_ascii=False)}\n\n"
        with self._sub_lock:
            for q in list(self._subscribers):
                try:
                    q.put_nowait(msg)
                except queue.Full:
                    pass

    def _watch_loop(self) -> None:
        while not self._stop_event.wait(self._poll_interval):
            try:
                changed = self.refresh_snapshot(force=False)
                if changed:
                    self.broadcast("reload", self.get_meta())
            except Exception:
                # Never crash watcher on transient mid-save TeX edits
                continue

    def close(self) -> None:
        self._stop_event.set()
        if self._watcher_thread and self._watcher_thread.is_alive():
            self._watcher_thread.join(timeout=2.0)


def _make_handler(workspace: ThesisWorkspace, web_dist: Optional[Path]):
    class ThesisLensHandler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, format: str, *args: Any) -> None:
            # Keep terminal output quiet unless debugging
            if os.environ.get("THESIS_LENS_DEBUG"):
                super().log_message(format, *args)

        def _send_json(self, payload: Any, status: int = 200, headers: Optional[Dict[str, str]] = None) -> None:
            body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            for key, value in (headers or {}).items():
                self.send_header(key, value)
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(body)

        def _serve_reader_pdf(self) -> None:
            meta = locate_compiled_pdf(workspace.config)
            if not meta["available"]:
                self._send_json({"error": "Compiled PDF not found"}, status=404)
                return
            with meta["pdf_path"].open("rb") as stream:
                st = os.fstat(stream.fileno())
                total = st.st_size
                etag = f'"pdf-{st.st_mtime_ns}-{total}"'
                cache_headers = {"ETag": etag, "Accept-Ranges": "bytes"}
                validators = [item.strip() for item in self.headers.get("If-None-Match", "").split(",")]
                if any(item == "*" or item.removeprefix("W/") == etag for item in validators):
                    self.send_response(304)
                    self.send_header("ETag", etag)
                    self.send_header("Accept-Ranges", "bytes")
                    self.end_headers()
                    return
                start, end, status = 0, total - 1, 200
                range_header = self.headers.get("Range")
                if range_header and self.headers.get("If-Range", etag) == etag:
                    match = re.fullmatch(r"bytes=(\d*)-(\d*)", range_header.strip())
                    valid = bool(match and (match[1] or match[2]) and total)
                    if valid:
                        left, right = match.groups()
                        if left:
                            start = int(left)
                            end = min(int(right), total - 1) if right else total - 1
                        else:
                            length = int(right)
                            start, end = max(0, total - length), total - 1
                            valid = length > 0
                        valid = valid and 0 <= start <= end < total
                    if not valid:
                        self._send_json({"error": "Invalid byte range"}, status=416,
                                        headers={**cache_headers, "Content-Range": f"bytes */{total}"})
                        return
                    status = 206
                length = max(0, end - start + 1)
                self.send_response(status)
                self.send_header("Content-Type", "application/pdf")
                self.send_header("Content-Length", str(length))
                self.send_header("Cache-Control", "private, max-age=0")
                for key, value in cache_headers.items():
                    self.send_header(key, value)
                if status == 206:
                    self.send_header("Content-Range", f"bytes {start}-{end}/{total}")
                self.end_headers()
                if self.command == "HEAD":
                    return
                stream.seek(start)
                try:
                    while length:
                        chunk = stream.read(min(65536, length))
                        if not chunk:
                            # A concurrent rebuild truncated this version. Closing
                            # the response preserves Content-Length failure semantics.
                            self.close_connection = True
                            break
                        self.wfile.write(chunk)
                        length -= len(chunk)
                except (BrokenPipeError, ConnectionResetError):
                    self.close_connection = True

        def _reader_source_path(self, rel_file: str) -> Optional[Path]:
            try:
                candidate = tex_source_path(workspace.config, rel_file)
            except ValueError:
                self._send_json({"error": "Source file is required"}, status=400)
                return None
            except PermissionError:
                self._send_json({"error": "Forbidden source path"}, status=403)
                return None
            if not candidate.is_file():
                self._send_json({"error": "Source file not found"}, status=404)
                return None
            return candidate

        def _read_json_body(self, max_bytes: int = 2 * 1024 * 1024) -> Any:
            raw_len = self.headers.get("Content-Length", "0")
            try:
                length = int(raw_len)
            except ValueError:
                length = 0
            if length <= 0 or length > max_bytes:
                raise ValueError("Invalid or oversized request body")
            raw = self.rfile.read(length)
            return json.loads(raw.decode("utf-8"))

        def _send_method_not_allowed(self) -> None:
            self._send_json(
                {
                    "error": "Target LaTeX repo is strictly read-only; POST is only allowed on /mcp, /api/reviews/status, and /api/ui-context."
                },
                status=HTTPStatus.METHOD_NOT_ALLOWED,
            )

        def do_POST(self) -> None:
            parsed = urlparse(self.path)
            path = parsed.path

            if path == "/mcp":
                try:
                    body = self._read_json_body()
                except (ValueError, json.JSONDecodeError) as exc:
                    self._send_json(
                        {
                            "jsonrpc": "2.0",
                            "id": None,
                            "error": {"code": -32700, "message": f"Parse error: {exc}"},
                        },
                        status=400,
                    )
                    return

                if isinstance(body, list):
                    responses = []
                    for item in body:
                        resp_obj, _ = workspace.mcp.handle_jsonrpc(item)
                        if resp_obj is not None:
                            responses.append(resp_obj)
                    if not responses:
                        self.send_response(HTTPStatus.ACCEPTED)
                        self.send_header("Content-Length", "0")
                        self.end_headers()
                        return
                    self._send_json(responses, status=200)
                    return

                resp_obj, status_code = workspace.mcp.handle_jsonrpc(body)
                if resp_obj is None:
                    self.send_response(HTTPStatus.ACCEPTED)
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return
                self._send_json(resp_obj, status=status_code)
                return

            if path == "/api/reviews/status":
                try:
                    body = self._read_json_body()
                    if not isinstance(body, dict):
                        raise ValueError("Expected JSON object")
                    rid = str(body.get("id") or "").strip()
                    st = str(body.get("status") or "").strip()
                    updated = workspace.update_review_status(rid, st)
                    self._send_json({"ok": True, "review": updated})
                except KeyError as exc:
                    self._send_json({"error": str(exc)}, status=404)
                except (ValueError, json.JSONDecodeError) as exc:
                    self._send_json({"error": str(exc)}, status=400)
                return

            if path == "/api/ui-context":
                try:
                    body = self._read_json_body()
                    if not isinstance(body, dict):
                        raise ValueError("Expected JSON object")
                    stored = workspace.set_ui_context(body)
                    self._send_json({"ok": True, "context": stored})
                except (ValueError, json.JSONDecodeError) as exc:
                    self._send_json({"error": str(exc)}, status=400)
                return

            self._send_method_not_allowed()

        def do_PUT(self) -> None:
            self._send_method_not_allowed()

        def do_DELETE(self) -> None:
            if urlparse(self.path).path == "/mcp":
                self._send_json({"ok": True})
                return
            self._send_method_not_allowed()

        def do_PATCH(self) -> None:
            self._send_method_not_allowed()

        def do_HEAD(self) -> None:
            self.do_GET()

        def do_GET(self) -> None:
            parsed = urlparse(self.path)
            path = parsed.path
            params = parse_qs(parsed.query)

            if path == "/mcp":
                self._send_json(
                    {
                        "name": "thesis-lens",
                        "version": __version__,
                        "protocol": "mcp-streamable-http",
                        "tools": len(TOOL_DEFINITIONS),
                    }
                )
                return

            if path == "/api/health":
                meta = workspace.get_meta()
                self._send_json(
                    {
                        "status": "ok",
                        "version": __version__,
                        "read_only": True,
                        "mcp_enabled": True,
                        "project": workspace.config.name,
                        "tex_root": str(workspace.config.tex_root),
                        **meta,
                    }
                )
                return

            if path == "/api/overview":
                if params.get("refresh", ["0"])[0] == "1":
                    workspace.refresh_snapshot(force=True)
                self._send_json(workspace.get_overview_payload())
                return

            if path == "/api/figures":
                self._send_json(workspace.get_figures_payload())
                return

            if path == "/api/figures/image":
                asset_id = params.get("asset_id", [""])[0]
                dpi_raw = params.get("dpi", ["180"])[0]
                try:
                    dpi = int(dpi_raw)
                except ValueError:
                    dpi = 180
                asset_path = workspace.asset_manager.get_registered_path(asset_id)
                if asset_path is None or not asset_path.is_file():
                    self._send_json({"error": "Figure asset not found"}, status=404)
                    return
                try:
                    rendered_path, mime = workspace.asset_manager.render_asset(asset_path, dpi=dpi)
                    data = rendered_path.read_bytes()
                except Exception as exc:
                    self._send_json({"error": f"Failed to render asset: {exc}"}, status=500)
                    return
                etag = f'"{asset_id}-{dpi}-{rendered_path.stat().st_mtime_ns}"'
                if self.headers.get("If-None-Match") == etag:
                    self.send_response(HTTPStatus.NOT_MODIFIED)
                    self.send_header("ETag", etag)
                    self.end_headers()
                    return
                self.send_response(HTTPStatus.OK)
                self.send_header("Content-Type", mime)
                self.send_header("Content-Length", str(len(data)))
                self.send_header("ETag", etag)
                self.send_header("Cache-Control", "private, max-age=60")
                self.end_headers()
                if self.command != "HEAD":
                    self.wfile.write(data)
                return

            if path == "/api/tables":
                self._send_json(workspace.get_tables_payload())
                return

            if path == "/api/reviews":
                self._send_json(workspace.get_reviews_payload())
                return

            if path == "/api/ui-context":
                self._send_json(workspace.get_ui_context())
                return

            if path == "/api/ai-access":
                host_hdr = (self.headers.get("Host") or "").strip()
                if host_hdr:
                    origin = f"http://{host_hdr}"
                else:
                    addr, port = self.server.server_address[:2]
                    origin = f"http://{addr}:{port}"
                self._send_json(workspace.get_ai_access_payload(origin))
                return

            if path == "/api/search":
                q = params.get("q", [""])[0]
                scope = params.get("scope", ["all"])[0]
                if scope not in ("all", "tables", "prose"):
                    scope = "all"
                snap = workspace.get_snapshot()
                res = search_thesis_numbers_and_text(snap, q, scope=scope)
                self._send_json(res)
                return

            if path == "/api/checks":
                refresh = params.get("refresh", ["0"])[0] == "1"
                results = workspace.get_checks(refresh=refresh)
                self._send_json({"checks": results, **workspace.get_meta()})
                return

            if path == "/api/analytics":
                scope = params.get("scope", ["all"])[0] or "all"
                res = workspace.get_analytics(scope=scope)
                self._send_json({**res, **workspace.get_meta()})
                return

            if path == "/api/kwic":
                word = params.get("word", [""])[0]
                scope = params.get("scope", ["all"])[0] or "all"
                res = workspace.get_kwic(word=word, scope=scope)
                self._send_json({**res, **workspace.get_meta()})
                return

            if path in ("/api/reader/pdf", "/api/pdf"):
                self._serve_reader_pdf()
                return

            if path in ("/api/reader/source", "/api/source"):
                rel_file = params.get("file", [""])[0]
                if self._reader_source_path(rel_file) is not None:
                    source = read_tex_source(workspace.config, rel_file)
                    self._send_json(source if source is not None else {"error": "Source file not found"},
                                    status=200 if source is not None else 404)
                return

            if path in ("/api/reader/synctex/forward", "/api/synctex/forward"):
                rel_file = params.get("file", [""])[0]
                try:
                    line = int(params.get("line", [""])[0])
                    col = int(params.get("col", ["1"])[0])
                    if not rel_file or line < 1 or col < 1:
                        raise ValueError("Invalid source position")
                except ValueError:
                    self._send_json({"error": "Expected file, positive line and column"}, status=400)
                    return
                if self._reader_source_path(rel_file) is None:
                    return
                try:
                    result = forward_sync(workspace.config, rel_file, line, col)
                except (RuntimeError, ValueError, OSError):
                    self._send_json({"error": "SyncTeX lookup failed"}, status=503)
                    return
                self._send_json(result)
                return

            if path in ("/api/reader/synctex/backward", "/api/synctex/backward"):
                try:
                    page = int(params.get("page", [""])[0])
                    x = float(params.get("x", [""])[0])
                    y = float(params.get("y", [""])[0])
                    if page < 1 or not math.isfinite(x) or not math.isfinite(y):
                        raise ValueError("Invalid PDF position")
                except ValueError:
                    self._send_json({"error": "Expected positive page and finite x, y"}, status=400)
                    return
                try:
                    result = backward_sync(workspace.config, page, x, y)
                except (RuntimeError, ValueError, OSError):
                    self._send_json({"error": "SyncTeX lookup failed"}, status=503)
                    return
                self._send_json(result)
                return

            if path == "/api/reader":
                self._send_json({**workspace.get_reader(), **workspace.get_meta()})
                return

            if path == "/api/citations":
                res = workspace.get_citations()
                self._send_json({**res, **workspace.get_meta()})
                return

            if path == "/api/evolution":
                res = workspace.get_evolution()
                self._send_json({**res, **workspace.get_meta()})
                return

            if path == "/api/graph":
                res = workspace.get_graph()
                self._send_json({**res, **workspace.get_meta()})
                return

            if path == "/api/events":
                self._handle_sse()
                return

            # Static SPA files
            self._serve_static(path)

        def _handle_sse(self) -> None:
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "text/event-stream; charset=utf-8")
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Connection", "keep-alive")
            self.end_headers()
            if self.command == "HEAD":
                return

            q = workspace.subscribe()
            try:
                ready_payload = json.dumps(workspace.get_meta(), ensure_ascii=False)
                self.wfile.write(f"event: ready\ndata: {ready_payload}\n\n".encode("utf-8"))
                self.wfile.flush()
                while not workspace._stop_event.is_set():
                    try:
                        msg = q.get(timeout=15.0)
                        self.wfile.write(msg.encode("utf-8"))
                        self.wfile.flush()
                    except queue.Empty:
                        self.wfile.write(b": keepalive\n\n")
                        self.wfile.flush()
            except (BrokenPipeError, ConnectionResetError, OSError):
                pass
            finally:
                workspace.unsubscribe(q)

        def _serve_static(self, req_path: str) -> None:
            if web_dist is None:
                msg = (
                    "<h1>thesis-lens API is running</h1>"
                    "<p>Frontend bundle not found. Run <code>pnpm --dir web build</code>.</p>"
                ).encode("utf-8")
                self.send_response(HTTPStatus.OK)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(msg)))
                self.end_headers()
                if self.command != "HEAD":
                    self.wfile.write(msg)
                return

            rel = req_path.lstrip("/") or "index.html"
            candidate = (web_dist / rel).resolve()
            try:
                candidate.relative_to(web_dist)
            except ValueError:
                self._send_json({"error": "Forbidden"}, status=403)
                return

            if not candidate.is_file():
                candidate = web_dist / "index.html"

            mime, _ = mimetypes.guess_type(str(candidate))
            data = candidate.read_bytes()
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", mime or "application/octet-stream")
            self.send_header("Content-Length", str(len(data)))
            if candidate.name == "index.html":
                self.send_header("Cache-Control", "no-store")
            else:
                self.send_header("Cache-Control", "public, max-age=3600")
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(data)

    return ThesisLensHandler


class ThesisLensServer:
    """Managed local HTTP server wrapper for CLI and tests."""

    def __init__(
        self,
        config: ThesisConfig,
        host: str = "127.0.0.1",
        port: int = 18180,
        watch: bool = True,
        poll_interval: float = 1.0,
        web_dist: Optional[Path] = None,
    ):
        self.config = config
        self.host = host
        self.port = port
        self.workspace = ThesisWorkspace(config, watch=watch, poll_interval=poll_interval)
        self.web_dist = web_dist if web_dist is not None else locate_web_dist()
        handler_cls = _make_handler(self.workspace, self.web_dist)
        self.httpd = ThreadingHTTPServer((host, port), handler_cls)
        self.httpd.daemon_threads = True
        self.bound_port = self.httpd.server_address[1]

    def serve_forever(self) -> None:
        try:
            self.httpd.serve_forever()
        finally:
            self.close()

    def close(self) -> None:
        self.httpd.shutdown()
        self.httpd.server_close()
        self.workspace.close()
