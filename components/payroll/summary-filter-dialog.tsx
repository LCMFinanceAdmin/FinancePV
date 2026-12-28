"use client";
// Which people the payroll summary should answer for.
//
// The summary used to run straight off whatever the chips had left on
// screen. That is right when somebody has just set the chips, and wrong the
// rest of the time: the button sits a long way down the page from them, and
// "what do the pastors cost" meant setting a chip, reading the figure, and
// remembering to unset it again. Asking outright costs one click and removes
// the chance of reading a total for a list you had forgotten was narrowed.
//
// EVERY OPTION CARRIES ITS COUNT. A summary of nobody looks identical to a
// summary that has not finished, and a group whose count is zero is worth
// seeing before you wait for it rather than after.

import { useEffect } from "react";
import { X, Users } from "lucide-react";

/** "All" is not a tag; it is the absence of one, and it is the default. */
export const ALL = "ALL" as const;

export interface SummaryChoice<T extends string> {
  key: T | typeof ALL;
  label: string;
  hint?: string;
  count: number;
}

export function SummaryFilterDialog<T extends string>({ choices, busy, onChoose, onClose }: {
  choices: SummaryChoice<T>[];
  busy?: boolean;
  onChoose: (key: T | typeof ALL) => void;
  onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const all = choices.find(c => c.key === ALL);
  const rest = choices.filter(c => c.key !== ALL);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-stone-900/50 p-4" onClick={onClose}>
      <div className="w-full max-w-md overflow-hidden rounded-2xl bg-white" onClick={e => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-4 border-b border-stone-100 px-5 py-3">
          <div>
            <h2 className="flex items-center gap-2 text-base font-bold text-stone-800">
              <Users size={17} className="text-[#a0522d]" /> Summarise which people?
            </h2>
            <p className="mt-0.5 text-xs text-stone-500">
              Age, service, gross, EPF, SOCSO, EIS, PCB, EPL and PTPTN on the
              salaries they are on now.
            </p>
          </div>
          <button onClick={onClose} className="p-1 text-stone-400 hover:text-stone-600" aria-label="Close">
            <X size={17} />
          </button>
        </div>

        <div className="max-h-[60vh] overflow-auto p-3">
          {/* The default, set apart so it is the thing the eye lands on. */}
          {all && (
            <button onClick={() => onChoose(ALL)} disabled={busy || all.count === 0}
              className="mb-2 flex w-full items-center justify-between gap-3 rounded-xl border-2 border-[#a0522d] bg-[#a0522d]/5 px-3.5 py-2.5 text-left hover:bg-[#a0522d]/10 disabled:opacity-40">
              <span>
                <span className="block text-sm font-bold text-stone-800">{all.label}</span>
                {all.hint && <span className="block text-[11px] text-stone-500">{all.hint}</span>}
              </span>
              <span className="shrink-0 rounded-lg bg-[#a0522d] px-2 py-0.5 text-xs font-bold text-white">
                {all.count}
              </span>
            </button>
          )}
          <div className="grid grid-cols-2 gap-1.5">
            {rest.map(c => (
              <button key={c.key} onClick={() => onChoose(c.key)} disabled={busy || c.count === 0}
                title={c.hint}
                className="flex items-center justify-between gap-2 rounded-xl border border-stone-200 px-3 py-2 text-left hover:border-[#a0522d]/50 hover:bg-[#a0522d]/5 disabled:opacity-35 disabled:hover:border-stone-200 disabled:hover:bg-transparent">
                <span className="truncate text-[13px] font-semibold text-stone-700">{c.label}</span>
                <span className="shrink-0 text-xs font-bold text-stone-400">{c.count}</span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
