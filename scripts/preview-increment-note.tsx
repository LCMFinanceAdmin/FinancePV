// The increment-scale note, rendered so somebody can look at it.
//
//   npm run preview:increment-note
//
// WHY NOT THE WHOLE FORM. The form is behind a login, and a static render of
// it shows only one state: it seeds its revision date from the commencement
// date, and on that date nobody has been awarded anything, so the "no award
// due yet" line was the only branch anybody could see. This renders
// components/payroll/increment-scale-note.tsx — the file the form itself
// renders — with schedules chosen to put every branch on one page.
//
// Invented people. Writes nothing to the project.

import { createElement as h, Fragment } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { IncrementScaleNote } from "../components/payroll/increment-scale-note.tsx";
import { incrementSchedule } from "../lib/payroll/increment-scale.ts";

const CASES: { title: string; commenced: string | null; category: string | null;
               asOf: [number, number]; keyed: [number, number] }[] = [
  { title: "Commenced this year — nothing due yet",
    commenced: "2026-02-01", category: "PASTOR", asOf: [2026, 12], keyed: [0, 0] },
  { title: "Four years in, boxes empty — the disagreement the note is for",
    commenced: "2023-01-01", category: "PASTOR", asOf: [2027, 1], keyed: [0, 0] },
  { title: "Four years in, boxes agree",
    commenced: "2023-01-01", category: "PASTOR", asOf: [2027, 1], keyed: [270, 90] },
  { title: "July cycle, keyed off the paper record and higher",
    commenced: "2019-09-01", category: "PASTOR", asOf: [2027, 7], keyed: [1200, 120] },
  { title: "Twenty-six years, into the RM110 band",
    commenced: "2000-01-01", category: "PASTOR", asOf: [2026, 1], keyed: [2540, 110] },
  { title: "A parish worker — the same bands at RM60 / RM70 / RM80",
    commenced: "2019-03-01", category: "PARISH_WORKER", asOf: [2027, 1], keyed: [120, 35] },
  { title: "HQ staff — the same bands at RM80 / RM90 / RM100",
    commenced: "2019-03-01", category: "HQ_STAFF", asOf: [2027, 1], keyed: [560, 90] },
  { title: "A record with no directory category — no scale to read",
    commenced: "2019-03-01", category: null, asOf: [2027, 1], keyed: [240, 80] },
  { title: "A pastor with no commencement date on the record",
    commenced: null, category: "PASTOR", asOf: [2027, 1], keyed: [0, 0] },
];

const body = renderToStaticMarkup(
  h(Fragment, null, ...CASES.map((c, i) =>
    h("section", { key: i, className: "mb-5 rounded-xl border border-stone-200 bg-white p-4" },
      h("h2", { className: "mb-2 text-xs font-semibold uppercase tracking-wide text-stone-400" }, c.title),
      h("div", { className: "grid grid-cols-1 gap-3 sm:grid-cols-3" },
        ...["Increment (carried, since commencement)", "Increment (current year)"].map((label, j) =>
          h("div", { key: j },
            h("label", { className: "block text-xs font-semibold text-stone-600 mb-1" }, label),
            h("input", { readOnly: true, value: c.keyed[j],
              className: "w-full border-2 border-stone-800 rounded-lg px-3 py-2 text-sm" }))),
        h("div", { key: "spacer" }),
        h(IncrementScaleNote, {
          schedule: incrementSchedule(c.commenced, { year: c.asOf[0], month: c.asOf[1] },
            { category: c.category }),
          category: c.category, hasCommencementDate: !!c.commenced,
          keyedCarried: c.keyed[0], keyedCurrent: c.keyed[1],
        }))))));

const html = `<!doctype html><meta charset="utf-8">
<title>Increment scale note</title>
<script src="https://cdn.tailwindcss.com"></script>
<body class="bg-stone-100 p-6"><div class="mx-auto max-w-3xl">${body}</div></body>`;

// Same place the other previews land: OUT_DIR, or Downloads.
const dir = process.env.OUT_DIR
  ?? join(process.env.USERPROFILE ?? process.env.HOME ?? ".", "Downloads");
mkdirSync(dir, { recursive: true });
const out = join(dir, "increment-note.html");
writeFileSync(out, html, "utf8");
console.log(out);
