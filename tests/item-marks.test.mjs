// itemMarks (1.35.0): an item that rolls puts a mark on its row, so a later roll's "drop" leaves
// out what would contradict it (a formal register never with a nicknaming manner).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compileCast, seededRandom } from '../generator.js';

const cast = (extra = {}) => ({
    format: 'cast-generator/1',
    id: 'item-marks-test',
    name: 'Item marks test',
    description: 'Two speech rolls that must not contradict.',
    generators: {
        temperament: { type: 'choose', count: 2, join: 'and', items: ['deadpan', 'crude', 'cheerful', 'calm'], itemMarks: { deadpan: ['deadpan'], crude: ['crude'] } },
        register: { type: 'list', items: ['formal', 'casual', 'academic'], itemMarks: { formal: ['formal'], academic: ['formal'] }, drop: { crude: ['formal', 'academic'] } },
        manner: { type: 'choose', count: 1, items: ['nicknaming', 'expressive', 'direct'], drop: { formal: ['nicknaming'], deadpan: ['expressive'] } },
        ...extra,
    },
    layout: ['Row: Temperament: {temperament} | Speech: {register}, {manner}'],
});

const rows = (c, n) => Array.from({ length: n }, (_, i) => c.render(seededRandom('marks-' + i), {}, {}));

test('an item mark keeps the clashing item off the same row, and the rest still roll', () => {
    const out = rows(compileCast(cast()), 600);
    const has = (re) => out.filter(l => re.test(l)).length;
    assert.equal(has(/Speech: (?:formal|academic), nicknaming/), 0);
    assert.equal(has(/deadpan.*Speech: \w+, expressive/), 0);
    assert.equal(has(/crude.*Speech: (?:formal|academic)/), 0);
    // nothing else is blocked: every item still turns up, and casual rows still roll nicknaming
    for (const w of ['formal', 'academic', 'casual', 'nicknaming', 'expressive', 'direct', 'deadpan', 'crude']) assert.ok(has(new RegExp('\\b' + w + '\\b')) > 0, w);
    assert.ok(has(/Speech: casual, nicknaming/) > 0);
});

test('without itemMarks the same rolls do clash, so the marks are what blocks them', () => {
    const c = compileCast(cast({ register: { type: 'list', items: ['formal', 'casual', 'academic'] } }));
    assert.ok(rows(c, 600).some(l => /Speech: (?:formal|academic), nicknaming/.test(l)));
});

test('itemMarks must name the generator\'s own items, as a list of marks', () => {
    assert.throws(() => compileCast(cast({ register: { type: 'list', items: ['formal'], itemMarks: { posh: ['formal'] } } })), /not an item/);
    assert.throws(() => compileCast(cast({ register: { type: 'list', items: ['formal'], itemMarks: { formal: 'formal' } } })), /itemMarks must be like/);
    assert.throws(() => compileCast(cast({ register: { type: 'range', from: 1, to: 2, itemMarks: { formal: ['formal'] } } })), /list or choose/);
});
