"use client";

/**
 * The paper a budget decision stands on.
 *
 * This replaced a picker that made somebody cite a resolution from the EXCO
 * register. The Secretary already writes the minutes by hand, so citing the
 * register meant re-keying a pointer to a document that existed on paper, and
 * the pointer was only ever as true as the typing. What a decision actually
 * wants is the document: the minutes for something the EXCO agreed, or the
 * email or message for a change agreed after the meeting broke up.
 *
 * Nothing here is compulsory -- that was the explicit choice when it was asked
 * for. A decision goes through with nothing attached. The control is put in
 * front of whoever decides and does not stand in their way.
 *
 * `path` is a path inside the private budget-evidence bucket, not a URL. The
 * bucket is private, so reading one back means a signed URL; a getPublicUrl()
 * from a private bucket returns a link that does not open, which is how the
 * budget line uploader quietly lost every file for as long as it existed.
 */

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { FileText, MessageSquare, X, ExternalLink } from "lucide-react";

export type BudgetEvidence = {
  kind: "MINUTES" | "CORRESPONDENCE" | null;
  meetingId: string | null;
  path: string | null;
  name: string | null;
  note: string;
};

export const emptyEvidence: BudgetEvidence = {
  kind: null, meetingId: null, path: null, name: null, note: "",
};

type Meeting = {
  id: string; ref: string; kind: string; meeting_date: string;
  minutes_url: string | null; minutes_name: string | null;
};

