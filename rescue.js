// A reply the model wrote inside its own reasoning.
// The preset ends the narrator's planning notes with the line "Notes done.", and the reply comes after it.
// Some models (GLM on high reasoning) write the whole reply there and stop without closing their
// reasoning, so the chat gets an empty message. This finds that reply, so index.js can put it in the chat.
// Notes that never came to that line hold a reply too when a whole scene follows them: its header, then its
// state block (1.39.1), with or without that block's tags (1.39.2).

import { tagState } from './bare.js';

const NOTES_END = /^[ \t]*[*_]*Notes done\.?[*_]*[ \t]*$/gim;
const HEADER = /^[ \t]*\[[^\]\n|]*\|[^\]\n]*\][ \t]*$/gm;
// The state block closes a reply, in any of the markers the preset's own regexes repair.
const STATE_END = /^[ \t]*[*_`[<]{0,3}[ \t]*\/state[ \t]*[*_`\]>]{0,3}[ \t]*$/im;
const STATE_START = /^[ \t]*[*_`[<]{1,3}[ \t]*state[ \t]*[*_`\]>]{1,3}[ \t]*$/im;
// Narration, speech, cards and the state never open a line like this; a model talking itself through a draft does.
const PLANNING = /^[ \t]*(?:wait\b|hmm+\b|let me (?!know\b)|draft\b|(?:now|then)?,? ?write (?:the|it|this|that)\b|now write\b|i (?:should|need to)\b)/im;

/**
 * The last whole scene in reasoning whose notes never closed: { notes, reply }, or null. A scene runs from its
 * header to the end of its state block, which gets its closing tag when the model left that off.
 */
function sceneInReasoning(text) {
    let next = text.length;
    for (const header of [...text.matchAll(HEADER)].reverse()) {
        let reply = tagState(text.slice(header.index, next));
        next = header.index;
        const state = reply.match(STATE_START);
        if (!state) continue;
        const close = reply.match(STATE_END);
        reply = close ? reply.slice(0, close.index + close[0].length) : `${reply.trimEnd()}\n</state>`;
        if (!PLANNING.test(reply)) return { notes: text.slice(0, header.index).trim(), reply: reply.trim() };
    }
    return null;
}

/** The reply after the last notes that have one: { notes, reply }, or null when there is none to show. */
export function replyInReasoning(reasoning) {
    const text = String(reasoning ?? '').replace(/\r\n/g, '\n');
    if (text.search(NOTES_END) < 0) return sceneInReasoning(text);
    for (const end of [...text.matchAll(NOTES_END)].reverse()) {
        const at = end.index + end[0].length;
        let reply = text.slice(at);
        const close = reply.match(STATE_END);
        if (close) reply = reply.slice(0, close.index + close[0].length);
        if (PLANNING.test(reply)) {
            const header = [...reply.matchAll(HEADER)].pop();
            reply = header ? reply.slice(header.index) : '';
            if (PLANNING.test(reply)) reply = '';
        }
        reply = reply.trim();
        if (reply) return { notes: text.slice(0, at).trim(), reply };
    }
    return null;
}
