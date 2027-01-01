// The state block is found by its own first lines, with its tags or without them (1.43.0).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findState, stateText, stateBlock } from '../state.js';
import { carryState, withCards } from '../bare.js';
import { presentPeople, fillNextTo } from '../card.js';
import { replyInReasoning } from '../rescue.js';

const says = 'As of: Saturday, 21st August 2326, 14:39\nPresent: James; Adrian Oprea; Cezary Malinowski\nEncounter pool: quiet\n◆ Adrian Oprea\n- Wants: his boxes\n◆ Cezary Malinowski\n- Wants: the east side\nOffscreen:\n- —\nWorld:\n- Cabin 47: paired to four badges';
const header = '[21st August 2326 - 14:36 | Cabin 47 | Clear | 72°F]';
const scene = `${header}\n\n*The stairs take them up.*`;
const both = `${scene}\n\n<state>\n${says}\n</state>`, neither = `${scene}\n\n${says}`;

test('the block reads the same with both tags, either one, or none', () => {
    for (const t of [both, neither, both.replace('\n</state>', ''), both.replace('<state>\n', '')]) {
        assert.equal(stateText(t), says);
        assert.ok(findState(t).whole);
        assert.deepEqual(presentPeople(stateText(t), 'James').map(p => p.name), ['Adrian Oprea', 'Cezary Malinowski']);
    }
    assert.equal(stateBlock(both), `<state>\n${says}\n</state>`);
    assert.equal(stateBlock(neither), says);
});

test('the last block counts, and prose, a card or no block at all is none', () => {
    assert.equal(stateText(`${both.replaceAll('14:39', '14:20')}\n\n${neither}`), says);
    assert.equal(stateText(`${neither.replaceAll('14:39', '14:20')}\n\n${both}`), says);
    assert.equal(stateText(`${neither}\n\n<npc>\nName: Ivo Marsh\n</npc>`), says);
    for (const t of ['', undefined, scene, '*As of: now, he says.*', 'As of: Monday\n*He sits.*']) assert.equal(findState(t), null);
});

test('a block that stopped early is read and not called whole', () => {
    assert.equal(findState(neither.replace(/\nWorld:[\s\S]*/, '')).whole, false);
    assert.equal(findState(`${scene}\n\n<state>\nAs of: Monday\nPresent: James`).whole, false);
});

test('cards go in before it, and a reply the extension writes itself has the tags', () => {
    assert.equal(withCards(neither, ['C']), `${scene}\n\nC\n\n${says}`);
    assert.equal(carryState(stateBlock(neither), []), `<state>\n${says}\n</state>`);
    assert.match(carryState(stateBlock(neither), [{ name: 'Ivo Marsh', status: 'a neighbor' }]), /^<state>[\s\S]*Offscreen:\n- Ivo Marsh: yet to come into the story; a neighbor\nWorld:[\s\S]*<\/state>$/);
});

test('a reply is left as it was written', () => {
    assert.equal(fillNextTo(neither, 'James', () => null).text, neither);
    assert.equal(fillNextTo(both, 'James', () => null).text, both);
});

test('a scene left in the reasoning is found with its tags or without', () => {
    for (const t of [both, neither]) assert.equal(replyInReasoning(`He should go first.\n\n${t}`).reply, t);
    assert.equal(replyInReasoning(`He should go first.\n\n${neither.replace(/\nWorld:[\s\S]*/, '')}`), null);
});
