"use client";
import { useState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { bankOptionGroups } from "@/lib/banks";
import { formatCurrency, getLOATier } from "@/lib/utils";
import {
  Plus, Trash2, Info, ChevronDown, PenLine, Upload, CheckCircle,
  X as XIcon, Car, Camera, Paperclip, FileText as FileIcon, ScreenShare, Images, Link2, RefreshCw,
  Wallet,
} from "lucide-react";
import { loadBudgetProjects } from "@/lib/budget-utils";
import { SignaturePad } from "@/components/ui/signature-pad";
import { worksheetPrintHtml } from "@/components/worksheets/worksheet-html";
import { svgToPngDataUri } from "@/components/pv/pv-pdf-download";
import { uploadHtmlDoc } from "@/lib/upload-html";
import { awaitsGm, awaitingGmReason } from "@/lib/gm-claim-gate";
import type { PVLineItem, WorkerWorksheet } from "@/lib/types";
import {
  entitlementTotals, untypedTotal, untypedProblem, predominantCode, describeLine,
} from "@/lib/claims/entitlement-lines";

// ── Ministry list ───────────────────────────────────────────────────────
const MINISTRIES = [
  "Mission", "Social Concern", "Education", "Stewardship", "Orang Asli",
  "Property", "Head Quarters (HQ)", "Reconcile", "Trustees",
  "Sisters and Women Fellowship (SWF)", "Young Adults & Youth (YAY)",
  "Luther Study Centre",
];

const HQ_MINISTRY = "Head Quarters (HQ)";

const sameMinistry = (a: string, b: string) =>
  (a ?? "").trim().toLowerCase() === (b ?? "").trim().toLowerCase();

/**
 * The ministry to pre-fill for somebody who holds a portfolio — an EXCO member
 * raising a claim is almost always raising it for their own committee, so the
 * picker should already say so.
 *
 * Only returns a name this form can actually offer. A portfolio whose spelling
 * the register and the pickers disagree on (SWF today) would otherwise set the
 * select to a value with no matching <option>, which renders blank and looks
 * like the default silently failed. Better to leave it unset and let them pick.
 */
function homeMinistry(ministries: string[] | null): string {
  for (const m of ministries ?? []) {
    const known = MINISTRIES.find(x => sameMinistry(x, m));
    if (known) return known;
  }
  return "";
}

const WORKSHEET_TYPE_LABEL = {
  PA_PERSONNEL: "PA Personnel",
  BUILDING_CARE_TAKER: "Building Care Taker",
  RELA_PERSONNEL: "RELA Personnel",
};

const PAYMENT_METHODS = ["Online Transfer", "Cheque", "Cash", "JomPay", "Auto Debit"];

const MILEAGE_RATE = 0.70;
const LCM_LOCATIONS = [
  "Cameron Highlands", "Ipoh", "Kuala Lumpur", "Luther Centre", "Lumut", "Penang",
  "Sitiawan", "Taiping", "Tapah", "Teluk Intan", "Tanjung Malim",
];
const TRAVEL_TYPES = [
  { value: "petrol",  label: "Petrol" },
  { value: "train",   label: "Train Ticket" },
  { value: "grab",    label: "Grab / e-hailing" },
  { value: "airfare", label: "Airfare" },
  { value: "mileage", label: "Mileage (RM0.70/km)" },
  { value: "other",   label: "Other" },
] as const;
type TravelType = typeof TRAVEL_TYPES[number]["value"];
interface TravelItem {
  date: string; travel_type: TravelType | ""; description: string;
  from: string; to: string; km: number; amount: number;
}
const EMPTY_TRAVEL_ITEM: TravelItem = { date: "", travel_type: "", description: "", from: "", to: "", km: 0, amount: 0 };

interface AttachmentFile { file: File; previewUrl: string; sourceUrl?: string; name?: string; }

function isImageAtt(att: AttachmentFile, url: string | undefined) {
  return att.file.type.startsWith("image/") || /\.(jpg|jpeg|png|webp|gif|heic)$/i.test(url || att.file.name);
}
function isHtmlAtt(att: AttachmentFile, url: string | undefined) {
  return att.file.type === "text/html" || /\.html?(\?|$)/i.test(url || att.file.name);
}

function formatFileSize(b: number) {
  if (b < 1024) return `${b} B`;
  if (b < 1048576) return `${(b / 1024).toFixed(1)} KB`;
  return `${(b / 1048576).toFixed(1)} MB`;
}

interface FormData {
  applicant_name: string; applicant_email: string; dept: string; pvDate: string;
  payee_name: string; payment_method: string; payee_bank_name: string;
  payee_bank_acct: string; cheque_no: string; biller_code: string; ref_no: string; ref_no_2: string;
  ministry: string; project: string; purpose: string;
  /**
   * Which personal entitlement this claim draws on — dental, books, moving.
   * Empty for the ordinary case, a payment to a supplier out of a ministry
   * budget, which is not an entitlement at all.
   */
  claim_category: string;
  line_items: PVLineItem[];
  sig_applicant_name: string; sig_applicant_confirm: boolean;
  // An earlier voucher this one follows from — a correction, a top-up, a
  // reversal. Optional, and carried onto the printed PV so approvers and the
  // audit file can see why a second payment exists.
  reference_pv_no: string; reference_note: string;
}

const EMPTY_FORM: FormData = {
  applicant_name: "", applicant_email: "", dept: "",
  pvDate: new Date().toISOString().slice(0, 10),
  payee_name: "", payment_method: "Online Transfer",
  payee_bank_name: "", payee_bank_acct: "",
  cheque_no: "", biller_code: "", ref_no: "", ref_no_2: "",
  ministry: "", project: "", purpose: "", claim_category: "",
  line_items: [{ description: "", amount: 0, date: "" }],
  sig_applicant_name: "", sig_applicant_confirm: false,
  reference_pv_no: "", reference_note: "",
};

/**
 * What the chosen entitlement allows, and whether this claim fits inside it.
 *
 * Warns rather than blocks. The Terms and Conditions have exceptions, the
 * approvers can see the same figures, and a form that refuses the claim only
 * moves the conversation off the record.
 */
function ClaimEntitlementNote(
  { ent, amount, label }: { ent: ClaimEntitlement | null; amount: number; label?: boolean },
) {
  if (!ent) return null;

  const rm = (n: number) => `RM${n.toFixed(2)}`;
  const parts: string[] = [];
  if (ent.percent_covered < 100) parts.push(`${ent.percent_covered}% of the bill`);
  if (ent.unit_rate) parts.push(`${rm(ent.unit_rate)} per ${ent.unit_label ?? "unit"}`);

  const yearly = ent.basis === "YEARLY" && ent.cap_amount != null;
  const over = yearly && ent.remaining != null && amount > ent.remaining;
  const perEventOver = ent.basis === "PER_EVENT" && ent.cap_amount != null && amount > ent.cap_amount;

  return (
    <div className={`mt-1.5 rounded-lg border px-3 py-2 text-[11px] leading-relaxed ${
      over || perEventOver
        ? "border-amber-300 bg-amber-50 text-amber-800"
        : "border-[#dce9fb] bg-[#f5f9ff] text-stone-600"}`}>
      {/* Named only when there is more than one note, because then nothing
          else on the screen says which allowance this one is about. */}
      {label && <div className="font-bold text-stone-700">{ent.name} · {rm(amount)}</div>}
      {yearly && (
        <>
          <strong>{rm(ent.remaining ?? 0)}</strong> left of {rm(ent.cap_amount ?? 0)} this year
          {ent.used ? <> · {rm(ent.used)} already claimed</> : null}
        </>
      )}
      {ent.basis === "PER_EVENT" && (
        <>Up to <strong>{rm(ent.cap_amount ?? 0)}</strong> per occasion</>
      )}
      {ent.basis === "UNLIMITED" && (
        <>No yearly ceiling{parts.length ? <> — {parts.join(", ")}</> : null}</>
      )}
      {ent.basis !== "UNLIMITED" && parts.length > 0 && <> · {parts.join(", ")}</>}
      {(over || perEventOver) && (
        <div className="mt-1 font-semibold">
          This claim of {rm(amount)} is above that. You can still submit it — your approvers
          will see the same figures.
        </div>
      )}
      {ent.note && <div className="mt-1 text-stone-400">{ent.note}{ent.source ? ` (${ent.source})` : ""}</div>}
    </div>
  );
}

/**
 * One note per allowance this claim draws on, plus a word about any money
 * that has not been told which allowance it comes off.
 *
 * A single note against the claim total was right while a claim could only
 * draw on one entitlement. Against a mixed claim it checked the whole amount
 * against one cap: the dental allowance would read as overspent because of a
 * book, and the book allowance as untouched.
 */
function ClaimEntitlementNotes(
  { lines, entitlements }: { lines: PVLineItem[]; entitlements: ClaimEntitlement[] },
) {
  const totals = entitlementTotals(lines, entitlements);
  const loose = untypedTotal(lines);
  if (totals.length === 0 && loose === 0) return null;
  return (
    <div className="mt-1.5 space-y-1.5">
      {totals.map(({ ent, amount }) => (
        <ClaimEntitlementNote key={ent.code} ent={ent} amount={amount}
          label={totals.length > 1} />
      ))}
      {loose > 0 && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] leading-relaxed text-amber-800">
          <strong>RM{loose.toFixed(2)}</strong> has no entitlement against it. Choose a Type
          for every line, so each allowance is charged what came off it.
        </div>
      )}
    </div>
  );
}

interface ClaimEntitlement {
  code: string; name: string; basis: string;
  percent_covered: number; cap_amount: number | null;
  used: number | null; remaining: number | null;
  unit_rate: number | null; unit_label: string | null;
  source: string | null; note: string | null;
}

interface EarlierPv {
  id: string; pv_no: string; payee_name: string;
  amount: number; status: string; purpose: string;
}

/**
 * "This payment relates to an earlier PV."
 *
 * Typing a voucher number is the natural thing to do, so the input is free text
 * backed by a datalist rather than a dropdown of hundreds of rows. What matters
 * is that the person can see they picked the right one before submitting —
 * hence the confirmation line showing payee, amount and status. A number that
 * matches nothing is still accepted: vouchers predating this system get quoted
 * too, and refusing them would just push the reference into the purpose field
 * where nothing can act on it.
 */
function ReferenceFields({ form, setField, earlierPvs, compact }: {
  form: FormData;
  setField: (k: keyof FormData, v: string) => void;
  earlierPvs: EarlierPv[];
  compact?: boolean;
}) {
  const typed = form.reference_pv_no.trim().toUpperCase();
  const match = earlierPvs.find(p => p.pv_no.toUpperCase() === typed);
  const inputCls = compact ? mInput : uline;

  return (
    <div className="space-y-2">
      <div className={compact ? "" : "flex items-end gap-2"}>
        {compact && <label className={mLabel}>Relates to an earlier PV (optional)</label>}
        <input
          className={inputCls}
          list="earlier-pv-numbers"
          value={form.reference_pv_no}
          onChange={e => setField("reference_pv_no", e.target.value)}
          placeholder="e.g. LCM-2026-015 — leave blank if not applicable"
        />
      </div>
      <datalist id="earlier-pv-numbers">
        {earlierPvs.map(p => (
          <option key={p.id} value={p.pv_no}>
            {p.payee_name} · RM {Number(p.amount).toLocaleString("en-MY", { minimumFractionDigits: 2 })} · {p.status}
          </option>
        ))}
      </datalist>

      {typed && (
        match ? (
          <p className="text-[11px] text-stone-500">
            <span className="font-semibold text-stone-700">{match.pv_no}</span> — {match.payee_name},
            RM {Number(match.amount).toLocaleString("en-MY", { minimumFractionDigits: 2 })}
            <span className={`ml-1.5 rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
              match.status === "CANCELLED" || match.status === "REJECTED"
                ? "bg-stone-100 text-stone-500" : "bg-green-100 text-green-700"
            }`}>{match.status}</span>
            {match.purpose ? <span className="block text-stone-400">{match.purpose}</span> : null}
          </p>
        ) : (
          <p className="text-[11px] text-amber-600">
            No voucher with that number is in the system — it will still be printed on this PV as
            a written reference.
          </p>
        )
      )}

      {form.reference_pv_no.trim() && (
        <div>
          {compact && <label className={mLabel}>Why it&apos;s referenced</label>}
          <input
            className={inputCls}
            value={form.reference_note}
            onChange={e => setField("reference_note", e.target.value)}
            placeholder="e.g. Corrects the overpayment on that voucher"
          />
        </div>
      )}
    </div>
  );
}

// ── Desktop inline styles ───────────────────────────────────────────────
const uline = "border-0 border-b border-stone-800 bg-transparent outline-none text-sm text-stone-800 px-1 py-0 w-full focus:border-[#2f5b9c] transition-colors placeholder:text-stone-300";
const uselect = `${uline} cursor-pointer appearance-none pr-6`;

// ── Mobile styles ───────────────────────────────────────────────────────
const mInput = "w-full border-2 border-stone-800 rounded-xl px-4 py-3 text-sm text-stone-800 outline-none focus:border-[#2f5b9c] bg-white transition-colors placeholder:text-stone-300";
const mLabel = "block text-xs font-semibold text-stone-500 uppercase tracking-wide mb-1.5";

function InlineSelect({ value, onChange, children, className = "" }: {
  value: string; onChange: (v: string) => void; children: React.ReactNode; className?: string;
}) {
  return (
    <div className={`relative flex-1 ${className}`}>
      <select value={value} onChange={e => onChange(e.target.value)} className={uselect}>{children}</select>
      <ChevronDown size={12} className="absolute right-0 top-1/2 -translate-y-1/2 text-stone-400 pointer-events-none" />
    </div>
  );
}

function Row({ label, sublabel, children }: { label: string; sublabel?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-end gap-1 sm:gap-3 py-1.5 border-b border-stone-100 last:border-0">
      <div className="shrink-0 sm:min-w-[200px]">
        <span className="text-sm font-semibold text-stone-700">{label}</span>
        {sublabel && <div className="text-xs text-stone-400">{sublabel}</div>}
      </div>
      <div className="flex-1 flex items-end gap-2">{children}</div>
    </div>
  );
}

function LutherRose({ size = 64 }: { size?: number }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" width={size} height={size}>
      <circle cx="100" cy="100" r="98" fill="#F5C400"/>
      <circle cx="100" cy="100" r="81" fill="#3D5FA0"/>
      <ellipse cx="100" cy="55" rx="29" ry="40" fill="white" stroke="#e0e0e0" strokeWidth="0.4" transform="rotate(0 100 100)"/>
      <ellipse cx="100" cy="55" rx="29" ry="40" fill="white" stroke="#e0e0e0" strokeWidth="0.4" transform="rotate(72 100 100)"/>
      <ellipse cx="100" cy="55" rx="29" ry="40" fill="white" stroke="#e0e0e0" strokeWidth="0.4" transform="rotate(144 100 100)"/>
      <ellipse cx="100" cy="55" rx="29" ry="40" fill="white" stroke="#e0e0e0" strokeWidth="0.4" transform="rotate(216 100 100)"/>
      <ellipse cx="100" cy="55" rx="29" ry="40" fill="white" stroke="#e0e0e0" strokeWidth="0.4" transform="rotate(288 100 100)"/>
      <ellipse cx="100" cy="37" rx="10" ry="19" fill="#3B6B35" transform="rotate(36 100 100)"/>
      <ellipse cx="100" cy="37" rx="10" ry="19" fill="#3B6B35" transform="rotate(108 100 100)"/>
      <ellipse cx="100" cy="37" rx="10" ry="19" fill="#3B6B35" transform="rotate(180 100 100)"/>
      <ellipse cx="100" cy="37" rx="10" ry="19" fill="#3B6B35" transform="rotate(252 100 100)"/>
      <ellipse cx="100" cy="37" rx="10" ry="19" fill="#3B6B35" transform="rotate(324 100 100)"/>
      <g stroke="#666" strokeWidth="0.45">
        {[0,12,24,36,48,60,72,84,96,108,120,132,144,156,168,180,192,204,216,228,240,252,264,276,288,300,312,324,336,348].map(a => (
          <line key={a} x1="100" y1="72" x2="100" y2="22" transform={`rotate(${a} 100 100)`}/>
        ))}
      </g>
      <circle cx="100" cy="100" r="29" fill="white"/>
      <path d="M 100 118 C 82 108, 71 91, 77 79 C 81 70, 92 70, 100 80 C 108 70, 119 70, 123 79 C 129 91, 118 108, 100 118 Z" fill="#CC1515"/>
      <rect x="96" y="77" width="8" height="34" fill="#111111" rx="0.5"/>
      <rect x="84" y="88" width="32" height="8" fill="#111111" rx="0.5"/>
    </svg>
  );
}

