/**
 * Employer / title identity for joining career steps, résumé roles, and role reads.
 *
 * These strings come from the applicant, so two records are the same job only when
 * the full name matches after case and whitespace folding — never a prefix, slice,
 * or substring, which would let one employer borrow another's dates or read.
 */
export function normalizeName(name: string | null | undefined): string {
  const n = (name ?? "").normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
  return /[\p{L}\p{N}]/u.test(n) ? n : "";
}

export function sameName(a: string | null | undefined, b: string | null | undefined): boolean {
  const na = normalizeName(a);
  return na !== "" && na === normalizeName(b);
}

/**
 * The résumé role for a career step: same employer by full normalized name. When
 * several roles share that employer, only an exact title match picks among them.
 * Returns undefined rather than guessing, so the step stays undated.
 */
export function findSameEmployerRole<R extends { company?: string | null; title?: string | null }>(
  roles: readonly R[],
  company: string | null | undefined,
  title?: string | null,
): R | undefined {
  const sameEmployer = roles.filter((r) => sameName(r.company, company));
  if (sameEmployer.length <= 1) return sameEmployer[0];
  const sameTitle = sameEmployer.filter((r) => sameName(r.title, title));
  return sameTitle.length === 1 ? sameTitle[0] : undefined;
}
