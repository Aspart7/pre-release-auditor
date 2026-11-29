import { NextResponse } from "next/server";
import type { StandVersion } from "@/lib/public-contract";
import { checkDependencyLockfile, checkSourceApiContract } from "@/lib/audit/check-source";
import { checkLiveHttpParameters } from "@/lib/audit/check-http";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const rawVersion = url.searchParams.get("version");
    const version: StandVersion = rawVersion === "fixed" ? "fixed" : "original";
    const origin = `${url.protocol}//${url.host}`;

    const [sourceApi, depLock, httpParams] = await Promise.all([
      Promise.resolve(checkSourceApiContract(version)),
      Promise.resolve(checkDependencyLockfile(version)),
      checkLiveHttpParameters(origin, version),
    ]);

    return NextResponse.json({
      ok: true,
      version,
      checkedAt: new Date().toISOString(),
      checks: [sourceApi, depLock, ...httpParams],
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}
