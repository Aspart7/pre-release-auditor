import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  checkDependencyLockfile,
  checkSourceApiContract,
  evaluateApiContractPayload,
  parseSourceJsonObjectKeys,
} from "../src/lib/audit/check-source";
import { checkLiveHttpParameters, evaluateHttpParameters } from "../src/lib/audit/check-http";
import { evaluateLeadLogicCheck } from "../src/lib/audit/check-logic";
import { formatLiveSyncError, localizeCheckForDisplay } from "../src/lib/audit/i18n";
import {
  classifyLiveAbort,
  deriveLiveSyncBannerState,
  EXPECTED_REPORT_CHECK_IDS,
  normalizeRecordedChecks,
  reconcileLiveChecks,
  resolveDisplayedChecks,
  resolveReconciledChecks,
  shouldAcceptLiveResponse,
} from "../src/lib/audit/live-sync";
import { loadRecordedReport } from "../src/lib/audit/load-reports";
import { validateAuditReport, validateLiveApiResponse } from "../src/lib/audit/schema";
import { summarizeChecks } from "../src/lib/audit/types";
import { appendLead, readLeadStore, resetLeadStore } from "../src/lib/stand-storage";

const ROOT = path.resolve(__dirname, "..");

describe("Pre-release Auditor Core & Credibility Checks", () => {
  it("flags leaked fields, redacts raw values in snippet, and passes fixed contract", () => {
    const orig = checkSourceApiContract("original", ROOT);
    expect(orig.status).toBe("confirmed_issue");
    expect(orig.dataSource).toBe("live_stand_request");
    expect(orig.checkedAt).toBeTruthy();
    expect(orig.evidence.extraFields).toContain("internalRiskNotes");
    expect(orig.evidence.extraFields).toContain("adminWebhookToken");
    expect(orig.evidence.codeSnippet).toContain('"<redacted>"');
    expect(orig.evidence.codeSnippet).not.toContain("kf_demo_internal_ref_masked_009");

    const fixed = checkSourceApiContract("fixed", ROOT);
    expect(fixed.status).toBe("passed");
    expect(fixed.evidence.extraFields).toEqual([]);
  });

  it("evaluates live JSON profile payload against PUBLIC_PROFILE_CONTRACT accurately", () => {
    const leaked = evaluateApiContractPayload({
      version: "original",
      payload: {
        id: "kf_demo_01",
        companyName: "Kaspian Flow",
        plan: "Growth Sandbox",
        contactEmail: "sales@kaspianflow.example",
        createdAt: "2026-11-28T10:00:00Z",
        internalRiskNotes: "manual-billing-review-tier-2",
        adminWebhookToken: "masked",
      },
    });
    expect(leaked.status).toBe("confirmed_issue");
    expect(leaked.evidence.extraFields).toEqual(["internalRiskNotes", "adminWebhookToken"]);

    const clean = evaluateApiContractPayload({
      version: "fixed",
      payload: {
        id: "kf_demo_01",
        companyName: "Kaspian Flow",
        plan: "Growth Sandbox",
        contactEmail: "sales@kaspianflow.example",
        createdAt: "2026-11-28T10:00:00Z",
      },
    });
    expect(clean.status).toBe("passed");
    expect(clean.evidence.extraFields).toEqual([]);
  });

  it("returns inconclusive for unparseable source, invalid JSON payloads, or corrupt lockfile", () => {
    expect(parseSourceJsonObjectKeys("").ok).toBe(false);
    expect(
      parseSourceJsonObjectKeys(
        "export async function GET() { return NextResponse.json(buildDynamicProfile()); }"
      ).ok
    ).toBe(false);
    expect(
      parseSourceJsonObjectKeys(
        "export async function GET() { return NextResponse.json({ ...extra, id: '1' }); }"
      ).ok
    ).toBe(false);

    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "audit-unparsed-"));
    try {
      const routeDir = path.join(tmpRoot, "src", "app", "api", "stand", "fixed", "profile");
      const fixDir = path.join(tmpRoot, "fixtures");
      fs.mkdirSync(routeDir, { recursive: true });
      fs.mkdirSync(fixDir, { recursive: true });
      fs.writeFileSync(
        path.join(routeDir, "route.ts"),
        "import { NextResponse } from 'next/server';\nexport async function GET() { return NextResponse.json(getPayload()); }\n",
        "utf8"
      );
      fs.writeFileSync(path.join(fixDir, "fixed-lockfile.json"), "{ invalid json", "utf8");

      const unparsedCheck = checkSourceApiContract("fixed", tmpRoot);
      expect(unparsedCheck.status).toBe("inconclusive");

      const badLock = checkDependencyLockfile("fixed", tmpRoot);
      expect(badLock.status).toBe("inconclusive");
      expect(badLock.dataSource).toBe("fixture_lockfile");

      const nullPayload = evaluateApiContractPayload({ version: "fixed", payload: null });
      const arrayPayload = evaluateApiContractPayload({ version: "fixed", payload: ["a"] });
      expect(nullPayload.status).toBe("inconclusive");
      expect(arrayPayload.status).toBe("inconclusive");

      const summary = summarizeChecks([unparsedCheck, badLock, nullPayload, arrayPayload]);
      expect(summary.passed).toBe(0);
      expect(summary.inconclusive).toBe(4);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("enforces exact CSP directives, isolates stand_session across multi Set-Cookie, reports actual SameSite=Strict, and redacts cookie secrets", () => {
    // 1. Multiple Set-Cookie: other cookie is hardened, stand_session lacks flags & carries a secret value
    const multiCookie = evaluateHttpParameters({
      route: "/stand/original",
      setCookies: [
        "analytics_id=pub123; Path=/; HttpOnly; Secure; SameSite=Lax",
        "stand_session=super_secret_session_value_999; Path=/",
      ],
      csp: "frame-ancestors 'none'", // missing default-src 'self'!
      xContentTypeOptions: "nosniff",
    });
    const cookieCheck = multiCookie.find((c) => c.id === "param-cookie-flags")!;
    const cspCheck = multiCookie.find((c) => c.id === "param-csp")!;

    expect(cookieCheck.status).toBe("confirmed_issue");
    expect(cookieCheck.evidence.headerSnippet).not.toContain("super_secret_session_value_999");
    expect(cookieCheck.evidence.headerSnippet).toContain("stand_session=***");
    expect(cspCheck.status).toBe("confirmed_issue");
    expect(cspCheck.actual).toContain("default-src");

    // 2. Wrong frame-ancestors token
    const badCspFrame = evaluateHttpParameters({
      route: "/stand/fixed",
      setCookies: [
        "stand_session=secret_val_456; Path=/; HttpOnly; Secure; SameSite=Strict",
      ],
      csp: "default-src 'self'; frame-ancestors *",
      xContentTypeOptions: "nosniff",
    });
    const strictCookie = badCspFrame.find((c) => c.id === "param-cookie-flags")!;
    const frameCsp = badCspFrame.find((c) => c.id === "param-csp")!;

    expect(strictCookie.status).toBe("passed");
    expect(strictCookie.actual).toContain("SameSite=Strict");
    expect(strictCookie.actual).not.toContain("SameSite=Lax");
    expect(strictCookie.evidence.headerSnippet).not.toContain("secret_val_456");
    expect(frameCsp.status).toBe("confirmed_issue");
    expect(frameCsp.actual).toContain("frame-ancestors");
  });

  it("rejects conflicting frame-ancestors, duplicate CSP directives, and multi-policy comma CSP per CSP3", () => {
    const baseCookies = ["stand_session=secret; Path=/; HttpOnly; Secure; SameSite=Lax"];

    // 1. Conflicting sources with 'none' in frame-ancestors -> NOT passed (confirmed_issue)
    const conflictEvil = evaluateHttpParameters({
      route: "/stand/fixed",
      setCookies: baseCookies,
      csp: "default-src 'self'; frame-ancestors 'none' https://evil.example",
      xContentTypeOptions: "nosniff",
    }).find((c) => c.id === "param-csp")!;
    expect(conflictEvil.status).toBe("confirmed_issue");
    expect(conflictEvil.reasonCode).toBe("csp_frame_ancestors_conflicting");

    const conflictSelf = evaluateHttpParameters({
      route: "/stand/fixed",
      setCookies: baseCookies,
      csp: "default-src 'self'; frame-ancestors 'self' 'none'",
      xContentTypeOptions: "nosniff",
    }).find((c) => c.id === "param-csp")!;
    expect(conflictSelf.status).toBe("confirmed_issue");
    expect(conflictSelf.reasonCode).toBe("csp_frame_ancestors_conflicting");

    // 2. Duplicate directive where CSP3 first-directive-wins FAILS -> confirmed_issue
    const dupFailFirst = evaluateHttpParameters({
      route: "/stand/fixed",
      setCookies: baseCookies,
      csp: "default-src 'self'; frame-ancestors *; frame-ancestors 'none'",
      xContentTypeOptions: "nosniff",
    }).find((c) => c.id === "param-csp")!;
    expect(dupFailFirst.status).toBe("confirmed_issue");
    expect(dupFailFirst.reasonCode).toBe("csp_duplicate_effective_fail");

    // 3. Duplicate directive where first passes but duplicate is ambiguous -> inconclusive
    const dupAmbiguous = evaluateHttpParameters({
      route: "/stand/fixed",
      setCookies: baseCookies,
      csp: "default-src 'self'; frame-ancestors 'none'; frame-ancestors https://evil.example",
      xContentTypeOptions: "nosniff",
    }).find((c) => c.id === "param-csp")!;
    expect(dupAmbiguous.status).toBe("inconclusive");
    expect(dupAmbiguous.reasonCode).toBe("csp_duplicate_directive");

    // 4. Multi-policy comma-separated CSP -> inconclusive
    const multiPolicy = evaluateHttpParameters({
      route: "/stand/fixed",
      setCookies: baseCookies,
      csp: "default-src 'self'; frame-ancestors 'none', default-src *",
      xContentTypeOptions: "nosniff",
    }).find((c) => c.id === "param-csp")!;
    expect(multiPolicy.status).toBe("inconclusive");
    expect(multiPolicy.reasonCode).toBe("csp_multi_policy");

    // 5. Strictly single default-src 'self' and frame-ancestors 'none' -> passed
    const clean = evaluateHttpParameters({
      route: "/stand/fixed",
      setCookies: baseCookies,
      csp: "default-src 'self'; script-src 'self'; frame-ancestors 'none'",
      xContentTypeOptions: "nosniff",
    }).find((c) => c.id === "param-csp")!;
    expect(clean.status).toBe("passed");
    expect(clean.reasonCode).toBe("csp_ok");
  });

  it("translates HTTP 503, 302 redirect, timeout, network error, and live sync errors cleanly to RU and EN without Cyrillic leaks", async () => {
    const http503 = await checkLiveHttpParameters("https://example.test", "fixed", {
      fetcher: async () => new Response("Service Unavailable", { status: 503 }),
    });
    const api503 = await import("../src/lib/audit/check-source").then((m) =>
      m.checkLiveApiContract("https://example.test", "fixed", ROOT, {
        fetcher: async () => new Response("Service Unavailable", { status: 503 }),
      })
    );
    const http302 = await checkLiveHttpParameters("https://example.test", "original", {
      fetcher: async () =>
        new Response(null, { status: 302, headers: { location: "https://example.test/login" } }),
    });
    const netErr = await checkLiveHttpParameters("https://example.test", "fixed", {
      fetcher: async () => {
        throw new Error("ECONNREFUSED");
      },
    });
    const timeoutErr = await checkLiveHttpParameters("https://example.test", "fixed", {
      timeoutMs: 42,
      fetcher: async () => {
        const e = new Error("Aborted");
        e.name = "AbortError";
        throw e;
      },
    });

    const controlled = [http503[0]!, api503, http302[0]!, netErr[0]!, timeoutErr[0]!];
    for (const item of controlled) {
      const ruItem = localizeCheckForDisplay(item, "ru");
      expect(ruItem.title).toMatch(/[А-Яа-яЁё]/);
      expect(ruItem.actual).toMatch(/[А-Яа-яЁё]/);

      const enItem = localizeCheckForDisplay(item, "en");
      for (const field of [
        enItem.title,
        enItem.expected,
        enItem.actual,
        enItem.impact,
        enItem.suggestedFix,
      ]) {
        expect(field).not.toMatch(/[А-Яа-яЁё]/);
      }
    }

    expect(localizeCheckForDisplay(http503[0]!, "en").title).toContain("HTTP check for route");
    expect(localizeCheckForDisplay(http503[0]!, "en").actual).toContain("503");
    expect(localizeCheckForDisplay(api503, "en").actual).toContain("503");
    expect(formatLiveSyncError("live_endpoint_http_error", { status: 503, route: "/api/audit/live" }, "en")).toBe(
      "Endpoint /api/audit/live returned HTTP 503."
    );
    expect(formatLiveSyncError("live_endpoint_http_error", { status: 503, route: "/api/audit/live" }, "ru")).toContain(
      "503"
    );
    expect(formatLiveSyncError("live_endpoint_timeout", { timeoutMs: 7000 }, "en")).not.toMatch(
      /[А-Яа-яЁё]/
    );
  });

  it("returns inconclusive on non-2xx status, unexpected redirect, and fetch timeout", async () => {
    const errRes = await checkLiveHttpParameters("https://example.test", "fixed", {
      fetcher: async () => new Response("Internal Error", { status: 500 }),
    });
    expect(errRes[0]?.status).toBe("inconclusive");
    expect(errRes[0]?.actual).toContain("500");

    const redirRes = await checkLiveHttpParameters("https://example.test", "fixed", {
      fetcher: async () =>
        new Response(null, { status: 302, headers: { location: "https://example.test/login" } }),
    });
    expect(redirRes[0]?.status).toBe("inconclusive");
    expect(redirRes[0]?.actual).toContain("302");

    const timeoutRes = await checkLiveHttpParameters("https://example.test", "fixed", {
      timeoutMs: 25,
      fetcher: async () => {
        const e = new Error("Aborted");
        e.name = "AbortError";
        throw e;
      },
    });
    expect(timeoutRes[0]?.status).toBe("inconclusive");
    expect(timeoutRes[0]?.actual).toContain("Таймаут");
  });

  it("distinguishes missing/uninitialized storage, missing UI banner, 0 leads, duplicates, and 1 lead cleanly + parallel runId isolation", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "audit-store-test-"));
    const prevEnv = process.env.AUDIT_STORE_PATH;
    process.env.AUDIT_STORE_PATH = path.join(tmpDir, "leads.json");
    try {
      // Missing store must be errorType 'missing', NEVER ok with 0 leads
      const missingRead = readLeadStore({ runId: "nonexistent_run" });
      expect(missingRead.ok).toBe(false);
      if (!missingRead.ok) expect(missingRead.errorType).toBe("missing");
      const missingLogic = evaluateLeadLogicCheck({
        version: "original",
        runId: "nonexistent_run",
        uiBannerSeen: true,
        uiBannerText: "Заявка отправлена",
        storageRead: missingRead,
      });
      expect(missingLogic.status).toBe("inconclusive");

      // Uninitialized store (missing resetAt) must be inconclusive
      const uninitFile = path.join(tmpDir, "run-uninit.json");
      fs.writeFileSync(uninitFile, JSON.stringify({ leads: [] }), "utf8");
      const uninitRead = readLeadStore({ runId: "uninit" });
      expect(uninitRead.ok).toBe(false);
      if (!uninitRead.ok) expect(uninitRead.errorType).toBe("uninitialized");

      // UI missing confirmation
      const runClean = resetLeadStore("run_a");
      expect(runClean.leads).toHaveLength(0);
      appendLead(
        { version: "fixed", name: "Test", email: "a@b.c", company: "Co" },
        "run_a"
      );
      const readA = readLeadStore({ runId: "run_a" });
      const noBanner = evaluateLeadLogicCheck({
        version: "fixed",
        runId: "run_a",
        uiBannerSeen: false,
        uiBannerText: "",
        storageRead: readA,
      });
      expect(noBanner.status).toBe("confirmed_issue");
      expect(noBanner.actual).toContain("Подтверждение в UI не появилось");

      // Valid single lead
      const valid = evaluateLeadLogicCheck({
        version: "fixed",
        runId: "run_a",
        uiBannerSeen: true,
        uiBannerText: "Заявка отправлена",
        storageRead: readA,
      });
      expect(valid.status).toBe("passed");

      // Duplicate leads in parallel separate run_b without affecting run_a
      resetLeadStore("run_b");
      appendLead({ version: "fixed", name: "T1", email: "1@b.c", company: "Co" }, "run_b");
      appendLead({ version: "fixed", name: "T2", email: "2@b.c", company: "Co" }, "run_b");
      const readB = readLeadStore({ runId: "run_b" });
      const dupCheck = evaluateLeadLogicCheck({
        version: "fixed",
        runId: "run_b",
        uiBannerSeen: true,
        uiBannerText: "Заявка отправлена",
        storageRead: readB,
      });
      expect(dupCheck.status).toBe("confirmed_issue");
      expect(dupCheck.actual.toLowerCase()).toContain("дубликат");
      // run_a still has exactly 1 lead
      const reReadA = readLeadStore({ runId: "run_a" });
      expect(reReadA.ok && reReadA.leads.length === 1).toBe(true);
    } finally {
      if (prevEnv === undefined) delete process.env.AUDIT_STORE_PATH;
      else process.env.AUDIT_STORE_PATH = prevEnv;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("validates recorded report and live API schema cleanly, rejecting corrupted reports", () => {
    expect(validateAuditReport({ broken: true }).ok).toBe(false);
    expect(validateLiveApiResponse({ ok: true, version: "fixed", checks: [] }).ok).toBe(false);

    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "audit-corrupt-rep-"));
    try {
      const repDir = path.join(tmpRoot, "public", "reports");
      fs.mkdirSync(repDir, { recursive: true });
      fs.writeFileSync(path.join(repDir, "original-report.json"), "{ not-valid-json", "utf8");
      const corrupt = loadRecordedReport("original", tmpRoot);
      expect(corrupt.ok).toBe(false);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("normalizes recorded report sources, rejects stale/mismatched live responses, and distinguishes partial-inconclusive runs", () => {
    const mockRecorded = [
      {
        id: "logic-lead-persistence",
        category: "logic" as const,
        title: "Logic",
        status: "confirmed_issue" as const,
        dataSource: "recorded_playwright" as const,
        checkedAt: "2026-11-29T10:00:00Z",
        expected: "1",
        actual: "0",
        impact: "loss",
        suggestedFix: "fix",
        evidence: {},
      },
      {
        id: "sec-lockfile-minimist",
        category: "security" as const,
        title: "Lockfile",
        status: "confirmed_issue" as const,
        dataSource: "fixture_lockfile" as const,
        checkedAt: "2026-11-29T10:00:01Z",
        expected: ">=1.2.6",
        actual: "1.2.5",
        impact: "cve",
        suggestedFix: "bump",
        evidence: {},
      },
      {
        id: "param-csp",
        category: "params" as const,
        title: "CSP",
        status: "confirmed_issue" as const,
        dataSource: "live_stand_request" as const,
        checkedAt: "2026-11-29T10:00:02Z",
        expected: "csp",
        actual: "missing",
        impact: "xss",
        suggestedFix: "add",
        evidence: {},
      },
    ];

    const normalized = normalizeRecordedChecks(mockRecorded);
    expect(normalized[0]?.dataSource).toBe("recorded_playwright");
    expect(normalized[1]?.dataSource).toBe("fixture_lockfile");
    expect(normalized[2]?.dataSource).toBe("recorded_playwright");
    expect(normalized[2]?.checkedAt).toBe("2026-11-29T10:00:02Z");

    // Stale sequence & mismatched stand version must both be rejected
    expect(
      shouldAcceptLiveResponse({
        latestSeqForVersion: 4,
        responseSeq: 2,
        requestedVersion: "original",
        responseVersion: "original",
      })
    ).toBe(false);
    expect(
      shouldAcceptLiveResponse({
        latestSeqForVersion: 4,
        responseSeq: 4,
        requestedVersion: "original",
        responseVersion: "fixed",
      })
    ).toBe(false);
    expect(
      shouldAcceptLiveResponse({
        latestSeqForVersion: 4,
        responseSeq: 4,
        requestedVersion: "original",
        responseVersion: "original",
      })
    ).toBe(true);

    // Partial inconclusive check distinguishes "response received" vs "all completed"
    const partialLive = {
      status: "live" as const,
      version: "fixed" as const,
      checks: [
        { ...normalized[1]!, status: "passed" as const },
        { ...normalized[2]!, status: "inconclusive" as const, dataSource: "live_stand_request" as const },
      ],
    };
    const shown = resolveDisplayedChecks({
      baseChecks: normalized,
      liveState: partialLive,
      activeVersion: "fixed",
    });
    const banner = deriveLiveSyncBannerState({
      liveState: partialLive,
      activeVersion: "fixed",
      displayedChecks: shown,
    });
    expect(banner.kind).toBe("live_partial");
    expect(banner.inconclusiveCount).toBe(4);
    expect(summarizeChecks(shown).total).toBe(6);
    expect(summarizeChecks(shown).inconclusive).toBe(4);
  });

  it("enforces expected check IDs: blocks false '2 / 2' on partial HTTP 200, flags duplicates & unexpected IDs, and distinguishes abort from timeout", () => {
    const fixedReport = loadRecordedReport("fixed", ROOT);
    expect(fixedReport.ok).toBe(true);
    if (!fixedReport.ok) return;

    // 1. Partial HTTP 200 returning only 1 passing header check (param-nosniff)
    const oneHeaderOnly = [
      {
        id: "param-nosniff",
        category: "params" as const,
        title: "X-Content-Type-Options",
        status: "passed" as const,
        reasonCode: "nosniff_ok" as const,
        dataSource: "live_stand_request" as const,
        checkedAt: "2026-11-29T18:00:00Z",
        expected: "nosniff",
        actual: "X-Content-Type-Options: nosniff",
        impact: "none",
        suggestedFix: "none",
        evidence: { route: "/stand/fixed" },
      },
    ];
    const partialLive = {
      status: "live" as const,
      version: "fixed" as const,
      checkedAt: "2026-11-29T18:00:00Z",
      checks: oneHeaderOnly,
    };
    const reconciledPartial = resolveReconciledChecks({
      baseChecks: fixedReport.report.checks,
      liveState: partialLive,
      activeVersion: "fixed",
    });
    const partialSummary = summarizeChecks(reconciledPartial.checks);
    const partialBanner = deriveLiveSyncBannerState({
      liveState: partialLive,
      activeVersion: "fixed",
      displayedChecks: reconciledPartial.checks,
      reconciled: reconciledPartial,
    });
    expect(partialSummary.total).toBe(EXPECTED_REPORT_CHECK_IDS.length);
    expect(partialSummary.passed).toBe(2); // logic (from fixed baseline) + param-nosniff
    expect(partialSummary.inconclusive).toBe(4);
    expect(reconciledPartial.completeSet).toBe(false);
    expect(reconciledPartial.missingIds).toEqual([
      "sec-api-contract",
      "sec-lockfile-minimist",
      "param-cookie-flags",
      "param-csp",
    ]);
    expect(partialBanner.kind).toBe("live_partial");
    for (const item of reconciledPartial.checks) {
      if (item.status === "inconclusive") {
        const enItem = localizeCheckForDisplay(item, "en");
        expect(enItem.actual).not.toMatch(/[А-Яа-яЁё]/);
      }
    }

    // 2. Duplicate IDs + unexpected/extraneous IDs cannot shrink denominator or look complete
    const nonLogicFromBase = fixedReport.report.checks.filter((c) => c.category !== "logic");
    const dupAndExtra = [
      ...nonLogicFromBase,
      nonLogicFromBase.find((c) => c.id === "param-nosniff")!,
      {
        ...nonLogicFromBase[0]!,
        id: "unexpected-custom-check",
      },
    ];
    const reconciledDup = reconcileLiveChecks({
      baseChecks: fixedReport.report.checks,
      liveChecks: dupAndExtra,
      activeVersion: "fixed",
      liveCheckedAt: "2026-11-29T18:00:00Z",
    });
    const dupBanner = deriveLiveSyncBannerState({
      liveState: { status: "live", version: "fixed", checks: dupAndExtra },
      activeVersion: "fixed",
      displayedChecks: reconciledDup.checks,
      reconciled: reconciledDup,
    });
    expect(reconciledDup.checks).toHaveLength(6);
    expect(reconciledDup.duplicateIds).toEqual(["param-nosniff"]);
    expect(reconciledDup.unexpectedIds).toEqual(["unexpected-custom-check"]);
    expect(reconciledDup.completeSet).toBe(false);
    expect(dupBanner.kind).toBe("live_partial");
    expect(dupBanner.inconclusiveCount).toBe(1);

    // 3. Full canonical live response -> live_complete and 6 / 6
    const reconciledFull = reconcileLiveChecks({
      baseChecks: fixedReport.report.checks,
      liveChecks: nonLogicFromBase,
      activeVersion: "fixed",
      liveCheckedAt: "2026-11-29T18:00:00Z",
    });
    const fullBanner = deriveLiveSyncBannerState({
      liveState: { status: "live", version: "fixed", checks: nonLogicFromBase },
      activeVersion: "fixed",
      displayedChecks: reconciledFull.checks,
      reconciled: reconciledFull,
    });
    expect(reconciledFull.completeSet).toBe(true);
    expect(fullBanner.kind).toBe("live_complete");
    expect(summarizeChecks(reconciledFull.checks)).toEqual({
      total: 6,
      passed: 6,
      confirmed_issue: 0,
      needs_review: 0,
      inconclusive: 0,
    });

    // 4. Switching/superseded abort is NEVER treated as timeout
    const abortErr = Object.assign(new Error("The operation was aborted"), { name: "AbortError" });
    expect(classifyLiveAbort("switched", abortErr)).toBe("cancelled");
    expect(classifyLiveAbort("superseded", abortErr)).toBe("cancelled");
    expect(classifyLiveAbort("timeout", abortErr)).toBe("timeout");
    expect(classifyLiveAbort(null, abortErr)).toBe("timeout");
    expect(classifyLiveAbort(null, new Error("ECONNRESET"))).toBe("network");
  });
});
