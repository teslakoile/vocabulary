/**
 * Is this word already in the bank?
 *
 * The New Word screen asks while you type, against the cached corpus, and the
 * Worker asks again before it inserts, so a stale cache or a second device
 * cannot add a copy. Both import this file, so they cannot disagree.
 *
 * Two answers, held to different standards. "Same" blocks the save, so it is
 * strict: only differences that never change which word is meant. "Similar" is
 * a suggestion you can ignore, so it also covers typos, phrases and roots.
 */
import type { Entry, Sense } from './types';

export type ExistingSense = Pick<Sense, 'term' | 'accepted' | 'gloss'>;

/** As much of an entry as matching it, and recognising it on screen, needs. */
export type ExistingEntry = Pick<Entry, 'id' | 'headword' | 'status' | 'archived_at'> & {
  senses: ExistingSense[];
};

export interface Match<T extends ExistingEntry> {
  entry: T;
  /** The meaning that matched, or null when the headword itself did. */
  sense: T['senses'][number] | null;
  /** The accepted form that matched, when it was neither headword nor term. */
  accepted: string | null;
}

export interface Matches<T extends ExistingEntry> {
  same: Match<T>[];
  similar: Match<T>[];
}

const SIMILAR_LIMIT = 4;

/** Below this many letters, nearly anything resembles something. */
const MIN_SIMILAR = 4;
/**
 * One slip counts from this length, and two only in long words. A letter shorter
 * than that, only two swapped letters count: any other slip in `stark` is
 * likely another word, such as `start`.
 */
const MIN_ONE_TYPO = 6;
const MIN_SWAP = 5;
const MIN_TWO_TYPOS = 9;
/** Under this length a typo must also keep the first letter. */
const FREE_FIRST_LETTER = 7;
/** The shortest stem two words can be said to share. */
const MIN_STEM = 5;
/** Shorter singulars are too often a different word: new and news. */
const MIN_SINGULAR = 4;

/** How far an accepted form may sit from its term and still be a spelling of it. */
const VARIANT_EDITS = 2;

/** Plurals that mean something their singular does not. */
const OWN_MEANING = new Set([
  'arms', 'customs', 'earnings', 'glasses', 'goods', 'grounds', 'manners', 'means', 'optics',
  'pains', 'premises', 'quarters', 'regards', 'savings', 'spectacles', 'spirits', 'terms', 'works',
]);

/** Words too common for sharing one to mean anything. */
const FILLER = new Set([
  'about', 'from', 'into', 'itself', 'over', 'some', 'someone', 'something', 'than', 'that',
  'their', 'them', 'then', 'there', 'these', 'they', 'this', 'those', 'with', 'your',
]);

const SUFFIXES = [
  'ization', 'isation', 'ication', 'ational', 'ically', 'ional', 'ation', 'ition', 'ities',
  'ially', 'ance', 'ence', 'ancy', 'ency', 'able', 'ible', 'ably', 'ibly', 'ally', 'ical', 'ings',
  'ment', 'ness', 'sion', 'tion', 'ious', 'ated', 'ates', 'ating', 'ant', 'ent', 'ate', 'ial',
  'ing', 'ion', 'ism', 'ist', 'ity', 'ive', 'ize', 'ise', 'ful', 'ous', 'al', 'ed', 'er', 'es',
  'ic', 'ly', 'or', 'e', 's', 'y',
];

const DASHES = /[-‐-―−]/g;

