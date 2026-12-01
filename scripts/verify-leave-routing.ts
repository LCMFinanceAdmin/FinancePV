// Who would actually sign each person's leave, today, in the real directory.
//
//   npm run verify:leave            everyone the pastoral rules could touch
//   npm run verify:leave -- --all   every account, office staff included
//
// WHY. "Will the routing be accurate?" is not a question the unit tests can
// answer. They prove the rules against a directory small enough to read; this
// runs THE SAME RULES — lib/leave-approvers.ts, imported, not reimplemented —
// against the 52 congregations, the districts and the accounts as they stand,
// and prints the chain each person would get.
//
// A gap is not a failure. A pastor with no congregation recorded still gets
// leave: it falls back to the Bishop, deliberately, because leave must not
// wait on a directory entry. What this is for is knowing HOW MANY fall back
// and WHICH, before somebody is told in a room that the chain works.
//
// TWO LIMITS, both worth holding on to:
//   · It reads through `supabase db query`, which bypasses RLS. It proves the
//     ROUTING, never that the applicant can see the form or press the button.
//     `npm run verify:access` is the one for that.
//   · serves_a_congregation() is granted to `authenticated` and not to the
//     role this runs as, so the SQL reproduces its body from migration 287.
//     If that function changes, this query must change with it.

import { execFileSync } from "node:child_process";
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { leaveRouting, gapReason, type LeaveRouting } from "../lib/leave-approvers.ts";

const here = dirname(fileURLToPath(import.meta.url));
const ALL = process.argv.includes("--all");

type Row = Record<string, unknown>;
const norm = (v: unknown) => String(v ?? "").trim().toLowerCase();

interface Payload {
  user_roles: Row[];
  congregations: Row[];
  districts: Row[];
  leave_approver_assignments: Row[];
  postings: { email: string; serves: boolean | null }[];
  people: Row[];
}

function fetchDirectory(): Payload {
  const out = execFileSync(
    process.platform === "win32" ? "npx.cmd" : "npx",
    ["--yes", "supabase", "db", "query", "--remote", "--read-only",
     "-f", join(here, "leave-directory.sql")],
    // shell: true because npx is a .cmd on Windows and cannot be spawned directly.
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"], shell: true },
  );
  const m = out.match(/"rows":\s*(\[[\s\S]*\])\s*,\s*"warning"/);
  if (!m) { console.error(out.slice(-1200)); throw new Error("the directory did not come back"); }
  return JSON.parse(m[1])[0].payload as Payload;
}

/**
 * The same shim the routing tests use, over the real tables.
 *
 * It exists so `leaveRouting` can be called unchanged. Anything it cannot
 * answer is a query the rules make that this does not model, and would show
 * up as a wrong chain rather than an error — so it mirrors the test's shim
 * exactly, and the tests are what prove the shim.
 */
function directory(tables: Record<string, Row[]>, postings: Payload["postings"]) {
  const from = (table: string) => {
    const eqs: Record<string, unknown> = {};
    const rows = () => (tables[table] ?? []).filter(r =>
      Object.entries(eqs).every(([c, v]) => norm(r[c]) === norm(v)));
    const q = {
      select: () => q,
      order: () => q,
      eq: (c: string, v: unknown) => { eqs[c] = v; return q; },
      maybeSingle: async () => ({ data: rows()[0] ?? null }),
      single: async () => ({ data: rows()[0] ?? null }),
      then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) =>
        Promise.resolve({ data: rows() }).then(res, rej),
    };
    return q;
  };
  const rpc = async (name: string, args: Record<string, unknown>) => {
    if (name !== "serves_a_congregation") return { data: null };
    const row = postings.find(p => norm(p.email) === norm(args.p_email));
    return { data: row ? row.serves : null };
  };
  return { from, rpc } as unknown as Parameters<typeof leaveRouting>[0];
}

const d = fetchDirectory();
const db = directory({
  user_roles: d.user_roles,
  congregations: d.congregations,
  districts: d.districts,
  leave_approver_assignments: d.leave_approver_assignments,
}, d.postings);

const congById = new Map(d.congregations.map(c => [String(c.id), c]));
const servesOf = new Map(d.postings.map(p => [norm(p.email), p.serves]));

