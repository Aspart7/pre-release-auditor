import { NextResponse } from "next/server";

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as {
    name?: string;
    email?: string;
    company?: string;
  };

  if (!body.email || !body.name) {
    return NextResponse.json({ ok: false, error: "Name and email are required" }, { status: 400 });
  }

  // Intentional silent-drop bug: UI receives 200 OK while nothing is saved to lead storage.
  return NextResponse.json(
    {
      ok: true,
      persisted: false,
      message: "Заявка отправлена",
    },
    { status: 200 }
  );
}
