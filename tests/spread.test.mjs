// "spread" (1.40.0): people rolled in one block avoid what the others already have of a list.
// Optional: CAST_FILE=/path/to/cast.json node --test tests/spread.test.mjs also rolls that cast's favorite kinks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compileCast, seededRandom } from '../generator.js';

const ITEMS = ['alpha', 'big alpha', 'bravo', 'big bravo', 'charlie', 'delta', 'echo', 'foxtrot', 'golf', 'hotel', 'india', 'juliet', 'socks'];
const EXCLUSIVE = [['alpha', 'big alpha'], ['bravo', 'big bravo']];
const list = (items, extra = {}) => ({ type: 'choose', count: 3, join: 'and', once: 'line', spread: 'likes', items, exclusive: EXCLUSIVE, ...extra });
const field = { mode: 'append', patterns: ['\\blikes\\s*:\\s*([^.!?;|\\n]+)'] };
const fixture = (extra = {}) => ({
    format: 'cast-generator/1', id: 'spread-fixture', name: 'Spread Fixture',
    generators: {
        species: { type: 'species', items: { wolf: { anthro: 3, feral: 1 } } },
        anthroLikes: list(ITEMS, extra), feralLikes: list(ITEMS.filter(i => i !== 'socks'), extra),
        row: { type: 'list', template: true, items: { 'anthro wolf | Likes: {anthroLikes}': 3, 'feral wolf | Likes: {feralLikes}': 1 } },
        again: { type: 'switch', on: 'anthroLikes', cases: [['alpha', 'has alpha']], default: 'no alpha' },
    },
    requests: {
        heading: '[ROWS]', label: 'Newcomer', species: 'species', forms: { anthro: ['anthro'], feral: ['feral'] }, people: ['guy'], tiers: { student: ['student'] }, maxPeople: 6,
        rows: { student: 'Newcomer {i} (student; {who}): Name: Sam | {row}' },
        tagFields: { anthroLikes: field, feralLikes: field },
    },
    layout: ['Pool', { requests: true }, { repeat: 7, item: 'Student {i}: {row}' }],
    adaptiveDice: { version: 1, openLayout: [0, 1, 2], requestedLayout: [0, 1] },
});
const cast = compileCast(fixture()), plain = compileCast(fixture({ spread: undefined }));
const likes = (text, label) => text.split('\n').filter(l => l.startsWith(label + ' ')).map(l => l.match(/Likes: (.*)$/)[1].split(/, | and /));
const pool = (c, seed) => likes(c.render(seededRandom(seed), {}, {}), 'Student');
const ask = (people, seed, c = cast) => likes(c.render(seededRandom(seed), { player: 'Player' }, { message: 'x', encounterPool: 'quiet', requested: people.map((text, i) => ({ who: `guy ${i + 1} of ${people.length}`, text })) }), 'Newcomer');
const seeds = Array.from({ length: 400 }, (_, i) => 's' + i);
const count = rows => { const n = {}; for (const r of rows) for (const k of r) n[k] = (n[k] || 0) + 1; return n; };
const clash = r => EXCLUSIVE.some(g => g.every(i => r.includes(i)));

test('people asked for together share nothing while there is enough left, anthro and feral alike', () => {
    let before = 0;
    for (const s of seeds) {
        const rows = ask(['', '', '', ''], s);
        assert.equal(rows.length, 4);
        for (const r of rows) assert.ok(r.length === 3 && !clash(r), String(r));
        // the last man can be stuck with both halves of a pair that never goes together: then one repeat
        const repeats = 12 - new Set(rows.flat()).size;
        assert.ok(new Set(rows.slice(0, 3).flat()).size === 9 && repeats <= 1, JSON.stringify(rows));
        before += new Set(ask(['', '', '', ''], s, plain).flat()).size < 11;
    }
    assert.ok(before > 300, 'without spread they do share');
});

test('with more people than the list has items for, the repeats are spread out too', () => {
    for (const s of seeds) {
        const rows = pool(cast, s), n = count(rows);
        assert.equal(rows.length, 7);
        for (const r of rows) assert.ok(r.length === 3 && new Set(r).size === 3 && !clash(r), String(r));
        assert.ok(Object.values(n).every(x => x <= 3) && ITEMS.filter(i => i !== 'socks').every(i => n[i]), JSON.stringify(n));
        assert.ok(rows.slice(0, 3).flat().length === new Set(rows.slice(0, 3).flat()).size, JSON.stringify(rows));
    }
});

test('over many blocks each item comes up about as often as it did', () => {
    const rng = seededRandom('odds'), rows = c => Array.from({ length: 3000 }, () => likes(c.render(rng, {}, {}), 'Student').slice(0, 4)).flat();
    const now = count(rows(cast)), was = count(rows(plain));
    for (const i of ITEMS) assert.ok(Math.abs(now[i] - was[i]) / 12000 < 0.03, `${i}: ${was[i]} -> ${now[i]}`);
});

