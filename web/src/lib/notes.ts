import { useSyncExternalStore } from "react";
import { readStored, writeStored } from "./storage";

/**
 * Review checklist ("审阅清单"). Lives only in the browser (localStorage) so the
 * read-only invariant of the server and the thesis directory is preserved.
 */

export type NoteKind = "figure" | "table" | "paragraph" | "todo" | "issue" | "experiment" | "term" | "custom" | "highlight";
export type NoteStatus = "open" | "done";
export type NoteSeverity = "high" | "medium" | "low";

export interface ReviewNote {
  id: string;
  kind: NoteKind;
  title: string;
  location?: { file: string; line: number };
  href?: string;
  excerpt?: string;
  quote?: { file: string; line: number; text: string };
  note: string;
  status: NoteStatus;
  severity: NoteSeverity;
  createdAt: string;
  updatedAt: string;
}

export interface NoteDraft {
  id: string;
  kind: NoteKind;
  title: string;
  location?: { file: string; line: number };
  href?: string;
  excerpt?: string;
  quote?: { file: string; line: number; text: string };
  severity?: NoteSeverity;
}

export const KIND_LABEL: Record<NoteKind, string> = {
  figure: "图",
  table: "表",
  paragraph: "段落",
  todo: "待补",
  issue: "自查",
  experiment: "实验",
  term: "术语",
  custom: "批注",
  highlight: "划词",
};

export const SEVERITY_LABEL: Record<NoteSeverity, string> = {
  high: "高",
  medium: "中",
  low: "低",
};

let storageKey = "thesis-lens:notes:default";
let notes: ReviewNote[] = [];
const listeners = new Set<() => void>();

function emit(): void {
  writeStored(storageKey, notes);
  for (const l of listeners) l();
}

export function bindNotesProject(projectName: string): void {
  const key = `thesis-lens:notes:${projectName || "default"}`;
  if (key === storageKey && notes.length) return;
  storageKey = key;
  const loaded = readStored<unknown>(key, []);
  notes = Array.isArray(loaded)
    ? (loaded.filter(isNote) as ReviewNote[]).map((note) => ({ ...note, quote: sanitizeQuote(note.quote) }))
    : [];
  for (const l of listeners) l();
}

function isNote(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const v = value as Partial<ReviewNote>;
  return typeof v.id === "string" && typeof v.title === "string" && typeof v.kind === "string";
}

function sanitizeQuote(value: unknown): ReviewNote["quote"] {
  if (!value || typeof value !== "object") return undefined;
  const quote = value as Record<string, unknown>;
  if (typeof quote.file !== "string" || !quote.file.trim() ||
      typeof quote.line !== "number" || !Number.isSafeInteger(quote.line) || quote.line < 1 ||
      typeof quote.text !== "string" || !quote.text.trim()) return undefined;
  return { file: quote.file, line: quote.line, text: quote.text };
}

