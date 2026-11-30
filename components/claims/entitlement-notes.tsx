// What an allowance allows, and what this claim has taken off it.
//
// Out of the submit page so it can be rendered without a login — the form is
// behind one and nobody working on this codebase has it, so a change here
// used to be checked by reading the JSX. scripts/preview-claim.tsx renders
// these very components beside the items table.

import {
  entitlementTotals, untypedTotal,
} from "@/lib/claims/entitlement-lines";
import type { PVLineItem } from "@/lib/types";

/**
 * What the chosen entitlement allows, and whether this claim fits inside it.
 *
 * Warns rather than blocks. The Terms and Conditions have exceptions, the
 * approvers can see the same figures, and a form that refuses the claim only
 * moves the conversation off the record.
 */
export function ClaimEntitlementNote(
  { ent, amount, label }: { ent: ClaimEntitlement | null; amount: number; label?: boolean },
) {
  if (!ent) return null;

  const rm = (n: number) => `RM${n.toFixed(2)}`;
  const parts: string[] = [];
  if (ent.percent_covered < 100) parts.push(`${ent.percent_covered}% of the bill`);
  if (ent.unit_rate) parts.push(`${rm(ent.unit_rate)} per ${ent.unit_label ?? "unit"}`);

  const yearly = ent.basis === "YEARLY" && ent.cap_amount != null;
  const over = yearly && ent.remaining != null && amount > ent.remaining;
  const perEventOver = ent.basis === "PER_EVENT" && ent.cap_amount != null && amount > ent.cap_amount;

  return (
    <div className={`mt-1.5 rounded-lg border px-3 py-2 text-[11px] leading-relaxed ${
      over || perEventOver
        ? "border-amber-300 bg-amber-50 text-amber-800"
        : "border-[#dce9fb] bg-[#f5f9ff] text-stone-600"}`}>
      {/* Named only when there is more than one note, because then nothing
          else on the screen says which allowance this one is about.

          "on this claim" is not padding. Under it sits what is LEFT of the
          allowance, and the two are often the same number for different
          reasons — RM240 claimed against RM240 remaining read as one figure
          repeated. */}
      {label && (
        <div className="font-bold text-stone-700">{ent.name} — {rm(amount)} on this claim</div>
      )}
      {yearly && (
        <>
          <strong>{rm(ent.remaining ?? 0)}</strong> left of {rm(ent.cap_amount ?? 0)} this year
          {ent.used ? <> · {rm(ent.used)} already claimed</> : null}
        </>
      )}
      {ent.basis === "PER_EVENT" && (
        <>Up to <strong>{rm(ent.cap_amount ?? 0)}</strong> per occasion</>
      )}
      {ent.basis === "UNLIMITED" && (
        <>No yearly ceiling{parts.length ? <> — {parts.join(", ")}</> : null}</>
      )}
      {ent.basis !== "UNLIMITED" && parts.length > 0 && <> · {parts.join(", ")}</>}
      {(over || perEventOver) && (
        <div className="mt-1 font-semibold">
          This claim of {rm(amount)} is above that. You can still submit it — your approvers
          will see the same figures.
        </div>
      )}
      {ent.note && <div className="mt-1 text-stone-400">{ent.note}{ent.source ? ` (${ent.source})` : ""}</div>}
    </div>
  );
}

/**
 * One note per allowance this claim draws on, plus a word about any money
 * that has not been told which allowance it comes off.
 *
 * A single note against the claim total was right while a claim could only
 * draw on one entitlement. Against a mixed claim it checked the whole amount
 * against one cap: the dental allowance would read as overspent because of a
 * book, and the book allowance as untouched.
 */
export function ClaimEntitlementNotes(
  { lines, entitlements }: { lines: PVLineItem[]; entitlements: ClaimEntitlement[] },
) {
  const totals = entitlementTotals(lines, entitlements);
  const loose = untypedTotal(lines);
  if (totals.length === 0 && loose === 0) return null;
  return (
    <div className="mt-1.5 space-y-1.5">
      {totals.map(({ ent, amount }) => (
        <ClaimEntitlementNote key={ent.code} ent={ent} amount={amount}
          label={totals.length > 1} />
      ))}
      {loose > 0 && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] leading-relaxed text-amber-800">
          <strong>RM{loose.toFixed(2)}</strong> has no entitlement against it. Choose a Type
          for every line, so each allowance is charged what came off it.
        </div>
      )}
    </div>
  );
}

export interface ClaimEntitlement {
  code: string; name: string; basis: string;
  percent_covered: number; cap_amount: number | null;
  used: number | null; remaining: number | null;
  unit_rate: number | null; unit_label: string | null;
  source: string | null; note: string | null;
}
