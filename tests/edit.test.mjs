// Changing cards that exist, and rolling somebody else in a man's place (1.39.0).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { talksOfCards, cardGist, cardsNow, readSteps, saidCards, rerolledIn, knownAmong, rerollText, takeApart, putTogether, changeCard, mergeLines, renamed, renamedAll, openFor, changeRequest, changeNotes, linesFor, rowLike } from '../edit.js';
import { readSystem, readPrompt, parseRead, dealShares } from '../read.js';
import { compileCast, seededRandom } from '../generator.js';
import { parseRows, rowLine, headingSize } from '../card.js';
import { cardRequest, outOfCharacter } from '../bare.js';

const cast = {
    format: 'cast-generator/1', id: 'edit-fixture', name: 'Edit Fixture',
    generators: {
        species: { type: 'species', items: { Kuvasz: { anthro: 5 }, Samoyed: { anthro: 5 }, rottweiler: { anthro: 5 }, fox: { anthro: 5 } },
            expand: { Kuvasz: 'Kuvasz | Anthro: {big}', Samoyed: 'Samoyed | Anthro: {big}', rottweiler: 'rottweiler | Anthro: {big}', fox: 'fox | Anthro: {small}' } },
        dogs: { type: 'list', items: { Kuvasz: 1, Samoyed: 1, rottweiler: 1 } },
        big: { type: 'choose', count: 1, items: ['4,000 lb, 7 ft tall, 5 ft wide', '5,000 lb, 7 ft 2 in tall, 5 ft 2 in wide', '6,000 lb, 7 ft 6 in tall, 5 ft 6 in wide'] },
        small: { type: 'choose', count: 1, items: ['1,000 lb, 5 ft tall, 3 ft wide', '2,000 lb, 6 ft tall, 4 ft wide'] },
        name: { type: 'choose', count: 1, items: ['Sam Reed', 'Leo Hart', 'Giga Moss', 'Omar Vale'] },
        kinks: { type: 'choose', count: 2, join: 'and', items: ['scat', 'hyper scat', 'diaper play', 'farting', 'pet play', 'bondage', 'mind games', 'maw play'], exclusive: [['scat', 'hyper scat']] },
        interests: { type: 'choose', count: 2, join: 'and', items: ['chess', 'boxing', 'pop music', 'archery', 'baking'] },
        major: { type: 'choose', count: 1, items: ['Alchemy', 'Spellcraft', 'Physics'] },
    },
    requests: {
        heading: '[ROWS]', label: 'Newcomer', species: 'species', forms: { anthro: ['anthro'] }, people: ['guy'], categories: { dog: ['dogs'] }, tiers: { student: ['student', 'freshman'] }, maxPeople: 6,
        rows: { student: 'Newcomer {i} (student; {who}): Name: {name} | Default: {species} | Favorite kinks: {kinks} (his favorites) | Interests: {interests} | Standing: freshman | Field: {major}' },
        tagFields: {
            kinks: { mode: 'append', patterns: ['\\b(?:favorite\\s+kinks?|kinks?)\\s*:\\s*([^.!?;|\\n]+)'], aliases: { diapers: 'diaper play' } },
            interests: { mode: 'append', patterns: ['\\binterests?\\s*:\\s*([^.!?;|\\n]+)'] },
        },
    },
    card: {
        lines: [['Name', '{Name}'], ['Current status', null], ['Body', '{Default}; {body}'], ['Appearance'], ['Favorite kinks', '{Favorite kinks}'], ['Interests', '{Interests}'], ['Standing', '{Standing}'], ['Age', '{Age}'], ['Field', '{Field}'], ['History', null]],
        bodies: ['Anthro'],
    },
    layout: [{ requests: true }],
};
const cfg = cast.card, compiled = compileCast(cast);
let seed = 0;
const rowFor = (item, s = seed++) => parseRows(compiled.render(seededRandom('e' + s), { player: 'James' }, { message: '', encounterPool: 'full', requested: [item] }))[0];
const dice = { tags: compiled.tagsFor, groups: compiled.groupsOf, row: d => rowFor({ who: 'him', text: d.join('; ') }), line: (row, l) => rowLine(row, l, cfg) };

