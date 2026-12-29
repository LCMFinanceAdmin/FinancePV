"use client";

/**
 * The controls, when the statement has the whole window.
 *
 * Full screen exists to read a wide table of small figures, and every row of
 * chrome above it is a row of figures pushed off the bottom. So in full
 * screen the window's own header and toolbar go away entirely and this takes
 * their place: one bar, floating over the paper, holding the things somebody
 * actually does while reading a stack -- walk it, change the year, print or
 * file the one on screen, and go and fix a figure that is wrong.
 *
 * What it deliberately leaves behind, because neither belongs to reading
 * one sheet: the jump-to box, and Print all / PDF all. Leaving full screen
 * is one press and they are all still there.
 *
 * Extracted from the viewer so it can be previewed. The viewer reaches full
 * screen only after reading a year for eighty-five people and somebody
 * pressing F, which a static render will never do.
 */
import {
  ChevronLeft, ChevronRight, Printer, Download, SquarePen, Minimize2, X, Loader2,
} from "lucide-react";
import { SheetZoomControl } from "@/components/payroll/sheet-zoom-control";

const ICON = "rounded-lg px-2 py-1.5 text-stone-500 hover:bg-stone-100 hover:text-[#4a6da7] disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-stone-500";

export function StatementFullBar({
  name, empNo, index, total, onStep,
  year, years, onYear,
  zoom, onZoom,
  onPrint, onPdf, busy, canOutput, editHref,
  onLeaveFull, onClose,
}: {
  name: string | null;
  empNo: string | null;
  /** Where in the stack, counted from zero. */
  index: number;
  total: number;
  onStep: (by: number) => void;
  year: number;
  years: readonly number[];
  onYear: (year: number) => void;
  zoom: number;
  onZoom: (zoom: number) => void;
  onPrint: () => void;
  onPdf: () => void;
  /** A print or a PDF already under way; both buttons wait for it. */
  busy: boolean;
  /** Whether there is a statement on screen worth printing or filing. */
  canOutput: boolean;
  /** Where the record is edited, or null where there is no sheet on screen. */
  editHref: string | null;
  onLeaveFull: () => void;
  onClose: () => void;
}) {
  return (
    <div className="flex items-center gap-0.5 rounded-full border border-stone-200 bg-white/95 px-1.5 py-1 shadow-[0_4px_20px_rgba(22,51,94,0.22)] backdrop-blur print:hidden">
      <button onClick={() => onStep(-1)} disabled={index === 0 || total === 0}
        className={ICON} title="Previous employee (left arrow)"><ChevronLeft size={16} /></button>

      <div className="min-w-0 px-1.5 text-center leading-tight">
        <div className="max-w-[220px] truncate text-[12px] font-bold text-stone-800">
          {name ?? "Nobody on the list"}
        </div>
        {total > 0 && (
          <div className="text-[10px] text-stone-500">{empNo} · {index + 1} of {total}</div>
        )}
      </div>

      <button onClick={() => onStep(1)} disabled={total === 0 || index >= total - 1}
        className={ICON} title="Next employee (right arrow)"><ChevronRight size={16} /></button>

      <span className="mx-1 h-5 w-px bg-stone-200" />

      <select value={year} onChange={e => onYear(Number(e.target.value))}
        aria-label="Year"
        className="rounded-lg border border-stone-200 bg-white px-1.5 py-1 text-[12px] font-semibold text-stone-700">
        {years.map(y => <option key={y} value={y}>{y}</option>)}
      </select>

      <SheetZoomControl zoom={zoom} onChange={onZoom} />

      <span className="mx-1 h-5 w-px bg-stone-200" />

      <button onClick={onPrint} disabled={!canOutput || busy}
        className={ICON} title="Print this statement"><Printer size={16} /></button>
      <button onClick={onPdf} disabled={!canOutput || busy}
        className={ICON} title="Download this statement as a PDF">
        {busy ? <Loader2 size={16} className="animate-spin" /> : <Download size={16} />}
      </button>
      {/* A new tab, so a correction does not cost the place in the stack. */}
      {editHref && (
        <a href={editHref} target="_blank" rel="noopener noreferrer"
          className={ICON + " inline-flex"} title={`Open ${name}'s record in a new tab`}>
          <SquarePen size={16} />
        </a>
      )}

      <span className="mx-1 h-5 w-px bg-stone-200" />

      <button onClick={onLeaveFull} className={ICON} title="Leave full screen (F or Esc)">
        <Minimize2 size={16} />
      </button>
      <button onClick={onClose} className={ICON} title="Close" aria-label="Close">
        <X size={16} />
      </button>
    </div>
  );
}
