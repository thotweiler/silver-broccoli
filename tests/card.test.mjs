// Cards filled in from the dice (1.23.0).
// Optional: CAST_FILE=/path/to/cast.json node --test tests/card.test.mjs also fills cards from that cast's own rolls.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseRows, expandCards, findRow, rowsNamed, nextToOf, isWholeList, cardNextTos, stateNextTos, fillNextTo, rowNextTo, headingSize, sizeNextTo, cardSize, cardLine, presentPeople, sceneSizeBlock } from '../card.js';
import { compileCast, seededRandom } from '../generator.js';

const cfg = {
    lines: [
        ['Name', '{Name}'], ['Current status', null, ['Status']], ['Sex', 'male'], ['Body', '{Default}; {body}'], ['Appearance'],
        ['Hellhound', '{Hellhound}'], ['Cosmic cat', '{Cosmic cat}'], ['Wiping', '{Wiping}'], ['Favorite kinks', '{Favorite kinks}'],
        ['Interests', '{Interests}'], ['Standing', '{Standing}'], ['Age', '{Age}'], ['Field', '{Field}'],
        ['Motivation', '{Motivation (priority order)}', ['Motivation (priority order)']], ['History', null, ['History anchors']],
        ['Flaw', '{Flaw}'], ['Dominant style', '{Dom}', ['Dom']],
    ],
    bodies: ['Anthro', 'Feral'],
    graduateBody: { field: 'Graduate body', when: 'master|doctoral|graduate' },
};
const dice = [
    '[DICE FOR THIS REPLY]',
    '[REQUESTED ROWS]',
    'Requested 1 (student; roommate 1 of 4): Name: Ivo Marsh | Default: anthro Samoyed | Anthro: 6,400 lb, 7 ft 7 in tall; next to James: James stands 2 ft 7 in shorter, belly takes his upper body | Graduate body: 26,000 lb, 7 ft 9 in tall | Wiping: doesn\'t wipe | Favorite kinks: pet play, maw play and scat (his favorites; he\'s extremely into everything) | Interests: fencing and gardening | Build: fat and athletic | Standing & Age: sophomore, age 27 | Roommate Standing & Age: freshman, age 25 | Undergrad Field: Spellcraft | Doctoral Field: Physics | Motivation (priority order): power, mischief | History anchors: environment: coastal | Flaw: procrastination | Dom: patient, predatory and rough',
    'Student 1: Name: Bram Tolle | Default: feral rottweiler hellhound | Hellhound: [fire hellhound, born extremely powerful. Looks: ember cracks | Battle mode: flames] | Feral: 54,050 lb, 8 ft 1 in tall at the shoulder; along his length from the tip of his nose: head to 2 ft | Wiping: wipes his butt | Favorite kinks: scat, burping and farting (his favorites) | Interests: true crime | Standing: freshman | Age: 29 | Field: Public Policy | Motivation (priority order): adventure | Flaw: pettiness | Dom: coaxing',
    'Faculty 1: Name: Oren Vale | Default: anthro lion cosmic cat | Cosmic cat: [stellar cosmic cat (Solar), lightly aligned] | Anthro: 29,000 lb, 7 ft 7 in tall | Graduate body: 40,000 lb | Wiping: wipes his butt | Favorite kinks: farting (his favorites) | Interests: astronomy | Standing: professor | Age: 51 | Field: Astronomy | Flaw: vanity | Dom: stern',
].join('\n');
const rows = parseRows(dice);
const card = text => text.match(/<npc>\n([\s\S]*?)\n<\/npc>/)[1].split('\n');

test('rows parse with their labels and fields, a field with " | " inside brackets kept whole', () => {
    assert.deepEqual(rows.map(r => r.label), ['Requested 1', 'Student 1', 'Faculty 1']);
    assert.equal(rows[0].note, 'student; roommate 1 of 4');
    assert.equal(rows[0].fields.get('Motivation (priority order)'), 'power, mischief');
    assert.match(rows[1].fields.get('Hellhound'), /^\[fire hellhound.*\]$/);
    assert.equal(rows[1].fields.get('Feral').split('; along')[0], '54,050 lb, 8 ft 1 in tall at the shoulder');
});

