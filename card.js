// Cards filled in from the dice.
// The narrator writes a short card: a Row line naming the dice row it is for, and only the lines a
// row can't give (status, standing, look, history, and anything the player or story changed). Once
// the reply is finished, every other line is filled in from that row, word for word, in the order the
// cast's card section lists, so the narrator never copies a row and its reasoning has nothing to draft.

import { seededRandom } from './generator.js';

const ROW_LINE = /^([A-Z][A-Za-z' -]*? \d+)(?: \(([^)\n]*)\))?: (Name: .*)$/;
const FIELD_START = /^[A-Z][^|:\n]{0,60}: /;
const CARD = /<npc>([\s\S]*?)<\/npc>/gi;
const LABEL_LINE = /^[ \t]*[*_]{0,2}([A-Z][A-Za-z' &()-]{0,40}?)[*_]{0,2}:[*_]{0,2}[ \t]*(.*)$/;

const norm = s => String(s ?? '').toLowerCase().replace(/[\s_]+/g, ' ').trim();

/** A row's fields, split at each " | " that starts a new field outside any [bracketed payload]. */
function splitFields(text) {
    const parts = [];
    let depth = 0, start = 0;
    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (ch === '[') depth++;
        else if (ch === ']') depth = Math.max(0, depth - 1);
        else if (depth === 0 && ch === ' ' && text.startsWith(' | ', i) && FIELD_START.test(text.slice(i + 3, i + 70))) {
            parts.push(text.slice(start, i));
            start = i + 3;
            i += 2;
        }
    }
    parts.push(text.slice(start));
    return parts;
}

/** Every row in a dice block: { label, note, line, fields: Map(field -> value) }. */
export function parseRows(text) {
    const rows = [];
    for (const raw of String(text || '').split('\n')) {
        const line = raw.trim();
        const m = line.match(ROW_LINE);
        if (!m) continue;
        const fields = new Map();
        for (const part of splitFields(m[3])) {
            const i = part.indexOf(': ');
            if (i > 0) fields.set(part.slice(0, i).trim(), part.slice(i + 2).trim());
        }
        rows.push({ label: m[1], note: m[2] || '', line, fields });
    }
    return rows;
}

/** A row rebuilt from a stored line. */
export function rowFromLine(line) {
    return parseRows(line)[0] || null;
}

/** The lines inside one card, in order, continuation lines joined to the line above. */
export function cardLines(body) {
    const out = [];
    for (const raw of String(body).split('\n')) {
        if (!raw.trim()) continue;
        const m = raw.match(LABEL_LINE);
        if (m) out.push({ label: m[1].trim(), value: m[2].trim() });
        else if (out.length) out[out.length - 1].value = (out[out.length - 1].value + ' ' + raw.trim()).trim();
        else out.push({ label: '', value: raw.trim() });
    }
    return out;
}

const fullName = row => row?.fields.get('Name') || '';

/**
 * Finds the row a card means: by label among this reply's rows, then by name among this reply's rows,
 * then by name among rows kept from earlier replies (name -> line).
 */
export function findRow(ref, rows, kept = {}) {
    const key = norm(String(ref).replace(/\([^)]*\)/g, '').replace(/[:."'“”]+/g, ' '));
    if (!key) return null;
    const lead = key.match(/^([a-z][a-z' -]*? \d+)\b/)?.[1];
    const byLabel = rows.find(r => norm(r.label) === key) || (lead && rows.find(r => norm(r.label) === lead));
    if (byLabel) return byLabel;
    const byName = rows.find(r => norm(fullName(r)) === key);
    if (byName) return byName;
    const keptNames = Object.keys(kept || {});
    const exact = keptNames.find(n => norm(n) === key);
    if (exact) return rowFromLine(kept[exact]);
    const first = [...rows.map(fullName), ...keptNames].filter(n => norm(n.split(/\s+/)[0]) === key);
    const unique = [...new Set(first.map(norm))];
    if (unique.length === 1) {
        const r = rows.find(x => norm(fullName(x)) === unique[0]);
        if (r) return r;
        const k = keptNames.find(n => norm(n) === unique[0]);
        return k ? rowFromLine(kept[k]) : null;
    }
    return null;
}

/** The body line a card takes from its row: the graduate body for a graduate standing, else his form's. */
function bodyOf(row, cfg, standing) {
    const grad = cfg.graduateBody;
    if (grad?.field && row.fields.has(grad.field) && standing && new RegExp(grad.when || 'master|doctoral|graduate', 'i').test(standing)) {
        return row.fields.get(grad.field);
    }
    const bodies = cfg.bodies || ['Anthro', 'Feral'];
    const form = norm(String(row.fields.get('Default') || '').split(/\s+/)[0]);
    const own = bodies.find(b => norm(b) === form && row.fields.has(b));
    const any = own || bodies.find(b => row.fields.has(b));
    return any ? row.fields.get(any) : undefined;
}

// With rawBody, a card's body keeps its size alone: the comparisons are worked out each reply for the
// people in the scene instead of riding on every card.
const cardBody = (row, cfg, standing) => {
    const b = bodyOf(row, cfg, standing);
    if (!cfg.rawBody || !b) return b;
    // Raw cards: the size alone, as "7,900 lb; 7 ft 8 in tall; 5 ft 9 in wide; hand 12 in; arm 3 ft 1 in",
    // and a Scale code where the cast gives one.
    const t = b.replace(/;\s*next to [^:;]+:[\s\S]*$/i, '').trim();
    const at = t.search(/;\s*Scale:/);
    const size = at < 0 ? t : t.slice(0, at), code = at < 0 ? '' : t.slice(at);
    return size.replace(/,\s+/g, '; ').replace(/\bhand ([^;]+?) long\b/g, 'hand $1') + code;
};

function fill(template, row, extra) {
    let missing = false;
    const out = String(template).replace(/\{([^{}]+)\}/g, (_, k) => {
        const v = k in extra ? extra[k] : row.fields.get(k);
        if (v === undefined || v === null || v === '') missing = true;
        return v ?? '';
    });
    return missing ? undefined : out;
}

const items = s => norm(String(s ?? '').replace(/\([^)]*\)/g, ' ')).split(/[;:,.]+|\band\b/).map(x => x.trim()).filter(x => x.length > 2);

/**
 * Whether a line the narrator wrote for a new person takes something that is someone else's: an item his
 * own row doesn't have and nobody asked for him, that was asked for another new person of this reply (or
 * is on that one's row, where he was asked to have something under this label). Rows carry what was asked
 * for each as `asked`; without it nothing is known, and no.
 */
export function takesAnothers(row, label, value, template, rows) {
    if (row.asked === undefined) return false;
    const has = (list, item) => list.some(x => x === item || item.startsWith(x + ' ') || x.startsWith(item + ' '));
    const line = r => items(fill(template, r, {}) ?? '');
    const his = [...line(row), ...items(row.asked)];
    const theirs = (rows || []).filter(r => r.asked !== undefined && r.label !== row.label).flatMap(r => [...items(r.asked), ...(norm(r.asked).includes(norm(label)) ? line(r) : [])]);
    return items(value).some(x => !has(his, x) && has(theirs, x));
}

/**
 * Rebuilds one card from its row and the narrator's own lines. The narrator's line for a label takes
 * the place of the row's, unless it takes what is another new person's (rows: everyone this reply's dice
 * rolled); lines the narrator wrote under labels the card doesn't list stay, at the end.
 */
export function buildCard(row, written, cfg, rows = []) {
    const lines = cfg.lines || [];
    const aliasOf = new Map();
    for (const [label, , aliases] of lines) {
        aliasOf.set(norm(label), label);
        for (const a of aliases || []) aliasOf.set(norm(a), label);
    }
    const mine = new Map();
    const extras = [];
    for (const w of written) {
        const n = norm(w.label);
        if (n === 'row' || !w.label) continue;
        const label = aliasOf.get(n);
        const template = lines.find(([l]) => l === label)?.[1];
        if (label && template != null && fill(template, row, { body: '-' }) !== undefined && takesAnothers(row, label, w.value, template, rows)) continue;
        if (label) mine.set(label, w.value);
        else extras.push(w);
    }
    const standing = mine.get('Standing') ?? row.fields.get('Standing') ?? row.fields.get('Standing & Age');
    const extra = { body: cardBody(row, cfg, standing) };
    const out = [];
    for (const [label, template] of lines) {
        if (mine.has(label)) { out.push(`${label}: ${mine.get(label)}`); continue; }
        if (template === undefined || template === null) continue;
        const v = fill(template, row, extra);
        if (v !== undefined) out.push(`${label}: ${v}`);
    }
    for (const w of extras) out.push(`${w.label}: ${w.value}`);
    return out.join('\n');
}

/** What a row puts on one of the card's lines, or undefined where it has nothing for it. */
export function rowLine(row, label, cfg) {
    const template = (cfg.lines || []).find(([l]) => norm(l) === norm(label))?.[1];
    if (template == null) return undefined;
    return fill(template, row, { body: cardBody(row, cfg, row.fields.get('Standing') ?? row.fields.get('Standing & Age')) });
}

/**
 * Fills in every short card in a reply. A card is filled when it has a Row line, or when its Name is a
 * row's and it is missing lines the row has. Returns the new text, the cards filled and the Row lines
 * that matched no row. others: { label, asked, fields } for people whose cards were changed in the same
 * message, so what was asked for them stays off a new person's card.
 */
export function expandCards(text, rows, kept, cfg, others = []) {
    const filled = [];
    const missing = [];
    const all = [...rows, ...others];
    if (!cfg?.lines?.length) return { text, filled, missing };
    const out = String(text).replace(CARD, (whole, body) => {
        const written = cardLines(body);
        const ref = written.find(w => norm(w.label) === 'row')?.value;
        const name = written.find(w => norm(w.label) === 'name')?.value;
        let row = ref ? findRow(ref, rows, kept) : null;
        if (!row && ref && name) row = findRow(name, rows, kept);
        if (!row && !ref && name) {
            row = findRow(name, rows, kept);
            // a card with every line its row could give stays as the narrator wrote it
            if (row) {
                const has = new Set(written.map(w => norm(w.label)));
                const standing = written.find(w => norm(w.label) === 'standing')?.value ?? row.fields.get('Standing');
                const extra = { body: cardBody(row, cfg, standing) };
                const lacks = cfg.lines.some(([label, template, aliases]) => template != null && fill(template, row, extra) !== undefined
                    && ![label, ...(aliases || [])].some(l => has.has(norm(l))));
                const anothers = () => written.some(w => {
                    const [label, template] = cfg.lines.find(([l, , a]) => [l, ...(a || [])].some(x => norm(x) === norm(w.label))) || [];
                    return template != null && fill(template, row, extra) !== undefined && takesAnothers(row, label, w.value, template, all);
                });
                if (!lacks && !anothers()) row = null;
            }
        }
        if (!row) {
            if (ref) missing.push(ref);
            return whole;
        }
        filled.push(fullName(row) || row.label);
        return `<npc>\n${buildCard(row, written, cfg, all)}\n</npc>`;
    });
    return { text: out, filled, missing };
}

/** The rows of this reply whose people the reply names, to keep for cards written in a later reply. */
export function rowsNamed(rows, text) {
    const t = String(text || '');
    return rows.filter(r => {
        const name = fullName(r);
        if (!name) return false;
        if (t.includes(name)) return true;
        const first = name.split(/\s+/)[0];
        return first.length > 2 && new RegExp(`(?<![\\p{L}\\p{N}])${first.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'u').test(t);
    });
}

// ---- Next to lines in the state block ----------------------------------------------------------
// Each person's Next to line in the <state> block is his next to list from the dice. The narrator
// writes it as on record, and it is filled in here from his card, his row, or the last full list a
// state block recorded for him, so the list is never retyped and never shortened.

const escapeRe = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const SHORTENED = /\bas recorded\b|\bon record\b|\bunchanged\b|\bsame as\b|\bsee (?:above|card|row)\b|^\s*[[(]/i;

/** The list after "next to <player>: " in a body line, or null. */
export function nextToOf(body, player) {
    const key = `next to ${player}: `;
    const i = String(body || '').indexOf(key);
    return i >= 0 ? String(body).slice(i + key.length).trim() : null;
}

/** Whether a Next to line holds a whole list, or a stand-in for one. */
export function isWholeList(value) {
    const v = String(value || '').trim();
    return v.length >= 150 && !SHORTENED.test(v);
}

/** The next to list on each card in a text, by the card's name. */
export function cardNextTos(text, player) {
    const out = {};
    for (const [, body] of String(text).matchAll(CARD)) {
        const lines = cardLines(body);
        const name = lines.find(w => norm(w.label) === 'name')?.value;
        const list = nextToOf(lines.find(w => norm(w.label) === 'body')?.value, player);
        if (name && list) out[name] = list;
    }
    return out;
}

/** Each person's Next to line in the last <state> block, by name: { name: value }. */
export function stateNextTos(text, player) {
    const m = [...String(text || '').matchAll(/<state>([\s\S]*?)<\/state>/gi)].pop();
    const out = {};
    if (!m) return out;
    let name = null;
    const label = new RegExp(`^\\s*-\\s*Next to ${escapeRe(player)}\\s*:\\s*(.*)$`, 'i');
    for (const line of m[1].split('\n')) {
        const h = line.match(/^\s*◆\s*([^(\n]+?)\s*(?:\(|$)/);
        if (h) { name = h[1].trim(); continue; }
        const n = line.match(label);
        if (n && name && norm(name) !== norm(player)) out[name] = n[1].trim();
    }
    return out;
}

/**
 * Fills each Next to line in the last <state> block. lookup(name, value, heading) gives the list that
 * belongs there, nothing to leave the line as written, or false to take the line out (his card holds
 * it); heading is the person's ◆ line. Anyone off the block's Present line loses his Next to lines.
 */
export function fillNextTo(text, player, lookup) {
    const all = [...String(text || '').matchAll(/<state>([\s\S]*?)<\/state>/gi)];
    const m = all.pop();
    const filled = [];
    if (!m) return { text, filled };
    let name = null, heading = '';
    const label = new RegExp(`^(\\s*-\\s*Next to ${escapeRe(player)}\\s*:\\s*)(.*)$`, 'i');
    const others = /^\s*-\s*Next to others\s*:/i;
    // Someone off the Present line is out of the scene: his entry keeps what he knows and wants, and his
    // Next to lines come out, to come back from the dice when he is present again.
    const present = m[1].match(/^\s*Present\s*:(.*)$/im)?.[1];
    const isPresent = who => present == null || [who, who.split(/\s+/)[0]].some(w => w.length > 1 &&
        new RegExp(`(?<![\\w'’-])${escapeRe(w)}(?![\\w'’-])`, 'i').test(present));
    const removed = [];
    const lines = m[1].split('\n').filter(line => {
        const h = line.match(/^\s*◆\s*([^(\n]+?)\s*(?:\(|$)/);
        if (h) { name = h[1].trim(); return true; }
        if (name && norm(name) !== norm(player) && !isPresent(name) && (label.test(line) || others.test(line))) { if (!removed.includes(name)) removed.push(name); return false; }
        return true;
    });
    name = null;
    const kept = lines.map(line => {
        const h = line.match(/^\s*◆\s*([^(\n]+?)\s*(?:\(|$)/);
        if (h) { name = h[1].trim(); heading = line; return line; }
        const n = line.match(label);
        if (!n || !name || norm(name) === norm(player)) return line;
        const want = lookup(name, n[2].trim(), heading);
        // false: his card holds his list, so the line comes out
        if (want === false) { if (!removed.includes(name)) removed.push(name); return null; }
        if (!want || want === n[2].trim()) return line;
        filled.push(name);
        return n[1] + want;
    });
    const start = m.index + m[0].indexOf(m[1]);
    return { text: text.slice(0, start) + kept.filter(l => l !== null).join('\n') + text.slice(start + m[1].length), filled, removed };
}

/** The next to list of a row's own body (his form's, or the graduate one for a graduate standing). */
export function rowNextTo(row, cfg, player, standing) {
    return nextToOf(bodyOf(row, cfg || {}, standing), player);
}

// ---- Next to lists for people with no row ------------------------------------------------------
// Someone the dice never rolled (a character card's own character) has his size only in his state
// heading. His next to list is worked out from that size by the cast's own bodies, exactly as a row's
// would be, so the narrator never has to work one out by hand. The cock clause is left out: his card
// says what he has.

/** The form, weight and height in a state heading: { form, lb, inches }, or null without a form and weight. */
export function headingSize(heading) {
    const h = String(heading || '');
    const form = h.match(/\b(anthro|feral)\b/i)?.[1].toLowerCase();
    const lb = h.match(/(\d{1,3}(?:,\d{3})+|\d+)\s*lb\b/)?.[1];
    if (!form || !lb) return null;
    // His height: the measurement called tall, or else the first one in feet that isn't a width,
    // a length or the size of a hand, arm, tail, stride or step.
    let ht = h.match(/(\d+)\s*ft(?:\s*(\d+)\s*in)?\s*tall/);
    if (!ht) {
        for (const m of h.matchAll(/(\d+)\s*ft(?:\s*(\d+)\s*in)?(?![\w ]{0,3}(?:wide|long|across|deep|round))/g)) {
            if (/(?:hand|arm|tail|stride|step|reach|paw|head|leg)s?\s+(?:about\s+|around\s+)?$/i.test(h.slice(Math.max(0, m.index - 16), m.index))) continue;
            ht = m;
            break;
        }
    }
    return { form, lb: +lb.replace(/,/g, ''), inches: ht ? +ht[1] * 12 + +(ht[2] || 0) : null };
}

/**
 * The next to list for the size in a state heading, from a cast that takes requests, or null when the
 * cast can't make a body of exactly that size (an anthro's weight and height, a feral's weight and,
 * if the heading gives one, his height within 3 in).
 */
export function sizeNextTo(compiled, heading, name, player) {
    return sizeBody(compiled, heading, name, player)?.list ?? null;
}

/** The exact body for the size in a heading: { size, list } (size is the body's own size part), or null. */
export function sizeBody(compiled, heading, name, player) {
    const size = headingSize(heading);
    if (!size || !compiled?.takesRequests || typeof compiled.render !== 'function') return null;
    if (size.form === 'anthro' && size.inches == null) return null;
    const lb = size.lb.toLocaleString('en-US');
    const ftin = i => `${Math.floor(i / 12)} ft${i % 12 ? ` ${i % 12} in` : ''}`;
    const text = size.form === 'anthro' ? `anthro; ${ftin(size.inches)} tall; ${lb} lb` : `feral; ${lb} lb`;
    let out;
    try {
        out = compiled.render(seededRandom(`${name}|${size.lb}|${size.inches}`), { player },
            { message: `${name}: ${text}`, encounterPool: 'full', requested: [{ who: name, text }] });
    } catch {
        return null;
    }
    const first = `${compiled.requestLabel || 'Requested'} 1`;
    const line = String(out || '').split('\n').find(l => l.startsWith(first) && /[\s(:]/.test(l.charAt(first.length)));
    const row = line && !/MISMATCH/.test(line) ? parseRows(line)[0] : null;
    const body = row?.fields.get(size.form === 'anthro' ? 'Anthro' : 'Feral');
    const got = body && headingSize(`${size.form} ${body.split(';')[0]}`);
    if (!got || got.lb !== size.lb) return null;
    if (size.inches != null && (got.inches == null || Math.abs(got.inches - size.inches) > (size.form === 'anthro' ? 0 : 3))) return null;
    const list = nextToOf(body, player);
    return list ? { size: body.split(';')[0].trim(), list: list.replace(/[,;]\s*cock [^,;]*/g, '') } : null;
}

// ---- A character card's own character in the dice ------------------------------------------------
// A card's character has no dice row, so from the first reply he would otherwise have only a list
// the narrator works out by hand. His card's Weight and Height (or "weighs N lb"), and anthro or
// feral from its Species line, give him the same exact body a heading would, and the dice carry
// his next to list from the first reply on.

/** The form, weight, height and name a character card gives its own character, or null. */
export function cardSize(text, fallbackName) {
    const t = String(text || '');
    const w = t.match(/\bWeight\s*:\s*(?:about\s+|around\s+|over\s+)?([\d,]+)\s*(?:lb|lbs|pounds)\b/i)
        || t.match(/\bweighs?\s+(?:about\s+|around\s+|over\s+)?([\d,]+)\s*(?:lb|lbs|pounds)\b/i);
    const h = t.match(/\bHeight\s*:\s*(?:about\s+|around\s+)?(\d+)\s*(?:ft|feet|foot|['’′])\s*(?:(\d+)\s*(?:in|inches|["”″])?)?/i);
    const sp = t.match(/\bSpecies\s*:\s*([^\n\r]+)/i)?.[1] || t;
    const form = /\bferal\b/i.test(sp) ? 'feral' : /\banthro/i.test(sp) ? 'anthro' : null;
    const name = t.match(/^\s*Name\s*:\s*(.+?)\s*$/im)?.[1] || fallbackName || '';
    if (!w || !form || !name) return null;
    return { form, lb: +w[1].replace(/,/g, ''), inches: h ? +h[1] * 12 + +(h[2] || 0) : null, name };
}

/** The dice line for a card's own character: his exact body's size and next to list, or ''. */
export function cardLine(compiled, size, player) {
    if (!size) return '';
    const ftin = i => `${Math.floor(i / 12)} ft${i % 12 ? ` ${i % 12} in` : ''}`;
    const heading = `◆ ${size.name} (${size.form}; ${size.lb.toLocaleString('en-US')} lb${size.inches ? `, ${ftin(size.inches)} tall` : ''})`;
    const b = sizeBody(compiled, heading, size.name, player);
    return b ? `Card character ${size.name} (the character card's own ${size.form}, no dice row; his card's size): ${b.size}; next to ${player}: ${b.list}` : '';
}


// ---- Size lines for the people in the scene ----------------------------------------------------
// With scene sizes on, nobody's comparisons ride on cards, rows or state entries: each reply's dice
// carry one line for each person on the last state block's Present line, worked out from his row or
// the size in his heading, and nothing for anyone else.

/** Who the Present line names, and each person's ◆ heading: [{ name, heading }] for the present ones. */
export function presentPeople(stateText, player) {
    const st = String(stateText || '');
    const present = st.match(/^\s*Present\s*:(.*)$/im)?.[1] ?? '';
    const out = [];
    for (const line of st.split('\n')) {
        const h = line.match(/^\s*◆\s*([^(\n]+?)\s*(?:\(|$)/);
        if (!h) continue;
        const name = h[1].trim();
        if (norm(name) === norm(player)) continue;
        const here = [name, name.split(/\s+/)[0]].some(w => w.length > 1 && new RegExp(`(?<![\\w'’-])${escapeRe(w)}(?![\\w'’-])`, 'i').test(present));
        if (here && !out.some(p => norm(p.name) === norm(name))) out.push({ name, heading: line.trim() });
    }
    return out;
}

/** The scene's size block: a line per present person whose list lookup(name, heading) finds, or ''. */
export function sceneSizeBlock(stateText, player, lookup) {
    const lines = [];
    for (const { name, heading } of presentPeople(stateText, player)) {
        const list = lookup(name, heading);
        if (list) lines.push(`- ${name}: ${list}`);
    }
    return lines.length ? `[SIZES IN THIS SCENE: each person present, next to ${player}; worked out by the dice, not written in cards or the state block]\n${lines.join('\n')}` : '';
}

/** The text without its full cards (an <npc> block with a Name line); short cards stay. */
export function stripCards(text) {
    return String(text || '').replace(CARD, (whole, body) => cardLines(body).some(w => norm(w.label) === 'name') ? '' : whole).replace(/\n{3,}/g, '\n\n');
}

/** Every full card in a text with a Name line: [{ name, body }], body without its <npc> tags. */
export function cardTexts(text) {
    const out = [];
    for (const [, body] of String(text || '').matchAll(CARD)) {
        const name = cardLines(body).find(w => norm(w.label) === 'name')?.value?.trim();
        if (name) out.push({ name, body: body.trim() });
    }
    return out;
}

// ---- The dice as they go out ---------------------------------------------------------------------
// SillyTavern's newer macro engine fills in {{user}} inside a macro's own text, so the dice that reach
// the prompt say the player's name where a cast wrote {{user}}. The roll is filled in the same way
// before it is handed out and recorded, so the roller finds its own dice in the prompt on either engine.

/** The text with every {{user}} replaced by the player's name. */
export function withPlayerName(text, player) {
    return String(text || '').replace(/\{\{user\}\}/gi, () => String(player));
}

/** The latest of the rolls (oldest first) that the prompt text holds, whitespace and {{user}} aside, or undefined. */
export function rollInPrompt(promptText, rolls, player) {
    const squash = s => String(s).replace(/\s+/g, ' ').trim();
    const text = String(promptText || '');
    const squashed = squash(withPlayerName(text, player));
    for (const r of [...(rolls || [])].reverse()) {
        if (!r || !r.trim()) continue;
        if (text.includes(r) || squashed.includes(squash(withPlayerName(r, player)))) return r;
    }
    return undefined;
}
