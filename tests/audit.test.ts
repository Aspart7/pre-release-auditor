import { describe, expect, it } from "vitest";
import path from "node:path";
import { checkDependencyLockfile, checkSourceApiContract } from "../src/lib/audit/check-source";
import { evaluateHttpParameters } from "../src/lib/audit/check-http";
import { evaluateLeadLogicCheck } from "../src/lib/audit/check-logic";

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
