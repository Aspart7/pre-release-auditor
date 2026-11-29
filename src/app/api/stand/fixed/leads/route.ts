import { NextResponse } from "next/server";
import { appendLead } from "@/lib/stand-storage";

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as {
    name?: string;
    email?: string;
    company?: string;
  };

  if (!body.email || !body.name) {
    return NextResponse.json({ ok: false, error: "Name and email are required" }, { status: 400 });
  }

  const saved = appendLead({
    version: "fixed",
    name: body.name,
    email: body.email,
    company: body.company || "Kaspian Flow",
  });

  return NextResponse.json(
    {
      ok: true,
      persisted: true,
      leadId: saved.id,
      message: "Заявка отправлена",
    },
    { status: 201 }
  );
}
