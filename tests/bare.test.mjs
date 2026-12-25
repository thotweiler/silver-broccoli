// Card requests kept bare (1.37.0).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { asksForCards, onlyCards, cardForm, openLines, cardRequest, storyFor, sound, cardsIn, shortCard, diceOnly, stateBlock, carryState, withCards, historyText } from '../bare.js';
import { parseRows, expandCards, cardTexts } from '../card.js';
import { parseRead, saidCardsOnly } from '../read.js';

const ASK = '*Out of character: the housing draw put me in a cabin with 3 other people. Write character cards for them. That is all I want this turn. Each of them is a freshman anthro dog.*';
const cfg = { rawBody: true, bodies: ['Anthro', 'Feral'], lines: [['Name', '{Name}'], ['Current status', null, ['Status']], ['Body', '{Default}; {body}'], ['Appearance'], ['Interests', '{Interests}'],
    ['Standing', '{Standing}'], ['Age', '{Age}'], ['Field', '{Field}'], ['History', null, ['History anchors']], ['Flaw', '{Flaw}']] };
const row = (n, name, extra = 'Standing: freshman | Age: 24 | Field: Forestry') => `Newcomer ${n} (student; freshman anthro dog roommate ${n} of 3): Name: ${name} | Default: anthro Samoyed | Anthro: 5,500 lb, 7 ft 4 in tall; Scale: H3a/W2a | Interests: chess and hiking | ${extra} | History anchors: environment: coastal; family: only child | Flaw: vanity`;
const rows = parseRows([row(1, 'Rami Mansour'), row(2, 'Isak Lindh'), row(3, 'Prabin Mainali')].join('\n'));
const open = parseRows(row(4, 'Marvin Mangubat', 'Standing & Age: junior, age 30 | Roommate Standing & Age: freshman, age 21 | Undergrad Field: Forestry'));
const preset = `[NEW CHARACTERS]\nCopy resolved Standing, Age and Field directly. A household takes Roommate Standing & Age with Undergrad Field.\n\nA card is written short.\n<npc>\nRow: [his row's label]\nCurrent status: [present relationship/role]\nStanding: [his year]\nAge: [resolved age, 21+]\nField: [his field]\nAppearance: [scene-independent build, coloring]\nHistory: [concise biography; where he lives now is for his Current status line]\n</npc>\nWhatever the player has given him goes on his card too.\n\nA card is a permanent snapshot, not current state. Use all History anchors in one life. A residence uses the housing procedure. Characters cannot see cards.\n\n[CHARACTER SYNTHESIS]\nEvery NPC is one whole person.`;
const form = cardForm(preset);
const look = 'White double coat thick over soft fat, dark almond eyes, a black nose and a tail curled over his back.';
const past = 'Grew up an only child in a harbor town, learned chess from the dockhands, and worked two seasons on a ferry before he applied.';
const card = (n, extra = '') => `<npc>\nRow: Newcomer ${n}\nCurrent status: Alex's cabin roommate in the 4-bedroom cabin\nAppearance: ${look}\nHistory: ${past}${extra}\n</npc>`;

test('a request for nothing but cards is told from one with a scene in it', () => {
    assert.ok(asksForCards(ASK) && onlyCards(ASK));
    assert.ok(onlyCards('(OOC: just make the character cards for my two roommates, nothing else)'));
    for (const m of ['*I swipe my badge.* "Morning."', '"Did you see his card trick?" *I laugh.*', 'I hand him my library card and wait.']) assert.ok(!onlyCards(m), m);
    assert.ok(!onlyCards('(OOC: give him a character card.) *I sit down beside the wolf.*'));
    assert.ok(!onlyCards('OOC: I just want the cards for my roommates, then start the scene when I walk in.'));
});

test('the reader can mark a cards-only message, and the mark is nobody', () => {
    const answer = 'CARDS ONLY\n- [roommate 1 of 2] species: dog\n- [roommate 2 of 2] species: dog';
    assert.ok(saidCardsOnly(answer) && saidCardsOnly(`**Cards only**\n- [a] species: dog`));
    assert.equal(parseRead(answer).length, 2);
    assert.equal(parseRead('- CARDS ONLY\n- [a] species: dog').length, 1);
    assert.ok(!saidCardsOnly('- [roommate] species: dog') && !saidCardsOnly('<think>CARDS ONLY\n</think>\nNONE'));
});

