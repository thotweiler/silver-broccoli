// Traits asked for on top of the roll, and traits for "one of them" (1.38.0).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRead, saidShares, dealShares, plainTraits, readSystem } from '../read.js';
import { compileCast, seededRandom } from '../generator.js';

const cast = compileCast({
    format: 'cast-generator/1', id: 'shares-fixture', name: 'Shares Fixture',
    generators: {
        species: { type: 'species', items: { wolf: { anthro: 1 }, bear: { anthro: 1 } } },
        kinks: { type: 'choose', count: 3, join: 'and', items: ['alpha', 'big alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot', 'golf'], exclusive: [['alpha', 'big alpha']] },
    },
    requests: {
        heading: '[ROWS]', label: 'Newcomer', species: 'species', forms: { anthro: ['anthro'] }, people: ['guy'], tiers: { student: ['student'] }, maxPeople: 6,
        rows: { student: 'Newcomer {i} (student; {who}): Name: Sam | Default: {species} | Favorite kinks: {kinks}' },
        tagFields: { kinks: { mode: 'append', patterns: ['\\b(?:favorite\\s+kinks?|kinks?)\\s*:\\s*([^.!?;|\\n]+)', '\\b(?:has|with)\\s+([^.!?;|\\n]{1,160}?)\\s+kinks?\\b'] } },
    },
    layout: [{ requests: true }],
});
const roll = (people, seed) => cast.render(seededRandom(seed), { player: 'Player' }, { message: 'x', encounterPool: 'quiet', requested: people });
const kinksOf = (text, n) => text.split('\n').find(l => l.startsWith(`Newcomer ${n} (`)).match(/Favorite kinks: (.*)$/)[1].split(/, | and /);
const seeds = Array.from({ length: 60 }, (_, i) => 's' + i);

const wordings = [
    'favorite kinks: bravo, delta and golf',
    '3 additional kinks: bravo, delta, golf',
    'favorite kinks (in addition to what is rolled): bravo, delta, golf',
    "favorite kinks in addition to what's rolled: bravo, delta, golf",
    'favorite kinks, on top of his rolled ones: bravo, delta, golf',
    'favorite kinks: bravo, delta and golf, in addition to whatever the dice roll',
    'has 3 additional kinks in addition to what is rolled (bravo, delta, golf)',
    'also has the kinks bravo, delta and golf',
    'extra kinks – bravo, delta, golf',
    'bonus kinks of bravo, delta and golf',
];

test('three kinks asked for come on top of three others, whatever the reader calls the list', () => {
    for (const words of wordings) {
        for (const seed of seeds) {
            const got = kinksOf(roll([{ who: 'roommate 1 of 3', text: `species: wolf; anthro; ${words}` }], seed), 1);
            assert.equal(new Set(got).size, 6, `${words}: ${got}`);
            for (const k of ['bravo', 'delta', 'golf']) assert.ok(got.includes(k), `${words}: ${got}`);
        }
    }
});

test('everything he names stays, two that never roll together included', () => {
    for (const seed of seeds) {
        const got = kinksOf(roll([{ who: '', text: 'species: wolf; favorite kinks: alpha, big alpha, bravo' }], seed), 1);
        assert.equal(new Set(got).size, 6, String(got));
        for (const k of ['alpha', 'big alpha', 'bravo']) assert.ok(got.includes(k), String(got));
    }
});

test('other details keep their words', () => {
    for (const same of ['species: wolf; anthro; freshman; age: 24', 'interests: board games as well as random trivia', 'named Sam; wiping level 3',
        'temperament: calm, along with a temper; major: History', 'relationship: knew the bear before; 5,000 lb']) assert.equal(plainTraits(same), same);
});

const answer = `CARDS ONLY
- [roommate 1 of 3] species: wolf; freshman
- [roommate 2 of 3] species: bear; freshman
- [roommate 3 of 3] freshman
- ANY 1 OF [roommate 1 of 3] [roommate 2 of 3] [roommate 3 of 3]: favorite kinks: bravo, delta, golf`;

test('what "one of them" gets is read as nobody\'s until the dice pick', () => {
    assert.deepEqual(parseRead(answer).map(p => p.text), ['species: wolf; freshman', 'species: bear; freshman', 'freshman']);
    const all = ['roommate 1 of 3', 'roommate 2 of 3', 'roommate 3 of 3'];
    assert.deepEqual(saidShares(answer), [{ count: 1, who: all, text: 'favorite kinks: bravo, delta, golf' }]);
    for (const line of ['ANY one OF [a], [b] and [c]; favorite kinks: bravo', '* **ANY 1 OF** [a] [b] [c]: favorite kinks: bravo']) {
        assert.deepEqual(saidShares(line), [{ count: 1, who: ['a', 'b', 'c'], text: 'favorite kinks: bravo' }], line);
    }
    assert.deepEqual(saidShares('- ANY 2 OF them: over 7 feet tall'), [{ count: 2, who: [], text: 'over 7 feet tall' }]);
    assert.deepEqual(saidShares('- [any one of the twins] species: wolf'), []);
    // the ANY line alone still brings its people
    assert.deepEqual(parseRead('- ANY 1 OF [a] [b]: favorite kinks: bravo'), [{ who: 'a', text: '' }, { who: 'b', text: '' }]);
    assert.match(readSystem('James', ''), /ANY 1 OF \[roommate 1 of 3\]/);
});

test('the dice give it to any of them about as often, and to nobody else that roll', () => {
    const people = parseRead(answer), shares = saidShares(answer), hits = [0, 0, 0];
    const rng = seededRandom('deal');
    for (let i = 0; i < 600; i++) {
        const dealt = dealShares(people, shares, rng, 6);
        const got = dealt.flatMap((p, n) => p.picked ? [n] : []);
        assert.equal(got.length, 1);
        hits[got[0]]++;
    }
    assert.ok(hits.every(h => h > 150 && h < 250), String(hits));
    assert.ok(people.every(p => !p.picked), 'the reading itself is left as it was');
});

test('two such lines go to different people, "two of them" to two, and only to those it could go to', () => {
    const people = ['a', 'b', 'c', 'd'].map(who => ({ who, text: '' }));
    const rng = seededRandom('deal2');
    for (let i = 0; i < 200; i++) {
        const got = dealShares(people, [{ count: 1, who: ['a', 'b'], text: 'x' }, { count: 1, who: ['a', 'b'], text: 'y' }, { count: 2, who: [], text: 'z' }], rng);
        assert.deepEqual([...got[0].picked, ...got[1].picked].sort(), ['x', 'y']);
        assert.deepEqual([got[2].picked, got[3].picked], [['z'], ['z']]);
        assert.equal(dealShares(people, [{ count: 9, who: [], text: 'x' }], rng).filter(p => p.picked).length, 4);
        assert.ok(!dealShares(people, [{ count: 1, who: [], text: 'x' }], rng, 2).slice(2).some(p => p.picked));
    }
});

test('the row the dice picked has all six, and the dice say which row it is', () => {
    const people = parseRead(answer), shares = saidShares(answer);
    for (const seed of seeds) {
        const dealt = dealShares(people, shares, seededRandom('d' + seed));
        const n = dealt.findIndex(p => p.picked) + 1;
        const text = roll(dealt, seed);
        for (const i of [1, 2, 3]) assert.equal(new Set(kinksOf(text, i)).size, i === n ? 6 : 3);
        assert.ok(text.endsWith(`The dice picked Newcomer ${n} for what the player left open to any of them: favorite kinks: bravo, delta, golf.`), text);
    }
    assert.ok(!roll(people, 'none').includes('The dice picked'));
});
