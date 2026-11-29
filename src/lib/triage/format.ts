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

const SCALE = "(?:thousand|k|million|mil|mm|m|billion|bn)(?![a-z])";
const MONEY_TOKEN = `\\$?\\s*\\d[\\d,]*(?:\\.\\d+)?(?:\\s*${SCALE})?`;
const RANGE_RE = new RegExp(`(${MONEY_TOKEN})\\s*(?:-|–|—|\\bto\\b)\\s*(${MONEY_TOKEN})`, "gi");
const SINGLE_RE = new RegExp(MONEY_TOKEN, "gi");
// Only the amount directly after the keyword is excluded, so a later clause in
// the same aside ("excluding bonus; firm at $240k") still counts.
const EXCLUDED_RE = new RegExp(
  `\\b(?:excluding|excludes|excl\\.?|not including|exclusive of)\\s+(?:(?:the|a|an|my|any)\\s+)?(?:${MONEY_TOKEN}\\s*(?:-|–|—|\\bto\\b)\\s*)?${MONEY_TOKEN}`,
  "gi",
);
const RETIREMENT_PLAN_RE = /(?<![$\d.,])\b(?:401|403|457)\s*[([]?\s*[kb]\s*[)\]]?(?![a-z])/gi;
const NON_MONEY_UNIT_RE =
  /^\s*(?:%|percent\b|years?\b|yrs?\b|months?\b|mos?\b|weeks?\b|wks?\b|days?\b|hours?\b|hrs?\b|minutes?\b|mins?\b|miles?\b|mi\b|km\b|people\b|persons?\b|employees?\b|reports?\b|staff\b|units?\b|x\b)/i;

/** Parse a salary token like "$145,000", "145k", "145", "$1.2M" into thousands (→ 145). */
function tokenToK(token: string): number | null {
  const digits = token.replace(/[^0-9.]/g, "");
  if (!digits) return null;
  const n = parseFloat(digits);
  if (!Number.isFinite(n)) return null;
  const scale = token.match(/(thousand|k|million|mil|mm|m|billion|bn)\s*$/i)?.[1]?.toLowerCase();
  if (scale === "k" || scale === "thousand") return Math.round(n);
  if (scale === "billion" || scale === "bn") return Math.round(n * 1_000_000);
  if (scale) return Math.round(n * 1000);
  if (n >= 1000) return Math.round(n / 1000);
  return Math.round(n);
}

/** True for a bare 4-digit year-looking number (no $ / k) — keeps "2019" out of salaries. */
function looksLikeYear(token: string): boolean {
  return /^\s*(19|20)\d{2}\s*$/.test(token);
}

/** A bare number (no $ or scale) that is a count or duration, e.g. "5 years", "200 people". */
function isNonMoney(token: string, after: string): boolean {
  if (/\$/.test(token) || new RegExp(`${SCALE}\\s*$`, "i").test(token)) return false;
  return looksLikeYear(token) || NON_MONEY_UNIT_RE.test(after);
}

type ParsedAsk = { low: number; high: number; isRange: boolean };

/**
 * Read every amount in a salary ask, inside parentheses or out, and pick the
 * one the pool should show and sort on: the highest single amount or range low
 * end, so no stated figure ranks below a smaller one written beside it. An
 * amount directly after "excluding" is not part of the ask. Parentheses only
 * bound ranges; they never hide an amount.
 */
function parseAsk(raw: string): ParsedAsk | null {
  const text = raw.normalize("NFKC").replace(RETIREMENT_PLAN_RE, " ").replace(EXCLUDED_RE, " ");
  let best = null as ParsedAsk | null;
  const consider = (cand: ParsedAsk) => {
    if (cand.low <= 0) return;
    if (!best || cand.low > best.low || (cand.low === best.low && cand.high > best.high)) best = cand;
  };

  for (const segment of text.split(/[()[\]{}]/)) {
    let rest = segment;
    for (const m of segment.matchAll(RANGE_RE)) {
      const start = m.index ?? 0;
      const end = start + m[0].length;
      if (isNonMoney(m[1], "") || isNonMoney(m[2], segment.slice(end))) continue;
      const a = tokenToK(m[1]);
      const b = tokenToK(m[2]);
      if (a == null || b == null) continue;
      consider({ low: Math.min(a, b), high: Math.max(a, b), isRange: a !== b });
      rest = rest.slice(0, start) + " ".repeat(m[0].length) + rest.slice(end);
    }
    for (const m of rest.matchAll(SINGLE_RE)) {
      const after = rest.slice((m.index ?? 0) + m[0].length);
      if (isNonMoney(m[0], after)) continue;
      const k = tokenToK(m[0]);
      if (k != null) consider({ low: k, high: k, isRange: false });
    }
  }
  return best;
}

/**
 * Clean a free-text salary ask into a tight column form. Every amount counts,
 * including ones in parentheses; the column shows the same figure askNumK sorts on:
 *   "$145,000-$160,000"                       → "$145–160k"
 *   "$112k (excluding $110-130k start range)" → "$112k"
 *   "$90k (firm at $240,000)"                 → "$240k"
 *   "110-140k negotiable"                      → "$110–140k"
 *   "$130K"                                    → "$130k"
 * Falls back to a dash when nothing parseable remains.
 */
export function formatAsk(raw: string | null | undefined): string {
  if (!raw) return "—";
  if (/\b[mb]illion\b/i.test(raw)) return raw.trim();
  const ask = parseAsk(raw);
  if (!ask) return "—";
  return ask.isRange ? `$${ask.low}–${ask.high}k` : `$${ask.low}k`;
}

/**
 * Sortable numeric ask in thousands, from the same parse as formatAsk (a range
 * sorts by its low end): "$145,000-$160,000" → 145, "$130K" → 130,
 * "$90k (firm at $240,000)" → 240, unparseable/unstated → 0.
 */
export function askNumK(raw: string | null | undefined): number {
  if (!raw) return 0;
  return parseAsk(raw)?.low ?? 0;
}
