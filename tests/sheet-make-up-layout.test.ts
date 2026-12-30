import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const PDF = readFileSync("components/payroll/yearly-sheet-pdf.tsx", "utf8");

/**
 * The make-up block, as the reader meets it.
 *
 * It is a label, a figure, and a note on where the figure came from. On a
 * landscape sheet the box it sits in is 455pt wide, so a label flexed to fill
 * it put three hundred points of blank paper between "Experience" and the
 * 300.00 it names -- which is readable one row at a time and guesswork three
 * rows down. These check the two things that fixed it, because both are the
 * kind of thing a later edit undoes without noticing.
 */

test("the make-up rows are bound to their own column, not the box's width", () => {
  // Not a style a row carries: a width on the wrapper, so the label, the
  // figure and the note divide a column narrow enough to read across.
  const m = PDF.match(/mkRows:\s*\{\s*width:\s*(\d+)\s*\}/);
  assert.ok(m, "mkRows should set a width -- without one the rows flex to the box");
  const width = Number(m![1]);
  assert.ok(width > 200 && width < 330,
    `mkRows is ${width}pt: wide enough and the gap comes back, narrow enough and labels wrap`);

  // And it is actually wrapped around both blocks that use these rows, not
  // declared and left unused.
  assert.equal((PDF.match(/style=\{s\.mkRows\}/g) ?? []).length, 2,
    "the make-up and the deductions beside it should both sit in the column");
});

test("every make-up row carries a rule, and the lines that add up carry a heavier one", () => {
  assert.match(PDF, /mkRow:\s*\{[^}]*borderBottom:/s,
    "each row should draw a hairline under it -- that is what carries the eye across");
  assert.match(PDF, /mkTotal:\s*\{[^}]*borderBottom:/s,
    "a total should close under a rule of its own");
  // A rule above a total, under a row that already draws one, reads as a
  // double line nobody asked for.
  assert.doesNotMatch(PDF, /mkTotal:\s*\{[^}]*borderTop:/s,
    "mkTotal should not also draw above it");
});

test("the qualification's name is a caption, never part of the row's label", () => {
  // "Doctor of Ministry / Doctor of Missiology" is longer than the label
  // column. Concatenated into the label it wrapped to a second line and put
  // the figure on a third, so the rung read as belonging to nothing. A name
  // has no length a column can rely on.
  assert.doesNotMatch(PDF, /Qualification\$\{qualificationLabel/,
    "the qualification name must not be concatenated into the row label");
  assert.match(PDF, /\{qualificationLabel && \(\s*<Text style=\{s\.mkNote\}>/,
    "it should print under the row it annotates");
  assert.match(PDF, /mkNote:\s*\{/, "and mkNote should exist to print it with");
});
