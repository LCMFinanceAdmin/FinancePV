// The to-do list as something you can print, file or hand to somebody.
//
// ONE MODEL, TWO READERS. The PDF and the Word document are built from the
// same object, because the two drifting apart is the ordinary way a feature
// like this rots: somebody fixes a heading in one and the other keeps the old
// one for a year. What differs between them is only what each FORMAT can
// physically hold, and that difference is computed here rather than decided
// twice.
//
// WHAT "INCLUDING ATTACHMENTS" CAN HONESTLY MEAN.
//
//   An image goes into either document as a picture.
//   A PDF can be appended to the PDF, page for page. It cannot go into a Word
//     document, which has nowhere to put it.
//   A spreadsheet or a Word file goes into neither. Nothing renders them, and
//     a converter would be guessing at page breaks and column widths.
//
// So the ones that cannot be shown are LISTED, by name and size, under the
// task they belong to, and the document says how many there were. A printed
// list that quietly drops three of the seven files it promised is worse than
// one that names them.

export interface ExportAttachment {
  path: string;
  file_name: string;
  mime_type: string | null;
  size_bytes: number | null;
}

export interface ExportTask {
  id: string;
  description: string;
  task_date: string;
  due_date: string | null;
  done: boolean;
  /** Resolved names, not addresses — this is read by people. */
  assigned_to: string;
  created_by: string;
  done_by: string;
  attachments: ExportAttachment[];
}

export type Format = "pdf" | "doc";

/** How a given file can appear in a given format. */
export type Placement = "picture" | "appended" | "listed";

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|bmp)$/i;

export function isImage(a: ExportAttachment): boolean {
  return (a.mime_type ?? "").startsWith("image/") || IMAGE_EXT.test(a.file_name);
}

export function isPdf(a: ExportAttachment): boolean {
  return (a.mime_type ?? "") === "application/pdf" || /\.pdf$/i.test(a.file_name);
}

/**
 * Where a file ends up in a document of this format.
 *
 * An image is a picture in both. A PDF is appended to a PDF and listed in a
 * Word document, which has nowhere to put one. Everything else is listed.
 */
export function placementOf(a: ExportAttachment, format: Format): Placement {
  if (isImage(a)) return "picture";
  if (isPdf(a)) return format === "pdf" ? "appended" : "listed";
  return "listed";
}

export interface ExportModel {
  title: string;
  /** Who asked for it and when, printed on the sheet so a copy can be dated. */
  preparedFor: string;
  preparedOn: string;
  open: ExportTask[];
  done: ExportTask[];
  /** One line under the heading. */
  summary: string;
  /** Every file, with where it will end up in this format. */
  files: { task: ExportTask; attachment: ExportAttachment; placement: Placement }[];
}

const dmy = (iso: string | null): string => {
  if (!iso) return "";
  const d = new Date(iso + "T00:00:00");
  return Number.isNaN(d.getTime()) ? ""
    : d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
};

export { dmy as formatDate };

/** Bytes as somebody would say them. */
export function prettySize(bytes: number | null): string {
  if (!bytes) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * The document, assembled.
 *
 * `overdueCount` is counted here rather than taken from the screen, so a sheet
 * printed at midnight and one printed at noon agree with each other and with
 * the list they came from.
 */
export function buildExport(
  tasks: readonly ExportTask[],
  format: Format,
  opts: { preparedFor: string; now?: Date; includeDone?: boolean },
): ExportModel {
  const now = opts.now ?? new Date();
  const midnight = new Date(now); midnight.setHours(0, 0, 0, 0);

  const open = tasks.filter(t => !t.done);
  const done = opts.includeDone === false ? [] : tasks.filter(t => t.done);

  const overdue = open.filter(t => {
    if (!t.due_date) return false;
    const d = new Date(t.due_date + "T00:00:00");
    return !Number.isNaN(d.getTime()) && d < midnight;
  }).length;

  const files = [...open, ...done].flatMap(task =>
    task.attachments.map(attachment => ({
      task, attachment, placement: placementOf(attachment, format),
    })));

  const bits = [`${open.length} outstanding`];
  if (overdue > 0) bits.push(`${overdue} overdue`);
  if (done.length > 0) bits.push(`${done.length} done`);
  if (files.length > 0) {
    const listed = files.filter(f => f.placement === "listed").length;
    bits.push(files.length === 1 ? "1 file" : `${files.length} files`);
    // Said on the sheet, not only in the code. A printed list that drops
    // three of the seven files it promised is worse than one that names them.
    if (listed > 0) bits.push(`${listed} named but not included`);
  }

  return {
    title: "To do",
    preparedFor: opts.preparedFor,
    preparedOn: now.toLocaleDateString("en-GB",
      { day: "2-digit", month: "short", year: "numeric" }),
    open, done,
    summary: bits.join(" · "),
    files,
  };
}
