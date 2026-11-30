// Presentation-layer normalizers for the pool board. These tame the messy,
// free-text source values (full mailing addresses, salary asks with notes) into
// the tight, consistent forms the data grid columns expect. Pure + deterministic
// so they're safe to use in the Supabase mapper and in UI cells alike.

const US_STATES: Record<string, string> = {
  alabama: "AL", alaska: "AK", arizona: "AZ", arkansas: "AR", california: "CA",
  colorado: "CO", connecticut: "CT", delaware: "DE", "district of columbia": "DC",
  florida: "FL", georgia: "GA", hawaii: "HI", idaho: "ID", illinois: "IL",
  indiana: "IN", iowa: "IA", kansas: "KS", kentucky: "KY", louisiana: "LA",
  maine: "ME", maryland: "MD", massachusetts: "MA", michigan: "MI", minnesota: "MN",
  mississippi: "MS", missouri: "MO", montana: "MT", nebraska: "NE", nevada: "NV",
  "new hampshire": "NH", "new jersey": "NJ", "new mexico": "NM", "new york": "NY",
  "north carolina": "NC", "north dakota": "ND", ohio: "OH", oklahoma: "OK",
  oregon: "OR", pennsylvania: "PA", "rhode island": "RI", "south carolina": "SC",
  "south dakota": "SD", tennessee: "TN", texas: "TX", utah: "UT", vermont: "VT",
  virginia: "VA", washington: "WA", "west virginia": "WV", wisconsin: "WI", wyoming: "WY",
};
const STATE_CODES = new Set(Object.values(US_STATES));
const COUNTRY_NOISE = new Set(["usa", "us", "u.s.", "u.s.a.", "united states", "united states of america"]);
const STREET_RE = /\d|\b(st|street|ave|avenue|blvd|boulevard|rd|road|dr|drive|ln|lane|way|apt|suite|ste|unit|hwy|highway|ct|court|pl|place|pkwy|parkway|fl|floor)\b/i;

/** Resolve a location part to a 2-letter state code, or null if it isn't a state. */
function toStateCode(part: string): string | null {
  // Strip a trailing ZIP ("California 91101", "CA 95123-1234") then match.
  const p = part.trim().toLowerCase().replace(/\.$/, "").replace(/\s+\d{5}(-\d{4})?$/, "").trim();
  if (US_STATES[p]) return US_STATES[p];
  const code = p.toUpperCase();
  if (code.length === 2 && STATE_CODES.has(code)) return code;
  return null;
}

/**
 * Standardize a free-text location / mailing address to "City, ST". Falls back to
 * the state name when no city is recoverable, then to a cleaned single token, then
 * to a dash. Examples:
 *   "400 Hacker Blvd Apt 5, San Jose, CA 95123" → "San Jose, CA"
 *   "Pasadena, California, USA"                  → "Pasadena, CA"
 *   "California"                                 → "California"
 *   "Remote"                                     → "Remote"
 */
export function cityState(raw: string | null | undefined): string {
  if (!raw) return "—";
  const cleaned = raw.replace(/\s+/g, " ").trim();
  if (!cleaned || cleaned === "—") return "—";

  const parts = cleaned
    .split(",")
    .map((p) => p.trim())
    .filter((p) => p && !COUNTRY_NOISE.has(p.toLowerCase()));
  if (parts.length === 0) return "—";

  // Find the state token (search from the right — state sits late in an address).
  let stateIdx = -1;
  let stateCode: string | null = null;
  for (let i = parts.length - 1; i >= 0; i--) {
    const code = toStateCode(parts[i]);
    if (code) {
      stateIdx = i;
      stateCode = code;
      break;
    }
  }

  if (stateCode && stateIdx >= 0) {
    // City is the part just before the state, unless that part is a street line.
    for (let i = stateIdx - 1; i >= 0; i--) {
      if (!STREET_RE.test(parts[i])) return `${parts[i]}, ${stateCode}`;
    }
    // No usable city → show the full state name for readability.
    const full = Object.keys(US_STATES).find((k) => US_STATES[k] === stateCode);
    return full ? full.replace(/\b\w/g, (c) => c.toUpperCase()) : stateCode;
  }

  // No state found: return the first non-street token (e.g. "Remote", "London").
  const city = parts.find((p) => !STREET_RE.test(p));
  return city ?? parts[parts.length - 1];
}

