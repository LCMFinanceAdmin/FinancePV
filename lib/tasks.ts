// How close a task is to its deadline, and what to say about it.
//
// One definition, several readers: the colour on the row, the wording beside
// the date, the order the list is sorted in, and — once it is wired — the
// reminder that goes out before a deadline rather than after it. A list that
// turns a task red and a reminder that stays quiet about the same task are
// two opinions about one date, and the one nobody checks is the one that is
// wrong.
//
// DAYS, NOT HOURS. A deadline here is a date somebody typed, not a moment: a
// task due "Friday" is due all of Friday. Everything below compares whole
// days with the clock set to midnight, so a task due today is due today from
// one minute past midnight until the day ends, and nothing becomes overdue
// because somebody opened the page after six.

export type Urgency = "done" | "overdue" | "today" | "soon" | "later" | "none";

/** How many days ahead counts as "soon", and so earns a reminder. */
export const SOON_DAYS = 3;

export interface TaskLike {
  due_date: string | null;
  done: boolean;
}

/** Midnight, so a comparison is between days rather than between moments. */
function midnight(d: Date): Date {
  const out = new Date(d);
  out.setHours(0, 0, 0, 0);
  return out;
}

/** Whole days from today to the deadline. Negative once it has passed. */
export function daysUntil(due: string | null, today: Date = new Date()): number | null {
  if (!due) return null;
  const d = new Date(due + "T00:00:00");
  if (Number.isNaN(d.getTime())) return null;
  const ms = midnight(d).getTime() - midnight(today).getTime();
  return Math.round(ms / 86_400_000);
}

/**
 * Which of the six states a task is in.
 *
 * `done` wins over everything: a task finished late is finished, and a list
 * that keeps shouting about it is a list people stop reading.
 */
export function urgencyOf(task: TaskLike, today: Date = new Date()): Urgency {
  if (task.done) return "done";
  const days = daysUntil(task.due_date, today);
  if (days === null) return "none";
  if (days < 0) return "overdue";
  if (days === 0) return "today";
  return days <= SOON_DAYS ? "soon" : "later";
}

/**
 * The words beside the date.
 *
 * Written as somebody would say it rather than as a count — "tomorrow", not
 * "in 1 day" — because the point of the line is to be read at a glance.
 */
export function dueWords(task: TaskLike, today: Date = new Date()): string {
  const days = daysUntil(task.due_date, today);
  if (days === null) return "";
  if (task.done) return "";
  if (days < -1) return `${-days} days overdue`;
  if (days === -1) return "overdue since yesterday";
  if (days === 0) return "due today";
  if (days === 1) return "due tomorrow";
  return `due in ${days} days`;
}

/** The date itself, for the line that carries the words. */
export function dueDateLabel(due: string | null): string {
  if (!due) return "";
  const d = new Date(due + "T00:00:00");
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
}

/**
 * The order the list reads in.
 *
 * Done last, then by how pressing it is, then by the deadline itself. A task
 * with no deadline sorts after the ones that have one and before the done:
 * it is still outstanding, and it is not competing with a date.
 */
const RANK: Record<Urgency, number> = {
  overdue: 0, today: 1, soon: 2, later: 3, none: 4, done: 5,
};

export function byUrgency(today: Date = new Date()) {
  return (a: TaskLike & { due_date: string | null }, b: TaskLike & { due_date: string | null }) => {
    const ra = RANK[urgencyOf(a, today)], rb = RANK[urgencyOf(b, today)];
    if (ra !== rb) return ra - rb;
    const da = a.due_date ?? "", db = b.due_date ?? "";
    if (da && db) return da.localeCompare(db);
    return da ? -1 : db ? 1 : 0;
  };
}

/**
 * Which tasks are worth a reminder today.
 *
 * Due within `SOON_DAYS`, today included, and the ones already overdue. Not
 * the ones with no deadline: a reminder about a task nobody put a date on is
 * a notification somebody did not ask for, and the fastest way to teach a
 * person to ignore the next one.
 */
export function needingReminder<T extends TaskLike>(
  tasks: readonly T[],
  today: Date = new Date(),
): T[] {
  return tasks.filter(t => ["overdue", "today", "soon"].includes(urgencyOf(t, today)));
}
