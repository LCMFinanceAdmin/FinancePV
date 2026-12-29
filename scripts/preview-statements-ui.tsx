// The statements viewer's chrome and the summary dialog, so both can be
// looked at.
//
//   npm run preview:statements-ui
//
// WHY NOT THE PAGE. Both sit behind a login, and the viewer only reaches its
// interesting states after reading a year for eighty-five people. Rendered
// statically the modal shows its header and toolbar — which is exactly what
// changed — with the sheet area in its loading state.
//
// These are the real components: components/payroll/yearly-sheets-modal.tsx
// and components/payroll/summary-filter-dialog.tsx. Nothing is a copy.
//
// Invented people. Writes nothing to the project.

import { createElement as h, Fragment } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { YearlySheetsModal } from "../components/payroll/yearly-sheets-modal.tsx";
import { SummaryFilterDialog, ALL } from "../components/payroll/summary-filter-dialog.tsx";
import { StatementJumpBar } from "../components/payroll/statement-jump-bar.tsx";
import { StatementFullBar } from "../components/payroll/statement-full-bar.tsx";
import { StatementPicker } from "../components/payroll/statement-picker.tsx";
import { SCREEN_ZOOM } from "../lib/payroll/sheet-zoom.ts";
import { searchPeople } from "../lib/payroll/employee-search.ts";
import type { PayrollEmployee } from "../lib/types.ts";

const people = [
  ["ADELINE LOW HUI CHING", "EMP-177"], ["ALVIN TAN WEI JIANH", "EMP-155"],
  ["AMELIA A/P JALI", "EMP-156"], ["LOW KAR MUN", "EMP-203"],
].map(([full_name, emp_no], i) => ({
  id: `id-${i}`, full_name, emp_no, status: "ACTIVE",
}) as unknown as PayrollEmployee);

const CHOICES = [
  { key: ALL, label: "All", hint: "everybody on the payroll", count: 85 },
  { key: "PASTOR" as const,   label: "Pastor",           hint: "on the pastoral roll", count: 42 },
  { key: "STAFF" as const,    label: "Staff",            hint: "on the staff roll", count: 31 },
  { key: "CONTRACT" as const, label: "Contract",         hint: "on a contract", count: 9 },
  { key: "RETIREE" as const,  label: "Retiree contract", hint: "a retired pastor's contract", count: 1 },
  { key: "NO_EPF" as const,   label: "No EPF",           hint: "the employee half has stopped", count: 6 },
  { key: "RESIGNED" as const, label: "Resigned",         hint: "has left", count: 0 },
  { key: "OFFICE" as const,   label: "Office",           hint: "posted to the office", count: 12 },
  { key: "CHURCH" as const,   label: "Church",           hint: "posted to a church", count: 73 },
];

const noop = () => {};

/**
 * A transform makes a containing block for `position: fixed`, which is what
 * keeps each full-screen panel inside its own frame on this page instead of
 * covering the one above it.
 */
const FRAME = { transform: "translateZ(0)" } as const;

const section = (title: string, kid: ReturnType<typeof h>) =>
  h("section", { className: "mb-8" },
    h("h2", { className: "mb-2 text-xs font-semibold uppercase tracking-wide text-stone-500" }, title),
    h("div", { className: "relative overflow-hidden rounded-xl border border-stone-300 bg-white", style: FRAME },
      kid));

const jumpTargets = people.map(p => ({ id: p.id, full_name: p.full_name, emp_no: p.emp_no }));

const body = renderToStaticMarkup(h(Fragment, null,
  // The jump bar with its list open, which is the state the viewer only
  // reaches after reading a year and somebody typing into it.
  section("Jump to a person — suggestions open, and the way to their record",
    h("div", { className: "flex h-44 items-start justify-end gap-2 p-4" },
      h(StatementJumpBar, {
        query: "low", total: 85, open: true,
        suggestions: searchPeople(jumpTargets, "low", 7),
        current: jumpTargets[0],
        onQuery: noop, onOpen: noop, onPick: noop,
      }))),
  // Full height, because the panel inside is 96vh: in a shorter frame it is
  // centred on a box smaller than itself and the toolbar — the part worth
  // looking at — is clipped off the top.
  // Full screen's floating bar, which the viewer reaches only after reading
  // a year for eighty-five people and somebody pressing F.
  section("Full screen — the bar that replaces both bands of chrome",
    h("div", { className: "flex justify-center bg-stone-200/70 p-5" },
      h(StatementFullBar, {
        name: "ADELINE LOW HUI CHING", empNo: "EMP-177",
        index: 0, total: 85, onStep: noop,
        year: 2026, years: [2027, 2026, 2025, 2024], onYear: noop,
        zoom: SCREEN_ZOOM, onZoom: noop,
        onPrint: noop, onPdf: noop, busy: false, canOutput: true,
        editHref: "/payroll/id-0",
        onLeaveFull: noop, onClose: noop,
      }))),
  // The picker open, with somebody unticked and somebody who has no salary
  // on record — the two states that decide what the batch buttons act on.
  // The viewer reaches this only after reading a year for eighty-five.
  section("Choosing who is in the batch — one unticked, one with nothing to print",
    h("div", { className: "flex h-96 items-start justify-end p-4" },
      h(StatementPicker, {
        people: [
          { id: "id-0", full_name: "ADELINE LOW HUI CHING", emp_no: "EMP-177", printable: true },
          { id: "id-1", full_name: "ALVIN TAN WEI JIANH", emp_no: "EMP-155", printable: true },
          { id: "id-2", full_name: "AMELIA A/P JALI", emp_no: "EMP-156", printable: false },
          { id: "id-3", full_name: "LOW KAR MUN", emp_no: "EMP-203", printable: true },
        ],
        selected: new Set(["id-0", "id-3"]),
        onChange: noop, open: true, onOpen: noop,
      }))),
  section("The viewer — the picker, Print and the two ways to be handed PDFs",
    h("div", { className: "h-screen" },
      h(YearlySheetsModal, { employees: people, filterNote: "pastor · office", onClose: noop }))),
  section("The summary dialog — All is the default, every option carries its count",
    h("div", { className: "h-[480px]" },
      h(SummaryFilterDialog, { choices: CHOICES, onChoose: noop, onClose: noop })))));

const html = `<!doctype html><meta charset="utf-8">
<title>Statements viewer</title>
<script src="https://cdn.tailwindcss.com"></script>
<body class="bg-stone-100 p-6"><div class="mx-auto max-w-5xl">
<h1 class="mb-4 text-lg font-semibold text-stone-700">Yearly salary statements — the new controls</h1>
${body}</div></body>`;

const dir = process.env.OUT_DIR
  ?? join(process.env.USERPROFILE ?? process.env.HOME ?? ".", "Downloads");
mkdirSync(dir, { recursive: true });
const out = join(dir, "statements-ui.html");
writeFileSync(out, html, "utf8");
console.log(out);
