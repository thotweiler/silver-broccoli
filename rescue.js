// A reply the model wrote inside its own reasoning.
// A model ends its reasoning with a token of its own, which no preset can write for it. When GLM leaves that token out
// it writes its whole reply as reasoning, and the chat gets an empty message. This finds that reply, word for word, so
// index.js can put it in the chat. It starts after the line "Notes done.", which ends the preset's planning notes, or,
// where that line never came, at the last scene header that has a whole state block after it.

import { findState } from './state.js';

const NOTES_END = /^[ \t]*[*_]*Notes done\.?[*_]*[ \t]*$/gim;
const HEADER = /^[ \t]*\[[^\]\n|]*\|[^\]\n]*\][ \t]*$/gm;
const TAGGED = /<state>[\s\S]*?<\/state>/i;
// Narration, speech, cards and the state never open a line like this; a model talking itself through a draft does.
const PLANNING = /^[ \t]*(?:wait\b|hmm+\b|let me (?!know\b)|draft\b|(?:now|then)?,? ?write (?:the|it|this|that)\b|now write\b|i (?:should|need to)\b)/im;

/** The end of a text's first whole state block, with its tags or without either, or -1. */
function stateEnd(text) {
    const state = text.match(TAGGED);
    if (state) return state.index + state[0].length;
    const bare = /<state>/i.test(text) ? null : findState(text);
    return bare?.whole ? bare.end : -1;
}

/** A text up to the end of its first state block, or all of it when it has none. */
function throughState(text) {
    const end = stateEnd(text);
    return end < 0 ? text : text.slice(0, end);
}

/** The last whole scene in reasoning whose notes never closed: { notes, reply }, or null. */
function sceneInReasoning(text) {
    let next = text.length;
    for (const header of [...text.matchAll(HEADER)].reverse()) {
        const scene = text.slice(header.index, next);
        next = header.index;
        const reply = throughState(scene);
        if (stateEnd(scene) >= 0 && !PLANNING.test(reply)) return { notes: text.slice(0, header.index).trim(), reply: reply.trim() };
    }
    return null;
}

/** The reply after the last notes that have one: { notes, reply }, or null when there is none to show. */
export function replyInReasoning(reasoning) {
    const text = String(reasoning ?? '').replace(/\r\n/g, '\n');
    if (text.search(NOTES_END) < 0) return sceneInReasoning(text);
    for (const end of [...text.matchAll(NOTES_END)].reverse()) {
        const at = end.index + end[0].length;
        let reply = throughState(text.slice(at));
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
