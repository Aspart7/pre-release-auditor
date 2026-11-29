import type {
  AuditCheckItem,
  AuditDataSource,
  AuditReasonCode,
  AuditReasonParams,
  AuditStatus,
  LiveSyncErrorCode,
} from "./types";

export type AuditorLang = "ru" | "en";

export const AUDITOR_STATUS_LABELS: Record<AuditorLang, Record<AuditStatus, string>> = {
  ru: {
    passed: "Прошло",
    confirmed_issue: "Подтверждена проблема",
    needs_review: "Требует уточнения",
    inconclusive: "Проверка не завершилась",
  },
  en: {
    passed: "Passed",
    confirmed_issue: "Confirmed issue",
    needs_review: "Needs review",
    inconclusive: "Check did not complete",
  },
};

export const DATA_SOURCE_LABELS: Record<AuditorLang, Record<AuditDataSource, string>> = {
  ru: {
    recorded_playwright: "Запись теста",
    live_stand_request: "Текущий запрос к стенду",
    fixture_lockfile: "Тестовый lockfile",
  },
  en: {
    recorded_playwright: "Recorded run",
    live_stand_request: "Live stand check",
    fixture_lockfile: "Test lockfile",
  },
};

export function formatLiveSyncError(
  code: LiveSyncErrorCode,
  params: AuditReasonParams,
  lang: AuditorLang
): string {
  const status = params.status ?? "";
  const route = String(params.route ?? "/api/audit/live");
  const error = String(params.error ?? "");
  if (lang === "en") {
    switch (code) {
      case "live_endpoint_http_error":
        return `Endpoint ${route} returned HTTP ${status}.`;
      case "live_endpoint_timeout":
        return `Live stand check timed out after ${params.timeoutMs ?? 7000} ms.`;
      case "live_endpoint_schema_invalid":
        return error ? `Invalid live response schema (${error}).` : "Invalid live response schema.";
      case "live_endpoint_network_error":
        return error ? `Network error reaching ${route}: ${error}.` : `Network error reaching ${route}.`;
    }
  }
  switch (code) {
    case "live_endpoint_http_error":
      return `Эндпоинт ${route} вернул HTTP ${status}.`;
    case "live_endpoint_timeout":
      return `Таймаут живого запроса к стенду (${params.timeoutMs ?? 7000} мс).`;
    case "live_endpoint_schema_invalid":
      return error ? `Некорректная схема ответа (${error}).` : "Некорректная схема ответа live-аудита.";
    case "live_endpoint_network_error":
      return error ? `Сетевая ошибка при запросе ${route}: ${error}.` : `Сетевая ошибка при запросе ${route}.`;
  }
}

interface LocalizedCopy {
  title: string;
  expected: string;
  actual: string;
  impact: string;
  fix: string;
  traceSteps?: string[];
}

function pStr(params: AuditReasonParams, key: string, fallback = ""): string {
  const val = params[key];
  return val === undefined || val === null ? fallback : String(val);
}

