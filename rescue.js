// A reply the model wrote inside its own reasoning.
// The preset ends the narrator's planning notes with the line "Notes done.", and the reply comes after it.
// Some models (GLM on high reasoning) write the whole reply there and stop without closing their
// reasoning, so the chat gets an empty message. This finds that reply, so index.js can put it in the chat.

const NOTES_END = /^[ \t]*[*_]*Notes done\.?[*_]*[ \t]*$/gim;
const HEADER = /^[ \t]*\[[^\]\n|]*\|[^\]\n]*\][ \t]*$/gm;
// The state block closes a reply, in any of the markers the preset's own regexes repair.
const STATE_END = /^[ \t]*[*_`[<]{0,3}[ \t]*\/state[ \t]*[*_`\]>]{0,3}[ \t]*$/im;
// Narration, speech, cards and the state never open a line like this; a model talking itself through a draft does.
const PLANNING = /^[ \t]*(?:wait\b|hmm+\b|let me (?!know\b)|draft\b|(?:now|then)?,? ?write (?:the|it|this|that)\b|now write\b|i (?:should|need to)\b)/im;

/** The reply after the last notes that have one: { notes, reply }, or null when there is none to show. */
export function replyInReasoning(reasoning) {
    const text = String(reasoning ?? '').replace(/\r\n/g, '\n');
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
