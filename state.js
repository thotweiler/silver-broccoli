// Where the story state is in a reply.
// The block opens with its "As of:" line, with "Present:" under it, and runs to the end of the reply. The narrator puts
// <state> and </state> around it, and a reply can come with either or both left out, so everything that reads the block
// finds it here, by those lines, and nobody has to write anything back into the reply (1.43.0).

const FIRST = /^[ \t]*[*_]{0,2}As of[*_]{0,2}:[^\n]*\n\s*[*_]{0,2}Present[*_]{0,2}:/gim;
const LAST_SECTION = /^[ \t]*[*_]{0,2}World[*_]{0,2}:/im;

/**
 * The last state block of a text, or null: { start, end } of the whole block, tags included, { from, to } of what it
 * says, and whole, false for one that stopped before its closing tag and before its last section.
 */
export function findState(text) {
    const t = String(text ?? '');
    const tag = [...t.matchAll(/<state>/gi)].pop(), line = [...t.matchAll(FIRST)].pop();
    const inTag = tag && (!line || line.index < tag.index || !/<\/state>/i.test(t.slice(tag.index, line.index)));
    if (!tag && !line) return null;
    const start = inTag ? tag.index : line.index, from = start + (inTag ? tag[0].length : 0);
    const rest = t.slice(from), close = rest.match(/<\/state>/i), card = rest.search(/^[ \t]*<npc>/im);
    const to = from + (close ? close.index : card < 0 ? rest.length : card);
    return { start, end: close ? to + close[0].length : to, from, to, whole: Boolean(close) || LAST_SECTION.test(t.slice(from, to)) };
}

/** What the last state block of a text says, without its tags, or ''. */
export function stateText(text) {
    const s = findState(text);
    return s ? String(text).slice(s.from, s.to).trim() : '';
}

/** The last state block of a text as it stands there, or ''. */
export function stateBlock(text) {
    const s = findState(text);
    return s ? String(text).slice(s.start, s.end).trimEnd() : '';
}
