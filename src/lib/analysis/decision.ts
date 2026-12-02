import type { EvaluatorOutput } from "../scoring/evaluator";
import { asRecord, asRecordList, asText, normalizeVerification } from "../scoring/output-shape";
import type { Decision, DecisionRead, ValueRead } from "../triage/types";

function decisionFor(evaluation: EvaluatorOutput): Decision {
  const gates = asRecordList(evaluation.otherGateResults);
  const grades = asRecordList(evaluation.answerGrades);
  if (
    asRecord(evaluation.integrityGate)?.status === "fail" ||
    gates.some((gate) => gate.status === "fail" && gate.severity === "critical")
  ) {
    return "reject";
  }
  const substantive = grades.filter((grade) => grade.verdict === "OWNED").length;
  const empty = grades.filter(
    (grade) => grade.verdict === "SURFACE" || grade.verdict === "EVASIVE" || grade.verdict === "AI",
  ).length;
  if (
    evaluation.total < 55 &&
    grades.length > 0 &&
    substantive === 0 &&
    empty === grades.length
  ) {
    return "reject";
  }

  const verification = normalizeVerification(evaluation.verification, "");
  const verificationRead = verification.read.toLowerCase();
  const discrepancy =
    verificationRead.includes("discrepancy") ||
    verificationRead.includes("material") ||
    verification.claims.some((claim) => claim.verdict === "DISCREPANCY");
  if (discrepancy) return "backup";
  if ((!evaluation.salaryAsk || evaluation.salaryValue === "unstated") && evaluation.total < 82) {
    return "backup";
  }
  return evaluation.total >= 70 ? "interview" : "backup";
}

function nextAction(decision: Decision, postInterview: boolean): string {
  if (postInterview) {
    if (decision === "interview") return "Advance to next round";
    if (decision === "backup") return "Hold — do not advance yet";
    if (decision === "reject") return "Pass on the candidate";
    return "Re-sync";
  }
  if (decision === "interview") return "Interview";
  if (decision === "backup") return "Hold as backup";
  if (decision === "reject") return "Reject";
  return "Re-sync";
}

function valueRead(evaluation: EvaluatorOutput): ValueRead {
  if (!evaluation.salaryAsk || evaluation.salaryValue === "unstated") {
    return {
      headline: "Ask not stated",
      level: "none",
      detail: "Judge the candidate on strength alone and confirm salary before the next step.",
    };
  }
  const level: ValueRead["level"] =
    evaluation.salaryValue === "justified" || evaluation.salaryValue === "great value"
      ? "strong"
      : evaluation.salaryValue === "poor value"
        ? "weak"
        : "fair";
  return {
    headline:
      level === "strong"
        ? "Strength supports the ask"
        : level === "weak"
          ? "Limited evidence for the ask"
          : "Priced about right",
    level,
    detail: asText(evaluation.salaryVector),
  };
}

export function decisionReadFromEvaluation(
  evaluation: EvaluatorOutput,
  postInterview: boolean,
  model: string,
): DecisionRead {
  const decision = decisionFor(evaluation);
  const triage = (asRecord(evaluation.triage) ?? {}) as Partial<EvaluatorOutput["triage"]>;
  const digIn = asRecord(evaluation.digIn) ?? {};
  const resolve = Array.isArray(digIn.resolve) ? digIn.resolve : [];
  const caveat = asText(triage.caveat);
  const timelineNote = asText(triage.timelineNote);
  return {
    decision,
    why: asText(triage.why) || asText(evaluation.summary),
    risk: asText(triage.risk) || asText(digIn.integrityNote) || asText(resolve[0]),
    next: nextAction(decision, postInterview),
    ...(caveat ? { caveat } : {}),
    ...(timelineNote ? { timelineNote } : {}),
    ...(asRecord(triage.careerRead) ? { careerRead: triage.careerRead } : {}),
    ...(asRecord(triage.assessment) ? { assessment: triage.assessment } : {}),
    ...(asRecord(triage.rubricFit) ? { rubricFit: triage.rubricFit } : {}),
    value: valueRead(evaluation),
    recalculatedAt: new Date().toISOString(),
    model,
  };
}

