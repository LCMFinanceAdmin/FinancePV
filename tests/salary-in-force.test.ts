// Which salary applies to a month.
//
// The run used to take whichever row had the latest date, whatever that date
// said, so a raise recorded in advance would have been paid early. These are
// about the date actually deciding.
import test from "node:test";
import assert from "node:assert/strict";
import {
  inForceFor, inForceByPerson, inForceOn, inForceOnByPerson, monthEnd,
} from "@/lib/payroll/salary-in-force";

const row = (effective_from: string, tag: string, created_at = "2026-01-01T00:00:00Z") =>
  ({ effective_from, tag, created_at });

const HISTORY = [
  row("2024-01-01", "on appointment"),
  row("2026-01-01", "2026 scale"),
  row("2027-01-01", "2027 scale, agreed early"),
];

test("the month gets the salary in force during it", () => {
  assert.equal(inForceFor(HISTORY, 2026, 6)?.tag, "2026 scale");
  assert.equal(inForceFor(HISTORY, 2025, 6)?.tag, "on appointment");
});

test("a salary agreed in advance is not paid early", () => {
  // The bug this fixes: December 2026 must not pay the January 2027 figure.
  assert.equal(inForceFor(HISTORY, 2026, 12)?.tag, "2026 scale");
  assert.equal(inForceFor(HISTORY, 2027, 1)?.tag, "2027 scale, agreed early");
});

test("a salary effective inside the month applies to that month", () => {
  // Somebody dating a rise the 21st of October means October — that is why
  // they chose October. The month is not split between two rates.
  const mid = [row("2026-01-01", "old"), row("2026-10-21", "new")];
  assert.equal(inForceFor(mid, 2026, 10)?.tag, "new");
  assert.equal(inForceFor(mid, 2026, 9)?.tag, "old");
});

test("the first day and the last day of a month both count as that month", () => {
  assert.equal(inForceFor([row("2026-03-01", "first")], 2026, 3)?.tag, "first");
  assert.equal(inForceFor([row("2026-03-31", "last")], 2026, 3)?.tag, "last");
  assert.equal(inForceFor([row("2026-04-01", "next")], 2026, 3), null);
});

test("February is handled on its own length, leap year included", () => {
  assert.equal(monthEnd(2026, 2), "2026-02-28");
  assert.equal(monthEnd(2028, 2), "2028-02-29");
  assert.equal(inForceFor([row("2028-02-29", "leap")], 2028, 2)?.tag, "leap");
});

test("nothing in force yet is null, not the earliest row", () => {
  // Somebody whose first salary starts in March has no salary in February,
  // and paying them March's figure would be inventing one.
  assert.equal(inForceFor([row("2026-03-01", "starts in March")], 2026, 2), null);
  assert.equal(inForceFor([], 2026, 6), null);
});

test("two versions dated the same day: the one recorded later wins", () => {
  // A correction entered afterwards is the one that was meant.
  const same = [
    row("2026-05-01", "first attempt", "2026-04-28T09:00:00Z"),
    row("2026-05-01", "corrected",     "2026-04-28T15:00:00Z"),
  ];
  assert.equal(inForceFor(same, 2026, 5)?.tag, "corrected");
  assert.equal(inForceFor([...same].reverse(), 2026, 5)?.tag, "corrected");
});

test("the 13th month is paid against December", () => {
  assert.equal(monthEnd(2026, 13), "2026-12-31");
  assert.equal(inForceFor(HISTORY, 2026, 13)?.tag, "2026 scale");
  // And not against the following January.
  assert.notEqual(inForceFor(HISTORY, 2026, 13)?.tag, "2027 scale, agreed early");
});

