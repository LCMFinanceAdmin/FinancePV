import { corsHeaders } from "../_shared/cors.ts";
import { isHqOffice, expandMinistries } from "../_shared/ministries.ts";
import { mayVerifyFor } from "../_shared/verifiers.ts";
import { getServiceClient, getUserClient, getLOATier, nextPvNo, nextBamPvNo, nextLscPvNo, nextHlePvNo, nextLgbPvNo, getProfileByEmail, insertPvWithNumber } from "../_shared/supabase.ts";
import { sendPushToRoles, sendPushToMinistryHeads, sendPushToEmails } from "../_shared/push.ts";

const BAM_ROLES = ["FINANCE_ADMIN", "FINANCE_ADMIN_2", "FINANCE_ADMIN_3", "BUILDING_MANAGER"];

/**
 * What this voucher is actually for.
 *
 * The amount used to arrive as a number in the request, alongside the line
 * items, with nothing checking that the two agreed. Since the number of
 * signatures required is decided from the amount and the printed voucher totals
 * the items, a voucher could print RM 80,000 and need one signature.
 *
 * The items are the voucher. Where there are any, they are the amount.
 */
function amountFrom(d: Record<string, unknown>): number {
  const items = Array.isArray(d.line_items) ? d.line_items as { amount?: unknown }[] : [];
  if (items.length > 0) {
    return items.reduce((sum, li) => sum + (Number(li?.amount) || 0), 0);
  }
  return Number(d.amount) || 0;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    const jwt = req.headers.get("Authorization")?.replace("Bearer ", "") ?? "";
    const userClient = getUserClient(jwt);
    const { data: { user }, error: authErr } = await userClient.auth.getUser();
    if (authErr || !user) return json({ error: "Unauthorized" }, 401);

    const db = getServiceClient();
    const profile = await getProfileByEmail(db, user.email!, "*");

    const d = await req.json();
    const pvType = ["BAM", "LSC", "HLE", "LGB"].includes(d.pv_type)
      ? d.pv_type as "BAM" | "LSC" | "HLE" | "LGB" : "LCM";

    // An earlier voucher this PV follows from. The number is stored as typed —
    // vouchers predating this system get quoted too — while the id is resolved
    // only when it matches a real row, so the link works where it can and a
    // hand-typed reference is never silently dropped.
    const referencePvNo = (d.reference_pv_no || "").trim();
    let referencePvId: string | null = null;
    if (referencePvNo) {
      const { data: refPv } = await db
        .from("pvs").select("id").eq("pv_no", referencePvNo).maybeSingle();
      referencePvId = refPv?.id ?? null;
    }
    const referenceCols = {
      reference_pv_no: referencePvNo || null,
      reference_pv_id: referencePvId,
      reference_note: (d.reference_note || "").trim() || null,
    };

    // ── BAM PV flow ─────────────────────────────────────────────────────
    if (pvType === "BAM") {
      if (!BAM_ROLES.includes(profile?.role ?? "")) {
        return json({ error: "Only Finance Executive or Building Manager can submit BAM PVs" }, 403);
      }

      let pvNo = await nextBamPvNo(db, d.pvDate);
      const trackingToken = crypto.randomUUID().replace(/-/g, "").slice(0, 16);
      const now = new Date().toISOString();
      const amount = amountFrom(d);
      const loa = getLOATier(amount, d.payment_type);
      const applicantEmail = (d.applicant_email || user.email || "").toLowerCase().trim();
      // A PV raised from a signed worksheet is always attributed to the BEM
      // who signed that worksheet — even if whoever clicked Submit (e.g.
      // Finance helping out) is logged in under a different role. This keeps
      // the BEM's own signature out of the Finance Executive's slot.
      const fromWorksheet = !!d.worksheet_bem_signature_data;
      const isBuildingManager = fromWorksheet || profile?.role === "BUILDING_MANAGER";

      // BM submitting → must first be verified by a BAM Committee PIC
      // FE submitting → Building Manager must review first
      const initialStatus = isBuildingManager ? "BAM_COMMITTEE_REVIEW" : "BAM_REVIEW";

      // Submitter auto-signs their approval entry
      const submitterEntry = {
        role: fromWorksheet ? "BUILDING_MANAGER" : (profile?.role || "BUILDING_MANAGER"),
        email: user.email,
        name: fromWorksheet ? (d.worksheet_bem_signed_by || profile?.full_name || user.email) : (profile?.full_name || user.email),
        action: "APPROVED",
        timestamp: now,
        remarks: "Submitted",
        ...(fromWorksheet
          ? { signature_data: d.worksheet_bem_signature_data }
          : (d.finance_signature_data
              ? { signature_data: d.finance_signature_data }
              // Building Manager submitting directly (not via a worksheet) — their
              // own declaration signature from the submit form is the closest thing
              // to a "raised by" signature, so use it rather than leave this blank.
              : (d.applicant_signature_data ? { signature_data: d.applicant_signature_data } : {}))),
      };

      const pvRow = {
        pv_no:                 pvNo,
        pv_type:               "BAM",
        date:                  d.pvDate || null,
        status:                initialStatus,
        tracking_token:        trackingToken,
        applicant_name:        d.applicant_name || profile?.full_name || "",
        applicant_email:       applicantEmail,
        submitted_by_email:    user.email,
        submitted_by:          profile?.full_name || user.email,
        submitted_by_role:     profile?.role || "BUILDING_MANAGER",
        submitted_at:          now,
        dept:                  d.dept || "Property",
        ministry:              d.ministry || "Property",
        project:               d.project || "",
        dept_head_name:        "",
        dept_head_email:       "",
        head_verified:         "N/A",
        payee_name:            d.payee_name || "",
        payment_method:        d.payment_method || "",
        payee_bank_name:       d.payee_bank_name || "",
        payee_bank_acct:       d.payee_bank_acct || "",
        cheque_no:             d.cheque_no || "",
        biller_code:           d.biller_code || "",
        ref_no:                d.ref_no || "",
        ref_no_2:              d.ref_no_2 || "",
        purpose:               d.purpose || "",
        ...referenceCols,
        amount,
        line_items:            d.line_items || [],
        attachments:           d.attachment_urls || [],
        sig_applicant_name:       d.sig_applicant_name || "",
        sig_applicant_confirm:    "YES",
        applicant_signature_data: d.applicant_signature_data || null,
        admin_comment:            "",
        approvals:                [submitterEntry],
        signed_pdf_url:           "",
        ministry_verified:        "N/A",
        finance_verified_by:      "",
        finance_verified_at:      null,
        payment_type:             ["GENERAL", "ASSET_PURCHASE"].includes((d.payment_type || "").toUpperCase()) ? d.payment_type.toUpperCase() : "GENERAL",
        loa_required:             loa.required,
        loa_label:                loa.required === 1 ? "Treasurer only (D7 ≤RM30k)" : "Any 2 officers (D7 >RM30k)",
        exco_resolution_ref:      "",
        exco_resolution_date:     "",
        pv_label:                 "BAM",
      };

      const bamInsert = await insertPvWithNumber(db, pvRow, nextBamPvNo);
      pvNo = bamInsert.pvNo;
      const bamPvId = bamInsert.id;

      // Notify the next reviewer
      if (initialStatus === "BAM_REVIEW") {
        const { data: bmUsers } = await db.from("user_roles").select("email").eq("role", "BUILDING_MANAGER");
        if (bmUsers?.length) {
          await db.from("notifications").insert(
            bmUsers.map((bm: { email: string }) => ({
              recipient_email: bm.email,
              type: "BAM_REVIEW",
              pv_no: pvNo,
              pv_id: null,
              message: `BAM PV ${pvNo} (${formatRM(amount)}) submitted by Finance Executive — requires your review`,
              read: false,
              created_at: now,
            }))
          );
        }
      } else {
        // BAM_COMMITTEE_REVIEW — notify BAM Committee PIC(s)
        const { data: bcUsers } = await db.from("user_roles").select("email").eq("role", "BAM_COMMITTEE");
        if (bcUsers?.length) {
          await db.from("notifications").insert(
            bcUsers.map((bc: { email: string }) => ({
              recipient_email: bc.email,
              type: "BAM_COMMITTEE_REVIEW",
              pv_no: pvNo,
              pv_id: null,
              message: `BAM PV ${pvNo} (${formatRM(amount)}) submitted by Building/Event Manager — requires BAM Committee verification`,
              read: false,
              created_at: now,
            }))
          );
        }
      }

      return json({ ok: true, pv_no: pvNo, pv_id: bamPvId, status: initialStatus });
    }

    // ── The other entities LCM's finance office keeps books for: the Study
    //    Centre (RHB), Highlands Lakeview (Maybank) and Lutheran Garden Berhad
    //    (Hong Leong). Each has its own numbering series; the approval chain is
    //    the same as an LCM voucher, because the same officers sign them. ──
    if (pvType === "LSC" || pvType === "HLE" || pvType === "LGB") {
      if (!["FINANCE_ADMIN", "FINANCE_ADMIN_2", "FINANCE_ADMIN_3"].includes(profile?.role ?? "")) {
        return json({ error: "Finance Executive only" }, 403);
      }
      const drawNo = pvType === "LSC" ? nextLscPvNo
                   : pvType === "LGB" ? nextLgbPvNo
                   : nextHlePvNo;
      let pvNo = await drawNo(db, d.pvDate);
      const trackingToken = crypto.randomUUID().replace(/-/g, "").slice(0, 16);
      const now = new Date().toISOString();
      const amount = amountFrom(d);
      const loa = getLOATier(amount, d.payment_type);
      const applicantEmail = (d.applicant_email || user.email || "").toLowerCase().trim();
      const ministry = pvType === "LSC" ? "Luther Study Centre"
                     : pvType === "LGB" ? "Lutheran Garden Berhad" : "";

      const financeEntry = d.finance_signature_data
        ? [{ role: "FINANCE_ADMIN", email: user.email, name: profile?.full_name || user.email,
             action: "APPROVED", timestamp: now, remarks: "", signature_data: d.finance_signature_data }]
        : [];

      const pvRow = {
        pv_no:                 pvNo,
        pv_type:               pvType,
        pv_label:              pvType,
        date:                  d.pvDate || null,
        // Signing the Finance slot here IS the Finance review -- the entry
        // below and finance_verified_by/at are written in this same insert.
        // Left at PENDING the voucher claimed a review it had also recorded:
        // the detail page infers its badge from the approval trail and offered
        // the GM "Verify & Sign", while signatory-action guards on this column
        // and refused with "Cannot act on PV with status PENDING". Only a
        // Finance desk reaches this line -- the role check above admits no one
        // else, the General Manager included.
        status:                d.finance_signature_data ? "REVIEWED" : "PENDING",
        tracking_token:        trackingToken,
        applicant_name:        d.applicant_name || profile?.full_name || "",
        applicant_email:       applicantEmail,
        submitted_by_email:    user.email,
        submitted_by:          profile?.full_name || user.email,
        submitted_by_role:     profile?.role,
        submitted_at:          now,
        dept:                  d.dept || ministry,
        ministry,
        project:               d.project || "",
        dept_head_name:        "",
        dept_head_email:       "",
        head_verified:         "N/A",
        payee_name:            d.payee_name || "",
        payment_method:        d.payment_method || "",
        payee_bank_name:       d.payee_bank_name || "",
        payee_bank_acct:       d.payee_bank_acct || "",
        cheque_no:             d.cheque_no || "",
        biller_code:           d.biller_code || "",
        ref_no:                d.ref_no || "",
        ref_no_2:              d.ref_no_2 || "",
        purpose:               d.purpose || "",
        ...referenceCols,
        amount,
        line_items:            d.line_items || [],
        attachments:           d.attachment_urls || [],
        sig_applicant_name:       d.sig_applicant_name || "",
        sig_applicant_confirm:    "YES",
        applicant_signature_data: d.applicant_signature_data || null,
        admin_comment:            "",
        approvals:                financeEntry,
        signed_pdf_url:           "",
        ministry_verified:        "N/A",
        finance_verified_by:      d.finance_signature_data ? (profile?.full_name || user.email) : "",
        finance_verified_at:      d.finance_signature_data ? now : null,
        payment_type:             ["GENERAL", "ASSET_PURCHASE"].includes((d.payment_type || "").toUpperCase()) ? d.payment_type.toUpperCase() : "GENERAL",
        loa_required:             loa.required,
        loa_label:                loa.required === 1 ? "Treasurer only (D7 ≤RM30k)" : "Any 2 officers (D7 >RM30k)",
        exco_resolution_ref:      "",
        exco_resolution_date:     "",
      };

      const orgInsert = await insertPvWithNumber(db, pvRow, drawNo);
      pvNo = orgInsert.pvNo;

      const entityLabel = pvType === "LSC" ? "LSC" : "Highlands Lakeview";
      const pvMsg = `${pvNo} · ${d.applicant_name} · ${formatRM(amount)} (${entityLabel})`;
      await Promise.all([
        sendPushToRoles(db, ["FINANCE_ADMIN", "FINANCE_ADMIN_2", "FINANCE_ADMIN_3"], {
          title: `New ${entityLabel} Payment Voucher`,
          body: pvMsg,
          url: "/dashboard",
        }),
        sendPushToRoles(db, ["GENERAL_MANAGER"], {
          title: `New ${entityLabel} Payment Voucher`,
          body: pvMsg,
          url: "/signatory",
        }),
      ]);

      return json({ ok: true, pv_no: pvNo, pv_id: orgInsert.id, status: "PENDING" });
    }

    // ── Standard LCM PV flow ─────────────────────────────────────────────
    // Raising a voucher directly is Finance's and the GM's; everyone else goes
    // through a Payment Request, which the ministry's EXCO verifies and the GM
    // approves before a voucher exists. The form has always worked this way —
    // this endpoint did not, so the request stage was a convention rather than
    // a rule and the EXCO's verification could be stepped around.
    if (!["FINANCE_ADMIN", "FINANCE_ADMIN_2", "FINANCE_ADMIN_3", "GENERAL_MANAGER"].includes(profile?.role ?? "")) {
      return json({
        error: "Raise this as a Payment Request — your ministry verifies it and the General Manager approves it, then Finance issues the voucher.",
      }, 403);
    }

    let pvNo = await nextPvNo(db, d.pvDate);
    const trackingToken = crypto.randomUUID().replace(/-/g, "").slice(0, 16);

    // Determine initial status based on ministry head assignment
    const { data: deptData } = await db.from("departments").select("head_email,head_name").eq("name", d.dept).single();
    const hasDeptHead = deptData?.head_email?.trim();
    const applicantEmail = (d.applicant_email || user.email || "").toLowerCase().trim();
    const isApplicantHead = !!hasDeptHead && hasDeptHead.toLowerCase() === applicantEmail;
    // A PV raised from an approved Payment Request has already been verified
    // by the ministry's own EXCO and approved by the GM, so it starts at the
    // Finance stage rather than asking the same committee to verify twice.
    const excoAlreadyVerified = !!d.exco_verified_by;

    const ministry = d.ministry || d.dept || "";
    // HQ office expenses answer to no EXCO — straight to Finance, then the GM,
    // then the signatories.
    const hqOffice = isHqOffice(ministry);

    // ── The ministry's checker ────────────────────────────────────────
    //
    // The person the EXCO Member appointed to run the ministry's spending.
    // They usually raise the voucher themselves, in which case the check is
    // already theirs and there is nothing to ask for. When somebody else
    // raises it — Finance, on their behalf — it goes to them first, because
    // the whole point of the appointment is that they are the one who knows
    // whether the transaction is what it says it is.
    //
    // Either way the EXCO Member still verifies afterwards, UNLESS they have
    // delegated this budget line to the checker. That delegation already
    // exists and is what lets the Education Desk verify what Education books;
    // a checker holding it verifies on the EXCO's behalf, and the voucher goes
    // straight on rather than waiting for a second signature that would say
    // the same thing.
    const { data: minRow } = await db.from("ministries")
      .select("checker_email,checker_name").eq("name", ministry).maybeSingle();
    const checkerEmail = (minRow?.checker_email ?? "").trim().toLowerCase();
    const raisedByChecker = !!checkerEmail && checkerEmail === (user.email ?? "").trim().toLowerCase();

    // Does the checker's word settle it for this budget line?
    let checkerMayVerify = false;
    if (checkerEmail && !hqOffice && !excoAlreadyVerified) {
      const checkerProfile = await getProfileByEmail(db, checkerEmail, "ministries");
      const { allowed } = await mayVerifyFor(
        db, checkerEmail, checkerProfile?.ministries ?? [], ministry, d.project || null,
      );
      checkerMayVerify = allowed;
    }

    // ── Would the applicant be the one verifying it? ──────────────────
    //
    // `isApplicantHead` above asks the DEPARTMENTS table, and the EXCO queue
    // asks the MINISTRIES one. An EXCO member raising a claim under their own
    // ministry, in a department somebody else heads, therefore passed that
    // test and landed in their own queue: they submitted it, then had to open
    // it and verify it. Two actions, one person, one opinion.
    //
    // So ask the question the queue asks. `mayVerifyFor` is the same function
    // the checker's delegation goes through and the same one the queue filters
    // on, which is the point — anything it says this person could verify is
    // something they should not be asked to verify for themselves.
    //
    // It is NOT a control being dropped. The voucher still passes Finance,
    // the General Manager and the signatories; what goes is a signature the
    // same hand had already given by submitting. And it is recorded rather
    // than skipped: the ministry verification is stamped at submission with
    // the reason on it, so the voucher says who verified it and why, instead
    // of arriving at Finance with the step silently missing.
    //
    // KEYED ON THE SUBMITTER, not on the applicant. Since the applicant became
    // who the voucher PAYS rather than who keys it in, the two part company
    // exactly where it matters: Finance raising a claim on an EXCO member's
    // behalf would otherwise skip that member's verification, when they have
    // not seen the voucher at all. The person whose signature is being saved
    // has to be the person who already gave their opinion by submitting.
    const submitterEmail = (user.email ?? "").toLowerCase().trim();
    let submitterIsOwnVerifier = false;
    if (!hqOffice && !excoAlreadyVerified && ministry && submitterEmail) {
      const { allowed } = await mayVerifyFor(
        db, submitterEmail, profile?.ministries ?? [], ministry, d.project || null,
      );
      submitterIsOwnVerifier = allowed;

      // Unless somebody else could do it. A ministry with two EXCO members
      // has a real second pair of eyes available, and sending one member's
      // claim to the other is not the double work this is here to remove —
      // it is the check working as intended. Only where the applicant is the
      // ONLY person who could verify is the step a formality, and only then
      // is it given on submission.
      //
      // One ministry on the register has two members today. The rule is
      // written for the question rather than for that count, so it keeps
      // being right as the register changes.
      if (submitterIsOwnVerifier) {
        const { data: everyone } = await db.from("user_roles").select("email,ministries");
        const anotherVerifier = (everyone ?? []).some((u: { email?: string | null; ministries?: string[] | null }) =>
          (u.email ?? "").toLowerCase().trim() !== submitterEmail
          && expandMinistries(u.ministries ?? []).includes(ministry));
        if (anotherVerifier) submitterIsOwnVerifier = false;
      }
    }

    const needsCheck = !!checkerEmail && !raisedByChecker && !hqOffice && !excoAlreadyVerified
      // Nor is there a check to ask for when the person who raised it is the
      // one the ministry answers to.
      && !submitterIsOwnVerifier;
    const goesToExco = !excoAlreadyVerified && !hqOffice && hasDeptHead && !isApplicantHead
      // A voucher the checker raised on a line delegated to them is already
      // verified for the ministry — asking the EXCO to say so again is asking
      // for a signature that adds nothing.
      && !(raisedByChecker && checkerMayVerify)
      // And the same is true of the EXCO member's own claim.
      && !submitterIsOwnVerifier;

    // Signing the Finance slot IS the Finance review: the approval entry and
    // finance_verified_by/at are written in the same insert as this status.
    // Leaving it PENDING made the voucher contradict itself -- the detail page
    // reads the approval trail, showed "Finance Reviewed" and offered the GM
    // "Verify & Sign"; signatory-action reads this column and refused.
    //
    // The desk is checked, not just the signature. Unlike the LSC/HLE/LGB
    // branch above, the guard on this one admits GENERAL_MANAGER alongside the
    // three Finance desks. Keyed on the signature alone, a GM raising a
    // voucher would stamp Finance's review himself and then be free to verify
    // it as GM -- one person over the whole chain, which is the hole
    // signatory-action was hardened to close. A GM-raised voucher therefore
    // still lands on PENDING and waits for Finance, as it did before.
    const financeDeskSigned = !!d.finance_signature_data
      && ["FINANCE_ADMIN", "FINANCE_ADMIN_2", "FINANCE_ADMIN_3"].includes(profile?.role ?? "");

    // Only the PENDING case is upgraded. PENDING_CHECK and PENDING_HEAD are
    // stages that come BEFORE Finance, and skipping them is not this change's
    // business.
    const initialStatus = needsCheck ? "PENDING_CHECK"
                        : goesToExco ? "PENDING_HEAD"
                        : financeDeskSigned ? "REVIEWED"
                        : "PENDING";
    const amount = amountFrom(d);
    const loa = getLOATier(amount, d.payment_type);

    // Finance Executive e-signature entry
    const now = new Date().toISOString();
    const financeApprovalEntry = d.finance_signature_data
      ? [{
          role: "FINANCE_ADMIN",
          email: user.email,
          name: profile?.full_name || user.email,
          action: "APPROVED",
          timestamp: now,
          remarks: "",
          signature_data: d.finance_signature_data,
        }]
      : [];

    // Carry the ministry EXCO's verification (and their signature) onto the
    // voucher, so the printed PV shows the expense was verified by the
    // ministry before it ever reached the finance desk.
    const excoApprovalEntry = excoAlreadyVerified
      ? [{
          role: "MINISTRY_HEAD",
          email: "",
          name: d.exco_verified_by,
          action: "VERIFIED",
          timestamp: d.exco_verified_at || now,
          remarks: "Verified by ministry EXCO on the payment request",
          ...(d.exco_signature_data ? { signature_data: d.exco_signature_data } : {}),
        }]
      : [];

    // The EXCO member's own claim, verified by the act of raising it.
    //
    // Written onto the voucher's history rather than left as a gap. A step
    // that is skipped and says nothing looks, to whoever reads the voucher at
    // Finance or at the General Manager's desk, exactly like a step that was
    // missed — and the printed PV would carry a blank where every other
    // voucher carries a name. This says who, and why there was nobody else to
    // ask.
    const selfVerifiedEntry = submitterIsOwnVerifier && !excoAlreadyVerified
      ? [{
          role: "MINISTRY_HEAD",
          email: submitterEmail,
          name: profile?.full_name || submitterEmail,
          action: "VERIFIED",
          timestamp: now,
          remarks: "Verified on submission — raised by the ministry's own EXCO member, "
                 + "who would otherwise be verifying their own claim",
          ...(d.exco_signature_data ? { signature_data: d.exco_signature_data } : {}),
        }]
      : [];

    const pvRow = {
      pv_no:                 pvNo,
      pv_type:               "LCM",
      date:                  d.pvDate || null,
      status:                initialStatus,
      tracking_token:        trackingToken,
      applicant_name:        d.applicant_name || profile?.full_name || "",
      applicant_email:       applicantEmail,
      submitted_by_email:    user.email,
      submitted_by:          profile?.full_name || user.email,
      submitted_by_role:     profile?.role || "STAFF",
      submitted_at:          now,
      dept:                  d.dept || "",
      ministry,
      project:               d.project || "",
      // Which personal entitlement this claim draws on, if any. The column has
      // existed unused since the table was created; migration 175 gives it a
      // meaning, and what is claimed against an entitlement is counted from
      // here rather than kept in a second ledger.
      claim_category:        d.claim_category || null,
      dept_head_name:        deptData?.head_name || "",
      dept_head_email:       deptData?.head_email || "",
      head_verified:         excoAlreadyVerified ? "YES" : (goesToExco || needsCheck ? "NO" : "N/A"),
      // The checker raised it, so the check is theirs and already given.
      checked_by_email:      raisedByChecker ? user.email : null,
      checked_by_name:       raisedByChecker ? (profile?.full_name || user.email) : null,
      checked_at:            raisedByChecker ? now : null,
      // And where the EXCO delegated this budget line to them, that same act
      // is the ministry's verification.
      ministry_verified:     (raisedByChecker && checkerMayVerify) || submitterIsOwnVerifier ? "YES" : "NO",
      ministry_verified_by:  (raisedByChecker && checkerMayVerify) || submitterIsOwnVerifier
                               ? (profile?.full_name || submitterEmail) : "",
      ministry_verified_at:  (raisedByChecker && checkerMayVerify) || submitterIsOwnVerifier ? now : null,
      payee_name:            d.payee_name || "",
      payment_method:        d.payment_method || "",
      payee_bank_name:       d.payee_bank_name || "",
      payee_bank_acct:       d.payee_bank_acct || "",
      cheque_no:             d.cheque_no || "",
      biller_code:           d.biller_code || "",
      ref_no:                d.ref_no || "",
      ref_no_2:              d.ref_no_2 || "",
      purpose:               d.purpose || "",
      ...referenceCols,
      amount,
      line_items:            d.line_items || [],
      attachments:           d.attachment_urls || [],
      sig_applicant_name:       d.sig_applicant_name || "",
      sig_applicant_confirm:    "YES",
      applicant_signature_data: d.applicant_signature_data || null,
      admin_comment:            "",
      approvals:                [...excoApprovalEntry, ...selfVerifiedEntry, ...financeApprovalEntry],
      signed_pdf_url:           "",
      finance_verified_by:      d.finance_signature_data ? (profile?.full_name || user.email) : "",
      finance_verified_at:      d.finance_signature_data ? now : null,
      payment_type:          ["GENERAL", "ASSET_PURCHASE"].includes((d.payment_type || "").toUpperCase()) ? d.payment_type.toUpperCase() : "GENERAL",
      loa_required:          loa.required,
      loa_label:             loa.required === 1 ? "Treasurer only (D7 ≤RM30k)" : "Any 2 officers (D7 >RM30k)",
      exco_resolution_ref:   "",
      exco_resolution_date:  "",
      pv_label:              d.pv_label || "",
      recurring_id:          d.recurring_id || null,
    };

    const lcmInsert = await insertPvWithNumber(db, pvRow, nextPvNo);
    pvNo = lcmInsert.pvNo;
    const lcmPvId = lcmInsert.id;

    // Notify ministry heads if applicable
    if (ministry && initialStatus === "PENDING_HEAD") {
      const { data: mhRows } = await db.from("ministry_heads").select("email,name").eq("ministry", ministry);
      if (mhRows?.length) {
        await db.from("notifications").insert(
          mhRows.map((mh: { email: string; name: string }) => ({
            recipient_email: mh.email,
            type: "MINISTRY_HEAD_REVIEW",
            pv_no: pvNo,
            pv_id: null,
            message: `New PV ${pvNo} from ${d.applicant_name} (${formatRM(amount)}) requires your verification`,
            read: false,
            created_at: new Date().toISOString(),
          }))
        );
      }
    }

    // Push notifications
    const pvMsg = `${pvNo} · ${d.applicant_name} · ${formatRM(amount)}`;
    await Promise.all([
      sendPushToRoles(db, ["FINANCE_ADMIN", "FINANCE_ADMIN_2", "FINANCE_ADMIN_3"], {
        title: "New Payment Voucher",
        body: pvMsg,
        url: "/dashboard",
      }),
      sendPushToRoles(db, ["GENERAL_MANAGER"], {
        title: "New Payment Voucher",
        body: pvMsg,
        url: "/signatory",
      }),
      ministry ? sendPushToMinistryHeads(db, ministry, {
        title: "New PV in Your Ministry",
        body: pvMsg,
        url: "/ministry",
      }) : Promise.resolve(),
    ]);

    return json({ ok: true, pv_no: pvNo, pv_id: lcmPvId, status: initialStatus });
  } catch (err) {
    return json({ error: err instanceof Error ? err.message : String(err) }, 500);
  }
});

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function formatRM(n: number) {
  return `RM ${n.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ",")}`;
}
