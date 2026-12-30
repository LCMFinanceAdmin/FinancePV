import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  arrearsBetween, salariesAsRevised, arrearsPeriod,
} from "@/lib/payroll/salary-arrears";
import type { YearSheetEngine } from "@/lib/payroll/year-sheet-records";
import type { PayrollSalary } from "@/lib/types";

/** A built line, with only the fields the difference is taken over. */
const line = (gross: number, net = gross, extra: Partial<{
  epfEe: number; epfEr: number; socsoEe: number; socsoEr: number;
  skbbk: number; eisEe: number; eisEr: number; pcb: number; cost: number;
}> = {}) => ({
  gross,
  epf: { ee: extra.epfEe ?? 0, er: extra.epfEr ?? 0 },
  socso: { ee: extra.socsoEe ?? 0, er: extra.socsoEr ?? 0 },
  eis: { ee: extra.eisEe ?? 0, er: extra.eisEr ?? 0 },
  skbbk: extra.skbbk ?? 0,
  pcb: extra.pcb ?? 0,
  net,
  totalLcmPayment: extra.cost ?? gross,
});

const sheet = (months: unknown[], thirteenth: unknown = null) =>
  ({ monthLines: months, thirteenth } as unknown as YearSheetEngine);

const salary = (from: string, basic: number): PayrollSalary =>
  ({ id: from, employee_id: "e", effective_from: from, base_salary: basic } as PayrollSalary);

test("the arrears is the difference, month by month", () => {
  const was = sheet([...Array(12)].map(() => line(1000)));
  const should = sheet([...Array(12)].map(() => line(1100)));
  const a = arrearsBetween(was, should);
  assert.equal(a.lines.length, 12);
  assert.equal(a.total.gross, 1200);
  assert.equal(a.total.net, 1200);
});

test("a month that did not change is not owed, and is not listed", () => {
  // Raised from July only: the first half matches and says nothing.
  const was = sheet([...Array(12)].map(() => line(1000)));
  const should = sheet([...Array(12)].map((_, i) => line(i >= 6 ? 1100 : 1000)));
  const a = arrearsBetween(was, should);
  assert.equal(a.lines.length, 6);
  assert.equal(a.lines[0]!.label, "July");
  assert.equal(a.total.gross, 600);
});

test("fromMonth trims the report without changing the answer", () => {
  const was = sheet([...Array(12)].map(() => line(1000)));
  const should = sheet([...Array(12)].map((_, i) => line(i >= 9 ? 1350 : 1000)));
  const all = arrearsBetween(was, should);
  const trimmed = arrearsBetween(was, should, 10);
  assert.equal(all.total.gross, trimmed.total.gross);
  assert.equal(all.lines.length, trimmed.lines.length);
});

test("the thirteenth month is owed too, and says so", () => {
  const flat = [...Array(12)].map(() => line(1000));
  const a = arrearsBetween(sheet(flat, line(1000)), sheet(flat, line(1350)));
  assert.equal(a.lines.length, 1);
  assert.equal(a.lines[0]!.label, "Thirteenth month");
  assert.equal(a.lines[0]!.month, 13);
  assert.equal(a.total.gross, 350);
});

test("a thirteenth month newly due is owed in full", () => {
  // Nothing on record, because at the old basic no thirteenth was payable.
  const flat = [...Array(12)].map(() => line(1000));
  const a = arrearsBetween(sheet(flat, null), sheet(flat, line(1350, 1200)));
  assert.equal(a.total.gross, 1350);
  assert.equal(a.total.net, 1200);
});

test("every statutory line is differenced, not just the gross", () => {
  const was = sheet([line(1000, 880, { epfEe: 110, epfEr: 130, socsoEe: 5, socsoEr: 17, skbbk: 7, eisEe: 2, eisEr: 2, pcb: 10, cost: 1149 })]);
  const should = sheet([line(1350, 1180, { epfEe: 149, epfEr: 176, socsoEe: 7, socsoEr: 24, skbbk: 10, eisEe: 3, eisEr: 3, pcb: 15, cost: 1553 })]);
  const { total } = arrearsBetween(was, should);
  assert.equal(total.gross, 350);
  assert.equal(total.epfEe, 39);
  assert.equal(total.epfEr, 46);
  assert.equal(total.socsoEe, 2);
  assert.equal(total.socsoEr, 7);
  assert.equal(total.skbbk, 3);
  assert.equal(total.eisEe, 1);
  assert.equal(total.pcb, 5);
  assert.equal(total.net, 300);
  assert.equal(total.cost, 404);
});