/** Case, accents, punctuation and spacing, none of which make a different word. */
const clean = (text: string): string =>
  text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    // Apostrophes and full stops close up: someone's, e.g.
    .replace(/['‘’ʼ`.]/g, '')
    .replace(/[^\p{L}\p{N}+#]+/gu, ' ')
    .trim();

/**
 * Every spelling a piece of text stands for. A bracket may be a label, as in
 * `obscure (verb)`, or an optional word, as in `(few) steps removed`, so it
 * counts both left out and left in. A hyphen may be a space or nothing, so
 * `fan-out` is both `fan out` and `fanout`; a plain space is only ever a space,
 * so `all ready` is not `already`.
 */
export function keysOf(text: string): string[] {
  const keys = new Set<string>();
  for (const variant of [text.replace(/\([^)]*\)/g, ' '), text.replace(/[()]/g, '')]) {
    keys.add(clean(variant.replace(DASHES, ' ')));
    keys.add(clean(variant.replace(DASHES, '')));
  }
  keys.delete('');
  return [...keys];
}

function isPlural(a: string, b: string): boolean {
  const [one, many] = a.length < b.length ? [a, b] : [b, a];
  if (one.length < MIN_SINGULAR || OWN_MEANING.has(many)) return false;
  if (many === `${one}s`) return !one.endsWith('s');
  if (many === `${one}es`) return /(s|x|z|ch|sh)$/.test(one);
  return /[^aeiou]y$/.test(one) && many === `${one.slice(0, -1)}ies`;
}

const sameWord = (a: string, b: string): boolean => a === b || isPlural(a, b);

/** Equal, or differing only in whether the last word is plural. */
function sameKey(a: string, b: string): boolean {
  if (a === b) return true;
  const cut = a.lastIndexOf(' ') + 1;
  return cut === b.lastIndexOf(' ') + 1 && a.slice(0, cut) === b.slice(0, cut) && isPlural(a.slice(cut), b.slice(cut));
}

function stemsOf(word: string): Set<string> {
  const stems = new Set([word]);
  for (const suffix of SUFFIXES) {
    if (word.endsWith(suffix) && word.length - suffix.length >= MIN_STEM) stems.add(word.slice(0, -suffix.length));
  }
  return stems;
}

function sharesRoot(a: string, b: string): boolean {
  if (a.length < MIN_STEM || b.length < MIN_STEM) return false;
  const other = stemsOf(b);
  return [...stemsOf(a)].some((stem) => other.has(stem));
}

/** Edits between two strings, counting a swap of neighbours as one. */
function distance(a: string, b: string): number {
  let before: number[] = [];
  let above = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      let best = Math.min(above[j]! + 1, row[j - 1]! + 1, above[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        best = Math.min(best, before[j - 2]! + 1);
      }
      row.push(best);
    }
    before = above;
    above = row;
  }
  return above[b.length]!;
}

const sameLetters = (a: string, b: string): boolean => [...a].sort().join('') === [...b].sort().join('');

/** Does `short` appear in `long` as a run of whole words? */
function contains(long: string[], short: string[]): boolean {
  if (short.length >= long.length) return false;
  if (!short.some((w) => w.length >= MIN_SIMILAR && !FILLER.has(w))) return false;
  return long.some((_, start) => short.every((w, i) => sameWord(w, long[start + i] ?? '')));
}

/** How close two different spellings are: lower is closer, null is unrelated. */
function closeness(typed: string, known: string): number | null {
  const a = typed.replace(/ /g, '');
  const b = known.replace(/ /g, '');
  if (a.length < MIN_SIMILAR) return null;
  if (sameKey(a, b)) return 0;

  const shortest = Math.min(a.length, b.length);
  const edits =
    shortest >= MIN_SWAP && Math.abs(a.length - b.length) <= 2 && (shortest >= FREE_FIRST_LETTER || a[0] === b[0])
      ? distance(a, b)
      : Infinity;
  if (edits <= 1 && (shortest >= MIN_ONE_TYPO || sameLetters(a, b))) return 1;

  const words = typed.split(' ');
  const others = known.split(' ');
  if (words.length === others.length && words.every((w, i) => sameWord(w, others[i]!) || sharesRoot(w, others[i]!))) {
    return 2;
  }
  // Still typing it.
  if (known.startsWith(typed)) return 3;
  if (contains(others, words) || contains(words, others)) return 4;
  if (edits === 2 && shortest >= MIN_TWO_TYPOS) return 5;
  return null;
}

interface Form<T extends ExistingEntry> {
  match: Match<T>;
  /** Headword before term before accepted form, when more than one matches. */
  source: number;
  /** Whether typing exactly this stops a save. */
  blocks: boolean;
  keys: string[];
}

/**
 * Accepted forms exist to grade typed answers, so some are only a fragment or a
 * relative of the term: `race` for `race condition`, `sponsor` for
 * `sponsorship`. Those may be words worth adding, so only a respelling of the
 * term, such as `cognisant`, is allowed to block a save.
 */
function isSpelling(accepted: string, term: string): boolean {
  const squash = (text: string) => keysOf(text).map((k) => k.replace(/ /g, ''));
  return squash(accepted).some((a) => squash(term).some((b) => distance(a, b) <= VARIANT_EDITS));
}

function formsOf<T extends ExistingEntry>(entry: T): Form<T>[] {
  const form = (text: string, source: number, sense: ExistingSense | null, accepted: string | null): Form<T> => ({
    match: { entry, sense, accepted },
    source,
    blocks: accepted === null || isSpelling(accepted, sense?.term ?? ''),
    keys: keysOf(text),
  });
  // `?? []` and `?? ''` because a snapshot cached by an older build may lack a field.
  return [
    form(entry.headword, 0, null, null),
    ...entry.senses.map((s) => form(s.term ?? '', 1, s, null)),
    ...entry.senses.flatMap((s) => (s.accepted ?? []).map((a) => form(a, 2, s, a))),
  ];
}

interface Ranked<T extends ExistingEntry> {
  match: Match<T>;
  rank: number;
}

const order = <T extends ExistingEntry>(a: Ranked<T>, b: Ranked<T>): number =>
  a.rank - b.rank ||
  Number(a.match.entry.archived_at !== null) - Number(b.match.entry.archived_at !== null) ||
  a.match.entry.headword.localeCompare(b.match.entry.headword);

function sameForms<T extends ExistingEntry>(keys: string[], forms: Form<T>[]): Form<T> | undefined {
  return forms.find((f) => f.keys.some((known) => keys.some((typed) => sameKey(typed, known))));
}

/** Entries that already are this word, best first. This is what blocks a save. */
export function findSame<T extends ExistingEntry>(text: string, entries: readonly T[]): Match<T>[] {
  const keys = keysOf(text);
  const found: Ranked<T>[] = [];
  for (const entry of entries) {
    const hit = sameForms(keys, formsOf(entry).filter((f) => f.blocks));
    if (hit) found.push({ match: hit.match, rank: hit.source });
  }
  return found.sort(order).map((f) => f.match);
}

export function findMatches<T extends ExistingEntry>(text: string, entries: readonly T[]): Matches<T> {
  const keys = keysOf(text);
  const same: Ranked<T>[] = [];
  const similar: Ranked<T>[] = [];
  for (const entry of entries) {
    const forms = formsOf(entry);
    const hit = sameForms(keys, forms.filter((f) => f.blocks));
    if (hit) {
      same.push({ match: hit.match, rank: hit.source });
      continue;
    }
    // An exact accepted form that does not block still leads the suggestions.
    const loose = sameForms(keys, forms);
    if (loose) {
      similar.push({ match: loose.match, rank: 0 });
      continue;
    }
    let best: Ranked<T> | null = null;
    for (const form of forms) {
      for (const known of form.keys) {
        for (const typed of keys) {
          const rank = closeness(typed, known);
          if (rank !== null && (!best || rank < best.rank)) best = { match: form.match, rank };
        }
      }
    }
    if (best) similar.push(best);
  }
  return {
    same: same.sort(order).map((f) => f.match),
    similar: similar.sort(order).slice(0, SIMILAR_LIMIT).map((f) => f.match),
  };
}