function buildEnByReasonCode(
  code: AuditReasonCode,
  p: AuditReasonParams,
  item: AuditCheckItem
): LocalizedCopy {
  const route = pStr(p, "route", item.evidence.route ?? "/stand");
  switch (code) {
    case "http_non_2xx":
      return {
        title: `HTTP check for route ${route}`,
        expected: "HTTP 200 OK from the stand route to inspect security headers",
        actual: `Check did not complete: stand route ${route} returned HTTP ${pStr(p, "status")}`,
        impact: "Security headers cannot be verified reliably when the stand responds with a non-2xx HTTP status.",
        fix: "Verify that the stand route returns HTTP 200 OK and retry the live check.",
      };
    case "http_redirect": {
      const loc = pStr(p, "location");
      return {
        title: `HTTP check for route ${route}`,
        expected: "HTTP 200 OK from the stand route without unexpected redirects",
        actual: `Check did not complete: unexpected HTTP ${pStr(p, "status")} redirect${loc ? ` -> ${loc}` : ""}`,
        impact: "Redirects prevent inspecting final response headers on the target stand route.",
        fix: "Check stand route availability without redirects and retry.",
      };
    }
    case "http_timeout":
      return {
        title: `HTTP check for route ${route}`,
        expected: "HTTP 200 OK from the stand route within timeout",
        actual: `Check did not complete: request to ${route} timed out (${pStr(p, "timeoutMs", "6000")} ms)`,
        impact: "Response headers could not be retrieved from the server before timeout.",
        fix: "Check stand responsiveness and retry the live HTTP check.",
      };
    case "http_unreachable":
      return {
        title: `HTTP check for route ${route}`,
        expected: "HTTP 200 OK from the stand route to inspect security headers",
        actual: `Check did not complete: route ${route} unreachable (${pStr(p, "error", "network error")})`,
        impact: "Unable to connect to the target stand to read HTTP headers.",
        fix: "Ensure the target server is reachable and retry the live HTTP check.",
      };
    case "cookie_missing":
      return {
        title: "Session cookie attributes (stand_session)",
        expected: "Set-Cookie for stand_session includes HttpOnly, Secure, and SameSite=Lax/Strict",
        actual: "Set-Cookie header for stand_session is missing",
        impact: "Without HttpOnly, Secure, and SameSite, session cookies are exposed to XSS or CSRF attacks.",
        fix: "Set stand_session with ; HttpOnly; Secure; SameSite=Lax in middleware.",
      };
    case "cookie_other_only":
      return {
        title: "Session cookie attributes (stand_session)",
        expected: "Set-Cookie for stand_session includes HttpOnly, Secure, and SameSite=Lax/Strict",
        actual: "Other Set-Cookie headers present, but target cookie stand_session is missing",
        impact: "Target session cookie attributes cannot be verified when stand_session is absent.",
        fix: "Issue stand_session with ; HttpOnly; Secure; SameSite=Lax on stand routes.",
      };
    case "cookie_missing_flags":
      return {
        title: "Session cookie attributes (stand_session)",
        expected: "Set-Cookie for stand_session includes HttpOnly, Secure, and SameSite=Lax/Strict",
        actual: `stand_session found, missing required attributes: ${pStr(p, "missing")}`,
        impact: "Without HttpOnly, Secure, and SameSite, session cookies are exposed to XSS or CSRF attacks.",
        fix: "Add ; HttpOnly; Secure; SameSite=Lax on stand_session in middleware.",
      };
    case "cookie_ok":
      return {
        title: "Session cookie attributes (stand_session)",
        expected: "Set-Cookie for stand_session includes HttpOnly, Secure, and SameSite=Lax/Strict",
        actual: `Enabled: HttpOnly; Secure; SameSite=${pStr(p, "sameSite", "Lax")}`,
        impact: "Session cookie is hardened against JS access and cross-site leakage.",
        fix: "No fix needed: cookie flags are verified on stand_session.",
      };
    case "csp_missing":
      return {
        title: "Content-Security-Policy (CSP) header",
        expected: "Content-Security-Policy includes default-src 'self' and strictly frame-ancestors 'none'",
        actual: "Content-Security-Policy header is missing",
        impact: "Missing CSP leaves pages exposed to script injection and iframe clickjacking.",
        fix: "Serve one Content-Security-Policy with default-src 'self' and frame-ancestors 'none'.",
      };
    case "csp_multi_policy":
      return {
        title: "Content-Security-Policy (CSP) header",
        expected: "Single unambiguous Content-Security-Policy with default-src 'self' and frame-ancestors 'none'",
        actual: "Check did not complete: multiple comma-separated CSP policies detected (unsupported ambiguous header)",
        impact: "Comma-separated multiple CSP policies cannot be verified safely by this check and must not pass silently.",
        fix: "Consolidate into a single Content-Security-Policy header without commas.",
      };
    case "csp_frame_ancestors_conflicting":
      return {
        title: "Content-Security-Policy (CSP) header",
        expected: "frame-ancestors must strictly be 'none' without any other sources",
        actual: `CSP violation: conflicting sources in frame-ancestors (${pStr(p, "value")}) — 'none' alone is required`,
        impact: "Per CSP3, mixing 'none' with other origins invalidates the full framing block.",
        fix: "Replace frame-ancestors tokens strictly with frame-ancestors 'none'.",
      };
    case "csp_ambiguous_sources":
      return {
        title: "Content-Security-Policy (CSP) header",
        expected: "Unambiguous source expressions in default-src 'self' and frame-ancestors 'none'",
        actual: `Check did not complete: ambiguous source list in ${pStr(p, "directive")} (${pStr(p, "value")})`,
        impact: "Combining 'none' with other source tokens creates an ambiguous CSP policy.",
        fix: "Keep default-src 'self' cleanly without mixing 'none' and other tokens.",
      };
    case "csp_duplicate_effective_fail":
      return {
        title: "Content-Security-Policy (CSP) header",
        expected: "Single default-src 'self' and frame-ancestors 'none' directives (CSP3 first-directive-wins)",
        actual: `CSP violation on duplicate directive (${pStr(p, "duplicates")}): effective first ${pStr(p, "directive")} is ${pStr(p, "effectiveValue")}`,
        impact: "Per W3C CSP3 §2.2.1, browsers enforce only the first occurrence and ignore duplicate directives.",
        fix: "Remove duplicate directives and set valid default-src 'self' and frame-ancestors 'none'.",
      };
    case "csp_duplicate_directive":
      return {
        title: "Content-Security-Policy (CSP) header",
        expected: "No duplicate default-src or frame-ancestors directives",
        actual: `Check did not complete: duplicate CSP directive (${pStr(p, "directives")}) makes policy ambiguous`,
        impact: "Browsers ignore duplicate directives after the first one (CSP3 §2.2.1), signaling misconfiguration.",
        fix: "Remove duplicate directives so each CSP directive appears only once.",
      };
    case "csp_invalid_directives":
      return {
        title: "Content-Security-Policy (CSP) header",
        expected: "Content-Security-Policy includes default-src 'self' and strictly frame-ancestors 'none'",
        actual: `CSP violation: default-src=${pStr(p, "defaultSrc")}, frame-ancestors=${pStr(p, "frameAncestors")}`,
        impact: "Weak or missing default-src 'self' or frame-ancestors 'none' increases XSS/clickjacking risk.",
        fix: "Set default-src 'self' and strictly frame-ancestors 'none'.",
      };
    case "csp_ok":
      return {
        title: "Content-Security-Policy (CSP) header",
        expected: "Content-Security-Policy includes default-src 'self' and strictly frame-ancestors 'none'",
        actual: "Verified directives: default-src 'self' and frame-ancestors 'none'",
        impact: "Active CSP restricts default sources to same-origin and blocks iframe clickjacking.",
        fix: "No fix needed: required CSP directives verified.",
      };
    case "nosniff_missing":
      return {
        title: "MIME-sniffing protection (X-Content-Type-Options)",
        expected: "X-Content-Type-Options: nosniff",
        actual: "X-Content-Type-Options header is missing",
        impact: "Browsers may sniff plain responses as executable content.",
        fix: "Send X-Content-Type-Options: nosniff on stand routes.",
      };
    case "nosniff_mismatch":
      return {
        title: "MIME-sniffing protection (X-Content-Type-Options)",
        expected: "X-Content-Type-Options: nosniff",
        actual: `X-Content-Type-Options: ${pStr(p, "value")}`,
        impact: "Incorrect header value fails to enforce strict MIME-type checking.",
        fix: "Set X-Content-Type-Options: nosniff.",
      };
    case "nosniff_ok":
      return {
        title: "MIME-sniffing protection (X-Content-Type-Options)",
        expected: "X-Content-Type-Options: nosniff",
        actual: "X-Content-Type-Options: nosniff",
        impact: "Strict nosniff header blocks MIME type confusion.",
        fix: "No fix needed.",
      };
    case "api_http_non_2xx":
      return {
        title: "Public API contract (/profile)",
        expected: "HTTP 200 OK with strictly PUBLIC_PROFILE_CONTRACT keys",
        actual: `Check did not complete: ${route} returned HTTP ${pStr(p, "status")}`,
        impact: "Unable to read the live public API payload to verify its JSON contract.",
        fix: "Ensure the profile endpoint responds with HTTP 200 OK and JSON payload.",
      };
    case "api_timeout":
      return {
        title: "Public API contract (/profile)",
        expected: "HTTP 200 OK with strictly PUBLIC_PROFILE_CONTRACT keys",
        actual: `Check did not complete: API request timed out (${pStr(p, "timeoutMs", "6000")} ms)`,
        impact: "Unable to retrieve live API payload before timeout.",
        fix: "Check stand API responsiveness and retry.",
      };
    case "api_unreachable":
      return {
        title: "Public API contract (/profile)",
        expected: "HTTP 200 OK with strictly PUBLIC_PROFILE_CONTRACT keys",
        actual: `Check did not complete: failed reading API (${pStr(p, "error", "network error")})`,
        impact: "Unable to read live API JSON response.",
        fix: "Verify stand API endpoint availability and retry.",
      };
    case "api_invalid_json":
      return {
        title: "Public API contract (/profile)",
        expected: "Valid JSON object matching PUBLIC_PROFILE_CONTRACT",
        actual: "Check did not complete: API response is not a JSON object",
        impact: "Cannot verify absence of field leaks on a non-object response.",
        fix: "Return a JSON object conforming to PUBLIC_PROFILE_CONTRACT.",
      };
    case "api_empty_object":
      return {
        title: "Public API contract (/profile)",
        expected: "Valid JSON object matching PUBLIC_PROFILE_CONTRACT",
        actual: "Check did not complete: API returned an empty JSON object",
        impact: "An empty object cannot pass contract validation.",
        fix: "Populate all required PUBLIC_PROFILE_CONTRACT fields.",
      };
    case "api_extra_fields":
      return {
        title: "Public API contract (/profile): extra internal fields leaked",
        expected: "Strictly PUBLIC_PROFILE_CONTRACT keys: id, companyName, plan, contactEmail, createdAt",
        actual: `Extra fields returned in JSON response: ${pStr(p, "fields")}`,
        impact: "Any unauthenticated caller inspecting /profile receives internal notes and tokens in public JSON.",
        fix: "Explicitly project allowed fields from PUBLIC_PROFILE_CONTRACT and strip internal keys.",
      };
    case "api_missing_fields":
      return {
        title: "Public API contract (/profile)",
        expected: "Strictly PUBLIC_PROFILE_CONTRACT keys: id, companyName, plan, contactEmail, createdAt",
        actual: `Check did not complete: missing expected contract fields (${pStr(p, "fields")})`,
        impact: "Incomplete payload cannot pass public contract verification.",
        fix: "Restore all required PUBLIC_PROFILE_CONTRACT fields in the handler.",
      };
    case "api_contract_ok":
      return {
        title: "Public API contract (/profile): matches allowlist",
        expected: "Strictly PUBLIC_PROFILE_CONTRACT keys: id, companyName, plan, contactEmail, createdAt",
        actual: `JSON response strictly matches allowed fields: ${pStr(p, "fields")}`,
        impact: "No internal fields leak from the public profile endpoint.",
        fix: "No fix needed: live response strictly matches contract keys.",
      };
    case "api_source_missing":
      return {
        title: "Public API contract (/profile)",
        expected: "Strictly PUBLIC_PROFILE_CONTRACT keys",
        actual: "Check did not complete: handler source file unavailable in server bundle",
        impact: "Unable to read route handler source.",
        fix: "Include route source files via outputFileTracingIncludes.",
      };
    case "api_source_read_error":
      return {
        title: "Public API contract (/profile)",
        expected: "Strictly PUBLIC_PROFILE_CONTRACT keys",
        actual: `Check did not complete: source read error (${pStr(p, "error")})`,
        impact: "Unable to inspect route handler source.",
        fix: "Verify file permissions for API handler source.",
      };
    case "api_source_unparseable":
      return {
        title: "Public API contract (/profile)",
        expected: "Strictly PUBLIC_PROFILE_CONTRACT keys",
        actual: "Check did not complete: static analyzer could not parse returned object keys",
        impact: "Unparsed handler code cannot be marked as passed.",
        fix: "Inspect live JSON response or return an explicit object literal.",
      };
    case "lockfile_missing":
      return {
        title: "Dependency lockfile feed check (minimist)",
        expected: "minimist >= 1.2.6",
        actual: "Check did not complete: test lockfile fixture unavailable in bundle",
        impact: "Lockfile feed could not be read.",
        fix: "Include fixtures/*.json in outputFileTracingIncludes.",
      };
    case "lockfile_corrupt":
      return {
        title: "Dependency lockfile feed check (minimist)",
        expected: "minimist >= 1.2.6",
        actual: `Check did not complete: malformed lockfile JSON (${pStr(p, "error")})`,
        impact: "Malformed lockfile prevents dependency verification.",
        fix: "Fix JSON syntax in the lockfile fixture.",
      };
    case "lockfile_bad_semver":
      return {
        title: "Dependency lockfile feed check (minimist)",
        expected: "minimist >= 1.2.6",
        actual: "Check did not complete: could not parse semver version for minimist",
        impact: "Missing version cannot pass dependency check.",
        fix: "Verify packages[\"node_modules/minimist\"].version in lockfile.",
      };
    case "lockfile_vulnerable":
      return {
        title: "Dependency lockfile feed check (minimist)",
        expected: "minimist >= 1.2.6 (free of GHSA-xvch-5gv4-984h)",
        actual: `Detected vulnerable version minimist@${pStr(p, "version")} in test lockfile`,
        impact: "Prototype Pollution vulnerability (GHSA-xvch-5gv4-984h / CVE-2021-44906) in test fixture lockfile.",
        fix: "Upgrade minimist in fixture lockfile to >= 1.2.6 (e.g., 1.2.8).",
      };
    case "lockfile_ok":
      return {
        title: "Dependency lockfile feed check (minimist)",
        expected: "minimist >= 1.2.6",
        actual: `Detected patched version minimist@${pStr(p, "version")}`,
        impact: "Known advisory GHSA-xvch-5gv4-984h is patched in test fixture.",
        fix: "No fix needed: dependency version in lockfile is up to date.",
      };
    case "logic_storage_error": {
      const bSeen = Boolean(p.bannerSeen);
      return {
        title: "Isolated lead storage persistence check",
        expected: "1 new lead record in isolated storage after form submission",
        actual: `Check did not complete: storage read failed (${pStr(p, "errorType", "read_error")})`,
        impact: "Storage could not be read reliably, so lead persistence cannot be confirmed.",
        fix: "Initialize/reset isolated storage and re-run Playwright verification.",
        traceSteps: [
          "Form submitted on Kaspian Flow stand (Playwright)",
          bSeen ? `Site showed banner (“${pStr(p, "bannerText", "Заявка отправлена")}”)` : "Confirmation banner did not appear",
          `Storage read failed (${pStr(p, "errorType", "read_error")})`,
        ],
      };
    }
    case "logic_missing_ui_banner":
      return {
        title: "Missing submit confirmation in UI",
        expected: "UI displays “Заявка отправлена” and isolated storage saves 1 record",
        actual: `UI confirmation banner did not appear · Storage records: ${pStr(p, "count", "0")}`,
        impact: "Visitors see no confirmation and either resubmit or abandon the form.",
        fix: "Show clear UI confirmation only after receiving 201 Created from the server.",
        traceSteps: [
          "Form submitted on Kaspian Flow stand (Playwright)",
          "Confirmation banner did not appear",
          `Isolated storage record count: ${pStr(p, "count", "0")}`,
        ],
      };
    case "logic_silent_loss":
      return {
        title: "False submit confirmation (silent lead loss)",
        expected: "1 lead saved in isolated storage after the green confirmation banner",
        actual: "The form said the request was sent. The server saved nothing (0).",
        impact: "Visitors see a green confirmation and close the tab while zero records reach storage — direct lead loss.",
        fix: "Persist via appendLead() in the leads handler and return 201 only after storage write succeeds.",
        traceSteps: [
          "Form submitted on Kaspian Flow test stand (Playwright)",
          `Site showed green confirmation (“Request sent” / “${pStr(p, "bannerText", "Заявка отправлена")}”)`,
          "Isolated storage verified: 0 requests saved",
        ],
      };
    case "logic_duplicates":
      return {
        title: "Duplicate records after single form submission",
        expected: "Exactly 1 lead record after submitting the form once",
        actual: `Duplicates detected · Saved ${pStr(p, "count")} requests instead of 1`,
        impact: "Duplicate leads corrupt CRM pipelines and trigger redundant notifications.",
        fix: "Enforce submission idempotency and disable repeat submit while request is in flight.",
        traceSteps: [
          "Form submitted on Kaspian Flow test stand (Playwright)",
          `Site showed green confirmation (“Request sent” / “${pStr(p, "bannerText", "Заявка отправлена")}”)`,
          `Isolated storage verified: ${pStr(p, "count")} duplicate records`,
        ],
      };
    case "logic_ok":
      return {
        title: "Lead persisted in storage after UI confirmation",
        expected: "1 lead saved in isolated storage matching UI confirmation",
        actual: "After the fix, the server saved 1 request.",
        impact: "The UI confirmation matches the stored record count on the server.",
        fix: "No fix needed: lead submission is persisted cleanly.",
        traceSteps: [
          "Form submitted on Kaspian Flow test stand (Playwright)",
          `Site showed green confirmation (“Request sent” / “${pStr(p, "bannerText", "Заявка отправлена")}”)`,
          "Isolated storage verified: 1 request saved",
        ],
      };
    case "live_check_missing": {
      const checkId = pStr(p, "checkId", "unknown");
      return {
        title: pStr(p, "fallbackTitleEn", `Live check result (${checkId})`),
        expected: pStr(p, "expectedEn", "Completed live verification result for this check"),
        actual: `Check did not complete: live response omitted result for “${checkId}”`,
        impact: "Missing check results in a live response cannot be treated as passed or complete.",
        fix: "Ensure /api/audit/live returns every expected check ID and retry.",
      };
    }
    case "live_check_duplicate": {
      const checkId = pStr(p, "checkId", "unknown");
      const count = pStr(p, "count", "2");
      return {
        title: pStr(p, "fallbackTitleEn", `Live check result (${checkId})`),
        expected: pStr(p, "expectedEn", "Single authoritative live result for this check ID"),
        actual: `Check did not complete: live response returned duplicate entries for “${checkId}” (${count})`,
        impact: "Duplicate check entries make the live audit result ambiguous.",
        fix: "Return each expected check ID once in /api/audit/live and retry.",
      };
    }
    case "report_corrupt":
      return {
        title: "Loading and validating stored audit report",
        expected: "Valid JSON audit report from isolated test run",
        actual: `Check did not complete: stored report validation failed (${pStr(p, "error")})`,
        impact: "A corrupted report is never presented as a passing verification.",
        fix: "Re-run ALLOW_STAND_RESET=1 npm run audit:run in the isolated test environment.",
      };
  }
}