const giga = 'Name: Giga Beridze\nCurrent status: roommate, sharing the cabin with Quang and Farshid\nBody: anthro Kuvasz; 5,000 lb, 7 ft 2 in tall, 5 ft 2 in wide\nAppearance: a white dog\nFavorite kinks: farting and bondage (his favorites)\nInterests: chess and baking\nStanding: freshman\nAge: 24\nField: Alchemy\nHistory: Giga left home at 19.';
const farshid = 'Name: Farshid Heidari\nCurrent status: roommate, sharing the cabin with Quang and Giga\nBody: anthro fox; 2,000 lb, 6 ft tall, 4 ft wide\nAppearance: a red fox\nFavorite kinks: bondage, diaper play and mind games (his favorites)\nInterests: pop music and archery\nStanding: freshman\nAge: 23\nField: Spellcraft\nHistory: Farshid enrolled at 23.';
const quang = 'Name: Quang Ly\nCurrent status: roommate, sharing the cabin with Giga and Farshid\nBody: anthro Kuvasz; 4,000 lb, 7 ft tall, 5 ft wide\nInterests: chess';
const npc = (...cards) => cards.map(c => `<npc>\n${c}\n</npc>`).join('\n\n');
const names = ['Quang Ly', 'Giga Beridze', 'Farshid Heidari'];
const his = 'Out of character question: can you reroll Giga so that we don\'t have two Kuvasz, and add hyper scat to Farshid\'s list on top of his existing kinks?';
const at = (body, label) => body.split('\n').find(l => l.startsWith(label + ': '))?.slice(label.length + 2);

test('the reader is told about people with cards only when the message may be about them', () => {
    assert.ok(talksOfCards(his, names));
    assert.ok(talksOfCards('Yeahhh, you didn\'t generate a new card for Farshid', names));
    assert.ok(talksOfCards('make Farshid 27', names));
    assert.ok(!talksOfCards('*I wave at Farshid.* "Give me a hand with this?"', names));
    assert.ok(!talksOfCards(his, []));
    assert.equal(cardGist('Giga Beridze', giga, 'dog; freshman'), '- Giga Beridze (anthro Kuvasz; standing: freshman; field: Alchemy), asked for as: dog; freshman');
    const s = readSystem('James', '', '- x', [], '- y');
    assert.match(s, /CHANGE \[full name\]/);
    assert.match(s, /REROLL \[full name\]/);
    assert.ok(!s.includes('{'));
    assert.ok(!readSystem('James', '', '- x', []).includes('REROLL'));
    const p = readPrompt(his, 'James', 'James', '', '- Giga Beridze (anthro Kuvasz)', 'before');
    assert.match(p, /People with character cards:\n- Giga Beridze/);
    assert.match(p, /already answered:\n"""\nbefore\n"""/);
});

test('his message comes out as one reroll and one addition', () => {
    const answer = 'CARDS ONLY\nNONE\nREROLL [Giga Beridze]: species: dog; anthro; freshman; major: Alchemy; not: Kuvasz\n- **CHANGE [Farshid]:** add favorite kinks: hyper scat';
    const said = saidCards(answer, names);
    assert.deepEqual(said.rerolls, [{ name: 'Giga Beridze', text: 'species: dog; anthro; freshman; major: Alchemy; not: Kuvasz' }]);
    assert.deepEqual(said.changes, [{ name: 'Farshid Heidari', steps: [{ verb: 'add', label: 'favorite kinks', words: 'hyper scat' }] }]);
    assert.deepEqual(parseRead(answer), []);
    assert.deepEqual(saidCards('CHANGE [Bob]: add interests: chess', names).unknown, ['Bob']);
});

test('steps are read however they are worded', () => {
    assert.deepEqual(readSteps('add interests: chess in addition to his existing ones; reroll temperament; age: 27; interests: reroll'), [
        { verb: 'add', label: 'interests', words: 'chess' }, { verb: 'reroll', label: 'temperament', words: '' }, { verb: null, label: 'age', words: '27' }, { verb: 'reroll', label: 'interests', words: '' }]);
    assert.deepEqual(readSteps('nothing'), []);
});

test('whom a message rerolls is whoever it names right after the word', () => {
    assert.deepEqual(rerolledIn(his, names), ['Giga Beridze']);
    assert.deepEqual(rerolledIn('reroll Quang, Giga Beridze, and Farshid', names), names);
    assert.deepEqual(rerolledIn('reroll Giga and give me Farshid with hyper scat', names), ['Giga Beridze']);
    assert.deepEqual(rerolledIn('reroll Quang\'s interests', names), []);
    assert.deepEqual(rerolledIn('reroll Quang\'s card', names), ['Quang Ly']);
});

