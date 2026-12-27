// Drop-downs keep what the player opened while a reply is drawn over and over (1.38.0).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keepDropDowns, dropDowns } from '../drops.js';

// Just enough of a page: elements with a class, a parent and children, and closest/querySelectorAll by tag or class.
class El {
    constructor(tag, className = '', kids = []) {
        Object.assign(this, { tagName: tag.toUpperCase(), className, kids: [], parentElement: null, open: false, on: {} });
        this.fill(kids);
    }
    fill(kids) {
        for (const k of this.kids) k.parentElement = null;
        this.kids = kids;
        for (const k of kids) k.parentElement = this;
    }
    is(sel) {
        return sel.split(',').some(s => (s = s.trim())[0] === '.' ? this.className.split(' ').includes(s.slice(1)) : this.tagName === s.toUpperCase());
    }
    closest(sel) { return this.is(sel) ? this : this.parentElement?.closest(sel) ?? null; }
    querySelectorAll(sel) { return this.kids.flatMap(k => [...(k.is(sel) ? [k] : []), ...k.querySelectorAll(sel)]); }
    get isConnected() { return this.className === 'chat' || Boolean(this.parentElement?.isConnected); }
    addEventListener(name, f) { this.on[name] = f; }
}
const box = kind => new El('details', kind, [new El('summary')]);

function page() {
    const text = new El('div', 'mes_text');
    const mes = new El('div', 'mes', [text]);
    const chat = new El('div', 'chat', [mes]);
    const at = { swipe: 0, writing: true };
    let seen;
    class Observer { constructor(f) { seen = f; } observe() {} }
    keepDropDowns(chat, { swipeOf: () => at.swipe, writing: () => at.writing, Observer });
    return {
        at, chat, text,
        draw(...kinds) { text.fill(kinds.map(box)); seen([{ type: 'childList', target: text }]); },
        // the click is heard before the browser opens or closes the box
        tap(n) { const d = text.querySelectorAll('details')[n]; chat.on.click({ target: d.kids[0] }); d.open = !d.open; seen([{ type: 'attributes', target: d }]); },
        fold(n) { const d = text.querySelectorAll('details')[n]; d.open = false; seen([{ type: 'attributes', target: d }]); },
        open: () => text.querySelectorAll('details').map(d => d.open),
    };
}

test('a card opened while the reply is written stays open through every drawing, and closed once closed', () => {
    const p = page();
    p.draw('npc');
    p.tap(0);
    for (let i = 0; i < 5; i++) { p.draw('npc'); assert.deepEqual(p.open(), [true]); }
    p.draw('npc', 'npc', 'state');
    assert.deepEqual(p.open(), [true, false, false]);
    p.tap(2);
    p.tap(0);
    p.draw('npc', 'npc', 'state');
    assert.deepEqual(p.open(), [false, false, true]);
    // a third card coming in above the story state leaves the story state his
    p.draw('npc', 'npc', 'npc', 'state');
    assert.deepEqual(p.open(), [false, false, false, true]);
});

test('a drawing that folds the same box without replacing it is undone, and only while a reply is written', () => {
    const p = page();
    p.draw('npc');
    p.tap(0);
    p.fold(0);
    assert.deepEqual(p.open(), [true]);
    p.at.writing = false;
    p.fold(0);
    assert.deepEqual(p.open(), [false]);
});

test('another swipe is another reply and starts as it comes', () => {
    const p = page();
    p.draw('npc');
    p.tap(0);
    p.at.swipe = 1;
    p.draw('npc');
    assert.deepEqual(p.open(), [false]);
    p.at.swipe = 0;
    p.draw('npc');
    assert.deepEqual(p.open(), [false]);
});

test('a mouse press whose heading was drawn again before the button came up still counts', () => {
    const p = page();
    p.draw('npc');
    const heading = () => p.text.kids[0].kids[0];
    p.chat.on.pointerdown({ pointerType: 'mouse', button: 0, target: heading() });
    p.draw('npc');
    p.chat.on.pointerup({ target: heading() });
    assert.deepEqual(p.open(), [true]);
    p.draw('npc');
    assert.deepEqual(p.open(), [true]);
    // a press on one drawing throughout is an ordinary click, left to the browser
    p.chat.on.pointerdown({ pointerType: 'mouse', button: 0, target: heading() });
    p.chat.on.pointerup({ target: heading() });
    assert.deepEqual(p.open(), [true]);
});

test('each drop-down is known by its kind and its place among that kind', () => {
    const text = new El('div', 'mes_text', [box('npc'), box('state'), box('npc')]);
    assert.deepEqual(dropDowns(text).map(d => d.key), ['npc#0', 'state#0', 'npc#1']);
});
