// What the statement says under its table, and to whom.
//
// The companion to statement-profile.test, written after the same fault was
// found a second time in the notes. Rendering both sheets from one fixture
// and diffing the text turned up four notes that said the same thing in
// different words and two that existed only on the paper an employee
// receives -- the probation note and the one explaining what UNPAID is
// charged on. Finance reading the screen saw less than the employee did.
//
// `statementNotes` is now the only place that prose is written, so these
// pin what it says and when. The last test is the one that matters most: it
// reads both renderers and fails if either starts writing notes of its own
// again, which is how the drift happened in the first place.
//
// Every value below is invented.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { statementNotes, type StatementNotesInput } from "@/lib/payroll/statement-notes";

const BARE: StatementNotesInput = {
  effMonth: 1, confirmedOn: null, anyProbationMonth: false,
  hasEpl: false, hasPtptn: false, hasUnpaid: false,
  ptptnClosing: null, allowanceColumns: 0, deductionColumns: 0,
};
const keys = (i: Partial<StatementNotesInput>) =>
  statementNotes({ ...BARE, ...i }).map(n => n.key);
const textOf = (i: Partial<StatementNotesInput>, key: string) =>
  statementNotes({ ...BARE, ...i }).find(n => n.key === key)?.text;

test("a sheet with nothing on it still says what the figures rest on", () => {
  const notes = statementNotes(BARE);
  assert.deepEqual(notes.map(n => n.key), ["basis"]);
  assert.match(notes[0]!.text, /EPF \/ SOCSO \/ EIS auto-calculated/);
  assert.match(notes[0]!.text, /Increment effective from JAN\.$/);
});

test("the increment month is the one passed, not January", () => {
  assert.match(textOf({ effMonth: 7 }, "basis")!, /from JUL\.$/);
});

test("the probation note needs both a confirmation and a month on probation", () => {
  // A confirmation date alone says nothing about this year's sheet: somebody
  // confirmed years ago has no degree sign on any row to explain.
  assert.ok(!keys({ confirmedOn: "2026-06-01" }).includes("probation"));
  assert.ok(!keys({ anyProbationMonth: true }).includes("probation"));
  const both = { confirmedOn: "2026-06-01", anyProbationMonth: true };
  assert.ok(keys(both).includes("probation"));
  assert.match(textOf(both, "probation")!, /the confirmation, not a correction/);
});

test("PTPTN carries the year-end balance only when one was advised", () => {
  assert.match(textOf({ hasPtptn: true, ptptnClosing: 8200 }, "ptptn")!,
    /Our record of the debt at year end: RM 8,200\.00\./);
  assert.ok(!textOf({ hasPtptn: true }, "ptptn")!.includes("year end"));
  // Nothing owed is a figure, not an absence, and is worth printing.
  assert.match(textOf({ hasPtptn: true, ptptnClosing: 0 }, "ptptn")!, /RM 0\.00\./);
});

test("a column earns its note and nothing else does", () => {
  assert.deepEqual(keys({ hasEpl: true, hasPtptn: true, hasUnpaid: true }),
    ["basis", "epl", "ptptn", "unpaid"]);
  assert.deepEqual(keys({ allowanceColumns: 2 }), ["basis", "allowanceCols"]);
  assert.deepEqual(keys({ deductionColumns: 1 }), ["basis", "deductionCols"]);
});

test("unpaid leave is explained as charged on gross, after the statutory figures", () => {
  const t = textOf({ hasUnpaid: true }, "unpaid")!;
  assert.match(t, /gross over its calendar days/);
  assert.match(t, /after EPF, SOCSO and EIS, which stay on the full wage/);
});

test("tone is declared, so a renderer never has to read the words", () => {
  const all = statementNotes({ ...BARE, hasEpl: true, hasPtptn: true,
    hasUnpaid: true, allowanceColumns: 1, deductionColumns: 1 });
  assert.equal(all.find(n => n.key === "allowanceCols")!.tone, "allowance");
  for (const k of ["epl", "ptptn", "unpaid", "deductionCols"]) {
    assert.equal(all.find(n => n.key === k)!.tone, "deduction", k);
  }
  assert.equal(all.find(n => n.key === "basis")!.tone, "plain");
  assert.equal(new Set(all.map(n => n.key)).size, all.length, "keys are unique");
});

test("neither renderer writes a note of its own", () => {
  // The guard. Both files once held this prose and it drifted; if a phrase
  // from a note reappears in a component, the words have two homes again.
  const prose = [
    "auto-calculated", "loan repayment", "LCM is not the lender",
    "days taken without pay", "special allowances", "additional deductions",
    "not a correction",
  ];
  for (const f of ["components/payroll/yearly-sheet-view.tsx",
                   "components/payroll/yearly-sheet-pdf.tsx"]) {
    const src = readFileSync(f, "utf8");
    assert.ok(src.includes("statementNotes("), `${f} should ask for the notes`);
    for (const p of prose) {
      assert.ok(!src.includes(p), `${f} writes its own note: "${p}"`);
    }
  }
});
