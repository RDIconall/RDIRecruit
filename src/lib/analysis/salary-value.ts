import type { SalaryValue } from "../types";

const SALARY_VALUES: readonly SalaryValue[] = [
  "justified",
  "great value",
  "rich for fit",
  "poor value",
  "unstated",
];

export const RICH_ASK_HEADLINE = "Limited evidence for the ask";

/**
 * Fold a grader or stored salary token onto the schema vocabulary. Case,
 * separators, and padding vary across model output and older rows; anything
 * still off-schema is null so callers never read it as a priced-right ask.
 */
export function normalizeSalaryValue(value: unknown): SalaryValue | null {
  if (typeof value !== "string") return null;
  const folded = value.toLowerCase().replace(/[\s_-]+/g, " ").trim();
  return SALARY_VALUES.find((v) => v === folded) ?? null;
}

export function isRichAsk(value: SalaryValue | null): boolean {
  return value === "rich for fit" || value === "poor value";
}
