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
        return out.split('\n').find(l => /^(?:Requested|Newcomer) 1/.test(l));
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
            else assert.ok(w >= 23000 && w <= 3000000, 'feral ' + w);
            assert.ok(r.fields.get('Occupation') && /^\d+$/.test(r.fields.get('Age')));
        }
        // most people are Millennium University student size; about one in ten is enormous
        const ferals = all.filter(r => r.fields.get('Default').startsWith('feral'));
        const anthros = all.filter(r => r.fields.get('Default').startsWith('anthro'));
        const median = xs => xs.sort((a, b) => a - b)[Math.floor(xs.length / 2)];
        const aw = anthros.map(r => lb(r.fields.get('Anthro'))), fw = ferals.map(r => lb(r.fields.get('Feral')));
        assert.ok(median(aw) > 3500 && median(aw) < 6500, 'anthro median ' + median(aw));
        assert.ok(median(fw) > 40000 && median(fw) < 62000, 'feral median ' + median(fw));
        const huge = (aw.filter(w => w > 12000).length + fw.filter(w => w > 80000).length) / all.length;
        assert.ok(huge > 0.05 && huge < 0.16, 'enormous ' + huge);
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

    // Any species asked for by name gets a fresh row of its own, never a mismatch or another row repainted.
    test('open cast: a kind asked for by name rolls its own row', () => {
        for (const kind of ['anthro horse', 'feral deer', 'anthro rabbit', 'anthro Lucario']) {
            const line = ask('him', kind, kind);
            assert.doesNotMatch(line, /MISMATCH/, kind);
            assert.match(line, new RegExp('\\| Default: ' + kind + ' \\|'), kind);
        }
    });

    test('open cast: a name the reader writes as "name:" or "named" is his name', () => {
        for (const text of ['anthro arctic wolf; name: Sam', 'anthro arctic wolf; named Sam']) {
            assert.equal(parseRows(ask('Sam', text, text))[0].fields.get('Name'), 'Sam', text);
        }
    });

    test('open cast: a kind the cast has no rows for is rolled under his own kind, never another species', () => {
        for (const [text, want] of [['species: capybara; anthro', /^anthro capybara$/], ['feral; species/breed: giant moth', /^feral giant moth$/]]) {
            const r = parseRows(ask('him', text, text))[0];
            assert.match(r.fields.get('Default').trim(), want, text);
            assert.match(r.fields.get('Breed nature'), /narrator picks the keywords/, text);
            assert.ok(r.fields.get(/^anthro/.test(r.fields.get('Default')) ? 'Anthro' : 'Feral'), text);
        }
        // a kind the cast knows keeps its own row and keywords
        const h = parseRows(ask('him', 'species: shire horse; feral', 'shire'))[0];
        assert.match(h.fields.get('Default'), /^feral Shire horse/);
        assert.doesNotMatch(h.fields.get('Breed nature'), /narrator picks/);
    });

    test('open cast: a height asked for with no weight is his height, up to the biggest ferals', () => {
        for (const [text, want] of [['feral wolf; 12 ft tall', /12 ft tall at the shoulder/], ['feral horse; 17 ft tall', /17 ft tall at the shoulder/], ['anthro bear; 9 ft tall', /^[\d,]+ lb, 9 ft tall/]]) {
            const r = parseRows(ask('him', text, text))[0];
            assert.match(r.fields.get(/^feral/.test(r.fields.get('Default')) ? 'Feral' : 'Anthro'), want, text);
        }
    });

    test('open cast: a kind outside the random pool rolls a row when asked for, and never at random', () => {
        for (const [kind, want] of [['anthro horse', /^anthro horse/], ['feral deer', /^feral deer/], ['anthro rabbit', /^anthro rabbit/], ['feral Shire horse', /^feral Shire horse/]]) {
            const row = ask('him', kind, kind);
            assert.doesNotMatch(row, /MISMATCH/, kind);
            assert.match(parseRows(row)[0].fields.get('Default'), want, kind);
        }
        const random = rows(200).map(r => r.fields.get('Default')).join('\n');
        assert.doesNotMatch(random, /\b(?:deer|rabbit|cow|mouse|elephant|horse(?<!Shire horse))\b/);
    });
}
