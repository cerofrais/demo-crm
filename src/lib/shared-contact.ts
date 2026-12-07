/**
 * Telling two people apart when they share one phone number or email.
 *
 * A screening form is matched to a guest by phone. But a family or friends often
 * share one: a father and daughter, or two women of the same age, filled in forms
 * on one number and both landed on a single card — and the second one's email
 * address then went onto the first one's card.
 *
 * So a form that names somebody else gets a card of its own (isAnotherPersonsForm).
 * "Somebody else" is judged on the name, allowing for the ways one person's name
 * gets written: initials, titles, surname first, words run together and spelling
 * slips ("Vandhana" / "Vandana"). One person under two unrelated names — a
 * WhatsApp nickname and the name on the form — gets two cards, which staff can
 * merge; two people on one card cannot be undone from the screen.
 */

const TITLES = new Set(["mr", "mrs", "ms", "miss", "dr", "smt", "shri", "sri", "late", "prof", "col", "maj", "capt", "wg", "cdr"]);

/** Parts of a name that on their own do not say who somebody is. */
const COMMON_PARTS = new Set(["reddy", "rao", "kumar", "devi", "rani", "sharma", "gupta", "singh", "varma", "goud", "naidu", "khan", "ali"]);

function tokens(name: string): string[] {
  return name
    .replace(/\([^)]*\)/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .replace(/[^a-z\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t && !TITLES.has(t));
}

/** A word with the usual differences between transliterations evened out. */
function sound(word: string): string {
  return word
    .replace(/x/g, "ks")
    .replace(/ee/g, "i")
    .replace(/oo/g, "u")
    .replace(/w/g, "v")
    .replace(/([bcdgjkpst])h/g, "$1")
    .replace(/(.)\1+/g, "$1");
}

/** Letters added, dropped, changed or swapped with a neighbour to turn a into b. */
function distance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

const consonants = (w: string) => w[0] + w.slice(1).replace(/[aeiouy]/g, "");

/** Two spellings of one word. Short words must sound the same: "Asha" and
 *  "Usha" are two people. */
function sameWord(a: string, b: string): boolean {
  const [x, y] = [sound(a), sound(b)];
  if (x === y) return true;
  const shortest = Math.min(a.length, b.length);
  if (shortest < 5 || x[0] !== y[0]) return false;
  const apart = distance(x, y);
  if (apart <= 1 && shortest >= 6) return true;
  return apart <= (shortest >= 8 ? 3 : 2) && consonants(x) === consonants(y);
}

/** Two single name parts that could be the same word: spellings of it, one a
 *  prefix of the other ("Swap" / "Swapna"), or an initial standing for it. */
function partsMatch(a: string, b: string): boolean {
  if (a.length === 1 || b.length === 1) return a[0] === b[0];
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  return sameWord(a, b) || (short.length >= 3 && long.startsWith(short));
}

/** Without the initials a name opens with ("J. Anitha"), which are not a first name. */
function fromFirstName(words: string[]): string[] {
  const at = words.findIndex((w) => w.length > 1);
  return at < 0 ? words : words.slice(at);
}

/** Whether everything in the shorter name is also in the longer one. */
function heldWithin(a: string[], b: string[]): boolean {
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  const words = short.filter((w) => w.length > 1);
  if (!words.length) return false;
  if (words.length > 1 && long.some((w) => sameWord(words.join(""), w))) return true;
  if (words.length === 1 && long.slice(1).some((w, i) => sameWord(words[0], long[i] + w))) return true;
  const left = [...long];
  const take = (found: (w: string) => boolean) => {
    const i = left.findIndex(found);
    if (i >= 0) left.splice(i, 1);
    return i >= 0;
  };
  // A long word cut short counts here too ("Venkatesh" / "Venkateswar").
  const cut = (a: string, b: string) => {
    const [x, y] = [sound(a), sound(b)];
    return Math.min(x.length, y.length) >= 6 && (x.startsWith(y) || y.startsWith(x));
  };
  if (!words.every((w) => take((o) => sameWord(w, o) || cut(w, o)))) return false;
  // A common part alone ("S Rao") needs its initials to fit too.
  if (words.some((w) => !COMMON_PARTS.has(w))) return true;
  return short.filter((w) => w.length === 1).every((i) => take((o) => o.startsWith(i)));
}

const letters = (name: string) => sound(name.toLowerCase().replace(/[^a-z]/g, ""));

/**
 * Whether two names could belong to one person.
 *
 * The FIRST name decides, not any shared word: a father and daughter share a
 * surname, and "any token in common" would call them the same person. Surnames
 * are free to be abbreviated or missing ("Swapna D"). Names written surname
 * first ("Bhattaram Archana") are handled by also trying the swapped order, and
 * a name wholly inside a longer one ("Kiran Kumar" / "Mavuram Kiran Kumar")
 * counts too.
 */
export function samePerson(a: string, b: string): boolean {
  const ta = tokens(a);
  const tb = tokens(b);
  if (!ta.length || !tb.length) return true; // nothing to compare — never split on no evidence
  if (letters(a) === letters(b)) return true;
  const fa = fromFirstName(ta);
  const fb = fromFirstName(tb);
  if (partsMatch(fa[0], fb[0])) return true;
  if (fa.length > 1 && fb.length > 1 && partsMatch(fa[0], fb[fb.length - 1]) && partsMatch(fa[fa.length - 1], fb[0])) {
    return true;
  }
  return heldWithin(ta, tb);
}

/** One name written more or less in full: nothing in the shorter one is spelled
 *  differently from, or missing in, the longer one. */
export function plainlySameName(a: string, b: string): boolean {
  const ta = tokens(a);
  const tb = tokens(b);
  if (!ta.length || !tb.length || letters(a) === letters(b)) return true;
  const [short, long] = ta.length <= tb.length ? [ta, tb] : [tb, ta];
  const left = long.map(sound);
  return short.map(sound).every((w) => {
    const i = left.findIndex((o) => o === w || (w.length === 1 && o.startsWith(w)) || (o.length === 1 && w.startsWith(o)));
    if (i >= 0) left.splice(i, 1);
    return i >= 0;
  });
}

const MS_PER_YEAR = 365.25 * 86_400_000;

/** A date of birth that is more than two years from the one on file. Two years
 *  of slack so a day/month swap or a one-year typo is not a different person. */
function dobContradicts(onFile: Date | string | null | undefined, onForm: Date | string | null | undefined): boolean {
  if (!onFile || !onForm) return false;
  const a = new Date(onFile).getTime();
  const b = new Date(onForm).getTime();
  if (Number.isNaN(a) || Number.isNaN(b)) return false;
  return Math.abs(a - b) > 2 * MS_PER_YEAR;
}

/** "M", "f", "Male", "woman" -> male | female. The forms are not consistent:
 *  one renders a dropdown ("Male"), another the bare initial ("M"). */
export function canonicalGender(g: string | null | undefined): "male" | "female" | null {
  const v = (g ?? "").trim().toLowerCase().replace(/\.$/, "");
  if (v === "m" || v === "male" || v === "man") return "male";
  if (v === "f" || v === "female" || v === "woman") return "female";
  return null;
}

function genderContradicts(onFile: string | null | undefined, onForm: string | null | undefined): boolean {
  const a = canonicalGender(onFile);
  const b = canonicalGender(onForm);
  return a !== null && b !== null && a !== b;
}

interface Described {
  fullName: string;
  gender: string | null;
  dateOfBirth: Date | string | null;
}

/**
 * Whether a screening form is somebody else's than the card on its phone.
 *
 *  - A name that is plainly the card's stays.
 *  - A name that is only like it stays unless the date of birth or gender
 *    disagrees ("Vijay" / "Vijaya").
 *  - A different name is somebody else, unless the card's earlier forms all
 *    carry this name: then the card is theirs under another one (a WhatsApp
 *    nickname).
 */
export function isAnotherPersonsForm(
  card: Described,
  form: Described,
  earlierFormNames: Array<string | null | undefined>,
): boolean {
  if (plainlySameName(card.fullName, form.fullName)) return false;
  if (samePerson(card.fullName, form.fullName)) {
    return dobContradicts(card.dateOfBirth, form.dateOfBirth) || genderContradicts(card.gender, form.gender);
  }
  const names = earlierFormNames.map((n) => (n ?? "").trim()).filter(Boolean);
  return !(names.length && names.every((n) => samePerson(n, form.fullName)));
}
