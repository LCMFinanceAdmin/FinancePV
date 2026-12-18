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
 * Every page here is rendered by the same component as the statement on the
 * employee's own page, from the same arithmetic over the same records. There
 * is no second version of the sheet to drift.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Loader2, Printer, Users, X } from "lucide-react";
import { loadYearSheets, type YearSheetBundle } from "@/lib/payroll/year-sheet-batch";
import { YearlySheetPDF, YearlySheetsPDF, type YearlySheetPDFProps } from "@/components/payroll/yearly-sheet-pdf";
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

/** Print a rendered PDF without navigating away from the list. */
function printPdfUrl(url: string) {
  const frame = document.createElement("iframe");
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0";
  frame.src = url;
  frame.onload = () => {
    try {
      frame.contentWindow?.focus();
      frame.contentWindow?.print();
    } catch {
      // A browser that will not print from a frame still opens the file, and
      // its own viewer has a print button.
      window.open(url, "_blank");
    }
  };
  document.body.appendChild(frame);
  // Left in place: removing it cancels the print dialog in Chrome. The modal
  // clears them when it closes.
  return frame;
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
   * The same trick carries the cursor and the drawn statement.
   */
  const [loaded, setLoaded] = useState<{ year: number; rows: YearSheetBundle[] } | null>(null);
  const [cursor, setCursor] = useState<{ year: number; i: number }>({ year: 0, i: 0 });
  const [failure, setFailure] = useState<{ year: number; message: string } | null>(null);
  const [drawn, setDrawn] = useState<{ key: string; url: string } | null>(null);
  const [printingAll, setPrintingAll] = useState(false);
  const frames = useRef<HTMLIFrameElement[]>([]);

  useEffect(() => () => { for (const f of frames.current) f.remove(); }, []);

  const bundles = loaded?.year === year ? loaded.rows : null;
  const error = failure?.year === year ? failure.message : null;
  const total = bundles?.length ?? 0;
  const index = cursor.year === year ? Math.min(cursor.i, Math.max(total - 1, 0)) : 0;
  const current = bundles?.[index] ?? null;
  const loading = bundles === null && !error;
  const sheetKey = current ? `${current.emp.id}:${year}` : null;
  const url = drawn && sheetKey && drawn.key === sheetKey ? drawn.url : null;
  const empty = !!current && current.sheet.monthLines.length === 0;
  const withFigures = bundles?.filter(b => b.sheet.monthLines.length > 0).length ?? 0;
  const rendering = !!current && !empty && !url && !error;

  const propsFor = useCallback((b: YearSheetBundle): YearlySheetPDFProps => ({
    emp: b.emp, year,
    monthLines: b.sheet.monthLines,
    thirteenth: b.sheet.thirteenth,
    pcbArr: b.sheet.pcbFinal,
    customItemsByMonth: b.customItemsByMonth,
    effMonth: b.effMonth,
    grossParts: b.sheet.grossParts,
    qualificationLabel: b.qualificationLabel,
    qualificationAmount: b.qualificationAmount,
    ptptnClosing: b.ptptnClosing,
  }), [year]);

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

  // One statement at a time, because rendering eighty-four of them to look at
  // one is a minute of waiting for nothing. "Print all" builds the stack.
  useEffect(() => {
    if (!current || current.sheet.monthLines.length === 0) return;
    const key = `${current.emp.id}:${year}`;
    let dead = false;
    let made: string | null = null;
    (async () => {
      const { pdf } = await import("@react-pdf/renderer");
      const blob = await pdf(<YearlySheetPDF {...propsFor(current)} />).toBlob();
      if (dead) return;
      made = URL.createObjectURL(blob);
      setDrawn({ key, url: made });
    })().catch((e: unknown) => { if (!dead) blame(year, e); });
    return () => { dead = true; if (made) URL.revokeObjectURL(made); };
  }, [current, year, propsFor, blame]);

  const step = useCallback((by: number) => {
    setCursor(c => {
      const at = c.year === year ? c.i : 0;
      return { year, i: Math.min(Math.max(at + by, 0), Math.max(total - 1, 0)) };
    });
  }, [total, year]);

  // Arrow keys walk the stack, which is how somebody checks a list of eighty.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { onClose(); return; }
      if (e.key === "ArrowLeft") { e.preventDefault(); step(-1); }
      if (e.key === "ArrowRight") { e.preventDefault(); step(1); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [step, onClose]);

  function printThis() {
    if (url) frames.current.push(printPdfUrl(url));
  }

  /**
   * Everybody, in one file.
   *
   * Anybody with no salary on record for the year is left out rather than
   * printed empty: a statement with twelve blank months is not a statement,
   * and a blank page in a stack being handed out is a question nobody wants
   * to answer at the counter.
   */
  async function printAll() {
    if (!bundles) return;
    setPrintingAll(true);
    try {
      const printable = bundles.filter(b => b.sheet.monthLines.length > 0);
      if (printable.length === 0) {
        setFailure({ year, message: `Nobody on this list has a salary on record for ${year}.` });
        return;
      }
      const { pdf } = await import("@react-pdf/renderer");
      const blob = await pdf(
        <YearlySheetsPDF year={year} sheets={printable.map(propsFor)} />
      ).toBlob();
      frames.current.push(printPdfUrl(URL.createObjectURL(blob)));
    } catch (e: unknown) {
      blame(year, e);
    } finally {
      setPrintingAll(false);
    }
  }

  const years: number[] = [];
  for (let y = yearCeiling(); y >= FIRST_YEAR; y--) years.push(y);

  return (
    <div className="fixed inset-0 z-50 bg-stone-900/50 flex items-center justify-center p-3" onClick={onClose}>
      <div className="bg-white rounded-2xl w-full max-w-6xl h-[94vh] flex flex-col overflow-hidden" onClick={e => e.stopPropagation()}>

        <div className="flex items-start justify-between gap-4 px-5 py-3.5 border-b border-stone-100 shrink-0">
          <div className="min-w-0">
            <h2 className="text-lg font-bold text-stone-800 flex items-center gap-2">
              <Users size={18} className="text-[#4a6da7]" /> Yearly salary statements
            </h2>
            <p className="text-xs text-stone-500 mt-0.5">
              {employees.length} {employees.length === 1 ? "employee" : "employees"}
              {filterNote ? ` · ${filterNote}` : " · the whole directory"}
              {bundles && withFigures !== employees.length
                ? ` · ${employees.length - withFigures} with no salary on record for ${year}`
                : ""}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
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

        {error && (
          <div className="mx-5 mt-3 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2 text-sm text-red-700 shrink-0">
            {error}
          </div>
        )}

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
            <button onClick={printThis} disabled={!url || rendering}
              className="flex items-center gap-1.5 border border-stone-200 bg-white text-stone-600 px-3 py-1.5 rounded-lg text-sm font-semibold hover:border-[#4a6da7]/40 hover:text-[#4a6da7] disabled:opacity-35"
              title="Print the statement on screen">
              <Printer size={15} /> Print this sheet
            </button>
            <button onClick={printAll} disabled={!bundles || printingAll || withFigures === 0}
              className="flex items-center gap-1.5 bg-[#4a6da7] text-white px-3.5 py-1.5 rounded-lg text-sm font-semibold hover:bg-[#3d5c8f] disabled:opacity-40"
              title={`One file, ${withFigures} page${withFigures === 1 ? "" : "s"}, in the order of the list`}>
              {printingAll ? <Loader2 size={15} className="animate-spin" /> : <Printer size={15} />}
              {printingAll ? `Building ${withFigures}…` : `Print all (${withFigures})`}
            </button>
          </div>
        </div>

        <div className="flex-1 min-h-0 bg-stone-100">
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
          ) : url ? (
            <iframe src={url} title="Salary statement" className="w-full h-full border-0" />
          ) : rendering ? (
            <div className="h-full flex items-center justify-center gap-2 text-stone-500">
              <Loader2 size={20} className="animate-spin" /> <span className="text-sm">Drawing the statement</span>
            </div>
          ) : (
            <div className="h-full flex items-center justify-center text-sm text-stone-400">
              Nothing to show
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