/**
 * Anyone the congregational rules could pick up, plus Deans and the Bishop.
 *
 * "serves" first, is_pastor second \u2014 the same order the rules themselves use.
 * Asking is_pastor alone left the seven parish workers out of this report
 * entirely, which is to say it left out exactly the people the rule had just
 * been changed for: a verifier that asks the old question cannot see the new
 * answer.
 */
const deanEmails = new Set(d.districts.map(x => norm(x.dean_email)));
const servesByEmail = new Map(d.postings.map(x => [norm(x.email), x.serves]));
const pastoral = d.user_roles.filter(u =>
  servesByEmail.get(norm(u.email)) === true
  || u.is_pastor === true
  || deanEmails.has(norm(u.email))
  || norm(u.role) === "bishop");
const subjects = ALL ? d.user_roles : pastoral;

interface Line { who: string; email: string; where: string; chain: string; r: LeaveRouting }
const lines: Line[] = [];
for (const u of subjects) {
  const email = String(u.email);
  const r = await leaveRouting(db, email);
  const cong = u.congregation_id ? congById.get(String(u.congregation_id)) : null;
  lines.push({
    who: String(u.full_name || email),
    email,
    where: cong ? String(cong.name) : (servesOf.get(norm(email)) === false ? "office" : "—"),
    chain: r.notifyOnly
      ? "GRANTED ON SUBMISSION (Bishop)"
      : r.approvers.map(a => `${a.step ?? "-"}. ${a.name} (${a.position ?? a.reason})`).join("  →  ")
        || "NOBODY",
    r,
  });
}

const pad = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s.padEnd(n));
const bar = (n = 100) => "─".repeat(n);

console.log(`\n${d.user_roles.length} accounts · ${d.congregations.length} congregations · `
  + `${d.districts.length} districts · ${d.leave_approver_assignments.length} explicit assignments`);
console.log(`Showing ${lines.length} ${ALL ? "accounts" : "pastors, Deans and the Bishop"}\n`);

console.log(bar());
for (const l of lines) {
  console.log(`${pad(l.who, 26)} ${pad(l.where, 22)} ${l.chain}`);
  if (l.r.gap) console.log(`${" ".repeat(26)} ⚠ ${gapReason(l.r.gap)}`);
  for (const i of l.r.inform) console.log(`${" ".repeat(26)} ℹ told: ${i.name} — ${i.reason}`);
}
console.log(bar());

// ── What it comes to ────────────────────────────────────────────────────────
const withGap = lines.filter(l => l.r.gap);
const stranded = lines.filter(l => !l.r.notifyOnly && l.r.approvers.length === 0);
const oneStep = lines.filter(l => !l.r.notifyOnly && l.r.approvers.length === 1 && !l.r.gap);
const full = lines.filter(l => l.r.approvers.length >= 2);

console.log(`\nEveryone can file: ${stranded.length === 0 ? "yes" : `NO — ${stranded.length} with nobody to sign`}`);
if (stranded.length) for (const s of stranded) console.log(`   ✗ ${s.who} <${s.email}>`);
console.log(`   two or more signatures:     ${full.length}`);
console.log(`   one signature:              ${oneStep.length}`);
console.log(`   granted on submission:      ${lines.filter(l => l.r.notifyOnly).length}`);
console.log(`Falls back to the Bishop:      ${withGap.length}`);
for (const g of withGap) console.log(`   · ${pad(g.who, 24)} ${g.r.gap}`);

// ── Can they file at all? ───────────────────────────────────────────────
// A different failure from a bad chain, and the one nobody notices until the
// day: no account, no form, no application.
//
// Matched on BOTH email and name, because a directory row and an account can
// be the same person under two addresses — the first pass of this reported
// somebody as having no account while printing his chain four lines above.
const byEmail = new Set(d.user_roles.map(u => norm(u.email)));
const byName = new Set(d.user_roles.map(u => norm(u.full_name)));
const hasAccount = (p: Row) => {
  const e = norm(p.email);
  return (!!e && byEmail.has(e)) || byName.has(norm(p.name));
};
const noAccount = d.people.filter(p => !hasAccount(p));
const noEmailEither = noAccount.filter(p => !norm(p.email));

