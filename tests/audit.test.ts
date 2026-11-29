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
import { evaluateHttpParameters } from "../src/lib/audit/check-http";
import { evaluateLeadLogicCheck } from "../src/lib/audit/check-logic";
import { summarizeChecks } from "../src/lib/audit/types";

const ROOT = path.resolve(__dirname, "..");

describe("Pre-release Auditor Core Checks", () => {
  it("flags leaked internal fields in original profile route and passes fixed route", () => {
    const orig = checkSourceApiContract("original", ROOT);
    expect(orig.status).toBe("confirmed_issue");
    expect(orig.evidence.extraFields).toContain("internalRiskNotes");
    expect(orig.evidence.extraFields).toContain("adminWebhookToken");
    expect(orig.evidence.filePath).toBe("src/app/api/stand/original/profile/route.ts");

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

  it("returns inconclusive (NEVER passed) for unsupported source syntax or malformed JSON payloads", () => {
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
    expect(
      parseSourceJsonObjectKeys("export async function GET() { return NextResponse.json({ id: '1' ")
        .ok
    ).toBe(false);

    // Temp repo directory with unsupported route handler -> checkSourceApiContract MUST be inconclusive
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
      expect(unparsedCheck.actual).toContain("Проверка не завершилась");

      const badLock = checkDependencyLockfile("fixed", tmpRoot);
      expect(badLock.status).toBe("inconclusive");
      expect(badLock.actual).toContain("Проверка не завершилась");

      const nullPayload = evaluateApiContractPayload({ version: "fixed", payload: null });
      const arrayPayload = evaluateApiContractPayload({ version: "fixed", payload: ["a"] });
      const incompletePayload = evaluateApiContractPayload({
        version: "fixed",
        payload: { id: "only_one_field" },
      });
      expect(nullPayload.status).toBe("inconclusive");
      expect(arrayPayload.status).toBe("inconclusive");
      expect(incompletePayload.status).toBe("inconclusive");

      // Confirm inconclusive checks NEVER increment summary.passed
      const summary = summarizeChecks([unparsedCheck, badLock, nullPayload, arrayPayload]);
      expect(summary.total).toBe(4);
      expect(summary.passed).toBe(0);
      expect(summary.inconclusive).toBe(4);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("matches vulnerable minimist@1.2.5 in original lockfile fixture and passes fixed@1.2.8", () => {
    const origDep = checkDependencyLockfile("original", ROOT);
    expect(origDep.status).toBe("confirmed_issue");
    expect(origDep.evidence.advisoryId).toContain("GHSA-xvch-5gv4-984h");

    const fixedDep = checkDependencyLockfile("fixed", ROOT);
    expect(fixedDep.status).toBe("passed");
  });

  it("returns inconclusive when storage read fails and separates 0 vs 1 saved lead cleanly", () => {
    const errRes = evaluateLeadLogicCheck({
      version: "original",
      uiBannerSeen: true,
      uiBannerText: "Заявка отправлена",
      storageRead: { ok: false, storePath: "/tmp/store.json", error: "EACCES permission denied" },
    });
    expect(errRes.status).toBe("inconclusive");
    expect(errRes.actual).toContain("Проверка не завершилась");

    const lostLead = evaluateLeadLogicCheck({
      version: "original",
      uiBannerSeen: true,
      uiBannerText: "Заявка отправлена",
      storageRead: { ok: true, storePath: "/tmp/store.json", resetAt: "now", leads: [] },
    });
    expect(lostLead.status).toBe("confirmed_issue");
    expect(lostLead.actual).toBe("Ожидали 1 заявку · Сохранено 0");

    const savedLead = evaluateLeadLogicCheck({
      version: "fixed",
      uiBannerSeen: true,
      uiBannerText: "Заявка отправлена",
      storageRead: {
        ok: true,
        storePath: "/tmp/store.json",
        resetAt: "now",
        leads: [
          {
            id: "lead_1",
            version: "fixed",
            name: "Алия Серикова",
            email: "demo@kaspianflow.example",
            company: "Kaspian Flow",
            createdAt: "2026-11-29T12:00:00Z",
          },
        ],
      },
    });
    expect(savedLead.status).toBe("passed");
    expect(savedLead.actual).toBe("Ожидали 1 заявку · Сохранено 1");
  });

  it("scores weak vs hardened HTTP response headers across Cookie, CSP, and nosniff", () => {
    const weak = evaluateHttpParameters({
      route: "/stand/original",
      setCookie: "stand_session=demo_orig_session; Path=/",
      csp: null,
      xContentTypeOptions: null,
    });
    expect(weak).toHaveLength(3);
    expect(weak.every((c) => c.status === "confirmed_issue")).toBe(true);

    const hardened = evaluateHttpParameters({
      route: "/stand/fixed",
      setCookie: "stand_session=demo_fixed_session; Path=/; HttpOnly; Secure; SameSite=Lax",
      csp: "default-src 'self'; frame-ancestors 'none'",
      xContentTypeOptions: "nosniff",
    });
    expect(hardened).toHaveLength(3);
    expect(hardened.every((c) => c.status === "passed")).toBe(true);
  });
});
