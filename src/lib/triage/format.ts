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

/** Thousands per unit for a magnitude suffix on a salary amount. */
const MAGNITUDE_K: Record<string, number> = {
  k: 1,
  thousand: 1,
  m: 1_000,
  mm: 1_000,
  mil: 1_000,
  million: 1_000,
  b: 1_000_000,
  bn: 1_000_000,
  billion: 1_000_000,
};

const WORD_VALUES: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
  seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50,
  sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};
const NUMBER_WORD = `(?:${[...Object.keys(WORD_VALUES), "hundred", "half", "quarter", "an", "a", "and"].join("|")})`;
const SPELLED_RE = new RegExp(`\\b(${NUMBER_WORD}(?:[\\s-]+${NUMBER_WORD})*)[\\s-]+(thousand|million|billion)\\b`, "gi");

/** "two" → 2, "one and a half" → 1.5, "half a" → 0.5, "a" → 1; null when no number is named. */
function wordsToNumber(words: string): number | null {
  const tokens = words.toLowerCase().split(/[\s-]+/);
  let whole = 0;
  let frac = 0;
  let seen = false;
  for (const w of tokens) {
    if (w in WORD_VALUES) whole += WORD_VALUES[w];
    else if (w === "hundred") whole = (whole || 1) * 100;
    else if (w === "half") frac = 0.5;
    else if (w === "quarter") frac = 0.25;
    else continue;
    seen = true;
  }
  if (seen) return whole + frac;
  return tokens.some((w) => w === "a" || w === "an") ? 1 : null;
}

/** Rewrite spelled-out amounts ("two million", "2 hundred thousand") as digits so they parse like "2 million". */
function digitizeSpelled(text: string): string {
  return text
    .replace(/(?<![\w.])(\d+(?:\.\d+)?)[\s-]+hundred[\s-]+(thousand|million|billion)\b/gi, (_m, n: string, magnitude: string) =>
      `${parseFloat(n) * 100} ${magnitude}`,
    )
    .replace(SPELLED_RE, (match, words: string, magnitude: string) => {
      const n = wordsToNumber(words);
      return n == null ? match : `${n} ${magnitude}`;
    });
}

// One amount: optional currency mark, a number, and an optional magnitude suffix.
// Single-letter m/b must touch the number ("$2M", "2b") so stray prose letters
// don't become multipliers; every suffix must end the word ("2 kids" is bare).
// "1.000.000" (dot-grouped thousands) and "2e6" are read as whole amounts.
const AMOUNT =
  "(?<![\\w.])(\\$|US\\$|USD|€|£)?\\s*(\\d{1,3}(?:\\.\\d{3}){2,}(?![\\d.])|(?:\\d(?:[\\d,]*\\d)?(?:\\.\\d+)?|\\.\\d+)(?:e\\d+)?)" +
  "(?:\\s*(k|thousand|mm|mil|million|bn|billion)(?![a-z])|(m|b)(?![a-z]))?";
const AMOUNT_RE = new RegExp(`${AMOUNT}(?:\\s*(?:-|–|—|to)\\s*${AMOUNT})?`, "gi");

interface AmountSide {
  n: number;
  /** Thousands per unit from an explicit suffix, or null for a bare number. */
  mag: number | null;
  currency: boolean;
}

function toSide(currency: string | undefined, num: string, word?: string, letter?: string): AmountSide | null {
  const plain = /^\d{1,3}(?:\.\d{3}){2,}$/.test(num) ? num.replace(/\./g, "") : num.replace(/,/g, "");
  const n = parseFloat(plain);
  if (!Number.isFinite(n)) return null;
  const suffix = (word ?? letter)?.toLowerCase();
  return { n, mag: suffix ? MAGNITUDE_K[suffix] : null, currency: !!currency };
}

/**
 * Side → thousands. A bare number ≥ 1000 is dollars; a smaller bare number is
 * shorthand in the other range end's unit ("110-140k", "1-2 million"), else thousands.
 */
