// A state block written without its tags (1.39.2).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tagState, stateBlock } from '../bare.js';
import { replyInReasoning } from '../rescue.js';

const header = '[Mon, 16th August 2326 - 19:20 | Harbor Cafe | Clear | 72°F]';
const prose = `${header}\n\n*Rowan sets his cup down.*\n\n<say who="Rowan">"I'm getting another."</say>`;
const body = 'As of: Monday, 16th August 2326, 19:22\nPresent: James; Rowan Hale\nLayout: the cafe\nEncounter pool: open\n◆ Rowan Hale\n- Wearing: a tank top\nThreads:\n- Rowan and the last mug: he has it → he fills it\nWorld:\n- Welcome Week: move-in day is underway';
const whole = `${prose}\n\n<state>\n${body}\n</state>`;
const card = '<npc>\nRow: Newcomer 1\nStanding: freshman\n</npc>';

test('a block with both tags missing, or either one, gets them back', () => {
    assert.equal(tagState(`${prose}\n\n${body}`), whole);
    assert.equal(tagState(`${prose}\n${body}\n`), whole);
    assert.equal(tagState(`${prose}\n\n<state>\n${body}`), whole);
    assert.equal(tagState(`${prose}\n\n${body}\n</state>`), whole);
});

test('a block with its tags is left exactly as it is, and so is a reply with no block', () => {
    for (const t of [whole, `${whole}\n`, `${prose}\n\n<state>${body}</state>  `, prose, '', 'As of now, nobody is present.', 'As of: today, it rains.\n\nThe rest is as before.']) assert.equal(tagState(t), t);
    assert.equal(tagState(undefined), '');
});

test('a block that stopped before its last section is boxed but left open', () => {
    const short = body.slice(0, body.indexOf('World:')).trimEnd();
    assert.equal(tagState(`${prose}\n\n${short}`), `${prose}\n\n<state>\n${short}`);
    assert.equal(tagState(`${prose}\n\n<state>\n${short}`), `${prose}\n\n<state>\n${short}`);
});

test('labels in bold are known too, and a card after the block stays outside it', () => {
    const bold = body.replace('As of:', '**As of:**').replace('Present:', '**Present:**').replace('World:', '**World:**');
    assert.equal(stateBlock(tagState(`${prose}\n\n${bold}`)), `<state>\n${bold}\n</state>`);
    assert.equal(tagState(`${prose}\n\n${body}\n\n${card}`), `${whole}\n\n${card}`);
    assert.equal(tagState(`${prose}\n\n${card}\n\n${body}`), `${prose}\n\n${card}\n\n<state>\n${body}\n</state>`);
});

test('a whole scene left in the reasoning is found without the tags too', () => {
    assert.deepEqual(replyInReasoning(`Rowan is thirsty.\n\n${prose}\n\n${body}`), { notes: 'Rowan is thirsty.', reply: whole });
});
