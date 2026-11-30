// The claim items table, rendered so somebody can look at it.
//
//   npm run preview:claim              both, side by side
//   npm run preview:claim -- --empty   as it opens, before anything is typed
//
// WHY. The submit form is behind a login, and nobody working on this codebase
// has one. The Type column was added to the Personal claim and verified by
// reading the JSX, which is not the same as having seen it — a greyed-out
// dash and a column header cut to "Salary Differ…" both got through that way
// on other documents this week.
//
// It imports components/claims/claim-items-table.tsx, the file the form
// itself renders. A copy of the markup would answer a different question
// every time somebody edited one and not the other.
//
// Invented figures. Opens in a browser; writes nothing to the project.

import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { ClaimItemsTable } from "../components/claims/claim-items-table.tsx";
import {
  ClaimEntitlementNotes, type ClaimEntitlement,
} from "../components/claims/entitlement-notes.tsx";
import type { PVLineItem } from "../lib/types.ts";

const empty = process.argv.includes("--empty");

// Shaped as my_claim_entitlements() returns them, with figures invented:
// one unlimited, two yearly with a ceiling, one per occasion — so each kind
// of cap note is on the page rather than only the common one.
const ENTITLEMENTS: ClaimEntitlement[] = [
  { code: "TRAVEL", name: "Travel / mileage", basis: "UNLIMITED", percent_covered: 100,
    cap_amount: null, used: null, remaining: null, unit_rate: 0.7, unit_label: "km",
    source: "T&C C3.2", note: null },
  { code: "OUTPATIENT", name: "Out-patient treatment", basis: "UNLIMITED", percent_covered: 100,
    cap_amount: null, used: null, remaining: null, unit_rate: null, unit_label: null,
    source: "T&C C3.1", note: "On a registered clinic's receipt." },
  { code: "DENTAL", name: "Dental", basis: "YEARLY", percent_covered: 100,
    cap_amount: 300, used: 60, remaining: 240, unit_rate: null, unit_label: null,
    source: "T&C C3.3", note: null },
  { code: "BOOKS", name: "Books and training", basis: "YEARLY", percent_covered: 100,
    cap_amount: 200, used: 0, remaining: 200, unit_rate: null, unit_label: null,
    source: "T&C C3.5", note: "Provided by the Church, on sale receipts." },
  { code: "MOVING", name: "Moving grant", basis: "PER_EVENT", percent_covered: 100,
    cap_amount: 500, used: null, remaining: null, unit_rate: null, unit_label: null,
    source: "T&C C3.4", note: "On a required change of residence." },
];

const PERSONAL: PVLineItem[] = empty
  ? [{ description: "", amount: 0, date: "", claim_code: "DENTAL" }]
  : [
      // Deliberately awkward, so the states that are easy to ship unseen are
      // on the page: an allowance taken past what is left of it, and a line
      // carrying money with no Type against it.
      { date: "2026-11-14", claim_code: "DENTAL", description: "Scaling and polishing — Klinik Pergigian Tapah", amount: 180 },
      { date: "2026-11-21", claim_code: "DENTAL", description: "Extraction and X-ray", amount: 145 },
      { date: "2026-11-23", claim_code: "BOOKS", description: "Commentary set — Canaanland", amount: 120 },
      { date: "2026-11-26", claim_code: "OUTPATIENT", description: "Clinic visit and antibiotics", amount: 77.5 },
      { date: "2026-11-27", claim_code: "", description: "Parking at the hospital", amount: 12 },
    ];

const GENERAL: PVLineItem[] = empty
  ? [{ description: "", amount: 0, date: "" }]
  : [
      { date: "2026-11-18", description: "Printing — 300 service bulletins", amount: 420 },
      { date: "2026-11-20", description: "PA system repair, Tapah", amount: 650 },
    ];

const sum = (items: PVLineItem[]) => items.reduce((t, i) => t + Number(i.amount || 0), 0);
const noop = () => {};

/** The table as the page frames it, so the preview shows what the page shows. */
function Panel({ title, note, items, personal }: {
  title: string; note: string; items: PVLineItem[]; personal: boolean;
}) {
  return h("section", { style: { marginBottom: 44 } },
    h("h2", { style: { font: "600 15px/1.3 ui-sans-serif,system-ui", color: "#1c1917", margin: "0 0 2px" } }, title),
    h("p", { style: { font: "400 12px/1.5 ui-sans-serif,system-ui", color: "#78716c", margin: "0 0 12px" } }, note),
    h("div", { style: { overflowX: "auto" } },
      h(ClaimItemsTable, {
        items, isPersonalClaim: personal,
        entitlements: personal ? ENTITLEMENTS : [],
        pvDate: "2026-11-30", total: sum(items),
        onUpdate: noop, onAdd: noop, onRemove: noop,
      })),
    // The cap notes sit under the picker on the form; here they sit under the
    // table they are about, which is the same information in less space.
    personal
      ? h("div", { style: { maxWidth: 560, marginTop: 10 } },
          h(ClaimEntitlementNotes, { lines: items, entitlements: ENTITLEMENTS }))
      : null,
  );
}