test('the next block starts over, and a man alone rolls as he always did', () => {
    for (const s of seeds) {
        assert.deepEqual(ask([''], s), ask([''], s, plain));
        assert.deepEqual(pool(cast, s)[0], pool(plain, s)[0]);
    }
    assert.ok(seeds.some((s, i) => i && ask([''], s)[0].some(k => ask([''], seeds[i - 1])[0].includes(k))));
});

test('what the player names stays his, and nobody else gets it, not even those rolled before him', () => {
    for (const s of seeds) {
        const rows = ask(['', '', 'likes: golf, hotel'], s);
        assert.ok(rows[2].length === 5 && rows[2].includes('golf') && rows[2].includes('hotel'), String(rows[2]));
        assert.ok(!rows[0].concat(rows[1]).some(k => k === 'golf' || k === 'hotel'), JSON.stringify(rows));
        // named for all of them, it is all of theirs, and the rest still differs
        const all = ask(['likes: golf', 'likes: golf', 'likes: golf'], s);
        assert.ok(all.every(r => r.length === 4 && r.includes('golf')) && new Set(all.flat()).size === 10, JSON.stringify(all));
    }
});

test('what the player rules out stays out, also when it is all that nobody else has', () => {
    for (const s of seeds.slice(0, 150)) {
        const rows = ask(['', '', '', 'not: golf; not: hotel; not: india; not: juliet; not: echo; not: delta'], s);
        assert.ok(rows[3].length === 3 && !rows[3].some(k => ['golf', 'hotel', 'india', 'juliet', 'echo', 'delta'].includes(k)), String(rows[3]));
    }
});

test('something ruled out for all of them costs no repeats there is a way around', () => {
    // eleven items are left for twelve picks, and the last man can be stuck with both halves of a pair
    for (const s of seeds) {
        const rows = ask(Array(4).fill('not: golf; not: hotel'), s);
        assert.ok(rows.every(r => r.length === 3 && !r.includes('golf') && !r.includes('hotel')), JSON.stringify(rows));
        assert.ok(12 - new Set(rows.flat()).size <= 2 && new Set(rows.slice(0, 3).flat()).size === 9, JSON.stringify(rows));
    }
});

test('what is named for somebody who cannot have it is free again for the rest', () => {
    const f = fixture();
    f.requests.rows.student = 'Newcomer {i} (student; {who}): Name: Sam | {species} | Likes: {feralLikes}';
    f.requests.rows.staff = 'Newcomer {i} (staff; {who}): Name: Sam | {species} | Likes: {anthroLikes}';
    f.requests.tiers.staff = ['staff'];
    const c = compileCast(f);
    const socks = seeds.filter(s => ask(['student; likes: socks', 'staff', 'staff', 'staff'], s, c).flat().includes('socks')).length;
    assert.ok(socks > 200, String(socks));
});

test('the same row says the same thing wherever it looks', () => {
    const f = fixture();
    f.layout = [{ repeat: 4, item: 'Student {i}: {again} | Likes: {anthroLikes}' }];
    delete f.adaptiveDice;
    const c = compileCast(f);
    for (const s of seeds) for (const l of c.render(seededRandom(s), {}, {}).split('\n')) assert.equal(/has alpha/.test(l), /Likes:.*alpha/.test(l), l);
});

test('spread needs a word, on a choose rolled once per row', () => {
    for (const bad of [{ spread: '' }, { spread: true }, { once: undefined }, { drop: { mark: ['alpha'] } }]) assert.throws(() => compileCast(fixture(bad)), /spread must be a word/);
    const f = fixture();
    f.generators.name = { type: 'list', items: ['Sam'], once: 'line', spread: 'names' };
    assert.throws(() => compileCast(f), /spread must be a word/);
});

if (process.env.CAST_FILE) {
    const json = JSON.parse(readFileSync(process.env.CAST_FILE, 'utf8'));
    if (json.generators.anthroKinks?.spread) test('exported cast: roommates rolled together have different favorite kinks', () => {
        const c = compileCast(json), own = new Set([...Object.keys(json.generators.anthroKinks.items), ...Object.keys(json.generators.feralKinks.items)]);
        for (const s of seeds.slice(0, 60)) {
            const text = c.render(seededRandom(s), { player: 'James' }, { message: 'x', encounterPool: 'quiet', requested: [1, 2, 3, 4].map(i => ({ who: `roommate ${i} of 4`, text: 'student; freshman' })) });
            const rows = [...text.matchAll(/^Newcomer \d.*?Favorite kinks: ([^|(]*)/gm)].map(m => m[1].trim().replace(/ at [\d,]+ times their weight a day/g, '').split(/, | and /).map(k => k.replace(/ at all hours .*$/, '')));
            assert.equal(rows.length, 4);
            assert.ok(rows.every(r => r.length === 3 && r.every(k => own.has(k))), JSON.stringify(rows));
            assert.ok(12 - new Set(rows.flat()).size <= 1, JSON.stringify(rows));
        }
    });
}
