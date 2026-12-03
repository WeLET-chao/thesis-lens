import { useEffect, useMemo, useRef, useState } from "react";
import {
  KIND_LABEL,
  SEVERITY_LABEL,
  addCustomNote,
  clearDone,
  importNotes,
  notesToJson,
  notesToMarkdown,
  removeNote,
  sortNotes,
  updateNote,
  useNotes,
} from "../lib/notes";
import type { NoteSeverity, ReviewNote } from "../lib/notes";
import { downloadText } from "../lib/storage";
import { Icon } from "./Icon";

interface ChecklistDrawerProps {
  open: boolean;
  onClose: () => void;
  projectName: string;
}

function fileStamp(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
}

function NoteRow({ note, onJump }: { note: ReviewNote; onJump: () => void }) {
  const [draft, setDraft] = useState(note.note);
  useEffect(() => setDraft(note.note), [note.note]);
  return (
    <li className={`note-row sev-${note.severity} ${note.status === "done" ? "is-done" : ""}`}>
      <div className="note-row-head">
        <input
          type="checkbox"
          className="note-check"
          checked={note.status === "done"}
          aria-label={`标记已处理：${note.title}`}
          onChange={(e) => updateNote(note.id, { status: e.target.checked ? "done" : "open" })}
        />
        <div className="note-row-main">
          <div className="note-row-title">
            <span className="kind-tag">{KIND_LABEL[note.kind]}</span>
            {note.href ? (
              <a href={note.href} onClick={onJump} className="note-link">
                {note.title}
              </a>
            ) : (
              <span>{note.title}</span>
            )}
          </div>
          {note.location && (
            <div className="mono xsmall muted">
              {note.location.file}:{note.location.line}
            </div>
          )}
          {note.excerpt && <div className="note-excerpt">{note.excerpt}</div>}
        </div>
        <button type="button" className="icon-btn" aria-label={`删除：${note.title}`} onClick={() => removeNote(note.id)}>
          <Icon name="x" size={14} />
        </button>
      </div>
      <div className="note-row-tools">
        <div className="sev-picker" role="group" aria-label="优先级">
          {(["high", "medium", "low"] as NoteSeverity[]).map((s) => (
            <button
              key={s}
              type="button"
              className={`sev-${s}`}
              aria-pressed={note.severity === s}
              onClick={() => updateNote(note.id, { severity: s })}
            >
              {SEVERITY_LABEL[s]}
            </button>
          ))}
        </div>
      </div>
      <textarea
        className="note-text"
        rows={2}
        placeholder="审阅意见…（仅存本浏览器）"
        aria-label={`审阅意见：${note.title}`}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => draft !== note.note && updateNote(note.id, { note: draft })}
      />
    </li>
  );
}

export function ChecklistDrawer({ open, onClose, projectName }: ChecklistDrawerProps) {
  const notes = useNotes();
  const [filter, setFilter] = useState<"open" | "done" | "all">("open");
  const [custom, setCustom] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (open && dialog && !dialog.open) dialog.showModal();
    else if (!open && dialog?.open) dialog.close();
  }, [open]);

  const sorted = useMemo(() => sortNotes(notes), [notes]);
  const shown = sorted.filter((n) => filter === "all" || n.status === filter);
  const openCount = notes.filter((n) => n.status === "open").length;
  const doneCount = notes.length - openCount;

  const flash = (text: string) => {
    setMessage(text);
    window.setTimeout(() => setMessage((m) => (m === text ? null : m)), 2600);
  };

  return (
    <dialog
      ref={dialogRef}
      className="drawer"
      aria-labelledby="checklist-title"
      onClose={onClose}
      onClick={(e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        if (e.target === e.currentTarget && e.clientX < rect.left) e.currentTarget.close();
      }}
    >
      <header className="drawer-head">
        <div>
          <h2 id="checklist-title">审阅清单</h2>
          <p className="xsmall muted">只保存在本浏览器 localStorage，可导出 Markdown / JSON。</p>
        </div>
        <button type="button" className="icon-btn" aria-label="关闭审阅清单" onClick={onClose}>
          <Icon name="x" />
        </button>
      </header>

      <div className="drawer-tools">
        <div className="segmented" role="group" aria-label="清单筛选">
          <button type="button" aria-pressed={filter === "open"} onClick={() => setFilter("open")}>
            待处理 {openCount}
          </button>
          <button type="button" aria-pressed={filter === "done"} onClick={() => setFilter("done")}>
            已处理 {doneCount}
          </button>
          <button type="button" aria-pressed={filter === "all"} onClick={() => setFilter("all")}>
            全部
          </button>
        </div>
        <form
          className="custom-note-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (!custom.trim()) return;
            addCustomNote(custom.trim());
            setCustom("");
            setFilter("open");
          }}
        >
          <input
            type="text"
            value={custom}
            onChange={(e) => setCustom(e.target.value)}
            placeholder="添加一条自由批注"
            aria-label="自由批注标题"
          />
          <button type="submit" className="btn-secondary small" disabled={!custom.trim()}>
            <Icon name="plus" size={14} />
            添加
          </button>
        </form>
      </div>

      {shown.length === 0 ? (
        <div className="drawer-empty">
          <Icon name="pin" size={22} />
          <p>{notes.length === 0 ? "在图、表、段落或自查条目上点「清单」即可收集审阅要点。" : "此筛选下没有条目。"}</p>
        </div>
      ) : (
        <ul className="note-list">
          {shown.map((n) => (
            <NoteRow key={n.id} note={n} onJump={onClose} />
          ))}
        </ul>
      )}

      <footer className="drawer-foot">
        {message && (
          <div className="xsmall drawer-msg" role="status">
            {message}
          </div>
        )}
        <div className="drawer-foot-actions">
          <button
            type="button"
            className="btn-primary small"
            disabled={!notes.length}
            onClick={() => downloadText(`review-notes-${fileStamp()}.md`, notesToMarkdown(notes, projectName), "text/markdown")}
          >
            <Icon name="download" size={14} /> Markdown
          </button>
          <button
            type="button"
            className="btn-secondary small"
            disabled={!notes.length}
            onClick={() => downloadText(`review-notes-${fileStamp()}.json`, notesToJson(notes, projectName), "application/json")}
          >
            <Icon name="download" size={14} /> JSON
          </button>
          <button type="button" className="btn-secondary small" onClick={() => fileRef.current?.click()}>
            <Icon name="upload" size={14} /> 导入
          </button>
          <button type="button" className="btn-ghost small" disabled={!doneCount} onClick={() => clearDone()}>
            清除已处理
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            hidden
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (!file) return;
              try {
                const n = importNotes(JSON.parse(await file.text()));
                flash(`已合并 ${n} 条`);
              } catch (err) {
                flash(err instanceof Error ? err.message : "导入失败");
              }
            }}
          />
        </div>
      </footer>
    </dialog>
  );
}