test('the form and its rules come out of the preset, and only the lines a row leaves open are asked for', () => {
    assert.deepEqual(form.lines.map(l => l.label), ['Row', 'Current status', 'Standing', 'Age', 'Field', 'Appearance', 'History']);
    assert.deepEqual(form.notes, ['Whatever the player has given him goes on his card too.', 'A card is a permanent snapshot, not current state. Use all History anchors in one life.']);
    assert.match(form.standing, /^Copy resolved Standing/);
    assert.deepEqual(openLines(form, rows[0], cfg), ['Current status', 'Appearance', 'History']);
    assert.deepEqual(openLines(form, open[0], cfg), ['Current status', 'Standing', 'Age', 'Field', 'Appearance', 'History']);
    assert.equal(cardForm('No form here. <npc>\nName: Rowan\n</npc>'), null);
    const { system, prompt } = cardRequest({ rows, form, cfg, player: 'Alex', message: ASK, setting: 'A university in 2326.', story: 'As of: Monday' });
    assert.ok(!/^Standing:/m.test(system) && !/Roommate Standing/.test(system) && /^History: \[concise/m.test(system));
    for (const r of rows) assert.ok(prompt.includes(r.line));
    assert.match(prompt, /Write the 3 cards for Newcomer 1, Newcomer 2 and Newcomer 3\.$/);
    assert.match(cardRequest({ rows: open, form, cfg, player: 'Alex', message: ASK }).system, /Roommate Standing & Age with Undergrad Field/);
});

test('the story goes along only as far as the message needs it', () => {
    const state = '<state>\nAs of: Monday, 16th August 2326, 12:15\nPresent: Alex, Rowan\n◆ Rowan\n- Wants: quiet\nOffscreen:\n- Kari Lund: at the gym\n</state>';
    assert.equal(storyFor(ASK, state, [], 'Alex'), 'As of: Monday, 16th August 2326, 12:15');
    assert.match(storyFor("OOC: a character card for Rowan's brother", state, [{ name: 'Rowan Vale', body: 'Name: Rowan Vale\nAge: 34' }], 'Alex'), /Present: Alex, Rowan[\s\S]*Card of Rowan Vale:\nName/);
    assert.match(storyFor('OOC: a character card for the guy Kari is with', state, [], 'Alex'), /◆ Rowan/);
});

test('written lines pass, stray characters do not', () => {
    for (const ok of [look, past, "Alex's cabin roommate (1 of 3) in the 4-bedroom cabin", 'Born in Łódź in 2302; moved to São Paulo at 9, coached 7th-graders—mostly for free—until 2325.']) assert.ok(sound(ok, 20), ok);
    for (const no of ['', '[scene-independent build, coloring]', 'Rami 铁 r m5 avant f fm0l xm fzörd9 4b æ9f grozeniem9 a 5l,1c later form foodew kk4 9&29graded85m',
        'White coat, dark eyes, tail over his back, 变得越来越 and a black nose on a broad face.', 's c c i 3X fa6int.stag lFroAssume: Far rarir 2an Wnorth27; Hismat17e dxh6gaw73d k barans']) assert.ok(!sound(no, 20), no);
});

test('cards are read back whole, cut off, untagged or copied from the row', () => {
    const three = [1, 2, 3].map(n => card(n)).join('\n\n');
    assert.deepEqual([...cardsIn(`Here they are:\n\n${three}\n\nEnjoy!`, rows, form, cfg).keys()], ['Newcomer 1', 'Newcomer 2', 'Newcomer 3']);
    assert.deepEqual([...cardsIn(three.slice(0, three.lastIndexOf('History') + 12), rows, form, cfg).keys()], ['Newcomer 1', 'Newcomer 2']);
    const plain = card(1).replace(/<\/?npc>\n?/g, '');
    assert.equal(cardsIn(`${plain}\n\nThat is everyone.`, rows, form, cfg).get('Newcomer 1').at(-1).value, past);
    assert.equal(cardsIn(plain, rows, form, cfg, { loose: false }).size, 0);
    const extra = cardsIn(card(1, '\nFlaw: vanity\nInterests: chess, hiking and baking\nBody: 9,000 lb\nAge: 30'), rows, form, cfg).get('Newcomer 1').map(w => w.label);
    assert.deepEqual(extra, ['Current status', 'Appearance', 'History', 'Interests']);
    assert.equal(cardsIn(card(4), open, form, cfg).size, 0, 'a year the row left open has to be written');
});

test('the dice fill the cards in, and a card nobody wrote still has what they hold', () => {
    const got = cardsIn(card(1), rows, form, cfg);
    const text = [shortCard(rows[0], got.get('Newcomer 1')), shortCard(rows[1], diceOnly(rows[1]))].join('\n\n');
    const { text: full, filled } = expandCards(text, rows, {}, cfg);
    assert.deepEqual(filled, ['Rami Mansour', 'Isak Lindh']);
    const [a, b] = cardTexts(full);
    assert.match(a.body, /^Name: Rami Mansour\nCurrent status: Alex's cabin roommate.*\nBody: anthro Samoyed; 5,500 lb; 7 ft 4 in tall; Scale: H3a\/W2a\nAppearance: White[\s\S]*Standing: freshman\nAge: 24\nField: Forestry\nHistory: Grew up[\s\S]*Flaw: vanity$/);
    assert.match(b.body, /Current status: freshman anthro dog roommate 2 of 3[\s\S]*History: environment: coastal; family: only child/);
});

test('the state block is carried on with the new people under Offscreen', () => {
    const people = [{ name: 'Rami Mansour', status: 'his roommate' }];
    const s = x => `<state>\nAs of: Monday\nPresent: Alex\n${x}Threads:\n- move-in: under way\n</state>`;
    for (const off of ['Offscreen: —\n', 'Offscreen:\n- —\n', 'Offscreen:\n', '']) assert.equal(carryState(s(off), people), s('Offscreen:\n- Rami Mansour: his roommate\n'), JSON.stringify(off));
    assert.equal(carryState(s('Offscreen:\n- Kari Lund: gym\n'), people), s('Offscreen:\n- Rami Mansour: his roommate\n- Kari Lund: gym\n'));
    assert.equal(carryState('', people), '');
    assert.equal(stateBlock(`a ${s('')} b`), s(''));
});

test('cards join a reply before its state block, and a message of only cards leaves its names in the history', () => {
    assert.equal(withCards('*He nods.*\n\n<state>\nx\n</state>', ['C']), '*He nods.*\n\nC\n\n<state>\nx\n</state>');
    assert.equal(withCards('*He nods.*', ['C']), '*He nods.*\n\nC');
    const full = '<npc>\nName: Rami Mansour\nAge: 24\n</npc>';
    assert.equal(historyText(full, ['Rami Mansour']), '[Character cards given here, kept in the lorebook: Rami Mansour]');
    assert.equal(historyText(`*Hi.*\n\n${full}`, ['Rami Mansour']).trim(), '*Hi.*');
});
