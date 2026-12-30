// Replies the model left inside its reasoning (1.36.0).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { replyInReasoning } from '../rescue.js';

const notes = 'Where: 19:20; Harbor Cafe.\nPlayer: James asks for a card.\nEnd: the card is given.\nNotes done.';
const header = '[Mon, 16th August 2326 - 19:20 | Harbor Cafe | Clear | 72°F]';
const state = '<state>\nAs of: 19:22\nPresent: James, Rowan\n</state>';
const reply = `${header}\n\n*Rowan sets his cup down.*\n\n<say who="Rowan">"Wait here, I'll get us another."</say>\n\n<npc>\nRow: Newcomer 1\nStanding: freshman\n</npc>\n\n${state}`;

test('a whole reply after the notes is found, and the notes stay behind', () => {
    assert.deepEqual(replyInReasoning(`${notes}\n\n${reply}`), { notes, reply });
    assert.deepEqual(replyInReasoning(`${notes.replace('Notes done.', '**Notes done.**')}\r\n\r\n${reply}`).reply, reply);
});

test('an out-of-character reply with no header or state block is found whole', () => {
    const ooc = '**This turn is out of character.**\n\nLet me know which cabin you want; there are three.';
    assert.equal(replyInReasoning(`${notes}\n\n${ooc}`).reply, ooc);
});

test('what the model says after the state block closes is left out, a second draft included', () => {
    assert.equal(replyInReasoning(`${notes}\n${reply}\n\nWait, check the tags.\n\n${reply}`).reply, reply);
    const marked = reply.replace('</state>', '**[/state]**');
    assert.equal(replyInReasoning(`${notes}\n${marked}\n\nThat covers it.`).reply, marked);
});

test('planning talk before the scene header is dropped', () => {
    assert.equal(replyInReasoning(`${notes}\n\nThen write the reply. Length: decent.\n\n${reply}`).reply, reply);
});

test('a draft the model is still arguing over is left in the reasoning', () => {
    assert.equal(replyInReasoning(`${notes}\n\nThen write the reply.\n\nWrite the scene:\n\nRowan's cup, maybe a mug.\n\nWait, the tags differ.\n\nDraft:\n\n*Rowan sets`), null);
    assert.equal(replyInReasoning(`${notes}\n\n${header}\n\n*Rowan sets his cup down.*\n\nHmm, the card says otherwise. Let me redo it.`), null);
});

test('with no notes, or nothing after them, there is nothing to move', () => {
    for (const r of [undefined, '', notes, `${notes}\n\n`, 'The player is not done.']) assert.equal(replyInReasoning(r), null);
    assert.equal(replyInReasoning(`${notes}\n\n${reply}\n\nNotes done.`).reply, reply);
});

const loose = 'Let me plan this beat.\n\nRowan wants company. Maybe he sits. Actually, he stands.\n\nLet me write the scene.';

test('a whole scene is found when the notes never came to their last line', () => {
    assert.deepEqual(replyInReasoning(`${loose}\n\n${reply}`), { notes: loose, reply });
    assert.deepEqual(replyInReasoning(reply), { notes: '', reply });
    assert.equal(replyInReasoning(`${loose}\n\n${reply}\n\nWait, check the tags.`).reply, reply);
});

test('a scene whose state block was left open gets its closing tag', () => {
    assert.equal(replyInReasoning(`${loose}\n\n${reply.replace('\n</state>', '')}`).reply, reply);
});

test('of several drafts, the last whole one is the reply', () => {
    const second = reply.replace('19:20 |', '19:25 |');
    assert.equal(replyInReasoning(`${loose}\n\n${reply}\n\nLet me redo it.\n\n${second}`).reply, second);
    assert.equal(replyInReasoning(`${loose}\n\n${reply}\n\nLet me redo it.\n\n${header}\n\n*Rowan sets`).reply, reply);
});

test('unclosed notes with no whole scene after them are left in the reasoning', () => {
    assert.equal(replyInReasoning(`${loose}\n\n${header}\n\n*Rowan sets his cup down.*`), null);
    assert.equal(replyInReasoning(`${loose}\n\n*Rowan sets his cup down.*\n\n${state}`), null);
    assert.equal(replyInReasoning(`${loose}\n\n${header}\n\n*Rowan sets his cup down.*\n\nHmm, the card says otherwise.\n\n${state}`), null);
});
