// What the ministry verification block says.
//
// The property under test: three different situations used to look like one
// empty ruled line. Each must now name itself.
import test from "node:test";
import assert from "node:assert/strict";
import {
  verificationOf, verificationLabel,
  type VerificationApproval,
} from "@/lib/pv-verification";

const SELF: VerificationApproval = {
  role: "MINISTRY_HEAD", action: "VERIFIED",
  email: "hod@lcm.org.my", name: "Grace Lim",
  timestamp: "2026-12-27T07:00:00Z",
  remarks: "Verified on submission — raised by the ministry's own EXCO member, "
         + "who would otherwise be verifying their own claim",
};

const BY_EXCO: VerificationApproval = {
  role: "MINISTRY_HEAD", action: "VERIFIED",
  email: "", name: "Grace Lim", timestamp: "2026-12-20T07:00:00Z",
  remarks: "Verified by ministry EXCO on the payment request",
};

test("a claim nobody has verified yet says who it waits on", () => {
  const v = verificationOf({
    ministry_verified: "NO", head_verified: "NO",
    dept_head_name: "Grace Lim", ministry: "Mission",
  });
  assert.equal(v.kind, "awaiting");
  assert.match(v.because, /Waiting for Grace Lim/);
  assert.match(v.because, /Mission/);
  assert.equal(verificationLabel(v), "Not yet verified");
});

test("waiting on nobody named still says what it waits for", () => {
  const v = verificationOf({ ministry_verified: "NO", head_verified: "NO" });
  assert.equal(v.kind, "awaiting");
  assert.match(v.because, /EXCO member/);
});

test("a head-office claim says the step does not apply", () => {
  // This is the one that most needs saying. A blank line here used to look
  // exactly like a missing signature on a claim that was simply never
  // going to have one.
  const v = verificationOf({ ministry_verified: "N/A", head_verified: "N/A" });
  assert.equal(v.kind, "not-required");
  assert.match(v.because, /does not belong to a ministry/);
  assert.equal(verificationLabel(v), "No ministry verification needed");
});

// ── The three ways it can be verified ────────────────────────────────────

test("an ordinary verification reads as verified", () => {
  const v = verificationOf({
    ministry_verified: "YES", ministry_verified_by: "Grace Lim",
    ministry_verified_at: "2026-12-20T07:00:00Z",
    submitted_by_email: "someone.else@lcm.org.my",
  }, [BY_EXCO]);
  assert.equal(v.kind, "verified");
  if (v.kind !== "verified") return;
  assert.equal(v.how, "signed");
  assert.equal(v.name, "Grace Lim");
  assert.equal(verificationLabel(v), "Verified");
});

test("verified on submission is told apart by the applicant's own address", () => {
  const v = verificationOf({
    ministry_verified: "YES", ministry_verified_by: "Grace Lim",
    ministry_verified_at: "2026-12-27T07:00:00Z",
    submitted_by_email: "HOD@lcm.org.my",   // capitals must not matter
  }, [SELF]);
  assert.equal(v.kind, "verified");
  if (v.kind !== "verified") return;
  assert.equal(v.how, "on-submission");
  assert.equal(verificationLabel(v), "Verified on submission");
  // The reason shown is the function's own words, not a second account.
  assert.match(v.because, /[Rr]aised by the ministry's own EXCO member/);
});

test("the reason does not restate the heading above it", () => {
  // The remark reads "Verified on submission \u2014 raised by\u2026", which is
  // right on its own in an approval trail and repeats itself when shown
  // under a heading that already says "Verified on submission".
  const v = verificationOf({
    ministry_verified: "YES", ministry_verified_by: "Grace Lim",
    submitted_by_email: "hod@lcm.org.my",
  }, [SELF]);
  assert.equal(v.kind, "verified");
  if (v.kind !== "verified") return;
  assert.equal(verificationLabel(v), "Verified on submission");
  assert.ok(!v.because.startsWith("Verified on submission"), v.because);
  // A clause after a dash, standing alone, is a sentence.
  assert.ok(v.because.startsWith("Raised by"), v.because);
});

test("a remark with no dash is shown whole", () => {
  const v = verificationOf({
    ministry_verified: "YES", submitted_by_email: "claimant@lcm.org.my",
  }, [BY_EXCO]);
  assert.equal(v.kind === "verified" && v.because,
    "Verified by ministry EXCO on the payment request");
});

test("a verification recorded by Finance says so, and on what basis", () => {
  const v = verificationOf({
    ministry_verified: "YES", ministry_verified_by: "Grace Lim",
    ministry_verified_on_behalf_by: "Finance Executive",
    ministry_verified_basis: "verbal confirmation 19 Dec",
    submitted_by_email: "someone.else@lcm.org.my",
  }, [BY_EXCO]);
  assert.equal(v.kind, "verified");
  if (v.kind !== "verified") return;
  assert.equal(v.how, "on-behalf");
  assert.match(v.because, /Recorded by Finance Executive/);
  assert.match(v.because, /verbal confirmation 19 Dec/);
});

// ── Not mistaking one for another ────────────────────────────────────────

test("an EXCO verification is not mistaken for a self-verification", () => {
  // Both entries are MINISTRY_HEAD/VERIFIED. Only the self-verified one
  // carries the applicant's address, which is what tells them apart.
  const v = verificationOf({
    ministry_verified: "YES", ministry_verified_by: "Grace Lim",
    submitted_by_email: "grace@lcm.org.my",
  }, [BY_EXCO]);
  assert.equal(v.kind === "verified" && v.how, "signed");
});

test("a voucher with no submitter address never claims self-verification", () => {
  const v = verificationOf({
    ministry_verified: "YES", ministry_verified_by: "Grace Lim",
  }, [SELF]);
  assert.equal(v.kind === "verified" && v.how, "signed");
});

test("a verified voucher always has a name to show", () => {
  // The block is a signature line. A blank where every other voucher
  // carries a name reads as a missed step.
  for (const pv of [
    { ministry_verified: "YES" },
    { ministry_verified: "YES", dept_head_name: "Grace Lim" },
    { head_verified: "YES" },
  ]) {
    const v = verificationOf(pv, []);
    assert.equal(v.kind, "verified");
    if (v.kind === "verified") assert.ok(v.name.length > 0, JSON.stringify(pv));
  }
});

test("head_verified alone is enough to count as verified", () => {
  assert.equal(verificationOf({ head_verified: "YES" }).kind, "verified");
});
