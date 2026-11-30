-- The figures the PCB suggestion rests on.
--
-- lib/payroll/pcb-suggest.ts implements LHDN's computerised method and holds
-- no numbers at all, deliberately: a tax table typed into a payroll system
-- from memory is a liability dressed as a convenience. These are the tables it
-- reads, keyed by year and maintained the way payroll_statutory_rates is, with
-- a source against them and the name of whoever last touched them.
--
-- Where these figures came from:
--
--   The bands were read off an image in the guide Finance nominated
--   (talenox.com, "How Do I Calculate PCB/MTD? Part 2 of 3", an article dated
--   December 2025 and described as updated for 2026). They were transcribed
--   by eye from a PNG, shown back to Finance, and confirmed.
--
--   The four reliefs were given by Finance directly on 30 November 2026:
--   individual 9,000, spouse 4,000, child 2,000, child in full-time tertiary
--   education 8,000.
--
--   The EPF cap of 4,000 a year, the ten-ringgit floor and the rounding rule
--   are stated in the body of that same guide.
--
-- 2027 is seeded as a copy of 2026 and says so in its own note. LHDN publishes
-- the year's schedule and it may move; the suggestion will go on quoting the
-- carried-forward figures until somebody updates the row, which is why the row
-- carries the note rather than the migration carrying a comment nobody reads.
--
-- Nothing here is authoritative. The guide's own last step is to verify
-- against an LHDN-approved tool, and the suggestion is never applied on its
-- own — it sits below the standing figure, below what Finance keys, and below
-- what a finalised run withheld.

BEGIN;

CREATE TABLE IF NOT EXISTS payroll_pcb_bands (
  year         INT     NOT NULL,
  from_amount  NUMERIC NOT NULL,
  to_amount    NUMERIC,                 -- null on the open-ended top band
  m            NUMERIC NOT NULL,
  rate_pct     NUMERIC NOT NULL,
  b_cat_1_3    NUMERIC NOT NULL,
  b_cat_2      NUMERIC NOT NULL,
  PRIMARY KEY (year, from_amount)
);

COMMENT ON TABLE payroll_pcb_bands IS
  'LHDN MTD bands by year. M, R and B as the schedule states them; B differs '
  'for category 2 (married, spouse not working) because it carries the spouse '
  'rebate. Chargeable income below the lowest band attracts no PCB.';

CREATE TABLE IF NOT EXISTS payroll_pcb_reliefs (
  year               INT PRIMARY KEY,
  individual         NUMERIC NOT NULL,
  spouse             NUMERIC NOT NULL,
  per_child          NUMERIC NOT NULL,
  per_child_college  NUMERIC NOT NULL,
  epf_cap            NUMERIC NOT NULL,
  minimum_withheld   NUMERIC NOT NULL DEFAULT 10,
  source_url         TEXT,
  note               TEXT,
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by         TEXT
);

COMMENT ON TABLE payroll_pcb_reliefs IS
  'The deductions in P = gross − EPF − (D + S + QC), by year. Set by Finance; '
  'nothing derives them. A year with no row yields no suggestion.';

ALTER TABLE payroll_pcb_bands   ENABLE ROW LEVEL SECURITY;
ALTER TABLE payroll_pcb_reliefs ENABLE ROW LEVEL SECURITY;

-- Read like the statutory rates: anybody signed in who is not a guest. The
-- figures are published law, and somebody querying why their PCB reads as it
-- does should be able to see the table it came from.
DROP POLICY IF EXISTS ppb_read ON payroll_pcb_bands;
CREATE POLICY ppb_read ON payroll_pcb_bands
  FOR SELECT TO authenticated USING (NOT is_guest());
DROP POLICY IF EXISTS ppb_write ON payroll_pcb_bands;
CREATE POLICY ppb_write ON payroll_pcb_bands
  FOR ALL TO authenticated USING (can_manage_payroll()) WITH CHECK (can_manage_payroll());

DROP POLICY IF EXISTS ppr_read ON payroll_pcb_reliefs;
CREATE POLICY ppr_read ON payroll_pcb_reliefs
  FOR SELECT TO authenticated USING (NOT is_guest());
DROP POLICY IF EXISTS ppr_write ON payroll_pcb_reliefs;
CREATE POLICY ppr_write ON payroll_pcb_reliefs
  FOR ALL TO authenticated USING (can_manage_payroll()) WITH CHECK (can_manage_payroll());

GRANT SELECT, INSERT, UPDATE, DELETE ON payroll_pcb_bands   TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON payroll_pcb_reliefs TO authenticated;

-- ---------------------------------------------------------------------------
-- The bands, for 2026 and carried forward to 2027
-- ---------------------------------------------------------------------------
INSERT INTO payroll_pcb_bands (year, from_amount, to_amount, m, rate_pct, b_cat_1_3, b_cat_2)
SELECT y.year, b.from_amount, b.to_amount, b.m, b.rate_pct, b.b_cat_1_3, b.b_cat_2
  FROM (VALUES (2026), (2027)) AS y(year),
       (VALUES
          (5001,       20000,     5000,     1,    -400,   -800),
          (20001,      35000,     20000,    3,    -250,   -650),
          (35001,      50000,     35000,    8,     600,    600),
          (50001,      70000,     50000,    13,   1800,   1800),
          (70001,      100000,    70000,    21,   4400,   4400),
          (100001,     250000,    100000,   24,  10700,  10700),
          (250001,     400000,    250000,   24.5, 46700,  46700),
          (400001,     600000,    400000,   25,  83450,  83450),
          (600001,     1000000,   600000,   26, 133450, 133450),
          (1000001,    2000000,   1000000,  28, 237450, 237450),
          (2000001,    NULL,      2000000,  30, 517450, 517450)
       ) AS b(from_amount, to_amount, m, rate_pct, b_cat_1_3, b_cat_2)
ON CONFLICT (year, from_amount) DO NOTHING;

INSERT INTO payroll_pcb_reliefs
  (year, individual, spouse, per_child, per_child_college, epf_cap, minimum_withheld,
   source_url, note, updated_by)
VALUES
  (2026, 9000, 4000, 2000, 8000, 4000, 10,
   'https://www.talenox.com/blog/malaysia-tax-guide-how-do-i-calculate-pcb-mtd-part-2-of-3/',
   'Bands transcribed from the guide''s image and confirmed by Finance. Reliefs '
   || 'given by Finance 30 Nov 2026. Verify against an LHDN-approved calculator '
   || 'before relying on a figure.',
   'finance@lcm.org.my'),
  (2027, 9000, 4000, 2000, 8000, 4000, 10,
   'https://www.talenox.com/blog/malaysia-tax-guide-how-do-i-calculate-pcb-mtd-part-2-of-3/',
   'CARRIED FORWARD FROM 2026 and not confirmed against LHDN''s 2027 schedule. '
   || 'Update this row when the schedule is published; until then every 2027 '
   || 'suggestion rests on last year''s figures.',
   'finance@lcm.org.my')
ON CONFLICT (year) DO NOTHING;

COMMIT;
