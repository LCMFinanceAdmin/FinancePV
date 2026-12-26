"use client";
// The dashboard's to-do list.
//
// Everything else on this page is what the system knows is outstanding. This is
// for what a person knows is outstanding and the system has no way to find out:
// chase the bank about the fixed deposit, get the Treasurer to sign before
// Friday, ask Mission for last month's receipts.
//
// Shared rather than private, because most of these are actually about somebody
// else. A task given to the Accounts Executive appears on her dashboard, and
// either of them can tick it off — a shared list where only the author may mark
// something done goes stale within a week.

import { useState, useEffect, useCallback, useMemo } from "react";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { fieldClass, labelClass } from "@/lib/field-styles";
import { Modal } from "@/components/ui/modal";
import { Plus, Trash2, Users, CalendarClock, ListChecks, Check } from "lucide-react";
import { PersonPicker, PeoplePicker } from "@/components/ui/person-picker";
import { TaskAttachments } from "@/components/dashboard/task-attachments";
import { TodoExport } from "@/components/dashboard/todo-export";
import type { ExportTask, ExportAttachment } from "@/lib/tasks-export";
import { urgencyOf, dueWords, dueDateLabel, byUrgency, needingReminder, SOON_DAYS,
  type Urgency } from "@/lib/tasks";

interface Task {
  id: string;
  description: string;
  task_date: string;
  due_date: string | null;
  assigned_to: string | null;
  shared_with: string[];
  created_by: string;
  done: boolean;
  done_by: string | null;
}
interface Account { email: string; full_name: string | null }

/**
 * How a row looks at each stage of its deadline.
 *
 * The urgency itself is `lib/tasks.ts`, which the reminder will read too —
 * a list that turns a task red while a reminder stays quiet about the same
 * date is two opinions about one deadline.
 */
const TONE: Record<Urgency, { row: string; date: string }> = {
  overdue: { row: "border-red-200 bg-red-50/60",    date: "font-semibold text-red-600" },
  today:   { row: "border-amber-200 bg-amber-50/60", date: "font-semibold text-amber-700" },
  soon:    { row: "border-stone-200 bg-white",       date: "font-medium text-amber-600" },
  later:   { row: "border-stone-200 bg-white",       date: "text-stone-400" },
  none:    { row: "border-stone-200 bg-white",       date: "text-stone-400" },
  done:    { row: "border-stone-100 bg-stone-50",    date: "text-stone-300" },
};

