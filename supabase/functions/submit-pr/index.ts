import { corsHeaders } from "../_shared/cors.ts";
import { claimFromRequest } from "../_shared/claims.ts";
import { getServiceClient, getUserClient, getProfileByEmail, nextPrNo } from "../_shared/supabase.ts";
import { sendPushToMinistryHeads, sendPushToRoles } from "../_shared/push.ts";
import { expandMinistries, coveringMinistries, isHqOffice } from "../_shared/ministries.ts";
import { isExcoRole, EXCO_APPROVAL_ROLE, EXCO_ROLE_FILTER } from "../_shared/roles.ts";

// Raises a Payment Request. Ministerial expenses must be verified by the
// ministry's own standing committee (EXCO) before they reach the finance desk,
// so a new request notifies ONLY that ministry's EXCO — never the GM or the
// signatories directly.
//
// Exception: when an EXCO member raises a request for a ministry they already
// head, the verification has effectively happened at source, so the request is
// stamped EXCO_VERIFIED (with their own signature) and goes straight to the GM.
//
// Exception: Head Quarters answers to no EXCO. It is the church office itself,
// not a committee spending its own budget -- there is no standing body above it
// and never has been, so there is nobody to ask. submit-pv has worked this way
// throughout (isHqOffice), the printed voucher drops the "Verified by" box
// rather than print one nobody can sign, and the checker panel leaves HQ out of
// the ministries wanting a checker. This path was the one place the rule was
// not applied: an HQ request waited at SUBMITTED for a committee the system
// knows does not exist. That is what happened to PR-2026-007, Joel Liew's
// travel claim to attend an EXCO meeting, which sat for seventeen days.
//
// Travel claims and personal entitlements both start at Head Quarters by
// design -- an entitlement is given by LCM rather than by a committee -- so
// this is the ordinary route for them, not an edge case.

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    const jwt = req.headers.get("Authorization")?.replace("Bearer ", "") ?? "";
    const userClient = getUserClient(jwt);
    const { data: { user }, error: authErr } = await userClient.auth.getUser();
    if (authErr || !user) return json({ error: "Unauthorized" }, 401);

    const db = getServiceClient();
    const profile = await getProfileByEmail(db, user.email!, "role,full_name,ministries");

    const body = await req.json();
    const {
      title, ministry, project, purpose, estimated_amount, vendor_name,
      line_items, attachments,
      payee_name, payee_bank_name, payee_bank_acct, payment_method,
      jompay_biller_code, jompay_ref,
      budget_item_id, dept, payment_type, is_fixed_asset, asset_description,
      applicant_signature,
      is_recurring, recurrence_frequency, recurrence_start, recurrence_end,
    } = body;

    if (!title?.trim()) return json({ error: "Title is required" }, 400);
    if (!ministry?.trim()) return json({ error: "Ministry is required" }, 400);

    const now = new Date().toISOString();
    const submitterName = profile?.full_name || user.email!;

    // An EXCO member raising a request for a ministry they head has already
    // applied the committee's judgement, so don't ask them to verify it again.
    //
    // The skip requires a stored signature: verification is only meaningful on
    // the voucher if it can be signed. Without one the request follows the
    // normal route, where they verify explicitly and are made to sign then —
    // better than a voucher claiming verification with an empty signature box.
    // Expanded so a sub-ministry representative counts for its parent, e.g.
    // Education Desk covers Education.
    const ministries: string[] = expandMinistries(profile?.ministries ?? []);
    const savedExcoSignature =
      (profile?.saved_signatures as Record<string, string> | null)?.[EXCO_APPROVAL_ROLE] ?? null;
    const selfRaisedByExco =
      isExcoRole(profile?.role ?? "") && ministries.includes(ministry) && !!savedExcoSignature;

    // No committee to ask, by rule rather than by vacancy. The two are not the
    // same thing and must not be conflated: a vacancy is a seat that ought to
    // be filled and is not, which the General Manager covers and the record
    // notes; this is a stage that does not exist for HQ at all.
    const hqOffice = isHqOffice(ministry);

    // Nothing is stamped as verified-by-somebody here. Mirrors submit-pv, which
    // writes no EXCO approval entry for an HQ voucher and lets the absence
    // stand: the rule is re-derived from the ministry wherever it is needed, so
    // a name and a signature invented at submission would be a claim nobody
    // made rather than a record of anything.
    const excoSignature = selfRaisedByExco ? savedExcoSignature : null;

    const approvals = selfRaisedByExco
      ? [{
          role: "MINISTRY_HEAD", email: user.email, name: submitterName,
          action: "VERIFIED", timestamp: now,
          remarks: "Raised by the ministry EXCO — verified at source",
          ...(excoSignature ? { signature_data: excoSignature } : {}),
        }]
      : [];

    const request_no = await nextPrNo(db);

    const { data: pr, error: insertErr } = await db
      .from("purchase_requests")
      .insert({
        request_no,
        title: title.trim(),
        ministry,
        project: project || null,
        submitted_by_email: user.email,
        submitted_by_name: submitterName,
        purpose: purpose || "",
        estimated_amount: estimated_amount || 0,
        vendor_name: vendor_name || null,
        line_items: line_items || [],
        attachments: attachments || [],
        // Payment details, so Finance never re-keys them onto the PV.
        payee_name: payee_name || null,
        payee_bank_name: payee_bank_name || null,
        payee_bank_acct: payee_bank_acct || null,
        payment_method: payment_method || "Bank Transfer",
        jompay_biller_code: jompay_biller_code || null,
        jompay_ref: jompay_ref || null,
        budget_item_id: budget_item_id || null,
        dept: dept || null,
        payment_type: payment_type || "GENERAL",
        is_fixed_asset: !!is_fixed_asset,
        asset_description: asset_description || null,
        applicant_signature: applicant_signature || null,
        is_recurring: !!is_recurring,
        recurrence_frequency: is_recurring ? (recurrence_frequency || "MONTHLY") : null,
        recurrence_start: is_recurring ? (recurrence_start || null) : null,
        recurrence_end: is_recurring ? (recurrence_end || null) : null,
        // The stage AFTER verification, since for HQ there is no verification
        // stage to sit at -- which puts it in front of the General Manager,
        // who accepts the claim and instructs Finance. exco_verified_by and
        // exco_signature stay null on this route: pr-action and submit-pv both
        // re-derive the exemption from the ministry, so neither needs a name
        // here, and the printed voucher asks for no signature it cannot get.
        status: (selfRaisedByExco || hqOffice) ? "EXCO_VERIFIED" : "SUBMITTED",
        approvals,
        exco_verified_by: selfRaisedByExco ? submitterName : null,
        exco_verified_at: selfRaisedByExco ? now : null,
        exco_signature: excoSignature,
        submitted_at: now,
        updated_at: now,
      })
      .select()
      .single();

    if (insertErr) return json({ error: insertErr.message }, 500);

    // A request that arrives already past the verification stage has to arrive
    // in the General Manager's inbox too.
    //
    // /gm-claims is the ONLY page that can approve a request -- it is where
    // GM_APPROVE is invoked from, and it reads the gm_claims table alone.
    // Without a row here the request is verified, waiting on him, and nowhere
    // he can act on it: /ministry queries SUBMITTED only, and
    // /payment-requests lists it without an approval control. pr-action has
    // created this row on verification all along; this path never did. That
    // was invisible while nobody held a saved EXCO signature, since the
    // self-raised branch could not fire -- and HQ requests would have walked
    // straight into it.
    if (pr.status === "EXCO_VERIFIED") {
      const { data: claimNo } = await db.rpc("next_claim_no");
      const { data: claim, error: claimErr } = await db.from("gm_claims").insert({
        // excoName is deliberately empty for HQ: claimFromRequest leaves both
        // exco_verified_by and exco_verified_at null when there is no verifier,
        // and a date in that column is what a reader takes as proof the
        // committee signed.
        ...claimFromRequest(
          pr, user.email!, claimNo as string,
          selfRaisedByExco ? submitterName : "", now, excoSignature,
        ),
        gm_status: "AWAITING_GM",
        notes: hqOffice
          ? `Auto-created from Payment Request ${request_no}. ${ministry} answers to no EXCO, so no committee verification was required.`
          : `Auto-created from Payment Request ${request_no}, verified at source by ${submitterName} (${ministry} EXCO).`,
      }).select().single();
      if (claimErr) {
        return json({ error: `Could not add this to GM Claims: ${claimErr.message}` }, 500);
      }
      await db.from("purchase_requests")
        .update({ gm_claim_id: claim.id, updated_at: now })
        .eq("id", pr.id);
    }

    const amountLabel = formatRM(Number(estimated_amount || 0));

    if (selfRaisedByExco || hqOffice) {
      // Nothing further is owed at the verification stage — the GM is next.
      const { data: gms } = await db.from("user_roles").select("email").eq("role", "GENERAL_MANAGER");
      if (gms?.length) {
        await db.from("notifications").insert(
          gms.map((g: { email: string }) => ({
            recipient_email: g.email,
            type: "PR_REVIEW", pv_no: request_no, pv_id: pr.id,
            message: hqOffice
              ? `Payment Request ${request_no} raised by ${submitterName} for ${ministry} — ${title} (${amountLabel}). Head Quarters answers to no EXCO, so it needs no committee verification; awaiting your approval.`
              : `Payment Request ${request_no} raised by ${submitterName} (EXCO, ${ministry}) — ${title} (${amountLabel}). Verified at source; awaiting your approval.`,
            read: false, created_at: now,
          }))
        );
      }
      await sendPushToRoles(db, ["GENERAL_MANAGER"], {
        title: "Payment Request Awaiting Your Approval",
        body: `${request_no} — ${title} (${amountLabel})`,
        url: "/pr-queue",
      });
    } else {
      // Route to the ministry's own EXCO only — not the GM, not the signatories.
      // Sub-ministry representatives are included: a request booked to
      // Education also reaches whoever holds Education Desk.
      const { data: excoMembers } = await db
        .from("user_roles")
        .select("email")
        .or(EXCO_ROLE_FILTER)
        .not("is_test_account", "is", true)
        .overlaps("ministries", coveringMinistries(ministry));

      // Whether this stage has anybody in it at all. Asked the way pr-action
      // asks it, project included, so the two cannot disagree: that function
      // lets the GM approve a request whose stage is vacant
      // (gmActingForVacancy), and it would be worse than useless to tell him a
      // request is his to move if his own check then says it is somebody
      // else's — or to stay silent about one that is.
      //
      // Travel claims and personal entitlements are the ordinary way to get
      // here: both start at Head Quarters, which is the church centre and not
      // a ministry with a standing committee, so there is no EXCO to verify
      // them and never will be. Before this, the notification above simply did
      // not fire and the push below reached nobody, so the request sat at
      // SUBMITTED in silence -- visible to the GM and Finance if they happened
      // to scroll the list, announced to no one. PR-2026-007 sat that way for
      // thirteen days.
      //
      // The status stays SUBMITTED. The verification genuinely has not
      // happened, and stamping EXCO_VERIFIED to move things along would put a
      // verification on the record that nobody performed.
      const { data: stageStaffed } = await db.rpc("ministry_has_verifier", {
        p_ministries: coveringMinistries(ministry),
        p_project: project || null,
      });
      const nobodyToVerify = stageStaffed !== true;

      if (nobodyToVerify) {
        const { data: gms } = await db.from("user_roles").select("email").eq("role", "GENERAL_MANAGER");
        if (gms?.length) {
          await db.from("notifications").insert(
            gms.map((g: { email: string }) => ({
              recipient_email: g.email,
              type: "PR_REVIEW", pv_no: request_no, pv_id: pr.id,
              message: `Payment Request ${request_no} submitted by ${submitterName} for ${ministry} — ${title} (${amountLabel}). ${ministry} has no EXCO to verify it, so it cannot advance on its own and needs you.`,
              read: false, created_at: now,
            }))
          );
        }
        // /payment-requests, not /pr-queue. That redirects to /gm-claims, which
        // reads the gm_claims table alone -- and a gm_claims row is created
        // when the EXCO verifies, which by definition has not happened here.
        // /payment-requests is the one page in the app that lists this request.
        await sendPushToRoles(db, ["GENERAL_MANAGER"], {
          title: "Payment Request With No Verifier",
          body: `${request_no} — ${title} (${amountLabel}) · ${ministry} has no EXCO`,
          url: "/payment-requests",
        });
      }

      if (excoMembers?.length) {
        await db.from("notifications").insert(
          excoMembers.map((m: { email: string }) => ({
            recipient_email: m.email,
            type: "PR_REVIEW", pv_no: request_no, pv_id: pr.id,
            message: `Payment Request ${request_no} submitted by ${submitterName} for ${ministry} — ${title} (${amountLabel}). Awaiting your verification.`,
            read: false, created_at: now,
          }))
        );
      }
      await sendPushToMinistryHeads(db, ministry, {
        title: "Payment Request To Verify",
        body: `${request_no} — ${title} (${amountLabel})`,
        url: "/ministry",
      });
    }

    return json({ ok: true, request_no, id: pr.id, status: pr.status });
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
