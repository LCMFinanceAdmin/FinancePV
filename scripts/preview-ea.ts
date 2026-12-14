// Form EA, rendered so the layout can be looked at.
//
//   npm run preview:ea
//
// Two forms: a complete one, and a part-year one with fields the record does
// not hold, so both the ordinary case and the flagged case are on screen. A
// sibling of preview:statement and preview:leave-year, and here for the same
// reason -- this is printed and handed to somebody, and a print layout is not
// a thing to find out about from the person holding the paper.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { eaFormHtml } from "@/components/payroll/ea-form-html";
import type { EaForm } from "@/lib/payroll/ea-form";

const employer = {
  name: "Lutheran Church in Malaysia",
  employer_tax_ref: "E0292037204",
  address: "Luther Centre, Level 6, No. 6, Jalan Utara, 46200 Petaling Jaya, Selangor, Malaysia",
  phone: "03-7956 122X",
  lhdn_branch: "Selangor",
  ea_officer_name: null,
  ea_officer_role: null,
};

const full: EaForm = {
  year: 2026, employer,
  employee: {
    full_name: "REV. DANIEL KOO CHIA EN", emp_no: "EMP-0XX",
    designation: "Pastor", ic_no: "8X0412-14-5XXX", tin: "SG 1234567890",
    epf_no: "1303XXXX", socso_no: "8X0412145XXX",
    children_under_18: 2, children_in_college: 0,
    date_commenced: "2011-07-01", resigned_date: null,
  },
  partial: null, children: 2,
  grossSalary: 56460, bonus: 4705, otherAllowances: 1200,
  totalIncome: 62365, mtdRemitted: 828,
  epfEmployee: 6222, socsoEmployee: 285.3, eisEmployee: 114.12,
  monthsCovered: [1,2,3,4,5,6,7,8,9,10,11,12], unpaidLeave: 0, missing: [],
};

const partial: EaForm = {
  year: 2026, employer,
  employee: {
    full_name: "A PARISH WORKER", emp_no: "EMP-2XX",
    designation: null, ic_no: "0X0204-08-07XX", tin: null,
    epf_no: null, socso_no: null,
    children_under_18: 0, children_in_college: 0,
    date_commenced: "2026-04-01", resigned_date: null,
  },
  partial: { commenced: "2026-04-01", ceased: null }, children: 0,
  grossSalary: 2430, bonus: 0, otherAllowances: 0,
  totalIncome: 2430, mtdRemitted: 0,
  epfEmployee: 297, socsoEmployee: 26.85, eisEmployee: 10.74,
  monthsCovered: [4,5,6,7,8,9], unpaidLeave: 270,
  missing: ["Employee tax reference (TIN)", "EPF number", "SOCSO number", "Job designation"],
};

const dir = process.env.OUT_DIR
  ?? join(process.env.USERPROFILE ?? process.env.HOME ?? ".", "Downloads");
mkdirSync(dir, { recursive: true });
const out = join(dir, "ea-form-preview.html");
writeFileSync(out, eaFormHtml([full, partial]), "utf8");
console.log(out);
