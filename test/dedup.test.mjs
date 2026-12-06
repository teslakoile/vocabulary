/**
 * Duplicate matching. Runs on plain Node, which strips the types from
 * shared/dedup.ts itself (22.18 or later).
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findMatches, findSame } from '../shared/dedup.ts';

const sense = (term, accepted = [], gloss = '') => ({ term, accepted, gloss });
const entry = (headword, senses = [], extra = {}) => ({
  id: headword,
  headword,
  status: senses.length ? 'ready' : 'bare',
  archived_at: null,
  senses,
  ...extra,
});

const bank = [
  entry('hyperscaler', [sense('hyperscaler', [], 'a giant cloud provider')]),
  entry('buy-in', [sense('buy-in', ['buy in'])]),
  entry('fan-out', [sense('fan-out', ['fanout', 'fan out'])]),
  entry('executive presence/finesse', [sense('executive presence'), sense('finesse')]),
  entry('semantic layer', [sense('semantic layer', ['semantic model'])]),
  entry('obscure', [sense('obscure (verb)', ['obscures']), sense('obscure (adjective)', ['obscure'])]),
  entry('(few) steps removed'),
  entry('cognizant', [sense('cognizant', ['cognisant'])]),
  entry('delibrate/intentional', [sense('deliberate', ['intentional'])]),
  entry('race condition', [sense('race condition', ['race'])]),
  entry('sponsorship', [sense('sponsorship', ['sponsor'])]),
  entry('sleuthing (out)'),
  entry('zeitgeist', [sense('zeitgeist', ['the zeitgeist'])]),
  entry('modality'),
  entry('heirloom'),
  entry('capricious'),
  entry('gravitas'),
  entry('north star'),
  entry('play it by ear'),
  entry('institutional knowledge'),
  entry('bolster', [sense('bolster')]),
  entry('stark'),
  entry('new'),
  entry('optics'),
  entry('already'),
  entry('verbose', [], { archived_at: '2026-01-01T00:00:00Z' }),
];

const names = (matches) => matches.map((m) => m.entry.headword);

test('the same word, however it is typed', () => {
  const cases = [
    ['Hyperscaler', 'hyperscaler'],
    ['  HYPERSCALER  ', 'hyperscaler'],
    ['hyperscalers', 'hyperscaler'],
    ['hyper-scaler', 'hyperscaler'],
    ['buy in', 'buy-in'],
    ['Buy-In', 'buy-in'],
    ['buyin', 'buy-in'],
    ['buy – in', 'buy-in'],
    ['fan out', 'fan-out'],
    ['fanout', 'fan-out'],
    ['finesse', 'executive presence/finesse'],
    ['executive presence / finesse', 'executive presence/finesse'],
    ['semantic layers', 'semantic layer'],
    ['cognisant', 'cognizant'],
    ['obscure', 'obscure'],
    ['few steps removed', '(few) steps removed'],
    ['steps removed', '(few) steps removed'],
    ['sleuthing', 'sleuthing (out)'],
    ['sleuthing out', 'sleuthing (out)'],
    ['Zéitgeist!', 'zeitgeist'],
    ['modalities', 'modality'],
    ['north   star', 'north star'],
    ['north stars', 'north star'],
    ['"play it by ear."', 'play it by ear'],
    ['Verbose', 'verbose'],
  ];
  for (const [typed, expected] of cases) {
    assert.deepEqual(names(findSame(typed, bank)), [expected], typed);
  }
});

test('says which meaning or accepted form matched', () => {
  const [byTerm] = findSame('finesse', bank);
  assert.equal(byTerm.sense.term, 'finesse');
  assert.equal(byTerm.accepted, null);
  const [byForm] = findSame('cognisant', bank);
  assert.equal(byForm.accepted, 'cognisant');
  assert.equal(findSame('hyperscaler', bank)[0].sense, null);
});

test('different words are never the same', () => {
  for (const typed of ['news', 'optic', 'all ready', 'north', 'bolstering', 'hyperscale', 'obscurity', '', ' - ', '!!']) {
    assert.deepEqual(names(findSame(typed, bank)), [], JSON.stringify(typed));
  }
});

test('close words are suggested, not blocked', () => {
  const cases = [
    ['hypersc', 'hyperscaler'],
    ['hyperscalr', 'hyperscaler'],
    ['gravitsa', 'gravitas'],
    ['gravtias', 'gravitas'],
    ['capriciously', 'capricious'],
    ['bolstering', 'bolster'],
    ['obscurity', 'obscure'],
    ['verbosity', 'verbose'],
    ['knowledge', 'institutional knowledge'],
    ['tacit and institutional knowledge', 'institutional knowledge'],
    ['north star metric', 'north star'],
    ['northstar', 'north star'],
    ['playing by ear', 'play it by ear'],
    ['play by ear', 'play it by ear'],
    ['all ready', 'already'],
    ['strak', 'stark'],
  ];
  for (const [typed, expected] of cases) {
    const { same, similar } = findMatches(typed, bank);
    assert.deepEqual(names(same), [], typed);
    assert.ok(names(similar).includes(expected), `${typed} should suggest ${expected}, got ${names(similar)}`);
  }
});

test('an accepted form that is another word is suggested, not blocked', () => {
  for (const [typed, expected] of [['race', 'race condition'], ['sponsor', 'sponsorship'], ['semantic model', 'semantic layer'], ['intentional', 'delibrate/intentional']]) {
    const { same, similar } = findMatches(typed, bank);
    assert.deepEqual(names(same), [], typed);
    assert.equal(similar[0].entry.headword, expected, typed);
    assert.equal(similar[0].accepted, typed);
  }
});

test('short input and ordinary words stay quiet', () => {
  for (const typed of ['h', 'hy', 'hyp', 'ne', 'by', 'it by', 'start', 'spark', 'that', 'your', 'table', 'window', 'ear']) {
    assert.deepEqual(findMatches(typed, bank), { same: [], similar: [] }, typed);
  }
});

test('similar words are few, and an exact match is not repeated among them', () => {
  const many = ['alpha', 'beta', 'gamma', 'delta', 'epsilon', 'omega'].map((w) => entry(`${w} knowledge`));
  assert.equal(findMatches('knowledge', many).similar.length, 4);
  const { same, similar } = findMatches('hyperscaler', bank);
  assert.deepEqual(names(same), ['hyperscaler']);
  assert.deepEqual(names(similar), []);
});

test('a live entry comes before an archived copy', () => {
  const copies = [entry('verbose', [], { id: 'old', archived_at: '2026-01-01T00:00:00Z' }), entry('Verbose', [], { id: 'live' })];
  assert.deepEqual(findSame('verbose', copies).map((m) => m.entry.id), ['live', 'old']);
});

test('tolerates a sense cached without the newer fields', () => {
  const old = [entry('x', [{ term: 'xylophone' }])];
  assert.deepEqual(names(findSame('xylophones', old)), ['x']);
});
