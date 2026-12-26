// The to-do list, printed.
//
// Built from the model in lib/tasks-export.ts, which the Word document reads
// too. Nothing here decides what goes in; it decides what it looks like.
//
// Images are drawn on their own pages after the list, each under the task it
// belongs to, because a thumbnail inside a row is too small to be the reason
// anybody attached it. PDFs are not here at all: they are appended to the
// finished file with pdf-lib, which can carry their pages across intact.

import { Document, Page, Text, View, Image, StyleSheet } from "@react-pdf/renderer";
import {
  formatDate, prettySize, type ExportModel, type ExportTask,
} from "@/lib/tasks-export";

const B = "#2f5b9c", S800 = "#292524", S500 = "#78716c", S300 = "#d6d3d1", RED = "#b91c1c";

const s = StyleSheet.create({
  page: { fontFamily: "Helvetica", fontSize: 10, padding: 34, color: S800 },
  org: { fontSize: 7, color: S500, letterSpacing: 1.4, marginBottom: 3 },
  title: { fontSize: 19, fontFamily: "Helvetica-Bold", color: S800 },
  summary: { fontSize: 9, color: S500, marginTop: 3 },
  meta: { fontSize: 8, color: S500, marginTop: 1 },
  rule: { borderBottom: `1 solid ${S300}`, marginTop: 10, marginBottom: 10 },
  section: { fontSize: 8, fontFamily: "Helvetica-Bold", color: S500,
             letterSpacing: 1, textTransform: "uppercase", marginBottom: 6, marginTop: 4 },
  row: { flexDirection: "row", marginBottom: 7, paddingBottom: 6,
         borderBottom: `0.5 solid ${S300}` },
  box: { width: 11, height: 11, border: `1 solid ${S300}`, borderRadius: 2, marginRight: 8,
         marginTop: 1 },
  boxDone: { width: 11, height: 11, borderRadius: 2, marginRight: 8, marginTop: 1,
             backgroundColor: B, color: "#fff", fontSize: 8, textAlign: "center" },
  what: { flex: 1 },
  desc: { fontSize: 10.5, lineHeight: 1.3 },
  descDone: { fontSize: 10.5, lineHeight: 1.3, color: S500 },
  line: { fontSize: 8, color: S500, marginTop: 2 },
  late: { fontSize: 8, color: RED, fontFamily: "Helvetica-Bold", marginTop: 2 },
  fileLine: { fontSize: 8, color: S500, marginTop: 1.5 },
  // A whole page for each picture, captioned with the task it belongs to.
  plateCaption: { fontSize: 9, fontFamily: "Helvetica-Bold", marginBottom: 2 },
  plateMeta: { fontSize: 8, color: S500, marginBottom: 8 },
  plate: { width: "100%", height: 640, objectFit: "contain" },
  foot: { position: "absolute", bottom: 18, left: 34, right: 34, flexDirection: "row",
          justifyContent: "space-between", fontSize: 7.5, color: S500 },
});

/** An image already fetched as a data URL; drawn on its own page. */
export interface Plate { caption: string; name: string; dataUrl: string }

function Row({ t, overdueOn }: { t: ExportTask; overdueOn: Date }) {
  const due = t.due_date ? new Date(t.due_date + "T00:00:00") : null;
  const late = !t.done && !!due && !Number.isNaN(due.getTime()) && due < overdueOn;
  const bits = [
    t.assigned_to ? `For ${t.assigned_to}` : "",
    t.created_by ? `From ${t.created_by}` : "",
    `Raised ${formatDate(t.task_date)}`,
    t.done && t.done_by ? `Done by ${t.done_by}` : "",
  ].filter(Boolean);
  return (
    <View style={s.row} wrap={false}>
      {t.done ? <Text style={s.boxDone}>X</Text> : <View style={s.box} />}
      <View style={s.what}>
        <Text style={t.done ? s.descDone : s.desc}>{t.description}</Text>
        <Text style={s.line}>{bits.join("  ·  ")}</Text>
        {t.due_date && (
          <Text style={late ? s.late : s.line}>
            {late ? "Overdue — was due " : "Due "}{formatDate(t.due_date)}
          </Text>
        )}
        {t.attachments.map(a => (
          <Text key={a.path} style={s.fileLine}>
            • {a.file_name}{a.size_bytes ? `  (${prettySize(a.size_bytes)})` : ""}
          </Text>
        ))}
      </View>
    </View>
  );
}

export function TodoPDF({ model, plates }: { model: ExportModel; plates: Plate[] }) {
  const overdueOn = new Date(); overdueOn.setHours(0, 0, 0, 0);
  return (
    <Document title={`${model.title} — ${model.preparedFor}`}>
      <Page size="A4" style={s.page}>
        <Text style={s.org}>LUTHERAN CHURCH IN MALAYSIA</Text>
        <Text style={s.title}>{model.title}</Text>
        <Text style={s.summary}>{model.summary}</Text>
        <Text style={s.meta}>{model.preparedFor} · {model.preparedOn}</Text>
        <View style={s.rule} />

        {model.open.length > 0 && <Text style={s.section}>Outstanding</Text>}
        {model.open.map(t => <Row key={t.id} t={t} overdueOn={overdueOn} />)}

        {model.done.length > 0 && <Text style={s.section}>Done</Text>}
        {model.done.map(t => <Row key={t.id} t={t} overdueOn={overdueOn} />)}

        {model.open.length === 0 && model.done.length === 0 && (
          <Text style={s.line}>Nothing on the list.</Text>
        )}

        <View style={s.foot} fixed>
          <Text>{model.preparedFor} · {model.preparedOn}</Text>
          <Text render={({ pageNumber, totalPages }) => `${pageNumber} of ${totalPages}`} />
        </View>
      </Page>

      {plates.map((p, i) => (
        <Page key={`${p.name}-${i}`} size="A4" style={s.page}>
          <Text style={s.plateCaption}>{p.caption}</Text>
          <Text style={s.plateMeta}>{p.name}</Text>
          {/* react-pdf's Image is a PDF primitive, not an HTML img: there is
              no alt attribute to give it, and a PDF carries no alternative
              text for a reader. The caption above is what names the picture. */}
          {/* eslint-disable-next-line jsx-a11y/alt-text */}
          <Image style={s.plate} src={p.dataUrl} />
          <View style={s.foot} fixed>
            <Text>{model.preparedFor} · {model.preparedOn}</Text>
            <Text render={({ pageNumber, totalPages }) => `${pageNumber} of ${totalPages}`} />
          </View>
        </Page>
      ))}
    </Document>
  );
}
