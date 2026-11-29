/**
 * One reading of applicant-supplied role dates, shared by the life narrative,
 * the résumé view, and tenure. Every date here comes from the candidate, so an
 * end is never allowed to run past today, and an open-ended ("current", blank,
 * or unparseable) end only runs through today when no later role has started.
 */

export type YearMonth = { y: number; m: number };

export type ChronologyRole = {
  start?: string | null;
  end?: string | null;
  current?: boolean | null;
};

export type ResolvedRole = {
  start: YearMonth | null;
  /** Effective end, never later than today for a role that has started. Null when unknown. */
  end: YearMonth | null;
  /** Still held: runs through today. */
  open: boolean;
};

const MONTHS: Record<string, number> = {
  jan: 0,
  january: 0,
  feb: 1,
  february: 1,
  mar: 2,
  march: 2,
  apr: 3,
  april: 3,
  may: 4,
  jun: 5,
  june: 5,
  jul: 6,
  july: 6,
  aug: 7,
  august: 7,
  sep: 8,
  sept: 8,
  september: 8,
  oct: 9,
  october: 9,
  nov: 10,
  november: 10,
  dec: 11,
  december: 11,
};

/** Parse a loose résumé date into year+month. Returns null if unparseable. */
export function parseResumeDate(value: string | null | undefined): YearMonth | null {
  if (!value) return null;
  const t = value.trim();
  if (!t || /present|current|now|ongoing/i.test(t)) return null;

  const iso = t.match(/\b((?:19|20)\d{2})[-/.](\d{1,2})\b/);
  if (iso) {
    const y = Number(iso[1]);
    const m = Math.max(0, Math.min(11, Number(iso[2]) - 1));
    return { y, m };
  }

  const my = t.match(/\b([A-Za-z]{3,9})\.?\s+((?:19|20)\d{2})\b/);
  if (my) {
    const mi = MONTHS[my[1].toLowerCase()];
    if (mi != null) return { y: Number(my[2]), m: mi };
  }

  const ym = t.match(/\b((?:19|20)\d{2})\s+([A-Za-z]{3,9})\.?\b/);
  if (ym) {
    const mi = MONTHS[ym[2].toLowerCase()];
    if (mi != null) return { y: Number(ym[1]), m: mi };
  }

  const yOnly = t.match(/\b((?:19|20)\d{2})\b/);
  if (yOnly) return { y: Number(yOnly[1]), m: 5 };

  return null;
}

export function currentYearMonth(now = new Date()): YearMonth {
  return { y: now.getUTCFullYear(), m: now.getUTCMonth() };
}

export function compareYearMonth(a: YearMonth, b: YearMonth): number {
  return a.y * 12 + a.m - (b.y * 12 + b.m);
}

export function monthsBetween(start: YearMonth, end: YearMonth): number {
  return compareYearMonth(end, start);
}

export function yearMonthLabel(value: YearMonth): string {
  return `${value.y}-${String(value.m + 1).padStart(2, "0")}`;
}

/** Indexes of `resolved` in start order; undated starts first, ties keep input order. */
export function chronologicalOrder(resolved: ResolvedRole[]): number[] {
  return resolved
    .map((_, index) => index)
    .sort((a, b) => {
      const sa = resolved[a]!.start;
      const sb = resolved[b]!.start;
      if (!sa || !sb) return sa ? 1 : sb ? -1 : 0;
      return compareYearMonth(sa, sb);
    });
}

/**
 * Resolve each role's effective end against the whole chronology.
 * The result is index-aligned with `roles`.
 */
export function resolveChronology(roles: ChronologyRole[], now = new Date()): ResolvedRole[] {
  const today = currentYearMonth(now);
  const starts = roles.map((role) => parseResumeDate(role.start));

  return roles.map((role, index) => {
    const start = starts[index]!;
    const stated = parseResumeDate(role.end);

    if (!start) {
      const end = stated && compareYearMonth(stated, today) <= 0 ? stated : null;
      return { start, end, open: false };
    }

    // A role that has not begun yet cannot hide an earlier break; keep what was written.
    if (compareYearMonth(start, today) > 0) {
      return { start, end: stated, open: !stated };
    }

    const laterRoleStarted = starts.some(
      (other) =>
        other != null && compareYearMonth(other, start) > 0 && compareYearMonth(other, today) <= 0,
    );

    if (stated && compareYearMonth(stated, today) <= 0) {
      if (role.current && !laterRoleStarted) {
        return { start, end: today, open: true };
      }
      return { start, end: stated, open: false };
    }

    if (laterRoleStarted) {
      return { start, end: null, open: false };
    }

    if (stated && !role.current) {
      return { start, end: today, open: false };
    }

    return { start, end: today, open: true };
  });
}
