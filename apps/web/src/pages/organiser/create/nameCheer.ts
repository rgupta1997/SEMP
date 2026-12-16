// The small reaction under a typed event name. Only for names that look real, and
// worded from the name itself, so "a" or "asdfgh" never gets praised.

const VOWEL = /[aeiouy]/i;
const YEAR = /^('?\d{2}|(19|20)\d{2})$/;
// Short all-caps codes are real names: IPL, IIMK, NBA.
const CODE = /^[A-Z]{2,6}$/;
const KEYBOARD_RUNS = ['qwert', 'werty', 'asdf', 'sdfg', 'dfgh', 'fghj', 'ghjk', 'hjkl', 'zxcv', 'xcvb', 'cvbn', 'vbnm'];
const PLACEHOLDERS = new Set(['test', 'testing', 'asdf', 'qwerty', 'abc', 'abcd', 'xyz', 'demo', 'sample', 'dummy', 'name', 'event']);
const MIN_SINGLE_WORD = 5;

/** Whether a typed name reads like a real event name rather than a test or a half-typed word. */
export function looksLikeRealName(raw: string): boolean {
  const words = raw.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return false;
  const lower = raw.toLowerCase();
  if (/(.)\1\1/.test(lower.replace(/\s/g, ''))) return false;
  if (KEYBOARD_RUNS.some((k) => lower.includes(k))) return false;
  const letters = words.filter((w) => !YEAR.test(w));
  if (!letters.length || letters.every((w) => PLACEHOLDERS.has(w.toLowerCase().replace(/[^a-z]/g, '')))) return false;
  const real = letters.filter((w) => CODE.test(w) || (VOWEL.test(w) && /[a-z]{2,}/i.test(w)));
  if (real.length !== letters.length) return false;
  return words.length >= 2 || letters[0].replace(/[^a-z]/gi, '').length >= MIN_SINGLE_WORD;
}

// Words in the name pick the line; anything else gets a general one.
const BY_WORD: Array<[RegExp, string]> = [
  [/\b(cup|trophy)\b/i, "That'll look good on the trophies."],
  [/\bleague\b/i, 'Sounds like a proper league.'],
  [/\b(open|championships?|champs)\b/i, 'Proper championship feel.'],
  [/\b(fest|games|olympics?|meet|carnival)\b/i, 'Has a nice ring to it.'],
];
const GENERAL = ['Solid name.', 'Ready for the scoreboard.'];

/** The reaction for a name, or null when it should stay quiet. */
export function nameCheer(raw: string): string | null {
  if (!looksLikeRealName(raw)) return null;
  const hit = BY_WORD.find(([re]) => re.test(raw));
  if (hit) return hit[1];
  const words = raw.trim().split(/\s+/).length;
  return GENERAL[words % GENERAL.length];
}
