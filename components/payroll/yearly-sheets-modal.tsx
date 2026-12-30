"use client";

/**
 * The whole list's salary statements, printed in one pass.
 *
 * Finance issues these by hand at the end of a year: eighty-four people, one
 * statement each, and until now that meant opening eighty-four employee pages
 * and printing from each. The directory already knows which people are being
 * looked at -- whatever the filter chips have narrowed it to, in whatever
 * order the list is sorted -- so the stack to print is the list on screen.
 *
 * Every page here is YearlySheetView, the same component the employee's own
 * page prints, over the same arithmetic on the same records, under the same
 * stylesheet. The copy that is filed and the copy that comes off a batch are
 * one document; there is no second version of the sheet to drift.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronLeft, ChevronRight, Loader2, Printer, Users, X,
  Download, Maximize2, Minimize2, FileArchive, Files,
} from "lucide-react";
import { loadYearSheets, type YearSheetBundle } from "@/lib/payroll/year-sheet-batch";
import { YearlySheetView } from "@/components/payroll/yearly-sheet-view";
import { holdSheetCss, isolateForPrint, releaseFromPrint, fitSheet } from "@/lib/payroll/sheet-print";
import { YearlySheetPDF } from "@/components/payroll/yearly-sheet-pdf";
import { renderOnOnePage } from "@/lib/payroll/pdf-scale";
import { statementFileName, batchFileName, mergePdfs, downloadBlob } from "@/lib/payroll/sheet-pdf-batch";
import { zipBlob, type ZipEntry } from "@/lib/payroll/zip";
import { StatementPicker } from "@/components/payroll/statement-picker";
import { searchPeople } from "@/lib/payroll/employee-search";
import { StatementJumpBar } from "@/components/payroll/statement-jump-bar";
import { StatementFullBar } from "@/components/payroll/statement-full-bar";
import { SCREEN_ZOOM, isZoomKey, zoomForKey, isTyping } from "@/lib/payroll/sheet-zoom";
import { SheetZoomControl } from "@/components/payroll/sheet-zoom-control";
import { PRINTABLE, paperStyle, sheetStyle } from "@/lib/payroll/sheet-paper";
import type { PayrollEmployee } from "@/lib/types";

/**
 * How far the year picker reaches.
 *
 * Back to 2015 because nothing on record predates the imports, and one year
 * ahead because a statement for the year about to start is a real thing to
 * print -- the increment is keyed in advance and people ask what they will be
 * on. Rates for a year nobody has keyed are inherited from the last year that
 * was, which is what the statement then says it is doing.
 */
const FIRST_YEAR = 2015;
const yearCeiling = () => new Date().getFullYear() + 1;

/** The same slack the employee page allows a page that is measured and moves. */
const FIT_SAFETY_PX = 24;

/** Run once the fonts have landed; a sheet measured before they do is wrong. */
function whenReady(run: () => void): () => void {
  let raf = 0;
  const ready = (document as Document & { fonts?: FontFaceSet }).fonts?.ready;
  if (ready) ready.then(() => { raf = requestAnimationFrame(run); });
  else raf = requestAnimationFrame(run);
  return () => cancelAnimationFrame(raf);
}