/** Stable quote identity: saving the same quote appends distinct comments to its existing note. */
export function addHighlightNote(
  draft: Omit<NoteDraft, "id" | "kind"> & { quote: { file: string; line: number; text: string } },
  noteText: string,
  severity?: NoteSeverity,
): ReviewNote {
  const quote = sanitizeQuote(draft.quote);
  if (!quote) throw new Error("划词批注需要有效的文件、行号和原文");
  let hash = 2166136261;
  for (let i = 0; i < quote.text.length; i++) hash = Math.imul(hash ^ quote.text.charCodeAt(i), 16777619);
  const base = `highlight:${quote.file}:${quote.line}:${(hash >>> 0).toString(36)}`;
  let id = base;
  let suffix = 0;
  // Retain distinct quotes even in the unlikely event of a hash collision.
  while (notes.some((n) => n.id === id && (n.quote?.text !== quote.text || n.quote.file !== quote.file || n.quote.line !== quote.line))) {
    id = `${base}-${++suffix}`;
  }
  const existing = notes.find((n) => n.id === id);
  const comment = noteText.trim();
  const now = new Date().toISOString();
  const created: ReviewNote = {
    ...draft, id, kind: "highlight", quote,
    location: { file: quote.file, line: quote.line },
    excerpt: draft.excerpt ?? quote.text,
    severity: severity ?? draft.severity ?? existing?.severity ?? "medium",
    note: existing?.note && comment && existing.note !== comment ? `${existing.note}\n\n${comment}` : comment || existing?.note || "",
    status: "open", createdAt: existing?.createdAt ?? now, updatedAt: now,
  };
  notes = [created, ...notes.filter((n) => n.id !== id)];
  emit();
  return created;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getNotes(): ReviewNote[] {
  return notes;
}

export function useNotes(): ReviewNote[] {
  return useSyncExternalStore(subscribe, getNotes, getNotes);
}

export function hasNote(id: string): boolean {
  return notes.some((n) => n.id === id);
}

export function toggleNote(draft: NoteDraft): boolean {
  if (hasNote(draft.id)) {
    notes = notes.filter((n) => n.id !== draft.id);
    emit();
    return false;
  }
  const now = new Date().toISOString();
  notes = [
    {
      ...draft,
      severity: draft.severity ?? "medium",
      note: "",
      status: "open",
      createdAt: now,
      updatedAt: now,
    },
    ...notes,
  ];
  emit();
  return true;
}

export function addCustomNote(title: string): void {
  const now = new Date().toISOString();
  notes = [
    {
      id: `custom:${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
      kind: "custom",
      title,
      note: "",
      status: "open",
      severity: "medium",
      createdAt: now,
      updatedAt: now,
    },
    ...notes,
  ];
  emit();
}

export function updateNote(id: string, patch: Partial<Pick<ReviewNote, "note" | "status" | "severity" | "title">>): void {
  notes = notes.map((n) => (n.id === id ? { ...n, ...patch, updatedAt: new Date().toISOString() } : n));
  emit();
}

export function removeNote(id: string): void {
  notes = notes.filter((n) => n.id !== id);
  emit();
}

export function clearDone(): void {
  notes = notes.filter((n) => n.status !== "done");
  emit();
}

/** Merge notes from an exported JSON file; newer updatedAt wins per id. Returns imported count. */
export function importNotes(payload: unknown): number {
  const list = Array.isArray(payload)
    ? payload
    : payload && typeof payload === "object" && Array.isArray((payload as { notes?: unknown }).notes)
      ? (payload as { notes: unknown[] }).notes
      : null;
  if (!list) throw new Error("文件格式不符：需要 thesis-lens 导出的 JSON");
  const byId = new Map(notes.map((n) => [n.id, n]));
  let count = 0;
  for (const raw of list) {
    if (!isNote(raw)) continue;
    const incoming = raw as ReviewNote;
    const clean: ReviewNote = {
      id: incoming.id,
      kind: Object.hasOwn(KIND_LABEL, incoming.kind) ? incoming.kind : "custom",
      title: String(incoming.title),
      location: incoming.location,
      href: typeof incoming.href === "string" && incoming.href.startsWith("#/") ? incoming.href : undefined,
      excerpt: typeof incoming.excerpt === "string" ? incoming.excerpt : undefined,
      quote: sanitizeQuote(incoming.quote),
      note: typeof incoming.note === "string" ? incoming.note : "",
      status: incoming.status === "done" ? "done" : "open",
      severity: Object.hasOwn(SEVERITY_LABEL, incoming.severity) ? incoming.severity : "medium",
      createdAt: incoming.createdAt || new Date().toISOString(),
      updatedAt: incoming.updatedAt || new Date().toISOString(),
    };
    const existing = byId.get(clean.id);
    if (!existing || existing.updatedAt < clean.updatedAt) {
      byId.set(clean.id, clean);
      count += 1;
    }
  }
  notes = [...byId.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  emit();
  return count;
}

const SEVERITY_ORDER: Record<NoteSeverity, number> = { high: 0, medium: 1, low: 2 };

export function sortNotes(list: ReviewNote[]): ReviewNote[] {
  return [...list].sort(
    (a, b) =>
      (a.status === b.status ? 0 : a.status === "open" ? -1 : 1) ||
      SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] ||
      b.createdAt.localeCompare(a.createdAt),
  );
}

export function notesToMarkdown(list: ReviewNote[], projectName: string): string {
  const lines: string[] = [];
  const sorted = sortNotes(list);
  const open = sorted.filter((n) => n.status === "open");
  const done = sorted.filter((n) => n.status === "done");
  lines.push(`# 审阅清单 · ${projectName}`);
  lines.push("");
  lines.push(`导出时间：${new Date().toLocaleString("zh-CN", { hour12: false })}　待处理 ${open.length} · 已处理 ${done.length}`);
  const section = (title: string, items: ReviewNote[], checked: boolean) => {
    lines.push("");
    lines.push(`## ${title}（${items.length}）`);
    lines.push("");
    if (!items.length) {
      lines.push("（无）");
      return;
    }
    for (const n of items) {
      const loc = n.location ? ` — \`${n.location.file}:${n.location.line}\`` : "";
      lines.push(`- [${checked ? "x" : " "}] **[${SEVERITY_LABEL[n.severity]}·${KIND_LABEL[n.kind]}] ${n.title}**${loc}`);
      if (n.quote) lines.push(`  > ${n.quote.text.replace(/\s+/g, " ")} — \`${n.quote.file}:${n.quote.line}\``);
      else if (n.excerpt) lines.push(`  > ${n.excerpt.replace(/\s+/g, " ").slice(0, 240)}`);
      if (n.note.trim()) {
        for (const ln of n.note.trim().split(/\n/)) lines.push(`  ${ln}`);
      }
    }
  };
  section("待处理", open, false);
  section("已处理", done, true);
  lines.push("");
  return lines.join("\n");
}

export function notesToJson(list: ReviewNote[], projectName: string): string {
  return JSON.stringify(
    { format: "thesis-lens-review-notes", version: 1, project: projectName, exported_at: new Date().toISOString(), notes: list },
    null,
    2,
  );
}
