// What a message shows instead of naming, and size words that hold for his own kind (1.38.2).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readSystem } from '../read.js';
import { compileCast, seededRandom } from '../generator.js';

const bodies = (from, to) => Object.fromEntries(Array.from({ length: 41 }, (_, i) => Math.round(from + (to - from) * i / 40)).map(w => [`${w.toLocaleString('en-US')} lb, 7 ft tall, 5 ft wide`, 1]));
const make = words => compileCast({
    format: 'cast-generator/1', id: 'shown-fixture', name: 'Shown Fixture',
    generators: {
        species: { type: 'species', items: { fox: { anthro: 6 }, 'polar bear': { anthro: 1 } }, expand: { fox: 'fox | Anthro: {foxBody}', 'polar bear': 'polar bear | Anthro: {bearBody}' } },
        foxBody: { type: 'body', source: 'foxSizes' }, bearBody: { type: 'body', source: 'bearSizes' },
        foxSizes: { type: 'list', items: bodies(1000, 3000) }, bearSizes: { type: 'list', items: bodies(6000, 12000) },
        kinks: { type: 'choose', count: 2, join: 'and', items: ['scat', 'hyper scat', 'diaper play', 'farting', 'stinky worn clothes', 'pet play', 'bondage', 'mind games'], exclusive: [['scat', 'hyper scat']] },
        interests: { type: 'choose', count: 1, items: ['chess', 'boxing'] },
    },
    requests: {
        heading: '[ROWS]', label: 'Newcomer', species: 'species', forms: { anthro: ['anthro'] }, people: ['guy'], tiers: { student: ['student'] }, maxPeople: 6,
        rows: { student: 'Newcomer {i} (student; {who}): Name: Sam | Default: {species} | Favorite kinks: {kinks} | Interests: {interests}' },
        sizeBounds: { populations: { student: ['students'] }, words },
        tagFields: {
            kinks: { mode: 'append', patterns: ['\\b(?:favorite\\s+kinks?|kinks?)\\s*:\\s*([^.!?;|\\n]+)'], aliases: { shitting: 'scat', 'hyper shitting': 'hyper scat', diaper: 'diaper play', diapers: 'diaper play', briefs: 'stinky worn clothes', edging: 'mind games' } },
            interests: { mode: 'append', patterns: ['\\binterests?\\s*:\\s*([^.!?;|\\n]+)'] },
        },
    },
    layout: [{ requests: true }],
});
const fat = [{ match: "(?<![\\w'’-])(?:very\\s+)*(?:fat|rotund)(?![\\w'’-])", pct: { wAbove: 0.5 } }];
const cast = make(fat);
const row = (text, seed, c = cast) => c.render(seededRandom(seed), { player: 'Player' }, { message: 'x', encounterPool: 'quiet', requested: [{ who: 'him', text }] }).split('\n').find(l => /^Newcomer 1 /.test(l));
const kinks = r => r.match(/Favorite kinks: ([^|]*?) \|/)[1].split(/, | and /);
const lb = r => Number(r.match(/([\d,]+) lb/)[1].replace(/,/g, ''));
const seeds = Array.from({ length: 80 }, (_, i) => 'w' + i);
const all = (text, test, c) => { for (const s of seeds) { const r = row(text, s, c); assert.ok(test(r), text + ' -> ' + r); } };

test('the reader is told that play a message shows is a favorite, and what the dice call each one', () => {
    const s = readSystem('James', '', '', cast.kinks);
    assert.match(s, /A trait the message shows instead of naming/);
    assert.match(s, /The dice have these favorite kinks: scat, hyper scat, diaper play,/);
    assert.ok(!s.includes('{kinks}'));
    assert.ok(!readSystem('James', '').includes('{kinks}'));
});

test('someone shown at a kind of play or in its gear has it among his favorites, whatever the reader left out', () => {
    const both = r => kinks(r).includes('diaper play') && kinks(r).includes('hyper scat') && !kinks(r).includes('scat');
    all('species: polar bear; very rotund; in a diaper; hypershitting into it as he goes', both);
    all('species: polar bear; hyper-shitting into his badly bloated diaper; wearing a sagging diaper', both);
    all('species: polar bear; wearing a diaper; shitting; favorite kinks: diaper play, hyper scat', both);
    all('species: polar bear; favorite kinks: diapers, hypershitting', both);
    // and still on top of the ones he rolls
    all('species: polar bear; in a diaper; hypershitting into it', r => kinks(r).length === 4 && new Set(kinks(r)).size === 4);
});

test('what he is not in or at, his ordinary clothes and other lines ask for no favorite', () => {
    for (const text of ['species: fox; not wearing a diaper', 'species: fox; carrying diapers for a friend', 'species: fox; in briefs; edging past the crowd', 'species: fox; wiping: stops shitting'])
        assert.ok(seeds.some(s => { const k = kinks(row(text, s)); return !k.includes('diaper play') && !k.includes('scat') && !k.includes('stinky worn clothes') && !k.includes('mind games'); }) && seeds.every(s => kinks(row(text, s)).length === 2), text);
});

test('a fat man is fat for his own kind, not only next to everyone', () => {
    all('species: polar bear; fat', r => lb(r) >= 8900);
    all('species: polar bear; very rotund', r => lb(r) >= 10600);
    all('species: polar bear; a particularly fat one', r => lb(r) >= 10600);
    all('species: fox; very fat', r => lb(r) >= 2500);
    assert.ok(seeds.some(s => lb(row('species: polar bear', s)) < 7000));
});

test('huge, big, tall and small count for a cast that has no words of its own for them', () => {
    all('species: polar bear; huge', r => lb(r) >= 11200);
    all('species: polar bear; big', r => lb(r) >= 8900);
    all('species: polar bear; small', r => lb(r) <= 9100);
    for (const text of ['species: polar bear; a huge sagging diaper', 'species: polar bear; small dark eyes', 'species: polar bear; with a massive, hanging belly'])
        assert.ok(seeds.some(s => lb(row(text, s)) < 7000) && seeds.some(s => lb(row(text, s)) > 11000), text);
    // the cast's own share for a word stands
    const own = make([...fat, { match: '\\bhuge\\b', pct: { wAbove: 0.1 } }]);
    assert.ok(seeds.some(s => lb(row('species: polar bear; huge', s, own)) < 9000));
});
