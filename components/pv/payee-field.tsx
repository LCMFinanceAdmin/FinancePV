"use client";
// The Payable To box, with what the vouchers already know behind it.
//
// Typing a bank account is the slowest and most error-prone thing on this
// form, and for most payments it is the same number as last time. Start
// typing a payee who has been paid before and the rest is offered.
//
// IT IS STILL A FREE-TEXT BOX. Payees are not a closed set — a new supplier
// has to be typeable — so this suggests and never constrains. Nothing is
// filled until somebody picks a name.
//
// AND IT SAYS WHEN THERE IS MORE THAN ONE ACCOUNT. A payee paid into two
// accounts over the years is the case this has to get right: filling the
// newer one silently is how money reaches a closed account. The warning
// stays on the form after the fill, because the moment to notice is while
// the voucher is still being written.

import { useState, useMemo, useRef, useEffect } from "react";
import { History, AlertTriangle } from "lucide-react";
import {
  matchPayees, findPayee, type KnownPayee,
} from "@/lib/payee-book";

export interface PayeeFill {
  payee_name: string;
  payee_bank_name: string;
  payee_bank_acct: string;
  biller_code: string;
  payment_method: string;
}

export function PayeeField({ value, book, onChange, onPick, className, placeholder, required }: {
  value: string;
  book: KnownPayee[];
  /** Typing. Only the name changes. */
  onChange: (name: string) => void;
  /** Picking. The banking details come with it. */
  onPick: (fill: PayeeFill) => void;
  className?: string;
  placeholder?: string;
  required?: boolean;
}) {
  const [focused, setFocused] = useState(false);
  const [picked, setPicked] = useState<KnownPayee | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);

  const matches = useMemo(() => matchPayees(book, value), [book, value]);
  // The warning follows the NAME, not the click: somebody who types a payee
  // in full, or comes back to a half-finished form, needs it just as much.
  const known = useMemo(() => findPayee(book, value), [book, value]);
  const warnAbout = known ?? picked;
  const multiple = warnAbout && warnAbout.otherAccounts.length > 0 ? warnAbout : null;

  useEffect(() => {
    function away(e: MouseEvent) {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setFocused(false);
    }
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, []);

  function choose(p: KnownPayee) {
    setPicked(p);
    setFocused(false);
    onPick({
      payee_name: p.name,
      payee_bank_name: p.bank_name,
      payee_bank_acct: p.bank_acct,
      biller_code: p.biller_code,
      payment_method: p.payment_method,
    });
  }

  return (
    <div ref={boxRef} className="relative">
      <input className={className} value={value} required={required}
        placeholder={placeholder} autoComplete="off"
        onChange={e => { onChange(e.target.value); setPicked(null); setFocused(true); }}
        onFocus={() => setFocused(true)} />

      {focused && matches.length > 0 && (
        <ul className="absolute z-20 mt-1 w-full overflow-hidden rounded-xl border border-stone-200 bg-white shadow-lg">
          {matches.map(p => (
            <li key={p.name}>
              <button type="button" onClick={() => choose(p)}
                className="flex w-full items-start gap-2 px-3 py-2 text-left hover:bg-stone-50">
                <History size={12} className="mt-0.5 shrink-0 text-stone-300" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] text-stone-800">{p.name}</span>
                  <span className="block truncate text-[11px] text-stone-400">
                    {p.bank_acct
                      ? `${p.bank_name || "Bank"} · ${p.bank_acct}`
                      : "No bank details on record"}
                    {p.times > 1 ? ` · paid ${p.times} times` : ""}
                    {p.otherAccounts.length > 0 ? " · more than one account" : ""}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {multiple && (
        <p className="mt-1 flex items-start gap-1 text-[11px] font-medium text-amber-700">
          <AlertTriangle size={12} className="mt-px shrink-0" />
          <span>
            {multiple.name} has been paid into more than one account. This is the
            most recent{multiple.bank_acct ? ` (${multiple.bank_acct})` : ""}; the
            others are {multiple.otherAccounts.map(a => a.bank_acct).join(", ")}.
            Check which one is right before you submit.
          </span>
        </p>
      )}
    </div>
  );
}