test('a short card fills in every rolled line, in order, the narrator\'s lines in their places', () => {
    const reply = '*He waves.*\n\n<npc>\nRow: Requested 1\nCurrent status: roommate\nStanding: freshman\nAge: 25\nField: Spellcraft\nAppearance: a big white Samoyed\nHistory: grew up on a coast.\n</npc>\n\n<state>\nAs of: now\n</state>';
    const { text, filled, missing } = expandCards(reply, rows, {}, cfg);
    assert.deepEqual(filled, ['Ivo Marsh']);
    assert.deepEqual(missing, []);
    assert.ok(text.startsWith('*He waves.*\n\n<npc>\n'));
    assert.ok(text.endsWith('</npc>\n\n<state>\nAs of: now\n</state>'));
    assert.deepEqual(card(text), [
        'Name: Ivo Marsh', 'Current status: roommate', 'Sex: male',
        'Body: anthro Samoyed; 6,400 lb, 7 ft 7 in tall; next to James: James stands 2 ft 7 in shorter, belly takes his upper body',
        'Appearance: a big white Samoyed', 'Wiping: doesn\'t wipe',
        'Favorite kinks: pet play, maw play and scat (his favorites; he\'s extremely into everything)', 'Interests: fencing and gardening',
        'Standing: freshman', 'Age: 25', 'Field: Spellcraft', 'Motivation: power, mischief', 'History: grew up on a coast.',
        'Flaw: procrastination', 'Dominant style: patient, predatory and rough',
    ]);
});

test('a graduate standing takes the graduate body; a roommate standing keeps his own', () => {
    const grad = expandCards('<npc>\nRow: Requested 1\nStanding: 2nd-year doctoral student\nAge: 30\nField: Physics\n</npc>', rows, {}, cfg).text;
    assert.ok(card(grad).includes('Body: anthro Samoyed; 26,000 lb, 7 ft 9 in tall'));
    const faculty = expandCards('<npc>\nRow: Faculty 1\n</npc>', rows, {}, cfg).text;
    assert.ok(card(faculty).includes('Body: anthro lion cosmic cat; 29,000 lb, 7 ft 7 in tall'));
});

test('a feral hellhound gets his Feral body and his Hellhound field whole', () => {
    const t = card(expandCards('<npc>\n**Row:** student 1\nCurrent status: stranger\n</npc>', rows, {}, cfg).text);
    assert.ok(t.includes('Body: feral rottweiler hellhound; 54,050 lb, 8 ft 1 in tall at the shoulder; along his length from the tip of his nose: head to 2 ft'));
    assert.ok(t.includes('Hellhound: [fire hellhound, born extremely powerful. Looks: ember cracks | Battle mode: flames]'));
    assert.equal(t.findIndex(l => l.startsWith('Hellhound:')), t.findIndex(l => l.startsWith('Body:')) + 1);
    assert.ok(t.includes('Standing: freshman') && t.includes('Age: 29') && t.includes('Field: Public Policy'));
});

test('the narrator\'s line replaces the row\'s, aliases included; unknown lines stay at the end', () => {
    const t = card(expandCards('<npc>\nRow: Requested 1 (student; roommate 1 of 4)\nInterests: fencing, gardening and boxing\nDom: rough\nNickname: Ivy\nHistory: a long\nlife on two lines.\n</npc>', rows, {}, cfg).text);
    assert.ok(t.includes('Interests: fencing, gardening and boxing'));
    assert.ok(t.includes('Dominant style: rough'));
    assert.ok(t.includes('History: a long life on two lines.'));
    assert.equal(t[t.length - 1], 'Nickname: Ivy');
    assert.ok(!t.some(l => l.startsWith('Row:')));
});

test('a row is found by label, by name, by first name, by a label with words after it, or kept from an earlier reply', () => {
    assert.equal(findRow('Requested 1', rows).fields.get('Name'), 'Ivo Marsh');
    assert.equal(findRow('bram tolle', rows).label, 'Student 1');
    assert.equal(findRow('Oren', rows).label, 'Faculty 1');
    assert.equal(findRow('Requested 1 - Ivo Marsh', rows).label, 'Requested 1');
    const kept = { 'Kai Brenn': 'Student 3: Name: Kai Brenn | Default: anthro wolf | Anthro: 3,000 lb | Flaw: pride' };
    const t = card(expandCards('<npc>\nRow: Kai Brenn\nCurrent status: back again\n</npc>', [], kept, cfg).text);
    assert.deepEqual(t, ['Name: Kai Brenn', 'Current status: back again', 'Sex: male', 'Body: anthro wolf; 3,000 lb', 'Flaw: pride']);
});

