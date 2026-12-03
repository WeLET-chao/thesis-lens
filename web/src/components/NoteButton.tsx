import { toggleNote, useNotes } from "../lib/notes";
import type { NoteDraft } from "../lib/notes";
import { Icon } from "./Icon";

/** Pin / unpin an item to the browser-local review checklist. */
export function NoteButton({ draft, compact = false }: { draft: NoteDraft; compact?: boolean }) {
  const notes = useNotes();
  const pinned = notes.some((n) => n.id === draft.id);
  const label = pinned ? "已在审阅清单" : "加入审阅清单";
  return (
    <button
      type="button"
      className={`note-btn ${pinned ? "is-pinned" : ""} ${compact ? "is-compact" : ""}`}
      aria-pressed={pinned}
      aria-label={`${label}：${draft.title}`}
      title={pinned ? "从审阅清单移除" : "加入审阅清单"}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        toggleNote(draft);
      }}
    >
      <Icon name="pin" size={14} />
      {!compact && <span>{pinned ? "已加入" : "清单"}</span>}
    </button>
  );
}