console.log(`\n${bar()}`);
console.log("CAN THEY FILE AT ALL");
console.log(`${d.people.length} ordained or congregation-posted people in the directory`);
console.log(`   hold an account, so can file:  ${d.people.length - noAccount.length}`);
console.log(`   hold NO account, so cannot:    ${noAccount.length}`
  + (noEmailEither.length ? `  (${noEmailEither.length} with no email on record either)` : ""));
for (const p of noAccount) {
  console.log(`      · ${pad(String(p.name), 30)} ${pad(String(p.posting ?? "-"), 13)}`
    + `${String(p.ministry_status ?? "")}${norm(p.email) ? "" : "   no email"}`);
}

// ── What the chains lean on ──────────────────────────────────────────
// Every rung the rules climb is a column somebody has to have filled in. A
// chain is only as accurate as these, and a rung nobody fills is skipped
// silently by design.
const withHead = d.congregations.filter(c => norm(c.head_pastor_email));
const headIsAnAccount = withHead.filter(c => byEmail.has(norm(c.head_pastor_email)));
const withDistrict = d.congregations.filter(c => c.district_id);
const withCouncil = d.congregations.filter(c => norm(c.council_president_email));
const deansSet = d.districts.filter(x => norm(x.dean_email));
const deanIsAnAccount = deansSet.filter(x => byEmail.has(norm(x.dean_email)));

console.log(`\n${bar()}`);
console.log("WHAT THE CHAINS LEAN ON");
console.log(`Congregations: ${d.congregations.length}`);
console.log(`   Pastor in Charge recorded:    ${withHead.length}`
  + `   (${headIsAnAccount.length} of those hold an account and could sign)`);
console.log(`   in a district, so can reach a Dean: ${withDistrict.length}`);
console.log(`   Council Chairman/Rep to tell: ${withCouncil.length}`);
console.log(`Districts: ${d.districts.length}`);
console.log(`   Dean recorded:                ${deansSet.length}`
  + `   (${deanIsAnAccount.length} hold an account)`);
const noDistrict = d.congregations.filter(c => !c.district_id);
if (noDistrict.length) {
  console.log(`\n   In no district, so their pastors can never reach a Dean:`);
  for (const c of noDistrict) console.log(`      · ${String(c.name)}`);
}


// ── And when they do get accounts ────────────────────────────────────
//
// "Will the routing be accurate?" is mostly a question about applications
// nobody can file yet. So each directory person without an account is given
// one on paper — is_pastor, and the congregation their people record already
// names — and the real rules are run against it.
//
// This is the chain they WOULD get. It is worth more than the eleven real
// ones, because it is where the mistakes are still cheap to fix.
const projected = noAccount.map(person => {
  const email = norm(person.email) || `${norm(person.name).replace(/[^a-z]+/g, ".")}@projected`;
  const synthetic: Row = {
    email, full_name: person.name, role: "STAFF",
    is_pastor: true, congregation_id: person.congregation_id ?? null,
    reports_to: "GM_AND_BISHOP",
  };
  const db2 = directory({
    user_roles: [...d.user_roles, synthetic],
    congregations: d.congregations,
    districts: d.districts,
    leave_approver_assignments: d.leave_approver_assignments,
  }, [...d.postings, { email, serves: person.posting === "HQ" ? false : true }]);
  return { person, email, run: leaveRouting(db2, email) };
});

const settled = await Promise.all(projected.map(async x => ({ ...x, r: await x.run })));
const projGap = settled.filter(x => x.r.gap);
const projTwo = settled.filter(x => x.r.approvers.length >= 2);
const projOne = settled.filter(x => x.r.approvers.length === 1 && !x.r.gap);

console.log(`\n${bar()}`);
console.log("IF EVERY ONE OF THEM HAD AN ACCOUNT TOMORROW");
console.log(`Their people record names the congregation, so the chain can be worked out now.`);
console.log(`   two signatures (Pastor in Charge, then Dean): ${projTwo.length}`);
console.log(`   one signature:                                ${projOne.length}`);
console.log(`   would fall back to the Bishop:                ${projGap.length}`);
for (const g of projGap) {
  console.log(`      · ${pad(String(g.person.name), 30)} ${g.r.gap}`);
}

