// Salary statements as a PDF file.
import test from "node:test";
import assert from "node:assert/strict";
import { statementFileName, batchFileName, mergePdfs } from "@/lib/payroll/sheet-pdf-batch";

test("one person's file is named for them, their number and the year", () => {
  assert.equal(
    statementFileName({ full_name: "ADELINE LOW HUI CHING", emp_no: "EMP-177" }, 2026),
    "ADELINE_LOW_HUI_CHING_EMP-177_2026.pdf");
});

test("a name Windows would refuse is cleaned, not rejected", () => {
  // A/P is written with a slash on half the directory.
  assert.equal(statementFileName({ full_name: "AMELIA A/P JALI", emp_no: "EMP-156" }, 2026),
    "AMELIA_AP_JALI_EMP-156_2026.pdf");
});

test("a record with nothing to name it still produces a file name", () => {
  assert.equal(statementFileName({ full_name: null, emp_no: null }, 2026), "Statement_2026.pdf");
});

test("the stack carries its filter in the name", () => {
  // Two files called Salary_Statements_2026 in one folder tell you nothing.
  assert.equal(batchFileName(2026, 12, "Pastor"), "Salary_Statements_2026_Pastor_12.pdf");
  assert.equal(batchFileName(2026, 85, null), "Salary_Statements_2026_85.pdf");
  // The archive of one file per employee takes the same name, so the two
  // sit beside each other in a folder and say which is which.
  assert.equal(batchFileName(2026, 85, null, "zip"), "Salary_Statements_2026_85.zip");
  assert.equal(batchFileName(2026, 12, "Pastor", "zip"), "Salary_Statements_2026_Pastor_12.zip");
});

test("a filter note full of punctuation becomes a usable name", () => {
  assert.equal(batchFileName(2026, 3, "Pastor · Office · sorted by Salary"),
    "Salary_Statements_2026_Pastor_Office_sorted_by_Salary_3.pdf");
});

// ── The binding ──────────────────────────────────────────────────────────

/** A real one-page PDF carrying a line of text, so merges can be counted. */
async function onePage(label: string): Promise<Blob> {
  const { PDFDocument } = await import("pdf-lib");
  const doc = await PDFDocument.create();
  doc.addPage([200, 100]).drawText(label, { x: 10, y: 50, size: 12 });
  const bytes = await doc.save();
  return new Blob([bytes.slice().buffer as ArrayBuffer], { type: "application/pdf" });
}

async function pageCount(blob: Blob): Promise<number> {
  const { PDFDocument } = await import("pdf-lib");
  return (await PDFDocument.load(await blob.arrayBuffer())).getPageCount();
}

test("three statements bind into a three-page file", async () => {
  const merged = await mergePdfs([await onePage("A"), await onePage("B"), await onePage("C")]);
  assert.equal(await pageCount(merged), 3);
  assert.equal(merged.type, "application/pdf");
});

test("a single statement is handed back untouched", async () => {
  // Re-binding one page is work that can only lose something.
  const one = await onePage("A");
  assert.equal(await mergePdfs([one]), one);
});

test("a merged file is a valid PDF, not a truncated one", async () => {
  // pdf-lib hands back a view that may sit inside a larger buffer; binding
  // it without the slice produces a file that opens with trailing rubbish.
  const merged = await mergePdfs([await onePage("A"), await onePage("B")]);
  const head = new TextDecoder().decode((await merged.arrayBuffer()).slice(0, 5));
  assert.equal(head, "%PDF-");
  assert.ok(merged.size > 0);
});