test('a Row line that matches nothing stays as written and is reported', () => {
    const reply = '<npc>\nRow: Student 9\nCurrent status: x\n</npc>';
    const r = expandCards(reply, rows, {}, cfg);
    assert.equal(r.text, reply);
    assert.deepEqual(r.missing, ['Student 9']);
});

test('a card with no Row line fills by its Name when lines are missing, and a full card stays as written', () => {
    const short = card(expandCards('<npc>\nName: Bram Tolle\nCurrent status: stranger\n</npc>', rows, {}, cfg).text);
    assert.ok(short.includes('Wiping: wipes his butt'));
    const full = '<npc>\nName: Oren Vale\nCurrent status: professor\nSex: male\nBody: anthro lion cosmic cat; 29,000 lb, 7 ft 7 in tall\nCosmic cat: [stellar]\nWiping: wipes his butt\nFavorite kinks: farting\nInterests: astronomy\nStanding: professor\nAge: 51\nField: Astronomy\nFlaw: vanity\nDominant style: stern\n</npc>';
    assert.equal(expandCards(full, rows, {}, cfg).text, full);
    const plain = '<npc>\nName: Lore Person\nCurrent status: dean\n</npc>';
    assert.equal(expandCards(plain, rows, {}, cfg).text, plain);
});

const longList = 'James stands 2 ft 7 in shorter (standing heights from floor: eyes 7 ft 1 in, chin 6 ft 7 in, shoulders 6 ft 3 in), James has his eyes level with the other\'s navel, belly takes his upper body, balls are each about as big as his head';
const stateText = `*x*\n<state>\nAs of: Monday\n◆ James (5 ft 0 in)\n- Condition: -\n◆ Ivo Marsh (freshman; anthro Samoyed)\n- Next to James: on record\n- Wants: a\n◆ Bram Tolle (freshman; feral rottweiler hellhound)\n- Next to James: ${longList}\n- Wants: b\n</state>`;

test('next to lists are read from bodies, cards and state blocks', () => {
    assert.equal(nextToOf('6,400 lb, 7 ft 7 in tall; next to James: James stands 2 ft 7 in shorter', 'James'), 'James stands 2 ft 7 in shorter');
    assert.equal(nextToOf('6,400 lb', 'James'), null);
    assert.equal(rowNextTo(rows[0], cfg, 'James'), 'James stands 2 ft 7 in shorter, belly takes his upper body');
    const filled = expandCards('<npc>\nRow: Requested 1\nStanding: freshman\n</npc>', rows, {}, cfg).text;
    assert.deepEqual(cardNextTos(filled, 'James'), { 'Ivo Marsh': 'James stands 2 ft 7 in shorter, belly takes his upper body' });
    assert.deepEqual(stateNextTos(stateText, 'James'), { 'Ivo Marsh': 'on record', 'Bram Tolle': longList });
});

test('a whole list is told from a stand-in', () => {
    assert.ok(isWholeList(longList));
    for (const v of ['on record', '[as recorded — eyes 6 ft 9 in]', '(unchanged)', 'same as before', '', 'James stands 2 ft shorter']) assert.ok(!isWholeList(v), v);
});

test('Next to lines fill from the lookup, in the last state block only, the player\'s own section untouched', () => {
    const twice = '<state>\n◆ Ivo Marsh (x)\n- Next to James: on record\n</state>\n' + stateText;
    const r = fillNextTo(twice, 'James', name => name === 'Ivo Marsh' ? 'FULL LIST' : null);
    assert.deepEqual(r.filled, ['Ivo Marsh']);
    assert.ok(r.text.startsWith('<state>\n◆ Ivo Marsh (x)\n- Next to James: on record\n</state>'));
    assert.ok(r.text.includes('◆ Ivo Marsh (freshman; anthro Samoyed)\n- Next to James: FULL LIST\n- Wants: a'));
    assert.ok(r.text.includes('- Next to James: ' + longList + '\n- Wants: b'));
    assert.equal(fillNextTo('no state here', 'James', () => 'x').text, 'no state here');
});

