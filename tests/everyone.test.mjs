// Everyone in the scene against everyone else and the place (1.41.0), what each can see past himself and how far he is smelled (1.42.0).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bodySize, everyoneScale, partsOf } from '../scale.js';
import { scaleCode, compileCast, cryptoRandom } from '../generator.js';
import { parseRows, rowLine } from '../card.js';

const at = (name, line) => ({ name, ...bodySize(line) });
const jonah = at('Jonah Karimi', 'anthro Tibetan mastiff; 8,350 lb; 7 ft 10 in tall; 5 ft 10 in wide; hand 12 in; arm 3 ft 2 in; Scale: W3a');
const ray = at('Ray Mutombo', 'anthro Tibetan mastiff; 5,750 lb; 7 ft 6 in tall; 4 ft 11 in wide; hand 11 in; arm 3 ft; Scale: H4a/W2a');
const hadi = at('Hadi Pohan', 'anthro Shiba Inu; 2,300 lb; 5 ft 8 in tall; 3 ft 7 in wide; hand 8 in; arm 2 ft 3 in');
const bram = at('Bram Tolle', 'feral rottweiler; 45,000 lb; 8 ft tall at the shoulder; 8 ft 6 in wide; 13 ft 4 in long; paw 1 ft 4 in across; head 2 ft 5 in long');
const james = { name: 'James', form: 'anthro', lb: 100, h: 60, w: 15, l: 60 };
const cfg = {
    place: [{ name: 'a 30-ft couch', along: 360 }, { name: 'a counter', up: 42 }],
    crowd: [{ name: 'Student anthros', form: 'anthro', from: 66, to: 96 }, { name: 'Student ferals', form: 'feral', from: 72, to: 116 }],
};
const line = (text, start) => text.split('\n').find(l => l.startsWith(start)) ?? '';

test('a body is read off a card line or a row, in pounds and inches', () => {
    assert.deepEqual({ ...jonah, name: undefined }, { name: undefined, form: 'anthro', lb: 8350, h: 94, w: 70, l: 94 });
    assert.deepEqual({ ...bram, name: undefined }, { name: undefined, form: 'feral', lb: 45000, h: 96, w: 102, l: 160 });
    assert.equal(bodySize('anthro dog; 5,000 lb'), null);
    assert.equal(bodySize(''), null);
    // No width given: what a body of that height and weight has.
    assert.equal(Math.round(bodySize('anthro; 8350 lb; 94 in tall').w), 70);
});

