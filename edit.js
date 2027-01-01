// Cards that already exist (1.39.0): changing what one says, and rolling someone again in his place.
// The AI reads the player's message into plain steps ("add interests: chess"); what a card's lists and
// short lines say is changed here, word for word, and only prose (looks, history) goes back to the model.

import { cardLines, cardTexts, headingSize } from './card.js';

const norm = s => String(s ?? '').toLowerCase().replace(/[\s_]+/g, ' ').trim();
const escapeRe = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const word = (s, flags = 'iu') => new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(s)}(?![\\p{L}\\p{N}])`, flags);
const first = name => String(name).split(/\s+/)[0];

// ---- Who is meant ----------------------------------------------------------------------------------

/** The one of these names a reference means: his full name, or a first name only one of them has. */
export function whoIs(ref, names) {
    const r = norm(String(ref).replace(/['’]s\b.*$/, ''));
    if (!r) return null;
    const full = names.filter(n => norm(n) === r);
    if (full.length) return full[0];
    const by = names.filter(n => norm(first(n)) === norm(first(r)) && (r.split(' ').length === 1 || !n.includes(' ')));
    return by.length === 1 ? by[0] : null;
}

const EDITS = /\b(?:add|give|remove|take|drop|delete|change|set|make|update|replace|swap|switch|different|another|instead|edit|fix|redo|new|more|should(?:n['’]?t)?|shouldn|missing|forgot|wrong|kinks?|interests?|hobb(?:y|ies)|traits?|species|breed|major|details?)\b/i;

/** Whether a message may be about cards that exist: about cards or rerolls at all, or something to change about one of these names. */
export function talksOfCards(message, names) {
    const m = String(message ?? '');
    if (!names.length) return false;
    if (/\bcards?\b|\bre-?\s?roll\w*|\bout[- ]of[- ]character\b|\bOOC\b/i.test(m)) return true;
    return !/[*"“”]/.test(m) && EDITS.test(m) && names.some(n => first(n).length > 1 && word(first(n)).test(m));
}

/** One line on a carded man for the reader: what he is, and what he was asked for as. */
export function cardGist(name, body, asked) {
    const at = l => cardLines(body).find(w => norm(w.label) === norm(l))?.value;
    const now = [at('Body')?.split(';')[0], ...['Standing', 'Field', 'Occupation'].map(l => at(l) && `${l.toLowerCase()}: ${at(l)}`)].filter(Boolean).join('; ');
    return `- ${name} (${now || 'no details'})${asked ? `, asked for as: ${asked}` : ''}`;
}

/**
 * The cards of a chat as they stand after its first `upTo` messages, from the messages alone:
 * { cards: Map(name -> body), gone: Map(who was rerolled -> who took his place), dropped: names carded only
 * in swipes that were left }. A message's own record (extra.castgen.replaced) says who took whose place.
 */
export function cardsNow(messages, upTo = messages.length) {
    const cards = new Map(), gone = new Map(), other = new Set();
    // Whoever only a reply being written anew had is nobody yet.
    for (const m of messages.slice(upTo)) if (m && !m.is_user) for (const s of [m.mes, ...(m.swipes || [])]) if (/<npc>/i.test(String(s))) for (const { name } of cardTexts(s)) other.add(name);
    for (const m of messages.slice(0, upTo)) {
        if (!m || m.is_user) continue;
        const mes = String(m.mes ?? '');
        for (const [from, to] of Object.entries(m.extra?.castgen?.replaced ?? {})) {
            cards.delete(from);
            gone.delete(to);
            gone.set(from, to);
            for (const [name, body] of cards) cards.set(name, renamed(body, from, to, [...cards.keys()]));
        }
        if (/<npc>/i.test(mes)) for (const { name, body } of cardTexts(mes)) { cards.set(name, body); gone.delete(name); }
        if (m.swipes?.length > 1) for (const s of m.swipes) if (s !== mes && /<npc>/i.test(s)) for (const { name } of cardTexts(s)) other.add(name);
    }
    return { cards, gone, dropped: [...other].filter(n => !cards.has(n) && !gone.has(n)) };
}

// ---- What the reader wrote -------------------------------------------------------------------------

const LINE = /^[\s*_•–-]*(CHANGE|REROLL)\b[*_]*\s*(?:\[([^\]]{1,80})\]|([^:[\]\n]{1,80}?))\s*[*_]*\s*(?::\s*(.*?))?\s*$/i;
export const isCardLine = line => LINE.test(line) && !/^[\s*_•–-]*\[/.test(line);
const VERB = { add: 'add', give: 'add', include: 'add', remove: 'remove', drop: 'remove', delete: 'remove', 'take out': 'remove', set: 'set', change: 'set', replace: 'set', make: 'set', reroll: 'reroll', 're-roll': 'reroll' };
const STEP = new RegExp(`^(${Object.keys(VERB).join('|')})\\s+([^:]{1,40}?)\\s*(?::\\s*(.*))?$`, 'i');
const BESIDES = /\s*[,(]?\s*\b(?:in addition to|on top of|besides|alongside|along with|as well as|together with|plus)\s+(?:(?:his|the|their|those|what|whatever)\s+)?(?:(?:existing|current|other|old|rolled)\b[^;:,()]*|(?:he|they)\s+already\s+ha(?:s|ve))\)?/gi;

/** "add interests: chess; set age: 27" as steps: [{ verb, label, words }]. verb is null where the line gave none. */
export function readSteps(text) {
    const out = [];
    for (const raw of String(text ?? '').split(/\s*[;\n]+\s*/)) {
        const d = raw.replace(/^\*+|\*+$/g, '').trim();
        if (!d || /^(?:none|nothing|no changes?|as (?:it is|is))\.?$/i.test(d)) continue;
        const m = d.match(STEP);
        const bare = m ? null : d.match(/^([^:]{1,40}?)\s*:\s*(.+)$/);
        const step = m ? { verb: VERB[m[1].toLowerCase()], label: m[2].trim(), words: (m[3] ?? '').trim() }
            : bare ? { verb: null, label: bare[1].trim(), words: bare[2].trim() } : { verb: 'set', label: '', words: d };
        step.words = step.words.replace(BESIDES, '').replace(/\.$/, '').trim();
        if (step.label && /^(?:re-?\s?roll(?:ed)?|roll(?:ed)? (?:it |them )?again)$/i.test(step.words)) { step.verb = 'reroll'; step.words = ''; }
        if (step.verb === 'reroll' || step.words || step.verb === null) out.push(step);
    }
    return out;
}

/**
 * The reader's lines about cards that exist: { changes: [{ name, steps }], rerolls: [{ name, text }] },
 * with anyone whose name is no card's in `unknown`.
 */
export function saidCards(answer, names) {
    const out = { changes: [], rerolls: [], unknown: [] };
    for (const line of String(answer ?? '').replace(/<(think|thinking|reasoning)>[\s\S]*?<\/\1>/gi, '').split(/\r?\n/)) {
        const m = isCardLine(line) && line.match(LINE);
        if (!m) continue;
        const ref = (m[2] ?? m[3]).trim(), name = whoIs(ref, names), rest = (m[4] ?? '').trim();
        if (!name) { out.unknown.push(ref); continue; }
        if (/^reroll$/i.test(m[1])) { if (!out.rerolls.some(r => r.name === name)) out.rerolls.push({ name, text: rest }); continue; }
        const had = out.changes.find(c => c.name === name);
        if (had) had.steps.push(...readSteps(rest));
        else out.changes.push({ name, steps: readSteps(rest) });
    }
    out.changes = out.changes.filter(c => !out.rerolls.some(r => r.name === c.name));
    return out;
}

const REDO = /\bre-?\s?(?:roll|do|make)\w*/i;

/** Whom a message's own words have rerolled: the names right after "reroll", not those a later clause is about. */
export function rerolledIn(message, names) {
    const m = String(message ?? ''), out = [];
    for (const at of m.matchAll(new RegExp(REDO.source, 'gi'))) {
        const rest = m.slice(at.index + at[0].length).split(/[.?!;\n]/)[0];
        const said = names.map(name => ({ name, ...((x) => x && { i: x.index, end: x.index + x[0].length })(new RegExp(`(?<![\\p{L}\\p{N}])(?:${escapeRe(name)}|${escapeRe(first(name))})(?![\\p{L}\\p{N}])`, 'iu').exec(rest)) })).filter(x => x.i !== undefined).sort((x, y) => x.i - y.i);
        let end = null;
        for (const x of said) {
            // "his interests" of a man is one line of his card, and a second name counts only when it is listed with the first.
            if (/^['’]s?\s+(?!(?:whole\s+|entire\s+)?(?:character\s+)?(?:card|character|place|spot|slot)\b)/i.test(rest.slice(x.end))) break;
            if (end === null ? /\b(?:and|then|so that|but)\b/i.test(rest.slice(0, x.i)) : !/^\s*(?:,|&|and|,\s*and)\s*$/i.test(rest.slice(end, x.i))) break;
            if (!out.includes(x.name)) out.push(x.name);
            end = x.end;
        }
    }
    return out;
}

/**
 * New-character lines that are really about someone with a card ("[Farshid]", "[Giga reroll]", "named
 * Farshid Heidari"): split off as rerolls when the message asks for one, else as changes to his card.
 */
export function knownAmong(people, names, message) {
    const out = { people: [], changes: [], rerolls: [] };
    const redone = rerolledIn(message, names);
    for (const p of people) {
        const label = String(p.who ?? '').replace(/\b(?:re-?\s?roll(?:ed)?|again|redone|updated?|new|card|of|for|the)\b|[()#:,]/gi, ' ').replace(/\s+/g, ' ').trim();
        const named = /(?:^|;)\s*(?:named|name\s*:)\s+([^;]+)/i.exec(p.text ?? '')?.[1]?.trim();
        const own = /['’]s\b/.test(p.who ?? '') ? null : whoIs(label, names) || (named && whoIs(named, names));
        if (!own || /\b(?:another|different|second)\b[^.?!\n]{0,30}/i.test(p.who ?? '')) { out.people.push(p); continue; }
        const text = String(p.text ?? '').split(/\s*;\s*/).filter(d => !/^(?:named|name\s*:)/i.test(d)).join('; ');
        // Of a stray line only what names a list or a line of his card is a change; the rest describes him.
        const whole = !text || /(?:^|;)\s*(?:species\b|not\s*:|anthro\b|feral\b|freshman\b|sophomore\b|junior\b|senior\b|student\b|faculty\b)/i.test(text);
        if (/\bre-?\s?roll/i.test(p.who ?? '') || (redone.length ? redone.includes(own) : REDO.test(message) && whole)) out.rerolls.push({ name: own, text });
        else out.changes.push({ name: own, steps: readSteps(text).filter(s => s.label && /kink|fetish|interest|hobb|temperament|personality|motivation|dom/i.test(s.label)) });
    }
    return out;
}

/** What a reroll has to have: the reader's details, without the old man's name unless the message keeps it. */
export function rerollText(text, name, asked, message) {
    const keeps = /\b(?:keep\w*|same)\b[^.?!\n]{0,40}\bnames?\b/i.test(message);
    const own = String(text ?? '').split(/\s*;\s*/).filter(d => d && (keeps || !/^(?:named\b|name\s*:)/i.test(d)));
    if (!own.length && asked) return asked;
    if (keeps && !own.some(d => /^(?:named\b|name\s*:)/i.test(d))) own.push(`named ${name}`);
    return own.map(d => d.replace(/^name\s*:\s*/i, 'named ')).join('; ');
}

// ---- A card's lines --------------------------------------------------------------------------------

const ALSO = [[/^(?:favou?rite )?(?:kinks?|fetish(?:es)?)$/, 'favorite kinks'], [/^(?:interests?|hobb(?:y|ies))$/, 'interests'], [/^(?:temperaments?|personality(?: traits?)?)$/, 'temperament'],
    [/^(?:motivations?|goals?|wants?)$/, 'motivation'], [/^(?:dom(?:inan(?:t|ce)|ination)?(?: styles?)?)$/, 'dominant style'], [/^(?:major|degree|program|studies|department)$/, 'field'], [/^(?:year|rank|class)$/, 'standing'],
    [/^(?:job|work|profession)$/, 'occupation'], [/^(?:voice|speech|accent|way of (?:talking|speaking))$/, 'speech'], [/^(?:backstory|background|past|biography|bio)$/, 'history'], [/^(?:coat|fur|pelt|scales|hide|markings?|(?:(?:coat|fur|scale) )?colou?r(?:s|ing|ation)?)$/, 'coloring'], [/^(?:looks?|coat|fur|pelt|scales|hide|markings?|(?:(?:coat|fur|scale) )?colou?r(?:s|ing|ation)?|appearance)$/, 'appearance'],
    [/^(?:relationship|role|status)$/, 'current status'], [/^(?:sexuality|sexual orientation)$/, 'orientation'], [/^(?:mannerisms?|manner)$/, 'body manner'], [/^(?:breed traits?|nature)$/, 'breed nature'],
    [/^(?:body|size|weight|height|width|build)$/, 'body'], [/^(?:species|breed|kind|animal|form)$/, 'species'], [/^wiping(?: level)?$/, 'wiping']];

/** The card line a step's label means: one of the cast's own labels, 'Species', or '' when it is none. */
export function lineFor(label, cfg) {
    const l = norm(label).replace(/^(?:his|the)\s+/, '').replace(/\s+(?:line|list)$/, '');
    const own = x => (cfg?.lines || []).find(([a, , more]) => [a, ...(more || [])].some(y => norm(y) === x))?.[0];
    if (own(l)) return own(l);
    // Where the cast keeps no line of its own for his colors, they are part of his looks.
    const meant = ALSO.filter(([re]) => re.test(l)).map(([, x]) => x);
    return meant.includes('species') ? 'Species' : meant.map(own).find(Boolean) || '';
}

const NATURE = /^(?:all\s+)?\d+\s+(?:very\s+strong\s+)?traits?\s*\(([^()]*)\)$/i;

/** A list line taken apart: { items, tail, join, nature }. known: the pool's own words, which may hold a comma or an "and". */
export function takeApart(value, known = [], join) {
    const v = String(value ?? '').trim();
    const nature = v.match(NATURE);
    const tail = nature ? '' : v.match(/\s*\([^()]*\)\s*$/)?.[0] ?? '';
    let rest = nature ? nature[1] : v.slice(0, v.length - tail.length);
    const pool = [...known].sort((a, b) => b.length - a.length);
    const items = [];
    let and = false;
    while ((rest = rest.trimStart())) {
        const own = pool.find(k => rest.toLowerCase().startsWith(k.toLowerCase()) && !/^[\p{L}\p{N}]/u.test(rest.slice(k.length)));
        const from = own ? own.length : 0;
        const sep = /\s*,\s*(?:and\s+)?|\s+and\s+/g;
        sep.lastIndex = from;
        const s = sep.exec(rest);
        items.push(rest.slice(0, s ? s.index : undefined).trim());
        if (!s) break;
        if (/\band\b/.test(s[0])) and = true;
        rest = rest.slice(s.index + s[0].length);
    }
    return { items: items.filter(Boolean), tail, join: items.length > 1 ? (and ? 'and' : ', ') : join || 'and', nature: Boolean(nature) };
}

export function putTogether({ items, tail, join, nature }) {
    if (nature) return `${items.length} trait${items.length === 1 ? '' : 's'} (${items.join(', ')})`;
    const line = join === 'and' && items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items.at(-1)}` : items.join(join === 'and' ? ', ' : join);
    return line + tail;
}

