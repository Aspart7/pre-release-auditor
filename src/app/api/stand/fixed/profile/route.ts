import { NextResponse } from "next/server";

/**
 * Fixed public profile API returning strictly the allowlisted PUBLIC_PROFILE_CONTRACT fields.
 */
export async function GET() {
  return NextResponse.json({
    id: "kf_demo_01",
    companyName: "Kaspian Flow (Demo)",
    plan: "Growth Sandbox",
    contactEmail: "sales@kaspianflow.example",
    createdAt: "2026-11-28T10:00:00Z",
  });
}