test("SKBBK is remitted with SOCSO, not on its own", () => {
  const was = sheet([line(1000)]);
  const should = sheet([line(1000, 1000, { socsoEe: 6, socsoEr: 21, skbbk: 9, epfEe: 160, epfEr: 232, eisEe: 2.4, eisEr: 2.4 })]);
  const { remit } = arrearsBetween(was, should);
  assert.equal(remit.socso, 36);   // 6 + 21 + 9
  assert.equal(remit.epf, 392);
  assert.equal(remit.eis, 4.8);
});

test("nothing owed reads as nothing owed, not as a zero payment", () => {
  const flat = [...Array(12)].map(() => line(1000));
  const a = arrearsBetween(sheet(flat), sheet(flat));
  assert.equal(a.lines.length, 0);
  assert.equal(a.total.net, 0);
});

test("the revision is dated from the day it should have run from", () => {
  const rows = [salary("2026-01-01", 2000), salary("2026-08-01", 2150)];
  const out = salariesAsRevised(rows, "2026-10-01", { base_salary: 2500 })!;
  assert.equal(out[0]!.effective_from, "2026-10-01");
  assert.equal(out[0]!.base_salary, 2500);
  // The rows it supersedes stay, whatever order they arrived in. The engine
  // reads the latest on or before a month, so erasing them would change
  // months before the correction -- and the loader hands them over newest
  // first, which is the opposite of the order written here.
  assert.equal(out.length, 3);
  for (const kept of ["2026-01-01", "2026-08-01"]) {
    assert.ok(out.some(r => r.effective_from === kept), `${kept} should survive`);
  }
});

test("it is the row in force that is rewritten, not the newest one", () => {
  // A later revision must not be the one copied: its figures were never in
  // force in the months being corrected.
  const rows = [salary("2026-01-01", 2000), salary("2026-11-01", 9999)];
  const out = salariesAsRevised(rows, "2026-06-01", { base_salary: 2500 })!;
  assert.equal(out[0]!.effective_from, "2026-06-01");
  assert.equal(out[0]!.base_salary, 2500);
});

test("nothing in force means there is nothing to correct", () => {
  assert.equal(salariesAsRevised([salary("2027-01-01", 2000)], "2026-10-01", {}), null);
  assert.equal(salariesAsRevised([], "2026-10-01", {}), null);
});

test("the period is worded from the months it covers", () => {
  const l = (label: string, month: number) =>
    ({ label, month, gross: 0, epfEe: 0, epfEr: 0, socsoEe: 0, socsoEr: 0,
       skbbk: 0, eisEe: 0, eisEr: 0, pcb: 0, net: 0, cost: 0 });
  assert.equal(arrearsPeriod([l("October", 10)], 2026), "October 2026");
  assert.equal(
    arrearsPeriod([l("October", 10), l("November", 11), l("December", 12)], 2026),
    "October\u2013December 2026");
  assert.equal(
    arrearsPeriod([l("October", 10), l("Thirteenth month", 13)], 2026),
    "October 2026 and the 2026 thirteenth month");
  assert.equal(arrearsPeriod([l("Thirteenth month", 13)], 2026),
    "the 2026 thirteenth month");
});

test("the script and the page both read the shared rule", () => {
  // Two readers, one definition. A second copy of this arithmetic is how a
  // figure quoted on the command line and a voucher raised in the app come
  // to disagree about what somebody is owed.
  for (const f of ["scripts/salary-arrears.ts", "app/(app)/payroll/corrections/page.tsx"]) {
    const src = readFileSync(f, "utf8");
    assert.ok(src.includes('from "@/lib/payroll/salary-arrears"'),
      `${f} should read the shared rule`);
    assert.ok(src.includes("arrearsBetween("), `${f} should take the difference through it`);
  }
});