test('every two people are measured against each other, the player the same way as the rest', () => {
    const t = everyoneScale([jonah, ray, hadi, james], cfg);
    // Ray is 7 ft 6 in: of these, only Hadi has his eyes at anyone's chest when both stand.
    assert.match(line(t, "Ray's eyes. "), /^Ray's eyes\. Both standing: Jonah's mouth\. Both seated: Jonah's mouth\./);
    assert.match(line(t, "Hadi's eyes. "), /^Hadi's eyes\. Both standing: Ray's chest; Jonah's lower chest\./);
    assert.match(line(t, "James's eyes. "), /^James's eyes\. Both standing: Hadi's shoulders; Ray's and Jonah's navel\./);
    assert.equal(line(t, "Jonah's eyes. "), '', 'the tallest looks at nobody taller');
    assert.match(line(t, 'Jonah: '), /^Jonah: 1\.2× as wide and 1\.5× as heavy as Ray; 1\.6× and 3\.6× as Hadi; 4\.7× and 84× as James\.$/);
    assert.match(line(t, 'Hadi: '), /as heavy as James\.$/);
});

test('whoever is standing is matched to where the seated one is', () => {
    const t = everyoneScale([hadi, james, jonah], cfg);
    assert.match(line(t, "James's eyes. "), /James standing, the other seated: Hadi's eyes; Jonah's upper chest\./);
    assert.match(line(t, "James's eyes. "), /James seated, the other standing: Hadi's chest; Jonah's lower belly\./);
});

test('a feral is matched front and behind, and lies where others sit', () => {
    const t = everyoneScale([bram, ray, james], cfg);
    assert.match(t, /seated, for a feral, is lying on the couch/);
    assert.match(line(t, "James's eyes. "), /Both standing: Ray's navel; Bram's elbows in front, the top of his balls behind\./);
    assert.ok(!/Bram's hanging hands/.test(t));
    assert.match(t, /Bram two fifths lying; Ray a sixth sitting, a quarter lying/);
});

test('the place and the crowd are measured against everyone, the player alone included', () => {
    const t = everyoneScale([jonah, ray, hadi, james], cfg);
    assert.match(t, /a 30-ft couch each takes up: Jonah a fifth sitting, a quarter lying; Ray a sixth sitting, a quarter lying; /);
    assert.match(t, /a counter comes to on each, standing: the bottom of Jonah's and Ray's belly; Hadi's navel; James's chest\./);
    assert.match(line(t, 'Student anthros'), /Ray over head to chin, Hadi forehead to lower chest, James chin to navel\./);
    const solo = everyoneScale([james], cfg);
    assert.match(solo, /One step covers: James 2 ft 1 in\./);
    assert.ok(!/taller one|heavier/.test(solo));
});

test('what each man takes of the others comes from the cast\'s own shapes, and the player is left to the Scale rows', () => {
    const parts = partsOf({
        ladders: { sit: [[0.9, 'covers him to the knees, and his shins stick out'], [9, 'covers all of him, with nothing out']] },
        generators: { shape: { fits: { parts: [
            { part: 'sitting on him', takes: 'cover', ladder: 'sit', size: { width: 1, height: 0.07 } },
            { part: 'crack', takes: 'into', depth: { width: 0.22 } }, { part: 'armpits', takes: 'into', plural: true, depth: { width: 0.12 } },
            { part: 'asshole', takes: 'hole', size: { width: 0.13 }, scale: { mire: 1.4 } }, { part: 'cock', takes: 'cock' }] } } },
        scale: { everyone: { parts: { anthro: { shape: 'shape', use: ['sitting on him', 'crack', 'armpits', 'asshole', 'not there'] } } } },
    });
    const t = everyoneScale([ray, hadi, { ...james, player: true }], cfg, parts);
    assert.match(t, /^Ray\. On Hadi: sitting on him covers all of him; crack takes his head and shoulders; armpits take his head; asshole covers his mouth and nose\.$/m);
    assert.match(t, /^Hadi\. On Ray: sitting on him covers him to the knees; crack takes his head; armpits take his face; asshole covers his mouth and nose\.$/m);
    assert.ok(!/On James|^James\. On/m.test(t), t);
    assert.match(everyoneScale([{ ...ray, marks: ['mire'] }, hadi], cfg, parts), /On Hadi: .*asshole covers his face\.|On Hadi: .*asshole swallows his head\./);
    assert.ok(!/take of the others/.test(everyoneScale([ray, { ...james, player: true }], cfg, parts)), 'nobody else here');
});

test('what a man\'s own body hides from him, and how far his smell reaches', () => {
    const more = { ...cfg, sight: { jut: 0.3, at: 0.6 }, smell: { lb: 4000, strong: 42, faint: 126, marks: { mire: 1.5 } } };
    const t = everyoneScale([bram, ray, { ...james, player: true }], more);
    // Ray, 7 ft 6 in tall: his eyes are 83.7 in up and his belly is out 17.7 in at 54 in, so he sees the floor from 50 in out.
    assert.match(t, /^What his own body hides from each, standing: Bram, all that is under him, and behind his rump Ray for 8 ft and James for 47 ft; Ray, the floor for 4 ft in front of him\.$/m);
    assert.match(t, /^How far each one's own smell reaches, strong within the first distance and gone past the second: Bram 8 and 24 ft, Ray 4 and 12 ft\.$/m);
    assert.match(everyoneScale([{ ...ray, marks: ['mire'] }, { ...james, player: true }], more), /second: Ray 6 and 18 ft\./);
    assert.ok(!/hides from|smell reaches/.test(everyoneScale([{ ...james, player: true }], more)), 'nobody but the player here');
    assert.ok(!/hides from|smell reaches/.test(everyoneScale([bram, ray], cfg)), 'a cast without them goes without');
});

test('from how near a taller man on his feet has a shorter one\'s whole face in view', () => {
    const more = { ...cfg, sight: { jut: 0.3, at: 0.6 } }, eye = people => line(everyoneScale(people, more), 'Eye to eye');
    const prof = at('Anton Vale', 'anthro lion; 14,000 lb; 9 ft tall; 7 ft wide');
    // Anton's eyes are 100.4 in up and his belly is out 25.2 in at 64.8 in, so he sees James's chin, 52.2 in up, from 34.1 in out.
    assert.equal(eye([bram, ray, prof, { ...james, player: true }]), "Eye to eye with both on their feet, the taller one looking down and the shorter one up: Bram and Ray see James's whole face at any distance; Anton sees James's whole face from 9 in off his belly and farther.");
    assert.equal(eye([{ ...james, player: true }]), '');
    assert.equal(line(everyoneScale([ray, { ...james, player: true }], cfg), 'Eye to eye'), '', 'a cast without sight goes without');
});

test('other things in the place are listed with their sizes', () => {
    assert.match(everyoneScale([ray, james], { ...cfg, things: 'a bed 20 ft square, a table 2 ft 6 in high' }), /^Other things here keep one size: a bed 20 ft square, a table 2 ft 6 in high\.$/m);
});

test('two people with one first name keep their whole names', () => {
    const t = everyoneScale([{ ...ray, name: 'Ray Stone' }, ray, james]);
    assert.match(t, /Ray Stone/);
    assert.match(t, /Ray Mutombo/);
});

test('a table without heights gives codes without them', () => {
    assert.equal(scaleCode({ W: [40, 80] }, 1.5, 50, 'a'), 'W2a');
});

if (process.env.CAST_FILE) {
    const json = JSON.parse(readFileSync(process.env.CAST_FILE, 'utf8'));
    if (json.scale?.everyone) test('cast: every body it rolls can be measured against every other', () => {
        const compiled = compileCast(json);
        let n = 0;
        for (let i = 0; i < 60; i++) {
            const rows = parseRows(compiled.render(cryptoRandom, { player: 'James' }, { message: '', encounterPool: 'full' }));
            const people = rows.map(r => ({ name: r.fields.get('Name'), ...bodySize(rowLine(r, 'Body', json.card)) }));
            for (const p of people) assert.ok(p.h && p.w && p.lb, JSON.stringify(p));
            const t = everyoneScale([...people.slice(0, 5), { ...james, player: true }], json.scale.everyone, partsOf(json));
            assert.ok(!/undefined|NaN|~/.test(t), t);
            assert.ok(/take of the others/.test(t), t);
            n += people.length;
        }
        assert.ok(n > 100);
    });
}
