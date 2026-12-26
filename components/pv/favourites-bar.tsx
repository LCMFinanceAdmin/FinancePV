"use client";
// The forms somebody files over and over, kept where they file them.
//
// "Travel to Ministerium" is the same voucher every month: the same payee, the
// same ministry, the same two lines with only the date and the amount moving.
// Nobody should type it twelve times a year.
//
// ONE KIND OF FAVOURITE, not two. A saved payee and a saved form are the same
// object here, filling whatever it happens to carry — see lib/favourites.ts
// for why. The line under each name says what picking it will do, so the
// difference is visible without being modelled.
//
// It writes nothing to the voucher. Picking a favourite fills the form in
// front of somebody who can then change any of it; the voucher is submitted
// by the same button as always.

import { useState, useEffect, useCallback } from "react";
import { createClient } from "@/lib/supabase/client";
import { Star, Plus, Trash2, Loader2 } from "lucide-react";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { fieldClass, labelClass } from "@/lib/field-styles";
import {
  capture, apply, describe, isEmpty,
  type FavouriteForm, type FavouriteRow,
} from "@/lib/favourites";

const COLS = "id,name,owner_email,payee,method,payee_bank_name,payee_bank_acct,"
  + "biller_code,ref_no,dept,ministry,project,purpose,amount,categories_json,last_used";

export function FavouritesBar({ ownerEmail, form, onApply, compact = false }: {
  ownerEmail: string;
  /** The form as it stands, for saving. */
  form: FavouriteForm;
  /** Hand back the filled form. The page keeps its own state. */
  onApply: (next: FavouriteForm) => void;
  compact?: boolean;
}) {
  const supabase = createClient();
  const [rows, setRows] = useState<FavouriteRow[]>([]);
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const load = useCallback(async () => {
    // RLS decides whose these are; the filter is for the index, not for safety.
    const { data } = await supabase.from("favourites").select(COLS)
      .order("last_used", { ascending: false, nullsFirst: false })
      .order("name");
    setRows((data ?? []) as unknown as FavouriteRow[]);
  }, [supabase]);

  // Through a cancelled flag rather than calling load() straight out of the
  // effect: the list is fetched, and a component unmounted mid-flight should
  // not come back to set state on nothing. It also keeps this off the
  // cascading-render rule, which cannot see that the write is after an await.
  useEffect(() => {
    if (!ownerEmail) return;
    let live = true;
    void (async () => {
      const { data } = await supabase.from("favourites").select(COLS)
        .order("last_used", { ascending: false, nullsFirst: false })
        .order("name");
      if (live) setRows((data ?? []) as unknown as FavouriteRow[]);
    })();
    return () => { live = false; };
  }, [ownerEmail, supabase]);

  async function save() {
    const trimmed = name.trim();
    if (!trimmed) { setErr("Give it a name you will recognise next month."); return; }
    const row = capture(trimmed, form, ownerEmail);
    // Nothing on the form yet. Saying so beats saving a row that fills
    // nothing and then sits in the list looking like it should.
    if (isEmpty(row)) { setErr("There is nothing on this form to save yet."); return; }
    setBusy(true);
    const { error } = await supabase.from("favourites").insert(row);
    setBusy(false);
    if (error) { setErr(error.message); return; }
    setNaming(false); setName(""); setErr("");
    void load();
  }

  async function use(fav: FavouriteRow) {
    onApply(apply(fav, form));
    // Most recently used first, so the one somebody files weekly rises.
    await supabase.from("favourites")
      .update({ last_used: new Date().toISOString() }).eq("id", fav.id);
    void load();
  }

  async function remove(fav: FavouriteRow) {
    if (!confirm(`Delete the favourite "${fav.name}"? The vouchers you filed with it are not affected.`)) return;
    await supabase.from("favourites").delete().eq("id", fav.id);
    void load();
  }

  if (!ownerEmail) return null;

  return (
    <div className={compact ? "mb-4" : "mb-3"}>
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-stone-400">
          <Star size={12} className="text-amber-400" /> Favourites
        </span>

        {rows.map(f => (
          <span key={f.id}
            className="group inline-flex items-center gap-1 rounded-full border border-stone-200 bg-white pl-2.5 pr-1 py-1 text-[12px] text-stone-700 shadow-sm transition-colors hover:border-[#2f5b9c]">
            <button type="button" onClick={() => void use(f)} title={describe(f)}
              className="font-medium hover:text-[#2f5b9c]">
              {f.name}
            </button>
            <button type="button" onClick={() => void remove(f)}
              aria-label={`Delete the favourite ${f.name}`}
              className="rounded-full p-0.5 text-stone-300 opacity-0 transition-opacity hover:text-red-500 group-hover:opacity-100 focus:opacity-100">
              <Trash2 size={11} />
            </button>
          </span>
        ))}

        <button type="button" onClick={() => { setNaming(true); setErr(""); }}
          className="inline-flex items-center gap-1 rounded-full border border-dashed border-stone-300 px-2.5 py-1 text-[12px] text-stone-500 transition-colors hover:border-[#2f5b9c] hover:text-[#2f5b9c]">
          <Plus size={12} /> Save this form
        </button>
      </div>

      {rows.length === 0 && (
        <p className="mt-1 text-[11px] text-stone-400">
          Fill the form once, save it, and it is one tap next time. The date is never
          carried over.
        </p>
      )}

      {naming && (
        <Modal onClose={() => setNaming(false)} title="Save this form as a favourite">
          <div className="space-y-3">
            <div>
              <label className={labelClass}>What would you call it? *</label>
              <input className={fieldClass} value={name} autoFocus
                onChange={e => { setName(e.target.value); setErr(""); }}
                placeholder="Travel to Ministerium" />
              <p className="mt-1 text-[11px] text-stone-400">
                It saves the payee, the bank details, where it is booked, what it is for
                and the items — everything but the date, the signature and any reference
                to an earlier voucher.
              </p>
            </div>
            {err && <p className="text-[12px] font-medium text-red-600">{err}</p>}
            <div className="flex gap-2">
              <Button onClick={() => void save()} disabled={busy}>
                {busy ? <><Loader2 size={13} className="animate-spin" /> Saving…</> : "Save"}
              </Button>
              <Button variant="secondary" onClick={() => setNaming(false)}>Cancel</Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