test('people with cards listed as new ones are still those people', () => {
    const stray = knownAmong([{ who: 'Giga reroll', text: 'species: dog; not: Kuvasz' }, { who: 'Farshid', text: 'species: fox; anthro; favorite kinks: hyper scat' }, { who: 'a neighbor', text: 'fox' }], names, his);
    assert.deepEqual(stray.people.map(p => p.who), ['a neighbor']);
    assert.deepEqual(stray.rerolls.map(r => r.name), ['Giga Beridze']);
    assert.deepEqual(stray.changes, [{ name: 'Farshid Heidari', steps: [{ verb: null, label: 'favorite kinks', words: 'hyper scat' }] }]);
    const second = knownAmong([{ who: 'Giga', text: 'species: dog; not: Kuvasz' }, { who: 'Farshid', text: 'favorite kinks: hyper scat' }], names, 'reroll the second Kuvasz and give Farshid hyper scat');
    assert.deepEqual([second.rerolls.map(r => r.name), second.changes.map(c => c.name)], [['Giga Beridze'], ['Farshid Heidari']]);
});

test('a reroll drops the old name, keeps what the place was asked for as, and keeps a name on request', () => {
    assert.equal(rerollText('named Giga Beridze; dog; freshman', 'Giga Beridze', '', his), 'dog; freshman');
    assert.equal(rerollText('', 'Giga Beridze', 'dog; major: Alchemy', his), 'dog; major: Alchemy');
    assert.equal(rerollText('fox', 'Giga Beridze', '', 'reroll Giga as a fox but keep his name'), 'fox; named Giga Beridze');
});

test('whoever takes his place is never what the message or the other cards rule out', () => {
    for (let s = 0; s < 120; s++) {
        const r = rowFor({ who: 'in place of Giga Beridze', text: 'species: dog; anthro; freshman; major: Alchemy; not: Kuvasz', avoid: ['Giga', 'Samoyed'] }, s);
        assert.equal(r.fields.get('Default'), 'anthro rottweiler');
        assert.ok(!r.fields.get('Name').startsWith('Giga'));
    }
    const other = new Set(Array.from({ length: 60 }, (_, s) => rowFor({ who: 'him', text: 'a dog other than a Kuvasz' }, s).fields.get('Default')));
    assert.deepEqual([...other].sort(), ['anthro Samoyed', 'anthro rottweiler']);
});

test('what goes to one of them can go to whoever took a man\'s place', () => {
    const [dealt] = [dealShares([{ who: 'in place of Giga Beridze', replaces: 'Giga Beridze', text: 'dog' }, { who: 'b', text: 'fox' }], [{ count: 1, who: ['Giga Beridze'], text: 'favorite kinks: scat' }], seededRandom('x'))];
    assert.match(dealt[0].text, /scat/);
    assert.doesNotMatch(dealt[1].text, /scat/);
});

test('an addition joins the list, and everything else stays word for word', () => {
    const c = changeCard(farshid, [{ verb: 'add', label: 'favorite kinks', words: 'hyper scat' }], cfg, dice);
    assert.equal(at(c.body, 'Favorite kinks'), 'bondage, diaper play, mind games and hyper scat (his favorites)');
    const rest = b => b.split('\n').filter(l => !l.startsWith('Favorite kinks'));
    assert.deepEqual(rest(c.body), rest(farshid));
    assert.deepEqual(c.left, []);
    // Asked twice, it is there once.
    assert.equal(changeCard(c.body, [{ verb: 'add', label: 'kinks', words: 'hyper scat' }], cfg, dice).body, c.body);
});

test('removing, setting and rerolling one line', () => {
    const go = (body, label, verb, words = '') => at(changeCard(body, [{ verb, label, words }], cfg, dice).body, 'Interests');
    assert.equal(go(farshid, 'interests', 'remove', 'pop music'), 'archery');
    assert.equal(go(farshid, 'hobbies', 'set', 'chess and Dungeons & Dragons'), 'chess and Dungeons & Dragons');
    for (let i = 0; i < 20; i++) {
        const c = changeCard(farshid, [{ verb: 'reroll', label: 'interests', words: '' }], cfg, dice);
        assert.notEqual(at(c.body, 'Interests'), 'pop music and archery');
        assert.equal(at(c.body, 'Favorite kinks'), at(farshid, 'Favorite kinks'));
    }
});