test('Next to lines come out for anyone off the Present line, and wherever the lookup says his card holds them', () => {
    const st = `<state>\nAs of: Monday\nPresent: James; Bram Tolle; a crowd\n◆ James (5 ft 0 in)\n- Condition: -\n◆ Ivo Marsh (freshman; anthro Samoyed)\n- Next to James: ${longList}\n- Next to others: Bram — chest\n- Wants: a\n◆ Bram Tolle (freshman; feral rottweiler hellhound)\n- Next to James: ${longList}\n- Next to others: -\n- Wants: b\n◆ Sol Vey (lecturer; anthro lion)\n- Next to James: x\n- Wants: c\n</state>`;
    let r = fillNextTo(st, 'James', () => null);
    assert.deepEqual(r.removed, ['Ivo Marsh', 'Sol Vey']);
    assert.ok(r.text.includes('◆ Ivo Marsh (freshman; anthro Samoyed)\n- Wants: a'));
    assert.ok(r.text.includes('◆ Bram Tolle (freshman; feral rottweiler hellhound)\n- Next to James: ' + longList + '\n- Next to others: -'));
    // first names count as present: "Bram" alone
    assert.deepEqual(fillNextTo(st.replace('Present: James; Bram Tolle;', 'Present: James; Bram;'), 'James', () => null).removed, ['Ivo Marsh', 'Sol Vey']);
    // his card holds his list: the line comes out though he is present
    r = fillNextTo(st, 'James', name => name === 'Bram Tolle' ? false : null);
    assert.ok(r.text.includes('◆ Bram Tolle (freshman; feral rottweiler hellhound)\n- Next to others: -\n- Wants: b'));
    // no Present line: nobody is taken for absent
    assert.deepEqual(fillNextTo(stateText, 'James', () => null).removed, []);
});

test('the lookup gets each person\'s heading, and a heading gives its form, weight and height', () => {
    const seen = [];
    fillNextTo(stateText, 'James', (name, value, heading) => { seen.push([name, heading]); return null; });
    assert.deepEqual(seen, [['Ivo Marsh', '◆ Ivo Marsh (freshman; anthro Samoyed)'], ['Bram Tolle', '◆ Bram Tolle (freshman; feral rottweiler hellhound)']]);
    assert.deepEqual(headingSize('◆ Bryce Humphrey (bar proprietor; anthro samoyed; 9,000 lb, 6 ft 6 in tall, about 8 ft 5 in wide)'), { form: 'anthro', lb: 9000, inches: 78 });
    assert.deepEqual(headingSize('◆ Ash (feral lion; 350,000 lb, 15 ft tall at the shoulder)'), { form: 'feral', lb: 350000, inches: 180 });
    assert.deepEqual(headingSize('◆ Kai (feral fox; 120000lb)'), { form: 'feral', lb: 120000, inches: null });
    assert.equal(headingSize('◆ Bo (samoyed; 9,000 lb, 6 ft 6 in tall)'), null);
    assert.deepEqual(headingSize('◆ Bryce Humphrey (Bar Proprietor; anthro samoyed; 6 ft 6 in, 9,000 lb, 9 ft wide; hand about 10 in long, arm about 2 ft 7 in)'), { form: 'anthro', lb: 9000, inches: 78 });
    assert.deepEqual(headingSize('◆ X (anthro wolf; 9,000 lb, 9 ft wide, 6 ft 6 in)'), { form: 'anthro', lb: 9000, inches: 78 });
    assert.deepEqual(headingSize('◆ X (anthro wolf; 9,000 lb; arm about 2 ft 7 in, 7 ft 1 in)'), { form: 'anthro', lb: 9000, inches: 85 });
    assert.deepEqual(headingSize('◆ X (anthro wolf; 9,000 lb, 9 ft wide)'), { form: 'anthro', lb: 9000, inches: null });
    assert.equal(headingSize('◆ Bo (anthro samoyed; 6 ft 6 in tall)'), null);
    assert.equal(sizeNextTo({ takesRequests: false, render: () => '' }, '◆ B (anthro x; 9,000 lb, 6 ft 6 in tall)', 'B', 'James'), null);
});

