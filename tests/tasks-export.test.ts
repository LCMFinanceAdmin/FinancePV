// The to-do list as something you can print.
//
// The property under test: a document never claims to hold a file it cannot
// hold. What a format can physically carry is decided once, here, so the PDF
// and the Word document cannot disagree about the same attachment — and the
// ones that cannot be shown are counted and named rather than dropped.
import test from "node:test";
import assert from "node:assert/strict";
import {
  buildExport, placementOf, isImage, isPdf, prettySize,
  type ExportTask, type ExportAttachment,
} from "@/lib/tasks-export";

const file = (file_name: string, mime_type: string | null = null): ExportAttachment =>
  ({ path: `p/${file_name}`, file_name, mime_type, size_bytes: 2048 });

const task = (over: Partial<ExportTask> = {}): ExportTask => ({
  id: "t1", description: "Chase the bank about the FD maturity",
  task_date: "2026-12-01", due_date: null, done: false,
  assigned_to: "", created_by: "Jermaine Aaron", done_by: "",
  attachments: [], ...over,
});

const NOON = new Date("2026-12-29T12:00:00");

// ── What each format can hold ────────────────────────────────────────────

test("an image is a picture in either document", () => {
  for (const f of [file("scan.PNG"), file("photo.jpg"), file("x", "image/webp")]) {
    assert.equal(isImage(f), true, f.file_name);
    assert.equal(placementOf(f, "pdf"), "picture");
    assert.equal(placementOf(f, "doc"), "picture");
  }
});

test("a PDF is appended to a PDF and only named in a Word document", () => {
  // Word has nowhere to put one. Saying so is the whole point of this file.
  const f = file("letter.pdf", "application/pdf");
  assert.equal(isPdf(f), true);
  assert.equal(placementOf(f, "pdf"), "appended");
  assert.equal(placementOf(f, "doc"), "listed");
});

test("a spreadsheet goes into neither", () => {
  for (const f of [file("figures.xlsx"), file("notes.docx"), file("data.csv")]) {
    assert.equal(placementOf(f, "pdf"), "listed", f.file_name);
    assert.equal(placementOf(f, "doc"), "listed", f.file_name);
  }
});

// ── What the sheet says about itself ─────────────────────────────────────

test("the summary counts what is outstanding and what is late", () => {
  const m = buildExport([
    task({ id: "a", due_date: "2026-12-20" }),
    task({ id: "b", due_date: "2027-01-10" }),
    task({ id: "c", done: true }),
  ], "pdf", { preparedFor: "Jermaine", now: NOON });
  assert.equal(m.summary, "2 outstanding · 1 overdue · 1 done");
});

test("a deadline today is not overdue", () => {
  const m = buildExport([task({ due_date: "2026-12-29" })], "pdf",
    { preparedFor: "J", now: NOON });
  assert.equal(m.summary, "1 outstanding");
});

test("the files that cannot be included are counted on the sheet", () => {
  // The failure this is written against: a printed list that promises seven
  // files and silently carries four.
  const m = buildExport([task({
    attachments: [file("a.png"), file("b.pdf", "application/pdf"), file("c.xlsx")],
  })], "doc", { preparedFor: "J", now: NOON });
  assert.match(m.summary, /3 files/);
  assert.match(m.summary, /2 named but not included/, "the PDF and the spreadsheet");
});

test("the same list as a PDF carries one more of them", () => {
  const attachments = [file("a.png"), file("b.pdf", "application/pdf"), file("c.xlsx")];
  const m = buildExport([task({ attachments })], "pdf", { preparedFor: "J", now: NOON });
  assert.match(m.summary, /1 named but not included/, "only the spreadsheet");
  assert.deepEqual(m.files.map(f => f.placement), ["picture", "appended", "listed"]);
});

test("nothing is said about files when there are none", () => {
  const m = buildExport([task()], "pdf", { preparedFor: "J", now: NOON });
  assert.equal(m.summary, "1 outstanding");
});

// ── The shape of it ──────────────────────────────────────────────────────

test("done can be left out altogether", () => {
  const rows = [task({ id: "a" }), task({ id: "b", done: true })];
  const m = buildExport(rows, "pdf", { preparedFor: "J", now: NOON, includeDone: false });
  assert.equal(m.done.length, 0);
  assert.equal(m.summary, "1 outstanding");
});

test("every file knows which task it belongs to", () => {
  const m = buildExport([
    task({ id: "a", attachments: [file("one.png")] }),
    task({ id: "b", attachments: [file("two.png")] }),
  ], "pdf", { preparedFor: "J", now: NOON });
  assert.deepEqual(m.files.map(f => f.task.id), ["a", "b"]);
});

test("sizes read the way somebody would say them", () => {
  assert.equal(prettySize(null), "");
  assert.equal(prettySize(900), "900 B");
  assert.equal(prettySize(2048), "2 KB");
  assert.equal(prettySize(3 * 1024 * 1024), "3.0 MB");
});
