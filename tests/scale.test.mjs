// Scale codes and the Scale table (1.33.0).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { scaleCode, scaleRows, compileCast, cryptoRandom } from '../generator.js';
import { stripCards, expandCards, parseRows } from '../card.js';

const scale = { H: [1.15, 1.3, 1.5, 1.75, 2, 2.5, 3], W: [40, 80, 160, 320, 640, 1280, 2560], rows: { H3a: 'H3a (1.3–1.5×): A', H5a: 'H5a (1.75–2×): B', W2a: 'W2a (40–80×): C', '+mire': '+mire (mire hellhound): D' } };

test('scale codes: each band starts at its edge, and the form letter rides on both codes', () => {
    assert.equal(scaleCode(scale, 1.0, 20, 'a'), 'H1a/W1a');
    assert.equal(scaleCode(scale, 1.3, 40, 'a'), 'H3a/W2a');
    assert.equal(scaleCode(scale, 1.49, 79.9, 'f'), 'H3f/W2f');
    assert.equal(scaleCode(scale, 9, 100000, 'f'), 'H8f/W8f');
});

test('scale rows: a code without a row of its own gets the nearest band\'s, each row once, and a mark gets its own row', () => {
    assert.deepEqual(scaleRows(scale, ['H3a', 'H3a', 'W2a']), ['H3a (1.3–1.5×): A', 'W2a (40–80×): C']);
    assert.deepEqual(scaleRows(scale, ['H4a']), ['H3a (1.3–1.5×): A']);
    assert.deepEqual(scaleRows(scale, ['+mire']), ['+mire (mire hellhound): D']);
    assert.deepEqual(scaleRows(scale, ['H3f']), []);
});

test('full cards come out of a text and short cards stay', () => {
    const t = 'Prose.\n<npc>\nName: Ivo Marsh\nBody: anthro Samoyed; 6,000 lb\n</npc>\n\n\n<npc>\nRow: Newcomer 1\nStanding: freshman\n</npc>\n<state>x</state>';
    const out = stripCards(t);
    assert.ok(!/Ivo Marsh/.test(out));
    assert.ok(/Row: Newcomer 1/.test(out));
    assert.ok(/<state>x<\/state>/.test(out));
});

test('a raw card body is the size alone, in semicolons, with its Scale code', () => {
    const rows = parseRows('Student 1: Name: Bram Tolle | Default: anthro Shire horse | Anthro: 11,450 lb, 8 ft tall, 6 ft 9 in wide, hand 12 in long, arm 3 ft 2 in; Scale: H4a/W8a');
    const cfg = { lines: [['Name', '{Name}'], ['Body', '{Default}; {body}']], rawBody: true };
    const t = expandCards('<npc>\nRow: Student 1\n</npc>', rows, {}, cfg).text;
    assert.match(t, /Body: anthro Shire horse; 11,450 lb; 8 ft tall; 6 ft 9 in wide; hand 12 in; arm 3 ft 2 in; Scale: H4a\/W8a/, t);
});

if (process.env.CAST_FILE) {
    const json = JSON.parse(readFileSync(process.env.CAST_FILE, 'utf8'));
    if (json.scale) {
        const compiled = compileCast(json);
        test('cast: every rolled body ends on a Scale code that has a row in the table, and no row carries a next to list', () => {
            const seen = new Set();
            for (let i = 0; i < 300; i++) {
                const text = compiled.render(cryptoRandom, { player: 'James' }, { message: '', encounterPool: 'full' });
                assert.ok(!/next to James:/.test(text));
                for (const m of text.matchAll(/Scale: (?:(H\d+[af])\/)?(W\d+[af])((?:\+\w+)*)/g)) {
                    for (const c of [...(m[1] ? [m[1]] : []), m[2], ...m[3].split('+').filter(Boolean).map(x => '+' + x)]) { seen.add(c); assert.ok(scaleRows(json.scale, [c]).length, c); }
                }
            }
            assert.ok(seen.size >= (json.scale.H ? 10 : 8), [...seen].join(' '));
        });
    }
}
