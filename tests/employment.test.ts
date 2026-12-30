import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  hasLeftBy, stillOnStrength, isLeaving, isLeavingStatus, leavingNote,
  EMPLOYMENT_STATUSES, LEAVING_STATUSES,
} from "@/lib/payroll/employment";
import { owedForRunMonth } from "@/lib/payroll/calc";

const active = { status: "ACTIVE", resigned_date: null };
const resignedApril = { status: "RESIGNED", resigned_date: "2026-04-30" };
const retiringMarch = { status: "RETIRED", resigned_date: "2027-03-31" };
const goneNoDate = { status: "RESIGNED", resigned_date: null };

test("somebody still here is still here", () => {
  assert.equal(hasLeftBy(active, "2026-04-30"), false);
  assert.equal(stillOnStrength(active, "2099-01-01"), true);
  assert.equal(isLeaving(active, "2026-01-01"), false);
  assert.equal(leavingNote(active), null);
});

test("the day they leave is worked, so it counts", () => {
  // The same rule monthDays applies when it prorates a leaving month. Off by
  // one here and the last day's pay disappears from the statement.
  assert.equal(hasLeftBy(resignedApril, "2026-04-30"), false, "their last day");
  assert.equal(hasLeftBy(resignedApril, "2026-05-01"), true, "the day after");
});

test("a leaving date that has not arrived is somebody still on the payroll", () => {
  // The whole point of recording a retirement months ahead. Read as a flag,
  // this person drops off the payroll the moment the status is keyed.
  assert.equal(stillOnStrength(retiringMarch, "2026-12-30"), true);
  assert.equal(isLeaving(retiringMarch, "2026-12-30"), true);
  assert.equal(stillOnStrength(retiringMarch, "2027-04-01"), false);
  assert.equal(isLeaving(retiringMarch, "2027-04-01"), false);
});

test("a leaving status with no date reads as gone", () => {
  // Not because a missing date means anything, but because the alternative
  // is paying a wage against a record that says somebody has left.
  assert.equal(hasLeftBy(goneNoDate, "2020-01-01"), true);
  assert.equal(stillOnStrength(goneNoDate), false);
  assert.match(leavingNote(goneNoDate) ?? "", /no date recorded/);
});

test("the note is in the tense the date calls for", () => {
  // "Retired 31 Mar 2027" written in December reads as wrong, and the reader
  // cannot tell whether the word or the date is the mistake.
  assert.match(leavingNote(retiringMarch, "2026-12-30") ?? "", /^Retires 31 Mar 2027$/);
  assert.match(leavingNote(retiringMarch, "2027-06-01") ?? "", /^Retired 31 Mar 2027$/);
  assert.match(leavingNote(resignedApril, "2026-12-30") ?? "", /^Resigned 30 Apr 2026$/);
  assert.match(leavingNote(resignedApril, "2026-01-01") ?? "", /^Leaves 30 Apr 2026$/);
});

test("retirement and resignation are both ways of leaving", () => {
  assert.equal(isLeavingStatus("RESIGNED"), true);
  assert.equal(isLeavingStatus("RETIRED"), true);
  assert.equal(isLeavingStatus("ACTIVE"), false);
  assert.equal(isLeavingStatus("SOMETHING_ELSE"), false);
  // The dropdown offers exactly what the rule understands, or a status can
  // be set that nothing downstream knows how to read.
  assert.deepEqual(
    EMPLOYMENT_STATUSES.map(o => o.key).slice().sort(),
    ["ACTIVE", ...LEAVING_STATUSES].slice().sort(),
  );
});

test("the payroll run stops for a retirement exactly as it does for a resignation", () => {
  // The reason differs, the arithmetic does not. Left reading RESIGNED
  // alone, adding retirement to the dropdown would have dropped a retiree
  // out of every run the moment the status was keyed.
  const commenced = "2010-01-01";
  for (const status of LEAVING_STATUSES) {
    const emp = { status, date_commenced: commenced, resigned_date: "2026-04-30" };
    assert.equal(owedForRunMonth(emp, 2026, 4), true, `${status}: paid to the last day`);
    assert.equal(owedForRunMonth(emp, 2026, 5), false, `${status}: nothing after`);
    // The 13th belongs to the year, not a month of it, so a leaver is still
    // in its population; how much it earns them is thirteenthMonthFor's.
    assert.equal(owedForRunMonth(emp, 2026, 13), true, `${status}: in the bonus population`);
  }
});

test("a future-dated leaver is still paid every month up to the day", () => {
  const emp = { status: "RETIRED", date_commenced: "2010-01-01", resigned_date: "2027-03-31" };
  for (const m of [1, 2, 3]) assert.equal(owedForRunMonth(emp, 2027, m), true, `month ${m}`);
  for (const m of [4, 12]) assert.equal(owedForRunMonth(emp, 2027, m), false, `month ${m}`);
});

test("the sheet verifier checks the people who left", () => {
  // It read status = 'ACTIVE', so somebody who resigned in April had their
  // January-to-April pay checked by nothing at all, while the verifier
  // reported that every sheet added up.
  const sql = readFileSync("scripts/verify-year-sheet.sql", "utf8");
  const employees = sql.slice(sql.indexOf("'employees'"), sql.indexOf("'salaries'"));
  assert.doesNotMatch(employees, /status\s*=\s*'ACTIVE'/,
    "the dump must not hold leavers out of the population it verifies");
});

test("nothing that asks who is here today reads the raw flag", () => {
  // One definition, every reader. A page comparing status with "ACTIVE" is a
  // page that disagrees with the payroll run about the same person.
  for (const f of [
    "app/(app)/payroll/page.tsx",
    "app/(app)/payroll/loans/page.tsx",
    "app/(app)/payroll/corrections/page.tsx",
  ]) {
    const src = readFileSync(f, "utf8");
    assert.doesNotMatch(src, /e\.status === "ACTIVE"/, `${f} should ask stillOnStrength`);
    assert.doesNotMatch(src, /payroll_employees"\)[\s\S]{0,80}?\.eq\("status", "ACTIVE"\)/,
      `${f} should not filter employees to ACTIVE in the query either`);
  }
});