/** Parse a salary token like "$145,000", "145k", "145" into thousands (→ 145). */
function tokenToK(token: string): number | null {
  const hasK = /k/i.test(token);
  const digits = token.replace(/[^0-9.]/g, "");
  if (!digits) return null;
  const n = parseFloat(digits);
  if (!Number.isFinite(n)) return null;
  if (hasK) return Math.round(n);
  if (n >= 1000) return Math.round(n / 1000);
  return Math.round(n);
}

const MONEY_TOKEN_RE = /\$?\s*[\d,]+(?:\.\d+)?\s*[kK]?/g;
const RANGE_SEP_RE = /^\s*(?:-|–|—|to)\s*$/i;

/** True for a bare 4-digit year-looking number (no $ / k) — keeps "2019" out of salaries. */
function looksLikeYear(token: string): boolean {
  if (/[$k]/i.test(token)) return false;
  return /^(19|20)\d{2}$/.test(token.replace(/^[\s,]+|[\s,]+$/g, ""));
}

/** Bare two-digit tail of a short year span ("2018-24"). */
function looksLikeShortYear(token: string): boolean {
  if (/[$k]/i.test(token)) return false;
  return /^\d{2}$/.test(token.replace(/^[\s,]+|[\s,]+$/g, ""));
}

type AskToken = { k: number | null; year: boolean; start: number; end: number };
type ParsedAsk = { range: [number, number] } | { single: number } | null;

/**
 * Shared range/token parser for formatAsk and askNumK. A range whose endpoint is
 * a calendar year ("2018-2024", "2018-150k") is never a salary: it is skipped and
 * scanning continues for a later money range, then a single non-year amount.
 */
function parseAsk(cleaned: string): ParsedAsk {
  const tokens: AskToken[] = [];
  for (const m of cleaned.matchAll(MONEY_TOKEN_RE)) {
    if (!/\d/.test(m[0])) continue;
    tokens.push({
      k: tokenToK(m[0]),
      year: looksLikeYear(m[0]),
      start: m.index,
      end: m.index + m[0].length,
    });
  }
  const isRange = (i: number) =>
    i + 1 < tokens.length && RANGE_SEP_RE.test(cleaned.slice(tokens[i].end, tokens[i + 1].start));

  const yearSpanTail = new Set<number>();
  for (let i = 0; i + 1 < tokens.length; i++) {
    if (!isRange(i)) continue;
    const a = tokens[i];
    const b = tokens[i + 1];
    if (a.year || b.year) {
      if (a.year && !b.year && looksLikeShortYear(cleaned.slice(b.start, b.end))) yearSpanTail.add(i + 1);
      continue;
    }
    if (a.k != null && b.k != null) return { range: [a.k, b.k] };
  }

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.year || yearSpanTail.has(i)) continue;
    if (t.k != null && t.k > 0) return { single: t.k };
  }
  return null;
}

/**
 * Clean a free-text salary ask into a tight column form, dropping parenthetical
 * notes and trailing prose, and preferring an explicit range:
 *   "$145,000-$160,000"                       → "$145–160k"
 *   "$112k (excluding $110-130k start range)" → "$112k"
 *   "110-140k negotiable"                      → "$110–140k"
 *   "$130K"                                    → "$130k"
 * Falls back to a dash when nothing parseable remains.
 */
export function formatAsk(raw: string | null | undefined): string {
  if (!raw) return "—";
  if (/\b[mb]illion\b/i.test(raw)) return raw.trim();
  // Drop parenthetical asides ("(excluding ...)") — they carry stray numbers.
  const cleaned = raw.replace(/\([^)]*\)/g, " ").replace(/\s+/g, " ").trim();
  if (!cleaned || cleaned === "—") return "—";

  const ask = parseAsk(cleaned);
  if (!ask) return "—";
  return "range" in ask ? `$${ask.range[0]}–${ask.range[1]}k` : `$${ask.single}k`;
}

/**
 * Sortable numeric ask in thousands, parsed with the same range/token rules as
 * formatAsk (a range sorts by its low end): "$145,000-$160,000" → 145,
 * "$130K" → 130, unparseable/unstated → 0.
 */
export function askNumK(raw: string | null | undefined): number {
  if (!raw) return 0;
  const cleaned = raw.replace(/\([^)]*\)/g, " ").replace(/\s+/g, " ").trim();
  if (!cleaned || cleaned === "—") return 0;

  const ask = parseAsk(cleaned);
  if (!ask) return 0;
  return "range" in ask ? Math.min(...ask.range) : ask.single;
}
