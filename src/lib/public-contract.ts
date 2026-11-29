/**
 * Explicit public API field contract for the Kaspian Flow demo stand.
 * The source-code auditor compares public API handler responses against this allowlist.
 */
export const PUBLIC_PROFILE_CONTRACT = [
  "id",
  "companyName",
  "plan",
  "contactEmail",
  "createdAt",
] as const;

export type PublicProfileContractField = (typeof PUBLIC_PROFILE_CONTRACT)[number];
export type StandVersion = "original" | "fixed";
