-- The PCB bands were an out-of-date tax schedule.
--
-- Migration 289 seeded them from an image in a vendor guide, transcribed by
-- eye. The first two rows were right. Every row from RM35,001 up was the
-- schedule in force before Year of Assessment 2023 -- the rates Malaysia cut
-- in Budget 2023 and has not used since:
--
--      band                this table said   LHDN charges
--      35,001 to 50,000           8%              6%
--      50,001 to 70,000          13%             11%
--      70,001 to 100,000         21%             19%
--      100,001 up                24% / 24.5%     25%, in one band to 400,000
--
-- with the cumulative figure B wrong to match. Both sets are internally
-- coherent, which is why nothing looked odd: B really was the cumulative tax
-- at each threshold -- under rates that stopped applying three years ago.
--
-- The effect was to overstate what every employee owes. Checked against three
-- independent sources (a payroll vendor reproducing LHDN's computerised
-- specification, a tax guide published after Budget 2027, and an investment
-- platform's YA 2027 guide), all giving the same figures, and then checked
-- arithmetically: B at each threshold equals the tax accumulated below it,
-- with the RM400 individual rebate (RM800 where a spouse is claimed) applied
-- only while chargeable income stays at or below RM35,000. Every row ties.
--
-- BUDGET 2027 IS NOT IN HERE, DELIBERATELY. Tabled 9 October 2026, it raises
-- the individual relief from RM9,000 to RM12,000 and cuts 70,001-100,000 from
-- 19% to 18% and 100,001-150,000 from 25% to 24%. It is a proposal until the
-- Finance Bill passes, and PCB follows LHDN's own specification for the year,
-- which for 2027 has not been published. Applying an announcement before the
-- specification exists would under-deduct against the rules actually in force
-- -- the expensive direction. The 2027 note below says what to watch for.

BEGIN;

-- The boundaries move, not just the rates: 100,001-250,000 and 250,001-400,000
-- become one band, and 1,000,001-2,000,000 ceases to exist. So the year is
-- cleared rather than updated row by row.
DELETE FROM payroll_pcb_bands WHERE year IN (2026, 2027);

INSERT INTO payroll_pcb_bands (year, from_amount, to_amount, m, rate_pct, b_cat_1_3, b_cat_2)
SELECT y.year, b.from_amount, b.to_amount, b.m, b.rate_pct, b.b_cat_1_3, b.b_cat_2
  FROM (VALUES (2026), (2027)) AS y(year),
       (VALUES
          (5001,     20000,     5000,     1,    -400,    -800),
          (20001,    35000,     20000,    3,    -250,    -650),
          (35001,    50000,     35000,    6,     600,     600),
          (50001,    70000,     50000,    11,   1500,    1500),
          (70001,    100000,    70000,    19,   3700,    3700),
          (100001,   400000,    100000,   25,   9400,    9400),
          (400001,   600000,    400000,   26,  84400,   84400),
          (600001,   2000000,   600000,   28, 136400,  136400),
          (2000001,  NULL,      2000000,  30, 528400,  528400)
       ) AS b(from_amount, to_amount, m, rate_pct, b_cat_1_3, b_cat_2);

-- Say where the figures came from and what is still outstanding.
UPDATE payroll_pcb_reliefs
   SET source_url = 'https://dataon.com/en-my/blog/mtd-pcb-guide/',
       note = 'Bands corrected by migration 299 to the schedule in force. The '
           || 'reliefs below are unchanged and remain as Finance gave them on '
           || '30 Nov 2026. Verify a figure against an LHDN-approved calculator '
           || 'before relying on it.',
       updated_at = NOW(),
       updated_by = 'migration 299'
 WHERE year = 2026;

UPDATE payroll_pcb_reliefs
   SET source_url = 'https://dataon.com/en-my/blog/mtd-pcb-guide/',
       note = 'Bands corrected by migration 299 to the schedule in force, which '
           || 'is the 2026 one: LHDN has not published a 2027 PCB specification. '
           || 'WATCH FOR IT around December. Budget 2027, tabled 9 Oct 2026, '
           || 'proposes raising the individual relief from 9,000 to 12,000 and '
           || 'cutting 70,001-100,000 to 18% and 100,001-150,000 to 24%. It is '
           || 'not law and must not be applied to payroll until LHDN issues the '
           || 'specification. When it does, both this row and the 2027 bands '
           || 'need revising together.',
       updated_at = NOW(),
       updated_by = 'migration 299'
 WHERE year = 2027;

-- Refuse to leave a half-corrected table behind.
DO $$
DECLARE v_2026 INT; v_2027 INT; v_bad INT;
BEGIN
  SELECT COUNT(*) INTO v_2026 FROM payroll_pcb_bands WHERE year = 2026;
  SELECT COUNT(*) INTO v_2027 FROM payroll_pcb_bands WHERE year = 2027;
  SELECT COUNT(*) INTO v_bad  FROM payroll_pcb_bands
   WHERE year IN (2026, 2027) AND rate_pct IN (8, 13, 21, 24, 24.5);
  IF v_2026 <> 9 OR v_2027 <> 9 THEN
    RAISE EXCEPTION 'Expected 9 bands a year, found % and %.', v_2026, v_2027;
  END IF;
  IF v_bad > 0 THEN
    RAISE EXCEPTION '% rows still carry a pre-2023 rate.', v_bad;
  END IF;
  RAISE NOTICE 'PCB bands corrected: 9 rows for 2026 and 9 for 2027.';
END $$;

COMMIT;
