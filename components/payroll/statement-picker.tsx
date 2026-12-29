"use client";
// Which of the people on the list are in this batch.
//
// The directory's filter already decides who is in the stack, and most of
// the time the answer is "all of them, print it". But a year's statements do
// not go out in one act: the pastors go to one meeting and the HQ staff to
// another, somebody is away until February, three were reprinted because a
// figure moved. Finance was doing that by filtering the directory again and
// reopening the stack, which reloads eighty-five people's records to change
// a mind about four of them.
//
// EVERYONE IS NOT A SET OF EVERYBODY. The default is `null`, which means the
// list as it stands. Holding it as a set instead would mean a person added
// to the filter behind this panel silently arriving unticked, and a batch
// quietly short of a statement is the failure this whole screen exists to
// stop.

import { useMemo, useState } from "react";
import { Check, ListChecks, Search, X } from "lucide-react";
import {
  chosenCount, isChosen, setMany, toggleOne, type Pickable,
} from "@/lib/payroll/batch-selection";

/**
 * The rules live in lib/payroll/batch-selection, where they can be tested.
 * This file holds JSX and the test loader cannot read a file that does --
 * and these rules decide how many statements come out of a printer, which
 * is not something to leave resting on a screenshot.
 */
export interface PickablePerson extends Pickable {
  full_name?: string | null;
  emp_no?: string | null;
}

const fold = (v: unknown) => (typeof v === "string" ? v : "").toLowerCase();

export function StatementPicker({
  people, selected, onChange, open, onOpen, disabled,
}: {
  people: readonly PickablePerson[];
  /** null means everyone who can be printed — see the note above. */
  selected: ReadonlySet<string> | null;
  onChange: (next: Set<string> | null) => void;
  open: boolean;
  onOpen: (v: boolean) => void;
  disabled?: boolean;
}) {
  const [query, setQuery] = useState("");
  const printable = useMemo(() => people.filter(p => p.printable), [people]);
  const count = chosenCount(people, selected);

  const shown = useMemo(() => {
    const q = fold(query).trim();
    if (!q) return people;
    return people.filter(p => fold(p.full_name).includes(q) || fold(p.emp_no).includes(q));
  }, [people, query]);

  const toggle = (p: PickablePerson) => onChange(toggleOne(people, selected, p.id));
  /** All and none of what is on screen, so a search narrows what they act on. */
  const bulk = (on: boolean) => onChange(setMany(people, selected, shown, on));

  return (
    <div className="relative">
      <button type="button" onClick={() => onOpen(!open)} disabled={disabled}
        aria-expanded={open}
        className={`flex items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 py-1.5 text-sm font-semibold disabled:opacity-35 ${
          selected === null
            ? "border-stone-200 bg-white text-stone-600 hover:border-[#4a6da7]/40 hover:text-[#4a6da7]"
            : "border-[#4a6da7] bg-[#4a6da7]/5 text-[#4a6da7]"}`}
        title="Choose who is in this batch">
        <ListChecks size={15} />
        {count} of {printable.length}
      </button>

      {open && (
        <>
          {/* Clicking anywhere else puts it away. Behind the panel, so a
              click inside is not also a click outside. */}
          <div className="fixed inset-0 z-30" onClick={() => onOpen(false)} />
          <div className="absolute right-0 z-40 mt-1 flex max-h-[26rem] w-80 flex-col overflow-hidden rounded-xl border border-stone-200 bg-white shadow-xl">
            <div className="flex items-center gap-2 border-b border-stone-100 px-3 py-2">
              <Search size={13} className="shrink-0 text-stone-300" />
              <input value={query} onChange={e => setQuery(e.target.value)} autoFocus
                placeholder="Find a name or number" aria-label="Find a name or number"
                onKeyDown={e => { if (e.key === "Escape") { setQuery(""); onOpen(false); } }}
                className="min-w-0 flex-1 text-sm text-stone-700 placeholder:text-stone-300 focus:outline-none" />
              <button type="button" onClick={() => onOpen(false)}
                className="shrink-0 text-stone-300 hover:text-stone-500" aria-label="Done">
                <X size={14} />
              </button>
            </div>

            <div className="flex items-center justify-between gap-2 border-b border-stone-100 bg-stone-50/70 px-3 py-1.5 text-[11px]">
              <span className="text-stone-500">
                {query ? `${shown.length} shown` : `${printable.length} with a salary on record`}
              </span>
              <span className="flex gap-1.5">
                <button type="button" onClick={() => bulk(true)}
                  className="font-semibold text-[#4a6da7] hover:underline">
                  {query ? "All shown" : "All"}
                </button>
                <span className="text-stone-300">·</span>
                <button type="button" onClick={() => bulk(false)}
                  className="font-semibold text-stone-500 hover:underline">None</button>
              </span>
            </div>

            <ul className="min-h-0 flex-1 overflow-y-auto py-1">
              {shown.map(p => {
                const on = isChosen(p, selected);
                return (
                  <li key={p.id}>
                    <button type="button" onClick={() => toggle(p)} disabled={!p.printable}
                      className={`flex w-full items-center gap-2.5 px-3 py-1.5 text-left hover:bg-stone-50 disabled:hover:bg-transparent ${
                        p.printable ? "" : "opacity-40"}`}>
                      <span className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                        on ? "border-[#4a6da7] bg-[#4a6da7] text-white" : "border-stone-300 bg-white"}`}>
                        {on && <Check size={11} strokeWidth={3} />}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-[13px] text-stone-800">{p.full_name}</span>
                      <span className="shrink-0 text-[11px] text-stone-400">
                        {p.printable ? p.emp_no : "no salary"}
                      </span>
                    </button>
                  </li>
                );
              })}
              {shown.length === 0 && (
                <li className="px-3 py-4 text-center text-[13px] text-stone-400">Nobody by that name</li>
              )}
            </ul>
          </div>
        </>
      )}
    </div>
  );
}
