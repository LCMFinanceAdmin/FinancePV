import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { seriesYear } from "@/supabase/functions/_shared/series-year";

const DEC_30_2026 = new Date("2026-12-30T12:00:00Z");

test("a voucher's number takes the year it is dated", () => {
  // The case this was written for: arrears agreed in December, paid in
  // January, dated January. Drawn on the clock it came out LCM-2026-030 with
  // 1 January 2027 on its face, and the two halves disagreed.
  assert.equal(seriesYear("2027-01-01", DEC_30_2026), 2027);
  assert.equal(seriesYear("2026-12-30", DEC_30_2026), 2026);
  // Back-dating works the same way and is the point, not a side effect: a
  // voucher dated into last year belongs in last year's series.
  assert.equal(seriesYear("2025-06-15", DEC_30_2026), 2025);
});

test("no date means today, which is what every ordinary voucher gets", () => {
  assert.equal(seriesYear(null, DEC_30_2026), 2026);
  assert.equal(seriesYear(undefined, DEC_30_2026), 2026);
  assert.equal(seriesYear("", DEC_30_2026), 2026);
});

test("an unreadable year never reaches the series", () => {
  // It validates the YEAR, not the date, because the year is all it uses.
  // What must never get through is a value that is not a plausible year:
  // LCM-NaN-001 would be drawn once, collide with nothing, and sit in the
  // ledger forever -- and every later draw would make another, because NaN
  // never matches the prefix it counts from.
  for (const bad of ["not-a-date", "99-01-01", "0001-01-01", "9999-12-31", "   "]) {
    const y = seriesYear(bad, DEC_30_2026);
    assert.equal(y, 2026, `${bad} should fall back to today, got ${y}`);
    assert.ok(Number.isInteger(y), `${bad} produced a non-integer year`);
  }

  // Anything whose first four characters ARE a plausible year is taken at
  // its word, shape notwithstanding. Reading it is the right answer rather
  // than a lucky one, and tightening to a full ISO date would buy nothing.
  assert.equal(seriesYear("20270101", DEC_30_2026), 2027);
  assert.equal(seriesYear("2027", DEC_30_2026), 2027);
});

test("every voucher series draws on the date, and only requests draw on the clock", () => {
  const shared = readFileSync("supabase/functions/_shared/supabase.ts", "utf8");

  // The five voucher series. Any one of them left on thisYear() would number
  // its own vouchers differently from the other four.
  for (const series of ["LCM", "BAM", "LSC", "LGB", "HLE"]) {
    const line = shared.split("\n").find(l => l.includes(`\`${series}-$`));
    assert.ok(line, `${series} series not found`);
    assert.match(line!, /seriesYear\(onDate\)/,
      `${series} should take its year from the voucher date`);
  }

  // A purchase request carries no date the requester sets, so it has nothing
  // to draw on but the clock. Left in deliberately.
  const pr = shared.split("\n").find(l => l.includes("`PR-$"));
  assert.ok(pr && pr.includes("thisYear()"), "PR should still draw on the clock");
});

test("a re-drawn number stays in the year the collision happened in", () => {
  // insertPvWithNumber retries on a primary-key collision. Re-drawing without
  // the date would move the replacement into whatever year the clock says,
  // so a voucher could change series purely because somebody else submitted
  // at the same moment.
  const shared = readFileSync("supabase/functions/_shared/supabase.ts", "utf8");
  assert.match(shared, /pvRow\.pv_no = await nextNo\(db, pvRow\.date as string \| null\)/,
    "the retry should re-draw against the row's own date");
});

test("submit-pv hands the voucher date to every draw it makes", () => {
  // Three branches draw a number: BAM, the LSC/LGB/HLE organisations, and
  // LCM. One of them left without the date would quietly keep the old
  // behaviour for a whole class of voucher.
  const src = readFileSync("supabase/functions/submit-pv/index.ts", "utf8");
  const draws = src.match(/await (?:next\w*PvNo|drawNo)\([^)]*\)/g) ?? [];
  assert.equal(draws.length, 3, `expected three draws, found ${draws.length}`);
  for (const d of draws) {
    assert.match(d, /d\.pvDate/, `${d} should be given the voucher date`);
  }
});