test('a new age, breed or weight goes in, and the lines that tell of the old one are left for the model', () => {
    const age = changeCard(farshid, [{ verb: 'set', label: 'age', words: '27' }], cfg, dice);
    assert.equal(at(age.body, 'Age'), '27');
    assert.deepEqual(age.left.map(l => [l.verb, l.label, l.was]), [['agree', 'Age', '23']]);
    const breed = changeCard(giga, [{ verb: 'reroll', label: 'breed', words: '' }], cfg, dice);
    assert.match(at(breed.body, 'Body'), /^anthro (?:Samoyed|rottweiler); /);
    const heavy = changeCard(farshid, [{ verb: 'set', label: 'weight', words: '8,000 lb' }], cfg, dice);
    assert.equal(at(heavy.body, 'Body'), 'anthro fox; 8,000 lb, 6 ft tall, 8 ft wide');
    assert.ok(headingSize(at(changeCard(farshid, [{ verb: 'set', label: '', words: 'heavier' }], cfg, dice).body, 'Body')).lb > 2000);
    const written = linesFor(npc('Name: Farshid Heidari\nHistory: Farshid enrolled at 27.\nFavorite kinks: nonsense\nAge: 99'), ['Farshid Heidari']).get('Farshid Heidari');
    const done = mergeLines(age.body, written, cfg, age.lines, null, openFor(age.left));
    assert.equal(at(done, 'History'), 'Farshid enrolled at 27.');
    assert.equal(at(done, 'Favorite kinks'), at(farshid, 'Favorite kinks'));
    assert.equal(at(done, 'Age'), '27');
    const ask = changeRequest({ changes: [{ name: 'Farshid Heidari', body: age.body, left: age.left }], message: 'make him 27', player: 'James', form: null });
    assert.match(ask.prompt, /- Age is now "27"; it was "23"/);
});

test('his colors are a line of their own where the cast keeps one, and his looks follow it', () => {
    const json = structuredClone(cast);
    json.generators.coloring = { type: 'bySpecies', format: ' | Coloring: {it}', unless: ['dark'], items: { Kuvasz: ['white all over'], Samoyed: ['ivory all over'], rottweiler: ['black, with tan legs'] } };
    json.generators.species.expand.fox = 'fox{dark} | Anthro: {small}';
    json.generators.dark = { type: 'list', items: [''], marks: ['dark'] };
    json.requests.rows.student = json.requests.rows.student.replace('{species}', '{species}{coloring}');
    json.card.lines.splice(3, 0, ['Coloring', '{Coloring}', ['Coat']]);
    const c = compileCast(json), cfg2 = json.card;
    const row = d => parseRows(c.render(seededRandom('col' + seed++), { player: 'James' }, { message: '', encounterPool: 'full', requested: [{ who: 'him', text: d.join('; ') }] }))[0];
    const dice2 = { tags: c.tagsFor, groups: c.groupsOf, row, line: (r, l) => rowLine(r, l, cfg2) };
    const ray = giga.replace('\nAppearance', '\nColoring: white all over\nAppearance');
    for (const label of ['coat', 'fur', 'color', 'coat color', 'markings', 'Coloring']) {
        const r = changeCard(ray, [{ verb: 'set', label, words: 'black all over' }], cfg2, dice2);
        assert.equal(at(r.body, 'Coloring'), 'black all over', label);
        assert.deepEqual(r.left.map(l => [l.verb, l.label, l.was]), [['agree', 'Coloring', 'white all over']]);
    }
    assert.equal(changeCard(giga, [{ verb: 'set', label: 'coat', words: 'black all over' }], cfg, dice).left[0].label, 'Appearance', 'a cast without the line');
    assert.match(at(changeCard(ray, [{ verb: 'set', label: 'species', words: 'rottweiler' }], cfg2, dice2).body, 'Coloring'), /^black, with tan legs$/);
    assert.equal(at(changeCard(ray, [{ verb: 'set', label: 'weight', words: '6,000 lb' }], cfg2, dice2).body, 'Coloring'), 'white all over');
    assert.equal(at(changeCard(ray, [{ verb: 'set', label: 'species', words: 'fox' }], cfg2, dice2).body, 'Coloring'), undefined, 'a kind with no coloring of its own');
});

