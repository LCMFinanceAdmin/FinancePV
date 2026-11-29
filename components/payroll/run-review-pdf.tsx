// The payroll run as a sheet of paper to be checked and signed.
//
// Printed before the money moves, read by somebody who did not key it. So it
// is laid out for checking rather than for keying: one line per person, the
// deductions itemised, a total that adds up, and a signature block at the end.
//
// It carries the EMPLOYEE side of every figure and not the employer side.
// That is a choice, not an omission: what is being vetted here is what each
// person is paid and what comes off it, and the page is only so wide. The
// employer contributions are in the summary block as totals, they are what the
// Total LCM cost is made of, and per-employee they already have their own
// documents — the statutory summaries that go to EPF, PERKESO and LHDN. The
// workbook beside this one carries them per employee for anyone who wants to
// sort and filter.
//
// Column widths are fitted to the page rather than fixed, because the custom
// allowance columns are whatever the church has keyed this month. A layout
// that is correct until somebody adds a third allowance is not a layout.

import { Document, Page, Text, View, StyleSheet } from "@react-pdf/renderer";
import type { Style } from "@react-pdf/types";
import { colKey, costParts, deductionParts, standingOf, type RunReview, type RunReviewColumn } from "@/lib/payroll/run-review";

const n = (v: number) =>
  Number(v).toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const nz = (v: number) => (Number(v) === 0 ? "—" : n(v));

const INK = "#1c1917";
const RULE = "#d6d3d1";
const HEAD = "#1e3a5f";
const SUB = "#78716c";

/** A4 landscape, less the margins. */
const USABLE = 842 - 2 * 24;

const s = StyleSheet.create({
  page: { paddingTop: 22, paddingBottom: 30, paddingHorizontal: 24, fontSize: 6.5, color: INK,
          fontFamily: "Helvetica" },
  h1: { fontSize: 12, fontFamily: "Helvetica-Bold", color: HEAD },
  h2: { fontSize: 8.5, fontFamily: "Helvetica-Bold", marginTop: 1 },
  meta: { fontSize: 6.5, color: SUB, marginTop: 2 },
  headRow: { flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between",
             marginBottom: 6 },
  stamp: { fontSize: 7.5, fontFamily: "Helvetica-Bold", paddingHorizontal: 6, paddingVertical: 2,
           borderWidth: 1, borderRadius: 2 },

  tr: { flexDirection: "row", borderBottomWidth: 0.5, borderColor: RULE },
  // justifyContent sits the heads on the rule rather than at the top of the
  // row: one head wrapping to four lines must not leave every other head
  // floating above the column it names.
  th: { backgroundColor: "#eef2f7", paddingVertical: 3, paddingHorizontal: 2,
        fontFamily: "Helvetica-Bold", fontSize: 6, borderBottomWidth: 1, borderColor: HEAD,
        justifyContent: "flex-end" },
  td: { paddingVertical: 2.5, paddingHorizontal: 2 },
  right: { textAlign: "right" },
  zebra: { backgroundColor: "#fafaf9" },
  bold: { fontFamily: "Helvetica-Bold" },
  totalRow: { flexDirection: "row", borderTopWidth: 1, borderBottomWidth: 1, borderColor: HEAD,
              backgroundColor: "#eef2f7" },

  flag: { marginTop: 6, padding: 5, borderWidth: 1, borderColor: "#b91c1c", borderRadius: 2 },
  flagTitle: { fontSize: 7, fontFamily: "Helvetica-Bold", color: "#b91c1c" },

  sumBox: { marginTop: 10, flexDirection: "row", gap: 10 },
  sumCard: { borderWidth: 0.75, borderColor: RULE, borderRadius: 2, paddingVertical: 4,
             paddingHorizontal: 7, minWidth: 108 },
  sumLbl: { fontSize: 5.5, color: SUB, fontFamily: "Helvetica-Bold", textTransform: "uppercase" },
  sumAmt: { fontSize: 9, fontFamily: "Helvetica-Bold", marginTop: 1 },
  sumSub: { fontSize: 5.5, color: SUB, marginTop: 1 },

  signWrap: { marginTop: 16, flexDirection: "row", gap: 24 },
  // A fixed width, not flex: with two blocks left to share the page each
  // rule would run half a landscape sheet, which reads as a ruled form
  // rather than a place to sign.
  signCol: { width: 200 },
  signLine: { borderBottomWidth: 0.75, borderColor: "#57534e", height: 26 },
  signRole: { fontSize: 6.5, fontFamily: "Helvetica-Bold", marginTop: 3 },
  signHint: { fontSize: 5.5, color: SUB, marginTop: 1 },

  // The note takes the room that is left and wraps; the page number keeps
  // its own. Laid out by space-between alone, a long note ran off the right
  // edge of the sheet rather than on to a second line.
  foot: { position: "absolute", bottom: 14, left: 24, right: 24, flexDirection: "row",
          justifyContent: "space-between", fontSize: 5.5, color: SUB },
  footNote: { flex: 1, paddingRight: 12 },
  footPage: { flexShrink: 0 },
});

