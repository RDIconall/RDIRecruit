import assert from "node:assert/strict";
import test from "node:test";
import { tierKeyFromTotal } from "../board/format.ts";
import { capTenureCategoryScore, analyzeTenureStability } from "../triage/tenure-stability.ts";
import type { CategoryKey, CategoryScores, SeatDimension } from "../types.ts";
import Anthropic from "@anthropic-ai/sdk";
import { evaluateCandidateWithUsage, parseEvaluatorMessage, type EvaluatorInput } from "./evaluator.ts";
import { resolveSeatTotal, totalFromSeatDimensions } from "./seat-fit.ts";

/**
 * Spec for the seat-dimension hopping penalty.
 *
 * A public Workable application supplies employment dates. Grading persists
 * `parseEvaluatorMessage(...).total` (batch via `collectEndedBatch`, sync via
 * the same `normalize` inside `evaluateCandidateWithUsage`) and
 * `notifyStrongFit` alerts when `tierKeyFromTotal(total) === "strong"` (>= 85).
 *
 * The penalty (10 minus the capped 10-point tenure score: 8 severe, 6 pattern,
 * 3 mild) must apply whenever `resolveSeatTotal` kept the dimension sum,
 * including when that sum equals the already-capped category total. Comparing
 * the two numbers is not a signal that the legacy total was the one kept.
 * The legacy fallback is already capped on the tenure category and must not
 * be reduced a second time.
 */

const WEIGHTS: Record<CategoryKey, number> = {
  principal: 25,
  environment: 20,
  scope: 20,
  writing: 15,
  tenure: 10,
  local: 10,
};

const DIMENSIONS: SeatDimension[] = [
  {
    key: "judgment",
    label: "Judgment",
    weight: 50,
    description: "Owns the call.",
    evidenceRequirements: ["A decision they made"],
  },
  {
    key: "delivery",
    label: "Delivery",
    weight: 35,
    description: "Ships the work.",
    evidenceRequirements: ["A system they ran"],
  },
  {
    key: "domain",
    label: "Domain",
    weight: 10,
    description: "Knows the work.",
    evidenceRequirements: ["Domain evidence"],
  },
  {
    key: "collaboration",
    label: "Collaboration",
    weight: 5,
    description: "Works with the team.",
    evidenceRequirements: ["A collaboration"],
  },
];

/** Completed roles only, so severity does not depend on the clock. */
const SEVERE_ROLES = [
  { title: "Associate", company: "One", start: "2018-01", end: "2018-06", current: false },
  { title: "Associate", company: "Two", start: "2019-02", end: "2019-09", current: false },
  { title: "Associate", company: "Three", start: "2020-03", end: "2020-12", current: false },
];

const PATTERN_ROLES = [
  { title: "Lead", company: "Anchor", start: "2014-01", end: "2018-01", current: false },
  { title: "Associate", company: "ShortA", start: "2019-01", end: "2019-08", current: false },
  { title: "Associate", company: "ShortB", start: "2021-01", end: "2021-09", current: false },
];

const MILD_ROLES = [
  { title: "Lead", company: "Anchor", start: "2014-01", end: "2018-01", current: false },
  { title: "Associate", company: "Short", start: "2019-01", end: "2019-08", current: false },
];

const STABLE_ROLES = [
  { title: "Lead", company: "Anchor", start: "2014-01", end: "2018-01", current: false },
  { title: "Director", company: "Next", start: "2018-02", end: "2022-02", current: false },
];

function categories(local: number): CategoryScores {
  return {
    principal: 25,
    environment: 20,
    scope: 20,
    writing: 15,
    tenure: 10,
    local,
  };
}

function cappedLegacyTotal(scores: CategoryScores, roles: EvaluatorInput["roles"]): number {
  const stability = analyzeTenureStability(roles);
  let sum = 0;
  for (const key of Object.keys(WEIGHTS) as CategoryKey[]) {
    const clamped = Math.max(0, Math.min(WEIGHTS[key], Math.round(scores[key])));
    sum +=
      key === "tenure" ? capTenureCategoryScore(clamped, WEIGHTS.tenure, stability) : clamped;
  }
  return sum;
}