// ── Can the people a chain names actually sign it? ──────────────────────
//
// A chain can be correct by the rules and still go nowhere. congregations
// .head_pastor_email is a column somebody typed; it does not mean that person
// has an account, and an approver without one cannot open the application.
//
// It shows up first as cosmetics: nameFor() falls back to the raw address, so
// the form reads "pending karloong.kuang@lcm.org.my" rather than a name. That
// is the symptom. The fault is that the application stops there.
const canSign = (a: { email: string }) => byEmail.has(norm(a.email));
const blocked = settled
  .map(x => ({ x, dead: x.r.approvers.filter(a => !canSign(a)) }))
  .filter(y => y.dead.length > 0);
const deadApprovers = new Map<string, number>();
for (const b of blocked) {
  for (const a of b.dead) deadApprovers.set(a.email, (deadApprovers.get(a.email) ?? 0) + 1);
}

console.log(`\n   Of those, chains naming an approver who has NO account: ${blocked.length}`);
if (blocked.length) {
  console.log(`   They would be routed to somebody who cannot open the application.`);
  console.log(`   ${deadApprovers.size} such approvers, most-named first:`);
  for (const [email, n] of [...deadApprovers].sort((a, b2) => b2[1] - a[1]).slice(0, 12)) {
    const named = d.people.find(q => norm(q.email) === norm(email));
    console.log(`      · ${pad(String(named?.name ?? email), 30)} ${String(n).padStart(2)} application(s)`);
  }
}
// The same question of the eleven who can file today.
const blockedNow = lines.filter(l => l.r.approvers.some(a => !canSign(a)));
console.log(`\n   And of the ${lines.length} who can file today: `
  + `${blockedNow.length === 0 ? "every approver named holds an account" : `${blockedNow.length} name an approver with none`}`);
for (const b of blockedNow) {
  console.log(`      · ${pad(b.who, 26)} ${b.r.approvers.filter(a => !canSign(a)).map(a => a.email).join(", ")}`);
}


// The blocking approvers as data, not as a number on a screen.
//
// Anything that acts on this list — a migration creating their accounts, say
// — should be generated from the same computation that found them, not from
// somebody reading the console and retyping names.
const blockingList = [...deadApprovers.entries()]
  .map(([email, count]) => {
    const named = d.people.find(q => norm(q.email) === norm(email));
    return {
      email,
      name: named?.name ?? null,
      congregation_id: named?.congregation_id ?? null,
      posting: named?.posting ?? null,
      ministry_status: named?.ministry_status ?? null,
      blocks: count,
      leads: d.congregations
        .filter(c => norm(c.head_pastor_email) === norm(email))
        .map(c => String(c.name)),
    };
  })
  .sort((a, b2) => b2.blocks - a.blocks || String(a.name).localeCompare(String(b2.name)));


// A worked example, so the shape of it is on the page rather than a count.
const example = settled.find(x => x.r.approvers.length >= 2) ?? settled[0];
if (example) {
  console.log(`\n   For instance, ${String(example.person.name)}:`);
  console.log(`      ${example.r.approvers.map((a, n) => `${n + 1}. ${a.name} (${a.position})`).join("  →  ")}`);
  for (const inf of example.r.inform) console.log(`      told: ${inf.name} — ${inf.reason}`);
}


const dir = process.env.OUT_DIR
  ?? join(process.env.USERPROFILE ?? process.env.HOME ?? ".", "Downloads");
mkdirSync(dir, { recursive: true });
const csv = ["Name,Email,Congregation,Step 1,Step 2,Gap,Told"]
  .concat(lines.map(l => {
    const a = l.r.approvers;
    const cell = (s: string) => `"${s.replace(/"/g, '""')}"`;
    return [cell(l.who), cell(l.email), cell(l.where),
      cell(a[0] ? `${a[0].name} (${a[0].position ?? ""})` : l.r.notifyOnly ? "granted on submission" : ""),
      cell(a[1] ? `${a[1].name} (${a[1].position ?? ""})` : ""),
      cell(l.r.gap ?? ""), cell(l.r.inform.map(i => i.name).join("; "))].join(",");
  })).join("\r\n");
const out = join(dir, "leave-routing.csv");
writeFileSync(out, "﻿" + csv, "utf8");
console.log(`\n${out}\n`);
const blockingOut = join(dir, "leave-routing-blocking.json");
writeFileSync(blockingOut, JSON.stringify(blockingList, null, 2), "utf8");
console.log(`${blockingOut}`);

