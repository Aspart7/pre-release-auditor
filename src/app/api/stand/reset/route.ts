import { NextResponse } from "next/server";
import { resetLeadStore } from "@/lib/stand-storage";

export async function POST() {
  const state = resetLeadStore();
  return NextResponse.json({ ok: true, resetAt: state.resetAt, count: state.leads.length });
}