test('a character card gives its own character\'s form, weight, height and name', () => {
    const card = 'Name: Bryce Humphrey\r\nSpecies: Anthropomorphic samoyed\r\nHeight: 6’6”\r\nWeight: 9,000lb\r\nHis friend Vance is a 7 foot tall cheetah.';
    assert.deepEqual(cardSize(card, 'Bryce'), { form: 'anthro', lb: 9000, inches: 78, name: 'Bryce Humphrey' });
    assert.deepEqual(cardSize('Species: feral wolf\nHe weighs about 350,000 lb.', 'Ash'), { form: 'feral', lb: 350000, inches: null, name: 'Ash' });
    assert.deepEqual(cardSize('Height: 7 ft 2 in\nWeight: 12000 lbs\nAn anthro lion.', 'Rex'), { form: 'anthro', lb: 12000, inches: 86, name: 'Rex' });
    assert.equal(cardSize('Species: human\nWeight: 180 lb', 'Al'), null, 'no form');
    assert.equal(cardSize('Species: anthro wolf', 'Al'), null, 'no weight');
    assert.equal(cardLine({ takesRequests: false, render: () => '' }, { form: 'anthro', lb: 9000, inches: 78, name: 'B' }, 'James'), '');
    assert.equal(cardLine(null, null, 'James'), '');
});

test('a cast without a card section changes nothing', () => {
    const reply = '<npc>\nRow: Requested 1\n</npc>';
    assert.equal(expandCards(reply, rows, {}, undefined).text, reply);
});

test('the rows a reply names are the ones kept', () => {
    assert.deepEqual(rowsNamed(rows, 'Ivo Marsh grins; Oren nods.').map(r => r.label), ['Requested 1', 'Faculty 1']);
    assert.deepEqual(rowsNamed(rows, 'Nobody named. Ivory tower.').map(r => r.label), []);
});

if (process.env.CAST_FILE) {
    const json = JSON.parse(readFileSync(process.env.CAST_FILE, 'utf8'));
    if (json.card) {
        const compiled = compileCast(json);
        test('cast: every row of 40 rolls fills a short card with every rolled line', () => {
            for (let i = 0; i < 40; i++) {
                const text = compiled.render(seededRandom('card-' + i), { player: 'James' }, { message: '', encounterPool: 'full' });
                const got = parseRows(text);
                assert.ok(got.length >= 4, 'rows in roll ' + i);
                for (const r of got) {
                    const c = card(expandCards(`<npc>\nRow: ${r.label}\nCurrent status: s\nStanding: freshman\nAge: 22\nField: f\nAppearance: a\nHistory: h\n</npc>`, got, {}, json.card).text);
                    assert.equal(c[0], 'Name: ' + r.fields.get('Name'));
                    const body = c.find(l => l.startsWith('Body: '));
                    assert.ok(body && body.length > (json.card.rawBody ? 40 : 200), 'body for ' + r.label);
                    if (json.card.rawBody) assert.ok(!/next to /i.test(body), 'raw body for ' + r.label);
                    assert.ok(body.startsWith('Body: ' + r.fields.get('Default') + '; '));
                    for (const k of ['Wiping', 'Favorite kinks', 'Interests', 'Speech', 'Body manner', 'Outlook']) {
                        assert.ok(c.includes(k + ': ' + r.fields.get(k)), k + ' for ' + r.label);
                    }
                    assert.ok(c.includes('Dominant style: ' + r.fields.get('Dom')));
                    for (const f of ['Hellhound', 'Cosmic cat']) {
                        if (r.fields.has(f)) assert.ok(c.includes(f + ': ' + r.fields.get(f)), f + ' whole');
                    }
                }
            }
        });
    }
}

