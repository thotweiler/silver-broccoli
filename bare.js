// Card requests, kept bare (1.37.0).
// The dice hold nearly all of a card, so a message that asks for nothing but cards doesn't need the
// narrator's whole preset: its reply is written from the rows, the preset's own card form and the
// setting. The same small request also gets any card a reply was asked for and came back without.

import { cardLines, stripCards } from './card.js';
import { UNSEEN } from './read.js';

const norm = s => String(s ?? '').toLowerCase().replace(/[\s_]+/g, ' ').trim();

// ---- What the player asks for --------------------------------------------------------------------

const CARD_ASK = /\b(?:character|npc|profile)\s+cards?\b|\bcards?\s+(?:for|of|each)\b|\b(?:give|make|create|generate|write|roll|draw|do|want|need|get)\b[^.?!\n]{0,60}\bcards?\b/i;
const OUT_OF_CHARACTER = /\bout[- ]of[- ]character\b|\bOOC\b/i;
const ALL_I_WANT = /\ball\s+(?:that\s+)?i(?:'m| am)?\s+(?:want|need|asking)|\b(?:only|just)\s+(?:want|need|give|make|create|generate|write|do|the)\b[^.?!\n]{0,60}\bcards?\b|\bcards?\s+only\b|\bnothing\s+else\b/i;
const MORE = /\b(?:then|and|before|after)\b[^.?!\n]{0,40}\b(?:continue|resume|start|begin|open|go\s+on|write|play)\b[^.?!\n]{0,40}\b(?:scene|story|rp|roleplay|reply|narrat\w*)\b/i;

/** Whether a message asks for character cards at all. */
export function asksForCards(message) {
    return CARD_ASK.test(String(message ?? ''));
}

/** Whether a message says by itself that cards are all it wants, however the AI read it. */
export function onlyCards(message) {
    const m = String(message ?? '');
    return asksForCards(m) && OUT_OF_CHARACTER.test(m) && ALL_I_WANT.test(m) && !MORE.test(m);
}

/** Whether a message talks to the narrator from start to end, without asking for the story to go on. */
export function outOfCharacter(message) {
    const m = String(message ?? '');
    return /^[\s*_("\[]*(?:out[- ]of[- ]character|OOC)\b/i.test(m) && !MORE.test(m);
}

// ---- The preset's card form ----------------------------------------------------------------------

const FORM = /<npc>[ \t]*\n([ \t]*Row:[ \t]*\[[\s\S]*?)<\/npc>[ \t]*\n?/i;

/**
 * The card form the preset gives the narrator, read out of the prompt it is in: { lines: [{label, text}],
 * notes: what the paragraphs right after it say of a card's own lines, standing: the one on choosing a standing, before it }.
 * Null when the prompt has none, so the reply is written the ordinary way.
 */
export function cardForm(prompt) {
    const text = String(prompt ?? '').replace(/\r\n/g, '\n');
    const m = text.match(FORM);
    if (!m) return null;
    const lines = [...m[1].matchAll(/^[ \t]*([A-Z][A-Za-z' &()-]{0,40}?):[ \t]*(\[.*\])[ \t]*$/gm)].map(x => ({ label: x[1], text: x[2] }));
    if (lines.length < 2) return null;
    const notes = [];
    for (const p of text.slice(m.index + m[0].length).split(/\n\s*\n|\n/)) {
        if (!p.trim()) continue;
        if (/^\s*[[<]/.test(p) || notes.length === 2) break;
        // The rule about what the player gave him goes whole; of the rest, only what a History has to keep to.
        const own = notes.length ? p.trim().split(/(?<=[.!?])\s+/).filter(x => /\bHistory\b|\banchors?\b|\bsnapshot\b|\bstanding is\b/.test(x)).join(' ') : p.trim();
        notes.push(own);
    }
    const before = text.slice(0, m.index).split('\n').reverse();
    const standing = before.find(p => /Roommate Standing & Age/.test(p) && /Undergrad Field/.test(p) && !/^\s*\[/.test(p))?.trim() ?? '';
    return { lines, notes, standing };
}

/** The field a card line's template takes from the row, or null for a line only the narrator can write. */
function templateFields(label, cfg) {
    const line = (cfg?.lines || []).find(([l, , aliases]) => [l, ...(aliases || [])].some(x => norm(x) === norm(label)));
    return line?.[1] ? [...String(line[1]).matchAll(/\{([^{}]+)\}/g)].map(x => x[1]).filter(k => k !== 'body') : null;
}

/** The labels of the form this row leaves to the model: Current status, Appearance, History, and what the row left open. */
export function openLines(form, row, cfg) {
    return form.lines.filter(({ label }) => {
        if (norm(label) === 'row') return false;
        const fields = templateFields(label, cfg);
        return !fields || fields.some(f => !row.fields.get(f));
    }).map(l => l.label);
}

const list = a => a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a.at(-1)}`;

/**
 * The whole request for these rows: { system, prompt }. setting is the character card's text, story what
 * the reply needs of the story so far (its date, or the state and cards of someone the message names),
 * picks the dice's own lines on who got what the message left open to any of them, places who takes whose
 * place: { label, name, from, status }.
 */
export function cardRequest({ rows, form, cfg, player, message, setting = '', story = '', picks = [], places = [] }) {
    const open = new Set(rows.flatMap(r => openLines(form, r, cfg)));
    const lines = form.lines.filter(l => norm(l.label) === 'row' || open.has(l.label));
    const unsettled = ['Standing', 'Age', 'Field'].some(l => open.has(l));
    const system = [
        `You write character cards for a roleplay. Dice have already rolled each new character as a row, and as soon as your reply is in, the dice write the rest of his card straight from that row: his name, his size in numbers, his kinks, temperament, speech and every other trait on it. You write only the lines below, the ones a row can't give. Your whole reply is the cards, one for each row, in the rows' order, each in exactly this form, with each bracket replaced by what it describes:`,
        `<npc>\n${lines.map(l => `${l.label}: ${norm(l.label) === 'row' ? `[his row's label, such as ${rows[0].label}]` : l.text}`).join('\n')}\n</npc>`,
        ...form.notes.filter(Boolean),
        unsettled ? form.standing : '',
        `An Appearance tells his size and build in words, since the numbers are already on his card. In a History, everyone else goes by a name or by his part in that life (his mother, a mentor, a teammate).`,
        `Your thinking is for the histories: one line of shorthand for each row, putting his anchors in the order they happened with his age at each. The cards come straight after it.`,
    ].filter(Boolean).join('\n\n');
    const prompt = [
        setting.trim() && `[THE SETTING]\n${setting.trim()}`,
        story.trim() && `[THE STORY SO FAR]\n${story.trim()}`,
        `[${String(player).toUpperCase()}'S MESSAGE]\n"""\n${String(message).trim()}\n"""`,
        `[THE ROWS]\n${[...rows.map(r => r.line), ...picks].join('\n')}`,
        ...places.filter(p => rows.some(r => r.label === p.label)).map(p => `[WHOSE PLACE HE HAS]\n${p.label} is ${p.name}, somebody else entirely, with a life and looks of his own, in the place that was ${p.from}'s. ${p.status ? `Of that place his Current status says the same: ${p.status}. ` : ''}His card is about him alone.`),
        `Write ${rows.length === 1 ? 'the card' : `the ${rows.length} cards`} for ${list(rows.map(r => r.label))}.`,
    ].filter(Boolean).join('\n\n');
    return { system, prompt };
}

/** What the request needs of the story: its date, and, when the message names someone in it, the state and his card. */
export function storyFor(message, state, cards, player) {
    const names = new Map(cards.map(c => [c.name, c.body]));
    for (const m of String(state).matchAll(/^\s*(?:◆|-)\s*([\p{Lu}][\p{L}'’-]+(?: [\p{Lu}][\p{L}'’-]+){0,3})\s*(?=[:(]|$)/gmu)) if (!names.has(m[1])) names.set(m[1], '');
    const said = new Set((String(message).match(/[\p{L}'’-]+/gu) || []).map(w => w.replace(/['’]s?$/, '')));
    const named = [...names].filter(([n]) => norm(n) !== norm(player) && said.has(n.split(/\s+/)[0]));
    if (!named.length) return String(state).match(/^\s*As of:.*$/m)?.[0].trim() ?? '';
    return [String(state).trim(), ...named.map(([n, body]) => body && `Card of ${n}:\n${body}`)].filter(Boolean).join('\n\n');
}

// ---- Reading the cards back ----------------------------------------------------------------------

// A word, a hyphenated or possessive one, a number, or a number with a word on it (4-bedroom, 19th).
const WORD = /^(?:[\p{Script=Latin}\p{M}]+(?:['’.-]+[\p{Script=Latin}\p{M}]+)*|\d[\d,.:'’"”%]*(?:-?(?:st|nd|rd|th|s|am|pm|lb|ft|in))?|\d[\d,.]*(?:-[\p{Script=Latin}\p{N}]+)+)$/u;

/** Whether a line reads as written English and not as a bracket copied back or a stretch of stray characters. */
export function sound(value, min = 40) {
    const v = String(value ?? '').trim();
    if (v.length < min || /^\[[^\]]*\]?$/.test(v) || v.includes('�')) return false;
    if ((v.match(/(?!\p{Script=Latin}|\p{Script=Common}|\p{Script=Inherited})\p{L}/gu) || []).length > 2) return false;
    const words = v.split(/[\s—–/]+/).filter(w => /[\p{L}\p{N}]/u.test(w)).map(w => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''));
    const bad = words.filter(w => !WORD.test(w) || (w.length === 1 && /\p{L}/u.test(w) && !/[aio]/i.test(w))).length;
    return bad <= Math.max(1, words.length * 0.1);
}

const MIN = { appearance: 40, history: 60 };
// His name, sex and body are the row's; a standing, age or field only comes from the reply where the row left it open.
const ROW_ONLY = new Set(['name', 'sex', 'body', 'standing', 'age', 'field']);

/** Every card in a text as its labelled lines; loose also takes one whose <npc> tags are missing or cut off. */
function written(text, loose) {
    const out = [];
    const t = String(text ?? '').replace(/\r\n/g, '\n').replace(/^[ \t]*```.*$/gm, '');
    for (const part of t.split(/(?=^[ \t]*[*_]{0,2}Row[*_]{0,2}:)/gim)) {
        if (!/^[ \t]*[*_]{0,2}Row[*_]{0,2}:/i.test(part)) continue;
        const close = part.search(/<\/npc>/i);
        if (close < 0 && !loose) continue;
        let body = close >= 0 ? part.slice(0, close) : part.split(/<(?:npc|state)>/i)[0];
        if (close < 0) body = body.split(/\n[ \t]*\n(?![ \t]*[*_]{0,2}[A-Z][A-Za-z &()-]{0,40}[*_]{0,2}:)/)[0];
        out.push({ lines: cardLines(body), closed: close >= 0 });
    }
    return out;
}

/**
 * The cards a text holds for these rows: Map(row label -> [{label, value}]), the last sound one for each.
 * A card is sound when every line the row leaves open is there and reads as English.
 */
export function cardsIn(text, rows, form, cfg, { loose = true } = {}) {
    const found = new Map();
    for (const { lines } of written(text, loose)) {
        const ref = norm(lines[0]?.value).replace(/[[\]*]/g, '');
        const row = rows.find(r => ref === norm(r.label) || ref.startsWith(norm(r.label) + ' ') || ref.startsWith(norm(r.label) + ':')
            || ref === norm(r.fields.get('Name')));
        if (!row) continue;
        const open = openLines(form, row, cfg);
        const value = l => lines.find(w => norm(w.label) === norm(l))?.value ?? '';
        if (!open.every(l => MIN[norm(l)] ? sound(value(l), MIN[norm(l)]) : sound(value(l), 1))) continue;
        const keep = lines.slice(1).filter(w => {
            if (open.some(l => norm(l) === norm(w.label))) return true;
            if (ROW_ONLY.has(norm(w.label))) return false;
            const own = (cfg?.lines || []).find(([l, , a]) => [l, ...(a || [])].some(x => norm(x) === norm(w.label)));
            // Something the player gave him stays; a line copied off the row gives way to the row's own.
            return own && sound(w.value, 1) && !(templateFields(own[0], cfg) || []).some(f => norm(row.fields.get(f)).includes(norm(w.value).replace(/\.$/, '')));
        });
        found.set(row.label, keep);
    }
    return found;
}

/** A card as the narrator would write it, for the dice to fill in. */
export function shortCard(row, lines) {
    return `<npc>\nRow: ${row.label}\n${lines.map(w => `${w.label}: ${w.value}`).join('\n')}\n</npc>`;
}

/** The lines the dice can give for a card nobody wrote: who he was asked for as, and his history's anchors. */
export function diceOnly(row) {
    const who = row.note.split(';').slice(1).join(';').trim() || row.note;
    const anchors = row.fields.get('History anchors');
    return [{ label: 'Current status', value: who || 'new' }, ...(anchors ? [{ label: 'History', value: anchors }] : [])];
}

/** The last whole <state> block in a text, tags and all, or ''. */
export function stateBlock(text) {
    return [...String(text ?? '').matchAll(/<state>[\s\S]*?<\/state>/gi)].pop()?.[0] ?? '';
}

const STATE_FIRST = /^[ \t]*[*_]{0,2}As of[*_]{0,2}:[^\n]*\n\s*[*_]{0,2}Present[*_]{0,2}:/gim;
const STATE_LAST = /^[ \t]*[*_]{0,2}World[*_]{0,2}:/im;

/**
 * A reply whose state block is missing <state>, </state> or both, with them put back: the block is known by its
 * own first lines, As of: and Present:, and runs to the end of the reply or to a card after it. A block that never
 * came to its last section, World:, is left open, because it did stop short. Any other text comes back unchanged.
 */
export function tagState(text) {
    const t = String(text ?? '');
    if (stateBlock(t)) return t;
    const open = [...t.matchAll(/<state>/gi)].pop();
    const at = open ? open.index : [...t.matchAll(STATE_FIRST)].pop()?.index;
    if (at === undefined) return t;
    const rest = t.slice(at);
    const close = rest.match(/\s*<\/state>/i);
    const card = rest.search(/^[ \t]*<npc>/im);
    const end = close ? close.index : card < 0 ? rest.length : card;
    const body = rest.slice(open ? open[0].length : 0, end).trim();
    const after = rest.slice(end + (close ? close[0].length : 0)).trim();
    const block = `<state>\n${body}${close || STATE_LAST.test(body) ? '\n</state>' : ''}`;
    return [t.slice(0, at).trimEnd(), block, after].filter(Boolean).join('\n\n');
}

/**
 * A state block carried on under a reply that is only cards: the same facts, with the new people under Offscreen.
 * That section says where people are, and a card says who he is for good ("lottery roommate in a forest cabin"),
 * so each line opens by saying nothing of him has happened yet. Somebody the block already has under a first
 * name, or on its Present line as what he was asked for as (who: "the bartender"), has been met and goes without.
 */
export function carryState(state, people) {
    if (!state) return '';
    const lines = state.split('\n');
    const has = (text, word) => new RegExp(`(?<![\\p{L}\\p{N}])${word}(?![\\p{L}\\p{N}])`, 'iu').test(text);
    const present = lines.find(l => /^[ \t]*[*_]{0,2}Present[*_]{0,2}:/i.test(l)) ?? '';
    const met = p => has(state, p.name.match(/^[\p{L}\p{N}]+/u)?.[0] ?? p.name) || (String(p.who ?? '').match(/\p{L}{4,}/gu) || []).some(w => has(present, w));
    const add = people.filter(p => p.name && !state.includes(p.name)).map(p => `- ${p.name}: ${met(p) ? '' : `${UNSEEN}; `}${p.status}`);
    if (!add.length) return state;
    const dash = s => /^[\s*_-]*[—–-]?[\s*_]*$/.test(s);
    let at = lines.findIndex(l => /^[ \t]*[*_]{0,2}Offscreen[*_]{0,2}:/i.test(l));
    if (at < 0) {
        at = lines.findIndex(l => /^[ \t]*[*_]{0,2}(?:Relationships|Knowledge|Threads|World)[*_]{0,2}:/i.test(l) || /<\/state>/i.test(l));
        lines.splice(at, 0, 'Offscreen:', ...add);
    } else {
        if (dash(lines[at].slice(lines[at].indexOf(':') + 1))) lines[at] = lines[at].slice(0, lines[at].indexOf(':') + 1);
        const empty = /\S/.test(lines[at + 1] ?? '') && dash(lines[at + 1]);
        lines.splice(at + 1, empty ? 1 : 0, ...add);
    }
    return lines.join('\n');
}

/** New cards put into a reply that has its own prose: before its state block, or at the end. */
export function withCards(text, cards) {
    const t = String(text ?? '').trimEnd();
    const at = t.search(/<state>(?![\s\S]*<state>)/i);
    const block = cards.join('\n\n');
    if (at < 0) return [t, block].filter(Boolean).join('\n\n');
    return [t.slice(0, at).trimEnd(), block, t.slice(at)].filter(Boolean).join('\n\n');
}

/** What the history keeps of a message once its full cards are out: its text, or the names if it was only cards. */
export function historyText(mes, names) {
    const left = stripCards(mes);
    return left.trim() || !names.length ? left : `[Character cards given here, kept in the lorebook: ${names.join(', ')}]`;
}