const body = renderToStaticMarkup(
  h("div", null,
    h(Panel, {
      title: "Personal Claim",
      note: "Type names the allowance each line comes off — one claim can draw on several."
        + (empty
            ? " As it opens: one row on the default entitlement, and a blank row to click."
            : " Rigged here to show both warnings: Dental taken past what is left of it,"
              + " and a line with money and no Type."),
      items: PERSONAL, personal: true,
    }),
    h(Panel, {
      title: "General claim — unchanged",
      note: "No Type column: a payment to a supplier is not drawn on anybody's allowance.",
      items: GENERAL, personal: false,
    }),
  ));

// Tailwind is not available outside the app, so the handful of utility
// classes the table uses are spelled out here. Only presentation: the markup,
// the columns and the wiring above are the component's own.
const CSS = `
  :root { color-scheme: light }
  /* The notes are Tailwind too; only what they use. */
  .mt-1 { margin-top: 4px } .mt-1\.5 { margin-top: 6px }
  .space-y-1\.5 > * + * { margin-top: 6px }
  .space-y-1\.5 > div { margin-bottom: 6px }
  .rounded-lg { border-radius: 8px }
  .border-amber-300 { border-color: #fcd34d } .bg-amber-50 { background: #fffbeb }
  .text-amber-800 { color: #92400e }
  .border-\[\#dce9fb\] { border-color: #dce9fb } .bg-\[\#f5f9ff\] { background: #f5f9ff }
  .text-\[11px\] { font-size: 11px }
  .text-stone-400 { color: #a8a29e } .text-stone-700 { color: #44403c }
  .font-semibold { font-weight: 600 }
  body { margin: 0; padding: 32px; background: #f5f5f4; font-family: ui-sans-serif, system-ui, sans-serif }
  main { max-width: 1040px; margin: 0 auto; background: #fff; padding: 32px; border-radius: 14px;
         box-shadow: 0 1px 3px rgba(0,0,0,.08) }
  table { border-collapse: collapse; font-size: 14px; width: 100% }
  .border { border-width: 1px; border-style: solid }
  .border-stone-800 { border-color: #292524 }
  .bg-stone-50 { background: #fafaf9 }
  .px-1 { padding-left: 4px } .px-2 { padding-left: 8px; padding-right: 8px }
  .px-1 { padding-right: 4px } .px-3 { padding-left: 12px; padding-right: 12px }
  .py-0\\.5 { padding-top: 2px; padding-bottom: 2px }
  .py-1 { padding-top: 4px; padding-bottom: 4px }
  .py-1\\.5 { padding-top: 6px; padding-bottom: 6px }
  .text-left { text-align: left } .text-right { text-align: right } .text-center { text-align: center }
  .text-xs { font-size: 12px } .text-sm { font-size: 14px }
  .font-bold { font-weight: 700 }
  .italic { font-style: italic }
  .text-stone-300 { color: #d6d3d1 } .text-stone-500 { color: #78716c }
  .text-stone-600 { color: #57534e } .text-stone-800 { color: #292524 }
  .w-8 { width: 32px } .w-28 { width: 112px } .w-36 { width: 144px }
  .h-8 { height: 32px }
  .leading-snug { line-height: 1.375 }
  .resize-none { resize: none } .overflow-hidden { overflow: hidden }
  input, textarea, select { width: 100%; border: 0; background: transparent; outline: none;
                            font: inherit; color: inherit; padding: 2px 0 }
  select { cursor: pointer }
  input[type=number] { text-align: right }
  ::placeholder { color: #d6d3d1 }
  /* lucide's Trash2, which renders here without its own stylesheet. */
  svg, svg * { fill: none; stroke: #a8a29e; stroke-width: 2;
               stroke-linecap: round; stroke-linejoin: round }
  svg { width: 13px; height: 13px; display: block; margin: 0 auto }
  tr.h-8 td { height: 32px }
`;

const html = `<!doctype html><html lang="en"><meta charset="utf-8">
<title>Claim items — preview</title><style>${CSS}</style>
<main>
  <p style="font:400 12px/1.5 ui-sans-serif;color:#a8a29e;margin:0 0 24px">
    Rendered from components/claims/claim-items-table.tsx — the same file the submit form renders.
    Invented figures. Typing does nothing here.
  </p>
  ${body}
</main>`;

const dir = process.env.OUT_DIR
  ?? join(process.env.USERPROFILE ?? process.env.HOME ?? ".", "Downloads");
mkdirSync(dir, { recursive: true });
const out = join(dir, `claim-items${empty ? "-empty" : ""}.html`);
writeFileSync(out, html, "utf8");

console.log(`\n${out}`);
console.log(`Personal: ${PERSONAL.length} lines, RM ${sum(PERSONAL).toFixed(2)}`
  + ` · columns ${/Type/.test(body) ? "include Type" : "DO NOT include Type"}`);
console.log(`General:  ${GENERAL.length} lines, RM ${sum(GENERAL).toFixed(2)}\n`);
