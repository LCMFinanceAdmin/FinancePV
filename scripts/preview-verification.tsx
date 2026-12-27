// The ministry verification block, rendered so somebody can look at it.
//
//   npm run preview:verification
//
// WHY NOT THE VOUCHER PAGE. It is behind a login and nearly three thousand
// lines, and a real voucher shows one state at a time — you would need five
// different claims in five different conditions to see what this changes.
// This renders components/pv/verification-note.tsx, the file the voucher
// itself renders, driven by lib/pv-verification.ts, the rule the voucher
// itself uses. Nothing here is a copy of either.
//
// Invented people and claims. Writes nothing to the project.

import { createElement as h, Fragment } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { VerificationMark, VerificationNote } from "../components/pv/verification-note.tsx";
import { verificationOf, type VerifiablePv, type VerificationApproval } from "../lib/pv-verification.ts";

const SELF: VerificationApproval = {
  role: "MINISTRY_HEAD", action: "VERIFIED", email: "hod@lcm.org.my",
  name: "Grace Lim", timestamp: "2026-12-27T07:00:00Z",
  remarks: "Verified on submission — raised by the ministry's own EXCO member, "
         + "who would otherwise be verifying their own claim",
};
const BY_EXCO: VerificationApproval = {
  role: "MINISTRY_HEAD", action: "VERIFIED", email: "", name: "Grace Lim",
  timestamp: "2026-12-20T07:00:00Z",
  remarks: "Verified by ministry EXCO on the payment request",
};

const CASES: { title: string; pv: VerifiablePv; approvals: VerificationApproval[] }[] = [
  { title: "Waiting on the ministry — the common case",
    pv: { ministry_verified: "NO", head_verified: "NO",
          dept_head_name: "Grace Lim", ministry: "Mission" }, approvals: [] },
  { title: "Waiting, with nobody named on the record",
    pv: { ministry_verified: "NO", head_verified: "NO", ministry: "Stewardship" }, approvals: [] },
  { title: "Head-office claim — no ministry step exists",
    pv: { ministry_verified: "N/A", head_verified: "N/A" }, approvals: [] },
  { title: "Verified the ordinary way",
    pv: { ministry_verified: "YES", ministry_verified_by: "Grace Lim",
          ministry_verified_at: "2026-12-20T07:00:00Z",
          submitted_by_email: "claimant@lcm.org.my", ministry: "Education" },
    approvals: [BY_EXCO] },
  { title: "Verified on submission — what the deploy just enabled",
    pv: { ministry_verified: "YES", ministry_verified_by: "Grace Lim",
          ministry_verified_at: "2026-12-27T07:00:00Z",
          submitted_by_email: "hod@lcm.org.my", ministry: "Mission" },
    approvals: [SELF] },
  { title: "Recorded by Finance for a decision made elsewhere",
    pv: { ministry_verified: "YES", ministry_verified_by: "Grace Lim",
          ministry_verified_at: "2026-12-21T07:00:00Z",
          ministry_verified_on_behalf_by: "Finance Executive",
          ministry_verified_basis: "verbal confirmation 19 Dec",
          submitted_by_email: "claimant@lcm.org.my", ministry: "Social Concern" },
    approvals: [BY_EXCO] },
  { title: "Verified, but the trail says nothing about how",
    pv: { ministry_verified: "YES", ministry: "Orang Asli" }, approvals: [] },
];

const fmt = (d: string | null) => d
  ? new Date(d).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" })
  : "";

const body = renderToStaticMarkup(
  h(Fragment, null, ...CASES.map((c, i) => {
    const v = verificationOf(c.pv, c.approvals);
    return h("section", { key: i, className: "mb-5 rounded-xl border border-stone-200 bg-white p-4" },
      h("h2", { className: "mb-2 text-xs font-semibold uppercase tracking-wide text-stone-400" }, c.title),
      // The voucher's own layout around it, so it is judged in place.
      h("div", { className: "max-w-md" },
        h("div", { className: "font-bold mb-1 text-[13px]" }, "Verified by 审核者签名："),
        h("div", { className: "h-8 border-b border-black mb-1" }, h(VerificationMark, { v })),
        h(VerificationNote, { v, when: v.kind === "verified" ? fmt(v.at) : null })));
  })));

const html = `<!doctype html><meta charset="utf-8">
<title>Ministry verification block</title>
<script src="https://cdn.tailwindcss.com"></script>
<body class="bg-stone-100 p-6"><div class="mx-auto max-w-3xl">
<h1 class="mb-4 text-lg font-semibold text-stone-700">Ministry verification — every state on one page</h1>
${body}</div></body>`;

const dir = process.env.OUT_DIR
  ?? join(process.env.USERPROFILE ?? process.env.HOME ?? ".", "Downloads");
mkdirSync(dir, { recursive: true });
const out = join(dir, "verification.html");
writeFileSync(out, html, "utf8");
console.log(out);