export function localizeCheckForDisplay(item: AuditCheckItem, lang: AuditorLang): AuditCheckItem {
  if (lang === "ru") return item;

  if (item.reasonCode) {
    const tr = buildEnByReasonCode(item.reasonCode, item.reasonParams ?? {}, item);
    return {
      ...item,
      title: tr.title,
      expected: tr.expected,
      actual: tr.actual,
      impact: tr.impact,
      suggestedFix: tr.fix,
      evidence: tr.traceSteps
        ? { ...item.evidence, traceSteps: tr.traceSteps }
        : item.evidence,
    };
  }

  // Fallback inference when reading an older recorded report without reasonCode
  if (item.id === "logic-lead-persistence") {
    const fallbackCode: AuditReasonCode =
      item.status === "passed"
        ? "logic_ok"
        : item.status === "inconclusive"
          ? "logic_storage_error"
          : "logic_silent_loss";
    const tr = buildEnByReasonCode(
      fallbackCode,
      {
        count: item.evidence.storageResult?.actualCount ?? 0,
        errorType: item.evidence.storageResult?.errorType ?? "read_error",
        bannerText: "Заявка отправлена",
      },
      item
    );
    return {
      ...item,
      title: tr.title,
      expected: tr.expected,
      actual: tr.actual,
      impact: tr.impact,
      suggestedFix: tr.fix,
      evidence: tr.traceSteps ? { ...item.evidence, traceSteps: tr.traceSteps } : item.evidence,
    };
  }

  return item;
}
