// The claim's own items, as a table.
//
// Lifted out of the submit page so it can be LOOKED AT. Nobody working on
// this codebase can sign in to the form, so until now the only way to check
// a change to it was to reason about the JSX — which is how the Type column
// came to be added without anyone seeing it. scripts/preview-claim.tsx
// renders this very component, so a preview cannot drift from the form: they
// are the same file.
//
// General and Personal share it. A Personal claim gains the Type column,
// because its money comes off an allowance and a general payment to a
// supplier does not. Travel has a table of its own: its rows carry a route,
// a distance and a rate, which is a different shape rather than this one with
// extra columns.

import { Trash2 } from "lucide-react";
import type { PVLineItem } from "@/lib/types";

export interface ClaimItemsTableProps {
  items: PVLineItem[];
  /** Adds the Type column, and lets the blank rows be clicked to add. */
  isPersonalClaim: boolean;
  /** What Type offers. Empty for a general claim, which has no Type. */
  entitlements: { code: string; name: string }[];
  /** The claim's date, shown on a row that has none of its own. */
  pvDate: string;
  total: number;
  onUpdate: (idx: number, field: keyof PVLineItem, value: string | number) => void;
  onAdd: () => void;
  onRemove: (idx: number) => void;
}

export function ClaimItemsTable({
  items, isPersonalClaim, entitlements, pvDate, total, onUpdate, onAdd, onRemove,
}: ClaimItemsTableProps) {
  return (
            <table className="w-full border-collapse border border-stone-800 text-sm" style={{ minWidth: isPersonalClaim ? 540 : 420 }}>
              <thead>
                <tr className="bg-stone-50">
                  <th className="border border-stone-800 px-2 py-1.5 text-center text-xs font-bold w-8">#</th>
                  <th className="border border-stone-800 px-2 py-1.5 text-center text-xs font-bold w-28">Date 日期</th>
                  {/* Only a personal claim: a general payment to a supplier
                      is not drawn on anybody's allowance. */}
                  {isPersonalClaim && (
                    <th className="border border-stone-800 px-2 py-1.5 text-left text-xs font-bold w-36">Type 类型</th>
                  )}
                  <th className="border border-stone-800 px-2 py-1.5 text-left text-xs font-bold">PARTICULARS 事项</th>
                  <th className="border border-stone-800 px-2 py-1.5 text-right text-xs font-bold w-28">Amount 数目 (RM)</th>
                  <th className="border border-stone-800 w-8 print:hidden" />
                </tr>
              </thead>
              <tbody>
                {items.map((item, idx) => (
                  <tr key={idx} className="group">
                    <td className="border border-stone-800 px-2 py-1 text-center text-xs text-stone-500">{idx + 1}</td>
                    <td className="border border-stone-800 px-1 py-0.5">
                      <input type="date" className="w-full outline-none text-xs text-stone-600 bg-transparent border-0 py-0.5" value={item.date || pvDate} onChange={e => onUpdate(idx, "date", e.target.value)} />
                    </td>
                    {isPersonalClaim && (
                      <td className="border border-stone-800 px-1 py-0.5">
                        <select value={item.claim_code ?? ""}
                          onChange={e => onUpdate(idx, "claim_code", e.target.value)}
                          className="w-full outline-none text-xs bg-transparent border-0 py-0.5 cursor-pointer">
                          <option value="">— Select —</option>
                          {entitlements.map(ent => <option key={ent.code} value={ent.code}>{ent.name}</option>)}
                        </select>
                      </td>
                    )}
                    <td className="border border-stone-800 px-1 py-0.5">
                      <textarea rows={1} className="w-full outline-none text-sm bg-transparent border-0 py-0.5 placeholder:text-stone-300 resize-none overflow-hidden leading-snug" placeholder="Description of item / service" value={item.description}
                        onChange={e => { onUpdate(idx, "description", e.target.value); e.target.style.height = "auto"; e.target.style.height = e.target.scrollHeight + "px"; }}
                        onFocus={e => { e.target.style.height = "auto"; e.target.style.height = e.target.scrollHeight + "px"; }} />
                    </td>
                    <td className="border border-stone-800 px-1 py-0.5">
                      <input type="number" min="0" step="0.01" className="w-full outline-none text-sm text-right bg-transparent border-0 py-0.5 placeholder:text-stone-300" placeholder="0.00" value={item.amount || ""} onChange={e => onUpdate(idx, "amount", e.target.value)} />
                    </td>
                    <td className="border border-stone-800 px-1 py-0.5 text-center print:hidden">
                      {items.length > 1 && (
                        <button type="button" onClick={() => onRemove(idx)} className="text-stone-300 hover:text-red-400 transition-colors p-0.5"><Trash2 size={12} /></button>
                      )}
                    </td>
                  </tr>
                ))}
                {Array.from({ length: Math.max(0, 5 - items.length) }).map((_, i) => (
                  // Click-to-add on the blank rows is the travel table's
                  // affordance, brought over with the rest of it. Only for
                  // a personal claim: the general form is unchanged, and
                  // it is used every day by people who did not ask for it
                  // to start behaving differently.
                  <tr key={`pad-${i}`}
                      className={`h-8 ${isPersonalClaim ? "cursor-pointer hover:bg-amber-50/40 group/pad" : ""}`}
                      onClick={isPersonalClaim ? onAdd : undefined}>
                    <td className="border border-stone-800 px-2 py-1 text-center text-xs text-stone-300">{items.length + i + 1}</td>
                    <td className="border border-stone-800" />
                    {isPersonalClaim && <td className="border border-stone-800" />}
                    <td className="border border-stone-800 px-2 text-xs text-stone-300 italic group-hover/pad:text-stone-400">
                      {isPersonalClaim && i === 0 ? "Click to add item…" : ""}
                    </td>
                    <td className="border border-stone-800" />
                    <td className="border border-stone-800 print:hidden" />
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-stone-50">
                  <td colSpan={isPersonalClaim ? 4 : 3} className="border border-stone-800 px-3 py-1.5 text-right text-sm font-bold">TOTAL AMOUNT 总数额</td>
                  <td className="border border-stone-800 px-2 py-1.5 text-right text-sm font-bold text-stone-800">{total > 0 ? total.toFixed(2) : "—"}</td>
                  <td className="border border-stone-800 print:hidden" />
                </tr>
              </tfoot>
            </table>
  );
}
