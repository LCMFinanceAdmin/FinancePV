// A person's pay, and how it got there.
//
// Out of app/(app)/my-salary so it can be rendered without a login — the page
// is behind one and nobody working on this codebase has it, so a change here
// used to be checked by reading the JSX. scripts/preview-salary-history.tsx
// renders this very file.
//
// It shows the GROSS. The table it replaced printed base_salary under a
// heading of "Salary" and compared one base to the next, which told one
// employee "no change" across a RM260 rise because his base was RM4,000 at
// both ends. See lib/payroll/salary-progression.ts for the arithmetic and
// for what the data cannot say.

import { formatCurrency, formatDate } from "@/lib/utils";

/**
 * A figure with no currency on it.
 *
 * For the small line under a total, where the total above already carries the
 * RM. Repeating it three times along one of those lines is what wrapped the
 * change to three rows and pushed the reason off the side of the table.
 */
const num = (v: number) =>
  Number(v).toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
import { CardBody } from "@/components/ui/card";
import type { ProgressionStep, ProgressionSummary } from "@/lib/payroll/salary-progression";

/** A history column head. Right-aligned for the money ones. */
function Th({ children, right }: { children: React.ReactNode; right?: boolean }) {
  return (
    <th className={`py-2 text-xs font-semibold uppercase tracking-wide text-stone-500 ${
      right ? "px-3 text-right" : "px-5 text-left"}`}>
      {children}
    </th>
  );
}

export function SalaryHistory({ steps, summary }: {
  steps: ProgressionStep[];
  summary: ProgressionSummary | null;
}) {
  // The allowance column only earns its width where somebody has one.
  const anyAllowance = steps.some(x => x.allowances !== 0);
  return (
    steps.length === 0 ? (
      <CardBody><p className="text-sm text-stone-500">Nothing recorded yet.</p></CardBody>
    ) : (
      <>
        {/* The whole rise in one sentence, which is the question being
            asked. Left out where there is only one record and it would
            restate the single row below it. */}
        {summary && !summary.singleRecord && (
          <div className="border-b border-[#e3edf9] bg-[#f5f9ff] px-5 py-3 text-sm text-stone-600">
            <span className="tabular-nums font-semibold text-stone-800">
              {formatCurrency(summary.from.gross)}
            </span>{" "}
            from {formatDate(summary.from.date)} to{" "}
            <span className="tabular-nums font-semibold text-stone-800">
              {formatCurrency(summary.to.gross)}
            </span>{" "}
            now
            {summary.change !== 0 && (
              <>
                {" \u2014 up "}
                <span className="tabular-nums font-semibold text-green-700">
                  {formatCurrency(summary.change)}
                </span>
                {summary.fromIncrements === summary.change
                  ? ", all of it increments"
                  : summary.fromIncrements > 0
                    ? `, ${formatCurrency(summary.fromIncrements)} of it increments`
                    : ""}
              </>
            )}.
          </div>
        )}
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-[#e3edf9] bg-[#f5f9ff]">
              <tr>
                <Th>Effective from</Th>
                <Th right>Base</Th>
                <Th right>Increments</Th>
                {anyAllowance && <Th right>Allowances</Th>}
                <Th right>Gross</Th>
                <Th right>Change</Th>
                <Th>Reason</Th>
              </tr>
            </thead>
            <tbody>
              {steps.map(step => (
                <tr key={step.row.id ?? step.row.effective_from} className="border-b border-[#eef4fc] last:border-0 align-top">
                  <td className="px-5 py-2 whitespace-nowrap text-stone-700">{formatDate(step.row.effective_from)}</td>
                  <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap text-stone-600">{formatCurrency(step.row.base_salary)}</td>
                  <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap text-stone-600">
                    {step.increments === 0 ? <span className="text-stone-300">—</span> : formatCurrency(step.increments)}
                    {/* The two halves named, because "increments" is the
                        figure people query and the split is the answer. */}
                    {step.increments > 0 && Number(step.row.increment_current) > 0 && (
                      <div className="text-[11px] font-normal text-stone-400">
                        {num(step.row.increment_carried)} carried
                        {" + "}{num(step.row.increment_current)} this year
                      </div>
                    )}
                  </td>
                  {anyAllowance && (
                    <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap text-stone-600">
                      {step.allowances === 0 ? <span className="text-stone-300">—</span> : formatCurrency(step.allowances)}
                    </td>
                  )}
                  <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap font-semibold text-stone-800">{formatCurrency(step.gross)}</td>
                  <td className={`px-3 py-2 text-right tabular-nums ${
                    step.change == null ? "text-stone-300"
                    : step.change > 0 ? "text-green-600"
                    : step.change < 0 ? "text-red-600" : "text-stone-400"}`}>
                    {step.change == null ? "\u2014"
                      : step.change === 0 ? "no change"
                      : `${step.change > 0 ? "+" : "\u2212"}${formatCurrency(Math.abs(step.change))}`}
                    {/* What moved. A total that changed by nothing can
                        still have had money move inside it, and that is
                        exactly the case somebody comes here to query. */}
                    {step.moves.length > 0 && (
                      <div className="text-[11px] font-normal text-stone-400">
                        {step.moves.map(m =>
                          `${m.delta > 0 ? "+" : "\u2212"}${num(Math.abs(m.delta))} ${m.short}`
                        ).join(", ")}
                      </div>
                    )}
                  </td>
                  <td className="px-5 py-2 text-stone-500">{step.row.reason || "\u2014"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {/* Said plainly, so nobody hunts for a year-by-year history that
            does not exist. scripts/increment-worksheet.ts puts it the
            same way about the same column. */}
        {steps.some(x => x.carriedIsAccumulated) && (
          <div className="border-t border-[#eef4fc] px-5 py-2.5 text-xs leading-relaxed text-stone-400">
            Increments carried is the total of awards from earlier years. They are held as
            one figure and are not recorded award by award, so the years cannot be listed
            separately here.
          </div>
        )}
      </>
    )
  );
}
