// People the story already has, met again without their names (1.37.2).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseRead, readPrompt, readSystem, saidCardsOnly, saidHere, offscreenPeople } from '../read.js';
import { carryState } from '../bare.js';

const names = ['Ivo Marsh', 'Bram Tolle', 'Bram Okoro'];
const state = `Present: James; a steady crowd
Encounter pool: open
Offscreen:
- Ivo Marsh: James's roommate, at the cabin
- Bram Tolle: James's roommate, at the cabin
Relationships:
- Ivo Marsh → Bram Tolle: met today`;

test('the Offscreen lines go to the reader with what kind of person each is, and nothing past them does', () => {
    assert.equal(offscreenPeople(state, { 'Ivo Marsh': 'anthro Samoyed' }),
        "- Ivo Marsh (anthro Samoyed): James's roommate, at the cabin\n- Bram Tolle: James's roommate, at the cabin");
    assert.equal(offscreenPeople('Offscreen:\n- —\nRelationships:\n- Ivo Marsh → James: friends'), '');
    assert.equal(offscreenPeople('**Offscreen:** Ivo Marsh: asleep\nThreads:\n- x'), '- Ivo Marsh: asleep');
    assert.equal(offscreenPeople(''), '');
});

test('somebody carded before the story got to him is not called new to the reader (1.40.1)', () => {
    const made = carryState('<state>\nAs of: Monday\nPresent: James\nOffscreen:\n- —\nThreads:\n- —\n</state>', [{ name: 'Ivo Marsh', status: "James's lottery roommate" }]);
    assert.match(made, /^- Ivo Marsh: yet to come into the story; James's lottery roommate$/m);
    assert.equal(offscreenPeople(made, { 'Ivo Marsh': 'anthro Samoyed' }), "- Ivo Marsh (anthro Samoyed): James's lottery roommate");
    assert.equal(offscreenPeople('Offscreen:\n- Ivo Marsh: Yet to come into the story.'), '- Ivo Marsh:');
    // Somebody the scene has already had, by his first name or as what he was asked for as, isn't said to be yet to come.
    const scene = '<state>\nPresent: James; a bartender; three students\nThreads:\n- Kari owes James a drink\n</state>';
    const line = (name, who) => carryState(scene, [{ name, who, status: 'new here' }]).match(new RegExp(`^- ${name}: (.*)$`, 'm'))[1];
    assert.equal(line('Ivo Marsh', 'the bartender'), 'new here');
    assert.equal(line('Kari Lund', 'roommate 1 of 3'), 'new here');
    assert.equal(line('Bram Tolle', 'roommate 1 of 3'), 'yet to come into the story; new here');
});

test('with nobody elsewhere the reader is asked exactly what it was before', () => {
    assert.ok(!readSystem('James', '', '').includes('HERE'));
    assert.equal(readPrompt('hi', 'James', 'James', ''), readPrompt('hi', 'James', 'James'));
    assert.ok(!readPrompt('hi', 'James', 'James').includes('Already in the story'));
    const known = offscreenPeople(state);
    assert.ok(readSystem('James', '', known).includes('HERE: nobody'));
    assert.ok(!readSystem('James', '', known).includes('{player}'));
    assert.ok(readPrompt('hi', 'James', 'James', known).includes('- Bram Tolle: '));
});

test('the HERE line names who is met, and none of them is read as someone new', () => {
    assert.deepEqual(saidHere('HERE: Ivo Marsh, Bram Tolle\nNONE', names), ['Ivo Marsh', 'Bram Tolle']);
    assert.deepEqual(saidHere('**HERE:** Ivo and Bram Okoro', names), ['Bram Okoro', 'Ivo Marsh']);
    assert.deepEqual(saidHere('HERE: Bram', names), [], 'a first name two of them have settles nobody');
    assert.deepEqual(saidHere('HERE: nobody\nNONE', names), []);
    assert.deepEqual(saidHere('<think>HERE: Ivo Marsh</think>\nHERE: nobody\nNONE', names), []);
    assert.deepEqual(saidHere('NONE', names), []);
    assert.deepEqual(parseRead('HERE: Ivo Marsh, Bram Tolle'), []);
    assert.deepEqual(parseRead('- HERE: Ivo Marsh\n- [husky] species: husky'), [{ who: 'husky', text: 'species: husky' }]);
    assert.ok(saidCardsOnly('HERE: nobody\nCARDS ONLY\n- [wolf] species: wolf'));
});

// The extension itself, with stand-ins for SillyTavern and the page: cards made first, then walking in on them.
const stub = () => new Proxy(function () {}, { get: (t, k) => k === Symbol.toPrimitive ? () => '' : k === 'length' ? 0 : k === Symbol.iterator ? function* () {} : stub(), set: () => true, apply: () => stub() });
const body = code => `Body: {species} | Scale: ${code}`;
const cast = {
    format: 'cast-generator/1', id: 'known', name: 'Known people', player: { height: 5, weight: 100 },
    generators: { name: { type: 'list', items: ['Example Person'] }, species: { type: 'species', items: { husky: { anthro: 1 }, Samoyed: { anthro: 1 } } }, dog: { type: 'list', items: ['husky', 'Samoyed'] } },
    requests: { species: 'species', categories: { dog: ['dog'] }, forms: { anthro: ['anthro'] }, tiers: { student: ['student'] }, people: ['someone'],
        rows: { student: `Requested {i}: Name: {name} | Default: anthro {species} | ${body('H1a/W1a')}` }, heading: 'Requested' },
    scale: { H: [1.15, 1.3], W: [40, 80], rows: { H1a: 'H1a (1–1.15×): a', H2a: 'H2a (1.15–1.3×): b', H3a: 'H3a (1.3×): c', W1a: 'W1a (20–40×): d', W2a: 'W2a (40–80×): e', W3a: 'W3a (80×): f' },
        everyone: { place: [{ name: 'a 30-ft couch', along: 360 }], crowd: [{ name: 'Student anthros', form: 'anthro', from: 66, to: 96 }] } },
    layout: ['Dice', { requests: true }],
};

test('walking in on people with cards sends their Scale rows and rolls nobody again; a new chat reads the same words anew', async () => {
    const saved = Object.fromEntries(['document', 'toastr', 'jQuery', 'fetch', 'SillyTavern', 'MutationObserver'].map(k => [k, globalThis[k]]));
    const macros = {}, handlers = {}, asked = [];
    let ready, answer = 'HERE: Ivo Marsh, Bram Tolle\nNONE';
    const SIZE = { 'H2a/W1a': '3,000 lb, 6 ft tall, 4 ft wide', 'H3a/W3a': '8,500 lb, 7 ft 6 in tall, 6 ft wide', 'H1a/W2a': '4,000 lb, 5 ft 6 in tall', 'H3a/W2a': '5,000 lb, 7 ft tall' };
    const row = (n, kind, code) => `Requested 1: Name: ${n} | Default: anthro ${kind} | Anthro: ${SIZE[code]}; Scale: ${code}`;
    const message = '*I walk in and see two dogs lounging in the living room.*';
    const C = {
        name1: 'James', characterId: undefined, groupId: null, chatMetadata: { castGenerator: { rows: { 'Ivo Marsh': row('Ivo Marsh', 'Samoyed', 'H2a/W1a'), 'Bram Tolle': row('Bram Tolle', 'husky', 'H3a/W3a'), 'Gone Fellow': row('Gone Fellow', 'husky', 'H1a/W2a') } } },
        extensionSettings: { castGenerator: { cardBook: false } }, powerUserSettings: { experimental_macro_engine: true },
        chat: [{ is_user: false, mes: `<state>\n${state}\n</state>` }, { is_user: true, mes: message }],
        macros: { register: (n, o) => { macros[n] = o.handler; }, registry: { unregisterMacro() {} } }, registerMacro() {}, setExtensionPrompt() {}, saveSettingsDebounced() {}, saveChat() {},
        eventSource: { on: (e, h) => (handlers[e] ??= []).push(h) }, eventTypes: new Proxy({}, { get: (t, k) => k }),
        generateRaw: async a => { asked.push(a); if (answer instanceof Error) throw answer; return answer; },
    };
    try {
        globalThis.document = { getElementById: stub, querySelector: () => null, createElement: stub, body: stub() };
        globalThis.toastr = { info() {}, warning() {}, error() {}, success() {}, clear() {} };
        globalThis.jQuery = f => typeof f === 'function' ? (ready = f()) : { on() {} };
        globalThis.SillyTavern = { getContext: () => C };
        globalThis.MutationObserver = class { observe() {} };
        globalThis.fetch = async u => ({ ok: true, status: 200, json: async () => String(u).endsWith('index.json') ? ['known.json'] : structuredClone(cast), text: async () => '' });
        await import('../index.js');
        await ready;
        const reply = async (type = 'normal') => {
            for (const h of handlers.GENERATION_STARTED) h(type, {}, false);
            await globalThis.castgenReadRequests(C.chat, 0, () => {}, type);
            return macros['castdice-active']();
        };
        const dice = await reply();
        assert.match(asked[0].prompt, /- Ivo Marsh \(anthro Samoyed\): James's roommate/);
        assert.ok(!/Requested 1/.test(dice), dice);
        for (const r of ['H2a (1.15–1.3×) for Ivo Marsh:', 'W1a (20–40×) for Ivo Marsh:', 'H3a (1.3×) for Bram Tolle:', 'W3a (80×) for Bram Tolle:']) assert.ok(dice.includes(r), dice);
        assert.ok(!dice.includes('Gone Fellow'), dice);
        // Each of them is measured against the other, and not only against the player.
        assert.match(dice, /^Ivo's eyes\. Both standing: Bram's chest\./m);
        assert.match(dice, /^James's eyes\. Both standing: Ivo's upper chest; Bram's navel\./m);
        assert.match(dice, /^Bram: 1\.5× as wide and 2\.8× as heavy as Ivo; /m);
        // His card says it, when it has been changed since his row was rolled.
        C.chat[0].mes = C.chat[0].mes.replace('<state>', '<npc>\nName: Ivo Marsh\nBody: anthro Samoyed; 9,000 lb; 7 ft 10 in tall; 6 ft 2 in wide\n</npc>\n<state>');
        assert.match(await reply('swipe'), /^Bram's eyes\. Both standing: Ivo's mouth\./m);

        // A swipe of that reply uses the same reading.
        C.chat.push({ is_user: false, mes: '<state>\nPresent: James; Ivo Marsh\n◆ Ivo Marsh\nOffscreen:\n- —\n</state>' });
        assert.match(await reply('swipe'), /for Ivo Marsh[,:]/);
        await reply('continue');
        assert.equal(asked.length, 1);

        // The same message in a chat with other people elsewhere is read again, and a failed reading leaves nothing behind.
        C.chatMetadata = { castGenerator: { rows: { 'Sam Reed': row('Sam Reed', 'husky', 'H3a/W2a') } } };
        C.chat = [{ is_user: false, mes: '<state>\nPresent: James\nOffscreen:\n- Sam Reed: at the cabin\n</state>' }, { is_user: true, mes: message }];
        answer = 'HERE: Sam Reed\n- [dog, 2 of 2] species: dog';
        const other = await reply();
        assert.equal(asked.length, 2);
        assert.match(other, /H3a \(1\.3×\) for Sam Reed:/);
        assert.match(other, /for Requested 1:/);
        C.chat[0].mes = C.chat[0].mes.replace('at the cabin', 'in the kitchen');
        answer = new Error('offline');
        const error = console.error;
        console.error = () => {};
        try { assert.ok(!/for (?:Sam Reed|Requested)/.test(await reply())); } finally { console.error = error; }

        // "One of them" is read once and picked again on every swipe.
        C.chat[1].mes = 'Three dogs walk in, and one of them, any of them, is an anthro Samoyed.';
        answer = '- [dog 1 of 3] anthro\n- [dog 2 of 3] anthro\n- [dog 3 of 3] anthro\n- ANY 1 OF [dog 1 of 3] [dog 2 of 3] [dog 3 of 3]: species: Samoyed';
        const before = asked.length, picks = new Set();
        for (let i = 0; i < 60; i++) {
            const text = await reply('swipe');
            const n = text.match(/The dice picked Requested (\d) for what the player left open to any of them: species: Samoyed\./)?.[1];
            assert.match(text, new RegExp(`^Requested ${n}: Name: Example Person \\| Default: anthro (?:anthro )?Samoyed`, 'm'));
            picks.add(n);
        }
        assert.equal(asked.length, before + 1);
        assert.deepEqual([...picks].sort(), ['1', '2', '3']);
    } finally {
        for (const [k, v] of Object.entries(saved)) if (v === undefined) delete globalThis[k]; else globalThis[k] = v;
    }
});
