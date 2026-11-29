import type { NarrativeSegment } from "../types";
import {
  chronologicalOrder,
  monthsBetween,
  resolveChronology,
  yearMonthLabel,
  type ResolvedRole,
  type YearMonth,
} from "../resume/chronology";

function formatSpan(start?: string, end?: string): string {
  if (!start) return "unknown";
  const endLabel = end ? end.slice(0, 7) : "present";
  return `${start.slice(0, 7)} – ${endLabel}`;
}

export function resolvedEndLabel(resolved: ResolvedRole): string {
  if (resolved.open) return "present";
  return resolved.end ? yearMonthLabel(resolved.end) : "undated";
}

type NarrativeRole = {
  title: string;
  company: string;
  start?: string | null;
  end?: string | null;
  current?: boolean | null;
};

/** Role rows in start order, with a gap row wherever a dated break exceeds two months. */
export function roleSegments(experience: NarrativeRole[], now = new Date()): NarrativeSegment[] {
  const resolved = resolveChronology(experience, now);
  const order = chronologicalOrder(resolved);

  const segments: NarrativeSegment[] = [];
  let previousEnd: YearMonth | null = null;
  let previousUndated = false;
  for (const index of order) {
    const role = experience[index]!;
    const { start, end } = resolved[index]!;

    if (start && previousEnd) {
      const gapMonths = monthsBetween(previousEnd, start);
      if (gapMonths > 2) {
        segments.push({
          span: `${yearMonthLabel(previousEnd)} – ${yearMonthLabel(start)}`,
          type: "gap",
          text: previousUndated
            ? `[Up to ~${gapMonths} months between roles — earlier role has no usable end date; confirm dates]`
            : `[~${gapMonths} months between roles — likely job search]`,
          assumption: true,
        });
      }
    }

    segments.push({
      span: role.start ? `${role.start.slice(0, 7)} – ${resolvedEndLabel(resolved[index]!)}` : "unknown",
      type: "role",
      text: `${role.title} at ${role.company}`,
    });

    if (start) {
      previousEnd = end ?? start;
      previousUndated = !end;
    }
  }

  return segments;
}

export function buildLifeNarrative(input: {
  experience: NarrativeRole[];
  education: Array<{
    school: string;
    degree?: string;
    start?: string;
    end?: string;
  }>;
}): NarrativeSegment[] {
  const segments: NarrativeSegment[] = [];

  for (const edu of input.education) {
    segments.push({
      span: formatSpan(edu.start, edu.end),
      type: "education",
      text: `${edu.degree ?? "Studied"} at ${edu.school}`,
    });
  }

  segments.push(...roleSegments(input.experience));
  return segments;
}