function hoppingPenalty(roles: EvaluatorInput["roles"]): number {
  return 10 - capTenureCategoryScore(10, 10, analyzeTenureStability(roles));
}

function gradingInput(
  roles: EvaluatorInput["roles"],
): EvaluatorInput {
  return {
    name: "Applicant",
    resumeText: "Employment history submitted with the application.",
    roles,
    answers: { "Walk me through a decision you owned.": "I ran the study and changed the protocol." },
    seat: {
      jobTitle: "Head of Clinical Operations",
      seatStratum: "IVc–IVb",
      jdSummary: "Owns clinical delivery.",
      categoryLabels: {
        principal: "Principal",
        environment: "Environment",
        scope: "Scope",
        writing: "Writing",
        tenure: "Tenure",
        local: "Local",
      },
    },
    weights: WEIGHTS,
    dimensions: DIMENSIONS,
    rubricSchemaVersion: "seat-dimensions-v2",
  };
}

function modelPayload(
  categoryScores: CategoryScores,
  dimensionScores: Record<string, number>,
) {
  return {
    categoryScores,
    seatDimensionScores: dimensionScores,
    integrityGate: { status: "clear", note: "" },
    otherGateResults: [],
    summary: "Clears the seat bar on the work itself.",
    confidence: "high",
  };
}

function grade(
  roles: EvaluatorInput["roles"],
  categoryScores: CategoryScores,
  dimensionScores: Record<string, number>,
) {
  const evaluation = parseEvaluatorMessage(
    {
      stop_reason: "end_turn",
      content: [
        {
          type: "text",
          text: JSON.stringify(modelPayload(categoryScores, dimensionScores)),
        },
      ],
    },
    gradingInput(roles),
  );
  assert.ok(evaluation, "model payload must normalize into a persisted read");
  assert.notEqual(evaluation.heuristic, true);
  return evaluation;
}

test("severe hopping still loses eight points when the dimension sum equals the capped category total", () => {
  const roles = SEVERE_ROLES;
  const scores = categories(3);
  const dimensionScores = { judgment: 50, delivery: 35, domain: 0, collaboration: 0 };
  const legacy = cappedLegacyTotal(scores, roles);
  const dimensionSum = 85;

  assert.equal(analyzeTenureStability(roles).severity, "severe");
  assert.equal(hoppingPenalty(roles), 8);
  assert.equal(legacy, dimensionSum);
  assert.equal(
    resolveSeatTotal({
      schemaVersion: "seat-dimensions-v2",
      dimensions: DIMENSIONS,
      dimensionScores,
      legacyTotal: legacy,
    }),
    dimensionSum,
    "half the dimensions are scored, so the saved total is the dimension sum",
  );

  const evaluation = grade(roles, scores, dimensionScores);
  assert.equal(totalFromSeatDimensions(evaluation.seatDimensionScores), dimensionSum);
  assert.equal(evaluation.total, dimensionSum - 8);
  assert.equal(evaluation.decisionBand, "VIABLE");
  assert.equal(tierKeyFromTotal(evaluation.total), "viable");
});

test("synchronous grading subtracts the same eight points when the totals are equal", async () => {
  const roles = SEVERE_ROLES;
  const scores = categories(3);
  const dimensionScores = { judgment: 50, delivery: 35, domain: 0, collaboration: 0 };
  const payload = modelPayload(scores, dimensionScores);
  const original = Anthropic.Messages.prototype.create;
  Anthropic.Messages.prototype.create = async function () {
    return {
      stop_reason: "end_turn",
      content: [{ type: "text", text: JSON.stringify(payload) }],
      usage: { input_tokens: 1, output_tokens: 1 },
    } as Awaited<ReturnType<typeof original>>;
  };
  try {
    const { evaluation } = await evaluateCandidateWithUsage(gradingInput(roles));
    assert.notEqual(evaluation.heuristic, true);
    assert.equal(evaluation.total, 77);
    assert.equal(evaluation.decisionBand, "VIABLE");
    assert.equal(tierKeyFromTotal(evaluation.total), "viable");
  } finally {
    Anthropic.Messages.prototype.create = original;
  }
});