export function YearlySheetsModal({ employees, filterNote, onClose }: {
  employees: PayrollEmployee[];
  /** How the list was narrowed, shown so nobody prints the wrong stack. */
  filterNote?: string | null;
  onClose: () => void;
}) {
  const [year, setYear] = useState(() => new Date().getFullYear());
  /**
   * What has been loaded, and for which year.
   *
   * Held together rather than in two pieces so that changing the year does not
   * need an effect to blank the old answer first -- the records simply stop
   * matching the year being asked about, which is what "loading" means here.
   * The same trick carries the cursor and the measured scale.
   */
  const [loaded, setLoaded] = useState<{ year: number; rows: YearSheetBundle[] } | null>(null);
  const [cursor, setCursor] = useState<{ year: number; i: number }>({ year: 0, i: 0 });
  const [failure, setFailure] = useState<{ year: number; message: string } | null>(null);
  const [fit, setFit] = useState<{ key: string; scale: number } | null>(null);
  /** The sheets waiting to be printed, mounted off-screen until they are. */
  const [printSet, setPrintSet] = useState<YearSheetBundle[] | null>(null);
  /**
   * The preview filling the window.
   *
   * A statement is a wide table of small figures and the modal leaves it
   * about two thirds of a screen. Checking a year means reading the numbers,
   * not admiring the layout.
   */
  const [full, setFull] = useState(false);
  /**
   * Zoom on top of the fitted page — see lib/payroll/sheet-zoom.ts.
   *
   * It multiplies the fit rather than replacing it, so 100% always means the
   * page as it will print. A statement opens at four fifths of that, which is
   * what makes a row of figures fit across a laptop screen.
   */
  const [zoom, setZoom] = useState<number>(SCREEN_ZOOM);
  /** What has been typed into the jump-to box. */
  const [query, setQuery] = useState("");
  const [picking, setPicking] = useState(false);
  /**
   * Who is in the batch.
   *
   * `null` means everybody on the list who has a salary on record, which is
   * the default and almost always the answer. It is held as null rather than
   * as a set of all of them on purpose: the directory's filter can change
   * behind this window, and a set would leave the new arrival silently
   * unticked. A batch quietly short of a statement is the failure this
   * screen exists to prevent.
   *
   * Tagged with the year it was made against, the same way the records and
   * the cursor are: a different year is a different set of people with a
   * salary, so the old ticks simply stop matching rather than needing an
   * effect to go and blank them.
   */
  const [picked, setPicked] = useState<{ year: number; ids: Set<string> } | null>(null);
  const [choosing, setChoosing] = useState(false);
  /** Shown after a batch lands, because a download gives no other sign. */
  const [done, setDone] = useState<string | null>(null);
  /**
   * A PDF being built, and how far along.
   *
   * Eighty-five statements are drawn one at a time so the window keeps
   * answering and the count can move. `cancel` is read between sheets.
   */
  const [pdfJob, setPdfJob] = useState<{ done: number; total: number } | null>(null);
  const cancelPdf = useRef(false);
  /**
   * When this batch was produced. Taken once, when the stack is opened, so
   * every sheet in it carries the same stamp: printing them is one act.
   */
  const [producedAt] = useState(() => new Date());
  const producedStamp = producedAt.toLocaleString("en-MY", {
    day: "2-digit", month: "short", year: "numeric",
    hour: "2-digit", minute: "2-digit", hour12: true,
  });

  const bundles = loaded?.year === year ? loaded.rows : null;
  const error = failure?.year === year ? failure.message : null;
  const total = bundles?.length ?? 0;
  const index = cursor.year === year ? Math.min(cursor.i, Math.max(total - 1, 0)) : 0;
  const current = bundles?.[index] ?? null;
  const loading = bundles === null && !error;
  const sheetKey = current ? `${current.emp.id}:${year}` : null;
  const scale = fit && sheetKey && fit.key === sheetKey ? fit.scale : null;
  const empty = !!current && current.sheet.monthLines.length === 0;
  const printable = bundles?.filter(b => b.sheet.monthLines.length > 0) ?? [];
  /** The stack the batch buttons act on: the ticked ones, in list order. */
  const chosen = picked?.year === year ? picked.ids : null;
  const batch = chosen === null ? printable : printable.filter(b => chosen.has(b.emp.id));
  const people = (bundles ?? []).map(b => ({
    id: b.emp.id, full_name: b.emp.full_name, emp_no: b.emp.emp_no,
    printable: b.sheet.monthLines.length > 0,
  }));

  // One stylesheet for every sheet on screen, the employee page's included.
  useEffect(() => holdSheetCss(), []);

  const blame = useCallback((y: number, e: unknown) =>
    setFailure({ year: y, message: e instanceof Error ? e.message : String(e) }), []);

  // The year's records for everybody on the list, in one pass.
  useEffect(() => {
    let dead = false;
    loadYearSheets(employees, year)
      .then(rows => { if (!dead) { setLoaded({ year, rows }); setFailure(null); } })
      .catch((e: unknown) => { if (!dead) blame(year, e); });
    return () => { dead = true; };
  }, [employees, year, blame]);

  /**
   * Fit the statement on screen to the page it will print on.
   *
   * The preview gets exactly what the printer gets: laid out at the page width
   * the scale implies, zoomed by that scale. What is on screen is then one A4
   * landscape page, so "does it fit" is a question somebody can answer by
   * looking at it.
   */
  useEffect(() => {
    if (!sheetKey || empty) return;
    return whenReady(() => {
      const el = document.getElementById("ys-batch-sheet");
      if (el) setFit({ key: sheetKey, scale: fitSheet(el, PRINTABLE.width, PRINTABLE.height, FIT_SAFETY_PX) });
    });
  }, [sheetKey, empty]);

  /**
   * Print the stack and nothing else.
   *
   * Each statement is fitted to its own page first -- they are not the same
   * length, and one scale for all of them would either waste half of some
   * pages or push others onto a second sheet. Then everything but the stack is
   * taken out of the document, which is what makes it paginate as eighty-four
   * pages rather than as a modal with eighty-four things inside it.
   */
  useEffect(() => {
    if (!printSet) return;
    return whenReady(() => {
      const stack = document.getElementById("ys-print-stack");
      if (!stack) { setPrintSet(null); return; }
      for (const el of Array.from(stack.querySelectorAll<HTMLElement>(".ys-sheet"))) {
        const s = fitSheet(el, PRINTABLE.width, PRINTABLE.height, FIT_SAFETY_PX);
        el.style.zoom = String(s);
        el.style.width = `${PRINTABLE.width / s}px`;
        el.style.padding = "0";
      }
      isolateForPrint(stack);
      try {
        window.print();
      } finally {
        releaseFromPrint();
        setPrintSet(null);
      }
    });
  }, [printSet]);

  const step = useCallback((by: number) => {
    setCursor(c => {
      const at = c.year === year ? c.i : 0;
      return { year, i: Math.min(Math.max(at + by, 0), Math.max(total - 1, 0)) };
    });
  }, [total, year]);

  // Arrow keys walk the stack, which is how somebody checks a list of eighty.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Typing a name must not also walk the stack or close the window.
      if (isTyping(e.target)) {
        if (e.key === "Escape") (e.target as HTMLInputElement).blur();
        return;
      }
      if (e.key === "Escape") {
        // Escape backs out one layer at a time. Leaving the stack entirely
        // because somebody wanted their window back is the sort of thing
        // that costs a minute of reloading.
        if (full) setFull(false); else onClose();
        return;
      }
      if (e.key === "ArrowLeft") { e.preventDefault(); step(-1); }
      if (e.key === "ArrowRight") { e.preventDefault(); step(1); }
      if (isZoomKey(e.key)) { e.preventDefault(); setZoom(z => zoomForKey(e.key, z)); }
      if (e.key === "f" || e.key === "F") { e.preventDefault(); setFull(v => !v); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [step, onClose, full]);

  const sheetProps = (b: YearSheetBundle) => ({
    emp: b.emp, year,
    monthLines: b.sheet.monthLines,
    thirteenth: b.sheet.thirteenth,
    pcbArr: b.sheet.pcbFinal,
    customItemsByMonth: b.customItemsByMonth,
    otherLastYear: b.otherLastYear,
    effMonth: b.effMonth,
    grossParts: b.sheet.grossParts,
    qualificationLabel: b.qualificationLabel,
    qualificationAmount: b.qualificationAmount,
    ptptnClosing: b.ptptnClosing,
    adjustments: b.adjustments,
    loans: b.loans,
    dateJoined: b.dateJoined,
    postings: b.postings,
    producedStamp,
  });

  /**
   * The same bundle, shaped for the PDF component.
   *
   * YearlySheetPDF is the file e-mail and WhatsApp already attach from the
   * employee's own page. Drawing the batch through it rather than through a
   * second renderer is what keeps the file Finance sends and the file
   * Finance downloads here one document.
   */
  const pdfProps = (b: YearSheetBundle) => ({
    emp: b.emp, year,
    monthLines: b.sheet.monthLines,
    thirteenth: b.sheet.thirteenth,
    pcbArr: b.sheet.pcbFinal,
    customItemsByMonth: b.customItemsByMonth,
    otherLastYear: b.otherLastYear,
    effMonth: b.effMonth,
    grossParts: b.sheet.grossParts,
    qualificationLabel: b.qualificationLabel,
    qualificationAmount: b.qualificationAmount,
    ptptnClosing: b.ptptnClosing,
    adjustments: b.adjustments,
    loans: b.loans,
    dateJoined: b.dateJoined,
    postings: b.postings,
  });

  /**
   * Draw a stack to a PDF and hand it over.
   *
   * One sheet at a time, each fitted to its own page — statements are not
   * the same length, and one scale for all of them would waste half of some
   * pages and push others onto a second. Between sheets the loop yields, so
   * the count on screen moves and Cancel is heard.
   */
  const makePdf = useCallback(async (
    stack: YearSheetBundle[],
    /**
     * How it is handed over.
     *
     * "one" binds the stack into a single file: the copy that is filed, and
     * the one the auditor is given. "each" is a file per employee in an
     * archive, because these are handed to the employees themselves, and
     * eighty-five people cannot be given one PDF with everybody's pay in
     * it. Same pages either way -- only the binding differs.
     */
    deliver: { kind: "one" | "each"; fileName: string },
  ) => {
    if (!stack.length) return;
    cancelPdf.current = false;
    setPdfJob({ done: 0, total: stack.length });
    setDone(null);
    try {
      const parts: { blob: Blob; name: string }[] = [];
      for (const b of stack) {
        if (cancelPdf.current) return;
        const { blob } = await renderOnOnePage(scale => (
          <YearlySheetPDF {...pdfProps(b)} scale={scale} />
        ));
        parts.push({ blob, name: statementFileName(b.emp, year) });
        setPdfJob({ done: parts.length, total: stack.length });
      }
      if (cancelPdf.current) return;
      if (deliver.kind === "one") {
        downloadBlob(await mergePdfs(parts.map(p => p.blob)), deliver.fileName);
      } else {
        const entries: ZipEntry[] = [];
        for (const p of parts) {
          entries.push({ name: p.name, bytes: new Uint8Array(await p.blob.arrayBuffer()) });
        }
        // Stamped with the moment the stack was opened, like every sheet in
        // it: unzipped, the files carry the date the batch was produced.
        downloadBlob(zipBlob(entries, producedAt), deliver.fileName);
      }
      setDone(deliver.fileName);
    } catch (e: unknown) {
      blame(year, e);
    } finally {
      setPdfJob(null);
    }
    // pdfProps closes over `year`, which is in the deps already.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [year, blame, producedAt]);

  /** The people behind the suggestions, and where each sits in the stack. */
  const suggestions = useMemo(
    () => (bundles ? searchPeople(bundles.map(b => b.emp), query, 7) : []),
    [bundles, query]);

  const jumpTo = useCallback((i: number) => {
    setCursor({ year, i });
    setQuery("");
    setPicking(false);
  }, [year]);

  const years: number[] = [];
  for (let y = yearCeiling(); y >= FIRST_YEAR; y--) years.push(y);

  return (
    <div className={`fixed inset-0 z-50 bg-stone-900/50 flex items-center justify-center ${full ? "p-0" : "p-3"}`}
      onClick={full ? undefined : onClose}>
      <div className={`bg-white flex flex-col overflow-hidden ${full
          ? "w-full h-full rounded-none"
          : "rounded-2xl w-full max-w-[1500px] h-[96vh]"}`}
        onClick={e => e.stopPropagation()}>

        {/* The window's own header and the toolbar under it both go in full
            screen: the point of filling the window is more rows of figures,
            and two bands of chrome across the top is about a third of a
            statement. StatementFullBar takes over, floating over the paper
            where it costs nothing. */}
        {!full && (
        <div className="flex items-start justify-between gap-4 px-5 py-3 border-b border-stone-100 shrink-0">
          <div className="min-w-0">
            <h2 className="text-lg font-bold text-stone-800 flex items-center gap-2">
              <Users size={18} className="text-[#4a6da7]" /> Yearly salary statements
            </h2>
            <p className="text-xs text-stone-500 mt-0.5">
              {employees.length} {employees.length === 1 ? "employee" : "employees"}
              {filterNote ? ` · ${filterNote}` : " · the whole directory"}
              {bundles && printable.length !== employees.length
                ? ` · ${employees.length - printable.length} with no salary on record for ${year}`
                : ""}
              {chosen !== null ? ` · ${batch.length} chosen for the batch` : ""}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {/*
              Jump to a person by name or number, and the way to their
              record — see components/payroll/statement-jump-bar.tsx.
              Eighty-five presses of the right arrow is not a way to answer
              "what is Adeline on this year". Numbers are matched too:
              Finance reads them off a run or a bank file, where the number
              is printed and the spelling of a name may not be.
            */}
            <StatementJumpBar query={query} suggestions={suggestions} total={total}
              open={picking} current={current?.emp ?? null}
              onQuery={setQuery} onOpen={setPicking} onPick={jumpTo} />
            <label className="text-xs font-semibold text-stone-500">Year</label>
            <select value={year} onChange={e => setYear(Number(e.target.value))}
              className="border border-stone-200 rounded-lg px-2.5 py-1.5 text-sm font-semibold text-stone-700">
              {years.map(y => <option key={y} value={y}>{y}</option>)}
            </select>
            <button onClick={onClose} className="text-stone-400 hover:text-stone-600 p-1.5" aria-label="Close">
              <X size={18} />
            </button>
          </div>
        </div>
        )}

        {pdfJob && (
          <div className="mx-5 mt-3 flex items-center gap-3 rounded-xl border border-violet-200 bg-violet-50 px-3.5 py-2 text-sm text-violet-900 shrink-0">
            <Loader2 size={15} className="animate-spin shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="font-semibold">
                Drawing statement {Math.min(pdfJob.done + 1, pdfJob.total)} of {pdfJob.total}
              </p>
              <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-violet-200">
                <div className="h-full rounded-full bg-violet-600 transition-[width] duration-200"
                  style={{ width: `${Math.round((pdfJob.done / pdfJob.total) * 100)}%` }} />
              </div>
            </div>
            <button onClick={() => { cancelPdf.current = true; }}
              className="shrink-0 rounded-lg border border-violet-300 px-2.5 py-1 text-xs font-semibold hover:bg-violet-100">
              Cancel
            </button>
          </div>
        )}

        {done && !pdfJob && (
          <div className="mx-5 mt-3 flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-sm text-emerald-900 shrink-0">
            {/* A download that lands in a folder gives no sign it happened.
                Naming the file is what lets somebody go and find it. */}
            <span className="min-w-0 truncate"><span className="font-semibold">Downloaded</span> {done}</span>
            <button onClick={() => setDone(null)} className="shrink-0 text-emerald-600 hover:text-emerald-800" aria-label="Dismiss">
              <X size={14} />
            </button>
          </div>
        )}

        {error && (
          <div className="mx-5 mt-3 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2 text-sm text-red-700 shrink-0">
            {error}
          </div>
        )}

        {!full && (
        <div className="flex items-center justify-between gap-3 px-5 py-2.5 border-b border-stone-100 bg-stone-50/60 shrink-0">
          <div className="flex items-center gap-1.5">
            <button onClick={() => step(-1)} disabled={index === 0 || total === 0}
              className="flex items-center gap-1 border border-stone-200 bg-white text-stone-600 px-2.5 py-1.5 rounded-lg text-sm font-semibold hover:border-[#4a6da7]/40 hover:text-[#4a6da7] disabled:opacity-35 disabled:hover:border-stone-200 disabled:hover:text-stone-600"
              title="Previous employee (left arrow)">
              <ChevronLeft size={16} /> Previous
            </button>
            <button onClick={() => step(1)} disabled={total === 0 || index >= total - 1}
              className="flex items-center gap-1 border border-stone-200 bg-white text-stone-600 px-2.5 py-1.5 rounded-lg text-sm font-semibold hover:border-[#4a6da7]/40 hover:text-[#4a6da7] disabled:opacity-35 disabled:hover:border-stone-200 disabled:hover:text-stone-600"
              title="Next employee (right arrow)">
              Next <ChevronRight size={16} />
            </button>
          </div>

          <div className="min-w-0 text-center">
            {current ? (
              <>
                <div className="text-sm font-bold text-stone-800 truncate">{current.emp.full_name}</div>
                <div className="text-[11px] text-stone-500">
                  {current.emp.emp_no} · {index + 1} of {total}
                </div>
              </>
            ) : (
              <div className="text-sm text-stone-400">{loading ? "Loading the year" : "Nobody on the list"}</div>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            <SheetZoomControl zoom={zoom} onChange={setZoom} />
            <button onClick={() => setFull(v => !v)}
              className="rounded-lg border border-stone-200 bg-white px-2 py-1.5 text-stone-500 hover:text-[#4a6da7]"
              title={full ? "Leave full screen (F or Esc)" : "Fill the window (F)"}>
              {full ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
            </button>

            <span className="mx-0.5 h-5 w-px bg-stone-200" />

            {/*
              THE ONE ON SCREEN, as icons beside zoom and full screen.

              They read "Print" and "PDF" until the batch buttons beside
              them stopped saying "all" -- the batch can be a subset now, so
              "Print all" would be a lie -- and two buttons both marked
              Print is the sort of thing that sends eighty-five pages to a
              printer that was wanted for one. The icons group them with the
              other controls for the sheet on screen; the coloured pair with
              a count in it is the batch. StatementFullBar does the same.
            */}
            <button onClick={() => { if (current && !empty) setPrintSet([current]); }}
              disabled={!current || empty || !!printSet || !!pdfJob}
              className="rounded-lg border border-stone-200 bg-white px-2 py-1.5 text-stone-500 hover:text-[#4a6da7] disabled:opacity-35"
              title="Print this one statement" aria-label="Print this one statement">
              <Printer size={15} />
            </button>
            <button onClick={() => { if (current && !empty) makePdf([current], { kind: "one", fileName: statementFileName(current.emp, year) }); }}
              disabled={!current || empty || !!printSet || !!pdfJob}
              className="rounded-lg border border-stone-200 bg-white px-2 py-1.5 text-stone-500 hover:text-[#4a6da7] disabled:opacity-35"
              title="Download this one statement as a PDF" aria-label="Download this one statement as a PDF">
              <Download size={15} />
            </button>

            <span className="mx-0.5 h-5 w-px bg-stone-200" />
            {/*
              Who is in the batch — see components/payroll/statement-picker.
              The directory's filter picks the stack; this is for the times
              a year does not go out in one act, which is most of them.
            */}
            <StatementPicker people={people} selected={chosen}
              onChange={ids => setPicked(ids === null ? null : { year, ids })}
              open={choosing} onOpen={setChoosing}
              disabled={!bundles || !!printSet || !!pdfJob} />

            <button onClick={() => { if (batch.length) setPrintSet(batch); }}
              disabled={!bundles || !!printSet || !!pdfJob || batch.length === 0}
              className="flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#4a6da7] px-3 py-1.5 text-sm font-semibold text-white hover:bg-[#3d5c8f] disabled:opacity-40"
              title={`One pass, ${batch.length} page${batch.length === 1 ? "" : "s"}, in the order of the list`}>
              {printSet && printSet.length > 1 ? <Loader2 size={15} className="animate-spin" /> : <Printer size={15} />}
              Print ({batch.length})
            </button>

            {/*
              TWO WAYS TO BE HANDED THE SAME PAGES.

              One file is the copy that is filed and the copy the auditor is
              given. Separate files are what goes to the employees, and the
              reason the archive exists: eighty-five people cannot each be
              handed one PDF with everybody's pay in it, and eighty-five
              downloads is not a thing to do to anybody either.
            */}
            <div className="flex overflow-hidden rounded-lg">
              <button onClick={() => makePdf(batch, {
                  kind: "each",
                  fileName: batchFileName(year, batch.length, filterNote, "zip"),
                })}
                disabled={!bundles || !!printSet || !!pdfJob || batch.length === 0}
                className="flex items-center gap-1.5 whitespace-nowrap bg-[#7c3aed] px-3 py-1.5 text-sm font-semibold text-white hover:bg-[#6d28d9] disabled:opacity-40"
                title={`A .zip holding ${batch.length} PDF${batch.length === 1 ? "" : "s"}, one per employee, named for them`}>
                {pdfJob ? <Loader2 size={15} className="animate-spin" /> : <Files size={15} />}
                PDFs ({batch.length})
              </button>
              <span className="w-px bg-white/30" />
              <button onClick={() => makePdf(batch, {
                  kind: "one",
                  fileName: batchFileName(year, batch.length, filterNote),
                })}
                disabled={!bundles || !!printSet || !!pdfJob || batch.length === 0}
                className="flex items-center gap-1.5 bg-[#7c3aed] px-2.5 py-1.5 text-sm font-semibold text-white hover:bg-[#6d28d9] disabled:opacity-40"
                title={`Instead, one PDF of ${batch.length} page${batch.length === 1 ? "" : "s"} — the copy to file`}>
                <FileArchive size={15} />
              </button>
            </div>
          </div>
        </div>
        )}

        <div className="flex-1 min-h-0 overflow-auto bg-stone-200/70">
          {/*
            Pinned over the paper rather than above it. A sticky box of no
            height takes no room in the column and does not move when the
            sheet is scrolled, which is the whole trick: the bar stays put
            while eighty-five pages go past under it.
          */}
          {full && (
            <div className="sticky top-0 z-20 flex h-0 justify-center">
              <div className="mt-3">
                <StatementFullBar
                  name={current?.emp.full_name ?? null}
                  empNo={current?.emp.emp_no ?? null}
                  index={index} total={total} onStep={step}
                  year={year} years={years} onYear={setYear}
                  zoom={zoom} onZoom={setZoom}
                  onPrint={() => { if (current && !empty) setPrintSet([current]); }}
                  onPdf={() => { if (current && !empty) makePdf([current], { kind: "one", fileName: statementFileName(current.emp, year) }); }}
                  busy={!!printSet || !!pdfJob}
                  canOutput={!!current && !empty}
                  editHref={current ? `/payroll/${current.emp.id}` : null}
                  onLeaveFull={() => setFull(false)} onClose={onClose} />
              </div>
            </div>
          )}
          {loading ? (
            <div className="h-full flex flex-col items-center justify-center gap-2 text-stone-500">
              <Loader2 size={22} className="animate-spin" />
              <p className="text-sm">Reading {employees.length} {employees.length === 1 ? "record" : "records"} for {year}</p>
            </div>
          ) : empty ? (
            <div className="h-full flex flex-col items-center justify-center gap-1.5 px-8 text-center">
              <p className="text-sm font-semibold text-stone-600">No salary on record for {year}</p>
              <p className="text-xs text-stone-500 max-w-md">
                {current?.emp.full_name} has no salary row in force in {year}, so there is nothing to
                state. They are left out of the printed stack.
              </p>
            </div>
          ) : current ? (
            /* The sheet of paper, drawn at the size it prints. */
            <div className="flex justify-center p-6">
              {/*
                The sheet of paper, drawn at the size it prints, times the
                zoom. The zoom multiplies the fitted scale rather than
                replacing it, so what is on screen is always one whole A4
                landscape page and "will this print properly" is still a
                question somebody can answer by looking — at 80%, where it
                opens, by eye; at 125% against a ruler.
              */}
              <div className="shrink-0 bg-white shadow-[0_2px_16px_rgba(22,51,94,0.18)]"
                style={scale ? paperStyle(zoom) : undefined}>
                <YearlySheetView id="ys-batch-sheet" {...sheetProps(current)}
                  style={scale
                    ? sheetStyle(scale, zoom)
                    : { maxWidth: 1400, margin: "0 auto" }} />
              </div>
            </div>
          ) : (
            <div className="h-full flex items-center justify-center text-sm text-stone-400">
              Nothing to show
            </div>
          )}
        </div>
      </div>

      {/* Mounted off-screen so each sheet can be measured before the print
          dialog opens, then brought out by the stylesheet when it does. */}
      {printSet && (
        <div id="ys-print-stack" className="ys-stack">
          {printSet.map(b => (
            <div key={b.emp.id} className="ys-page">
              <YearlySheetView {...sheetProps(b)} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