const LISTS = new Set(['favorite kinks', 'interests', 'temperament', 'dominant style', 'motivation', 'breed nature']);
const ONE = new Set(['name', 'sex', 'standing', 'age', 'field', 'occupation', 'orientation', 'confidence', 'wiping']);
const FACTS = new Set(['name', 'standing', 'age', 'field', 'occupation']);
const PROSE = ['Current status', 'Appearance', 'History'];
const GRAD = /master|doctoral|graduate|professor|lecturer|instructor|dean|chair|director|scientist|faculty/i;
const cap = s => s.replace(/^\p{Ll}/u, c => c.toUpperCase());

/** What a card says of a man in the words the dice are asked in, without the lines named in `but`. */
export function factsOf(body, but = []) {
    const lines = cardLines(body), at = l => lines.find(w => norm(w.label) === norm(l))?.value ?? '';
    const skip = new Set(but.map(norm));
    const [, form, kind] = at('Body').split(';')[0].trim().match(/^(anthro|feral)\s+(.+)$/i) || [];
    return [!skip.has('species') && kind && `species: ${kind}`, form?.toLowerCase(), !skip.has('standing') && at('Standing'),
        !skip.has('age') && at('Age') && `age: ${at('Age')}`, !skip.has('field') && at('Field') && `field: ${at('Field')}`, !skip.has('occupation') && at('Occupation') && `occupation: ${at('Occupation')}`].filter(Boolean);
}