test("pattern hopping still loses six points when the dimension sum equals the capped category total", () => {
  const roles = PATTERN_ROLES;
  const scores = categories(1);
  const dimensionScores = { judgment: 50, delivery: 35, domain: 0, collaboration: 0 };
  const legacy = cappedLegacyTotal(scores, roles);

  assert.equal(analyzeTenureStability(roles).severity, "pattern");
  assert.equal(hoppingPenalty(roles), 6);
  assert.equal(legacy, 85);
  assert.equal(
    resolveSeatTotal({
      schemaVersion: "seat-dimensions-v2",
      dimensions: DIMENSIONS,
      dimensionScores,
      legacyTotal: legacy,
    }),
    85,
  );

  const evaluation = grade(roles, scores, dimensionScores);
  assert.equal(evaluation.total, 79);
  assert.equal(evaluation.decisionBand, "VIABLE");
  assert.equal(tierKeyFromTotal(evaluation.total), "viable");
});

test("mild hopping still loses three points when the dimension sum equals the capped category total", () => {
  const roles = MILD_ROLES;
  // Tenure caps at 7, so local 0 keeps the capped category total at 85.
  const scores = { ...categories(0), writing: 13 };
  const dimensionScores = { judgment: 50, delivery: 35, domain: 0, collaboration: 0 };

  assert.equal(analyzeTenureStability(roles).severity, "mild");
  assert.equal(hoppingPenalty(roles), 3);
  assert.equal(cappedLegacyTotal(scores, roles), 85);

  const evaluation = grade(roles, scores, dimensionScores);
  assert.equal(evaluation.total, 82);
  assert.equal(evaluation.decisionBand, "VIABLE");
  assert.equal(tierKeyFromTotal(evaluation.total), "viable");
});

test("a stable history keeps an equal dimension total of 85 in the strong band", () => {
  const roles = STABLE_ROLES;
  // No tenure cap, so writing 10 and local 0 keep the category total at 85.
  const scores = { ...categories(0), writing: 10 };
  const dimensionScores = { judgment: 50, delivery: 35, domain: 0, collaboration: 0 };

  assert.equal(analyzeTenureStability(roles).severity, "none");
  assert.equal(hoppingPenalty(roles), 0);
  assert.equal(cappedLegacyTotal(scores, roles), 85);

  const evaluation = grade(roles, scores, dimensionScores);
  assert.equal(evaluation.total, 85);
  assert.equal(evaluation.decisionBand, "STRONG");
  assert.equal(tierKeyFromTotal(evaluation.total), "strong");
});

test("an unequal dimension sum already loses the severe penalty", () => {
  const roles = SEVERE_ROLES;
  const scores = categories(3);
  const dimensionScores = { judgment: 50, delivery: 35, domain: 5, collaboration: 0 };

  assert.equal(cappedLegacyTotal(scores, roles), 85);
  assert.equal(
    resolveSeatTotal({
      schemaVersion: "seat-dimensions-v2",
      dimensions: DIMENSIONS,
      dimensionScores,
      legacyTotal: 85,
    }),
    90,
  );

  const evaluation = grade(roles, scores, dimensionScores);
  assert.equal(evaluation.total, 82);
  assert.equal(evaluation.decisionBand, "VIABLE");
});

test("a sparse dimension read keeps the already-capped legacy total and does not subtract again", () => {
  const roles = SEVERE_ROLES;
  const scores = categories(3);
  // One of four dimensions is above zero, below the half-coverage bar.
  const dimensionScores = { judgment: 40, delivery: 0, domain: 0, collaboration: 0 };
  const legacy = cappedLegacyTotal(scores, roles);

  assert.equal(legacy, 85);
  assert.equal(
    resolveSeatTotal({
      schemaVersion: "seat-dimensions-v2",
      dimensions: DIMENSIONS,
      dimensionScores,
      legacyTotal: legacy,
    }),
    legacy,
  );

  const evaluation = grade(roles, scores, dimensionScores);
  assert.equal(evaluation.total, 85);
  assert.equal(evaluation.decisionBand, "STRONG");
  assert.equal(tierKeyFromTotal(evaluation.total), "strong");
});
