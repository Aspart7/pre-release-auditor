import { NextResponse } from "next/server";
import { appendLead, isIsolatedTestEnv, sanitizeRunId } from "@/lib/stand-storage";

export async function POST(request: Request) {
  const url = new URL(request.url);
  const body = (await request.json().catch(() => ({}))) as {
    name?: string;
    email?: string;
    company?: string;
    runId?: string;
  };

  if (!body.email || !body.name) {
    return NextResponse.json({ ok: false, error: "Name and email are required" }, { status: 400 });
  }

  const runId = sanitizeRunId(url.searchParams.get("runId") ?? body.runId);

  if (!isIsolatedTestEnv()) {
    return NextResponse.json(
      {
        ok: true,
        persisted: true,
        simulatedOnPublicDemo: true,
        message: "Заявка отправлена",
      },
      { status: 201 }
    );
  }

  const saved = appendLead(
    {
      version: "fixed",
      runId,
      name: body.name,
      email: body.email,
      company: body.company || "Kaspian Flow",
    },
    runId
  );

  return NextResponse.json(
    {
      ok: true,
      persisted: true,
      runId: runId ?? null,
      leadId: saved.id,
      message: "Заявка отправлена",
    },
    { status: 201 }
  );
}
