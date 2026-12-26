"use client";
// Saving the list, as a PDF to print or a Word file to edit.
//
// Both are built from the one model in lib/tasks-export.ts. This file does
// the fetching — the attachments live in a private bucket and have to be
// signed for and downloaded before either document can carry them — and the
// merging, which is the part only a PDF can have.
//
// EVERYTHING IS DOWNLOADED BEFORE ANYTHING IS WRITTEN. A document half built
// around a file that failed to fetch is worse than a refusal, so a file that
// cannot be read is demoted to a named line and the sheet says so.

import { useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { Loader2, FileText, FileType } from "lucide-react";
import {
  buildExport, placementOf, type ExportTask, type Format,
} from "@/lib/tasks-export";
import { toWordHtml, type Pictures } from "@/lib/tasks-export-doc";
import type { Plate } from "@/components/dashboard/todo-pdf";

function save(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  // Revoked on the next tick: Safari has not started reading it yet when the
  // click returns, and a URL revoked too early downloads an empty file.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function TodoExport({ tasks, preparedFor }: {
  tasks: ExportTask[];
  preparedFor: string;
}) {
  const supabase = createClient();
  const [busy, setBusy] = useState<Format | null>(null);
  const [err, setErr] = useState("");

  /** Fetch one attachment through a signed URL. Null if it cannot be read. */
  async function fetchFile(path: string): Promise<Blob | null> {
    const { data } = await supabase.storage.from("task-docs").createSignedUrl(path, 300);
    if (!data?.signedUrl) return null;
    try {
      const res = await fetch(data.signedUrl);
      return res.ok ? await res.blob() : null;
    } catch { return null; }
  }

  const asDataUrl = (b: Blob) => new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(b);
  });

  async function run(format: Format) {
    setBusy(format); setErr("");
    try {
      const model = buildExport(tasks, format, { preparedFor });
      const stamp = new Date().toISOString().slice(0, 10);

      // The pictures both documents can carry.
      const pictures: Pictures = {};
      const plates: Plate[] = [];
      for (const f of model.files) {
        if (placementOf(f.attachment, format) !== "picture") continue;
        const blob = await fetchFile(f.attachment.path);
        if (!blob) continue;
        const dataUrl = await asDataUrl(blob);
        pictures[f.attachment.path] = dataUrl;
        plates.push({ caption: f.task.description, name: f.attachment.file_name, dataUrl });
      }

      if (format === "doc") {
        save(new Blob([toWordHtml(model, pictures)], { type: "application/msword" }),
             `To-do ${stamp}.doc`);
        return;
      }

      const [{ pdf }, { TodoPDF }] = await Promise.all([
        import("@react-pdf/renderer"),
        import("@/components/dashboard/todo-pdf"),
      ]);
      const listBlob = await pdf(<TodoPDF model={model} plates={plates} />).toBlob();

      // The attached PDFs, appended page for page. pdf-lib copies them
      // across intact, which is the one thing a PDF can do that the Word
      // document cannot and the reason the two formats differ at all.
      const toAppend = model.files.filter(f => f.placement === "appended");
      if (toAppend.length === 0) { save(listBlob, `To-do ${stamp}.pdf`); return; }

      const { PDFDocument } = await import("pdf-lib");
      const out = await PDFDocument.load(await listBlob.arrayBuffer());
      for (const f of toAppend) {
        const blob = await fetchFile(f.attachment.path);
        if (!blob) continue;
        try {
          const src = await PDFDocument.load(await blob.arrayBuffer());
          const pages = await out.copyPages(src, src.getPageIndices());
          for (const p of pages) out.addPage(p);
        } catch {
          // An encrypted or malformed PDF. It is already named on the list
          // above, so the document stays honest without it.
        }
      }
      save(new Blob([new Uint8Array(await out.save())], { type: "application/pdf" }),
           `To-do ${stamp}.pdf`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not build the document.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="inline-flex items-center gap-1">
      <button type="button" onClick={() => void run("pdf")} disabled={busy !== null}
        title="The list as a PDF, with the pictures and any attached PDFs"
        className="inline-flex items-center gap-1 rounded-lg border border-stone-200 px-2 py-1.5 text-[11px] font-semibold text-stone-600 transition-colors hover:border-[#2f5b9c] hover:text-[#2f5b9c] disabled:opacity-50">
        {busy === "pdf" ? <Loader2 size={11} className="animate-spin" /> : <FileText size={11} />}
        PDF
      </button>
      <button type="button" onClick={() => void run("doc")} disabled={busy !== null}
        title="The list as a Word document. Pictures travel with it; PDFs are named, not embedded"
        className="inline-flex items-center gap-1 rounded-lg border border-stone-200 px-2 py-1.5 text-[11px] font-semibold text-stone-600 transition-colors hover:border-[#2f5b9c] hover:text-[#2f5b9c] disabled:opacity-50">
        {busy === "doc" ? <Loader2 size={11} className="animate-spin" /> : <FileType size={11} />}
        Word
      </button>
      {err && <span className="text-[10.5px] font-medium text-red-600">{err}</span>}
    </div>
  );
}
