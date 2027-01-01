// bySpecies (1.43.0): a roll from a list of the row's own species, such as his coloring.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compileCast, seededRandom } from '../generator.js';
import { parseRows, rowLine } from '../card.js';

const cast = (extra = {}) => ({
    format: 'cast-generator/1', id: 'by-species-test', name: 'By species test',
    generators: {
        species: { type: 'species', items: { Akita: { anthro: 3 }, 'red fox': { anthro: 3 }, otter: { anthro: 1 } }, expand: { Akita: 'Akita{mark}', 'red fox': 'red fox{mark}' } },
        mark: { type: 'list', items: { '': 2, ' (shadow)': 1 }, itemMarks: { ' (shadow)': ['one color'] } },
        ears: { type: 'list', items: ['black ears', 'red ears'] },
        coloring: { type: 'bySpecies', format: ' | Coloring: {it}', unless: ['one color'], items: { Akita: { 'white all over': 1, 'red, with {ears}': 3 }, 'red fox': ['orange, with a white chest'] } },
        ...extra,
    },
    requests: { heading: '[ROWS]', label: 'Newcomer', species: 'species', forms: { anthro: ['anthro'] }, tiers: { student: ['student'] }, people: ['guy'], maxPeople: 6,
        written: { coloring: ['coloring', 'coat'] },
        rows: { student: 'Newcomer {i} (student; {who}): Name: Sam | Default: {species}{coloring} | Dom: gentle' } },
    layout: [{ requests: true }, { repeat: 1, item: 'Student {i}: Name: Sam | Default: {species}{coloring} | Dom: gentle' }],
});
const c = compileCast(cast());
const pool = n => parseRows(c.render(seededRandom('by-' + n), {}, {}))[0];
const asked = (text, n = 0) => parseRows(c.render(seededRandom('ask-' + n), { player: 'James' }, { message: '', encounterPool: 'full', requested: [{ who: 'him', text }] }))[0];

test('each species rolls from its own list, and one without a list gets nothing', () => {
    const seen = new Map();
    for (let i = 0; i < 400; i++) {
        const f = pool(i).fields, kind = f.get('Default').replace(/^anthro /, '');
        (seen.get(kind) ?? seen.set(kind, new Set()).get(kind)).add(f.get('Coloring'));
        assert.equal(f.get('Dom'), 'gentle');
    }
    assert.deepEqual([...seen.get('Akita')].sort(), ['red, with black ears', 'red, with red ears', 'white all over']);
    assert.deepEqual([...seen.get('red fox')], ['orange, with a white chest']);
    for (const k of ['Akita (shadow)', 'red fox (shadow)', 'otter']) assert.deepEqual([...seen.get(k)], [undefined], k);
});

test('what the message asks for stands, for any kind and any mark', () => {
    for (let i = 0; i < 20; i++) {
        assert.equal(asked('species: Akita; coloring: black, with a white chest', i).fields.get('Coloring'), 'black, with a white chest');
        assert.equal(asked('species: red fox', i).fields.get('Coloring') ?? 'orange, with a white chest', 'orange, with a white chest');
        assert.equal(asked('species: capybara; coloring: gray', i).fields.get('Coloring'), 'gray');
        assert.equal(asked('species: capybara', i).fields.get('Coloring'), undefined, 'a kind the cast has no rows for');
    }
});

test('his colors are his colors, word for word, and are read as nothing else', () => {
    for (let i = 0; i < 20; i++) {
        const said = t => asked(t, i).fields;
        const fox = said('species: Akita; anthro; Coat: red fox orange, with big {odd} patches | on the back.; not: otter');
        assert.equal(fox.get('Coloring'), 'red fox orange, with big odd patches on the back');
        assert.match(fox.get('Default'), /Akita/);
        assert.match(said('coloring: Akita red; species: red fox').get('Default'), /red fox/);
    }
    assert.throws(() => compileCast({ ...cast(), requests: { ...cast().requests, written: { nobody: ['x'] } } }), /nobody/);
});

test('a list that is not one is refused when the cast loads', () => {
    const bad = x => () => compileCast(cast({ coloring: { type: 'bySpecies', items: { Akita: ['white'] }, ...x } }));
    assert.throws(bad({ items: {} }), /map species to lists/);
    assert.throws(bad({ items: { Akita: [] } }), /no items/);
    assert.throws(bad({ format: 'no place for it' }), /\{it\}/);
    assert.throws(bad({ unless: 'dark' }), /list of marks/);
    assert.throws(bad({ items: { Akita: ['{nobody}'] } }), /nobody/);
});

// The Millennium cast's own colorings. Without CAST_FILE, or with a cast that has none, there is nothing to check.
const file = process.env.CAST_FILE && JSON.parse(readFileSync(process.env.CAST_FILE, 'utf8'));
const own = file?.generators?.coloring;
test('the cast gives every species a coloring, in plain words of colors and where they are', { skip: !own }, () => {
    const g = file.generators;
    assert.deepEqual(Object.keys(g.species.items).filter(s => !own.items[s]), []);
    assert.deepEqual(Object.keys(own.items).filter(s => !g.species.items[s]), []);
    const big = compileCast(file);
    const names = Object.keys(g.species.items).map(s => s.toLowerCase());
    for (const [sp, items] of Object.entries(own.items)) for (const t of Array.isArray(items) ? items : Object.keys(items)) {
        assert.doesNotMatch(t, /\b(?:mask\w*|marking\w*|points?|saddle|blaze|spectacles?|patterns?)\b|\d/i, sp);
        assert.ok(!names.some(n => new RegExp(`\\b${n.replace(/[().]/g, '\\$&')}\\b`, 'i').test(t)), `${sp}: ${t}`);
    }
    let all = 0;
    for (let i = 0; i < 300; i++) for (const r of parseRows(big.render(seededRandom('mu-' + i), { player: 'James' }, { encounterPool: 'full' }))) {
        if (!r.fields.has('Default')) continue;
        const one = /every inch of (?:his fur|him)\b/.test(r.fields.get('Hellhound') ?? '');
        assert.equal(Boolean(r.fields.get('Coloring')), !one, r.line.slice(0, 200));
        if (!one) assert.equal(rowLine(r, 'Coloring', file.card), r.fields.get('Coloring'));
        all++;
    }
    assert.ok(all > 1000);
});