test('list lines come apart and go back together unchanged', () => {
    for (const v of ['chess', 'chess and baking', 'bondage, diaper play and hyper scat at 5 times their weight a day (his favorites)', 'power, mischief, freedom']) assert.equal(putTogether(takeApart(v, ['hyper scat'])), v);
    assert.equal(putTogether(takeApart('3 traits (proud, reserved, watchful)', [])), '3 traits (proud, reserved, watchful)');
});

test('the cards of a chat are what its messages say now, rerolled men gone and named by nobody', () => {
    const chat = [{ is_user: true, mes: 'cards' }, { mes: npc(quang, giga, farshid) }, { is_user: true, mes: his },
        { mes: npc(giga.replaceAll('Giga Beridze', 'Sam Reed').replaceAll('Giga', 'Sam')), swipes: [npc('Name: Leo Hart\nAge: 20'), npc('Name: Sam Reed\nAge: 24')], extra: { castgen: { replaced: { 'Giga Beridze': 'Sam Reed' } } } }];
    const now = cardsNow(chat);
    assert.deepEqual([...now.cards.keys()], ['Quang Ly', 'Farshid Heidari', 'Sam Reed']);
    assert.equal(now.gone.get('Giga Beridze'), 'Sam Reed');
    assert.deepEqual(now.dropped, ['Leo Hart']);
    assert.match(now.cards.get('Quang Ly'), /with Sam and Farshid/);
    // Before that reply, which a swipe writes again, he is still there.
    const before = cardsNow(chat, 3);
    assert.deepEqual([...before.cards.keys()], names);
    assert.equal(before.gone.size, 0);
});

test('one man\'s name gives way to another\'s, a shared first name left alone', () => {
    assert.equal(renamed('Giga Beridze and Giga\'s tail, a gigantic dog', 'Giga Beridze', 'Sam Reed'), 'Sam Reed and Sam\'s tail, a gigantic dog');
    assert.equal(renamed('Giga Beridze met Giga', 'Giga Beridze', 'Sam Reed', ['Giga Beridze', 'Giga Moss']), 'Sam Reed met Giga');
    assert.equal(renamedAll('- Giga Beridze: roommate', [['Giga Beridze', 'Sam Reed']]), '- Sam Reed: roommate');
});

test('the prompts say whose place he has, and what changed on a card, in the story\'s own terms', () => {
    const c = changeCard(farshid, [{ verb: 'add', label: 'favorite kinks', words: 'hyper scat' }], cfg, dice);
    const notes = changeNotes({ changes: [{ ...c, name: 'Farshid Heidari' }], rerolls: [{ name: 'Giga Beridze', status: 'roommate', n: 1 }] }, 'Newcomer');
    assert.match(notes, /Farshid Heidari's card now says this, .*Favorite kinks: bondage, diaper play, mind games and hyper scat/);
    assert.match(notes, /Newcomer 1 is somebody else in the place that was Giga Beridze's/);
    const row = rowFor({ who: 'in place of Giga Beridze', text: 'dog; not: Kuvasz' });
    const form = { lines: cfg.lines.map(([label]) => ({ label, text: '[x]' })), notes: [] };
    const { prompt } = cardRequest({ rows: [row], form, cfg, player: 'James', message: his, places: [{ label: row.label, name: 'Sam Reed', from: 'Giga Beridze', status: 'roommate' }] });
    assert.match(prompt, /\[WHOSE PLACE HE HAS\]\nNewcomer 1 is Sam Reed, somebody else entirely/);
    assert.ok(outOfCharacter(his));
    assert.ok(!outOfCharacter('*I walk in.*'));
});

test('a kept row follows the changed card', () => {
    const line = 'Newcomer 1 (student): Name: Farshid Heidari | Default: anthro fox | Anthro: 2,000 lb, 6 ft tall, 4 ft wide | Favorite kinks: bondage | Interests: archery | Standing: freshman | Field: Spellcraft';
    const c = changeCard(farshid, [{ verb: 'set', label: 'weight', words: '8,000 lb' }, { verb: 'add', label: 'interests', words: 'chess' }], cfg, dice);
    const out = parseRows(rowLike(line, c.body, cfg))[0].fields;
    assert.equal(out.get('Anthro'), '8,000 lb, 6 ft tall, 8 ft wide');
    assert.equal(out.get('Interests'), 'pop music, archery and chess');
});