test("the voucher's date is Finance's to choose, not the clock's", () => {
  const page = readFileSync("app/(app)/payroll/corrections/page.tsx", "utf8");

  // Arrears are paid in a later year than the one they correct -- that is
  // what makes them arrears -- and a closed book is closed. Stamped with the
  // clock, a correction raised on 30 December fell inside the very year it
  // was keeping out of.
  assert.doesNotMatch(page, /const pvDate = today\(\)/,
    "the voucher must not take its date from the clock at the point of raising");
  assert.match(page, /const \[pvDate, setPvDate\] = useState\(today\(\)\)/,
    "it should be state, starting at today, that Finance can change");
  assert.match(page, /type="date" value=\{pvDate\}/,
    "and there should be a date field bound to it");

  // Warned about, not refused: a correction found in March, for March, is a
  // real thing, and refusing it would be the worse error.
  assert.match(page, /inCorrectedYear/,
    "a date inside the year being corrected should be flagged");
});

test("the voucher's status is read from the voucher, not kept on the correction", () => {
  const page = readFileSync("app/(app)/payroll/corrections/page.tsx", "utf8");
  const types = readFileSync("lib/types.ts", "utf8");
  const row = types.slice(
    types.indexOf("export interface PayrollSalaryCorrection {"),
    types.indexOf("export interface PayrollSalaryCorrectionWithVoucher"));

  // 329 wrote the voucher's status onto the correction once and never again.
  // The first one raised in production was wrong by the same afternoon --
  // PENDING on the row while the voucher already read REVIEWED, because a
  // Finance Executive raised it and Finance Review passes straight through --
  // and every step after it, the GM, the signatories, paid, would have left
  // the copy further behind. Migration 334 took the column out.
  assert.doesNotMatch(page, /pv_status/,
    "nothing should write a copy of the voucher's status onto the correction");
  assert.doesNotMatch(row, /^\s*pv_status\s*[?:]/m,
    "and there should be no column left for one to be written to");

  // Read instead, on the id, each time the list is drawn.
  // Tolerant of which columns come along -- the voucher's amount joined this
  // query later, to tell a correction out of step with its payment -- and not
  // of where the status comes from, which is the point.
  assert.match(page, /from\("pvs"\)\.select\("id,status[^"]*"\)\.in\("id", pvIds\)/,
    "the list should read the live status from pvs on pv_id");

  // pv_no stays on the row. A hard-deleted voucher leaves the join nothing to
  // find, and a correction that cannot name what paid it is the thing 329 was
  // written to prevent.
  assert.match(page, /pv_no: result\.pv_no/,
    "the voucher's number is still recorded against the correction");
});

test("a correction can be amended, and the amendment goes through the engine", () => {
  const page = readFileSync("app/(app)/payroll/corrections/page.tsx", "utf8");
  const types = readFileSync("lib/types.ts", "utf8");

  // Amending is re-asking, not re-typing. One correction was raised from
  // October when it should have run from November, and the fix for that is to
  // put the same question to the engine with the month changed -- not to edit
  // eleven figures by hand and hope they still add up to the breakdown.
  assert.match(page, /function beginAmend\(/,
    "a correction already on record should be reopenable");
  assert.match(page, /function saveAmendment\(/,
    "and the re-worked answer writable over it");

  // The two basics the engine was given live on the row, so the question can
  // be put again rather than read back out of the basis sentence.
  for (const f of ["was_basic", "should_be"]) {
    assert.match(types, new RegExp(`${f}: number \\| null`), `${f} belongs on the row`);
    assert.match(page, new RegExp(`${f}: w\\.`), `${f} should be recorded, raised or amended`);
  }

  // An UPDATE the policy refuses returns no error and no rows -- on screen, a
  // save that simply did not happen. Counted rather than trusted.
  assert.match(page, /\.eq\("id", c\.id\)\.select\("id"\)/,
    "the amendment should count the rows it moved");
  assert.match(page, /saved\.length === 0/,
    "and say so when the database refused it silently");

  // The voucher is not amended from here: that is done on the voucher's own
  // page, where admin-action records the figure that moved and clears a
  // signature given for the old one. Until somebody does it the record and the
  // payment disagree, and the page is what knows.
  assert.match(page, /const outOfStep = /,
    "a correction out of step with its voucher should be flagged");
  assert.doesNotMatch(page, /from\("pvs"\)\.update\(/,
    "nothing here may change a voucher's amount behind admin-action's back");
});