export function EvidenceAttach({
  value, onChange, ministry, hint,
}: {
  value: BudgetEvidence;
  onChange: (e: BudgetEvidence) => void;
  ministry: string;
  hint?: string;
}) {
  const supabase = createClient();
  const [meetings, setMeetings] = useState<Meeting[]>([]);
  const [uploading, setUploading] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      const { data } = await supabase
        .from("exco_meetings")
        .select("id,ref,kind,meeting_date,minutes_url,minutes_name")
        .order("meeting_date", { ascending: false })
        .limit(40);
      setMeetings((data as Meeting[]) ?? []);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function upload(file: File, kind: "MINUTES" | "CORRESPONDENCE") {
    setUploading(true); setErr(null);
    try {
      // The ministry goes in the path so the file can be told apart later by
      // eye; the policies gate on the bucket, not on this, because a ministry
      // name carries spaces and brackets and is a poor thing to trust.
      const safe = ministry.replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-|-$/g, "") || "general";
      const path = `${safe}/${Date.now()}-${file.name.replace(/[^\w.\-]+/g, "_")}`;
      const { error } = await supabase.storage.from("budget-evidence").upload(path, file);
      if (error) { setErr(error.message); return; }
      onChange({ ...value, kind, meetingId: null, path, name: file.name });
    } finally {
      setUploading(false);
    }
  }

  async function open(path: string) {
    const { data, error } = await supabase.storage
      .from("budget-evidence").createSignedUrl(path, 300);
    if (error) { setErr(error.message); return; }
    if (data?.signedUrl) window.open(data.signedUrl, "_blank", "noopener,noreferrer");
  }

  const withMinutes = meetings.filter(m => m.minutes_url);

  return (
    <div className="rounded-xl border border-stone-200 bg-stone-50/60 p-3">
      <div className="mb-2 flex items-baseline justify-between gap-2">
        <span className="text-xs font-semibold text-stone-600">
          What this stands on
        </span>
        <span className="text-[11px] text-stone-400">optional</span>
      </div>

      {hint && <p className="mb-2 text-[11px] leading-relaxed text-stone-500">{hint}</p>}

      {value.path || value.meetingId ? (
        <div className="flex items-center gap-2 rounded-lg border border-stone-200 bg-white px-2.5 py-2">
          {value.kind === "MINUTES"
            ? <FileText size={13} className="shrink-0 text-[#4a6da7]" />
            : <MessageSquare size={13} className="shrink-0 text-[#4a6da7]" />}
          <span className="min-w-0 flex-1 truncate text-xs text-stone-700">
            {value.name ?? "Attached"}
          </span>
          {value.path && (
            <button type="button" onClick={() => open(value.path!)}
              className="shrink-0 text-stone-400 transition-colors hover:text-[#4a6da7]"
              title="Open it">
              <ExternalLink size={13} />
            </button>
          )}
          <button type="button" onClick={() => onChange({ ...emptyEvidence, note: value.note })}
            className="shrink-0 text-stone-400 transition-colors hover:text-red-500"
            title="Take it off">
            <X size={13} />
          </button>
        </div>
      ) : (
        <div className="space-y-2">
          {withMinutes.length > 0 && (
            <label className="block">
              <span className="mb-1 block text-[11px] text-stone-500">
                Minutes already filed against a meeting
              </span>
              <select
                className="w-full rounded-lg border border-stone-200 bg-white px-2 py-1.5 text-xs text-stone-700"
                value=""
                onChange={e => {
                  const m = withMinutes.find(x => x.id === e.target.value);
                  if (m) onChange({
                    ...value, kind: "MINUTES", meetingId: m.id, path: m.minutes_url,
                    name: m.minutes_name ?? `Minutes — ${m.ref}`,
                  });
                }}>
                <option value="">Choose a meeting…</option>
                {withMinutes.map(m => (
                  <option key={m.id} value={m.id}>
                    {m.ref} · {new Date(m.meeting_date).toLocaleDateString("en-MY",
                      { day: "numeric", month: "short", year: "numeric" })}
                  </option>
                ))}
              </select>
            </label>
          )}

          <div className="grid grid-cols-2 gap-2">
            <label className={`flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-dashed border-stone-300 py-2 text-[11px] text-stone-500 transition-colors hover:border-[#4a6da7] hover:text-[#4a6da7] ${uploading ? "pointer-events-none opacity-50" : ""}`}>
              <input type="file" className="hidden" disabled={uploading}
                accept=".pdf,.doc,.docx,.png,.jpg,.jpeg,.webp"
                onChange={e => { const f = e.target.files?.[0]; if (f) upload(f, "MINUTES"); }} />
              <FileText size={12} />
              {uploading ? "Uploading…" : "Upload minutes"}
            </label>

            <label className={`flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-dashed border-stone-300 py-2 text-[11px] text-stone-500 transition-colors hover:border-[#4a6da7] hover:text-[#4a6da7] ${uploading ? "pointer-events-none opacity-50" : ""}`}>
              <input type="file" className="hidden" disabled={uploading}
                accept=".pdf,.doc,.docx,.png,.jpg,.jpeg,.webp"
                onChange={e => { const f = e.target.files?.[0]; if (f) upload(f, "CORRESPONDENCE"); }} />
              <MessageSquare size={12} />
              {uploading ? "Uploading…" : "Email or message"}
            </label>
          </div>
        </div>
      )}

      <input
        type="text"
        value={value.note}
        onChange={e => onChange({ ...value, note: e.target.value })}
        placeholder="A line about what was agreed (optional)"
        className="mt-2 w-full rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-xs text-stone-700 placeholder:text-stone-400"
      />

      {err && <p className="mt-1.5 text-[11px] text-red-600">{err}</p>}
    </div>
  );
}

/** Write what was attached onto a decision that has just been taken. */
export async function saveEvidence(
  supabase: ReturnType<typeof createClient>,
  target: "proposal" | "change_request" | "edit_window",
  id: string,
  e: BudgetEvidence,
): Promise<string | null> {
  const note = e.note.trim() || null;
  if (!e.kind && !e.path && !e.meetingId && !note) return null;  // nothing to keep
  const { error } = await supabase.rpc("attach_budget_evidence", {
    p_target: target, p_id: id, p_evidence_kind: e.kind,
    p_meeting: e.meetingId, p_url: e.path, p_name: e.name, p_note: note,
  });
  return error ? error.message : null;
}
