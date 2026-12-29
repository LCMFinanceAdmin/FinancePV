// What the employee profile band says, and to whom.
//
// `profileRows` is one definition with two readers: the statement on screen
// and the PDF that goes out on WhatsApp. The module exists because those two
// had drifted apart once already -- the screen gained the service line, the
// EPF number and the bank while the attachment an employee received still
// carried a date commenced and nothing else.
//
// So the readers may differ in exactly one direction, and only by
// declaration: the paper drops the cells marked `screenOnly`. These tests pin
// that, and pin the list of cells that are NOT marked, because a field added
// without a thought about the person holding the printout is how the drift
// started.
//
// Every value below is invented.
import test from "node:test";
import assert from "node:assert/strict";
import { profileRows, type ProfileCell } from "@/lib/payroll/statement-profile";
import type { PayrollEmployee } from "@/lib/types";

const EMP = {
  id: "e1", emp_no: "EMP-001", full_name: "A PERSON",
  designation: "PASTOR", ic_no: "900101-01-0001", dob: "1990-01-01",
  date_commenced: "2020-01-01", marital_status: "Single", spouse_working: false,
  epf_no: "12345678", bank_name: "Maybank", bank_acct: "1111",
  posting_type: "CHURCH", church_name: "Somewhere Lutheran Church",
  department: null, phone_no: null,
} as unknown as PayrollEmployee;

const flat = (rows: ProfileCell[][]) => rows.flat();
const labels = (rows: ProfileCell[][]) => flat(rows).map(c => c.label);
/** What the PDF keeps -- yearly-sheet-pdf applies exactly this. */
const printed = (rows: ProfileCell[][]) =>
  rows.map(cs => cs.filter(c => !c.screenOnly)).filter(cs => cs.length > 0);

test("the screen carries the posting and the paper does not", () => {
  const rows = profileRows(EMP, null, []);
  assert.ok(labels(rows).includes("Posting"),
    "the internal view keeps the one-line posting");
  assert.ok(!labels(printed(rows)).includes("Posting"),
    "the sheet an employee is handed does not repeat what the POSTINGS band says");
});

test("dropping the posting leaves no empty band behind", () => {
  // Its row holds the date of birth as well, so the row survives -- but a
  // renderer that filtered cells without dropping emptied rows would print a
  // blank band, and the filter is written to handle that.
  const rows = printed(profileRows(EMP, null, []));
  for (const cells of rows) assert.ok(cells.length > 0);
  assert.ok(labels(rows).includes("Date of Birth"),
    "the date of birth stays, in the slot the posting left");
});

test("the posting is the only thing kept off the paper", () => {
  // Everything else a statement says about somebody is on both. If a new
  // field is marked `screenOnly`, this test is where that choice gets made
  // deliberately rather than in passing.
  const rows = profileRows(EMP, null, []);
  const held = flat(rows).filter(c => c.screenOnly).map(c => c.label);
  assert.deepEqual(held, ["Posting"]);
});

test("the paper still carries everything the attachment once lacked", () => {
  // The drift this module was written to end: these four were on the wall and
  // missing from the PDF. Whatever else changes, they are on both.
  const onPaper = labels(printed(profileRows(EMP, null, [])));
  for (const label of ["With LCM since", "EPF No.", "Bank", "IC No."]) {
    assert.ok(onPaper.includes(label), `${label} must reach the employee`);
  }
});

test("a posting nobody has recorded is still only a screen matter", () => {
  // The case that prompted this: posting_type unset prints an em dash, which
  // reads on a payslip as though the church did not know where somebody
  // works. It stays out of the paper whether it is filled or not.
  const blank = {
    ...EMP, posting_type: null, church_name: null, department: null,
  } as unknown as PayrollEmployee;
  const rows = profileRows(blank, null, []);
  const posting = flat(rows).find(c => c.label === "Posting");
  assert.equal(posting?.value, "\u2014");
  assert.ok(!labels(printed(rows)).includes("Posting"));
});
