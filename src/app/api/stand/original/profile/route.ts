import { NextResponse } from "next/server";

/**
 * Intentionally exposes internal fields outside PUBLIC_PROFILE_CONTRACT
 * so the source auditor catches the data leak before release.
 */
export async function GET() {
  return NextResponse.json({
    id: "kf_demo_01",
    companyName: "Kaspian Flow (Demo)",
    plan: "Growth Sandbox",
    contactEmail: "sales@kaspianflow.example",
    createdAt: "2026-11-28T10:00:00Z",
    internalRiskNotes: "manual-billing-review-tier-2",
    adminWebhookToken: "kf_demo_internal_ref_masked_009",
  });
}
