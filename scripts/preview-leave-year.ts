// The leave year sheet, rendered to a file so the layout can be looked at.
//
//   npm run preview:leave-year            the year now running
//   npm run preview:leave-year -- --past  an earlier year, where no balance
//                                         can honestly be quoted
//
// A sibling of preview:statement and preview:payslip, and here for the same
// reason: this sheet is printed, and a print layout is not something to find
// out about from somebody holding the paper.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { leaveYearHtml } from "@/components/leave/leave-year-html";

const dir = process.env.OUT_DIR ?? join(process.env.USERPROFILE ?? process.env.HOME ?? ".", "Downloads");
mkdirSync(dir, { recursive: true });
const past = process.argv.includes("--past");
const out = join(dir, past ? "leave-year-past.html" : "leave-year.html");

const html = leaveYearHtml({
  year: past ? 2025 : 2026,
  applicant_name: "Rev. Daniel Koo Chia En",
  applicant_email: "daniel.koo@lcm.org.my",
  designation: "Pastor · Dean, Northern District",
  balancesAreCurrent: !past,
  summary: past
    ? [
        { name: "Annual Leave", taken: 12, entitlement: null, balance: null },
        { name: "Medical Leave", taken: 3, entitlement: null, balance: null },
      ]
    : [
        { name: "Annual Leave", taken: 9, entitlement: 21, balance: 12 },
        { name: "Medical Leave", taken: 4, entitlement: 18, balance: 14 },
        { name: "Hospitalisation Leave", taken: 0, entitlement: 60, balance: 56 },
        { name: "Compassionate Leave", taken: 2, entitlement: 3, balance: 1 },
      ],
  rows: [
    {
      leave_no: "LV-2026-014", type_name: "Annual Leave",
      start_date: "2026-03-09", end_date: "2026-03-13", days: 5, status: "APPROVED",
      settled_by: [{ name: "Rt. Rev Bishop Thomas Low", position: "Bishop", action: "APPROVED" }],
    },
    {
      leave_no: "LV-2026-031", type_name: "Medical Leave",
      start_date: "2026-06-02", end_date: "2026-06-05", days: 4, status: "APPROVED",
      settled_by: [{ name: "Rt. Rev Bishop Thomas Low", position: "Bishop", action: "APPROVED" }],
    },
    {
      leave_no: "LV-2026-052", type_name: "Compassionate Leave",
      start_date: "2026-08-21", end_date: "2026-08-22", days: 2, status: "APPROVED",
      settled_by: [{ name: "Rt. Rev Bishop Thomas Low", position: "Bishop", action: "APPROVED" }],
    },
    {
      leave_no: "LV-2026-077", type_name: "Annual Leave",
      start_date: "2026-11-02", end_date: "2026-11-05", days: 4, status: "APPROVED",
      settled_by: [{ name: "Rt. Rev Bishop Thomas Low", position: "Bishop", action: "APPROVED" }],
    },
    {
      leave_no: "LV-2026-091", type_name: "Annual Leave",
      start_date: "2026-12-22", end_date: "2026-12-24", days: 3, status: "PENDING",
      settled_by: [],
    },
    {
      leave_no: "LV-2026-066", type_name: "Annual Leave",
      start_date: "2026-09-14", end_date: "2026-09-15", days: 2, status: "REJECTED",
      settled_by: [{ name: "Rt. Rev Bishop Thomas Low", position: "Bishop", action: "REJECTED" }],
    },
  ],
  printed_at: new Date().toISOString(),
});

writeFileSync(out, html, "utf8");
console.log(out);
