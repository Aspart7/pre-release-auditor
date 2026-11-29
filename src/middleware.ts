import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

export function middleware(request: NextRequest) {
  const { pathname, searchParams } = request.nextUrl;

  if (pathname.startsWith("/stand/original") || pathname.startsWith("/api/stand/original")) {
    const res = NextResponse.next();
    // Intentional weak cookie without HttpOnly / Secure / SameSite and missing CSP / nosniff
    res.headers.set("Set-Cookie", "stand_session=demo_orig_session; Path=/");
    return res;
  }

  if (pathname.startsWith("/stand/fixed") || pathname.startsWith("/api/stand/fixed")) {
    const res = NextResponse.next();
    res.headers.set(
      "Set-Cookie",
      "stand_session=demo_fixed_session; Path=/; HttpOnly; Secure; SameSite=Lax"
    );
    res.headers.set(
      "Content-Security-Policy",
      "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; object-src 'none'"
    );
    res.headers.set("X-Content-Type-Options", "nosniff");
    res.headers.set("X-Frame-Options", "DENY");
    return res;
  }

  const reqHeaders = new Headers(request.headers);
  const rawLang = searchParams.get("lang");
  reqHeaders.set("x-auditor-lang", rawLang === "en" ? "en" : "ru");
  return NextResponse.next({ request: { headers: reqHeaders } });
}

export const config = {
  matcher: ["/", "/stand/:path*", "/api/stand/:path*"],
};