const inches = s => { const m = String(s).match(/(\d+(?:\.\d+)?)\s*(?:ft|feet|foot|')\s*(?:(\d+(?:\.\d+)?)\s*(?:in|inch(?:es)?|")?)?/i); return m ? Number(m[1]) * 12 + Number(m[2] || 0) : null; };
const pounds = s => { const m = String(s).match(/(\d[\d,]*(?:\.\d+)?)\s*(k\b|tons?\b)?\s*(?:lbs?|pounds)?/i); return m ? Number(m[1].replace(/,/g, '')) * (/^k/i.test(m[2] || '') ? 1000 : /^t/i.test(m[2] || '') ? 2000 : 1) : null; };
const feet = n => { const i = Math.round(n); return `${Math.floor(i / 12)} ft${i % 12 ? ` ${i % 12} in` : ''}`; };

/** A body line at another weight and the same height: the weight goes into his width (and a feral's length and height not at all). */
export function atWeight(value, lb) {
    const old = headingSize(value)?.lb;
    if (!old || !lb) return null;
    const by = Math.sqrt(lb / old);
    return String(value).replace(/[\d,]+(?:\.\d+)?\s*lb/, `${Math.round(lb).toLocaleString('en-US')} lb`)
        .replace(/(\d+ ft(?: \d+ in)?)( wide)/, (_, w, rest) => feet(inches(w) * by) + rest);
}

/**
 * The steps the dice and plain text can do, done. dice is the cast's side: { tags(label) -> { items, resolve(words) }
 * or null, row(details) -> a row rolled for someone with these details, line(row, label) -> what that row puts
 * on the card's line, scale(size) -> the Scale codes of a size }. Returns { body, done: [what was done, in words],
 * left: [{ verb, label, words, was }] for the model to write, lines: Map(label -> value) of what changed here, name }.
 */
export function changeCard(body, steps, cfg, dice) {
    const lines = cardLines(body);
    const at = label => lines.find(w => norm(w.label) === norm(label));
    const text = () => lines.map(w => w.label ? `${w.label}: ${w.value}` : w.value).join('\n');
    const done = [], left = [], changed = new Map();
    let name = null;
    const put = (label, value) => {
        const line = at(label);
        if (line) line.value = value;
        else {
            // A line the card lacks goes in where the cast's own order has it.
            const order = (cfg.lines || []).map(([l]) => norm(l)), me = order.indexOf(norm(label));
            const next = lines.findIndex(w => order.indexOf(norm(w.label)) > me);
            lines.splice(next < 0 ? lines.length : next, 0, { label, value });
        }
        changed.set(label, value);
    };
    const agree = (label, was) => { if (!left.some(l => l.verb === 'agree' && l.label === label)) left.push({ verb: 'agree', label, words: at(label)?.value ?? '', was }); };
    // The dice's own line for a man with these details, told apart from what the card says now.
    const rolled = (label, details, ok = () => true) => {
        for (let i = 0; i < 40; i++) {
            const row = dice.row(details), v = row && dice.line(row, label);
            if (v && ok(v)) return { row, v };
        }
        return null;
    };
    const colors = value => {
        if (value) put('Coloring', value);
        else if (at('Coloring')) { lines.splice(lines.indexOf(at('Coloring')), 1); changed.set('Coloring', ''); }
    };
    const newBody = (details, ok) => {
        const was = at('Body')?.value ?? '', r = rolled('Body', details, ok);
        if (!r) return false;
        put('Body', r.v);
        const kind = v => norm(v.split(';')[0]);
        const nature = kind(was) !== kind(r.v) && dice.line(r.row, 'Breed nature');
        if (nature) put('Breed nature', nature);
        const breed = v => kind(v).replace(/^(?:anthro|feral) | (?:hellhound|cosmic cat)$/g, '');
        if (breed(was) !== breed(r.v)) colors(dice.line(r.row, 'Coloring'));
        agree('Body', was);
        return true;
    };
    for (const said of steps) {
        const s = { ...said };
        // "Make him a fire hellhound", "make him heavier": the line is in the words.
        if (/^(?:him|he|it|card|)$/i.test(s.label.trim())) s.label = s.words.match(/\b(?:hellhound|cosmic cat)\b/i)?.[0] ?? (/\d\s*(?:lbs?|pounds|ft|feet)\b|\b(?:heavier|lighter|fatter|thinner|bigger|smaller|taller|shorter)\b/i.test(s.words) ? 'Body' : s.label);
        const label = lineFor(s.label, cfg);
        const says = `${label || s.label}${s.words ? `: ${s.words}` : ''}`;
        const known = label === 'Species' || (cfg.lines || []).some(([l]) => l === label);
        const give = () => left.push({ ...s, verb: s.verb ?? 'set', label: label || s.label });
        const was = at(label)?.value ?? '';
        if (!known || PROSE.includes(label)) { give(); continue; }
        if (label === 'Species') {
            const kind = s.words.replace(/^(?:an?|the)\s+/i, ''), form = kind.match(/\b(anthro|feral)\b/i)?.[1];
            const rest = kind.replace(/\b(?:anthro|feral)\b\s*/i, '').trim();
            const facts = factsOf(text(), rest || s.verb === 'reroll' ? ['species'] : []).filter(f => !(form && /^(?:anthro|feral)$/.test(f)));
            const old = norm(at('Body')?.value.split(';')[0]);
            // Another breed of a dog is a dog.
            const groups = !rest && /breed/i.test(s.label) ? dice.groups?.(old.replace(/^(?:anthro|feral) /, '')) ?? [] : [];
            if (groups.length) facts.push(`species: ${groups.includes('dog') ? 'dog' : groups[0]}`);
            if (newBody([...facts, form, rest && `species: ${rest}`].filter(Boolean), v => s.verb !== 'reroll' || norm(v.split(';')[0]) !== old)) done.push(`${s.verb ?? 'set'} ${says}`);
            else give();
            continue;
        }
        if (label === 'Body') {
            const now = headingSize(was), facts = factsOf(text(), []), w = s.words;
            const lb = /\d\s*(?:k\b|tons?\b|lbs?\b|pounds\b)/i.test(w) || /weight/i.test(s.label) ? pounds(w.replace(/\d+\s*(?:ft|feet|foot|')[^,;]*/gi, '')) : null, tall = inches(w);
            const more = /\b(?:heavier|fatter|bigger|larger|thicker|rounder)\b/i.test(w), less = /\b(?:lighter|thinner|slimmer|smaller|skinnier|leaner)\b/i.test(w);
            const up = /\btaller\b/i.test(w), down = /\bshorter\b/i.test(w);
            const fits = v => { const z = headingSize(v); return z && now && (!more || z.lb > now.lb) && (!less || z.lb < now.lb) && (!up || z.inches > now.inches) && (!down || z.inches < now.inches); };
            let ok = false;
            if (s.verb === 'reroll') ok = newBody(facts, v => v !== was);
            else if (lb && !tall && now) { put('Body', withScale(atWeight(was, lb), was, dice.scale)); agree('Body', was); ok = true; }
            else if (more || less || up || down) {
                ok = newBody(facts, fits);
                if (!ok && now && (more || less)) { put('Body', withScale(atWeight(was, now.lb * (more ? 1.25 : 0.8)), was, dice.scale)); agree('Body', was); ok = true; }
            } else if (w) ok = newBody([...facts, w]);
            if (ok) done.push(`${s.verb ?? 'set'} ${says}`); else give();
            continue;
        }
        if (/^(?:hellhound|cosmic cat)$/i.test(label)) {
            const kind = `${s.words} ${label}`.replace(/\b(hellhound|cosmic cat)\b.*\b\1\b/i, '$1');
            const facts = factsOf(text());
            const r = s.verb !== 'remove' && rolled(label, [...facts, kind], v => v !== was);
            if (!r) { give(); continue; }
            const size = at('Body')?.value.split(';').slice(1).join(';'), mark = dice.line(r.row, 'Body').split(';')[0];
            if (size) put('Body', `${mark};${size}`);
            put(label, r.v);
            // A hellhound who is one color all over has no coloring of his breed's left.
            if (!dice.line(r.row, 'Coloring')) colors('');
            agree(label, was);
            done.push(`${s.verb ?? 'set'} ${says}`);
            continue;
        }
        const verb = s.verb ?? (LISTS.has(norm(label)) ? 'add' : 'set');
        if (verb === 'reroll') {
            const r = rolled(label, factsOf(text(), [label]), v => v !== was);
            if (!r) { give(); continue; }
            put(label, r.v);
        } else if (LISTS.has(norm(label))) {
            const tags = dice.tags(label) ?? { items: [], resolve: () => [] };
            const line = takeApart(was, tags.items, /motivation|breed/i.test(label) ? ', ' : 'and');
            if (!was && /^breed/i.test(label)) line.nature = true;
            const words = takeApart(s.words, tags.items).items.flatMap(w => { const r = tags.resolve(w); return r.length ? r : [w]; });
            const same = (item, w) => norm(item) === norm(w) || norm(item).startsWith(norm(w) + ' at ') || norm(w).startsWith(norm(item) + ' at ');
            // An item the way a row prints it ("hyper scat at 45 times their weight a day").
            const phrase = w => (tags.items.some(i => norm(i) === norm(w)) && takeApart(rolled(label, [...factsOf(text()), `${label.toLowerCase()}: ${w}`])?.v ?? '', tags.items).items.find(i => same(i, w))) || w;
            if (verb === 'remove') line.items = line.items.filter(i => !words.some(w => same(i, w)));
            else {
                if (verb === 'set') line.items = line.items.filter(i => words.some(w => same(i, w)));
                // "Hyper X" takes the place of plain X.
                for (const w of words) if (!line.items.some(i => same(i, w) || norm(i).startsWith('hyper ' + norm(w)))) line.items = [...line.items.filter(i => norm(w) !== 'hyper ' + norm(i)), phrase(w)];
            }
            if (!line.items.length) { const i = lines.indexOf(at(label)); if (i >= 0) lines.splice(i, 1); changed.set(label, ''); }
            else {
                if (!line.tail && !line.nature) line.tail = takeApart(rolled(label, factsOf(text()))?.v ?? '', tags.items).tail;
                put(label, putTogether(line));
            }
        } else if (norm(label) === 'name') {
            name = s.words;
            put(label, name);
        } else if (norm(label) === 'wiping' && /\d/.test(s.words)) {
            const r = rolled(label, [...factsOf(text()), `wiping level ${s.words.match(/\d/)[0]}`]);
            if (!r) { give(); continue; }
            put(label, r.v);
        } else if (verb === 'add' && was && !ONE.has(norm(label))) put(label, `${was}, ${s.words}`);
        else if (verb === 'remove') {
            const parts = was.split(/\s*,\s*/), keep = parts.filter(p => norm(p) !== norm(s.words));
            if (!keep.length || keep.length === parts.length) { give(); continue; }
            put(label, keep.join(', '));
        } else put(label, s.words);
        done.push(`${verb} ${says}`);
        // Out of undergraduate years, or back into them, his body is that standing's.
        if (norm(label) === 'standing' && GRAD.test(was) !== GRAD.test(at(label).value)) newBody(factsOf(text(), ['age']));
        if (label === 'Coloring') agree(label, was);
        // What his prose says of an age, a year or work has to go along, which only the model can write.
        if (FACTS.has(norm(label)) && norm(label) !== 'name' && was && PROSE.some(p => word(was).test(at(p)?.value ?? ''))) agree(label, was);
    }
    const nameWas = cardLines(body).find(w => norm(w.label) === 'name')?.value;
    if (name && nameWas) for (const p of PROSE) if (at(p)) at(p).value = renamed(at(p).value, nameWas, name);
    return { body: text(), done, left, lines: changed, name };
}

/** A card with the lines the model rewrote put in. Lines already changed here stand. scale(size) gives a body's codes. */
export function mergeLines(body, written, cfg, fixed = new Map(), scale, open = null) {
    const lines = cardLines(body);
    for (const w of written) {
        const label = lineFor(w.label, cfg);
        if (!label || label === 'Species' || !w.value || /^\[[^\]]*\]$/.test(w.value) || norm(label) === 'name') continue;
        if ([...fixed.keys()].some(l => norm(l) === norm(label)) || (open && !open.has(label))) continue;
        const line = lines.find(x => norm(x.label) === norm(label));
        if (!line) continue;
        line.value = norm(label) === 'body' ? withScale(w.value, line.value, scale) : w.value;
    }
    return lines.map(w => w.label ? `${w.label}: ${w.value}` : w.value).join('\n');
}

/** A body line with the Scale codes its numbers have. */
export function withScale(value, before, scale) {
    const size = headingSize(value);
    const plain = String(value).replace(/;?\s*Scale:.*$/i, '').replace(/[.;\s]+$/, '');
    const old = String(before).match(/;\s*Scale:\s*(\S+)/)?.[1];
    const code = size?.inches && scale?.(size);
    if (!code) return old ? `${plain}; Scale: ${old}` : plain;
    return `${plain}; Scale: ${code}${old?.match(/\+.*$/)?.[0] ?? ''}`;
}

// ---- Someone in his place --------------------------------------------------------------------------

/** A text with one man's name changed to another's: the whole name, and the first name where it is only his. */
export function renamed(text, from, to, others = []) {
    let out = String(text ?? '').replace(word(from, 'gu'), () => to);
    const f = first(from);
    if (f.length > 1 && f !== from && !others.some(n => n !== from && n !== to && norm(first(n)) === norm(f))) out = out.replace(word(f, 'gu'), () => first(to));
    return out;
}

/** Names changed in a state block or any text: [[from, to]], one after the other. */
export const renamedAll = (text, places, others = []) => places.reduce((t, [from, to]) => renamed(t, from, to, others), String(text ?? ''));

// ---- What goes out about it ------------------------------------------------------------------------

const ASKED = s => s.verb === 'agree' ? null : `${s.verb} ${s.label.toLowerCase()}${s.words ? `: ${s.words}` : ''}`;

/** The lines of a card its unfinished steps may rewrite. */
export function openFor(left) {
    const out = new Set(left.filter(s => s.verb !== 'agree' && s.label).map(s => s.label));
    for (const l of PROSE) out.add(l);
    return out;
}

/** The request for the lines only the model can write: { system, prompt }. changes: [{ name, body, left }]. */
export function changeRequest({ changes, message, player, form }) {
    const about = label => form?.lines?.find(l => norm(l.label) === norm(label))?.text;
    const system = [
        `You change character cards for a roleplay. Each card below is followed by what is different about him from now on. The dice have already put that into the card's own lines where they could; you write the lines that still say the old thing, or that ought to say the new one. Your whole reply is one block for each card, in their order, in exactly this form:`,
        `<npc>\nName: [his full name]\n[each line that has to change, whole, starting with its label as on the card]\n</npc>`,
        `A line you write keeps everything the change doesn't touch, word for word, and says the new thing as if it had always been so: a card tells what is true of him now.`,
        ...PROSE.map(l => about(l) && `What his ${l} line is: ${about(l)}`),
    ].filter(Boolean).join('\n\n');
    const prompt = [`[${String(player).toUpperCase()}'S MESSAGE]\n"""\n${String(message).trim()}\n"""`, ...changes.map(({ name, body, left }) => {
        const asked = left.map(ASKED).filter(Boolean), agree = left.filter(s => s.verb === 'agree');
        return `[CARD OF ${name.toUpperCase()}]\n${body}\n\n[WHAT IS DIFFERENT ABOUT ${name.toUpperCase()}]\n${[...asked.map(a => `- ${a}`), ...agree.map(s => `- ${s.label} is now "${s.words.replace(/;\s*Scale:.*$/, '')}"${s.was ? `; it was "${s.was.replace(/;\s*Scale:.*$/, '')}"` : ''}`)].join('\n')}`;
    }), `Write the lines that change for ${changes.map(c => c.name).join(' and ')}.`].join('\n\n');
    return { system, prompt };
}

/** The lines a reply gives for these people's cards: Map(name -> [{ label, value }]). */
export function linesFor(text, names) {
    const out = new Map();
    for (const block of String(text ?? '').split(/<npc>|<\/npc>/i)) {
        const lines = cardLines(block.replace(/<state>[\s\S]*$/i, ''));
        const at = lines.findIndex(w => norm(w.label) === 'name');
        const name = at >= 0 && whoIs(lines[at].value, names);
        if (name) out.set(name, lines.slice(at + 1).filter(w => w.label && w.value));
    }
    return out;
}

/** What a reply with a scene is told about the cards changed for it: a block for under the dice, or ''. */
export function changeNotes(plan, label) {
    const out = [];
    for (const c of plan.changes) {
        const now = [...c.lines].map(([l, v]) => v ? `${l}: ${v}` : `${l}: none`), asked = c.left.map(ASKED).filter(Boolean);
        if (now.length || asked.length) out.push(`- ${c.name}'s card now says this, and it has always been so: ${[...now, ...asked].join(' | ')}`);
    }
    plan.rerolls.forEach(r => out.push(`- ${label} ${r.n} is somebody else in the place that was ${r.name}'s. What the story gives that place is his (${r.status || 'who he is to everyone there'}), he has been there all along under his own name, and his card is written like any newcomer's.`));
    return out.length ? `[CARDS CHANGED FOR THIS REPLY]\nThe dice put the changed cards under the reply themselves.\n${out.join('\n')}` : '';
}

/** A kept row brought in line with a changed card, for replies that size him or card him from his row. */
export function rowLike(line, body, cfg) {
    let out = String(line ?? '');
    const lines = cardLines(body);
    const set = (field, value) => {
        const re = new RegExp(`((?:^|: | \\| )${escapeRe(field)}: )(.*?)(?= \\| [A-Z][^|:\\n]{0,60}: |$)`);
        if (re.test(out)) out = out.replace(re, (_, lead) => lead + value);
        else if (value) out += ` | ${field}: ${value}`;
    };
    for (const [label, template] of cfg?.lines || []) {
        const field = String(template ?? '').match(/^\{([^{}]+)\}$/)?.[1];
        if (field) { const v = lines.find(w => norm(w.label) === norm(label))?.value; if (v || out.includes(` | ${field}: `)) set(field, v ?? ''); }
    }
    const size = lines.find(w => norm(w.label) === 'body')?.value.match(/^([^;]+);\s*(.+)$/);
    if (size) {
        const form = (cfg.bodies || ['Anthro', 'Feral']).find(b => norm(size[1]).startsWith(norm(b)));
        if (form) {
            set('Default', size[1].trim());
            for (const f of [form, cfg.graduateBody?.field]) if (f && (f === form || out.includes(` | ${f}: `))) set(f, size[2]);
        }
    }
    return out;
}
