"use client";
// The minute book: the meetings, and the minutes filed against each.
//
// This was a register of resolutions, and every budget decision had to cite one
// of them. That asked somebody to re-key a pointer to a document that already
// existed on paper -- the Secretary writes the minutes by hand -- and a pointer
// is only ever as true as the typing. The resolutions went; what a decision
// wants is the document, so the minutes are uploaded here and a budget decision
// carries the file itself (migration 331).
//
// So this page now does one thing: record that a meeting was held, and keep its
// minutes where the budget screens can offer them. No numbering, nothing to
// cite, nothing to keep in step with the paper.
//
// Readable by anyone signed in, deliberately -- somebody reading a budget line
// has to be able to look up what it was agreed under. The minutes themselves
// sit in a private bucket and open through a signed URL, because a scan of a
// meeting is not something to hand out to anyone who guesses a path.
//
// Writing belongs to the Secretary and the Administrator, who keep the records,
// and to the officers who decide budgets -- a register nobody in the room can
// add to blocks the decision it exists to support, and gets worked around.

import { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { Card, CardBody } from "@/components/ui/card";
import {
  MEETING_KINDS, KEEPS_REGISTER, meetingDateLabel, refKey, carriedIn,
  type ExcoMeeting, type MeetingKind,
} from "@/lib/exco-register";
import {
  Gavel, Plus, Pencil, Trash2, X as XIcon, FileText, AlertCircle,
  ChevronDown, ChevronRight, Link2, Upload,
} from "lucide-react";

const field =
  "w-full rounded-lg border border-stone-300 px-2.5 py-1.5 text-[13px] outline-none focus:border-[#2f5b9c]";
const lab = "mb-1 block text-[11px] font-semibold text-stone-600";

const blankMeeting = {
  ref: "", kind: "EXCO" as MeetingKind, meeting_date: "",
  venue: "", chaired_by: "", minutes_url: "", minutes_name: "", notes: "",
};

export default function ResolutionsPage() {
  const supabase = createClient();
  const [meetings, setMeetings] = useState<ExcoMeeting[]>([]);
  const [role, setRole] = useState("");
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [toast, setToast] = useState({ msg: "", ok: true });

  // Recording or editing a meeting.
  const [meetingModal, setMeetingModal] = useState<{ edit?: ExcoMeeting } | null>(null);
  const [mForm, setMForm] = useState(blankMeeting);
  const [busy, setBusy] = useState(false);
  const [upBusy, setUpBusy] = useState(false);
  const [problem, setProblem] = useState("");

  const today = new Date().toISOString().slice(0, 10);
  const mayWrite = KEEPS_REGISTER.includes(role);

  function say(msg: string, ok = true) {
    setToast({ msg, ok });
    setTimeout(() => setToast({ msg: "", ok: true }), 3500);
  }

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      setEmail(user?.email ?? "");
      const [{ data: sec }, { data: ms }] = await Promise.all([
        supabase.rpc("get_my_security_context").single(),
        supabase.from("exco_meetings").select("*").order("meeting_date", { ascending: false }),
      ]);
      setRole((sec as { role?: string } | null)?.role ?? "");
      setMeetings((ms ?? []) as ExcoMeeting[]);
    } finally {
      setLoading(false);
    }
  }, [supabase]);

  useEffect(() => { load(); }, [load]);

  const needChecking = meetings.filter(carriedIn);

  function toggle(id: string) {
    setOpen(s => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  // ── meetings ─────────────────────────────────────────────────────────────

  function openMeeting(edit?: ExcoMeeting) {
    setProblem("");
    setMForm(edit
      ? {
          ref: edit.ref, kind: edit.kind, meeting_date: edit.meeting_date,
          venue: edit.venue ?? "", chaired_by: edit.chaired_by ?? "",
          minutes_url: edit.minutes_url ?? "", minutes_name: edit.minutes_name ?? "",
          notes: edit.notes ?? "",
        }
      : { ...blankMeeting, meeting_date: today });
    setMeetingModal({ edit });
  }

  async function saveMeeting() {
    const ref = mForm.ref.trim();
    if (!ref) { setProblem("Give the meeting a reference, as the minutes do."); return; }
    if (!mForm.meeting_date) { setProblem("Give the date the meeting was held."); return; }
    if (mForm.meeting_date > today) { setProblem("A meeting is recorded after it has been held."); return; }
    // The database holds the same rule; saying it here turns a constraint
    // violation into a sentence.
    const clash = meetings.find(m => refKey(m.ref) === refKey(ref) && m.id !== meetingModal?.edit?.id);
    if (clash) { setProblem(`${clash.ref} is already in the register.`); return; }

    setBusy(true);
    try {
      const payload = {
        ref, kind: mForm.kind, meeting_date: mForm.meeting_date,
        venue: mForm.venue.trim() || null,
        chaired_by: mForm.chaired_by.trim() || null,
        minutes_url: mForm.minutes_url.trim() || null,
        minutes_name: mForm.minutes_name.trim() || null,
        notes: mForm.notes.trim() || null,
        updated_at: new Date().toISOString(),
      };
      if (meetingModal?.edit) {
        const { error } = await supabase.from("exco_meetings")
          .update(payload).eq("id", meetingModal.edit.id);
        if (error) { setProblem(error.message); return; }
        say(`${ref} updated`);
      } else {
        const { error } = await supabase.from("exco_meetings")
          .insert({ ...payload, recorded_by: email });
        if (error) { setProblem(error.message); return; }
        say(`${ref} recorded`);
      }
      setMeetingModal(null);
      await load();
    } finally {
      setBusy(false);
    }
  }

  async function deleteMeeting(m: ExcoMeeting) {
    const { error } = await supabase.from("exco_meetings").delete().eq("id", m.id);
    if (error) {
      // A meeting something still stands on is held by the foreign key, which
      // is the right answer; it only wanted saying in words rather than as a
      // database error.
      say(`${m.ref} could not be removed: ${error.message}`, false);
      return;
    }
    say(`${m.ref} removed`);
    await load();
  }

  // ── the minutes themselves ───────────────────────────────────────────────
  //
  // This was a box to paste a URL into, which assumed the minutes were already
  // hosted somewhere. They are not: the Secretary writes them on paper, and
  // what the budget screens now want to show is the document. So the file is
  // uploaded here, to the private budget-evidence bucket, and minutes_url
  // holds the path within it. A pasted link still works for minutes that do
  // live elsewhere -- a Drive file, say -- which is why openMinutes() checks
  // for a scheme before deciding how to open it.

  async function uploadMinutes(file: File) {
    setUpBusy(true); setProblem("");
    try {
      const stem = (mForm.ref || "meeting").replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-|-$/g, "");
      const path = `minutes/${stem}-${Date.now()}-${file.name.replace(/[^\w.\-]+/g, "_")}`;
      const { error } = await supabase.storage.from("budget-evidence").upload(path, file);
      if (error) { setProblem("That did not upload: " + error.message); return; }
      setMForm(f => ({ ...f, minutes_url: path, minutes_name: f.minutes_name.trim() || file.name }));
    } finally {
      setUpBusy(false);
    }
  }

  async function openMinutes(url: string) {
    if (/^https?:\/\//i.test(url)) {
      window.open(url, "_blank", "noopener,noreferrer");
      return;
    }
    const { data, error } = await supabase.storage
      .from("budget-evidence").createSignedUrl(url, 300);
    if (error) { say("Could not open those minutes: " + error.message, false); return; }
    if (data?.signedUrl) window.open(data.signedUrl, "_blank", "noopener,noreferrer");
  }

  // ── view ─────────────────────────────────────────────────────────────────

  if (loading) {
    return <div className="cloudlight-page py-16 text-center text-sm text-stone-400">Loading…</div>;
  }

  return (
    <div className="cloudlight-page max-w-4xl space-y-4">
      {toast.msg && (
        <div className={`fixed right-4 top-4 z-50 rounded-xl px-4 py-3 text-sm text-white shadow-lg ${
          toast.ok ? "bg-green-600" : "bg-red-600"}`}>
          {toast.msg}
        </div>
      )}

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="mb-1 text-[11px] font-bold uppercase tracking-[.16em] text-[#5a8bd9]">
            The record
          </div>
          <h1 className="flex items-center gap-2 text-2xl font-bold text-stone-800">
            <Gavel size={22} className="text-[#4a6da7]" /> EXCO Minutes
          </h1>
          <p className="mt-0.5 max-w-2xl text-sm text-stone-400">
            Every meeting, and its minutes. File the scan here and the budget screens can
            attach it to what the meeting decided — no reference to type, nothing to keep in
            step by hand.
          </p>
        </div>
        {mayWrite && (
          <button onClick={() => openMeeting()}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[#4a6da7] px-3.5 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#3d5a8e]">
            <Plus size={15} /> Record a meeting
          </button>
        )}
      </div>

      {/* Rows the migration carried in. They have a reference and a date and
          nothing else, and presenting them as properly recorded would be a
          claim nobody made. */}
      {needChecking.length > 0 && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3">
          <div className="flex items-center gap-2 text-sm font-bold text-amber-900">
            <AlertCircle size={15} />
            {needChecking.length} meeting{needChecking.length === 1 ? "" : "s"} with nothing but
            a reference
          </div>
          <p className="mt-1 text-xs leading-relaxed text-amber-800">
            These carry a reference and a date and nothing else. Check each against the minute
            book, fill in the rest, and file the minutes against it.
          </p>
        </div>
      )}

      {meetings.length === 0 ? (
        <Card><CardBody>
          <div className="space-y-2 py-12 text-center">
            <p className="text-sm text-stone-400">Nothing is in the register yet.</p>
            <p className="text-xs text-stone-400">
              {mayWrite
                ? "Record each meeting as it is held, and file its minutes against it."
                : "The Secretary keeps this register."}
            </p>
          </div>
        </CardBody></Card>
      ) : (
        <div className="space-y-2">
          {meetings.map(m => {
            const isOpen = open.has(m.id);
            const kind = MEETING_KINDS.find(k => k.key === m.kind);
            return (
              <Card key={m.id}>
                <div className="flex flex-wrap items-center gap-2 px-4 py-3">
                  <button onClick={() => toggle(m.id)}
                    className="flex min-w-0 flex-1 items-center gap-2 text-left">
                    {isOpen ? <ChevronDown size={15} className="shrink-0 text-stone-400" />
                            : <ChevronRight size={15} className="shrink-0 text-stone-400" />}
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold text-stone-800">{m.ref}</span>
                        {m.kind !== "EXCO" && (
                          <span className="rounded-full bg-violet-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-violet-700">
                            {kind?.label ?? m.kind}
                          </span>
                        )}
                        {carriedIn(m) && (
                          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-amber-700">
                            Needs checking
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-2 text-[11px] text-stone-500">
                        <span className="font-medium">{meetingDateLabel(m.meeting_date)}</span>
                        {m.venue && <span className="text-stone-400">{m.venue}</span>}
                        {m.chaired_by && <span className="text-stone-400">chaired by {m.chaired_by}</span>}
                        <span className={m.minutes_url ? "text-stone-400" : "text-amber-600"}>
                          {m.minutes_url ? "minutes filed" : "no minutes yet"}
                        </span>
                      </div>
                    </div>
                  </button>

                  <div className="flex shrink-0 items-center gap-1">
                    {m.minutes_url && (
                      <button onClick={() => openMinutes(m.minutes_url!)}
                        title={m.minutes_name || "Minutes"}
                        className="rounded p-1.5 text-stone-400 transition-colors hover:bg-stone-100 hover:text-[#4a6da7]">
                        <FileText size={14} />
                      </button>
                    )}
                    {mayWrite && (
                      <>
                        <button onClick={() => openMeeting(m)} title="Edit this meeting"
                          className="rounded p-1.5 text-stone-400 transition-colors hover:bg-stone-100 hover:text-stone-700">
                          <Pencil size={13} />
                        </button>
                        <button onClick={() => deleteMeeting(m)} title="Remove this meeting"
                          className="rounded p-1.5 text-stone-300 transition-colors hover:bg-red-50 hover:text-red-600">
                          <Trash2 size={13} />
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {isOpen && (
                  <div className="border-t border-stone-100 px-4 py-2">
                    {m.notes && (
                      <p className="mb-2 rounded-lg bg-stone-50 px-2.5 py-1.5 text-[11px] leading-relaxed text-stone-600">
                        {m.notes}
                      </p>
                    )}
                    {m.minutes_url ? (
                      <button onClick={() => openMinutes(m.minutes_url!)}
                        className="flex w-full items-center gap-2 rounded-lg border border-stone-200 px-2.5 py-2 text-left text-[12px] text-stone-700 transition-colors hover:border-[#4a6da7] hover:text-[#4a6da7]">
                        <FileText size={13} className="shrink-0" />
                        <span className="min-w-0 flex-1 truncate">{m.minutes_name || "Minutes"}</span>
                        <Link2 size={12} className="shrink-0 text-stone-400" />
                      </button>
                    ) : (
                      <p className="py-4 text-center text-[12px] text-stone-400">
                        No minutes filed against this meeting yet.
                      </p>
                    )}
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}

      <p className="px-1 text-[11px] leading-relaxed text-stone-400">
        A meeting something still stands on cannot be removed. Minutes filed here are offered
        by the <Link href="/budget" className="font-semibold text-[#4a6da7] hover:underline">
        ministry budget</Link> whenever a budget is approved or opened for revision.
      </p>

      {/* ── meeting ───────────────────────────────────────────────────── */}
      {meetingModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-[2px]"
          onClick={() => !busy && setMeetingModal(null)}>
          <div onClick={e => e.stopPropagation()}
            className="w-full max-w-lg overflow-hidden rounded-3xl bg-white shadow-[0_24px_70px_rgba(22,51,94,0.28)]">
            <div className="flex items-center justify-between border-b border-[#dce9fb] px-5 py-3.5">
              <h3 className="text-sm font-bold text-stone-800">
                {meetingModal.edit ? "Edit this meeting" : "Record a meeting"}
              </h3>
              <button onClick={() => setMeetingModal(null)}
                className="rounded p-1 text-stone-400 hover:bg-stone-100 hover:text-stone-700">
                <XIcon size={16} />
              </button>
            </div>

            <div className="grid grid-cols-6 gap-3 px-5 py-4">
              <div className="col-span-4">
                <label className={lab}>Reference <span className="text-red-400">*</span></label>
                <input value={mForm.ref} onChange={e => setMForm(f => ({ ...f, ref: e.target.value }))}
                  placeholder="e.g. EXCO 2026/11" className={field} />
              </div>
              <div className="col-span-2">
                <label className={lab}>Held on <span className="text-red-400">*</span></label>
                <input type="date" max={today} value={mForm.meeting_date}
                  onChange={e => setMForm(f => ({ ...f, meeting_date: e.target.value }))}
                  className={field} />
              </div>
              <div className="col-span-6">
                <label className={lab}>Kind</label>
                <select value={mForm.kind}
                  onChange={e => setMForm(f => ({ ...f, kind: e.target.value as MeetingKind }))}
                  className={field}>
                  {MEETING_KINDS.map(k => (
                    <option key={k.key} value={k.key}>{k.label} — {k.hint}</option>
                  ))}
                </select>
              </div>
              <div className="col-span-3">
                <label className={lab}>Venue</label>
                <input value={mForm.venue} onChange={e => setMForm(f => ({ ...f, venue: e.target.value }))}
                  placeholder="optional" className={field} />
              </div>
              <div className="col-span-3">
                <label className={lab}>Chaired by</label>
                <input value={mForm.chaired_by}
                  onChange={e => setMForm(f => ({ ...f, chaired_by: e.target.value }))}
                  placeholder="optional" className={field} />
              </div>
              <div className="col-span-4">
                <label className={lab}>The minutes</label>
                {mForm.minutes_url ? (
                  <div className="flex items-center gap-2 rounded-lg border border-stone-300 px-2.5 py-1.5">
                    <FileText size={13} className="shrink-0 text-[#2f5b9c]" />
                    <span className="min-w-0 flex-1 truncate text-[13px] text-stone-700">
                      {mForm.minutes_name || mForm.minutes_url}
                    </span>
                    <button type="button" onClick={() => openMinutes(mForm.minutes_url)}
                      title="Open them"
                      className="shrink-0 text-stone-400 transition-colors hover:text-[#2f5b9c]">
                      <Link2 size={13} />
                    </button>
                    <button type="button"
                      onClick={() => setMForm(f => ({ ...f, minutes_url: "" }))}
                      title="Take them off"
                      className="shrink-0 text-stone-400 transition-colors hover:text-red-500">
                      <XIcon size={13} />
                    </button>
                  </div>
                ) : (
                  <div className="flex gap-2">
                    <label className={`flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-dashed border-stone-300 px-2.5 py-1.5 text-[12px] text-stone-500 transition-colors hover:border-[#2f5b9c] hover:text-[#2f5b9c] ${upBusy ? "pointer-events-none opacity-50" : ""}`}>
                      <input type="file" className="hidden" disabled={upBusy}
                        accept=".pdf,.doc,.docx,.png,.jpg,.jpeg,.webp"
                        onChange={e => { const f = e.target.files?.[0]; if (f) uploadMinutes(f); }} />
                      <Upload size={12} />
                      {upBusy ? "Uploading…" : "Upload a scan"}
                    </label>
                    <input value={mForm.minutes_url}
                      onChange={e => setMForm(f => ({ ...f, minutes_url: e.target.value }))}
                      placeholder="or paste a link" className={field} />
                  </div>
                )}
              </div>
              <div className="col-span-2">
                <label className={lab}>Shown as</label>
                <input value={mForm.minutes_name}
                  onChange={e => setMForm(f => ({ ...f, minutes_name: e.target.value }))}
                  placeholder="Minutes" className={field} />
              </div>
              <div className="col-span-6">
                <label className={lab}>Notes</label>
                <textarea rows={2} value={mForm.notes}
                  onChange={e => setMForm(f => ({ ...f, notes: e.target.value }))}
                  className={field} />
              </div>
              {problem && (
                <p className="col-span-6 rounded-lg bg-red-50 px-2.5 py-1.5 text-[11px] font-medium text-red-700">
                  {problem}
                </p>
              )}
            </div>

            <div className="flex gap-2 border-t border-[#dce9fb] px-5 py-3">
              <button onClick={() => setMeetingModal(null)} disabled={busy}
                className="flex-1 rounded-lg bg-stone-100 py-2 text-sm font-semibold text-stone-700 transition-colors hover:bg-stone-200">
                Cancel
              </button>
              <button onClick={saveMeeting} disabled={busy}
                className="flex-1 rounded-lg bg-[#4a6da7] py-2 text-sm font-semibold text-white transition-colors hover:bg-[#3d5a8f] disabled:bg-stone-300">
                {busy ? "Saving…" : meetingModal.edit ? "Save changes" : "Record it"}
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