test("each person gets their own, and somebody with none is left out", () => {
  const rows = [
    { employee_id: "a", effective_from: "2026-01-01", tag: "a-2026", created_at: "" },
    { employee_id: "a", effective_from: "2027-01-01", tag: "a-2027", created_at: "" },
    { employee_id: "b", effective_from: "2024-06-01", tag: "b-2024", created_at: "" },
    { employee_id: "c", effective_from: "2027-06-01", tag: "c-future", created_at: "" },
  ];
  const held = inForceByPerson(rows, r => r.employee_id, 2026, 6);
  assert.equal(held.a?.tag, "a-2026");
  assert.equal(held.b?.tag, "b-2024");
  // c's salary has not started, so c is absent rather than present with a
  // figure they are not on yet.
  assert.ok(!("c" in held));
});

test("the order rows arrive in does not matter", () => {
  assert.equal(inForceFor([...HISTORY].reverse(), 2026, 6)?.tag, "2026 scale");
});

// ---------------------------------------------------------------------------
// The yearly sheet's version of the question
//
// A run must not pay a salary that had not taken effect. A yearly sheet shows
// a year that mostly happened before this system held the figures, so the two
// want different answers for a month with nothing in force.
// ---------------------------------------------------------------------------
import { inForceOrEarliest } from "@/lib/payroll/salary-in-force";

// EMP-070 as the records actually stand: an import effective 1 August 2026,
// then a rise on 1 November for a doctorate. He has been employed since 2006.
const IMPORTED = [
  { effective_from: "2026-08-01", base: 6120, created_at: "" },
  { effective_from: "2026-11-01", base: 6670, created_at: "" },
];

test("the rise shows in the months it was effective for, and no earlier", () => {
  // The bug: the sheet put 6,670 against every month of 2026, so a rise
  // effective in November read as though it had been paid since January.
  for (const m of [11, 12]) {
    assert.equal(inForceOrEarliest(IMPORTED, 2026, m)?.base, 6670, `month ${m}`);
  }
  for (const m of [8, 9, 10]) {
    assert.equal(inForceOrEarliest(IMPORTED, 2026, m)?.base, 6120, `month ${m}`);
  }
});

test("months before anything on record stand at the earliest figure held", () => {
  // An import brings one run's worth of history across, so a record effective
  // in August does not mean he was unpaid from January to July. Emptying
  // those months would be a different wrong answer, and a louder one.
  for (const m of [1, 5, 7]) {
    assert.equal(inForceOrEarliest(IMPORTED, 2026, m)?.base, 6120, `month ${m}`);
  }
  // Which a run must not do: there it is nothing, and nothing is correct.
  assert.equal(inForceFor(IMPORTED, 2026, 1), null);
});

test("the 13th month follows December", () => {
  assert.equal(inForceOrEarliest(IMPORTED, 2026, 13)?.base, 6670);
});

test("the earliest is found whatever order the rows arrive in", () => {
  assert.equal(inForceOrEarliest([...IMPORTED].reverse(), 2026, 3)?.base, 6120);
});

test("no records at all is still nothing", () => {
  assert.equal(inForceOrEarliest([], 2026, 6), null);
});

test("a later year still reads the latest, not the earliest", () => {
  assert.equal(inForceOrEarliest(IMPORTED, 2027, 6)?.base, 6670);
});

test("the stand-in row is the correction, not the row it replaced", () => {
  // Both dated the same day, the second keyed in November to correct the
  // first. Months before August have no row in force, so one of these stands
  // in for them -- and it has to be the correction. Picking the superseded
  // row read one salary two ways in the same year: 7,310 for January to July
  // and 5,990 from August, off a record that says 5,990 all along.
  //
  // Which one it picked came down to the order the query returned them in,
  // which nothing guarantees. It was found on a real 13th month that came to
  // RM 6,771.67 where the record says RM 4,800.
  const superseded = { effective_from: "2026-08-01", created_at: "2026-08-24T14:28:58", base: 7310 };
  const correction = { effective_from: "2026-08-01", created_at: "2026-11-24T07:56:53", base: 5990 };
  for (const rows of [[superseded, correction], [correction, superseded]])
    for (const month of [1, 7, 8, 12])
      assert.equal(inForceOrEarliest(rows, 2026, month)?.base, 5990,
        `month ${month} takes the correction whatever order the rows arrive in`);
});

