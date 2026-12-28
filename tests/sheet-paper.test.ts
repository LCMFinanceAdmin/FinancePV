import test from "node:test";
import assert from "node:assert/strict";
import { PAPER, PRINTABLE, MARGIN_PX, paperStyle, sheetStyle } from "@/lib/payroll/sheet-paper";
import { FIT, SCREEN_ZOOM } from "@/lib/payroll/sheet-zoom";

test("the paper is A4 landscape at 96 to the inch", () => {
  // 297mm by 210mm. The margins are the @page rule's 10mm, and the printable
  // area is what is left of the sheet after them.
  assert.ok(Math.abs(PAPER.width - 1122.5) < 0.5);
  assert.ok(Math.abs(PAPER.height - 793.7) < 0.5);
  assert.ok(Math.abs(PRINTABLE.width + MARGIN_PX * 2 - PAPER.width) < 1e-9);
});

test("the sheet fills the paper it is drawn on, at any viewing size", () => {
  // The statement sits inside the paper's padding, so what it is given has
  // to be exactly what is left: a drawn page with the sheet overhanging it,
  // or short of it, is a page nobody can judge a print by.
  for (const zoom of [SCREEN_ZOOM, FIT, 2]) {
    for (const fitScale of [0.42, 0.57, 1]) {
      const paper = paperStyle(zoom);
      const sheet = sheetStyle(fitScale, zoom);
      const inner = Number(paper.width) - Number(paper.padding) * 2;
      // `zoom` scales the laid-out width to what is actually seen.
      const drawn = Number(sheet.width) * Number(sheet.zoom);
      assert.ok(Math.abs(drawn - inner) < 1e-9,
        `fit ${fitScale} at zoom ${zoom}: ${drawn} drawn into ${inner}`);
    }
  }
});

test("the viewing size changes nothing about the layout that prints", () => {
  // The sheet is laid out at the page width its fit implies and then shrunk.
  // Were the viewing size to narrow the layout instead, columns would fall
  // somewhere else on screen than on paper and the preview would be a lie.
  const printed = sheetStyle(0.57, FIT);
  const onScreen = sheetStyle(0.57, SCREEN_ZOOM);
  assert.equal(onScreen.width, printed.width);
  assert.equal(Number(onScreen.zoom), Number(printed.zoom) * SCREEN_ZOOM);
});

test("a statement is drawn a fifth narrower than it prints", () => {
  assert.equal(Number(paperStyle(SCREEN_ZOOM).width), PAPER.width * 0.8);
});
