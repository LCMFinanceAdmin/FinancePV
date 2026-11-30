// A year of somebody's leave, on one sheet.
//
// The companion to leave-form-html.ts, and a different document. That one
// reproduces the church's own application form, because HR files it and an
// auditor expects the form they know. This is a record: every application
// made in a year, what became of it, and who settled it — the thing a pastor
// is asked for at the end of a year and currently has to assemble by hand.
//
// Built as an HTML string and opened in a new window, the way the leave form
// and payment vouchers already print. The browser's print dialog does "Save
// as PDF", so there is no second renderer to keep in step.
//
// What it will not do is quote a balance for a year that is not the current
// one. Entitlement is worked out from years of service as they stand today —
// my_leave_entitlements() takes no year — so applying this year's figure to
// last year's record would print a number that was never true. For a past
// year the sheet shows the days taken, which is a fact, and says plainly why
// the other two columns are absent.

export interface LeaveYearRow {
  leave_no: string;
  type_name: string;
  start_date: string;
  end_date: string;
  days: number;
  status: string;
  /** Who settled it, in the order they did. */
  settled_by: { name: string; position?: string; action: string }[];
}

export interface LeaveYearSummaryRow {
  name: string;
  /** Days approved in the year. Always a fact. */
  taken: number;
  /** Only for the current year; null where it cannot honestly be stated. */
  entitlement: number | null;
  balance: number | null;
}

export interface LeaveYearData {
  year: number;
  applicant_name: string;
  applicant_email: string;
  designation?: string | null;
  summary: LeaveYearSummaryRow[];
  rows: LeaveYearRow[];
  /** True only for the year now running. */
  balancesAreCurrent: boolean;
  /** When the sheet was taken off the system. */
  printed_at: string;
}

const esc = (s: unknown): string =>
  String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string));

const day = (iso: string): string => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return esc(iso);
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
};

const num = (n: number): string =>
  Number(n).toLocaleString("en-MY", { minimumFractionDigits: 0, maximumFractionDigits: 1 });

/** The chip beside a row, in the same words the page uses. */
function statusClass(status: string): string {
  const s = status.toUpperCase();
  if (s === "APPROVED") return "ok";
  if (s === "REJECTED" || s === "CANCELLED") return "no";
  return "wait";
}

