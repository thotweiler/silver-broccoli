// Drop-downs in the chat (character cards, the story state) stay the way the player set them.
// SillyTavern draws a streaming reply again every few words, and draws it once more when its cards are
// filled in. Every drawing starts from the reply's text, where each drop-down is closed, so one the
// player opens shuts again a moment later. What he opened or closed is kept for as long as that
// message is on the page and set again after each drawing, before the screen shows it.

/** message element -> { swipe, open: Map of the drop-down's key -> open } */
const chosen = new WeakMap();
const TEXT = '.mes_text';
/** Things inside a heading that do something of their own when pressed. */
const OWN_ACTION = 'a, button, input, select, textarea, label';

/** Each drop-down of a message by its kind and its place among that kind, which the drawings share. */
export function dropDowns(text) {
    const count = new Map();
    return [...text.querySelectorAll('details')].map(box => {
        const kind = box.className || '';
        const n = count.get(kind) ?? 0;
        count.set(kind, n + 1);
        return { key: `${kind}#${n}`, box };
    });
}

/** The drop-down whose heading this is, or null. */
function headingAt(node) {
    const heading = node?.closest?.('summary');
    const box = heading?.parentElement;
    const text = box?.closest?.(TEXT);
    const mes = text?.closest('.mes');
    if (!mes || box.tagName !== 'DETAILS' || node.closest(OWN_ACTION)) return null;
    return { mes, box, heading, key: dropDowns(text).find(d => d.box === box)?.key };
}

/**
 * chat: the element the messages are in. swipeOf(message element): which of its swipes is showing; another
 * swipe is another reply, so it starts with its drop-downs as they come. writing(): a reply is being
 * written right now.
 */
export function keepDropDowns(chat, { swipeOf = () => 0, writing = () => true, Observer = globalThis.MutationObserver } = {}) {
    const kept = mes => {
        const own = chosen.get(mes);
        if (own && own.swipe !== swipeOf(mes)) chosen.delete(mes);
        return chosen.get(mes);
    };
    const choose = ({ mes, key }, open) => {
        if (!kept(mes)) chosen.set(mes, { swipe: swipeOf(mes), open: new Map() });
        chosen.get(mes).open.set(key, open);
    };
    const restore = text => {
        const open = kept(text.closest('.mes'))?.open;
        if (!open) return;
        for (const { key, box } of dropDowns(text)) {
            if (open.has(key) && box.open !== open.get(key)) box.open = open.get(key);
        }
    };

    // The click comes before the browser opens or closes the box, so what he chose is the other state.
    chat.addEventListener('click', e => {
        const at = headingAt(e.target);
        if (at) choose(at, !at.box.open);
    }, true);
    // A mouse button that goes down on one drawing and up on the next is no click to the browser.
    let pressed = null;
    chat.addEventListener('pointerdown', e => {
        pressed = e.pointerType === 'mouse' && e.button === 0 ? headingAt(e.target) : null;
    }, true);
    chat.addEventListener('pointerup', e => {
        const from = pressed;
        pressed = null;
        if (!from || from.heading.isConnected) return;
        const at = headingAt(e.target);
        if (at?.mes !== from.mes || at.key !== from.key) return;
        choose(at, !at.box.open);
        at.box.open = !at.box.open;
    }, true);
    // A drawing puts new elements in, or with "Stream fade-in" on turns the old ones back to how they come.
    new Observer(records => {
        const texts = new Set();
        for (const { target, type } of records) {
            const text = type === 'childList' || writing() ? target.closest?.(TEXT) : null;
            if (text) texts.add(text);
        }
        texts.forEach(restore);
    }).observe(chat, { childList: true, subtree: true, attributes: true, attributeFilter: ['open'] });
}