const SECTION_TITLES = [
  "Your Details", "Payee & Payment", "Ministry & Purpose",
  "Claim Items", "Supporting Documents", "Declaration",
];

export default function SubmitPVPage() {
  const router = useRouter();
  const supabase = createClient();

  const [form, setForm] = useState<FormData>(EMPTY_FORM);
  // What this person may claim personally, and what is left of it this year.
  // Empty for anyone with no directory category — a vendor or a volunteer —
  // and the picker then does not appear at all.
  const [entitlements, setEntitlements] = useState<ClaimEntitlement[]>([]);
  const [pvType, setPvType] = useState<"LCM" | "BAM" | "LSC" | "HLE" | "LGB">(() => {
    if (typeof window === "undefined") return "LCM";
    const t = new URLSearchParams(window.location.search).get("type");
    if (t === "bam") return "BAM";
    if (t === "lsc") return "LSC";
    if (t === "hle") return "HLE";
    if (t === "lgb") return "LGB";
    return "LCM";
  });
  const [userRole, setUserRole] = useState("");
  const [userMinistries, setUserMinistries] = useState<string[]>([]);
  const [projects, setProjects] = useState<string[]>([]);
  const [earlierPvs, setEarlierPvs] = useState<EarlierPv[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [prBanner, setPrBanner] = useState<{ id: string; request_no: string; title: string } | null>(null);
  const [claimBanner, setClaimBanner] = useState<{ id: string; claim_no: string; claimant: string } | null>(null);
  // Set when the claim this page was opened for is still waiting on the
  // General Manager. Finance raises the voucher on his instruction, and
  // accepting the claim in GM Claims is that instruction — so arriving here
  // first, by a kept link or a typed address, stops rather than pre-fills.
  const [claimBlocked, setClaimBlocked] = useState("");
  const [worksheetBanner, setWorksheetBanner] = useState<{ id: string; worksheet_no: string; worker_name: string } | null>(null);
  const [typeRestricted, setTypeRestricted] = useState(false); // ?type= link requested a form this account can't submit
  const [linkCopied, setLinkCopied] = useState(false);

  function copyShareLink() {
    const typeParam = pvType.toLowerCase();
    const url = `${location.origin}/submit?type=${typeParam}`;
    navigator.clipboard.writeText(url).then(() => {
      setLinkCopied(true);
      setTimeout(() => setLinkCopied(false), 2000);
    });
  }
  const [isTravelClaim, setIsTravelClaim] = useState(false);
  // The third way a claim can be categorised, alongside General and Travel: it
  // draws on the claimant's own allowance rather than a ministry budget. It was
  // a dropdown sitting in the middle of the form, which put a question about
  // the claimant in among questions about the payment. It is a mode, like
  // Travel, so it is chosen where the other modes are chosen.
  const [isPersonalClaim, setIsPersonalClaim] = useState(false);
  const [travelItems, setTravelItems] = useState<TravelItem[]>([{ ...EMPTY_TRAVEL_ITEM }]);
  const [customLocations, setCustomLocations] = useState<string[]>(() => {
    if (typeof window === "undefined") return LCM_LOCATIONS;
    const stored = localStorage.getItem("lcm_travel_locations");
    return stored ? JSON.parse(stored) : LCM_LOCATIONS;
  });
  const [showLocationMgr, setShowLocationMgr] = useState(false);
  const [newLocation, setNewLocation] = useState("");

  // Attachments
  const [attachments, setAttachments] = useState<AttachmentFile[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [previewDocUrl, setPreviewDocUrl] = useState<string | null>(null);
  // HTML attachments (e.g. the signed worksheet) are fetched and rendered via
  // an iframe's srcDoc rather than `src`. srcDoc renders the string as HTML no
  // matter what Content-Type the storage server reports — so it shows the
  // actual document (thumbnail + full preview) even for files that were
  // uploaded before the content-type was being set correctly, instead of the
  // browser showing raw source because the server labelled it text/plain.
  const [htmlCache, setHtmlCache] = useState<Record<string, string>>({});
  const fetchedHtmlRef = useRef<Set<string>>(new Set());

  // Mobile accordion
  const [isMobile, setIsMobile] = useState(false);
  const [openSection, setOpenSection] = useState(0);
  const [hasScreenCapture, setHasScreenCapture] = useState(false);

  // Finance Executive e-signature
  const [isFinanceAdmin, setIsFinanceAdmin] = useState(false);
  const [finSigData, setFinSigData] = useState("");
  const [savedSig, setSavedSig] = useState("");
  const [sigMode, setSigMode] = useState<"draw" | "upload">("draw");
  const [saveSigForNext, setSaveSigForNext] = useState(false);
  const [applicantSigData, setApplicantSigData] = useState("");
  // BEM's own signature, carried over from the worksheet (not the Finance
  // Executive's signature — kept separate so it can't land in that field).
  const [worksheetBemSig, setWorksheetBemSig] = useState({ data: "", signedBy: "" });
  // Ministry EXCO verification inherited from an approved Payment Request, so
  // the voucher can show it was verified before it reached Finance.
  const [excoVerification, setExcoVerification] = useState({ signature: "", verifiedBy: "", verifiedAt: "" });
  // A recurring commitment is approved once and then runs for the stated term,
  // landing in the recurring payments library on GM approval.
  const [isRecurring, setIsRecurring] = useState(false);
  const [recurrence, setRecurrence] = useState({ frequency: "MONTHLY", start: "", end: "" });

  // Who may create a payment voucher directly. Everyone else raises a Payment
  // Request instead, so their ministry's EXCO verifies it and the GM approves
  // before it reaches the finance desk — the chain the church constitution
  // requires. The BAM route is deliberately untouched: it has its own
  // committee chain through the Building/Event Manager.
  const isGeneralManager = userRole === "GENERAL_MANAGER";
  const canRaisePvDirectly = isFinanceAdmin || isGeneralManager;
  const requestMode = pvType === "LCM" && !canRaisePvDirectly;

  useEffect(() => {
    const check = () => setIsMobile(window.innerWidth < 768);
    check();
    window.addEventListener("resize", check);
    setHasScreenCapture("getDisplayMedia" in (navigator.mediaDevices ?? {}));
    return () => window.removeEventListener("resize", check);
  }, []);

  // Read files shared via the OS share sheet (Web Share Target)
  useEffect(() => {
    if (!window.location.search.includes("from_share=1")) return;
    if (!("caches" in window)) return;
    (async () => {
      try {
        const cache = await caches.open("lcm-share-v1");
        const meta = await cache.match("/share-cache/meta");
        if (!meta) return;
        const { count } = await meta.json() as { count: number };
        const files: File[] = [];
        for (let i = 0; i < count; i++) {
          const res = await cache.match(`/share-cache/file-${i}`);
          if (!res) continue;
          const blob = await res.blob();
          const rawName = res.headers.get("X-File-Name") || `shared-${i}.jpg`;
          const name = decodeURIComponent(rawName);
          files.push(new File([blob], name, { type: blob.type || "image/jpeg" }));
          await cache.delete(`/share-cache/file-${i}`);
        }
        await cache.delete("/share-cache/meta");
        if (files.length) {
          handleFiles(files);
          setOpenSection(4); // jump to Supporting Documents
        }
        // Remove the query param from the URL without a page reload
        const url = new URL(window.location.href);
        url.searchParams.delete("from_share");
        window.history.replaceState({}, "", url.toString());
      } catch (_) { /* non-fatal */ }
    })();
  }, []);

  useEffect(() => {
    supabase.auth.getUser().then(({ data: { user } }) => {
      if (!user) return;
      Promise.all([
        supabase.from("user_roles").select("full_name,role,ministries").eq("email", user.email).single(),
        supabase.rpc("get_my_security_context").single(),
      ]).then(([{ data: profile }, { data: security }]) => {
        const role = profile?.role ?? "";
        setUserRole(role);
        setUserMinistries(profile?.ministries ?? []);
        const faRoles = ["FINANCE_ADMIN", "FINANCE_ADMIN_2", "FINANCE_ADMIN_3"];
        const isFA = faRoles.includes(role);
        const isBM = role === "BUILDING_MANAGER";
        setIsFinanceAdmin(isFA);
        // Building Manager can only submit BAM PVs
        if (isBM) setPvType("BAM");
        // A ?type= link may request a form this account isn't allowed to submit
        // (BAM/LSC/HLE are hard-gated server-side too) — catch it here so the
        // person isn't left filling out a whole form only to hit a 403 at the end.
        const canBAM = isFA || isBM;
        // LSC, Highlands and Lutheran Garden are the other books this office
        // keeps; raising their vouchers is finance work, Accounts included.
        const canEntity = isFA;
        if ((pvType === "BAM" && !canBAM) || (["LSC", "HLE", "LGB"].includes(pvType) && !canEntity)) {
          setPvType("LCM");
          setTypeRestricted(true);
        }
        const securityContext = security as {
          saved_signatures?: Record<string, string> | null;
        } | null;
        const roleSig = securityContext?.saved_signatures?.[role] ?? "";
        if (isFA && roleSig) {
          setSavedSig(roleSig);
          setFinSigData(roleSig);
        }
        setForm(f => ({
          ...f,
          applicant_email: user.email ?? "",
          applicant_name: profile?.full_name || user.user_metadata?.full_name || "",
          sig_applicant_name: profile?.full_name || user.user_metadata?.full_name || "",
          // Pre-fill ministry to Property for Building Manager, and to their own
          // portfolio for an EXCO member. `f.ministry` wins over both: a ?type=
          // link, a GM claim or a worksheet may have set it already, and a
          // default must never overwrite a ministry somebody was sent here with.
          ministry: isBM ? "Property" : (f.ministry || homeMinistry(profile?.ministries ?? [])),
        }));
      });
    });

    const params = new URLSearchParams(window.location.search);

    // GM Claim pre-fill
    const claimId = params.get("claim_id");
    if (claimId) {
      const claimant = params.get("claim_claimant") ?? "";
      const ministry = params.get("claim_ministry") ?? "";
      const amount = parseFloat(params.get("claim_amount") ?? "0") || 0;
      const purpose = params.get("claim_purpose") ?? "";
      setClaimBanner({ id: claimId, claim_no: "", claimant });
      supabase.from("gm_claims").select("*").eq("id", claimId).single().then(({ data }) => {
        if (data) {
          setClaimBanner(b => b ? { ...b, claim_no: data.claim_no } : b);

          // Not yet released by the GM. Nothing is pre-filled and nothing can
          // be submitted against it — the database refuses the link besides
          // (migration 272), so a voucher raised anyway would be an orphan
          // rather than a quietly-approved claim.
          if (awaitsGm(data)) {
            setClaimBlocked(awaitingGmReason(data.claim_no));
            return;
          }

          // A claim created from an approved Payment Request already carries
          // the bank details, items and the ministry EXCO's verification, so
          // Finance reviews and submits rather than re-keying it all.
          setForm(f => ({
            ...f,
            project: data.project || f.project,
            payee_bank_name: data.payee_bank || f.payee_bank_name,
            payee_bank_acct: data.payee_bank_acct || f.payee_bank_acct,
            purpose: data.purpose || f.purpose,
            line_items: Array.isArray(data.line_items) && data.line_items.length
              ? data.line_items.map((li: { description?: string; amount?: number; date?: string }) => ({
                  description: li.description ?? "", amount: Number(li.amount ?? 0), date: li.date ?? "",
                }))
              : f.line_items,
          }));

          // Carried onto the PV so the printed voucher shows who verified the
          // expense for the ministry.
          if (data.exco_signature || data.exco_verified_by) {
            setExcoVerification({
              signature: data.exco_signature ?? "",
              verifiedBy: data.exco_verified_by ?? "",
              verifiedAt: data.exco_verified_at ?? "",
            });
          }

          // Pre-populate attachments from GM claim as URL-backed entries
          if (data.attachments?.length) {
            const preloaded: AttachmentFile[] = data.attachments.map((url: string, i: number) => {
              const rawName = decodeURIComponent(url.split("/").pop() ?? "");
              const name = rawName.replace(/^\d+_/, "").replace(/_/g, " ") || `attachment-${i + 1}`;
              return {
                file: new File([], name),
                name,
                previewUrl: url,
                sourceUrl: url,
              };
            });
            setAttachments(preloaded);
          }
        }
      });
      setForm(f => ({
        ...f,
        ministry: ministry || f.ministry,
        purpose: purpose || f.purpose,
        payee_name: claimant || f.payee_name,
        line_items: amount > 0 ? [{ description: purpose, amount, date: "" }] : f.line_items,
      }));
    }

    const prId = params.get("pr_id");
    if (prId) {
      supabase.from("purchase_requests").select("*").eq("id", prId).single().then(({ data: pr }) => {
        if (!pr) return;
        setPrBanner({ id: pr.id, request_no: pr.request_no, title: pr.title });
        setForm(f => ({
          ...f,
          ministry: pr.ministry ?? f.ministry,
          project:  pr.project  ?? f.project,
          purpose:  pr.title    ?? f.purpose,
          payee_name: pr.vendor_name ?? f.payee_name,
          line_items: pr.line_items?.length
            ? pr.line_items.map((l: { description: string; amount: number }) => ({ description: l.description, amount: l.amount, date: "" }))
            : f.line_items,
        }));
      });
    }

    // Worksheet pre-fill (PA Personnel / Building Care Taker / RELA Personnel)
    const worksheetId = params.get("worksheet_id");
    if (worksheetId) {
      supabase.from("worker_worksheets").select("*").eq("id", worksheetId).single().then(({ data: ws }) => {
        if (!ws) return;
        setWorksheetBanner({ id: ws.id, worksheet_no: ws.worksheet_no, worker_name: ws.worker_name });
        // Carry the worksheet's own BEM signature over as the PV's "raised
        // by" signature — this is the BEM's signature, not the Finance
        // Executive's, so it must not be confused with finance_signature_data.
        setWorksheetBemSig({ data: ws.bem_signature ?? "", signedBy: ws.bem_signed_by ?? "" });
        setPvType("BAM");
        const typeLabel = WORKSHEET_TYPE_LABEL[ws.worker_type as keyof typeof WORKSHEET_TYPE_LABEL] ?? ws.worker_type;
        const purpose = `Wages — ${typeLabel} (${ws.period_label})`;
        setForm(f => ({
          ...f,
          ministry: "Property",
          purpose,
          payee_name: ws.worker_name,
          payee_bank_name: ws.bank_name || f.payee_bank_name,
          payee_bank_acct: ws.bank_account_no || f.payee_bank_acct,
          line_items: [{ description: purpose, amount: ws.total_amount, date: "" }],
          // The worksheet already carries both the worker's and the BEM's
          // signatures, so the declaration is already satisfied — don't make
          // the BEM hunt for a second checkbox at the bottom of the form.
          sig_applicant_confirm: true,
        }));
        // Always attach the signed worksheet as a supporting document —
        // if it wasn't already generated (e.g. this page was reached without
        // going through the worksheet's own "Generate PV" button), generate
        // and store it here instead of silently leaving the PV without it.
        // This is an HTML file, not a PDF — react-pdf's image layout proved
        // fragile for the signature area, whereas plain HTML renders it
        // reliably everywhere it's viewed (this page's own preview below is
        // already a generic iframe, and the PV's HTML view embeds it too).
        async function attachWorksheetDoc(url: string) {
          setAttachments(prev => [...prev, {
            file: new File([], `${ws.worksheet_no}.html`),
            name: `Worksheet ${ws.worksheet_no} (signed)`,
            previewUrl: url,
            sourceUrl: url,
          }]);
        }
        if (ws.pdf_url) {
          attachWorksheetDoc(ws.pdf_url);
        } else {
          svgToPngDataUri("/lcm-logo.svg", 96).catch(() => "").then(async (logo) => {
            const html = worksheetPrintHtml(ws as WorkerWorksheet, logo);
            const publicUrl = await uploadHtmlDoc(supabase, "worksheets", `${ws.worksheet_no}.html`, html);
            await supabase.from("worker_worksheets").update({ pdf_url: publicUrl }).eq("id", ws.id);
            attachWorksheetDoc(publicUrl);
          }).catch(() => {});
        }
      });
    }
  }, []);

  useEffect(() => {
    if (!form.ministry) { setProjects([]); return; }
    loadBudgetProjects(supabase, form.ministry).then(setProjects);
  }, [form.ministry]);

  // Earlier vouchers, for the "relates to" picker. Cancelled and rejected ones
  // are included on purpose — a correcting PV usually points at exactly those.
  useEffect(() => {
    supabase.from("pvs")
      .select("id,pv_no,payee_name,amount,status,purpose")
      .order("pv_no", { ascending: false })
      .limit(400)
      .then(({ data }) => setEarlierPvs((data ?? []) as EarlierPv[]));
  }, []);

  // Fetch the raw HTML of any HTML attachment so it can be rendered via
  // iframe srcDoc (see htmlCache above). Each URL is fetched at most once.
  useEffect(() => {
    attachments.forEach(att => {
      const url = att.previewUrl || att.sourceUrl;
      if (!url || !isHtmlAtt(att, url) || fetchedHtmlRef.current.has(url)) return;
      fetchedHtmlRef.current.add(url);
      fetch(url)
        .then(r => r.text())
        .then(text => setHtmlCache(prev => ({ ...prev, [url]: text })))
        .catch(() => { fetchedHtmlRef.current.delete(url); });
    });
  }, [attachments]);

  const totalFromItems = isTravelClaim
    ? travelItems.reduce((s, i) => s + (Number(i.amount) || 0), 0)
    : form.line_items.reduce((s, i) => s + (Number(i.amount) || 0), 0);
  const displayAmount = totalFromItems;
  const loa = getLOATier(displayAmount, "GENERAL");

  const DIRECT_MANAGER_ROLES = ["FINANCE_ADMIN", "FINANCE_ADMIN_2", "FINANCE_ADMIN_3", "GENERAL_MANAGER", "TREASURER", "BISHOP", "SECRETARY"];
  const canManageProjects =
    DIRECT_MANAGER_ROLES.includes(userRole) ||
    (userMinistries.length > 0 && form.ministry !== "" && userMinistries.includes(form.ministry));
  const budgetManageUrl = `/budget?ministry=${encodeURIComponent(form.ministry)}`;

  useEffect(() => {
    (async () => {
      // A failure here is not worth interrupting the form for: without
      // entitlements the picker simply does not appear, and the voucher is
      // still perfectly submittable.
      try {
        const { data } = await supabase.rpc("my_claim_entitlements");
        setEntitlements((data ?? []) as ClaimEntitlement[]);
      } catch { /* no picker */ }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);


  // Whether the ministry on the form is one this person actually holds.
  const holdsPortfolio = userMinistries.length > 0;
  const isOwnPortfolio = holdsPortfolio && userMinistries.some(m => sameMinistry(m, form.ministry));

  // A portfolio holder may raise a claim against another committee's budget —
  // that is how one ministry pays for something another is running. When they
  // do, the project stops being optional. Their own ministry they answer for;
  // somebody else's they do not, and the project is the only thing that pins
  // the money to a line its owner can recognise. Left optional for everyone
  // without a portfolio, who never had a default to depart from.
  const projectRequired = holdsPortfolio && !!form.ministry && !isOwnPortfolio;

  // Only Finance and the Accounts Executive raise vouchers, so only they can be
  // correcting or following one. Everybody else has a payment request and no PV
  // to relate it to.
  const canReferencePv = isFinanceAdmin;

  function setField<K extends keyof FormData>(key: K, value: FormData[K]) {
    setForm(f => ({ ...f, [key]: value }));
  }

  // General, Travel and Personal are one choice, not three toggles — a claim is
  // one of them. Leaving Personal clears the entitlement with it, so a claim
  // can never be submitted as an ordinary payment while still carrying the
  // allowance it was briefly going to draw on.
  //
  // Both kinds start at Head Quarters. A personal entitlement is given by LCM
  // rather than by a committee, and travel is HQ's in the ordinary case — but
  // only as a starting point: the picker stays open, because a ministry does
  // sometimes carry a journey made for it.
  //
  // Set on the way IN only. Turning the claim back off leaves the ministry
  // where it is rather than guessing at what it was before.
  function chooseTravel() {
    const next = !isTravelClaim;
    setIsTravelClaim(next);
    if (next) {
      setIsPersonalClaim(false);
      setField("claim_category", "");
      setField("ministry", HQ_MINISTRY);
    }
  }
  function choosePersonal() {
    const next = !isPersonalClaim;
    setIsPersonalClaim(next);
    if (next) { setIsTravelClaim(false); setField("ministry", HQ_MINISTRY); }
    else setField("claim_category", "");
  }

  /**
   * The picker above the table is a DEFAULT, not the claim's entitlement.
   *
   * Choosing one fills every line that has not been told its own, which is
   * the ordinary case — most claims draw on a single allowance and nobody
   * should have to say so line by line. A line already set is left alone:
   * picking a default must never silently re-point money somebody has
   * already placed.
   */
  function chooseDefaultEntitlement(code: string) {
    setForm(f => ({
      ...f,
      claim_category: code,
      line_items: f.line_items.map(i => (i.claim_code ? i : { ...i, claim_code: code })),
    }));
  }

  function updateLineItem(idx: number, field: keyof PVLineItem, value: string | number) {
    const items = form.line_items.map((item, i) =>
      i === idx ? { ...item, [field]: field === "amount" ? Number(value) : value } : item
    );
    setForm(f => ({ ...f, line_items: items }));
  }
  function addLineItem() {
    setForm(f => ({
      ...f,
      line_items: [...f.line_items,
        { description: "", amount: 0, date: "", claim_code: isPersonalClaim ? f.claim_category : "" }],
    }));
  }
  function removeLineItem(idx: number) {
    const items = form.line_items.filter((_, i) => i !== idx);
    setForm(f => ({ ...f, line_items: items.length ? items : [{ description: "", amount: 0, date: "" }] }));
  }

  function updateTravelItem(idx: number, patch: Partial<TravelItem>) {
    setTravelItems(items => items.map((item, i) => {
      if (i !== idx) return item;
      const merged = { ...item, ...patch };
      if (merged.travel_type === "mileage") merged.amount = Math.round(merged.km * MILEAGE_RATE * 100) / 100;
      return merged;
    }));
  }
  function addTravelItem() { setTravelItems(items => [...items, { ...EMPTY_TRAVEL_ITEM }]); }
  function removeTravelItem(idx: number) {
    setTravelItems(items => items.length > 1 ? items.filter((_, i) => i !== idx) : [{ ...EMPTY_TRAVEL_ITEM }]);
  }

  function saveLocations(locs: string[]) {
    setCustomLocations(locs);
    localStorage.setItem("lcm_travel_locations", JSON.stringify(locs));
  }
  function addLocation() {
    const v = newLocation.trim();
    if (!v || customLocations.includes(v)) return;
    saveLocations([...customLocations, v].sort());
    setNewLocation("");
  }
  function removeLocation(loc: string) { saveLocations(customLocations.filter(l => l !== loc)); }

  function handleFiles(files: FileList | File[] | null) {
    if (!files) return;
    const newFiles = Array.from(files)
      .filter(f => f.type.startsWith("image/") || f.type === "application/pdf")
      .map(f => ({ file: f, previewUrl: f.type.startsWith("image/") ? URL.createObjectURL(f) : "" }));
    setAttachments(prev => [...prev, ...newFiles]);
  }

  async function handleScreenCapture() {
    if (!navigator.mediaDevices?.getDisplayMedia) return;
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      const video = document.createElement("video");
      video.srcObject = stream;
      video.muted = true;
      await new Promise<void>((res, rej) => {
        video.onloadedmetadata = () => { video.play().then(res).catch(rej); };
        video.onerror = rej;
      });
      await new Promise(r => setTimeout(r, 200)); // let first frame render
      const canvas = document.createElement("canvas");
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      canvas.getContext("2d")!.drawImage(video, 0, 0);
      stream.getTracks().forEach(t => t.stop());
      canvas.toBlob(blob => {
        if (blob) handleFiles([new File([blob], `capture-${Date.now()}.png`, { type: "image/png" })]);
      }, "image/png", 0.92);
    } catch {
      // User cancelled or browser denied — silent
    }
  }

  // Global paste handler — captures snipping tool / clipboard screenshots
  useEffect(() => {
    function handlePaste(e: ClipboardEvent) {
      const items = e.clipboardData?.items;
      if (!items) return;
      const imageFiles = Array.from(items)
        .filter(item => item.type.startsWith("image/"))
        .map(item => item.getAsFile())
        .filter((f): f is File => f !== null);
      if (imageFiles.length) handleFiles(imageFiles);
    }
    document.addEventListener("paste", handlePaste);
    return () => document.removeEventListener("paste", handlePaste);
  }, []);
  function removeAttachment(idx: number) {
    setAttachments(prev => {
      if (prev[idx]?.previewUrl) URL.revokeObjectURL(prev[idx].previewUrl);
      return prev.filter((_, i) => i !== idx);
    });
  }

  // Signature capture uses the shared DPI-aware <SignaturePad>, so drawing is
  // handled inside that component. Uploading an image just sets the data URL.
  function handleSigUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]; if (!file) return;
    const reader = new FileReader();
    reader.onload = ev => setFinSigData(ev.target?.result as string);
    reader.readAsDataURL(file);
  }

  /**
   * The lines as they are stored.
   *
   * A personal claim keeps its entitlement twice over: as a code, which is
   * what the cap arithmetic reads, and named in the description, which is
   * what every voucher, PDF and approval screen renders. Neither is
   * redundant — nothing downstream knows what an entitlement is, and a
   * description cannot be added up.
   */
  function linesForSubmission(): PVLineItem[] {
    const kept = form.line_items.filter(i => i.description || i.amount);
    if (!isPersonalClaim) return kept;
    return kept.map(i => ({
      date: i.date || form.pvDate,
      description: describeLine(i, entitlements),
      amount: Number(i.amount),
      claim_code: (i.claim_code ?? "").trim() || undefined,
    }));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(""); setSuccess("");
    if (claimBlocked) { setError(claimBlocked); return; }
    if (!form.sig_applicant_confirm) { setError("Please confirm the declaration before submitting."); return; }
    if (isMobile && !applicantSigData && !worksheetBanner) { setError("Please sign the declaration before submitting."); return; }
    if (!form.payee_name.trim()) { setError("Please enter the payee name."); return; }
    if (!form.purpose.trim()) { setError("Please enter the purpose of payment."); return; }
    if (displayAmount <= 0) { setError("Please enter at least one line item with an amount."); return; }
    if (projectRequired && !form.project.trim()) {
      setError(`${form.ministry} is not your portfolio — choose the project this is being charged to.`);
      return;
    }
    // Each line, not the claim: one claim may hold a dental bill and a book
    // receipt, and money with no allowance named against it would be charged
    // to whichever one the voucher happened to carry.
    if (isPersonalClaim) {
      const problem = untypedProblem(form.line_items);
      if (problem) { setError(problem); return; }
    }
    setSubmitting(true);
    try {
      // Upload attachments to Supabase storage (skip pre-populated GM claim files)
      const attachmentUrls: string[] = [];
      for (const att of attachments) {
        if (att.sourceUrl) { attachmentUrls.push(att.sourceUrl); continue; }
        const ext = att.file.name.split(".").pop() ?? "bin";
        const path = `pvs/${Date.now()}_${Math.random().toString(36).slice(2)}.${ext}`;
        const { error: uploadErr } = await supabase.storage.from("pv-attachments").upload(path, att.file);
        if (!uploadErr) {
          const { data: { publicUrl } } = supabase.storage.from("pv-attachments").getPublicUrl(path);
          attachmentUrls.push(publicUrl);
        }
      }

      const { data: { session } } = await supabase.auth.getSession();

      // ── Payment Request path ────────────────────────────────────────────
      // Ordinary members don't create vouchers. The same form is submitted as
      // a request, routed to the ministry's own EXCO first.
      if (requestMode) {
        const reqRes = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/submit-pr`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${session?.access_token}` },
          body: JSON.stringify({
            title: form.purpose,
            ministry: form.ministry,
            project: form.project,
            dept: form.dept,
            purpose: form.purpose,
            estimated_amount: displayAmount,
            vendor_name: form.payee_name,
            line_items: linesForSubmission(),
            attachments: attachmentUrls,
            payee_name: form.payee_name,
            payee_bank_name: form.payee_bank_name,
            payee_bank_acct: form.payee_bank_acct,
            payment_method: form.payment_method,
            jompay_biller_code: form.biller_code,
            jompay_ref: form.ref_no,
            payment_type: isTravelClaim ? "TRAVEL_CLAIM" : "GENERAL",
            applicant_signature: applicantSigData || null,
            is_recurring: isRecurring,
            recurrence_frequency: isRecurring ? recurrence.frequency : null,
            recurrence_start: isRecurring ? (recurrence.start || null) : null,
            recurrence_end: isRecurring ? (recurrence.end || null) : null,
          }),
        });
        const reqResult = await reqRes.json();
        if (!reqRes.ok) throw new Error(reqResult.error ?? "Submission failed");

        setSuccess(reqResult.status === "EXCO_VERIFIED"
          ? `Request ${reqResult.request_no} submitted. As EXCO for this ministry your verification is recorded, so it has gone straight to the General Manager.`
          : `Request ${reqResult.request_no} submitted for verification by your ministry's EXCO.`);
        setForm(EMPTY_FORM);
        setIsRecurring(false);
        setRecurrence({ frequency: "MONTHLY", start: "", end: "" });
        attachments.forEach(a => { if (a.previewUrl) URL.revokeObjectURL(a.previewUrl); });
        setAttachments([]);
        setApplicantSigData("");
        setTimeout(() => router.push("/payment-requests"), 1800);
        return;
      }

      const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/submit-pv`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${session?.access_token}` },
        body: JSON.stringify({
          pv_type: pvType,
          applicant_name: form.applicant_name,
          applicant_email: form.applicant_email,
          pvDate: form.pvDate,
          dept: form.dept,
          ministry: pvType === "BAM" ? (form.ministry || "Property") : pvType === "LSC" ? "Luther Study Centre" : pvType === "LGB" ? "Lutheran Garden Berhad" : form.ministry,
          project: form.project,
          payee_name: form.payee_name,
          payment_method: form.payment_method,
          payee_bank_name: form.payee_bank_name,
          payee_bank_acct: form.payee_bank_acct,
          cheque_no: form.cheque_no,
          biller_code: form.biller_code,
          ref_no: form.ref_no,
          ref_no_2: form.ref_no_2,
          purpose: form.purpose,
          reference_pv_no: form.reference_pv_no.trim(),
          reference_note: form.reference_note.trim(),
          amount: displayAmount,
          line_items: isTravelClaim
            ? travelItems.filter(i => i.travel_type).map(i => ({
                date: i.date || form.pvDate,
                description: i.travel_type === "mileage"
                  ? `Mileage: ${i.from} → ${i.to} (${i.km}km × RM${MILEAGE_RATE.toFixed(2)}/km)`
                  : `${TRAVEL_TYPES.find(t => t.value === i.travel_type)?.label ?? ""}: ${i.description}`,
                amount: Number(i.amount),
              }))
            : linesForSubmission(),
          payment_type: isTravelClaim ? "TRAVEL_CLAIM" : "GENERAL",
          sig_applicant_name: form.sig_applicant_name,
          sig_applicant_confirm: form.sig_applicant_confirm,
          // Belt and braces: the toggle clears this on the way out of Personal
          // mode, but the payload is the thing that reaches the voucher, so it
          // decides from the mode rather than from a field that could be stale.
          // A label, not the arithmetic: pvs.claim_category is one column and
          // a mixed claim has two answers, so it takes the allowance most of
          // the money came off. Migration 290 counts the lines.
          claim_category: isPersonalClaim ? predominantCode(form.line_items) : null,
          attachment_urls: attachmentUrls,
          ...(isFinanceAdmin && finSigData ? { finance_signature_data: finSigData } : {}),
          ...(applicantSigData ? { applicant_signature_data: applicantSigData } : {}),
          ...(worksheetBemSig.data ? {
            worksheet_bem_signature_data: worksheetBemSig.data,
            worksheet_bem_signed_by: worksheetBemSig.signedBy,
          } : {}),
          // Ministry EXCO verification from the originating Payment Request.
          // submit-pv seeds this as a MINISTRY_HEAD approval entry so the
          // voucher shows the signature, and skips the Dept Head stage —
          // the ministry has already verified this expense once.
          ...(excoVerification.verifiedBy ? {
            exco_verified_by: excoVerification.verifiedBy,
            exco_verified_at: excoVerification.verifiedAt,
            exco_signature_data: excoVerification.signature,
          } : {}),
        }),
      });
      const result = await res.json();
      if (!res.ok) throw new Error(result.error ?? "Submission failed");

      if (isFinanceAdmin && finSigData && saveSigForNext) {
        const { data: { user: authUser } } = await supabase.auth.getUser();
        if (authUser?.email) {
          await supabase.rpc("save_my_role_signature", {
            signature_role: userRole,
            signature_data: finSigData,
          });
          setSavedSig(finSigData);
        }
      }
      if (prBanner?.id && result.pv_id) {
        await supabase.from("purchase_requests").update({
          status: "PV_RAISED", pv_id: result.pv_id, updated_at: new Date().toISOString(),
        }).eq("id", prBanner.id);
      }
      if (worksheetBanner?.id && result.pv_id) {
        await supabase.from("worker_worksheets").update({
          status: "PV_RAISED", pv_id: result.pv_id, updated_at: new Date().toISOString(),
        }).eq("id", worksheetBanner.id);
      }
      // Link GM claim (read directly from URL — more reliable than state)
      const urlParams = new URLSearchParams(window.location.search);
      const urlClaimId = urlParams.get("claim_id");
      if (urlClaimId && result.pv_id) {
        const { error: linkErr } = await supabase.from("gm_claims").update({
          pv_id: result.pv_id, updated_at: new Date().toISOString(),
        }).eq("id", urlClaimId);
        // The voucher exists either way — submit-pv already wrote it — so a
        // refused link leaves a real PV with no claim attached to it. Say so
        // instead of reporting a clean submission: whoever did this needs to
        // know there is now a voucher to cancel.
        if (linkErr) {
          setError(
            `PV ${result.pv_no} was created, but it could not be attached to the claim: `
            + `${linkErr.message} The voucher exists and should be cancelled if it was raised in error.`,
          );
          return; // the finally below clears `submitting`
        }
        // Notify GM that PV is ready for verification
        const claimant = urlParams.get("claim_claimant") ?? "";
        const { data: gmUsers } = await supabase.from("user_roles").select("email")
          .eq("role", "GENERAL_MANAGER");
        if (gmUsers?.length) {
          await supabase.from("notifications").insert(gmUsers.map((gm: { email: string }) => ({
            recipient_email: gm.email,
            type: "GM_CLAIM_PV",
            pv_no: result.pv_no,
            pv_id: result.pv_id,
            message: `PV ${result.pv_no} has been created for ${claimant || "a claimant"}. Please verify and proceed to signatories.`,
            read: false,
            created_at: new Date().toISOString(),
          })));
        }
      }
      setSuccess(`PV ${result.pv_no} submitted successfully!`);
      setForm(EMPTY_FORM);
      setPrBanner(null);
      setClaimBanner(null);
      setWorksheetBanner(null);
      // Revoke all object URLs
      attachments.forEach(a => { if (a.previewUrl) URL.revokeObjectURL(a.previewUrl); });
      setAttachments([]);
      setApplicantSigData("");
      // Redirect back to GM Claims if came from a claim; the Building/Event
      // Manager has no access to the generic /my-pvs list, so send him to his
      // own BAM-scoped page instead. Everyone else lands on /my-pvs.
      const redirectTo = urlClaimId
        ? "/gm-claims"
        : userRole === "BUILDING_MANAGER" ? "/my-bam-pvs" : "/my-pvs";
      setTimeout(() => router.push(redirectTo), 1500);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Submission failed");
    } finally {
      setSubmitting(false);
    }
  }

  const isCheque  = form.payment_method === "Cheque";
  const isJomPay  = form.payment_method === "JomPay";
  const isCash    = form.payment_method === "Cash";
  // Payee bank details matter for a transfer and are still useful reference for a
  // cheque (which account it'll be deposited into) — only Cash and JomPay skip them.
  const showBankAccount = !isCash && !isJomPay;

  // ── Section completion + summary (for mobile accordion) ────────────────
  const sectionComplete = [
    !!(form.applicant_name && form.applicant_email && form.pvDate),
    !!(form.payee_name && (isCash || (isCheque) || (isJomPay) || (!isCash && !isCheque && !isJomPay && form.payee_bank_acct))),
    !!(form.ministry && form.purpose),
    displayAmount > 0,
    true,
    !!(form.sig_applicant_confirm && applicantSigData),
  ];
  const sectionSummary = [
    form.applicant_name || "Tap to fill in",
    form.payee_name ? `${form.payee_name} · ${form.payment_method}` : "Tap to fill in",
    form.ministry ? `${form.ministry}${form.purpose ? ` · ${form.purpose.slice(0, 28)}` : ""}` : "Tap to fill in",
    displayAmount > 0 ? `${isTravelClaim ? "Travel" : "General"} · ${formatCurrency(displayAmount)}` : "Tap to add items",
    attachments.length > 0 ? `${attachments.length} file(s) attached` : "Optional",
    (form.sig_applicant_confirm && applicantSigData) ? "Signed & confirmed ✓" : "Tap to sign & confirm",
  ];

  // ── Shared: attachments UI ──────────────────────────────────────────────
  const AttachmentsUI = (
    <div className="space-y-3">
      <div
        onDragOver={e => { e.preventDefault(); setDragOver(true); }}
        onDragLeave={() => setDragOver(false)}
        onDrop={e => { e.preventDefault(); setDragOver(false); handleFiles(e.dataTransfer.files); }}
        className={`border-2 border-dashed rounded-xl p-4 text-center transition-colors ${dragOver ? "border-[#4a6da7] bg-blue-50" : "border-stone-200"}`}
      >
        <Paperclip size={20} className="mx-auto text-stone-300 mb-2" />
        <p className="text-xs text-stone-400 mb-1">Attach receipts, invoices, or photos</p>
        <p className="text-[10px] text-stone-300 mb-3">
          Drag &amp; drop · Paste screenshot (Ctrl+V) · Share from phone
        </p>
        <div className="flex flex-wrap justify-center gap-2">
          <label className="flex items-center gap-1.5 px-3 py-2 rounded-lg border border-stone-200 text-xs text-stone-600 cursor-pointer hover:bg-stone-50 transition-colors font-medium">
            <Images size={12} /> From Gallery
            <input type="file" accept="image/*" multiple className="hidden"
              onChange={e => { handleFiles(e.target.files); e.target.value = ""; }} />
          </label>
          <label className="flex items-center gap-1.5 px-3 py-2 rounded-lg border border-stone-200 text-xs text-stone-600 cursor-pointer hover:bg-stone-50 transition-colors font-medium">
            <Camera size={12} /> Take Photo
            <input type="file" accept="image/*" capture="environment" className="hidden"
              onChange={e => { handleFiles(e.target.files); e.target.value = ""; }} />
          </label>
          <label className="flex items-center gap-1.5 px-3 py-2 rounded-lg border border-stone-200 text-xs text-stone-600 cursor-pointer hover:bg-stone-50 transition-colors font-medium">
            <Upload size={12} /> File / PDF
            <input type="file" accept="image/*,application/pdf" multiple className="hidden"
              onChange={e => { handleFiles(e.target.files); e.target.value = ""; }} />
          </label>
          {hasScreenCapture && (
            <button type="button" onClick={handleScreenCapture}
              className="flex items-center gap-1.5 px-3 py-2 rounded-lg border border-stone-200 text-xs text-stone-600 hover:bg-stone-50 transition-colors font-medium">
              <ScreenShare size={12} /> Capture Screen
            </button>
          )}
        </div>
      </div>
      {attachments.length > 0 && (
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
          {attachments.map((att, idx) => (
            <div key={idx} className="relative group">
              {(() => {
                const url = att.previewUrl || att.sourceUrl;
                const isImg = isImageAtt(att, url);
                const isHtml = isHtmlAtt(att, url);
                const html = url ? htmlCache[url] : undefined;
                const active = previewDocUrl === url;
                const ring = active ? "border-[#4a6da7]" : "border-stone-200";
                if (isImg && url) {
                  return (
                    <button type="button" onClick={() => setPreviewDocUrl(active ? null : url)}
                      className={`h-20 rounded-xl overflow-hidden border w-full transition-colors ${ring}`}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={url} alt={att.name || att.file.name} className="w-full h-full object-cover" />
                    </button>
                  );
                }
                // HTML (e.g. the signed worksheet) — render a live, scaled-down
                // preview of the actual document as the thumbnail via srcDoc.
                if (isHtml && html) {
                  return (
                    <button type="button" onClick={() => url && setPreviewDocUrl(active ? null : url)}
                      className={`h-20 rounded-xl overflow-hidden border w-full bg-white relative transition-colors ${ring}`}>
                      <iframe
                        srcDoc={html}
                        title={att.name || att.file.name}
                        scrolling="no"
                        tabIndex={-1}
                        className="absolute top-0 left-0 border-0 pointer-events-none origin-top-left"
                        style={{ width: "300%", height: "300%", transform: "scale(0.3333)" }}
                      />
                    </button>
                  );
                }
                return (
                  <button type="button" onClick={() => url && setPreviewDocUrl(active ? null : url)}
                    className={`h-20 rounded-xl border w-full flex flex-col items-center justify-center gap-1 px-1 transition-colors ${active ? "border-[#4a6da7] bg-blue-50" : "border-stone-200 bg-stone-50 hover:bg-blue-50 hover:border-[#4a6da7]/40"}`}>
                    <FileIcon size={20} className="text-[#4a6da7]" />
                    <span className="text-[9px] text-stone-500 text-center leading-tight break-all line-clamp-2">{att.name || att.file.name}</span>
                  </button>
                );
              })()}
              <button type="button" onClick={() => removeAttachment(idx)}
                className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-white shadow border border-stone-200 flex items-center justify-center opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity z-10">
                <XIcon size={9} className="text-stone-600" />
              </button>
              <p className="text-[9px] text-stone-400 mt-0.5 text-center truncate">{att.sourceUrl ? "GM Claim" : formatFileSize(att.file.size)}</p>
            </div>
          ))}
        </div>
      )}
      {previewDocUrl && (
        <div className="mt-3 rounded-xl border border-[#4a6da7]/30 overflow-hidden bg-stone-50">
          {(() => {
            const previewAtt = attachments.find(a => (a.previewUrl || a.sourceUrl) === previewDocUrl);
            const isPreviewImg = previewAtt
              ? isImageAtt(previewAtt, previewDocUrl)
              : /\.(jpg|jpeg|png|webp|gif|heic)$/i.test(previewDocUrl);
            const isPreviewHtml = previewAtt ? isHtmlAtt(previewAtt, previewDocUrl) : /\.html?(\?|$)/i.test(previewDocUrl);
            const previewHtml = htmlCache[previewDocUrl];
            if (isPreviewImg) {
              // eslint-disable-next-line @next/next/no-img-element
              return <img src={previewDocUrl} alt="preview" className="max-w-full max-h-96 object-contain mx-auto block" />;
            }
            // HTML — render via srcDoc so it displays as a document regardless
            // of the Content-Type the storage server reports.
            if (isPreviewHtml && previewHtml) {
              return <iframe srcDoc={previewHtml} className="w-full h-96 border-0 bg-white" title="Document preview" />;
            }
            return <iframe src={previewDocUrl} className="w-full h-96 border-0" title="Document preview" />;
          })()}
        </div>
      )}
    </div>
  );

  // ── Shared: recurring commitment (Payment Requests only) ────────────────
  // Approved once by the EXCO and GM, then added to the recurring payments
  // library for the stated term rather than re-requested every period.
  const RecurringUI = requestMode ? (
    <div className="print:hidden">
      <label className="flex items-start gap-2.5 cursor-pointer">
        <input type="checkbox" className="mt-0.5 accent-[#4a6da7] w-4 h-4"
          checked={isRecurring} onChange={e => setIsRecurring(e.target.checked)} />
        <span>
          <span className="flex items-center gap-1.5 text-sm font-semibold text-stone-700">
            <RefreshCw size={13} className="text-[#4a6da7]" /> This is a recurring payment
          </span>
          <span className="block text-xs text-stone-400 mt-0.5">
            Once approved it is added to the recurring payments list for the term below, so it
            doesn&apos;t need requesting again each period.
          </span>
        </span>
      </label>

      {isRecurring && (
        <div className="mt-3 grid gap-3 sm:grid-cols-3 rounded-xl border border-[#dbe9fb] bg-[#f4f9ff] p-3">
          <div>
            <label className={mLabel}>How often</label>
            <select className={mInput} value={recurrence.frequency}
              onChange={e => setRecurrence(r => ({ ...r, frequency: e.target.value }))}>
              <option value="WEEKLY">Weekly</option>
              <option value="MONTHLY">Monthly</option>
              <option value="QUARTERLY">Quarterly</option>
              <option value="ANNUAL">Annually</option>
            </select>
          </div>
          <div>
            <label className={mLabel}>Starting</label>
            <input type="date" className={mInput} value={recurrence.start}
              onChange={e => setRecurrence(r => ({ ...r, start: e.target.value }))} />
          </div>
          <div>
            <label className={mLabel}>Until (end of term)</label>
            <input type="date" className={mInput} value={recurrence.end}
              onChange={e => setRecurrence(r => ({ ...r, end: e.target.value }))} />
          </div>
        </div>
      )}
    </div>
  ) : null;

  // ── Shared: e-signature UI ──────────────────────────────────────────────
  const SignatureUI = isFinanceAdmin ? (
    <div className="space-y-3 pt-3 border-t border-stone-100">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5">
          <PenLine size={14} className="text-[#4a6da7]" />
          <span className="text-sm font-semibold text-stone-700">Finance Executive E-Signature</span>
          {finSigData && <span className="text-[11px] text-green-600 font-medium">(captured)</span>}
        </div>
        <div className="flex gap-1">
          {(["draw", "upload"] as const).map(m => (
            <button key={m} type="button" onClick={() => setSigMode(m)}
              className={`text-[11px] px-2.5 py-1 rounded-lg border transition-colors capitalize ${sigMode === m ? "bg-[#4a6da7]/10 border-[#4a6da7]/30 text-[#4a6da7]" : "border-stone-200 text-stone-500 hover:bg-stone-50"}`}>
              {m}
            </button>
          ))}
        </div>
      </div>
      {sigMode === "draw" ? (
        <div className="space-y-2">
          <SignaturePad value={finSigData} onChange={setFinSigData} />
          {savedSig && (
            <button type="button" onClick={() => setFinSigData(savedSig)}
              className="text-xs text-[#4a6da7] border border-[#4a6da7]/30 px-2.5 py-1 rounded-lg hover:bg-blue-50 transition-colors flex items-center gap-1">
              <CheckCircle size={11} /> Use saved signature
            </button>
          )}
        </div>
      ) : (
        <label className="flex flex-col items-center justify-center border-2 border-dashed border-stone-200 rounded-xl p-5 bg-stone-50 cursor-pointer hover:border-[#4a6da7]/40 hover:bg-blue-50/30 transition-colors">
          <Upload size={18} className="text-stone-400 mb-1" />
          <span className="text-xs text-stone-500">Click to upload signature image</span>
          <input type="file" accept="image/*" className="hidden" onChange={handleSigUpload} />
        </label>
      )}
      {finSigData && (
        <div className="flex items-center gap-3 p-2.5 bg-green-50 border border-green-200 rounded-xl">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={finSigData} alt="signature preview" className="h-8 object-contain" />
          <span className="text-xs text-green-700 flex-1">Signature captured</span>
          <label className="flex items-center gap-1.5 text-xs text-stone-600 cursor-pointer shrink-0">
            <input type="checkbox" checked={saveSigForNext} onChange={e => setSaveSigForNext(e.target.checked)} className="accent-[#4a6da7]" />
            Save for next time
          </label>
        </div>
      )}
    </div>
  ) : null;

  // ── Mobile section content ──────────────────────────────────────────────
  const mobileSections: React.ReactNode[] = [

    // 0: Your Details
    <div key="s0" className="space-y-4">
      <div>
        <label className={mLabel}>Full Name <span className="text-red-400">*</span></label>
        <input className={mInput} value={form.applicant_name}
          onChange={e => setField("applicant_name", e.target.value)} placeholder="Your full name" />
      </div>
      <div>
        <label className={mLabel}>Email <span className="text-red-400">*</span></label>
        <input className={mInput} type="email" value={form.applicant_email}
          onChange={e => setField("applicant_email", e.target.value)} placeholder="your@email.com" />
      </div>
      <div>
        <label className={mLabel}>Date <span className="text-red-400">*</span></label>
        <input className={mInput} type="date" value={form.pvDate}
          onChange={e => setField("pvDate", e.target.value)} />
      </div>
    </div>,

    // 1: Payee & Payment
    <div key="s1" className="space-y-4">
      <div>
        <label className={mLabel}>Payable To <span className="text-red-400">*</span></label>
        <input className={mInput} value={form.payee_name}
          onChange={e => setField("payee_name", e.target.value)} placeholder="Full name or company" />
      </div>
      <div>
        <label className={mLabel}>Payment Method</label>
        <div className="relative">
          <select className={`${mInput} appearance-none pr-10 cursor-pointer`} value={form.payment_method}
            onChange={e => setField("payment_method", e.target.value)}>
            {PAYMENT_METHODS.map(m => <option key={m} value={m}>{m}</option>)}
          </select>
          <ChevronDown size={14} className="absolute right-4 top-1/2 -translate-y-1/2 text-stone-400 pointer-events-none" />
        </div>
      </div>
      {isCheque && (
        <div>
          <label className={mLabel}>Cheque No.</label>
          <input className={mInput} value={form.cheque_no}
            onChange={e => setField("cheque_no", e.target.value)} placeholder="Cheque number" />
        </div>
      )}
      {showBankAccount && <>
        <div>
          <label className={mLabel}>Payee Bank</label>
          <div className="relative">
            <select className={`${mInput} appearance-none pr-10 cursor-pointer`} value={form.payee_bank_name}
              onChange={e => setField("payee_bank_name", e.target.value)}>
              <option value="">— Select bank —</option>
              {bankOptionGroups(form.payee_bank_name).map(g => (
                <optgroup key={g.label} label={g.label}>
                  {g.names.map(b => <option key={b} value={b}>{b}</option>)}
                </optgroup>
              ))}
            </select>
            <ChevronDown size={14} className="absolute right-4 top-1/2 -translate-y-1/2 text-stone-400 pointer-events-none" />
          </div>
        </div>
        <div>
          <label className={mLabel}>Account Number {isCheque ? "" : <span className="text-red-400">*</span>}</label>
          <input className={mInput} value={form.payee_bank_acct}
            onChange={e => setField("payee_bank_acct", e.target.value)} placeholder="Bank account number" />
        </div>
      </>}
      {isJomPay && (
        <>
          <div>
            <label className={mLabel}>Biller Code</label>
            <input className={mInput} value={form.biller_code}
              onChange={e => setField("biller_code", e.target.value)} placeholder="JomPay biller code" />
          </div>
          <div>
            <label className={mLabel}>Ref-1</label>
            <input className={mInput} value={form.ref_no}
              onChange={e => setField("ref_no", e.target.value)} placeholder="Reference 1" />
          </div>
          <div>
            <label className={mLabel}>Ref-2 (optional)</label>
            <input className={mInput} value={form.ref_no_2}
              onChange={e => setField("ref_no_2", e.target.value)} placeholder="Reference 2" />
          </div>
        </>
      )}
    </div>,

    // 2: Ministry & Purpose
    <div key="s2" className="space-y-4">
      {pvType !== "HLE" && (
        <div>
          <label className={mLabel}>Ministry <span className="text-red-400">*</span></label>
          {pvType === "LSC" || pvType === "LGB" ? (
            <div className={`${mInput} text-stone-500 bg-stone-50`}>
              {pvType === "LSC" ? "Luther Study Centre" : "Lutheran Garden Berhad"}
            </div>
          ) : (
            <div className="relative">
              <select className={`${mInput} appearance-none pr-10 cursor-pointer`} value={form.ministry}
                onChange={e => { setField("ministry", e.target.value); setField("project", ""); }}>
                <option value="">— Select ministry —</option>
                {MINISTRIES.map(m => <option key={m} value={m}>{m}</option>)}
              </select>
              <ChevronDown size={14} className="absolute right-4 top-1/2 -translate-y-1/2 text-stone-400 pointer-events-none" />
            </div>
          )}
        </div>
      )}
      <div>
        <label className={mLabel}>Project {projectRequired
          ? <span className="text-red-400">*</span>
          : <span className="text-stone-300 font-normal normal-case">(optional)</span>}</label>
        {projectRequired && (
          <p className="text-[11px] text-stone-500 mb-1">
            {form.ministry} is not your portfolio — name the project this is charged to.
          </p>
        )}
        {form.ministry && projects.length > 0 ? (
          <div className="relative">
            <select className={`${mInput} appearance-none pr-10 cursor-pointer`} value={form.project}
              onChange={e => setField("project", e.target.value)}>
              <option value="">— Select project —</option>
              {projects.map(p => <option key={p} value={p}>{p}</option>)}
            </select>
            <ChevronDown size={14} className="absolute right-4 top-1/2 -translate-y-1/2 text-stone-400 pointer-events-none" />
          </div>
        ) : (
          <input className={mInput} disabled={!form.ministry} value={form.project}
            onChange={e => setField("project", e.target.value)}
            placeholder={form.ministry ? "No projects set up — type or leave blank" : "Select ministry first"} />
        )}
        {canManageProjects && form.ministry && (
          <a href={budgetManageUrl} target="_blank" className="text-[11px] text-[#4a6da7] hover:underline font-medium mt-1 inline-block">
            + Manage projects
          </a>
        )}
      </div>
      <div>
        <label className={mLabel}>Purpose <span className="text-red-400">*</span></label>
        <input className={mInput} value={form.purpose}
          onChange={e => setField("purpose", e.target.value)}
          placeholder="e.g. Monthly Cost of Living Allowance" />
      </div>
      {entitlements.length > 0 ? (
        isPersonalClaim && (
          <div>
            <label className={mLabel}>Entitlement</label>
            <select className={mInput} value={form.claim_category}
              onChange={e => chooseDefaultEntitlement(e.target.value)}>
              <option value="">— Select entitlement —</option>
              {entitlements.map(e => <option key={e.code} value={e.code}>{e.name}</option>)}
            </select>
            <p className="mt-1 text-[11px] text-stone-400">
              Fills the Type on each item below. One claim can draw on more than one —
              change any item&rsquo;s Type and it comes off that allowance instead.
            </p>
            <ClaimEntitlementNotes lines={form.line_items} entitlements={entitlements} />
          </div>
        )
      ) : (
        // An empty list means LCM does not employ you — pastors and parish
        // workers employed by their own congregation, former pastors, people
        // under another organisation within LCM. Saying nothing here would read
        // as a missing feature, and the honest answer is short.
        <div className="rounded-xl border border-[#dce9fb] bg-[#f5f9ff] px-3.5 py-2.5">
          <p className="text-[11px] leading-relaxed text-stone-600">
            <strong className="text-stone-700">You have no personal claim entitlement.</strong>{" "}
            Those belong to LCM&rsquo;s own payroll. This does not stop you claiming for LCM work
            &mdash; put it under the project it belongs to above, and the EXCO records the
            resolution that authorises it. Ask Finance if you are not sure which project.
          </p>
        </div>
      )}
      {canReferencePv && (
        <ReferenceFields form={form} setField={setField} earlierPvs={earlierPvs} compact />
      )}
    </div>,

    // 3: Claim Items
    <div key="s3" className="space-y-4">
      <datalist id="lcm-locations">
        {customLocations.map(l => <option key={l} value={l} />)}
      </datalist>

      {/* What kind of claim this is: General, Travel or Personal */}
      <div className={`grid gap-2 ${entitlements.length > 0 ? "grid-cols-2" : "grid-cols-1"}`}>
        <button type="button" onClick={chooseTravel}
          className={`flex items-center justify-center gap-2 py-3 rounded-xl border font-semibold text-sm transition-colors ${
            isTravelClaim ? "bg-[#7C4A0A] text-white border-transparent" : "border-[#7C4A0A] text-[#7C4A0A] bg-white"
          }`}>
          <Car size={15} /> Travel Claim
        </button>
        {entitlements.length > 0 && (
          <button type="button" onClick={choosePersonal}
            className={`flex items-center justify-center gap-2 py-3 rounded-xl border font-semibold text-sm transition-colors ${
              isPersonalClaim ? "bg-[#3C6E47] text-white border-transparent" : "border-[#3C6E47] text-[#3C6E47] bg-white"
            }`}>
            <Wallet size={15} /> Personal Claim
          </button>
        )}
      </div>
      <p className="text-[11px] text-stone-500 -mt-1">
        {isTravelClaim ? "Mileage and travel costs, itemised by journey."
          : isPersonalClaim ? "Drawn against your own allowance rather than a ministry budget."
          : "An ordinary payment from a ministry budget."}
      </p>

      {isTravelClaim ? (
        <div className="space-y-3">
          {travelItems.map((item, idx) => (
            <div key={idx} className="border border-stone-200 rounded-2xl p-4 space-y-3 bg-amber-50/30">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-stone-500 uppercase tracking-wide">Item {idx + 1}</span>
                {travelItems.length > 1 && (
                  <button type="button" onClick={() => removeTravelItem(idx)} className="text-stone-300 hover:text-red-400 p-1 transition-colors">
                    <Trash2 size={14} />
                  </button>
                )}
              </div>
              <div>
                <label className={mLabel}>Date</label>
                <input type="date" className={mInput} value={item.date || form.pvDate}
                  onChange={e => updateTravelItem(idx, { date: e.target.value })} />
              </div>
              <div>
                <label className={mLabel}>Type</label>
                <div className="relative">
                  <select className={`${mInput} appearance-none pr-10 cursor-pointer`} value={item.travel_type}
                    onChange={e => updateTravelItem(idx, { travel_type: e.target.value as TravelType | "", description: "", from: "", to: "", km: 0, amount: 0 })}>
                    <option value="">— Select type —</option>
                    {TRAVEL_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
                  </select>
                  <ChevronDown size={14} className="absolute right-4 top-1/2 -translate-y-1/2 text-stone-400 pointer-events-none" />
                </div>
              </div>
              {item.travel_type === "mileage" ? <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div>
                    <label className={mLabel}>From</label>
                    <input list="lcm-locations" className={mInput} placeholder="From" value={item.from}
                      onChange={e => updateTravelItem(idx, { from: e.target.value })} />
                  </div>
                  <div>
                    <label className={mLabel}>To</label>
                    <input list="lcm-locations" className={mInput} placeholder="To" value={item.to}
                      onChange={e => updateTravelItem(idx, { to: e.target.value })} />
                  </div>
                </div>
                <div>
                  <label className={mLabel}>Distance (km)</label>
                  <input type="number" min="0" step="0.1" className={mInput} placeholder="0"
                    value={item.km || ""}
                    onChange={e => updateTravelItem(idx, { km: Number(e.target.value) })} />
                  {item.km > 0 && (
                    <p className="text-xs text-[#7C4A0A] font-semibold mt-1.5">
                      = RM {(item.km * MILEAGE_RATE).toFixed(2)} (RM{MILEAGE_RATE.toFixed(2)}/km)
                    </p>
                  )}
                </div>
              </> : item.travel_type ? <>
                <div>
                  <label className={mLabel}>Description</label>
                  <input className={mInput} value={item.description}
                    placeholder={
                      item.travel_type === "petrol"  ? "e.g. Petrol — Tapah to Cameron Highlands"
                      : item.travel_type === "train"   ? "e.g. KL Sentral → Ipoh (KTM)"
                      : item.travel_type === "grab"    ? "e.g. Grab — Luther Centre to KLIA"
                      : item.travel_type === "other"   ? "e.g. Toll and parking, Ipoh trip"
                      : "e.g. KL → Kota Kinabalu (AirAsia)"
                    }
                    onChange={e => updateTravelItem(idx, { description: e.target.value })} />
                </div>
                <div>
                  <label className={mLabel}>Amount (RM)</label>
                  <input type="number" min="0" step="0.01" className={mInput} placeholder="0.00"
                    value={item.amount || ""}
                    onChange={e => updateTravelItem(idx, { amount: Number(e.target.value) })} />
                </div>
              </> : null}
            </div>
          ))}
          <button type="button" onClick={addTravelItem}
            className="w-full flex items-center justify-center gap-2 py-3.5 border-2 border-dashed border-stone-200 rounded-2xl text-sm text-stone-400 hover:border-stone-300 hover:text-stone-500 transition-colors">
            <Plus size={14} /> Add travel item
          </button>
          <button type="button" onClick={() => setShowLocationMgr(s => !s)}
            className="text-xs text-[#7C4A0A] hover:underline font-medium w-full text-center py-1">
            {showLocationMgr ? "Close location editor" : "Edit location suggestions"}
          </button>
          {showLocationMgr && (
            <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl space-y-2">
              <p className="text-[11px] font-semibold text-amber-900">Location suggestions</p>
              <div className="flex flex-wrap gap-1.5">
                {customLocations.map(loc => (
                  <span key={loc} className="flex items-center gap-1 text-xs bg-white border border-stone-200 px-2 py-0.5 rounded-full">
                    {loc}
                    <button type="button" onClick={() => removeLocation(loc)} className="text-stone-300 hover:text-red-400 ml-0.5"><XIcon size={9} /></button>
                  </span>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <input value={newLocation} onChange={e => setNewLocation(e.target.value)}
                  onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); addLocation(); } }}
                  placeholder="Add new location…"
                  className="flex-1 text-xs border-b border-amber-300 bg-transparent outline-none py-1 focus:border-[#7C4A0A] placeholder:text-stone-300" />
                <button type="button" onClick={addLocation} className="text-xs text-[#7C4A0A] font-semibold hover:underline shrink-0">+ Add</button>
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {form.line_items.map((item, idx) => (
            <div key={idx} className="border border-stone-200 rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-stone-500 uppercase tracking-wide">Item {idx + 1}</span>
                {form.line_items.length > 1 && (
                  <button type="button" onClick={() => removeLineItem(idx)} className="text-stone-300 hover:text-red-400 p-1 transition-colors">
                    <Trash2 size={14} />
                  </button>
                )}
              </div>
              <div>
                <label className={mLabel}>Date</label>
                <input type="date" className={mInput} value={item.date || form.pvDate}
                  onChange={e => updateLineItem(idx, "date", e.target.value)} />
              </div>
              {isPersonalClaim && (
                <div>
                  <label className={mLabel}>Type <span className="text-red-400">*</span></label>
                  <select className={mInput} value={item.claim_code ?? ""}
                    onChange={e => updateLineItem(idx, "claim_code", e.target.value)}>
                    <option value="">— Select entitlement —</option>
                    {entitlements.map(ent => <option key={ent.code} value={ent.code}>{ent.name}</option>)}
                  </select>
                </div>
              )}
              <div>
                <label className={mLabel}>Description</label>
                <textarea rows={1} className={`${mInput} resize-none overflow-hidden leading-snug`} value={item.description}
                  placeholder="Description of item / service"
                  onChange={e => { updateLineItem(idx, "description", e.target.value); e.target.style.height = "auto"; e.target.style.height = e.target.scrollHeight + "px"; }}
                  onFocus={e => { e.target.style.height = "auto"; e.target.style.height = e.target.scrollHeight + "px"; }} />
              </div>
              <div>
                <label className={mLabel}>Amount (RM)</label>
                <input type="number" min="0" step="0.01" className={mInput} placeholder="0.00"
                  value={item.amount || ""}
                  onChange={e => updateLineItem(idx, "amount", e.target.value)} />
              </div>
            </div>
          ))}
          <button type="button" onClick={addLineItem}
            className="w-full flex items-center justify-center gap-2 py-3.5 border-2 border-dashed border-stone-200 rounded-2xl text-sm text-stone-400 hover:border-stone-300 hover:text-stone-500 transition-colors">
            <Plus size={14} /> Add item
          </button>
        </div>
      )}

      {displayAmount > 0 && (
        <div className="flex items-center justify-between p-3.5 bg-stone-50 rounded-xl border border-stone-100">
          <span className="text-sm text-stone-600">Total</span>
          <span className="text-base font-bold text-stone-800">{formatCurrency(displayAmount)}</span>
        </div>
      )}
      {displayAmount > 0 && (
        <div className="flex items-start gap-2 p-3 bg-blue-50 border border-blue-100 rounded-xl text-xs text-blue-700">
          <Info size={13} className="mt-0.5 shrink-0" />
          <span><strong>Approval:</strong> {loa.label} — {loa.required} signatory{loa.required > 1 ? "ies" : ""} needed.</span>
        </div>
      )}
    </div>,

    // 4: Supporting Documents
    <div key="s4" className="space-y-4">
      {RecurringUI}
      {AttachmentsUI}
    </div>,

    // 5: Declaration
    <div key="s5" className="space-y-4">
      <p className="text-xs text-stone-500 leading-relaxed bg-stone-50 p-3 rounded-xl border border-stone-100">
        I hereby declare that the information provided is true and accurate, and that this payment is for legitimate
        church-related expenses in accordance with LCM&apos;s financial policies.
      </p>
      <div>
        <label className={mLabel}>Signature <span className="text-red-400">*</span></label>
        <SignaturePad value={applicantSigData} onChange={setApplicantSigData} />
        <p className="text-[11px] text-stone-400 mt-1.5 px-0.5">Sign above with your finger</p>
      </div>
      <label className="flex items-start gap-3 cursor-pointer p-3 bg-stone-50 rounded-xl border border-stone-100">
        <input type="checkbox" className="mt-0.5 accent-[#4a6da7] w-4 h-4 shrink-0"
          checked={form.sig_applicant_confirm}
          onChange={e => setField("sig_applicant_confirm", e.target.checked)} />
        <span className="text-sm text-stone-600">I confirm the above declaration and that all details are correct</span>
      </label>
      {SignatureUI}
    </div>,
  ];

  // ── MOBILE RENDER ───────────────────────────────────────────────────────
  if (isMobile) {
    return (
      <div className="min-h-screen bg-stone-50">
        {/* Sticky progress header */}
        <div className="sticky top-0 z-10 bg-white border-b border-stone-100 px-4 py-3 shadow-sm">
          <div className="flex items-center gap-2">
            <h1 className="text-base font-bold text-stone-800">
              {requestMode ? "New Payment Request" : "Submit Payment Voucher"}
            </h1>
            {pvType === "BAM" && <span className="text-xs font-bold px-2 py-0.5 rounded border border-stone-800 text-stone-800">BAM (MAYBANK)</span>}
            {pvType === "LSC" && <span className="text-xs font-bold px-2 py-0.5 rounded border border-stone-800 text-stone-800">LSC (RHB)</span>}
            {pvType === "HLE" && <span className="text-xs font-bold px-2 py-0.5 rounded border border-stone-800 text-stone-800">Highlands (MAYBANK)</span>}
            {pvType === "LGB" && <span className="text-xs font-bold px-2 py-0.5 rounded border border-stone-800 text-stone-800">LGB (HONG LEONG)</span>}
          </div>
          <div className="flex gap-1 mt-2.5">
            {SECTION_TITLES.map((_, i) => (
              <div key={i} className={`h-1.5 flex-1 rounded-full transition-colors ${
                sectionComplete[i] ? "bg-[#4a6da7]" : i === openSection ? "bg-[#4a6da7]/40" : "bg-stone-200"
              }`} />
            ))}
          </div>
        </div>

        <form onSubmit={handleSubmit}>
          {typeRestricted && (
            <div className="mx-4 mt-4 flex items-center gap-3 px-4 py-3 bg-amber-50 border border-amber-200 rounded-xl text-sm">
              <span className="text-amber-700 flex-1 text-xs">The form type in your link isn&apos;t available to your account — showing the general LCM form instead.</span>
              <button type="button" onClick={() => setTypeRestricted(false)} className="text-amber-500 text-xs shrink-0">Dismiss</button>
            </div>
          )}
          {!isFinanceAdmin && userRole === "" && form.applicant_email && (
            <div className="mx-4 mt-4 px-4 py-3 bg-stone-50 border border-stone-200 rounded-xl text-xs text-stone-600">
              You&apos;re submitting as <strong>{form.applicant_email}</strong>. Check on this and any other
              submissions under <strong>My PVs</strong>, signing in with this same email.
            </div>
          )}
          {claimBanner && (
            claimBlocked ? (
              <div className="mx-4 mt-4 flex items-start gap-3 px-4 py-3 bg-amber-50 border border-amber-300 rounded-xl text-sm">
                <span className="text-amber-700 font-semibold shrink-0">🔒 {claimBanner.claim_no || "GM Claim"}</span>
                <span className="text-amber-900 flex-1 text-xs">{claimBlocked}</span>
              </div>
            ) : (
              <div className="mx-4 mt-4 flex items-center gap-3 px-4 py-3 bg-green-50 border border-green-200 rounded-xl text-sm">
                <span className="text-green-700 font-semibold shrink-0">📋 {claimBanner.claim_no || "GM Claim"}</span>
                <span className="text-green-800 flex-1 text-xs">Creating PV for GM Claim — Claimant: <strong>{claimBanner.claimant}</strong></span>
                <button type="button" onClick={() => setClaimBanner(null)} className="text-green-400 text-xs shrink-0">Clear</button>
              </div>
            )
          )}
          {prBanner && (
            <div className="mx-4 mt-4 flex items-center gap-3 px-4 py-3 bg-blue-50 border border-blue-200 rounded-xl text-sm">
              <span className="text-blue-600 font-semibold shrink-0">📋 {prBanner.request_no}</span>
              <span className="text-blue-800 flex-1 text-xs">Raising PV for: <strong>{prBanner.title}</strong></span>
              <button type="button" onClick={() => setPrBanner(null)} className="text-blue-400 text-xs shrink-0">Clear</button>
            </div>
          )}
          {worksheetBanner && (
            <div className="mx-4 mt-4 flex items-center gap-3 px-4 py-3 bg-green-50 border border-green-200 rounded-xl text-sm">
              <span className="text-green-700 font-semibold shrink-0">🖊 {worksheetBanner.worksheet_no}</span>
              <span className="text-green-800 flex-1 text-xs">Raising PV for worksheet — <strong>{worksheetBanner.worker_name}</strong>. Signed worksheet attached.</span>
              <button type="button" onClick={() => setWorksheetBanner(null)} className="text-green-400 text-xs shrink-0">Clear</button>
            </div>
          )}

          <div className="p-4 space-y-3 pb-10">
            {SECTION_TITLES.map((title, i) => (
              <div key={i} className="bg-white rounded-2xl border border-stone-200 overflow-hidden shadow-sm">
                <button
                  type="button"
                  onClick={() => setOpenSection(openSection === i ? -1 : i)}
                  className="w-full flex items-center gap-3 px-4 py-4 text-left"
                >
                  <div className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 ${
                    sectionComplete[i]
                      ? "bg-green-500 text-white"
                      : i === openSection
                        ? "bg-[#4a6da7] text-white"
                        : "bg-stone-100 text-stone-500"
                  } text-xs font-bold transition-colors`}>
                    {sectionComplete[i] ? <CheckCircle size={14} /> : i + 1}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-semibold text-stone-800">{title}</div>
                    {openSection !== i && (
                      <div className="text-xs text-stone-400 truncate mt-0.5">{sectionSummary[i]}</div>
                    )}
                  </div>
                  <ChevronDown size={16} className={`text-stone-400 transition-transform shrink-0 ${openSection === i ? "rotate-180" : ""}`} />
                </button>

                {openSection === i && (
                  <div className="px-4 pb-5 border-t border-stone-100">
                    <div className="pt-4">{mobileSections[i]}</div>
                    {i < SECTION_TITLES.length - 1 && (
                      <button type="button" onClick={() => setOpenSection(i + 1)}
                        className="mt-4 w-full py-3 rounded-xl bg-stone-100 text-stone-700 text-sm font-semibold hover:bg-stone-200 transition-colors">
                        Next: {SECTION_TITLES[i + 1]} →
                      </button>
                    )}
                  </div>
                )}
              </div>
            ))}

            {/* Submit area */}
            <div className="space-y-3 pt-1">
              {displayAmount > 0 && (
                <div className="flex items-center justify-between px-4 py-3 bg-stone-50 rounded-xl border border-stone-100">
                  <span className="text-sm text-stone-500">Total Amount</span>
                  <span className="text-base font-bold text-stone-800">{formatCurrency(displayAmount)}</span>
                </div>
              )}
              {error && <div className="px-4 py-3 bg-red-50 border border-red-200 rounded-xl text-sm text-red-700">{error}</div>}
              {success && <div className="px-4 py-3 bg-green-50 border border-green-200 rounded-xl text-sm text-green-700 font-medium">{success}</div>}
              <button type="submit" disabled={submitting || !!claimBlocked}
                className="w-full py-4 bg-[#4a6da7] hover:bg-[#3d5a8e] text-white text-sm font-semibold rounded-xl shadow-sm transition-colors disabled:opacity-60 disabled:cursor-not-allowed">
                {submitting ? "Submitting…" : requestMode ? "Submit Payment Request" : "Submit Payment Voucher"}
              </button>
            </div>
          </div>
        </form>
      </div>
    );
  }

  // ── DESKTOP RENDER ──────────────────────────────────────────────────────
  const isBuildingManagerRole = userRole === "BUILDING_MANAGER";
  const canSubmitBAM = isFinanceAdmin || isBuildingManagerRole;

  return (
    <div className="p-4 md:p-6 max-w-3xl mx-auto">
      <div className="mb-5">
        <h1 className="text-xl font-bold text-stone-800">
          {requestMode ? "New Payment Request" : "Submit Payment Voucher"}
        </h1>
        <p className="text-xs text-stone-400 mt-0.5">
          {requestMode
            ? "Your ministry's EXCO verifies this first, then the General Manager approves and instructs Finance to pay"
            : "Fill in all required fields and submit for Finance review"}
        </p>
      </div>

      {requestMode && (
        <div className="mb-5 rounded-xl border border-[#dbe9fb] bg-[#f4f9ff] px-4 py-3 text-xs text-stone-600">
          <strong className="text-stone-700">This is a payment request, not a voucher.</strong> Ministry
          expenses are verified by the ministry&apos;s own standing committee before they reach the
          finance desk. Once the EXCO verifies and the General Manager approves, Finance raises the
          payment voucher and makes the transfer — you can follow it under{" "}
          <Link href="/payment-requests" className="font-medium text-[#4a6da7] underline">My Payment Requests</Link>.
        </div>
      )}

      {/* PV Type toggle — Finance Exec can choose; Building Manager is locked to BAM */}
      {canSubmitBAM && (
        <div className="mb-5 flex flex-wrap items-center gap-2">
          {!isBuildingManagerRole && (
            <button type="button" onClick={() => setPvType("LCM")}
              className={`px-4 py-2 rounded-xl text-sm font-semibold border transition-colors ${pvType === "LCM" ? "bg-[#4a6da7] text-white border-[#4a6da7]" : "bg-white text-stone-600 border-stone-300 hover:border-[#4a6da7]"}`}>
              LCM PV
            </button>
          )}
          <button type="button" onClick={() => { setPvType("BAM"); setForm(f => ({ ...f, ministry: f.ministry || "Property" })); }}
            className={`px-4 py-2 rounded-xl text-sm font-semibold border transition-colors ${pvType === "BAM" ? "bg-[#4a6da7] text-white border-[#4a6da7]" : "bg-white text-stone-600 border-stone-300 hover:border-[#4a6da7]"}`}>
            BAM PV <span className="text-[10px] opacity-80">(MAYBANK)</span>
          </button>
          {!isBuildingManagerRole && (
            <button type="button" onClick={() => { setPvType("LSC"); setForm(f => ({ ...f, ministry: "Luther Study Centre" })); }}
              className={`px-4 py-2 rounded-xl text-sm font-semibold border transition-colors ${pvType === "LSC" ? "bg-[#4a6da7] text-white border-[#4a6da7]" : "bg-white text-stone-600 border-stone-300 hover:border-[#4a6da7]"}`}>
              LSC <span className="text-[10px] opacity-80">(RHB)</span>
            </button>
          )}
          {!isBuildingManagerRole && (
            <button type="button" onClick={() => { setPvType("HLE"); setForm(f => ({ ...f, ministry: "" })); }}
              className={`px-4 py-2 rounded-xl text-sm font-semibold border transition-colors ${pvType === "HLE" ? "bg-[#4a6da7] text-white border-[#4a6da7]" : "bg-white text-stone-600 border-stone-300 hover:border-[#4a6da7]"}`}>
              Highlands <span className="text-[10px] opacity-80">(MAYBANK)</span>
            </button>
          )}
          {!isBuildingManagerRole && (
            <button type="button" onClick={() => { setPvType("LGB"); setForm(f => ({ ...f, ministry: "Lutheran Garden Berhad" })); }}
              className={`px-4 py-2 rounded-xl text-sm font-semibold border transition-colors ${pvType === "LGB" ? "bg-[#4a6da7] text-white border-[#4a6da7]" : "bg-white text-stone-600 border-stone-300 hover:border-[#4a6da7]"}`}>
              LGB <span className="text-[10px] opacity-80">(HONG LEONG)</span>
            </button>
          )}
          <button type="button" onClick={copyShareLink}
            title="Copy a shareable link that opens this form pre-set to the selected type"
            className="ml-1 flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border border-dashed border-stone-300 text-stone-500 hover:border-[#4a6da7] hover:text-[#4a6da7] transition-colors">
            {linkCopied ? <><CheckCircle size={13} className="text-green-600" /> Copied!</> : <><Link2 size={13} /> Copy link</>}
          </button>
        </div>
      )}

      {typeRestricted && (
        <div className="mb-4 flex items-center gap-3 px-4 py-3 bg-amber-50 border border-amber-200 rounded-xl text-sm">
          <span className="text-amber-700 flex-1">The form type in your link isn&apos;t available to your account — showing the general LCM form instead.</span>
          <button type="button" onClick={() => setTypeRestricted(false)} className="text-amber-500 hover:text-amber-700 text-xs shrink-0">Dismiss</button>
        </div>
      )}
      {!isFinanceAdmin && userRole === "" && form.applicant_email && (
        <div className="mb-4 px-4 py-3 bg-stone-50 border border-stone-200 rounded-xl text-sm text-stone-600">
          You&apos;re submitting as <strong>{form.applicant_email}</strong>. You can check on this and any other
          submissions you make under <strong>My PVs</strong>, using this same email to sign in.
        </div>
      )}
      {claimBanner && (
        claimBlocked ? (
          <div className="mb-4 flex items-start gap-3 px-4 py-3 bg-amber-50 border border-amber-300 rounded-xl text-sm">
            <span className="text-amber-700 font-semibold shrink-0">🔒 {claimBanner.claim_no || "GM Claim"}</span>
            <span className="text-amber-900 flex-1">{claimBlocked}</span>
          </div>
        ) : (
          <div className="mb-4 flex items-center gap-3 px-4 py-3 bg-green-50 border border-green-200 rounded-xl text-sm">
            <span className="text-green-700 font-semibold shrink-0">📋 {claimBanner.claim_no || "GM Claim"}</span>
            <span className="text-green-800 flex-1">Creating PV for GM Claim — Claimant: <strong>{claimBanner.claimant}</strong></span>
            <button type="button" onClick={() => setClaimBanner(null)} className="text-green-400 hover:text-green-600 text-xs">Clear</button>
          </div>
        )
      )}
      {prBanner && (
        <div className="mb-4 flex items-center gap-3 px-4 py-3 bg-blue-50 border border-blue-200 rounded-xl text-sm">
          <span className="text-blue-600 font-semibold shrink-0">📋 {prBanner.request_no}</span>
          <span className="text-blue-800 flex-1">Raising PV for: <strong>{prBanner.title}</strong></span>
          <button type="button" onClick={() => setPrBanner(null)} className="text-blue-400 hover:text-blue-600 text-xs">Clear</button>
        </div>
      )}
      {worksheetBanner && (
        <div className="mb-4 flex items-center gap-3 px-4 py-3 bg-green-50 border border-green-200 rounded-xl text-sm">
          <span className="text-green-700 font-semibold shrink-0">🖊 {worksheetBanner.worksheet_no}</span>
          <span className="text-green-800 flex-1">Raising PV for worksheet — <strong>{worksheetBanner.worker_name}</strong>. Signed worksheet attached as supporting document.</span>
          <button type="button" onClick={() => setWorksheetBanner(null)} className="text-green-400 hover:text-green-600 text-xs">Clear</button>
        </div>
      )}

      <form onSubmit={handleSubmit}>
        <div className="bg-white border border-stone-300 shadow-md rounded-sm print:shadow-none">

          {/* Header */}
          <div className="flex items-start justify-between px-6 pt-5 pb-4 border-b-2 border-stone-800">
            <div className="flex items-center gap-3">
              <LutherRose size={70} />
              <div className="hidden sm:block">
                {pvType === "HLE" ? (
                  <>
                    <div className="text-[10px] font-bold text-stone-600 uppercase tracking-wide">Highlands Lakeview Enterprises Sdn. Bhd.</div>
                    <div className="text-[9px] text-stone-400">Managed by Lutheran Church in Malaysia</div>
                  </>
                ) : pvType === "LGB" ? (
                  <>
                    <div className="text-[10px] font-bold text-stone-600 uppercase tracking-wide">Lutheran Garden Berhad</div>
                    <div className="text-[9px] text-stone-400">Managed by Lutheran Church in Malaysia</div>
                  </>
                ) : pvType === "LSC" ? (
                  <>
                    <div className="text-[10px] font-bold text-stone-600 uppercase tracking-wide">Lutheran Church in Malaysia</div>
                    <div className="text-[9px] text-stone-400">Luther Study Centre</div>
                  </>
                ) : (
                  <>
                    <div className="text-[10px] font-bold text-stone-600 uppercase tracking-wide">Lutheran Church in Malaysia</div>
                    <div className="text-[9px] text-stone-400">马来西亚基督教信义会</div>
                  </>
                )}
              </div>
            </div>
            <div className="text-right flex flex-col items-end gap-1">
              <table className="border border-stone-800 text-xs">
                <tbody>
                  <tr><td className="border border-stone-800 px-2 py-1 font-bold bg-stone-50" colSpan={2}>For Office Use Only:</td></tr>
                  <tr>
                    <td className="border border-stone-800 px-2 py-1 text-stone-600 whitespace-nowrap">Ref No:</td>
                    <td className="border border-stone-800 px-2 py-1 text-stone-400 italic">(auto-generated)</td>
                  </tr>
                  <tr>
                    <td className="border border-stone-800 px-2 py-1 text-stone-600">A/C Code:</td>
                    <td className="border border-stone-800 px-2 py-1 min-w-[90px]" />
                  </tr>
                </tbody>
              </table>
              {pvType === "BAM" && (
                <div className="border-2 border-stone-800 text-center min-w-[90px]">
                  <div className="text-2xl font-black text-stone-900 px-3 py-1">BAM</div>
                  <div className="text-[10px] font-bold text-stone-700 border-t border-stone-800 px-2 py-0.5">(MAYBANK)</div>
                </div>
              )}
              {pvType === "LSC" && (
                <div className="border-2 border-stone-800 text-center min-w-[90px]">
                  <div className="text-2xl font-black text-stone-900 px-3 py-1">LSC</div>
                  <div className="text-[10px] font-bold text-stone-700 border-t border-stone-800 px-2 py-0.5">(RHB)</div>
                </div>
              )}
              {pvType === "HLE" && (
                <div className="border-2 border-stone-800 text-center min-w-[90px]">
                  <div className="text-lg font-black text-stone-900 px-3 py-1 leading-tight">HLE</div>
                  <div className="text-[10px] font-bold text-stone-700 border-t border-stone-800 px-2 py-0.5">(MAYBANK)</div>
                </div>
              )}
              {/* LGB had a tab and a header line but no stamp, so the one place
                  the voucher says which account it is drawn on was blank for it
                  alone. */}
              {pvType === "LGB" && (
                <div className="border-2 border-stone-800 text-center min-w-[90px]">
                  <div className="text-2xl font-black text-stone-900 px-3 py-1">LGB</div>
                  <div className="whitespace-nowrap border-t border-stone-800 px-2 py-0.5 text-[10px] font-bold text-stone-700">(HONG LEONG)</div>
                </div>
              )}
            </div>
          </div>

          {/* Bilingual title */}
          <div className="text-center py-3 border-b-2 border-stone-800 px-4">
            {pvType === "HLE" ? (
              <p className="text-xs font-bold uppercase tracking-wide leading-relaxed">
                HIGHLANDS LAKEVIEW ENTERPRISES SDN. BHD. (REIMBURSEMENT CLAIM FORM / PAYMENT VOUCHER)
              </p>
            ) : pvType === "LSC" ? (
              <>
                <p className="text-xs font-bold uppercase tracking-wide leading-relaxed">
                  LUTHERAN CHURCH IN MALAYSIA — LUTHER STUDY CENTRE (REIMBURSEMENT CLAIM FORM / PAYMENT VOUCHER)
                </p>
                <p className="text-xs font-bold mt-0.5">马来西亚基督教信义会 — 路德研究中心（费用报销 / 付款凭证表格）</p>
              </>
            ) : (
              <>
                <p className="text-xs font-bold uppercase tracking-wide leading-relaxed">
                  LUTHERAN CHURCH IN MALAYSIA (REIMBURSEMENT CLAIM FORM / PAYMENT VOUCHER)
                </p>
                <p className="text-xs font-bold mt-0.5">马来西亚基督教信义会（费用报销 / 付款凭证表格）</p>
              </>
            )}
          </div>

          {/* Main form fields */}
          <div className="px-3 sm:px-6 py-4 space-y-0">
            <Row label="Applicant 申请者" sublabel="Full name of submitter">
              <input className={uline} value={form.applicant_name}
                onChange={e => setField("applicant_name", e.target.value)} placeholder="Your full name" required />
              <div className="shrink-0 flex items-end gap-2 whitespace-nowrap">
                <span className="text-sm font-semibold text-stone-700">Date 日期:</span>
                <input type="date" className={`${uline} w-36`} value={form.pvDate}
                  onChange={e => setField("pvDate", e.target.value)} required />
              </div>
            </Row>

            <Row label="Email 电邮">
              <input className={uline} type="email" value={form.applicant_email}
                onChange={e => setField("applicant_email", e.target.value)} placeholder="applicant@lcm.org.my" required />
            </Row>

            <Row label="Payable to 付给" sublabel="Person or company to be paid">
              <input className={uline} value={form.payee_name}
                onChange={e => setField("payee_name", e.target.value)} placeholder="Full name / company name" required />
            </Row>

            <Row label="Payment Method 付款方式">
              <InlineSelect value={form.payment_method} onChange={v => setField("payment_method", v)}>
                {PAYMENT_METHODS.map(m => <option key={m} value={m}>{m}</option>)}
              </InlineSelect>
            </Row>

            {isCheque && (
              <Row label="Cheque No. 支票号码">
                <input className={uline} value={form.cheque_no}
                  onChange={e => setField("cheque_no", e.target.value)} placeholder="Cheque number" />
              </Row>
            )}
            {showBankAccount && (
              <Row label="Payee Bank A/C No 收款人账户号码">
                <InlineSelect value={form.payee_bank_name} onChange={v => setField("payee_bank_name", v)} className="max-w-[180px]">
                  <option value="">— Select bank —</option>
                  {bankOptionGroups(form.payee_bank_name).map(g => (
                    <optgroup key={g.label} label={g.label}>
                      {g.names.map(b => <option key={b} value={b}>{b}</option>)}
                    </optgroup>
                  ))}
                </InlineSelect>
                <span className="text-stone-400 text-xs shrink-0">A/C:</span>
                <input className={`${uline} flex-1`} value={form.payee_bank_acct}
                  onChange={e => setField("payee_bank_acct", e.target.value)} placeholder="Account number" required={!isCheque} />
              </Row>
            )}
            {isJomPay && (
              <>
                <Row label="Biller Code 账单代码">
                  <input className={uline} value={form.biller_code}
                    onChange={e => setField("biller_code", e.target.value)} placeholder="JomPay biller code" />
                </Row>
                <Row label="Ref-1">
                  <input className={uline} value={form.ref_no}
                    onChange={e => setField("ref_no", e.target.value)} placeholder="Reference 1" />
                </Row>
                <Row label="Ref-2 (optional)">
                  <input className={uline} value={form.ref_no_2}
                    onChange={e => setField("ref_no_2", e.target.value)} placeholder="Reference 2" />
                </Row>
              </>
            )}

            {pvType !== "HLE" && (
              <Row label="Ministry 事工" sublabel="Select ministry / department">
                {pvType === "LSC" ? (
                  <span className={`${uline} text-stone-500`}>Luther Study Centre</span>
                ) : (
                  <InlineSelect value={form.ministry} onChange={v => { setField("ministry", v); setField("project", ""); }}>
                    <option value="">— Select ministry —</option>
                    {MINISTRIES.map(m => <option key={m} value={m}>{m}</option>)}
                  </InlineSelect>
                )}
              </Row>
            )}

            <Row label={projectRequired ? "Project 计划 *" : "Project 计划"}
                 sublabel={projectRequired
                   ? `Required — ${form.ministry} is not your portfolio`
                   : "Sub-project or budget code"}>
              {form.ministry ? (
                projects.length > 0 ? (
                  <div className="flex-1 flex items-end gap-2">
                    <InlineSelect value={form.project} onChange={v => setField("project", v)}>
                      <option value="">{projectRequired ? "— Select project —" : "— Select project (optional) —"}</option>
                      {projects.map(p => <option key={p} value={p}>{p}</option>)}
                    </InlineSelect>
                    {canManageProjects && (
                      <a href={budgetManageUrl} target="_blank" className="shrink-0 text-[10px] text-[#4a6da7] hover:underline whitespace-nowrap font-medium">+ Manage</a>
                    )}
                  </div>
                ) : (
                  <div className="flex-1 flex items-end gap-2">
                    <input className={`${uline} flex-1`} value={form.project}
                      onChange={e => setField("project", e.target.value)} placeholder="No projects set up yet — type or leave blank" />
                    {canManageProjects && (
                      <a href={budgetManageUrl} target="_blank" className="shrink-0 text-[10px] text-[#4a6da7] hover:underline whitespace-nowrap font-medium">+ Add projects</a>
                    )}
                  </div>
                )
              ) : (
                <input className={uline} disabled placeholder="Select ministry first" />
              )}
            </Row>

            <Row label="Purpose 用途" sublabel="Describe what this payment is for">
              <input className={uline} value={form.purpose}
                onChange={e => setField("purpose", e.target.value)} placeholder="e.g. Monthly Cost of Living Allowance" required />
            </Row>

            {isPersonalClaim && entitlements.length > 0 && (
              <Row label="Entitlement" sublabel="Fills the Type on each item; an item can draw on another">
                <div className="flex-1">
                  <select className={`${uline} w-full`} value={form.claim_category}
                    onChange={e => chooseDefaultEntitlement(e.target.value)}>
                    <option value="">— Select entitlement —</option>
                    {entitlements.map(e => <option key={e.code} value={e.code}>{e.name}</option>)}
                  </select>
                  <ClaimEntitlementNotes lines={form.line_items} entitlements={entitlements} />
                </div>
              </Row>
            )}

            {canReferencePv && (
              <Row label="Relates to PV" sublabel="Only if this corrects or follows an earlier voucher">
                <ReferenceFields form={form} setField={setField} earlierPvs={earlierPvs} />
              </Row>
            )}
          </div>

          {/* Particulars table */}
          <div className="px-3 sm:px-6 pb-2">
            <div className="flex items-center justify-between mb-2 mt-1">
              <p className="text-xs font-semibold text-stone-500">
                Particulars of Claim / Payment
                <span className="text-stone-400 font-normal ml-1">(Please attach relevant Receipts / Invoices / Bills)</span>
              </p>
              <div className="flex items-center gap-2 shrink-0 ml-3">
                <button type="button" onClick={chooseTravel}
                  className={`flex items-center gap-1 text-[11px] font-semibold px-2.5 py-1 rounded-full border transition-colors ${
                    isTravelClaim ? "bg-[#7C4A0A] text-white border-transparent" : "border-[#7C4A0A] text-[#7C4A0A] hover:bg-amber-50"
                  }`}>
                  <Car size={11} /> Travel Claim
                </button>
                {entitlements.length > 0 && (
                  <button type="button" onClick={choosePersonal}
                    className={`flex items-center gap-1 text-[11px] font-semibold px-2.5 py-1 rounded-full border transition-colors ${
                      isPersonalClaim ? "bg-[#3C6E47] text-white border-transparent" : "border-[#3C6E47] text-[#3C6E47] hover:bg-emerald-50"
                    }`}>
                    <Wallet size={11} /> Personal Claim
                  </button>
                )}
              </div>
            </div>

            <datalist id="lcm-locations">
              {customLocations.map(l => <option key={l} value={l} />)}
            </datalist>

            <div className="overflow-x-auto">
              {isTravelClaim ? (
                <table className="w-full border-collapse border border-stone-800 text-sm" style={{ minWidth: 540 }}>
                  <thead>
                    <tr className="bg-stone-50">
                      <th className="border border-stone-800 px-2 py-1.5 text-center text-xs font-bold w-8">#</th>
                      <th className="border border-stone-800 px-2 py-1.5 text-center text-xs font-bold w-24">Date 日期</th>
                      <th className="border border-stone-800 px-2 py-1.5 text-left text-xs font-bold w-32">Type 类型</th>
                      <th className="border border-stone-800 px-2 py-1.5 text-left text-xs font-bold">Route / Particulars 路线 / 事项</th>
                      <th className="border border-stone-800 px-2 py-1.5 text-right text-xs font-bold w-28">Amount 数目 (RM)</th>
                      <th className="border border-stone-800 w-8 print:hidden" />
                    </tr>
                  </thead>
                  <tbody>
                    {travelItems.map((item, idx) => (
                      <tr key={idx} className="group">
                        <td className="border border-stone-800 px-2 py-1 text-center text-xs text-stone-500">{idx + 1}</td>
                        <td className="border border-stone-800 px-1 py-0.5">
                          <input type="date" className="w-full outline-none text-xs text-stone-600 bg-transparent border-0 py-0.5"
                            value={item.date || form.pvDate} onChange={e => updateTravelItem(idx, { date: e.target.value })} />
                        </td>
                        <td className="border border-stone-800 px-1 py-0.5">
                          <select value={item.travel_type}
                            onChange={e => updateTravelItem(idx, { travel_type: e.target.value as TravelType | "", description: "", from: "", to: "", km: 0, amount: 0 })}
                            className="w-full outline-none text-xs bg-transparent border-0 py-0.5 cursor-pointer">
                            <option value="">— Select —</option>
                            {TRAVEL_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
                          </select>
                        </td>
                        <td className="border border-stone-800 px-1 py-0.5">
                          {item.travel_type === "mileage" ? (
                            <div className="flex flex-col gap-1 py-0.5">
                              <div className="flex items-center gap-1">
                                <input list="lcm-locations" className="outline-none text-xs bg-transparent border-b border-stone-800 flex-1 min-w-0 focus:border-[#2f5b9c] placeholder:text-stone-300" placeholder="From" value={item.from} onChange={e => updateTravelItem(idx, { from: e.target.value })} />
                                <span className="text-stone-400 text-xs shrink-0">→</span>
                                <input list="lcm-locations" className="outline-none text-xs bg-transparent border-b border-stone-800 flex-1 min-w-0 focus:border-[#2f5b9c] placeholder:text-stone-300" placeholder="To" value={item.to} onChange={e => updateTravelItem(idx, { to: e.target.value })} />
                              </div>
                              <div className="flex items-center gap-1">
                                <span className="text-stone-400 text-[10px] shrink-0">KM:</span>
                                <input type="number" min="0" step="0.1" className="outline-none text-xs bg-transparent border-b border-stone-800 w-20 focus:border-[#2f5b9c] placeholder:text-stone-300" placeholder="0" value={item.km || ""} onChange={e => updateTravelItem(idx, { km: Number(e.target.value) })} />
                              </div>
                            </div>
                          ) : (
                            <input className="w-full outline-none text-xs bg-transparent border-0 py-0.5 placeholder:text-stone-300"
                              placeholder={item.travel_type === "petrol" ? "e.g. Petrol — Tapah to Cameron Highlands" : item.travel_type === "train" ? "e.g. KL Sentral → Ipoh (KTM)" : item.travel_type === "grab" ? "e.g. Grab — Luther Centre to KLIA" : item.travel_type === "other" ? "e.g. Toll and parking, Ipoh trip" : item.travel_type === "airfare" ? "e.g. KL → Kota Kinabalu (AirAsia)" : "Description"}
                              value={item.description} onChange={e => updateTravelItem(idx, { description: e.target.value })} />
                          )}
                        </td>
                        <td className="border border-stone-800 px-1 py-0.5">
                          {item.travel_type === "mileage" ? (
                            <div className="text-right text-sm text-stone-600 bg-stone-50 py-0.5 px-1 tabular-nums font-medium select-none">
                              {item.km > 0 ? (item.km * MILEAGE_RATE).toFixed(2) : "—"}
                            </div>
                          ) : (
                            <input type="number" min="0" step="0.01" className="w-full outline-none text-sm text-right bg-transparent border-0 py-0.5 placeholder:text-stone-300" placeholder="0.00" value={item.amount || ""} onChange={e => updateTravelItem(idx, { amount: Number(e.target.value) })} />
                          )}
                        </td>
                        <td className="border border-stone-800 px-1 py-0.5 text-center print:hidden">
                          {travelItems.length > 1 && (
                            <button type="button" onClick={() => removeTravelItem(idx)} className="text-stone-300 hover:text-red-400 transition-colors p-0.5"><Trash2 size={12} /></button>
                          )}
                        </td>
                      </tr>
                    ))}
                    {Array.from({ length: Math.max(0, 5 - travelItems.length) }).map((_, i) => (
                      <tr key={`pad-${i}`} className="h-8 cursor-pointer hover:bg-amber-50/40 group/pad" onClick={addTravelItem}>
                        <td className="border border-stone-800 px-2 py-1 text-center text-xs text-stone-300">{travelItems.length + i + 1}</td>
                        <td className="border border-stone-800" />
                        <td className="border border-stone-800" />
                        <td className="border border-stone-800 px-2 text-xs text-stone-300 italic group-hover/pad:text-stone-400">{i === 0 ? "Click to add item…" : ""}</td>
                        <td className="border border-stone-800" />
                        <td className="border border-stone-800 print:hidden" />
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="bg-stone-50">
                      <td colSpan={4} className="border border-stone-800 px-3 py-1.5 text-right text-sm font-bold">TOTAL AMOUNT 总数额</td>
                      <td className="border border-stone-800 px-2 py-1.5 text-right text-sm font-bold text-stone-800">{displayAmount > 0 ? displayAmount.toFixed(2) : "—"}</td>
                      <td className="border border-stone-800 print:hidden" />
                    </tr>
                  </tfoot>
                </table>
              ) : (
                <table className="w-full border-collapse border border-stone-800 text-sm" style={{ minWidth: isPersonalClaim ? 540 : 420 }}>
                  <thead>
                    <tr className="bg-stone-50">
                      <th className="border border-stone-800 px-2 py-1.5 text-center text-xs font-bold w-8">#</th>
                      <th className="border border-stone-800 px-2 py-1.5 text-center text-xs font-bold w-28">Date 日期</th>
                      {/* Only a personal claim: a general payment to a supplier
                          is not drawn on anybody's allowance. */}
                      {isPersonalClaim && (
                        <th className="border border-stone-800 px-2 py-1.5 text-left text-xs font-bold w-36">Type 类型</th>
                      )}
                      <th className="border border-stone-800 px-2 py-1.5 text-left text-xs font-bold">PARTICULARS 事项</th>
                      <th className="border border-stone-800 px-2 py-1.5 text-right text-xs font-bold w-28">Amount 数目 (RM)</th>
                      <th className="border border-stone-800 w-8 print:hidden" />
                    </tr>
                  </thead>
                  <tbody>
                    {form.line_items.map((item, idx) => (
                      <tr key={idx} className="group">
                        <td className="border border-stone-800 px-2 py-1 text-center text-xs text-stone-500">{idx + 1}</td>
                        <td className="border border-stone-800 px-1 py-0.5">
                          <input type="date" className="w-full outline-none text-xs text-stone-600 bg-transparent border-0 py-0.5" value={item.date || form.pvDate} onChange={e => updateLineItem(idx, "date", e.target.value)} />
                        </td>
                        {isPersonalClaim && (
                          <td className="border border-stone-800 px-1 py-0.5">
                            <select value={item.claim_code ?? ""}
                              onChange={e => updateLineItem(idx, "claim_code", e.target.value)}
                              className="w-full outline-none text-xs bg-transparent border-0 py-0.5 cursor-pointer">
                              <option value="">— Select —</option>
                              {entitlements.map(ent => <option key={ent.code} value={ent.code}>{ent.name}</option>)}
                            </select>
                          </td>
                        )}
                        <td className="border border-stone-800 px-1 py-0.5">
                          <textarea rows={1} className="w-full outline-none text-sm bg-transparent border-0 py-0.5 placeholder:text-stone-300 resize-none overflow-hidden leading-snug" placeholder="Description of item / service" value={item.description}
                            onChange={e => { updateLineItem(idx, "description", e.target.value); e.target.style.height = "auto"; e.target.style.height = e.target.scrollHeight + "px"; }}
                            onFocus={e => { e.target.style.height = "auto"; e.target.style.height = e.target.scrollHeight + "px"; }} />
                        </td>
                        <td className="border border-stone-800 px-1 py-0.5">
                          <input type="number" min="0" step="0.01" className="w-full outline-none text-sm text-right bg-transparent border-0 py-0.5 placeholder:text-stone-300" placeholder="0.00" value={item.amount || ""} onChange={e => updateLineItem(idx, "amount", e.target.value)} />
                        </td>
                        <td className="border border-stone-800 px-1 py-0.5 text-center print:hidden">
                          {form.line_items.length > 1 && (
                            <button type="button" onClick={() => removeLineItem(idx)} className="text-stone-300 hover:text-red-400 transition-colors p-0.5"><Trash2 size={12} /></button>
                          )}
                        </td>
                      </tr>
                    ))}
                    {Array.from({ length: Math.max(0, 5 - form.line_items.length) }).map((_, i) => (
                      // Click-to-add on the blank rows is the travel table's
                      // affordance, brought over with the rest of it. Only for
                      // a personal claim: the general form is unchanged, and
                      // it is used every day by people who did not ask for it
                      // to start behaving differently.
                      <tr key={`pad-${i}`}
                          className={`h-8 ${isPersonalClaim ? "cursor-pointer hover:bg-amber-50/40 group/pad" : ""}`}
                          onClick={isPersonalClaim ? addLineItem : undefined}>
                        <td className="border border-stone-800 px-2 py-1 text-center text-xs text-stone-300">{form.line_items.length + i + 1}</td>
                        <td className="border border-stone-800" />
                        {isPersonalClaim && <td className="border border-stone-800" />}
                        <td className="border border-stone-800 px-2 text-xs text-stone-300 italic group-hover/pad:text-stone-400">
                          {isPersonalClaim && i === 0 ? "Click to add item…" : ""}
                        </td>
                        <td className="border border-stone-800" />
                        <td className="border border-stone-800 print:hidden" />
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="bg-stone-50">
                      <td colSpan={isPersonalClaim ? 4 : 3} className="border border-stone-800 px-3 py-1.5 text-right text-sm font-bold">TOTAL AMOUNT 总数额</td>
                      <td className="border border-stone-800 px-2 py-1.5 text-right text-sm font-bold text-stone-800">{displayAmount > 0 ? displayAmount.toFixed(2) : "—"}</td>
                      <td className="border border-stone-800 print:hidden" />
                    </tr>
                  </tfoot>
                </table>
              )}
            </div>

            <div className="flex items-center justify-between mt-2 print:hidden">
              <button type="button" onClick={isTravelClaim ? addTravelItem : addLineItem}
                className="flex items-center gap-1 text-xs text-[#4a6da7] hover:underline">
                <Plus size={11} /> {isTravelClaim ? "Add travel item" : "Add line item"}
              </button>
              {isTravelClaim && (
                <div className="flex items-center gap-3">
                  <span className="text-[10px] text-stone-400">Mileage: RM{MILEAGE_RATE.toFixed(2)}/km (auto-calculated)</span>
                  <button type="button" onClick={() => setShowLocationMgr(s => !s)}
                    className="text-[10px] text-[#7C4A0A] hover:underline font-medium">
                    {showLocationMgr ? "Close" : "Edit locations"}
                  </button>
                </div>
              )}
            </div>

            {isTravelClaim && showLocationMgr && (
              <div className="mt-2 p-3 bg-amber-50 border border-amber-200 rounded-lg space-y-2 print:hidden">
                <p className="text-[11px] font-semibold text-amber-900">Location suggestions</p>
                <div className="flex flex-wrap gap-1.5">
                  {customLocations.map(loc => (
                    <span key={loc} className="flex items-center gap-1 text-xs bg-white border border-stone-200 px-2 py-0.5 rounded-full">
                      {loc}
                      <button type="button" onClick={() => removeLocation(loc)} className="text-stone-300 hover:text-red-400 transition-colors ml-0.5"><XIcon size={9} /></button>
                    </span>
                  ))}
                </div>
                <div className="flex items-center gap-2">
                  <input value={newLocation} onChange={e => setNewLocation(e.target.value)}
                    onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); addLocation(); } }}
                    placeholder="Type new location and press Enter or + Add"
                    className="flex-1 text-xs border-b border-amber-300 bg-transparent outline-none py-0.5 focus:border-[#7C4A0A] placeholder:text-stone-300" />
                  <button type="button" onClick={addLocation} className="text-xs text-[#7C4A0A] font-semibold hover:underline shrink-0">+ Add</button>
                </div>
              </div>
            )}
          </div>

          {/* LOA indicator */}
          {displayAmount > 0 && (
            <div className="px-6 pb-3 print:hidden">
              <div className="flex items-start gap-2 p-3 bg-blue-50 border border-blue-100 rounded-lg text-xs text-blue-700">
                <Info size={13} className="mt-0.5 shrink-0" />
                <span><strong>Approval required:</strong> {loa.label} — {loa.required} signatory{loa.required > 1 ? "ies" : ""} needed. Total: <strong>{formatCurrency(displayAmount)}</strong></span>
              </div>
            </div>
          )}

          {RecurringUI && (
            <div className="px-3 sm:px-6 py-4 border-t border-stone-200 print:hidden">{RecurringUI}</div>
          )}

          {/* Supporting Documents */}
          <div className="px-3 sm:px-6 py-4 border-t border-stone-200 print:hidden">
            <div className="flex items-center gap-2 mb-3">
              <Paperclip size={13} className="text-stone-500" />
              <span className="text-sm font-semibold text-stone-700">Supporting Documents</span>
              <span className="text-xs text-stone-400">(Receipts, Invoices, Bills — optional)</span>
            </div>
            {AttachmentsUI}
          </div>

          {/* Declaration */}
          <div className="px-3 sm:px-6 py-4 border-t-2 border-stone-800 space-y-3 print:hidden">
            <p className="text-xs text-stone-500 leading-relaxed">
              I hereby declare that the information provided is true and accurate, and that this payment is for legitimate
              church-related expenses in accordance with LCM&apos;s financial policies.
            </p>
            <div>
              <label className="block text-xs font-semibold text-stone-600 mb-1">Your Full Name <span className="text-red-400">*</span></label>
              <input className="w-full border-b border-stone-800 bg-transparent outline-none text-sm px-1 py-1 focus:border-[#2f5b9c] transition-colors"
                value={form.sig_applicant_name} onChange={e => setField("sig_applicant_name", e.target.value)} required />
            </div>
            <div>
              <label className="block text-xs font-semibold text-stone-600 mb-1">Applicant Signature <span className="text-red-400">*</span></label>
              <SignaturePad value={applicantSigData} onChange={setApplicantSigData} />
              <p className="text-[11px] text-stone-400 mt-1 px-0.5">Sign above with your mouse or trackpad</p>
            </div>
            <label className="flex items-start gap-2 cursor-pointer">
              <input type="checkbox" className="mt-0.5 accent-[#4a6da7] w-3.5 h-3.5"
                checked={form.sig_applicant_confirm} onChange={e => setField("sig_applicant_confirm", e.target.checked)} />
              <span className="text-xs text-stone-600">I confirm the above declaration and that all details are correct</span>
            </label>
          </div>

          {/* Finance Executive E-Signature */}
          {isFinanceAdmin && (
            <div className="px-3 sm:px-6 py-4 border-t border-stone-200">{SignatureUI}</div>
          )}

        </div>

        {error && <div className="mt-4 px-4 py-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">{error}</div>}
        {success && <div className="mt-4 px-4 py-3 bg-green-50 border border-green-200 rounded-lg text-sm text-green-700 font-medium">{success}</div>}

        <button type="submit" disabled={submitting || !!claimBlocked}
          className="mt-4 w-full py-3 bg-[#4a6da7] hover:bg-[#3d5a8e] text-white text-sm font-semibold rounded-xl shadow-sm transition-colors disabled:opacity-60 disabled:cursor-not-allowed">
          {submitting ? "Submitting…" : requestMode ? "Submit Payment Request" : "Submit Payment Voucher"}
        </button>
      </form>
    </div>
  );
}
