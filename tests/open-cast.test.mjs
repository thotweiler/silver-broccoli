// A cast with one kind of row, Person (the furry open-world cast). Runs with CAST_FILE set to such a cast:
// CAST_FILE=/path/to/furry-open-world.json node --test tests/open-cast.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compileCast, seededRandom } from '../generator.js';
import { parseRows } from '../card.js';

const json = process.env.CAST_FILE && JSON.parse(readFileSync(process.env.CAST_FILE, 'utf8'));
if (json?.requests?.rows?.person) {
    const c = compileCast(json);
    const ask = (who, text, seed) => {
        const out = c.render(seededRandom(seed), { player: 'James' }, { message: `${who}: ${text}`, encounterPool: 'full', requested: [{ who, text }] });
        return out.split('\n').find(l => /^Requested 1/.test(l));
    };
    const rows = n => {
        const all = [];
        for (let i = 0; i < n; i++) all.push(...parseRows(c.render(seededRandom('open-' + i), { player: 'James' }, { message: '', encounterPool: 'full' })));
        return all;
    };
    const lb = body => Number(body.match(/^([\d,]+) lb/)[1].replace(/,/g, ''));

    test('open cast: Person rows only, no campus words, sizes in range', () => {
        const all = rows(200);
        assert.ok(all.every(r => r.label.startsWith('Person ')));
        const text = all.map(r => r.line).join('\n');
        assert.doesNotMatch(text, /campus|student|faculty|universit|freshm|sophomore|professor|Millennium|Nexus|lottery/i);
        for (const r of all) {
            const form = r.fields.get('Default').split(' ')[0];
            const w = lb(r.fields.get(form === 'anthro' ? 'Anthro' : 'Feral'));
            if (form === 'anthro') assert.ok(w >= 2000 && w <= 80000, 'anthro ' + w);
            else assert.ok(w >= 60000 && w <= 3000000, 'feral ' + w);
            assert.ok(r.fields.get('Occupation') && /^\d+$/.test(r.fields.get('Age')));
        }
        const ferals = all.filter(r => r.fields.get('Default').startsWith('feral'));
        const under = ferals.filter(r => lb(r.fields.get('Feral')) < 200000).length / ferals.length;
        assert.ok(under > 0.15 && under < 0.35, 'ferals under 200,000 lb: ' + under);
        const share = ferals.length / all.length;
        assert.ok(share > 0.18 && share < 0.32, 'feral share ' + share);
    });

    test('open cast: an asked height, weight, species, occupation and kind come through', () => {
        for (let i = 0; i < 20; i++) {
            const h = parseRows(ask('the hyena', 'anthro hyena; 6 ft 4 in tall; 50,000 lb', 'h' + i))[0];
            assert.match(h.fields.get('Default'), /^anthro (?:spotted|striped|brown) hyena/);
            assert.match(h.fields.get('Anthro'), /^50,000 lb, 6 ft 4 in tall/);
            const b = parseRows(ask('the bartender', 'anthro fox; occupation: bartender', 'b' + i))[0];
            assert.equal(b.fields.get('Occupation'), 'bartender');
            const r = parseRows(ask('the rottweiler', 'feral rottweiler; maximum fire hellhound', 'r' + i))[0];
            assert.match(r.fields.get('Default'), /^feral rottweiler hellhound/);
            assert.match(r.fields.get('Hellhound'), /^\[fire hellhound/);
        }
    });

    test('open cast: a kind outside the pool rolls no row', () => {
        for (const kind of ['anthro horse', 'feral deer', 'anthro rabbit', 'anthro Lucario']) {
            assert.match(ask('him', kind, kind), /MISMATCH/, kind);
        }
    });
}
