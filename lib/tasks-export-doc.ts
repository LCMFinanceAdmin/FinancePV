// The to-do list as a Word document.
//
// An HTML document under a .doc name, which Word opens, edits and prints. The
// alternative was a new dependency to write real OOXML; for a one-page list
// whose job is to be printed or pasted into minutes, the markup Word has
// understood since 1997 is the smaller promise.
//
// WHAT IT CAN CARRY. Pictures, embedded as data so the file travels on its
// own with nothing to re-link. Not PDFs: a Word document has nowhere to put
// one, so they are named and sized under the task like every other file it
// cannot hold — see `placementOf` in lib/tasks-export.ts, which decides that
// once for both documents.

import {
  formatDate, prettySize, placementOf, type ExportModel, type ExportTask,
} from "@/lib/tasks-export";

const esc = (v: string) => v
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;");

/** Pictures already fetched, keyed by the path they came from. */
export type Pictures = Record<string, string>;

function taskHtml(t: ExportTask, pictures: Pictures, overdueOn: Date): string {
  const due = t.due_date ? new Date(t.due_date + "T00:00:00") : null;
  const late = !t.done && !!due && !Number.isNaN(due.getTime()) && due < overdueOn;
  const bits = [
    t.assigned_to ? `For ${esc(t.assigned_to)}` : "",
    t.created_by ? `From ${esc(t.created_by)}` : "",
    `Raised ${formatDate(t.task_date)}`,
    t.done && t.done_by ? `Done by ${esc(t.done_by)}` : "",
  ].filter(Boolean).join(" &middot; ");

  const files = t.attachments.map(a => {
    const where = placementOf(a, "doc");
    const size = a.size_bytes ? ` (${prettySize(a.size_bytes)})` : "";
    if (where === "picture" && pictures[a.path]) {
      return `<p style="margin:6pt 0 2pt 0"><i>${esc(a.file_name)}</i></p>`
        + `<p style="margin:0 0 8pt 0">`
        + `<img src="${pictures[a.path]}" style="max-width:440pt" /></p>`;
    }
    // Named, not dropped. A printed list that promises seven files and
    // carries four is worse than one that says which three are missing.
    return `<p style="margin:1pt 0;font-size:9pt;color:#78716c">`
      + `&bull; ${esc(a.file_name)}${size} &mdash; not included in a Word document</p>`;
  }).join("");

  return `<tr>
    <td style="width:18pt;vertical-align:top;font-size:12pt">${t.done ? "&#9746;" : "&#9744;"}</td>
    <td style="vertical-align:top;padding-bottom:8pt;border-bottom:0.5pt solid #d6d3d1">
      <p style="margin:0;font-size:11pt;${t.done ? "color:#78716c" : ""}">${esc(t.description)}</p>
      <p style="margin:2pt 0 0 0;font-size:9pt;color:#78716c">${bits}</p>
      ${t.due_date ? `<p style="margin:2pt 0 0 0;font-size:9pt;${
        late ? "color:#b91c1c;font-weight:bold" : "color:#78716c"}">${
        late ? "Overdue &mdash; was due " : "Due "}${formatDate(t.due_date)}</p>` : ""}
      ${files}
    </td>
  </tr>`;
}

/** The whole document, ready to be saved as .doc. */
export function toWordHtml(model: ExportModel, pictures: Pictures): string {
  const overdueOn = new Date(); overdueOn.setHours(0, 0, 0, 0);
  const section = (label: string, rows: ExportTask[]) => rows.length === 0 ? "" :
    `<p style="margin:14pt 0 6pt 0;font-size:9pt;letter-spacing:1pt;color:#78716c">
       <b>${label.toUpperCase()}</b></p>
     <table style="width:100%;border-collapse:collapse">
       ${rows.map(t => taskHtml(t, pictures, overdueOn)).join("")}
     </table>`;

  return `<!DOCTYPE html>
<html xmlns:o="urn:schemas-microsoft-com:office:office"
      xmlns:w="urn:schemas-microsoft-com:office:word">
<head><meta charset="utf-8">
<title>${esc(model.title)} — ${esc(model.preparedFor)}</title>
<!--[if gte mso 9]><xml><w:WordDocument><w:View>Print</w:View></w:WordDocument></xml><![endif]-->
<style>
  @page { size: A4; margin: 2cm; }
  body { font-family: Calibri, Arial, sans-serif; color: #292524; }
</style></head>
<body>
  <p style="margin:0;font-size:8pt;letter-spacing:1.2pt;color:#78716c">
    LUTHERAN CHURCH IN MALAYSIA</p>
  <h1 style="margin:2pt 0 0 0;font-size:20pt">${esc(model.title)}</h1>
  <p style="margin:3pt 0 0 0;font-size:10pt;color:#78716c">${esc(model.summary)}</p>
  <p style="margin:1pt 0 0 0;font-size:9pt;color:#78716c">
    ${esc(model.preparedFor)} &middot; ${esc(model.preparedOn)}</p>
  <hr style="border:none;border-top:0.5pt solid #d6d3d1;margin:10pt 0" />
  ${section("Outstanding", model.open)}
  ${section("Done", model.done)}
  ${model.open.length === 0 && model.done.length === 0
    ? `<p style="font-size:10pt;color:#78716c">Nothing on the list.</p>` : ""}
</body></html>`;
}
