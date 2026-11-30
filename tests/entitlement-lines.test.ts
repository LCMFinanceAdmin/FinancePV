// A personal claim whose lines draw on different entitlements.
//
// The property under test is that each allowance is charged what came off it
// and nothing else. Summing a mixed claim against one cap overstates one
// allowance and hides the other, and the claimant only finds out when the
// voucher comes back.
import test from "node:test";
import assert from "node:assert/strict";
import {
  entitlementTotals, untypedTotal, predominantCode, untypedProblem, describeLine,
  type ClaimLine, type EntitlementRef,
} from "@/lib/claims/entitlement-lines";

const ENTS: EntitlementRef[] = [
  { code: "OUTPATIENT", name: "Out-patient treatment", cap_amount: null, remaining: null },
  { code: "DENTAL", name: "Dental", cap_amount: 300, remaining: 300 },
  { code: "BOOKS", name: "Books and training", cap_amount: 200, remaining: 200 },
  { code: "MOVING", name: "Moving grant", cap_amount: 500, remaining: 500 },
];

const line = (claim_code: string, amount: number, description = ""): ClaimLine =>
  ({ claim_code, amount, description });

test("each entitlement is charged only what came off it", () => {
  const got = entitlementTotals([line("DENTAL", 180), line("BOOKS", 120)], ENTS);
  assert.deepEqual(got.map(g => [g.ent.code, g.amount]), [["DENTAL", 180], ["BOOKS", 120]]);
});

test("two lines on the same entitlement are one subtotal", () => {
  const got = entitlementTotals([line("DENTAL", 180), line("DENTAL", 60)], ENTS);
  assert.equal(got.length, 1);
  assert.equal(got[0].amount, 240);
});

test("the subtotals read in the order the picker offers them", () => {
  // Not the order the lines were typed: the notes sit under the picker, and
  // two lists of the same things in different orders are read as two lists.
  // Books was typed first; Dental comes first in the picker.
  const got = entitlementTotals([line("BOOKS", 120), line("DENTAL", 180)], ENTS);
  assert.deepEqual(got.map(g => g.ent.code), ["DENTAL", "BOOKS"]);
});

test("a line with no amount is not a claim on anything", () => {
  // Half-typed rows are the ordinary state of a form being filled in. A cap
  // note that appeared the moment somebody picked a Type, before any figure,
  // would say the allowance had been drawn on when it had not.
  assert.deepEqual(entitlementTotals([line("DENTAL", 0)], ENTS), []);
  assert.equal(predominantCode([line("DENTAL", 0)]), null);
});

test("money with no entitlement against it is counted apart", () => {
  const lines = [line("DENTAL", 180), { amount: 75, description: "something" }];
  assert.equal(untypedTotal(lines), 75);
  assert.deepEqual(entitlementTotals(lines, ENTS).map(g => g.amount), [180],
    "and is not quietly added to one that does");
});

test("an untyped line stops the claim, and says which and how much", () => {
  assert.equal(untypedProblem([line("DENTAL", 180)]), null);
  const one = untypedProblem([line("DENTAL", 180), { amount: 75 }]);
  assert.match(one ?? "", /One line of RM75\.00/);
  const two = untypedProblem([{ amount: 75 }, { amount: 25.5 }]);
  assert.match(two ?? "", /2 lines totalling RM100\.50/);
});

test("the voucher's single code is the entitlement most of the money came off", () => {
  // pvs.claim_category is one column and a mixed claim has two answers. It is
  // a label from here on: the database counts the lines.
  assert.equal(predominantCode([line("DENTAL", 180), line("BOOKS", 120)]), "DENTAL");
  assert.equal(predominantCode([line("DENTAL", 80), line("BOOKS", 120)]), "BOOKS");
  assert.equal(predominantCode([line("DENTAL", 100), line("BOOKS", 100)]), "DENTAL",
    "a tie goes to the one entered first, not to whichever way sort felt");
  assert.equal(predominantCode([]), null);
  assert.equal(predominantCode([{ amount: 50 }]), null, "untyped money names nothing");
});

test("the line says which allowance it came off, in words", () => {
  // Every voucher, PDF and approval screen renders the description and none
  // of them know what an entitlement is.
  assert.equal(describeLine(line("DENTAL", 180, "Scaling — Dr Lim"), ENTS),
    "Dental: Scaling — Dr Lim");
  assert.equal(describeLine(line("MOVING", 500, ""), ENTS), "Moving grant");
  assert.equal(describeLine({ amount: 50, description: "Taxi" }, ENTS), "Taxi",
    "and an untyped line is left alone");
});

test("a description is not prefixed twice", () => {
  // A draft loaded back and re-submitted would otherwise come out as
  // "Dental: Dental: Scaling".
  const once = describeLine(line("DENTAL", 180, "Scaling"), ENTS);
  assert.equal(describeLine(line("DENTAL", 180, once), ENTS), "Dental: Scaling");
  assert.equal(describeLine(line("DENTAL", 180, "dental: scaling"), ENTS), "dental: scaling",
    "however it was cased");
});

test("an entitlement nobody has heard of still carries its own money", () => {
  // A code retired from claim_types after the claim was typed. Dropping the
  // line would lose the money; it keeps its code and shows it raw.
  assert.deepEqual(entitlementTotals([line("GONE", 90)], ENTS), [],
    "it has no note, because there is no entitlement to describe");
  assert.equal(predominantCode([line("GONE", 90)]), "GONE");
  assert.equal(describeLine(line("GONE", 90, "Something"), ENTS), "GONE: Something");
});

test("sums are settled to the cent", () => {
  assert.equal(entitlementTotals([line("DENTAL", 0.1), line("DENTAL", 0.2)], ENTS)[0].amount, 0.3);
  assert.equal(untypedTotal([{ amount: 0.1 }, { amount: 0.2 }]), 0.3);
});