interface Col { key: string; head: string; width: number; align?: "right" }

/**
 * Column headers that are sentences.
 *
 * A custom column is named by whoever keyed it, so the head can be "Salary
 * Difference from 2024 and 2025". Left to itself @react-pdf hyphenates, and
 * the head comes out "Salary Dif-ference from 2024 and 2025" — a word broken
 * in half on a document somebody signs. Turning hyphenation off is a global
 * switch that would reach the payslips too, so instead the head is broken
 * into lines HERE, each rendered as its own Text. A line the renderer never
 * has to break is a line it never hyphenates.
 *
 * Helvetica-Bold at 6pt runs well under 3.72pt a character for mixed case;
 * the figure is deliberately generous, since a line that comes out short
 * costs nothing and a line that comes out long is the fault being fixed.
 */
const HEAD_CHAR = 3.72;
const HEAD_PAD = 4;

/** Wide enough that the longest word fits whole, within sane bounds. */
function headWidth(label: string, min: number): number {
  const longest = label.split(/\s+/).reduce((m, w) => Math.max(m, w.length), 0);
  return Math.min(96, Math.max(min, Math.ceil(longest * HEAD_CHAR) + HEAD_PAD));
}

/** The head broken into lines that fit, greedily, never inside a word. */
function headLines(label: string, width: number): string[] {
  const fits = Math.max(1, Math.floor((width - HEAD_PAD) / HEAD_CHAR));
  const lines: string[] = [];
  for (const word of label.split(/\s+/).filter(Boolean)) {
    const last = lines[lines.length - 1];
    if (last !== undefined && last.length + 1 + word.length <= fits) {
      lines[lines.length - 1] = `${last} ${word}`;
    } else {
      lines.push(word);
    }
  }
  return lines.length ? lines : [label];
}