function sideToK(side: AmountSide, inherit: number | null): number {
  if (side.mag != null) return Math.round(side.n * side.mag);
  if (side.n >= 1000) return Math.round(side.n / 1000);
  return Math.round(side.n * (inherit ?? 1));
}

function isMarked(side: AmountSide): boolean {
  return side.currency || side.mag != null;
}

function looksLikeYear(side: AmountSide): boolean {
  return !isMarked(side) && Number.isInteger(side.n) && side.n >= 1900 && side.n <= 2099;
}

interface ParsedAsk {
  low: number;
  high: number | null;
}

/**
 * The single parse behind both the ask cell and its sort key, in thousands.
 * Parenthetical notes are dropped. A currency- or magnitude-marked amount beats a
 * bare number anywhere in the text, and a range beats a single amount of the same kind.
 */
function parseAsk(raw: string | null | undefined): ParsedAsk | null {
  if (!raw) return null;
  const cleaned = digitizeSpelled(raw.replace(/\([^)]*\)/g, " ").replace(/\s+/g, " ").trim());
  if (!cleaned || cleaned === "—") return null;

  let best: { rank: number; ask: ParsedAsk } | null = null;
  for (const m of cleaned.matchAll(AMOUNT_RE)) {
    const a = toSide(m[1], m[2], m[3], m[4]);
    if (!a) continue;
    const b = m[6] != null ? toSide(m[5], m[6], m[7], m[8]) : null;
    if (m[6] != null && !b) continue;

    let rank: number;
    let ask: ParsedAsk;
    if (b) {
      const marked = isMarked(a) || isMarked(b);
      if (!marked && (looksLikeYear(a) || looksLikeYear(b))) continue;
      ask = { low: sideToK(a, b.mag), high: sideToK(b, a.mag) };
      rank = marked ? 0 : 2;
    } else {
      if (looksLikeYear(a)) continue;
      const k = sideToK(a, null);
      if (k <= 0) continue;
      ask = { low: k, high: null };
      rank = isMarked(a) ? 1 : 3;
    }
    if (!best || rank < best.rank) best = { rank, ask };
    if (rank === 0) break;
  }
  return best?.ask ?? null;
}

function unitFor(k: number): { suffix: string; scale: number } {
  if (k >= 1_000_000) return { suffix: "B", scale: 1_000_000 };
  if (k >= 1_000) return { suffix: "M", scale: 1_000 };
  return { suffix: "k", scale: 1 };
}

/**
 * Clean a free-text salary ask into a tight column form, dropping parenthetical
 * notes and trailing prose, and preferring an explicit range:
 *   "$145,000-$160,000"                       → "$145–160k"
 *   "$112k (excluding $110-130k start range)" → "$112k"
 *   "110-140k negotiable"                      → "$110–140k"
 *   "$130K"                                    → "$130k"
 *   "2.5 million"                              → "$2.5M"
 * Always re-parses to the same askNumK as the raw text. Falls back to a dash when
 * nothing parseable remains.
 */
export function formatAsk(raw: string | null | undefined): string {
  const ask = parseAsk(raw);
  if (!ask) return "—";
  if (ask.high == null) {
    const { suffix, scale } = unitFor(ask.low);
    return `$${ask.low / scale}${suffix}`;
  }
  const { suffix, scale } = unitFor(Math.max(ask.low, ask.high));
  return `$${ask.low / scale}–${ask.high / scale}${suffix}`;
}

/**
 * Sortable numeric ask in thousands, from the same parse as formatAsk (a range
 * sorts by its low end): "$145,000-$160,000" → 145, "$130K" → 130,
 * "2 million" → 2000, unparseable/unstated → 0.
 */
export function askNumK(raw: string | null | undefined): number {
  const ask = parseAsk(raw);
  if (!ask) return 0;
  return ask.high == null ? ask.low : Math.min(ask.low, ask.high);
}
