"use client";
// Getting to one person's statement, and from there to their record.
//
// Extracted from the viewer so both can be previewed with data in them. The
// viewer reaches its interesting states only after reading a year for
// eighty-five people, which a static render will never do.
//
// WHY A BOX AND NOT A DROPDOWN. Eighty-five names in a select is a scroll,
// and the thing somebody knows is how the name starts, not where it sits in
// an alphabetical list. Typing three letters is faster than finding a row.

import { Search, SquarePen } from "lucide-react";
import type { Match } from "@/lib/payroll/employee-search";

export interface JumpTarget {
  id: string;
  full_name?: string | null;
  emp_no?: string | null;
}

export function StatementJumpBar({
  query, suggestions, total, open, current,
  onQuery, onOpen, onPick,
}: {
  query: string;
  suggestions: Match<JumpTarget>[];
  total: number;
  open: boolean;
  /** Whose record the Edit button should reach, if a sheet is on screen. */
  current: JumpTarget | null;
  onQuery: (v: string) => void;
  onOpen: (v: boolean) => void;
  onPick: (index: number) => void;
}) {
  return (
    <>
      <div className="relative">
        <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-stone-300" />
        <input value={query} placeholder="Jump to…" aria-label="Jump to an employee"
          onChange={e => { onQuery(e.target.value); onOpen(true); }}
          onFocus={() => onOpen(true)}
          // Closed late, so a click on a suggestion lands before the list goes.
          onBlur={() => setTimeout(() => onOpen(false), 120)}
          onKeyDown={e => {
            if (e.key === "Enter" && suggestions.length) { e.preventDefault(); onPick(suggestions[0].index); }
            if (e.key === "Escape") { onQuery(""); onOpen(false); }
          }}
          className="w-44 rounded-lg border border-stone-200 py-1.5 pl-7 pr-2 text-sm text-stone-700 placeholder:text-stone-300 focus:border-[#4a6da7] focus:outline-none" />
        {open && suggestions.length > 0 && (
          <ul className="absolute right-0 z-30 mt-1 w-72 overflow-hidden rounded-xl border border-stone-200 bg-white shadow-lg">
            {suggestions.map(m => (
              <li key={m.person.id}>
                {/* onMouseDown prevented so the input's blur does not close
                    the list out from under the click. */}
                <button type="button" onMouseDown={e => e.preventDefault()}
                  onClick={() => onPick(m.index)}
                  className="flex w-full items-baseline justify-between gap-2 px-3 py-2 text-left hover:bg-stone-50">
                  <span className="truncate text-[13px] text-stone-800">{m.person.full_name}</span>
                  <span className="shrink-0 text-[11px] text-stone-400">
                    {m.person.emp_no} · {m.index + 1} of {total}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/*
        The way from a wrong figure to where it is fixed. A plain anchor
        rather than next/link: this opens a new tab, so there is no
        client-side navigation to do and nothing to prefetch. A new tab,
        because the person checking is part way through a stack of
        eighty-five and losing their place to correct one line is how the
        other eighty-four stop being checked.
      */}
      {current && (
        <a href={`/payroll/${current.id}`} target="_blank" rel="noopener noreferrer"
          title={`Open ${current.full_name}'s record in a new tab`}
          className="flex items-center gap-1.5 rounded-lg border border-stone-200 px-2.5 py-1.5 text-sm font-semibold text-stone-600 hover:border-[#4a6da7]/40 hover:text-[#4a6da7]">
          <SquarePen size={14} /> Edit record
        </a>
      )}
    </>
  );
}