test("a genuinely earlier row still wins over a later-keyed one", () => {
  // The tie-break is only for rows sharing a date. An earlier effective date
  // is still earlier, however recently somebody keyed it.
  const earlier = { effective_from: "2024-01-01", created_at: "2026-11-24T00:00:00", base: 1000 };
  const later = { effective_from: "2026-08-01", created_at: "2026-08-24T00:00:00", base: 5990 };
  assert.equal(inForceOrEarliest([later, earlier], 2023, 5)?.base, 1000);
});

// ── In force on a day, not a month ───────────────────────────────────────
//
// The registers page asks the question of a date, because a register quoting
// the figures as at the 10th must not show a rise dated the 21st. It used to
// ask it by hand, taking the last row an ascending query returned, which is
// the shared rule only until two rows share a date.

test("a day cutoff does not reach a rise later in its own month", () => {
  const rows = [
    { effective_from: "2026-01-01", tag: "before" },
    { effective_from: "2026-10-21", tag: "the rise" },
  ];
  assert.equal(inForceOn(rows, "2026-10-10")?.tag, "before");
  assert.equal(inForceOn(rows, "2026-10-21")?.tag, "the rise", "the day itself counts");
  // And the month form still takes the whole month, which is its own rule.
  assert.equal(inForceFor(rows, 2026, 10)?.tag, "the rise");
});

test("nothing in force yet is null, not the earliest", () => {
  assert.equal(inForceOn([{ effective_from: "2026-05-01", tag: "first" }], "2026-04-30"), null);
});

test("two rows dated the same day: the one recorded later wins", () => {
  // EMP-213's real shape. A 0.00 was recorded thirteen minutes before the
  // figure, both effective the same day. Picking by query order meant a
  // register, a payslip or the people list could show nought for somebody
  // paid 2,500 -- and could show it differently on the next reload.
  const rows = [
    { effective_from: "2026-11-01", created_at: "2026-11-20T01:01:00Z", base: 0 },
    { effective_from: "2026-11-01", created_at: "2026-11-20T01:13:00Z", base: 2500 },
  ];
  assert.equal(inForceOn(rows, "2026-12-31")?.base, 2500);
  // Whichever order they arrive in.
  assert.equal(inForceOn([...rows].reverse(), "2026-12-31")?.base, 2500);
});

test("the same tie-break, asked by month and by day, agrees", () => {
  const rows = [
    { effective_from: "2026-08-01", created_at: "2026-08-24T00:00:00Z", base: 7310 },
    { effective_from: "2026-08-01", created_at: "2026-11-24T00:00:00Z", base: 5990 },
  ];
  assert.equal(inForceFor(rows, 2026, 9)?.base, 5990);
  assert.equal(inForceOn(rows, monthEnd(2026, 9))?.base, 5990);
  assert.equal(inForceOn(rows, "2026-09-10")?.base, 5990);
});

test("by person, on a day, keeps people apart", () => {
  const rows = [
    { employee_id: "a", effective_from: "2026-01-01", created_at: "2026-01-01T00:00:00Z", base: 1 },
    { employee_id: "a", effective_from: "2026-01-01", created_at: "2026-02-01T00:00:00Z", base: 2 },
    { employee_id: "b", effective_from: "2026-06-01", created_at: "2026-06-01T00:00:00Z", base: 3 },
  ];
  const out = inForceOnByPerson(rows, r => r.employee_id, "2026-03-01");
  assert.equal(out.a?.base, 2, "the later recording of the tie");
  assert.equal(out.b, undefined, "not in force yet, so absent rather than guessed");
});

test("inForceByPerson is the day form at the month's end", () => {
  const rows = [
    { employee_id: "a", effective_from: "2026-10-21", created_at: "2026-01-01T00:00:00Z", base: 9 },
  ];
  assert.deepEqual(
    inForceByPerson(rows, r => r.employee_id, 2026, 10),
    inForceOnByPerson(rows, r => r.employee_id, monthEnd(2026, 10)));
});
