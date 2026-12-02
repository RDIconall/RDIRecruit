// Evaluation payloads are free-form JSON (evaluations.payload is jsonb), so the
// declared payload types are a promise the database does not keep. Every field
// the triage mapper touches is rebuilt here from what is actually stored: text
// fields that are not strings become "", list fields that are not arrays become
// [], and a payload that is not an object is treated as missing.

import type {
  AnswerGradePayload,
  AnswerProvenance,
  AnswerQuality,
  AnswerVerdict,
  AuthorshipConfidence,
  CandidateEvidenceCredit,
  DigInPayload,
  InvestPayload,
  RoleReadPayload,
  VerificationPayload,
  VerificationVerdict,
} from "../types";
import { parseFitRead, type FitRead } from "./fit-read";

export interface EvaluationSet {
  invest: InvestPayload | null;
  dig: DigInPayload | null;
  verification: VerificationPayload | null;
  roleReads: RoleReadPayload[];
  answerGrades: AnswerGradePayload[];
  fitRead?: FitRead | null;
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function optionalText<T extends string = string>(value: unknown): T | undefined {
  return typeof value === "string" ? (value as T) : undefined;
}

function texts(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

function records<T>(value: unknown, build: (o: Record<string, unknown>) => T): T[] {
  if (!Array.isArray(value)) return [];
  const out: T[] = [];
  for (const item of value) {
    const o = record(item);
    if (o) out.push(build(o));
  }
  return out;
}

export function investPayloadFrom(value: unknown): InvestPayload | null {
  const o = record(value);
  if (!o) return null;
  return {
    complement: o.complement === "owner" ? "owner" : "technician",
    head: text(o.head),
    removes: text(o.removes),
    vector: text(o.vector),
    summary: text(o.summary),
    ask: typeof o.ask === "string" ? o.ask : null,
  };
}

export function digInPayloadFrom(value: unknown): DigInPayload | null {
  const o = record(value);
  if (!o) return null;
  return {
    quality: text(o.quality),
    mix: text(o.mix),
    integrity: text(o.integrity),
    integrityNote: text(o.integrityNote),
    careerRead: text(o.careerRead),
    resolve: texts(o.resolve),
  };
}

export function verificationPayloadFrom(value: unknown): VerificationPayload | null {
  const o = record(value);
  if (!o) return null;
  return {
    read: text(o.read),
    claims: records(o.claims, (c) => ({
      category: text(c.category),
      application: text(c.application),
      profile: text(c.profile),
      verdict: text(c.verdict) as VerificationVerdict,
      note: text(c.note),
    })),
    questions: texts(o.questions),
    actions: texts(o.actions),
  };
}

function roleReadFrom(o: Record<string, unknown>): RoleReadPayload {
  return {
    role: text(o.role),
    company: text(o.company),
    read: text(o.read),
    level: text(o.level),
    burden: text(o.burden),
    stratum: text(o.stratum),
    quote: text(o.quote),
  };
}

function answerGradeFrom(o: Record<string, unknown>): AnswerGradePayload {
  return {
    question: text(o.question),
    answer: optionalText(o.answer),
    verdict: text(o.verdict) as AnswerVerdict,
    answerQuality: optionalText<AnswerQuality>(o.answerQuality),
    answerProvenance: optionalText<AnswerProvenance>(o.answerProvenance),
    authorshipConfidence: optionalText<AuthorshipConfidence>(o.authorshipConfidence),
    candidateEvidenceCredit: optionalText<CandidateEvidenceCredit>(o.candidateEvidenceCredit),
    capabilities: Array.isArray(o.capabilities) ? texts(o.capabilities) : undefined,
    provenanceNote: optionalText(o.provenanceNote),
    liveValidationQuestion: optionalText(o.liveValidationQuestion),
    present: texts(o.present),
    note: text(o.note),
    kind: text(o.kind),
  };
}

export function roleReadPayloadsFrom(value: unknown): RoleReadPayload[] {
  return records(value, roleReadFrom);
}

export function answerGradePayloadsFrom(value: unknown): AnswerGradePayload[] {
  return records(value, answerGradeFrom);
}

/** Rebuild a candidate's evaluation set so every field has its declared type. */
export function normalizeEvaluations(value: unknown): EvaluationSet {
  const o = record(value) ?? {};
  return {
    invest: investPayloadFrom(o.invest),
    dig: digInPayloadFrom(o.dig),
    verification: verificationPayloadFrom(o.verification),
    roleReads: roleReadPayloadsFrom(o.roleReads),
    answerGrades: answerGradePayloadsFrom(o.answerGrades),
    fitRead: parseFitRead(o.fitRead),
  };
}