export function leaveYearHtml(d: LeaveYearData, logoDataUri = ""): string {
  const summaryRows = d.summary.length === 0
    ? `<tr><td colspan="4" class="none">No leave of any kind was approved in ${d.year}.</td></tr>`
    : d.summary.map((s) => `
      <tr>
        <td>${esc(s.name)}</td>
        <td class="n">${s.entitlement === null ? "&mdash;" : num(s.entitlement)}</td>
        <td class="n">${num(s.taken)}</td>
        <td class="n">${s.balance === null ? "&mdash;" : num(s.balance)}</td>
      </tr>`).join("");

  const appRows = d.rows.length === 0
    ? `<tr><td colspan="7" class="none">No leave was applied for in ${d.year}.</td></tr>`
    : d.rows.map((r) => `
      <tr>
        <td class="mono">${esc(r.leave_no)}</td>
        <td>${esc(r.type_name)}</td>
        <td>${day(r.start_date)}</td>
        <td>${day(r.end_date)}</td>
        <td class="n">${num(r.days)}</td>
        <td><span class="chip ${statusClass(r.status)}">${esc(r.status)}</span></td>
        <td class="who">${
          r.settled_by.length === 0
            ? '<span class="dim">&mdash;</span>'
            : r.settled_by.map((a) =>
                `${esc(a.name)}${a.position ? ` <span class="dim">(${esc(a.position)})</span>` : ""}`,
              ).join("<br>")
        }</td>
      </tr>`).join("");

  // Counted off the applications, not off the summary above. Two leave
  // types can share a ceiling, so adding the summary rows up would count
  // the shared days twice. This is simply what was approved in the year.
  const totalTaken = d.rows
    .filter(r => r.status.toUpperCase() === "APPROVED")
    .reduce((t, r) => t + Number(r.days), 0);

  // Where a ceiling is shared the three columns do not add up, and a reader
  // is owed the reason rather than left to assume an error.
  const sharedCeiling = d.summary.some(s =>
    s.entitlement !== null && s.balance !== null
    && Math.abs(s.entitlement - s.taken - s.balance) > 0.001);

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<title>Leave Record ${d.year} — ${esc(d.applicant_name)}</title>
<style>
  *{box-sizing:border-box}
  body{margin:0;background:#eef2f7;font-family:"Segoe UI",Arial,sans-serif;color:#1f2937}
  .toolbar{position:sticky;top:0;display:flex;gap:8px;padding:10px 14px;background:#16335e}
  .btn-print,.btn-close{border:0;border-radius:6px;padding:7px 14px;font-size:13px;font-weight:600;cursor:pointer}
  .btn-print{background:#4a6da7;color:#fff}
  .btn-close{background:#e5e7eb;color:#374151}
  .sheet{width:210mm;min-height:297mm;margin:14px auto;padding:14mm;background:#fff;
         box-shadow:0 2px 16px rgba(22,51,94,.18)}
  .head{text-align:center;margin-bottom:14px}
  .head img{height:46px;margin-bottom:6px}
  .org{font-size:11px;letter-spacing:2px;text-transform:uppercase;color:#6b7280}
  .title{font-size:20px;font-weight:700;color:#16335e;margin-top:2px}
  .sub{font-size:13px;color:#6b7280}
  table{width:100%;border-collapse:collapse;margin-bottom:16px}
  caption{caption-side:top;text-align:left;background:#4a6da7;color:#fff;font-size:11px;
          font-weight:700;letter-spacing:1px;text-transform:uppercase;padding:5px 8px}
  th,td{border:1px solid #d6dee8;padding:5px 8px;font-size:11.5px;vertical-align:top}
  th{background:#f3f6fb;text-align:left;font-weight:700;color:#374151}
  td.n,th.n{text-align:right;font-variant-numeric:tabular-nums}
  td.mono{font-family:"Consolas",monospace;font-size:11px;white-space:nowrap}
  td.who{font-size:10.5px;line-height:1.45}
  .dim{color:#9ca3af}
  .none{text-align:center;color:#9ca3af;font-style:italic;padding:14px}
  tfoot td{background:#f3f6fb;font-weight:700}
  .chip{display:inline-block;border-radius:9px;padding:1px 7px;font-size:10px;font-weight:700}
  .chip.ok{background:#dcfce7;color:#166534}
  .chip.no{background:#fee2e2;color:#991b1b}
  .chip.wait{background:#fef3c7;color:#92400e}
  .note{border-left:3px solid #f59e0b;background:#fffbeb;padding:7px 10px;font-size:10.5px;
        color:#78350f;margin-bottom:14px}
  .foot{display:flex;justify-content:space-between;border-top:1px solid #d6dee8;
        padding-top:7px;font-size:10px;color:#6b7280}
  @media print{
    body{background:#fff}
    .toolbar{display:none}
    .sheet{width:auto;min-height:0;margin:0;padding:0;box-shadow:none}
    @page{size:A4;margin:12mm}
  }
</style></head>
<body>
  <div class="toolbar">
    <button class="btn-print" onclick="window.print()">Print / Save as PDF</button>
    <button class="btn-close" onclick="window.close()">Close</button>
  </div>

  <div class="sheet">
    <div class="head">
      ${logoDataUri ? `<img src="${logoDataUri}" alt="">` : ""}
      <div class="org">Lutheran Church in Malaysia</div>
      <div class="title">Leave Record</div>
      <div class="sub">Year ${d.year}</div>
    </div>

    <table>
      <caption>Who this is for</caption>
      <tbody>
        <tr>
          <th style="width:18%">Name</th><td style="width:32%">${esc(d.applicant_name)}</td>
          <th style="width:18%">Designation</th><td>${esc(d.designation || "—")}</td>
        </tr>
        <tr>
          <th>Email</th><td>${esc(d.applicant_email)}</td>
          <th>Days taken in ${d.year}</th><td class="n">${num(totalTaken)}</td>
        </tr>
      </tbody>
    </table>

    ${d.balancesAreCurrent ? "" : `<div class="note">
      <strong>Entitlement and balance are not shown for ${d.year}.</strong>
      They are worked out from years of service as they stand today, so quoting
      this year&rsquo;s figure against a past year&rsquo;s record would print a number that
      was never true. Days taken below is the record itself and is exact.
    </div>`}

    <table>
      <caption>Leave by type</caption>
      <thead>
        <tr>
          <th style="width:46%">Type</th>
          <th class="n">Entitled</th>
          <th class="n">Taken</th>
          <th class="n">Balance</th>
        </tr>
      </thead>
      <tbody>${summaryRows}</tbody>
    </table>
    ${sharedCeiling ? `<div class="note" style="border-left-color:#4a6da7;background:#f3f6fb;color:#374151">
      Some of these types draw on one ceiling between them &mdash; sick leave and
      hospitalisation leave, for instance &mdash; so days taken against one reduce
      what is left of the other. Where that applies, entitled less taken will
      not equal the balance, and the balance is the figure to go by.
    </div>` : ""}

    <table>
      <caption>Every application in ${d.year}</caption>
      <thead>
        <tr>
          <th>Ref</th><th>Type</th><th>From</th><th>To</th>
          <th class="n">Days</th><th>Status</th><th>Settled by</th>
        </tr>
      </thead>
      <tbody>${appRows}</tbody>
    </table>

    <div class="foot">
      <span>Taken from the leave system on ${day(d.printed_at)}. It reflects the record as at that moment.</span>
      <span>${esc(d.applicant_name)} &middot; ${d.year}</span>
    </div>
  </div>
</body></html>`;
}

export function openLeaveYear(d: LeaveYearData, logoDataUri = "") {
  const w = window.open("", "_blank");
  if (!w) return;
  w.document.write(leaveYearHtml(d, logoDataUri));
  w.document.close();
}