export function RunReviewPDF({ review, church = "LUTHERAN CHURCH IN MALAYSIA" }: {
  review: RunReview;
  church?: string;
}) {
  const { rows, totals, customCols } = review;

  // Natural widths, then scaled to the page. The custom columns are whatever
  // was keyed this month, so the total cannot be known in advance.
  const natural: Col[] = [
    { key: "no", head: "#", width: 16 },
    { key: "name", head: "Employee", width: 112 },
    { key: "empNo", head: "Emp No.", width: 40 },
    { key: "gross", head: "Gross", width: 52, align: "right" },
    { key: "pcb", head: "PCB", width: 42, align: "right" },
    { key: "epfEe", head: "EPF", width: 44, align: "right" },
    { key: "socsoEe", head: "SOCSO", width: 42, align: "right" },
    { key: "skbbk", head: "SKBBK", width: 40, align: "right" },
    { key: "eisEe", head: "EIS", width: 38, align: "right" },
    ...(review.hasEpl ? [{ key: "epl", head: "EPL", width: 42, align: "right" as const }] : []),
    ...(review.hasPtptn ? [{ key: "ptptn", head: "PTPTN", width: 44, align: "right" as const }] : []),
    ...(review.hasUnpaid ? [{ key: "unpaid", head: "Unpaid", width: 42, align: "right" as const }] : []),
    // A custom column is named by whoever keyed it, and those names are
    // sentences: "Salary Difference from 2024 and 2025". Cut to fourteen
    // characters that read "Salary Differ…", which tells a signer nothing
    // about what they are signing. So the head wraps in full instead, and the
    // column is widened to fit its longest WORD, which is what decides
    // whether the wrap is clean or breaks a word in half.
    ...customCols.map((c: RunReviewColumn) => ({
      key: `c:${colKey(c)}`,
      head: c.inGross ? `${c.label} (in gross)` : c.label,
      width: headWidth(c.label, 46),
      align: "right" as const,
    })),
    { key: "deductions", head: "Deductions", width: 52, align: "right" },
    { key: "net", head: "NET PAY", width: 56, align: "right" },
  ];
  const sum = natural.reduce((t, c) => t + c.width, 0);
  const scale = sum > USABLE ? USABLE / sum : 1;
  const cols: Col[] = natural.map(c => ({ ...c, width: c.width * scale }));

  const cell = (c: Col, value: string, extra?: Style) => (
    <Text key={c.key} style={[s.td, { width: c.width }, c.align === "right" ? s.right : {}, extra ?? {}]}>
      {value}
    </Text>
  );

  const valueOf = (r: typeof rows[number], key: string): string => {
    if (key === "no") return String(r.no);
    if (key === "name") return r.name;
    if (key === "empNo") return r.empNo || "—";
    if (key.startsWith("c:")) {
      const v = r.custom[key.slice(2)] ?? 0;
      return v === 0 ? "—" : n(v);
    }
    const v = (r as unknown as Record<string, number>)[key];
    return key === "gross" || key === "net" || key === "deductions" ? n(v) : nz(v);
  };

  const totalOf = (key: string): string => {
    if (key === "no") return "";
    if (key === "name") return `TOTAL — ${rows.length} employees`;
    if (key === "empNo") return "";
    if (key.startsWith("c:")) return n(totals.custom[key.slice(2)] ?? 0);
    return n((totals as unknown as Record<string, number>)[key] ?? 0);
  };

  const header = (
    <View style={s.tr} fixed>
      {cols.map(c => (
        <View key={c.key} style={[s.th, { width: c.width }]}>
          {headLines(c.head, c.width).map((line, i) => (
            <Text key={i} style={c.align === "right" ? s.right : undefined}>{line}</Text>
          ))}
        </View>
      ))}
    </View>
  );

  const standing = standingOf(review.status);
  const draft = !standing.finalized;

  return (
    <Document title={`Payroll Run — ${review.periodLabel}`} author={church}>
      <Page size="A4" orientation="landscape" style={s.page}>
        {/* Repeated on every page: a loose sheet from the middle of the pile
            has to say which run and which month it belongs to. */}
        <View style={s.headRow} fixed>
          <View>
            <Text style={s.h1}>{church}</Text>
            <Text style={s.h2}>PAYROLL RUN — {review.periodLabel.toUpperCase()}</Text>
            <Text style={s.meta}>
              {rows.length} employees · prepared {review.generatedAt.toLocaleString("en-MY", {
                day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })}
            </Text>
          </View>
          <Text style={[s.stamp, { color: draft ? "#b45309" : "#15803d",
                                   borderColor: draft ? "#b45309" : "#15803d" }]}>
            {standing.stamp}
          </Text>
        </View>

        {header}

        {rows.map((r, i) => (
          <View key={`${r.empNo}-${r.no}`} style={[s.tr, i % 2 === 1 ? s.zebra : {}]} wrap={false}>
            {cols.map(c => cell(c, valueOf(r, c.key),
              c.key === "net" ? s.bold
              // A row that does not add up is marked where it is read, not
              // only in the note underneath.
              : c.key === "name" && !r.reconciles ? { color: "#b91c1c" } : undefined))}
          </View>
        ))}

        <View style={s.totalRow} wrap={false}>
          {cols.map(c => (
            <Text key={c.key}
              style={[s.td, s.bold, { width: c.width }, c.align === "right" ? s.right : {}]}>
              {totalOf(c.key)}
            </Text>
          ))}
        </View>

        {review.problems.length > 0 && (
          <View style={s.flag} wrap={false}>
            <Text style={s.flagTitle}>
              {review.problems.length} row(s) do not add up — do not approve until these are explained
            </Text>
            {review.problems.slice(0, 8).map(p => (
              <Text key={p.name} style={{ marginTop: 1.5 }}>
                {/* The direction said in words. "−12.50 more" is a sentence
                    somebody has to stop and parse, on the one line of this
                    document that has to be understood at a glance. */}
                {p.name}: gross less deductions is {n(Math.abs(p.off))}{" "}
                {p.off > 0 ? "more" : "less"} than the net shown.
              </Text>
            ))}
          </View>
        )}

        {/* What the run costs, as against what is paid out. The difference is
            the employer's own contributions, which never reach a payslip.

            The cards and the signatures travel as one block. Left to break
            between them, a run whose rows ended high on the last page kept
            the cards and sent the signatures over alone, on to a sheet that
            held a column header, two rules and nothing else. */}
        <View wrap={false}>
          <View style={s.sumBox}>
          <View style={s.sumCard}>
            <Text style={s.sumLbl}>Gross wages</Text>
            <Text style={s.sumAmt}>RM {n(totals.gross)}</Text>
          </View>
          <View style={s.sumCard}>
            <Text style={s.sumLbl}>Deductions</Text>
            <Text style={s.sumAmt}>RM {n(totals.deductions)}</Text>
            <Text style={s.sumSub}>{deductionParts(review)}</Text>
          </View>
          <View style={s.sumCard}>
            <Text style={s.sumLbl}>Net pay to staff</Text>
            <Text style={s.sumAmt}>RM {n(totals.net)}</Text>
            <Text style={s.sumSub}>What leaves the bank</Text>
          </View>
          <View style={s.sumCard}>
            <Text style={s.sumLbl}>Employer contributions</Text>
            <Text style={s.sumAmt}>
              RM {n(totals.epfEr + totals.socsoEr + totals.eisEr)}
            </Text>
            <Text style={s.sumSub}>
              EPF {n(totals.epfEr)} · SOCSO {n(totals.socsoEr)} · EIS {n(totals.eisEr)}
            </Text>
          </View>
          <View style={s.sumCard}>
            <Text style={s.sumLbl}>Total cost to LCM</Text>
            <Text style={s.sumAmt}>RM {n(totals.totalLcm)}</Text>
            <Text style={s.sumSub}>{costParts(review)}</Text>
          </View>
        </View>

        {/* Two hands, not four. This sheet is the check itself — the point
            at which somebody who did not key the run satisfies themselves it
            is right. The approvals that release the money happen on the
            vouchers afterwards, and printing them here invited a signature
            against a draft.

            Checked by carries no role underneath. Whoever checks writes
            their own name and date, which is the whole value of the line:
            a hint naming the post in advance says who was expected to check
            rather than who did. */}
        <View style={s.signWrap}>
          <View style={s.signCol}>
            <View style={s.signLine} />
            <Text style={s.signRole}>Prepared by</Text>
            <Text style={s.signHint}>Finance · name, signature, date</Text>
          </View>
          <View style={s.signCol}>
            <View style={s.signLine} />
            <Text style={s.signRole}>Checked by</Text>
          </View>
        </View>
        </View>

        <View style={s.foot} fixed>
          <Text style={s.footNote}>{standing.note}</Text>
          <Text style={s.footPage}
                render={({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages}`} />
        </View>
      </Page>
    </Document>
  );
}
