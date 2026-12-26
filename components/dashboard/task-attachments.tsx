"use client";
// The papers a task is about.
//
// "Chase the bank about the FD maturity" is not much use without the letter
// from the bank. Until now the letter arrived by WhatsApp and the task
// pointed at a conversation.
//
// The bucket is private and the files answer to the TASK, not to whoever
// uploaded them: seeing the task is the whole of the right to open them, and
// the storage policies ask `can_see_task` exactly as the task's own policies
// do. So a signed URL is minted on demand rather than a public link being
// stored — a link that works for anybody with the address would make the
// policy decorative.

import { useState, useEffect, useCallback, useRef } from "react";
import { createClient } from "@/lib/supabase/client";
import { Paperclip, X, Loader2, FileText, FileSpreadsheet, FileImage, File } from "lucide-react";

export interface TaskAttachment {
  id: string;
  task_id: string;
  path: string;
  file_name: string;
  mime_type: string | null;
  size_bytes: number | null;
  uploaded_by: string;
}

/** 20MB, as the bucket is configured. Checked here so the refusal is useful. */
const MAX_BYTES = 20 * 1024 * 1024;

export function iconFor(mime: string | null, name: string) {
  const n = name.toLowerCase();
  if ((mime ?? "").startsWith("image/")) return FileImage;
  if (n.endsWith(".pdf")) return FileText;
  if (n.endsWith(".xlsx") || n.endsWith(".xls") || n.endsWith(".csv")) return FileSpreadsheet;
  if (n.endsWith(".doc") || n.endsWith(".docx")) return FileText;
  return File;
}

export function prettySize(bytes: number | null): string {
  if (!bytes) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function TaskAttachments({ taskId, userEmail, count, onChanged }: {
  taskId: string;
  userEmail: string;
  /** What the list already knows, so the strip can show a number unopened. */
  count: number;
  onChanged: () => void;
}) {
  const supabase = createClient();
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<TaskAttachment[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    const { data } = await supabase.from("task_attachments")
      .select("*").eq("task_id", taskId).order("created_at");
    setRows((data ?? []) as TaskAttachment[]);
  }, [supabase, taskId]);

  useEffect(() => {
    if (!open) return;
    let live = true;
    void (async () => {
      const { data } = await supabase.from("task_attachments")
        .select("*").eq("task_id", taskId).order("created_at");
      if (live) setRows((data ?? []) as TaskAttachment[]);
    })();
    return () => { live = false; };
  }, [open, supabase, taskId]);

  async function add(files: FileList | null) {
    if (!files?.length) return;
    setErr(""); setBusy(true);
    for (const file of Array.from(files)) {
      if (file.size > MAX_BYTES) {
        setErr(`${file.name} is ${prettySize(file.size)} — the limit is 20 MB.`);
        continue;
      }
      // Under the task's id, which is what the storage policy reads. The
      // random prefix keeps two people attaching "scan.pdf" from colliding.
      const path = `${taskId}/${crypto.randomUUID().slice(0, 8)}-${file.name}`;
      const { error: upErr } = await supabase.storage.from("task-docs").upload(path, file);
      if (upErr) { setErr(upErr.message); continue; }
      const { error } = await supabase.from("task_attachments").insert({
        task_id: taskId, path, file_name: file.name,
        mime_type: file.type || null, size_bytes: file.size, uploaded_by: userEmail,
      });
      // The row is what the list reads; a file with no row is invisible, so
      // it goes back rather than being left to take up space unreferenced.
      if (error) { setErr(error.message); await supabase.storage.from("task-docs").remove([path]); }
    }
    setBusy(false);
    if (fileRef.current) fileRef.current.value = "";
    await load(); onChanged();
  }

  async function openFile(a: TaskAttachment) {
    const { data, error } = await supabase.storage.from("task-docs")
      .createSignedUrl(a.path, 60 * 10);
    if (error || !data) { setErr(error?.message ?? "Could not open that file."); return; }
    window.open(data.signedUrl, "_blank", "noopener");
  }

  async function remove(a: TaskAttachment) {
    if (!confirm(`Remove “${a.file_name}” from this task?`)) return;
    const { error } = await supabase.from("task_attachments").delete().eq("id", a.id);
    if (error) { setErr(error.message); return; }
    await supabase.storage.from("task-docs").remove([a.path]);
    await load(); onChanged();
  }

  return (
    <div className="mt-1">
      <button type="button" onClick={() => setOpen(v => !v)}
        className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] transition-colors ${
          count > 0 ? "bg-stone-100 text-stone-600 hover:bg-stone-200" : "text-stone-400 hover:text-stone-600"}`}>
        <Paperclip size={10} />
        {count > 0 ? `${count} file${count === 1 ? "" : "s"}` : "Attach"}
      </button>

      {open && (
        <div className="mt-1.5 space-y-1 rounded-lg border border-stone-100 bg-stone-50/60 p-2">
          {rows.map(a => {
            const Icon = iconFor(a.mime_type, a.file_name);
            return (
              <div key={a.id} className="group flex items-center gap-1.5 text-[11px]">
                <Icon size={11} className="shrink-0 text-stone-400" />
                <button type="button" onClick={() => void openFile(a)}
                  className="min-w-0 flex-1 truncate text-left text-stone-700 hover:text-[#2f5b9c] hover:underline">
                  {a.file_name}
                </button>
                <span className="shrink-0 text-[10px] text-stone-400">{prettySize(a.size_bytes)}</span>
                <button type="button" onClick={() => void remove(a)}
                  aria-label={`Remove ${a.file_name}`}
                  className="shrink-0 rounded p-0.5 text-stone-300 opacity-0 transition-opacity hover:text-red-600 group-hover:opacity-100 focus:opacity-100">
                  <X size={11} />
                </button>
              </div>
            );
          })}

          {rows.length === 0 && !busy && (
            <p className="text-[10.5px] text-stone-400">
              Nothing attached. A photo, a PDF, a spreadsheet — whatever the task is about.
            </p>
          )}

          <label className="mt-1 inline-flex cursor-pointer items-center gap-1 text-[10.5px] font-medium text-[#2f5b9c] hover:underline">
            {busy ? <><Loader2 size={11} className="animate-spin" /> Uploading…</>
                  : <><Paperclip size={11} /> Add a file</>}
            <input ref={fileRef} type="file" multiple className="hidden" disabled={busy}
              onChange={e => void add(e.target.files)} />
          </label>

          {err && <p className="text-[10.5px] font-medium text-red-600">{err}</p>}
        </div>
      )}
    </div>
  );
}
