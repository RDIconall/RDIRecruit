import type {
  DigInPayload,
  InvestPayload,
  RoleReadPayload,
  VerificationPayload,
  VerificationVerdict,
} from "../types";

// Model replies and the rows copied from them are untrusted JSON: an applicant
// can steer the model into returning any value for any field. Everything that
// later reaches a string or array method goes through these helpers first.

export function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function asList(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

export function asText(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

export function asNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

export function asTextList(value: unknown): string[] {
  if (typeof value === "string") return value.trim() ? [value] : [];
  return asList(value).filter((item): item is string => typeof item === "string" && item.trim() !== "");
}

/** A list of objects; a lone object is treated as a one-item list. */
export function asRecordList(value: unknown): Record<string, unknown>[] {
  const single = asRecord(value);
  if (single) return [single];
  return asList(value)
    .map(asRecord)
    .filter((item): item is Record<string, unknown> => item !== null);
}

const VERIFICATION_VERDICTS: readonly VerificationVerdict[] = ["CONFIRMED", "DISCREPANCY", "UNVERIFIABLE"];

function verificationVerdict(value: unknown): VerificationVerdict {
  const upper = asText(value).trim().toUpperCase();
  return (VERIFICATION_VERDICTS as readonly string[]).includes(upper)
    ? (upper as VerificationVerdict)
    : "UNVERIFIABLE";
}

export function normalizeVerification(
  value: unknown,
  fallbackRead = "Unverified (no profile)",
): VerificationPayload {
  const v = asRecord(value) ?? {};
  return {
    read: asText(v.read, fallbackRead),
    claims: asRecordList(v.claims).map((claim) => ({
      category: asText(claim.category),
      application: asText(claim.application),
      profile: asText(claim.profile),
      verdict: verificationVerdict(claim.verdict),
      note: asText(claim.note),
    })),
    questions: asTextList(v.questions),
    actions: asTextList(v.actions),
  };
}

export function normalizeDigIn(value: unknown, defaults: Partial<DigInPayload> = {}): DigInPayload {
  const v = asRecord(value) ?? {};
  return {
    quality: asText(v.quality, defaults.quality ?? ""),
    mix: asText(v.mix, defaults.mix ?? ""),
    integrity: asText(v.integrity, defaults.integrity ?? ""),
    integrityNote: asText(v.integrityNote, defaults.integrityNote ?? ""),
    careerRead: asText(v.careerRead, defaults.careerRead ?? ""),
    resolve: asTextList(v.resolve),
  };
}

export function normalizeInvest(value: unknown): InvestPayload | null {
  const v = asRecord(value);
  if (!v) return null;
  return {
    complement: v.complement === "owner" ? "owner" : "technician",
    head: asText(v.head),
    removes: asText(v.removes),
    vector: asText(v.vector),
    summary: asText(v.summary),
    ask: typeof v.ask === "string" ? v.ask : null,
  };
}

export function normalizeRoleRead(value: unknown): RoleReadPayload | null {
  const v = asRecord(value);
  if (!v) return null;
  return {
    role: asText(v.role),
    company: asText(v.company),
    read: asText(v.read),
    level: asText(v.level),
    burden: asText(v.burden),
    stratum: asText(v.stratum),
    quote: asText(v.quote),
  };
}
