// The dice as SillyTavern sends them (1.34.1).
// SillyTavern's newer macro engine fills in {{user}} inside a macro's own text, so the dice that go out
// say the player's name where the cast wrote {{user}}. The roll is recorded the same way, so the
// roller recognizes its own dice in the prompt and fills cards from the rows that went out.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withPlayerName, rollInPrompt } from '../card.js';

const roll = '[NEWCOMER ROWS]\nNewcomer 1 (student): Name: Sameer Thakur | Sex: male\n\n[SCALE ROWS: next to James, for the people here and the newcomers]\nH3a (1.3–1.5×) for Newcomer 1: both standing: {{user}}\'s eyes at his chest; {{USER}}\'s hands';

test('the player name macro is filled in, every case of it, and nothing else changes', () => {
    const out = withPlayerName(roll, 'James');
    assert.ok(!/\{\{user\}\}/i.test(out));
    assert.ok(out.includes("both standing: James's eyes at his chest; James's hands"));
    assert.equal(out.replace(/James/g, '{{user}}').replace('next to {{user}}', 'next to James'), roll.replace('{{USER}}', '{{user}}'));
    assert.equal(withPlayerName('a $& b {{user}}', '$1 Jo$&'), 'a $& b $1 Jo$&');
});

test('a roll is found in a prompt where SillyTavern filled in {{user}}, and in one where it did not', () => {
    const sentNew = 'system text\n[DICE: use [DICE BINDING].]\n' + roll.replace(/\{\{user\}\}/gi, 'James') + '\nmore';
    const sentOld = 'system text\n[DICE: use [DICE BINDING].]\n' + roll + '\nmore';
    assert.equal(rollInPrompt(sentNew, [roll], 'James'), roll);
    assert.equal(rollInPrompt(sentOld, [roll], 'James'), roll);
    assert.equal(rollInPrompt(sentNew.replace(/\n/g, '\n\n  '), [roll], 'James'), roll);
    assert.equal(rollInPrompt('system text with no dice', [roll], 'James'), undefined);
});

test('the latest matching roll wins', () => {
    const older = roll.replace('Sameer Thakur', 'Kai Yang');
    const sent = roll.replace(/\{\{user\}\}/gi, 'James');
    assert.equal(rollInPrompt(sent, [older, roll], 'James'), roll);
    assert.equal(rollInPrompt(sent + older, [older, roll], 'James'), roll);
});
