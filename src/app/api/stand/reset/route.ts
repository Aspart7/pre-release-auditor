import { NextResponse } from "next/server";
import { isIsolatedTestEnv, resetLeadStore, sanitizeRunId } from "@/lib/stand-storage";

export async function POST(request: Request) {
  if (!isIsolatedTestEnv()) {
    return NextResponse.json(
      {
        ok: false,
        error: "Resetting stand storage is restricted to isolated test environments.",
      },
      { status: 403 }
    );
  }
  const url = new URL(request.url);
  const body = (await request.json().catch(() => ({}))) as { runId?: string };
  const runId = sanitizeRunId(url.searchParams.get("runId") ?? body.runId);
  const state = resetLeadStore(runId);
  return NextResponse.json({
    ok: true,
    runId: runId ?? null,
    resetAt: state.resetAt,
    count: state.leads.length,
  });
}