if (process.env.CAST_FILE) {
    const json = JSON.parse(readFileSync(process.env.CAST_FILE, 'utf8'));
    const compiled = compileCast(json);
    if (compiled.takesRequests && !json.scale) {
        test('cast: someone with no row gets the next to list of his heading\'s size, the same each time and without a cock clause', () => {
            const h = '◆ Bryce Humphrey (bar proprietor; anthro samoyed; 9,000 lb, 6 ft 6 in tall, about 8 ft 5 in wide)';
            const list = sizeNextTo(compiled, h, 'Bryce Humphrey', 'James');
            assert.ok(list && isWholeList(list), 'whole list');
            assert.ok(list.startsWith('James stands 1 ft 6 in shorter'), list.slice(0, 60));
            assert.ok(!/\bcock\b/.test(list));
            assert.equal(sizeNextTo(compiled, h, 'Bryce Humphrey', 'James'), list);
            const text = `*x*\n<state>\n◆ James (5 ft 0 in)\n${h}\n- Next to James: James's 4 ft 8 in eyes level with his lower belly, belly takes his upper body, balls each as big as his head, thighs close around his head, more words to make this a whole list here\n</state>`;
            const r = fillNextTo(text, 'James', (name, value, heading) => sizeNextTo(compiled, heading, name, 'James'));
            assert.deepEqual(r.filled, ['Bryce Humphrey']);
            assert.ok(r.text.includes('- Next to James: ' + list + '\n</state>'));
            assert.equal(sizeNextTo(compiled, '◆ Rex (anthro wolf; 3,000 lb, 2 ft tall)', 'Rex', 'James'), null, 'no body that short');
            const line = cardLine(compiled, { form: 'anthro', lb: 9000, inches: 78, name: 'Bryce Humphrey' }, 'James');
            assert.ok(line.startsWith('Card character Bryce Humphrey (the character card\'s own anthro, no dice row; his card\'s size): 9,000 lb, 6 ft 6 in tall, '), line.slice(0, 120));
            assert.ok(line.endsWith('; next to James: ' + list), 'same list as his heading gives');
            assert.equal(parseRows(line).length, 0, 'not a row');
            assert.equal(sizeNextTo(compiled, '◆ Bryce Humphrey (Bar Proprietor; anthro samoyed; 6 ft 6 in, 9,000 lb, 9 ft wide; hand about 10 in long, arm about 2 ft 7 in)', 'Bryce Humphrey', 'James'), list, 'heading without "tall"');
            const feral = sizeNextTo(compiled, '◆ Ash (feral lion; 350,000 lb)', 'Ash', 'James');
            assert.ok(feral && /shorter than his shoulders/.test(feral), 'feral list');
        });
    }
}

import { READ_SYSTEM } from '../read.js';
test('the reader takes standing from his place in the scene when the message leaves it unsaid', () => {
    assert.match(READ_SYSTEM, /student or faculty, and his year or rank, from the message's words or, where it leaves them unsaid, from his place in the scene/);
    assert.match(READ_SYSTEM, /his standing aside when his place in the scene settles it/);
});

test('scene sizes: a line for each person on the Present line, from the lookup, and nothing for anyone else', () => {
    const st = 'As of: now\nPresent: James; Bram; a crowd\n◆ James (5 ft)\n◆ Ivo Marsh (freshman; anthro Samoyed; 6,000 lb, 7 ft tall)\n- Wants: a\n◆ Bram Tolle (freshman; feral rottweiler; 40,000 lb)\n- Wants: b';
    assert.deepEqual(presentPeople(st, 'James').map(p => p.name), ['Bram Tolle']);
    const block = sceneSizeBlock(st, 'James', (name, heading) => heading.includes('feral') ? 'LIST' : null);
    assert.ok(block.startsWith('[SIZES IN THIS SCENE'));
    assert.ok(block.endsWith('\n- Bram Tolle: LIST'));
    assert.equal(sceneSizeBlock(st, 'James', () => null), '');
    assert.equal(sceneSizeBlock('', 'James', () => 'x'), '');
});

test('rawBody cards keep the body\'s size and leave its comparisons out', () => {
    const raw = { ...cfg, rawBody: true };
    const t = expandCards('<npc>\nRow: Requested 1\nStanding: freshman\n</npc>', rows, {}, raw).text;
    assert.ok(!/next to James/.test(t), t);
    assert.ok(/Body: [^\n]*\d/.test(t) || /lb/.test(t), t);
});
