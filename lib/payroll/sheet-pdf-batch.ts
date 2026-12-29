// Salary statements as a PDF, one person or the whole list.
//
// Printing already works, and a browser's print dialog can save to PDF — so
// why this. Because "Print all" produces one job the user must then babysit
// through a dialog, and what Finance actually needs is a file: to attach to
// an e-mail, to keep in the year's folder, to hand to the auditor. A print
// dialog does not give you a file you can name.
//
// ONE SHEET PER PAGE, EACH FITTED ON ITS OWN. Statements are not the same
// length — a long posting history or a corrected year runs further down the
// page — so a single scale for all of them would either waste half of some
// pages or push others onto a second. Each sheet is drawn at whatever scale
// lands it on one page, exactly as the print path fits each sheet in the
// DOM, and the finished pages are then bound together.

/** Characters Windows will not accept in a file name, and the dot runs. */
const UNSAFE = /[\\/:*?"<>|]+/g;

/**
 * What to call one person's statement.
 *
 * The name leads because that is what somebody looking in a folder is
 * scanning for; the employee number follows so two people spelled alike are
 * still two files.
 */
export function statementFileName(
  person: { full_name?: string | null; emp_no?: string | null },
  year: number,
): string {
  const name = (person.full_name ?? "").trim().replace(UNSAFE, "").replace(/\s+/g, "_");
  const no = (person.emp_no ?? "").trim().replace(UNSAFE, "");
  const stem = [name || "Statement", no, year].filter(Boolean).join("_");
  return `${stem}.pdf`;
}

/**
 * What to call the whole stack.
 *
 * The filter is carried into the name when there was one. A folder holding
 * "Salary_Statements_2026_Pastor_12.pdf" beside "…2026_85.pdf" tells you
 * which is which without opening either; two files both called
 * "Salary_Statements_2026" do not.
 */
export function batchFileName(
  year: number, count: number, filterNote?: string | null,
  /** "zip" for the archive of one file per employee. */
  ext: "pdf" | "zip" = "pdf",
): string {
  const note = (filterNote ?? "").trim()
    .replace(/·/g, " ").replace(UNSAFE, "").replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return ["Salary_Statements", year, note, count].filter(Boolean).join("_") + "." + ext;
}

/**
 * Bind finished PDFs into one, in the order given.
 *
 * Each input is already a correctly fitted single page; this only staples.
 * Keeping it separate from the drawing is what lets the batch be built one
 * sheet at a time, so eighty-five of them can report progress instead of
 * freezing the window.
 */
export async function mergePdfs(parts: readonly Blob[]): Promise<Blob> {
  if (parts.length === 1) return parts[0];
  const { PDFDocument } = await import("pdf-lib");
  const out = await PDFDocument.create();
  for (const part of parts) {
    const doc = await PDFDocument.load(await part.arrayBuffer());
    const pages = await out.copyPages(doc, doc.getPageIndices());
    for (const p of pages) out.addPage(p);
  }
  // Uint8Array -> Blob: the array may be a view on a larger buffer, so the
  // slice matters. Without it a merged file can carry trailing rubbish.
  const bytes = await out.save();
  return new Blob([bytes.slice().buffer as ArrayBuffer], { type: "application/pdf" });
}

/** Hand a finished file to the browser. */
export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Revoked on the next tick: revoking immediately can cancel the download
  // in some browsers before it has read the object.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
