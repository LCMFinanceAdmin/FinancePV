// Putting the salary statement on one page.
import test from "node:test";
import assert from "node:assert/strict";
import { chooseScale, fitsAt, a4Landscape } from "@/lib/payroll/fit-to-page";

const PAGE = 718;  // A4 landscape less 10mm margins, in CSS pixels

/** A document `natural` tall at full size, shrinking in proportion. */
const doc = (natural: number) => {
  const calls: number[] = [];
  const heightAt = (s: number) => { calls.push(s); return natural * s; };
  return { heightAt, calls };
};

test("a document that already fits is printed at full size", () => {
  const d = doc(400);
  assert.equal(chooseScale(d.heightAt, PAGE, { max: 1 }), 1);
  // And it costs one layout to find that out, not a search.
  assert.equal(d.calls.length, 1);
});

test("a short document is grown to fill the page", () => {
  // The type sizes are set for paper and the sheet is allowed above 100% — a
  // statement with few months should not print in the top third of a sheet.
  const d = doc(400);
  assert.equal(chooseScale(d.heightAt, PAGE), 1.5);
});

test("a tall document is shrunk to the largest scale that fits", () => {
  const d = doc(1200);
  const s = chooseScale(d.heightAt, PAGE);
  assert.ok(s <= PAGE / 1200, `${s} would not fit`);
  assert.ok(s > PAGE / 1200 - 0.02, `${s} is smaller than it needs to be`);
});

test("a document too tall even for the floor comes out at the floor", () => {
  // The defect this was written for. The scan it replaces applied no scale at
  // all in this case, so the one statement that genuinely needed shrinking
  // printed at full size across three pages. A floor is a limit on how small
  // to go, not an instruction to stop trying.
  const d = doc(10_000);
  assert.equal(chooseScale(d.heightAt, PAGE), 0.3);
  assert.equal(fitsAt(d.heightAt, PAGE, 0.3), false);
});

test("the floor is honoured and nothing below it is applied", () => {
  for (const natural of [2000, 5000, 50_000]) {
    const s = chooseScale(doc(natural).heightAt, PAGE, { min: 0.25 });
    assert.ok(s >= 0.25, `${natural} gave ${s}`);
  }
});

test("the search settles in a dozen layouts, not a hundred", () => {
  // Each call forces a reflow of the whole sheet. The scan it replaces took up
  // to 23; 1% steps across the same range would have taken 120.
  const d = doc(1200);
  chooseScale(d.heightAt, PAGE);
  assert.ok(d.calls.length <= 12, `${d.calls.length} layouts`);
});

test("every scale tried is inside the bounds asked for", () => {
  const d = doc(1200);
  chooseScale(d.heightAt, PAGE, { min: 0.4, max: 1.2 });
  for (const s of d.calls) {
    assert.ok(s >= 0.4 && s <= 1.2, `tried ${s}`);
  }
});

test("A4 landscape is 1047 by 718 at 96 pixels to the inch", () => {
  const { width, height } = a4Landscape(10);
  assert.equal(Math.round(width), 1047);
  assert.equal(Math.round(height), 718);
});

test("the safety margin is kept in hand", () => {
  // A sheet measured the instant it is laid out came back at exactly the page
  // height and settled two pixels taller once the fonts arrived. Two pixels is
  // a second sheet of paper with nothing on it.
  const exact = doc(PAGE);                      // fits to the pixel at 1.0
  assert.equal(chooseScale(exact.heightAt, PAGE, { max: 1 }), 1);
  const guarded = chooseScale(doc(PAGE).heightAt, PAGE, { max: 1, safetyPx: 8 });
  assert.ok(guarded < 1, `${guarded} left nothing in hand`);
  assert.ok(doc(PAGE).heightAt(guarded) <= PAGE - 8);
});

test("the margin never pushes the answer below the floor", () => {
  const s = chooseScale(doc(10_000).heightAt, PAGE, { min: 0.3, safetyPx: 8 });
  assert.equal(s, 0.3);
});