export function TodoList({ userEmail }: { userEmail: string }) {
  const supabase = createClient();
  const [tasks, setTasks] = useState<Task[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [adding, setAdding] = useState(false);
  const [showDone, setShowDone] = useState(false);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");
  /** The files on each task — a count for the strip, the rest for the export. */
  const [filesByTask, setFilesByTask] = useState<Record<string, ExportAttachment[]>>({});
  /**
   * The task being ticked, for the half-second it takes to fade.
   *
   * Ticking something off is the one moment of satisfaction a list like this
   * has. The row dips and fades before it moves to the done pile, so the
   * thing that just happened is visible rather than instantaneous.
   */
  const [justTicked, setJustTicked] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [{ data: t, error }, { data: a }] = await Promise.all([
      // RLS decides what comes back — author, assignee or shared with.
      supabase.from("tasks").select("*")
        .order("done").order("due_date", { ascending: true, nullsFirst: false }),
      supabase.from("user_roles").select("email,full_name").order("full_name"),
    ]);
    if (error) setErr(error.message);
    setTasks((t ?? []) as Task[]);
    setAccounts((a ?? []) as Account[]);
    setLoading(false);
  }, [supabase]);

  /**
   * Every attachment, grouped by task.
   *
   * The strip beside each task only needs a count, but the export needs the
   * names and sizes, and asking twice for the same rows is how the printed
   * sheet comes to disagree with the screen about how many files there are.
   */
  const loadCounts = useCallback(async () => {
    const { data } = await supabase.from("task_attachments")
      .select("task_id,path,file_name,mime_type,size_bytes").order("created_at");
    const byTask: Record<string, ExportAttachment[]> = {};
    for (const r of (data ?? []) as (ExportAttachment & { task_id: string })[]) {
      (byTask[r.task_id] ??= []).push(r);
    }
    setFilesByTask(byTask);
  }, [supabase]);

  useEffect(() => { load(); void loadCounts(); }, [load, loadCounts]);

  /**
   * Move a deadline, or take one off.
   *
   * In place on the row rather than behind an edit screen: extensions happen,
   * and a date somebody cannot move is a date they work around by writing a
   * second task saying "actually the 14th".
   */
  async function setDue(t: Task, due: string | null) {
    setTasks(prev => prev.map(x => x.id === t.id ? { ...x, due_date: due } : x));
    const { error } = await supabase.from("tasks")
      .update({ due_date: due, updated_at: new Date().toISOString() }).eq("id", t.id);
    if (error) { setErr(error.message); await load(); }
  }

  const nameOf = useCallback((email?: string | null) => {
    if (!email) return "";
    const a = accounts.find(x => x.email.toLowerCase() === email.toLowerCase());
    return a?.full_name || email;
  }, [accounts]);

  async function toggle(t: Task) {
    // Optimistic: a tick that waits for a round trip feels broken.
    if (!t.done) {
      setJustTicked(t.id);
      setTimeout(() => setJustTicked(null), 400);
    }
    setTasks(prev => prev.map(x => x.id === t.id ? { ...x, done: !x.done } : x));
    const { error } = await supabase.from("tasks").update({
      done: !t.done,
      done_at: !t.done ? new Date().toISOString() : null,
      done_by: !t.done ? userEmail : null,
      updated_at: new Date().toISOString(),
    }).eq("id", t.id);
    if (error) { setErr(error.message); await load(); }
  }

  async function remove(t: Task) {
    if (!confirm(`Delete “${t.description}”?`)) return;
    const { error } = await supabase.from("tasks").delete().eq("id", t.id);
    if (error) { setErr(error.message); return; }
    await load();
  }

  // Most pressing first. The database orders by due date; this orders by how
  // close the deadline is, which puts a task overdue by a week above one due
  // next month even though the dates sort the other way for the done.
  const open = useMemo(() => tasks.filter(t => !t.done).sort(byUrgency()), [tasks]);
  const done = useMemo(() => tasks.filter(t => t.done), [tasks]);
  const shown = showDone ? [...open, ...done] : open;

  /**
   * What the nightly reminder would write about tonight.
   *
   * The same function the job reads — `fn_task_deadline_reminders` applies
   * the identical window in SQL — so the line on the panel and the
   * notification in the bell cannot disagree about which tasks are pressing.
   * That was the whole reason for putting the rule in lib/tasks.ts rather
   * than writing it twice.
   */
  const pressing = useMemo(() => needingReminder(open), [open]);

  /**
   * The list as the document wants it: names rather than addresses, and the
   * files already attached to each task. Built from the same rows on screen,
   * so a printed sheet and the list it came from cannot disagree.
   */
  const forExport: ExportTask[] = useMemo(() => [...open, ...done].map(t => ({
    id: t.id, description: t.description, task_date: t.task_date,
    due_date: t.due_date, done: t.done,
    assigned_to: nameOf(t.assigned_to), created_by: nameOf(t.created_by),
    done_by: nameOf(t.done_by), attachments: filesByTask[t.id] ?? [],
  })), [open, done, filesByTask, nameOf]);

  // A hairline, like the two panels beside it. The heavy blue border this wore
  // was right while the list stood alone in a side column; in a row of three it
  // reads as the other two being broken rather than as this one mattering more.
  // The blue icon still carries that.
  return (
    <div className="rounded-2xl border border-stone-100 bg-white p-4 shadow-sm">
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <ListChecks size={17} className="text-[#2f5b9c]" />
          <h2 className="text-[15px] font-bold text-stone-800">To do</h2>
          {open.length > 0 && (
            <span className="rounded-full bg-[#2f5b9c] px-1.5 py-0.5 text-[10px] font-bold text-white">
              {open.length}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1">
          {tasks.length > 0 && (
            <TodoExport preparedFor={nameOf(userEmail) || userEmail} tasks={forExport} />
          )}
          <button onClick={() => setAdding(true)}
            className="flex items-center gap-1 rounded-lg bg-[#2f5b9c] px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-[#254a80]">
            <Plus size={12} /> Add
          </button>
        </div>
      </div>

      {pressing.length > 0 && (
        <p className="mb-2 flex items-center gap-1 text-[11px] text-stone-500">
          <CalendarClock size={11} className="text-amber-500" />
          <span>
            <span className="font-semibold text-stone-700">{pressing.length}</span>
            {pressing.length === 1 ? " task needs" : " tasks need"} attention
            {" "}— due within {SOON_DAYS} days or already past.
            {" "}A reminder goes out each morning until they are ticked.
          </span>
        </p>
      )}

      {err && <p className="mb-2 text-[11px] font-medium text-red-600" role="alert">{err}</p>}

      {loading ? (
        <p className="py-4 text-center text-[11px] text-stone-400">Loading…</p>
      ) : shown.length === 0 ? (
        <p className="py-5 text-center text-[11px] text-stone-400">
          Nothing on the list. Add what the system cannot see for itself.
        </p>
      ) : (
        <ul className="space-y-1.5">
          {shown.map(t => {
            const urgency = urgencyOf(t);
            const tone = TONE[urgency];
            const words = dueWords(t);
            const mine = t.created_by.toLowerCase() === userEmail.toLowerCase();
            return (
              <li key={t.id}
                className={`flex items-start gap-2 rounded-lg border px-2.5 py-2 transition-all duration-300 ${tone.row} ${
                  justTicked === t.id ? "scale-[0.98] opacity-60" : "scale-100"}`}>
                {/* A box that fills and ticks rather than a native checkbox.
                    Ticking something off is the one moment of satisfaction a
                    list like this has, and the browser default gives it away
                    for nothing. */}
                <button type="button" onClick={() => toggle(t)}
                  aria-label={`Mark “${t.description}” ${t.done ? "not done" : "done"}`}
                  className={`mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded border-[1.5px] transition-all duration-200 ${
                    t.done
                      ? "border-[#2f5b9c] bg-[#2f5b9c] text-white"
                      : "border-stone-300 bg-white hover:border-[#2f5b9c] hover:scale-110"}`}>
                  <Check size={10} strokeWidth={3}
                    className={`transition-all duration-200 ${t.done ? "scale-100 opacity-100" : "scale-50 opacity-0"}`} />
                </button>
                <div className="min-w-0 flex-1">
                  <p className={`text-[13px] leading-snug ${
                    t.done ? "text-stone-400 line-through" : "text-stone-800"}`}>
                    {t.description}
                  </p>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] text-stone-400">
                    <span>{new Date(t.task_date + "T00:00:00").toLocaleDateString("en-GB",
                      { day: "numeric", month: "short" })}</span>
                    {t.assigned_to && (
                      <span className="inline-flex items-center gap-0.5">
                        <Users size={9} /> {nameOf(t.assigned_to)}
                      </span>
                    )}
                    {t.due_date && (
                      // The deadline is editable in place. Extensions happen,
                      // and a date somebody cannot move is a date they work
                      // around by writing a second task.
                      <span className={`inline-flex items-center gap-0.5 ${tone.date}`}>
                        <CalendarClock size={9} />
                        <label className="cursor-pointer hover:underline">
                          {words || dueDateLabel(t.due_date)}
                          <input type="date" value={t.due_date} className="sr-only"
                            aria-label={`Change the deadline for “${t.description}”`}
                            onChange={e => void setDue(t, e.target.value || null)} />
                        </label>
                      </span>
                    )}
                    {!t.due_date && !t.done && (
                      <label className="cursor-pointer text-stone-300 hover:text-stone-500 hover:underline">
                        + deadline
                        <input type="date" className="sr-only"
                          aria-label={`Set a deadline for “${t.description}”`}
                          onChange={e => void setDue(t, e.target.value || null)} />
                      </label>
                    )}
                    {t.done && t.done_by && <span>✓ {nameOf(t.done_by)}</span>}
                  </div>

                  <TaskAttachments taskId={t.id} userEmail={userEmail}
                    count={(filesByTask[t.id] ?? []).length} onChanged={() => void loadCounts()} />
                </div>
                {/* Only the author may delete — being shown a task is not
                    permission to take it off everybody else's list. */}
                {mine && (
                  <button onClick={() => remove(t)} aria-label={`Delete “${t.description}”`}
                    className="shrink-0 rounded p-0.5 text-stone-300 hover:text-red-600">
                    <Trash2 size={12} />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {done.length > 0 && (
        <button onClick={() => setShowDone(v => !v)}
          className="mt-2 text-[10px] font-medium text-stone-400 hover:text-stone-600">
          {showDone ? "Hide" : `Show ${done.length} done`}
        </button>
      )}

      {adding && (
        <AddTask accounts={accounts} userEmail={userEmail}
          onClose={() => setAdding(false)}
          onSaved={async () => { setAdding(false); await load(); }} />
      )}
    </div>
  );
}

function AddTask({ accounts, userEmail, onClose, onSaved }: {
  accounts: Account[]; userEmail: string; onClose: () => void; onSaved: () => void;
}) {
  const supabase = createClient();
  const today = new Date().toISOString().slice(0, 10);
  const [description, setDescription] = useState("");
  const [taskDate, setTaskDate] = useState(today);
  const [dueDate, setDueDate] = useState("");
  const [assignedTo, setAssignedTo] = useState("");
  const [sharedWith, setSharedWith] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");

  async function save() {
    if (!description.trim()) { setErr("What needs doing?"); return; }
    if (dueDate && dueDate < taskDate) { setErr("The deadline is before the task's own date"); return; }
    setErr(""); setSaving(true);
    const { data: created, error } = await supabase.from("tasks").insert({
      description: description.trim(),
      task_date: taskDate,
      due_date: dueDate || null,
      assigned_to: assignedTo || null,
      // The assignee is implied, so sharing it with them as well would show the
      // same person twice on the task.
      shared_with: sharedWith.filter(e => e !== assignedTo),
      created_by: userEmail,
    }).select("id").single();
    setSaving(false);
    if (error) { setErr(error.message); return; }

    // Tell whoever should know — the assignee, and anyone it was shared with.
    // Deliberately after the insert and deliberately not awaited into the
    // failure path: the task is saved either way, and a notification that could
    // not be sent is not a reason to tell somebody their task did not save.
    const tellsSomeone = assignedTo || sharedWith.some(e => e !== assignedTo);
    if (tellsSomeone && created?.id) {
      supabase.functions.invoke("task-assigned", { body: { task_id: created.id } })
        .catch(() => {});
    }
    onSaved();
  }

  const others = accounts.filter(a => a.email.toLowerCase() !== userEmail.toLowerCase());

  return (
    <Modal
      title="Add a task"
      description="Yours unless you give it to somebody. Anyone who can see it can tick it off."
      onClose={onClose}
      footer={<>
        <Button className="flex-1" loading={saving} onClick={save}><Plus size={13} /> Add</Button>
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
      </>}
    >
      <div>
        <label className={labelClass}>What needs doing *</label>
        <input className={fieldClass} value={description} autoFocus
          onChange={e => setDescription(e.target.value)}
          placeholder="e.g. Chase the bank about the FD maturity" />
      </div>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <div>
          <label className={labelClass}>Date</label>
          <input type="date" className={fieldClass} value={taskDate}
            onChange={e => setTaskDate(e.target.value)} />
        </div>
        <div>
          <label className={labelClass}>Deadline</label>
          <input type="date" className={fieldClass} value={dueDate}
            onChange={e => setDueDate(e.target.value)} />
          <p className="mt-1 text-[11px] text-stone-500">Optional. Overdue tasks turn red.</p>
        </div>
      </div>

      <div>
        <label className={labelClass}>Who</label>
        <PersonPicker people={others} value={assignedTo} onChange={setAssignedTo}
          emptyLabel="Me" placeholder="Type a name or address…" />
        <p className="mt-1 text-[11px] text-stone-500">
          It appears on their dashboard, and either of you can tick it off.
        </p>
      </div>

      <div>
        <label className={labelClass}>Also visible to</label>
        <p className="mb-1 text-[11px] text-stone-500">
          They see it on their dashboard and are told once, now. They can tick it off; only you can delete it.
        </p>
        <PeoplePicker people={others} value={sharedWith} onChange={setSharedWith}
          placeholder="Type a name or address…" />
      </div>

      {err && <p className="text-xs font-medium text-red-600" role="alert">{err}</p>}
    </Modal>
  );
}
