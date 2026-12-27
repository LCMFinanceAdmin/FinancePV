// The ministry verification, in words.
//
// Extracted so it can be previewed on its own — the voucher page is nearly
// three thousand lines and nothing inside it can be looked at in isolation.
//
// The block above this one is a signature line: a tick and a name, or an
// empty rule. That is the whole problem. An empty rule is three different
// situations wearing one face — waiting on somebody, never required, or
// given on submission — and a reader checking a voucher should not have to
// infer which from the absence of ink.

import { CheckCircle2, Clock, MinusCircle } from "lucide-react";
import { verificationLabel, type Verification } from "@/lib/pv-verification";

const TONE: Record<Verification["kind"], string> = {
  verified:       "border-green-200 bg-green-50/70 text-green-900",
  awaiting:       "border-amber-200 bg-amber-50/70 text-amber-900",
  "not-required": "border-stone-200 bg-stone-50 text-stone-500",
};

/** The tick, name or status that sits on the ruled signature line. */
export function VerificationMark({ v }: { v: Verification }) {
  if (v.kind === "verified") return (
    <div className="flex h-full items-center gap-1 text-[12px] text-green-700">
      <CheckCircle2 size={11} /><span>{v.name}</span>
    </div>
  );
  if (v.kind === "awaiting") return (
    <div className="flex h-full items-center gap-1 text-[12px] text-amber-700">
      <Clock size={11} /><span>Not yet verified</span>
    </div>
  );
  return (
    <div className="flex h-full items-center gap-1 text-[12px] text-stone-400">
      <MinusCircle size={11} /><span>Not required</span>
    </div>
  );
}

/** What that state means, said plainly, with the reason it gave. */
export function VerificationNote({ v, when }: {
  v: Verification;
  /** Formatted date, from the page's own formatter. */
  when?: string | null;
}) {
  return (
    <div className={`mt-1.5 rounded-lg border px-2 py-1.5 text-[12px] leading-snug ${TONE[v.kind]}`}>
      {/*
        The heading is only worth printing where the ruled line above shows
        a NAME. Where it already shows the status — "Not yet verified",
        "Not required" — repeating it here is the same words twice, one
        line apart, and the eye stops reading things that repeat.
      */}
      {v.kind === "verified" && (
        <div>
          <span className="font-semibold">{verificationLabel(v)}</span>
          {when && <span className="text-[11px] opacity-80">{" · "}{when}</span>}
        </div>
      )}
      {v.because && (
        <span className={v.kind === "verified"
          ? "mt-0.5 block text-[11px] opacity-90"
          : "block text-[12px]"}>{v.because}</span>
      )}
    </div>
  );
}
