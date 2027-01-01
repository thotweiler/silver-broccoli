import { geometryContext, generationHistory } from './geometry.js';
// Cast Generator for SillyTavern.
// Each cast file becomes a macro, {{castdice-<id>}}, that rolls a fresh dice block every time
// SillyTavern fills in the prompt. Put the macro where the preset's old dice pool was.
import { compileCast, cryptoRandom, scaleCode, scaleRows } from './generator.js';
import { bodySize, everyoneScale, partsOf } from './scale.js';
import { readSystem, parseRead, saidShares, dealShares, readPrompt, saidCardsOnly, saidHere, offscreenPeople } from './read.js';
import { parseRows, expandCards, rowsNamed, rowFromLine, rowNextTo, cardNextTos, stateNextTos, fillNextTo, isWholeList, sizeNextTo, cardSize, cardLine, sceneSizeBlock, cardTexts, cardLines as linesOf, rowLine, presentPeople, withPlayerName, rollInPrompt } from './card.js';
import { replyInReasoning } from './rescue.js';
import { keepDropDowns } from './drops.js';
import { cardsNow, talksOfCards, cardGist, saidCards, knownAmong, rerollText, changeCard, changeNotes, changeRequest, linesFor, openFor, mergeLines, rowLike, renamedAll } from './edit.js';
import { asksForCards, onlyCards, outOfCharacter, sound, cardForm, cardRequest, storyFor, cardsIn, shortCard, diceOnly, stateBlock, tagState, carryState, withCards, historyText } from './bare.js';

const MODULE = 'castGenerator';
const BASE = new URL('.', import.meta.url);
const DEFAULTS = { enabled: true, disabled: [], imported: [], activeId: '', labels: [], hidden: [], locks: {}, aiRead: true, readProfile: '', cardBook: true };
let busy = true;

/** id -> { compiled, json, source: 'built-in' | 'imported', file?, path?, error? } */
const casts = new Map();
const builtins = new Map();
/** built-in casts the user removed from the list: id -> file */
const hiddenBuiltins = new Map();
const errors = [];
// SillyTavern fills in a prompt more than once per reply (token counts, dry runs), so every fill rolls.
// Keep the recent rolls and record whichever one actually went out with the request.
const recentRolls = new Map();
/** a roll's text -> the people it was asked for, with what the dice gave each: [{ who, text }] */
const rollPeople = new Map();
const lastSent = new Map();
const lastAttempt = new Map();
const promptStatus = new Map();
let promptEventCount = 0;
let generationType;
// The prompt event a generation started after, so a finished reply is matched with its own dice.
let generationEvent = 0;
function generationStarted(type, params, dryRun) {
    preRolls.clear();
    if (!dryRun) {
        generationType = type;
        generationEvent = promptEventCount;
        cardJob = null;
        cardPlan = null;
        stopped = false;
    }
    applyLock();
    registerAll();
}
function generationFinished() { generationType = undefined; }
// The cards this reply was asked for, once its prompt has gone out: { bare, rows, form, cfg, message }.
let cardJob = null;
let lastCardRequest = '';
let stopped = false;
function generationStopped() { stopped = true; }

const ctx = () => SillyTavern.getContext();

// ---- Requests read by the AI ----------------------------------------------------------------
// Before each reply, the AI reads the player's newest message for the new characters it asks for
// and writes one description per person; the dice then roll a Requested row for each of them,
// with what he said about that person fixed and everything else rolled. Talk about people already
// there ("you guys stink") asks for nobody, so it rolls nothing.
const READ_TIMEOUT = 180000;
/**
 * player message -> { people: [{who, text}], shares: [{count, who, text}], cardsOnly, known, here: names of people from
 * elsewhere it meets, changes: [{name, steps}] and rerolls: [{name, text}] for people with cards, carded, before }
 */
const readCache = new Map();
let readStatus = null;
let readingNow = false;

function sceneState(type) {
    const chat = generationHistory(ctx().chat, type);
    for (let i = chat.length - 1; i >= 0; i--) {
        const m = chat[i];
        if (m?.is_user || m?.is_system) continue;
        return String(m?.mes || '').match(/<state>\s*([\s\S]*?)<\/state>/i)?.[1] ?? '';
    }
    return '';
}

function withTimeout(promise, ms) {
    let timer;
    return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('no answer in time')), ms); })])
        .finally(() => clearTimeout(timer));
}

// People already in the story but out of the scene, as the last state block lists them.
function knownElsewhere(type) {
    const kinds = Object.fromEntries(Object.entries(keptRows()).map(([name, line]) => [name, rowFromLine(line)?.fields.get('Default') || '']));
    return offscreenPeople(sceneState(type), kinds);
}
function readAnswer(answer, known, message, about) {
    const names = [...about.people.keys()];
    const said = saidCards(answer, names), stray = knownAmong(parseRead(answer), names, message);
    for (const u of said.unknown) console.warn(`[Cast Generator] the reader named a card nobody has: ${u}`);
    const rerolls = [...said.rerolls, ...stray.rerolls.filter(r => !said.rerolls.some(x => x.name === r.name))];
    const changes = [...said.changes, ...stray.changes.filter(c => !said.changes.some(x => x.name === c.name))].filter(c => !rerolls.some(r => r.name === c.name));
    // Whoever takes a rerolled man's place is a new person like any other: what was asked of that place, and
    // nobody's name or breed among the people with cards, his own old one's included.
    const kindOf = body => cardBodyLine(body).split(';')[0].replace(/^(?:anthro|feral)\s+/i, '').trim();
    const taking = rerolls.map(r => {
        const text = rerollText(r.text, r.name, about.asked[r.name], message);
        const kinds = [...new Set([...about.people.values()].map(kindOf))].filter(k => k && !text.toLowerCase().includes(k.toLowerCase()));
        return { who: `in place of ${r.name}`, text, replaces: r.name,
            avoid: [...names.map(n => n.split(/\s+/)[0]), ...kinds] };
    });
    return { people: [...stray.people, ...taking], shares: saidShares(answer), cardsOnly: saidCardsOnly(answer), known, changes, rerolls, carded: about.carded, before: about.before,
        here: saidHere(answer, Object.keys(keptRows()).filter(n => known.toLowerCase().includes(n.toLowerCase()))) };
}
const cardBodyLine = body => linesOf(body).find(l => /^body$/i.test(l.label))?.value ?? '';

async function askToRead(message, type, cast, known, about) {
    const c = ctx();
    const player = c.name1 || 'the player';
    const system = readSystem(player, cast?.compiled.readDetails, known, cast?.compiled.kinks, about.carded);
    const prompt = readPrompt(message, player, sceneState(type).match(/^Present:[ \t]*(.*)$/im)?.[1]?.trim(), known, about.carded, about.before);
    const s = settings();
    const svc = c.ConnectionManagerRequestService;
    readingNow = true;
    try {
        if (s.readProfile && svc) {
            const res = await withTimeout(svc.sendRequest(s.readProfile, [{ role: 'system', content: system }, { role: 'user', content: prompt }], 4000,
                { stream: false, extractData: true, includePreset: false, includeInstruct: false }), READ_TIMEOUT);
            return readAnswer(typeof res === 'string' ? res : res?.content, known, message, about);
        }
        return readAnswer(await withTimeout(c.generateRaw({ systemPrompt: system, prompt, responseLength: 4000 }), READ_TIMEOUT), known, message, about);
    } finally {
        readingNow = false;
    }
}

// SillyTavern runs this before it builds the prompt, so the dice macro finds the reading ready.
async function readRequests(chat, contextSize, abort, type) {
    if (type === 'quiet') return;
    await cardsOutOfHistory(chat, type);
    bodiesNow = null;
    try { bodiesNow = { chat: ctx().chatMetadata, people: await cardedPeople(type) }; } catch (e) { console.error('[Cast Generator] reading the cards failed', e); }
    if (type === 'impersonate') return;
    const s = settings();
    const cast = casts.get(s.activeId);
    if (!s.enabled || !s.aiRead || !cast?.compiled.takesRequests || s.disabled.includes(s.activeId)) return;
    const message = lastPlayerMessage();
    // The same words in another chat, or with other people elsewhere, are read again.
    const known = knownElsewhere(type), read = readCache.get(message);
    if (!message.trim() || (read?.people && type === 'continue')) return;
    const about = await cardsMeant(message, type);
    if (read?.people && read.known === known && (read.carded ?? '') === about.carded && (read.before ?? '') === about.before) return planCards(message, read, about, cast);
    readCache.delete(message);
    readStatus = { state: 'reading' };
    drawStatus();
    try {
        const found = await askToRead(message, type, cast, known, about);
        const people = found.people;
        readCache.set(message, found);
        while (readCache.size > 40) readCache.delete(readCache.keys().next().value);
        readStatus = { state: 'done', people };
        planCards(message, found, about, cast);
    } catch (e) {
        const why = e?.cause?.message || e?.message || String(e);
        readStatus = { state: 'failed', why };
        console.error('[Cast Generator] reading requests failed', e);
        toastr.warning(`The AI couldn't read your message for new characters (${why}), so this reply has no Requested rows. Swipe or regenerate to try again.`, 'Cast Generator');
    }
    drawStatus();
}
globalThis.castgenReadRequests = readRequests;

// ---- Cards that exist -------------------------------------------------------------------------
// A message can ask for a card to say something else, or for somebody else in a man's place. The reader
// says which; the dice and plain text do it line by line before the reply is written, anew for each swipe,
// so the reply has only looks and histories left to write. Always worked out from the cards as they stood
// before this reply, so a swipe never changes a card twice.
/** { message, changes: [{ name, body, steps, done, left, lines, to }], rerolls: [{ name, status, n }] } for this reply, or null */
let cardPlan = null;

/** The chat as it stood before the reply being written. */
const cardsBefore = type => cardsNow(ctx().chat || [], generationHistory(ctx().chat || [], type).length);

/** Everyone with a card before this reply: Map(name -> body), the lorebook's own text first. */
async function cardedPeople(type) {
    const { cards, gone, dropped } = cardsBefore(type);
    const people = new Map(cards);
    const book = settings().cardBook ? await openBook(false) : null;
    if (book) {
        const stored = keptMeta('stored');
        for (const e of Object.values(book.data.entries || {})) {
            const name = cardEntryName(e);
            if (name && !gone.has(name) && !dropped.includes(name)) people.set(name, entryBody(e));
        }
        // An entry he deleted, of a man somebody else shares a first name with, is a card he got rid of.
        for (const name of [...people.keys()]) {
            if (stored[name] && !cardEntry(book.data, name) && [...people.keys()].some(n => n !== name && n.split(/\s+/)[0].toLowerCase() === name.split(/\s+/)[0].toLowerCase())) people.delete(name);
        }
    }
    return people;
}

/** What the reader is told of people with cards, when the message may be about them: { people, carded, before, asked }. */
async function cardsMeant(message, type) {
    const none = { people: new Map(), carded: '', before: '', asked: {} };
    try {
        if (!casts.get(settings().activeId)?.json.card) return none;
        const people = await cardedPeople(type);
        if (!talksOfCards(message, [...people.keys()])) return none;
        const asked = keptMeta('asked');
        const said = (ctx().chat || []).filter(m => m?.is_user).map(m => String(m.mes || '')), before = said.at(-2) ?? '';
        return { people, asked, carded: [...people].map(([n, body]) => cardGist(n, body, asked[n])).join('\n'), before: before && talksOfCards(before, [...people.keys()]) ? before : '' };
    } catch (e) {
        console.error('[Cast Generator] listing the cards failed', e);
        return none;
    }
}

function planCards(message, read, about, cast) {
    cardPlan = null;
    if (!read.changes?.length && !read.rerolls?.length) return;
    try {
        const cfg = cast.json.card, compiled = cast.compiled, player = ctx().name1 || 'the player';
        const scale = compiled.scale && (z => scaleCode(compiled.scale, z.inches / 12 / (cast.json.player?.height || 5), z.lb / (cast.json.player?.weight || 100), z.form === 'feral' ? 'f' : 'a'));
        const label = (compiled.requestLabel || 'Requested') + ' ';
        const dice = {
            tags: l => /^breed nature$/i.test(l) ? { items: [...new Set(Object.values(compiled.speciesTraits || {}).flat())].filter(x => typeof x === 'string'), resolve: () => [] } : compiled.tagsFor(l),
            groups: compiled.groupsOf,
            row: details => parseRows(compiled.render(cryptoRandom, { player }, { message: '', encounterPool: 'full', requested: [{ who: 'him', text: details.join('; ') }] })).find(r => r.label.startsWith(label)),
            line: (row, l) => { const v = rowLine(row, l, cfg); return v && withPlayerName(v, player); },
            scale,
        };
        const status = body => linesOf(body).find(l => /^current status$/i.test(l.label))?.value ?? '';
        cardPlan = {
            message, scale,
            changes: read.changes.filter(c => about.people.has(c.name)).map(({ name, steps }) => {
                const c = changeCard(about.people.get(name), steps, cfg, dice);
                return { ...c, steps, name, to: c.name && c.name !== name ? c.name : null };
            }),
            rerolls: read.rerolls.map(r => ({ name: r.name, status: status(about.people.get(r.name) ?? ''), n: read.people.findIndex(p => p.replaces === r.name) + 1 })),
        };
    } catch (e) {
        console.error('[Cast Generator] changing a card failed', e);
        toastr.warning(`The card couldn't be changed (${e?.message ?? e}). Swipe to try again.`, 'Cast Generator');
    }
}
const planFor = message => cardPlan?.message === message ? cardPlan : null;

/**
 * What the dice get told was asked for: the AI's reading, or nobody until it has read the message.
 * What the message gives to "one of them" goes to whoever the dice pick, anew for each roll.
 */
function requestedFor(message, cast) {
    const s = settings();
    if (!s.aiRead || !cast?.compiled.takesRequests) return undefined;
    const read = readCache.get(message);
    return read ? dealShares(read.people, read.shares, cryptoRandom, cast.json.requests?.maxPeople || 6) : [];
}

/** People with kept rows who were elsewhere until the player's message met them. */
function peopleMet() {
    return settings().aiRead ? readCache.get(lastPlayerMessage())?.here ?? [] : [];
}

function settings() {
    const all = ctx().extensionSettings;
    all[MODULE] ??= structuredClone(DEFAULTS);
    for (const [k, v] of Object.entries(DEFAULTS)) all[MODULE][k] ??= structuredClone(v);
    return all[MODULE];
}

function save() {
    ctx().saveSettingsDebounced();
}

/** The last few messages, so a rank-up can tell which kind of hellhound or cosmic cat is in the scene. */
function recentChatText(count = 8) {
    const chat = ctx().chat || [];
    return chat.slice(-count).filter(m => !m?.is_system).map(m => String(m?.mes || '')).join('\n');
}

/** The player's latest message: what the new people get fitted to. */
function lastPlayerMessage() {
    const chat = ctx().chat || [];
    for (let i = chat.length - 1; i >= 0; i--) {
        if (chat[i]?.is_user && !chat[i].is_system) return String(chat[i].mes || '');
    }
    return '';
}

// Messages that call for the full pool even after a quiet state: arrivals, scene changes,
// introductions and explicit requests for new people or dice. A cast adds its own setting's
// words with adaptiveDice.fullPattern (a regular expression, matched case-insensitively).
const FULL_POOL = /\b(?:arriv(?:e|es|ed|ing|al)|enter(?:s|ed|ing)?|walk(?:s|ed|ing)?\s+in|comes?\s+in|knock(?:s|ed|ing)?|new\s+(?:person|people|character|characters|face|faces)|strangers?|introduc(?:e|es|ed|ing|tion)|generat(?:e|es|ed|ing)|roll\s+(?:the\s+)?dice|full\s+(?:dice|pool)|(?:head|go|walk|travel|move)(?:s|ed|ing)?\s+(?:to|towards?|into|out|away|outside|downstairs|upstairs))\b/i;

// Only casts that opt in (adaptiveDice) use this hint; the generator keeps full previews and
// full layouts for explicit requests. Read the latest completed assistant state,
// not an older state hidden inside chat history.
function encounterPool(message, cfg) {
    const chat = generationHistory(ctx().chat, generationType);
    for (let i = chat.length - 1; i >= 0; i--) {
        const m = chat[i];
        if (m?.is_user || m?.is_system) continue;
        const raw = String(m?.mes || '');
        const state = raw.match(/<state>\s*([\s\S]*?)<\/state>\s*$/i);
        const mode = state?.[1].match(/^Encounter pool:[ \t]*(quiet|open)(?:[ \t]+\([^()\r\n]*\))?[ \t]*\r?$/im)?.[1]?.toLowerCase();
        if (!mode) return 'full';
        if (FULL_POOL.test(message)) return 'full';
        if (cfg?.fullPattern) {
            try {
                if (new RegExp(cfg.fullPattern, 'i').test(message)) return 'full';
            } catch (e) {
                console.warn('[Cast Generator] adaptiveDice.fullPattern is not a valid regular expression', e);
            }
        }
        return mode;
    }
    return 'full';
}

// The lorebook scan comes before the preset's macros, so the dice for a reply are rolled when the
// scan reads them, kept, and handed to the preset's macro: lorebook entries keyed on a newcomer's
// form or kind (feral, hellhound, ...) then fire in the same reply that brings him in. Only the
// rows themselves and the scene sizes are scanned (not the dice's option lists); nothing of this
// goes into the prompt by itself.
const preRolls = new Map();
const SCAN_KEY = 'castgen_scan';
const castId = id => id === 'active' && !casts.has(id) ? settings().activeId : id;
function rollForPrompt(id) {
    const key = castId(id);
    if (preRolls.has(key)) return preRolls.get(key);
    return roll(id);
}
function scanText() {
    if (readingNow) return '';
    const key = castId('active');
    if (!casts.has(key)) return '';
    const text = roll('active');
    preRolls.set(key, text);
    const rows = text.split('\n').filter(l => /^[^:\n]{1,60}\d+(?: \([^)\n]*\))?: Name: /.test(l) || /^- [^:]+:/.test(l) || /^Card character /.test(l));
    return rows.join('\n');
}
function registerScan() {
    const c = ctx();
    if (c.macros?.register && !inNew.has('\0scan')) {
        c.macros.register('castscan', { category: 'random', description: 'Cast Generator: rolls the reply\'s dice for the lorebook scan.', handler: () => scanText() });
        inNew.add('\0scan');
    }
    if (!c.powerUserSettings?.experimental_macro_engine && !inLegacy.has('\0scan')) {
        c.registerMacro('castscan', () => scanText(), 'Cast Generator: rolls the reply\'s dice for the lorebook scan.');
        inLegacy.add('\0scan');
    }
    if (typeof c.setExtensionPrompt === 'function') c.setExtensionPrompt(SCAN_KEY, '{{castscan}}', -1, 0, true);
}

function roll(id) {
    const s = settings();
    // Preserve the named macro of any older cast whose ID is active.
    if (id === 'active' && !casts.has(id)) id = s.activeId;
    const cast = casts.get(id);
    const attempt = { time: new Date().toISOString(), count: (lastAttempt.get(id)?.count ?? 0) + 1, cast: cast?.compiled.name ?? id, status: 'started', promptEvent: promptEventCount };
    lastAttempt.set(id, attempt);
    if (!s.enabled || s.disabled.includes(id) || !cast) {
        attempt.status = !s.enabled ? 'dice disabled globally' : !cast ? 'cast not loaded' : 'cast disabled';
        return '';
    }
    try {
        const message = lastPlayerMessage();
        const mode = cast.json.adaptiveDice?.version === 1 ? encounterPool(message, cast.json.adaptiveDice) : 'full';
        const player = ctx().name1 || 'the player';
        const people = requestedFor(message, cast);
        const rolled = cast.compiled.render(cryptoRandom, { player }, { message, encounterPool: mode, requested: people, context: recentChatText() });
        attempt.suppressed = !rolled && mode === 'quiet';
        attempt.status = rolled ? 'generated' : attempt.suppressed ? 'suppressed (Encounter pool: quiet)' : 'empty result';
        const scene = cast.compiled.scale ? sceneScale(cast, player, rolled) : sceneSizes(cast, player);
        let cardChar = cardCharacterLine(cast, player);
        const cardName = cardChar.match(/^Card character (.+?) \(/)?.[1];
        if (cardName && scene.toLowerCase().includes(`\n- ${cardName.toLowerCase()}:`)) cardChar = '';
        // {{user}} filled in here, as SillyTavern's newer macro engine does on the way out, so the dice
        // recorded are the dice sent.
        const plan = planFor(message);
        const changed = plan ? changeNotes(plan, cast.compiled.requestLabel || 'Requested') : '';
        const text = withPlayerName([rolled, changed, cardChar, scene].filter(Boolean).join('\n\n'), player);
        attempt.text = text;
        const list = recentRolls.get(id) ?? [];
        list.push(text);
        if (list.length > 12) rollPeople.delete(list.shift());
        recentRolls.set(id, list);
        if (people?.length) rollPeople.set(text, people);
        return text;
    } catch (e) {
        attempt.status = 'generator error';
        attempt.error = e?.message ?? String(e);
        console.error(`[Cast Generator] ${id} failed to roll`, e);
        return '';
    }
}

// What the dice say of size this reply (cast option scale): everyone in the scene against everyone else and
// the place (scale.everyone), then the Scale table row for each code of theirs, each row once, with who it is for.
// In the scene are the player, the people on the last state block's Present line, those from elsewhere his message
// meets (peopleMet), this reply's Newcomers and the open card's own character. A man's numbers are the ones on his
// card as it stands, or his row's. Background rows carry their codes; their rows come once they are in the scene.
function sceneScale(cast, player, rolled) {
    try {
        const scale = cast.compiled.scale, cfg = cast.json.card || {}, me = cast.json.player || {};
        const kept = keptRows(), plan = planFor(lastPlayerMessage()), cards = cardBodies();
        const same = (a, b) => a.toLowerCase().trim() === b.toLowerCase().trim();
        const find = (names, name) => [...names].find(n => same(n, name));
        const people = new Map();
        const add = (name, line, label = name) => { if (line && !people.has(name)) people.set(name, { name, line, label }); };
        const rowBody = row => row && (rowLine(row, 'Body', cfg) ?? row.line);
        const known = name => {
            if (plan?.rerolls.some(x => same(x.name, name))) return;
            const k = find(Object.keys(kept), name), c = find(cards.keys(), name);
            const line = [plan?.changes.find(x => same(x.name, name))?.body, c && cards.get(c)].filter(Boolean).map(cardBodyLine).find(Boolean);
            add(name, line || (k && rowBody(rowFromLine(kept[k]))));
        };
        for (const { name } of presentPeople(sceneState(generationType), player)) known(name);
        for (const name of peopleMet()) known(name);
        const label = cast.compiled.requestLabel || 'Requested';
        for (const row of parseRows(rolled)) if (new RegExp(`^${label} \\d+$`).test(row.label)) add(row.fields.get('Name'), rowBody(row), row.label);
        const c = ctx(), ch = !c.groupId && c.characterId != null ? c.characters?.[c.characterId] : null;
        if (ch) {
            const d = ch.data || {};
            const z = cardSize([ch.personality, ch.description, d.personality, d.description].filter(Boolean).join('\n'), ch.name);
            if (z?.inches) add(z.name, `${z.form}; ${z.lb} lb; ${z.inches} in tall`);
        }
        const tall = (me.height || 5) * 12, heavy = me.weight || 100;
        const who = new Map(), sized = [{ name: player, form: 'anthro', lb: heavy, h: tall, l: tall, w: me.width || tall / 4, player: true }];
        for (const p of people.values()) {
            const z = bodySize(p.line), said = String(p.line).match(/Scale: ([HW]\d+[af](?:\/W\d+[af])?)((?:\+\w+)*)/);
            const marks = said?.[2].split('+').filter(Boolean) ?? [];
            if (z) sized.push({ name: p.name, ...z, marks });
            const code = z ? scaleCode(scale, z.h / tall, z.lb / heavy, z.form === 'feral' ? 'f' : 'a') : said?.[1];
            for (const k of [...(code?.split('/') ?? []), ...marks.map(x => '+' + x)]) who.set(k, [...(who.get(k) ?? []), p.label]);
        }
        const rank = k => k[0] === 'H' ? 0 : k[0] === 'W' ? 1 : 2;
        const order = [...who.keys()].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
        const lines = order.map(k => scaleRows(scale, [k])[0]?.replace(/^(\S+ \([^)]*\)):/, `$1 for ${who.get(k).join(', ')}:`)).filter(Boolean);
        return [scale.everyone && everyoneScale(sized, scale.everyone, partsOf(cast.json)),
            lines.length && `[SCALE ROWS: next to ${player}, for the people here and the newcomers]\n${lines.join('\n')}`].filter(Boolean).join('\n\n');
    } catch (e) {
        console.error('[Cast Generator] scale rows failed', e);
        return '';
    }
}

// Everyone's card as it stands, lorebook edits included, read before each reply; the cards in the chat itself otherwise.
let bodiesNow = null;
const cardBodies = () => bodiesNow?.chat === ctx().chatMetadata ? bodiesNow.people : cardsBefore(generationType).cards;

// One size line for each person in the scene (cast option sceneSizes): from his kept row, a list kept
// from an earlier reply, or the size in his state heading. Worked-out lists are cached by heading.
const sizeCache = new Map();
function sceneSizes(cast, player) {
    try {
        if (!cast?.compiled.sceneSizes) return '';
        const cfg = cast.json.card || {};
        const kept = keptRows();
        const lists = keptLists();
        const same = (a, b) => a.toLowerCase().trim() === b.toLowerCase().trim();
        return sceneSizeBlock(sceneState(generationType), player, (name, heading) => {
            const k = Object.keys(kept).find(n => same(n, name));
            const fromRow = k && rowNextTo(rowFromLine(kept[k]), cfg, player);
            if (fromRow) return fromRow;
            const key = [cast.compiled.id, player, name, heading.replace(/^[^(]*/, '')].join('|');
            if (!sizeCache.has(key)) sizeCache.set(key, sizeNextTo(cast.compiled, heading, name, player));
            const fromSize = sizeCache.get(key);
            if (fromSize) return fromSize;
            const l = Object.keys(lists).find(n => same(n, name));
            return l ? lists[l] : null;
        });
    } catch (e) {
        console.error('[Cast Generator] scene sizes failed', e);
        return '';
    }
}

// The open character card's own character, sized from his card, so the dice carry his next to list
// from the first reply on. Only for a single character's chat and a cast that takes requests.
const cardLines = new Map();
function cardCharacterLine(cast, player) {
    try {
        const c = ctx();
        if (c.groupId || !cast?.compiled.takesRequests) return '';
        const ch = c.characterId !== undefined && c.characterId !== null ? c.characters?.[c.characterId] : null;
        if (!ch) return '';
        const d = ch.data || {};
        const size = cardSize([ch.personality, ch.description, d.personality, d.description].filter(Boolean).join('\n'), ch.name);
        if (!size) return '';
        const key = [cast.compiled.id, player, size.name, size.form, size.lb, size.inches].join('|');
        if (!cardLines.has(key)) {
            cardLines.set(key, cardLine(cast.compiled, size, player));
            while (cardLines.size > 20) cardLines.delete(cardLines.keys().next().value);
        }
        return cardLines.get(key);
    } catch (e) {
        console.warn('[Cast Generator] sizing the card\'s character failed', e);
        return '';
    }
}

// SillyTavern has two macro engines and lets you switch between them without a reload,
// so each cast is registered with whichever engine is on, whenever that changes.
const inNew = new Set();
const inLegacy = new Set();

function registerMacro(id) {
    const c = ctx();
    const name = `castdice-${id}`;
    const description = `Cast Generator: a fresh dice block from the "${id}" cast.`;
    if (c.macros?.register && !inNew.has(id)) {
        c.macros.register(name, { category: 'random', description, handler: () => rollForPrompt(id) });
        inNew.add(id);
    }
    if (!c.powerUserSettings?.experimental_macro_engine && !inLegacy.has(id)) {
        c.registerMacro(name, () => rollForPrompt(id), description);
        inLegacy.add(id);
    }
}

function unregisterMacro(id) {
    const c = ctx();
    const name = `castdice-${id}`;
    if (inNew.has(id)) {
        try {
            c.macros.registry.unregisterMacro(name);
        } catch { /* already gone */ }
        inNew.delete(id);
    }
    if (inLegacy.has(id) && !c.powerUserSettings?.experimental_macro_engine) {
        try {
            c.unregisterMacro(name);
        } catch { /* already gone */ }
        inLegacy.delete(id);
    }
}

const normalizeRoll = text => text.replace(/\s+/g, ' ').trim();
/** The rows of a roll that went out, each new person's with what the player asked for him. */
function rowsSent(sent, cast) {
    const rows = parseRows(sent.text);
    const people = rollPeople.get(sent.text);
    const label = (cast?.compiled.requestLabel || 'Requested') + ' ';
    people?.forEach((p, n) => {
        const row = rows.find(r => r.label === label + (n + 1));
        if (row) row.asked = String(p.text ?? '');
    });
    return rows;
}

function noteSent(data) {
    const { chat, dryRun } = data ?? {};
    if (dryRun || data?.dry_run || readingNow) return;
    promptEventCount++;
    const time = new Date().toISOString();
    const valid = Array.isArray(chat);
    const text = valid ? chat.map(m => typeof m?.content === 'string' ? m.content : Array.isArray(m?.content) ? m.content.map(p => p?.text ?? '').join('\n') : '').join('\n') : '';
    const player = ctx().name1 || 'the player';
    for (const id of casts.keys()) {
        const list = recentRolls.get(id) ?? [];
        const sent = valid ? rollInPrompt(text, list, player) : undefined;
        const exact = sent !== undefined && text.includes(sent);
        const formatted = sent !== undefined && !exact;
        const attempt = lastAttempt.get(id);
        const suppressed = !sent && attempt?.suppressed && attempt.promptEvent === promptEventCount - 1;
        promptStatus.set(id, { time, event: promptEventCount, messages: valid ? chat.length : null,
            match: !valid ? 'unexpected prompt event payload' : exact ? 'exact match' : formatted ? 'whitespace-normalized match' : suppressed ? 'intentionally suppressed (Encounter pool: quiet)' : 'no matching nonempty roll' });
        if (sent) lastSent.set(id, {text: sent, time, event: promptEventCount});
    }
    if (valid) noteCardJob(chat, text);
    drawStatus();
}

// ---- Card requests ----------------------------------------------------------------------------
// A message that asks for nothing but character cards is answered from a small prompt of its own (the
// rows, the preset's card form, the setting and the message) in place of the narrator's whole preset.
// Everything else about the reply stays SillyTavern's: streaming, swipes, stopping, regex scripts.
const storyBefore = id => {
    const chat = ctx().chat || [];
    const from = Number.isInteger(id) ? id - 1 : chat.length - 1;
    let state = '';
    const cards = [];
    for (let i = from; i >= 0; i--) {
        const m = chat[i];
        if (!m || m.is_user || m.is_system) continue;
        state ||= stateBlock(m.mes);
        cards.push(...cardTexts(m.mes));
    }
    return { state, cards };
};

function cardMessages(job, rows) {
    const c = ctx();
    const player = c.name1 || 'the player';
    let fields = {};
    try { fields = c.getCharacterCardFields?.() ?? {}; } catch { /* no character open */ }
    const chat = c.chat || [];
    const { state, cards } = storyBefore(chat.at(-1)?.is_user ? chat.length : chat.length - 1);
    const places = placesIn(job), swaps = places.map(p => [p.from, p.name]);
    const others = cards.filter(x => !swaps.some(([from]) => from === x.name)).map(x => ({ ...x, body: renamedAll(x.body, swaps) }));
    return cardRequest({ rows, form: job.form, cfg: job.cfg, player, message: job.message, picks: job.picks, places,
        setting: [fields.description, fields.scenario].filter(Boolean).join('\n\n'), story: storyFor(job.message, renamedAll(state, swaps), others, player) });
}

/** Who takes whose place in this reply: [{ label, name, from, status }]. */
function placesIn(job) {
    const all = (job.plan?.rerolls || []).map(r => ({ from: r.name, status: r.status, label: `${job.label} ${r.n}` }))
        .map(p => ({ ...p, name: job.rows.find(r => r.label === p.label)?.fields.get('Name') })).filter(p => p.name);
    return all.map(p => ({ ...p, status: renamedAll(p.status, all.map(x => [x.from, x.name])) }));
}

function noteCardJob(chat, text) {
    try {
        if (['quiet', 'impersonate', 'continue'].includes(generationType)) return;
        const s = settings();
        const cast = casts.get(s.activeId);
        const cfg = cast?.json.card;
        const sent = lastSent.get(s.activeId);
        if (!cfg?.lines?.length || !cast.compiled.takesRequests || sent?.event !== promptEventCount) return;
        const message = lastPlayerMessage();
        const plan = planFor(message);
        if (!asksForCards(message) && !plan) return;
        const label = cast.compiled.requestLabel || 'Requested';
        const read = readCache.get(message);
        // Someone the dice couldn't roll as asked needs the narrator's own rules for that, so the whole preset goes out.
        const all = rowsSent(sent, cast).filter(r => r.label.startsWith(label + ' '));
        const only = read?.cardsOnly || onlyCards(message) || (plan && outOfCharacter(message));
        const bare = only && (!read?.people || all.length >= read.people.length);
        // In a reply with a scene that asks for no new cards, only whoever takes a man's place has to have one.
        const rows = bare || asksForCards(message) ? all : all.filter(r => plan.rerolls.some(x => r.label === `${label} ${x.n}`));
        const picks = sent.text.split('\n').filter(l => /^The dice picked /.test(l));
        const form = cardForm(text);
        if (rows.length ? !form : !plan) return;
        cardJob = { bare, rows, form, cfg, message, picks, plan, label };
        const count = rows.length + (plan?.changes.length || 0);
        lastCardRequest = `${count} asked for along with other things, so the whole preset went out (${text.length.toLocaleString('en-US')} characters)`;
        if (!bare) return;
        // With no new card to write the reply is the looks or history a change touches, or nothing at all: the cards are done.
        const unwritten = (plan?.changes || []).filter(x => x.left.length);
        const { system, prompt } = rows.length ? cardMessages(cardJob, rows) : unwritten.length ? changeRequest({ changes: unwritten, message, player: ctx().name1 || 'the player', form })
            : { system: 'Reply with the one word Done.', prompt: 'Done?' };
        chat.splice(0, chat.length, { role: 'system', content: system }, { role: 'user', content: prompt });
        lastCardRequest = `cards only: ${(system.length + prompt.length).toLocaleString('en-US')} characters sent in place of ${text.length.toLocaleString('en-US')}`;
        console.debug(`[Cast Generator] ${lastCardRequest}`);
    } catch (e) {
        console.error('[Cast Generator] making a card request bare failed', e);
    }
}

async function askAside({ system, prompt }) {
    readingNow = true;
    try {
        return await withTimeout(ctx().generateRaw({ systemPrompt: system, prompt }), READ_TIMEOUT);
    } finally {
        readingNow = false;
    }
}
const askForCards = async (job, rows) => cardsIn(await askAside(cardMessages(job, rows)), rows, job.form, job.cfg);

/** The whole cards of everyone this message changed, their looks and history from the reply or asked for on the side. */
async function changedCards(job, reply) {
    const changes = job.plan?.changes || [];
    const got = new Map(), names = changes.map(x => x.name);
    const take = text => {
        for (const [name, lines] of linesFor(text, names)) {
            const c = changes.find(x => x.name === name), open = openFor(c.left);
            const good = lines.filter(l => [...open].some(o => o.toLowerCase() === l.label.toLowerCase()) && sound(l.value, 12));
            if (good.length) got.set(name, good);
        }
    };
    const lacking = () => changes.filter(x => x.left.length && !got.has(x.name));
    if (reply) take(reply);
    if (lacking().length && !stopped) {
        const note = toastr.info(`The rest of ${lacking().map(x => `${x.name}'s`).join(' and ')} card is being brought in line with the change.`, 'Cast Generator', { timeOut: 0, extendedTimeOut: 0 });
        try {
            take(await askAside(changeRequest({ changes: lacking(), message: job.message, player: ctx().name1 || 'the player', form: job.form })));
        } catch (e) {
            console.error('[Cast Generator] asking for the changed lines failed', e);
        } finally {
            toastr.clear?.(note);
        }
    }
    const undone = lacking().filter(x => x.left.some(s => s.verb !== 'agree'));
    if (undone.length) toastr.warning(`The AI didn't write what you asked to change for ${undone.map(x => x.name).join(', ')}. Swipe to try again.`, 'Cast Generator');
    return changes.map(x => ({ ...x, body: mergeLines(x.body, got.get(x.name) || [], job.cfg, x.lines, job.plan.scale, openFor(x.left)) }));
}

/** What a reply did to people with cards, kept on the reply itself, so each swipe has its own. */
function noteReplaced(id, msg, places, changed) {
    const replaced = Object.fromEntries([...places.map(p => [p.from, p.name]), ...changed.filter(x => x.to).map(x => [x.name, x.to])]);
    const info = msg.swipe_info?.[msg.swipe_id ?? 0];
    for (const m of [msg, info]) {
        if (!m) continue;
        m.extra ??= {};
        if (Object.keys(replaced).length) m.extra.castgen = { replaced };
        else delete m.extra.castgen;
    }
    keptMeta('made');
    ctx().chatMetadata[MODULE].made = { at: id, names: places.map(p => p.name) };
    const kept = keptRows();
    for (const x of changed) if (kept[x.name]) kept[x.to || x.name] = rowLike(kept[x.name], x.body, casts.get(settings().activeId)?.json.card);
}

// Every row a card request rolled gets its card: from the reply, from the reasoning if the model left it
// there, or from asking once more for just the ones missing. A card nobody wrote still gets what the dice hold.
async function cardsAsked(id, type, job) {
    try {
        if (!job || type === 'impersonate' || type === 'first_message' || type === 'command' || type === 'continue') return;
        const c = ctx();
        const msg = c.chat?.[id];
        if (!msg || msg.is_user || msg.is_system) return;
        const { rows, form, cfg, bare, plan } = job;
        const text = String(msg.mes ?? '');
        let cards = cardsIn(text, rows, form, cfg, { loose: bare });
        // In a reply with prose of its own, a card the narrator did write is his, whatever is in it.
        const names = cardTexts(text).map(x => x.name.toLowerCase());
        const wrote = r => new RegExp(`<npc>\\s*Row:[ \\t]*${r.label}\\b(?=[\\s\\S]*?</npc>)`, 'i').test(text) || names.includes(String(r.fields.get('Name')).toLowerCase());
        const missing = () => rows.filter(r => !cards.has(r.label) && (bare || !wrote(r)));
        if (bare) for (const [k, v] of cardsIn(msg.extra?.reasoning, missing(), form, cfg, { loose: false })) cards.set(k, v);
        const before = new Set(cards.keys());
        if (missing().length && stopped) return;
        if (missing().length) {
            const n = missing().length;
            const note = toastr.info(`The reply came without ${n === 1 ? 'a card' : `${n} cards`} you asked for, so the AI is being asked again for just that.`, 'Cast Generator', { timeOut: 0, extendedTimeOut: 0 });
            try {
                for (const [k, v] of await askForCards(job, missing())) cards.set(k, v);
            } catch (e) {
                console.error('[Cast Generator] asking again for cards failed', e);
            } finally {
                toastr.clear?.(note);
            }
            // The chat moved on while it was writing: leave it alone.
            if (c.chat?.[id] !== msg || String(msg.mes ?? '') !== text) return;
            const bareRows = missing();
            for (const r of bareRows) cards.set(r.label, diceOnly(r));
            if (bareRows.length) toastr.warning(`The AI never wrote the look and history for ${bareRows.map(r => r.fields.get('Name')).join(', ')}, so ${bareRows.length === 1 ? 'his card holds' : 'their cards hold'} only what the dice rolled. Swipe for a new reply.`, 'Cast Generator');
        }
        const changed = plan ? await changedCards(job, bare && !rows.length ? `${msg.extra?.reasoning ?? ''}\n${text}` : '') : [];
        if (c.chat?.[id] !== msg || String(msg.mes ?? '') !== text) return;
        const places = plan ? placesIn(job) : [];
        const swaps = [...places.map(p => [p.from, p.name]), ...changed.filter(x => x.to).map(x => [x.name, x.to])];
        const whole = changed.map(x => `<npc>\n${renamedAll(x.body, swaps)}\n</npc>`);
        if (plan) noteReplaced(id, msg, places, changed);
        let out;
        if (bare) {
            const mine = rows.filter(r => cards.has(r.label));
            const status = r => cards.get(r.label).find(w => /^current status$/i.test(w.label))?.value || r.note;
            const state = renamedAll(stateBlock(text) || storyBefore(id).state, swaps);
            out = [...mine.map(r => shortCard(r, cards.get(r.label))), ...whole, carryState(state, mine.map(r => ({ name: r.fields.get('Name'), status: status(r), who: r.note.split(';').slice(1).join(' ') })))].filter(Boolean).join('\n\n');
        } else {
            const added = rows.filter(r => cards.has(r.label) && !before.has(r.label) && !wrote(r));
            if (!added.length && !plan) return;
            // The narrator's own go at a card the dice changed gives way to the changed one.
            const own = whole.length ? text.replace(/<npc>[\s\S]*?<\/npc>[ \t]*\n*/gi, x => cardTexts(x).some(({ name }) => changed.some(y => [y.name, y.to].includes(name))) ? '' : x) : text;
            const state = stateBlock(own);
            out = withCards(state ? own.replace(state, () => renamedAll(state, swaps)) : own, [...added.map(r => shortCard(r, cards.get(r.label))), ...whole]);
        }
        if (out !== text) putReply(id, msg, out);
    } catch (e) {
        console.error('[Cast Generator] getting the cards asked for failed', e);
    }
}

/** A message's text replaced, on its swipe and on screen too. */
function putReply(id, msg, text, reasoning) {
    msg.mes = text;
    if (reasoning !== undefined) msg.extra.reasoning = reasoning;
    if (Array.isArray(msg.swipes) && Number.isInteger(msg.swipe_id) && msg.swipe_id < msg.swipes.length) {
        msg.swipes[msg.swipe_id] = text;
        const info = msg.swipe_info?.[msg.swipe_id];
        if (reasoning !== undefined && info?.extra) info.extra.reasoning = reasoning;
    }
    if (document.querySelector(`.mes[mesid="${id}"]`)) ctx().updateMessageBlock?.(id, msg);
}

function rollReport(id) {
    const a = lastAttempt.get(id);
    const p = promptStatus.get(id);
    const confirmed = lastSent.get(id);
    const s = settings();
    const cast = casts.get(id);
    const lines = [
        'Loaded cast: ' + (cast?.compiled.name ?? id),
        'Cast ID: ' + id,
        'Active cast ID: ' + (s.activeId || '(none)'),
        'Roll dice enabled: ' + (s.enabled && !s.disabled.includes(id)),
        'Macro invocations this session: ' + (a?.count ?? 0),
        'Latest macro result: ' + (a?.status ?? 'macro not invoked this session'),
        'Non-dry-run prompt-ready events: ' + promptEventCount,
        'Latest prompt match: ' + (p?.match ?? 'no prompt-ready event observed for this cast'),
    ];
    if (a?.time) lines.push('Macro time: ' + a.time);
    if (a?.error) lines.push('Generator error: ' + a.error);
    if (p?.time) lines.push('Prompt time: ' + p.time);
    if (p?.messages != null) lines.push('Prompt messages: ' + p.messages);
    if (lastCardRequest) lines.push('Latest card request: ' + lastCardRequest);
    const read = readCache.get(lastPlayerMessage());
    if (settings().aiRead && cast?.compiled.takesRequests) {
        lines.push('\n--- AI READING OF YOUR LAST MESSAGE ---\n' + (!read ? '(not read yet)' : read.people.length
            ? [...read.people.map(p => `- [${p.who || 'someone'}] ${p.text}`),
                ...(read.shares || []).map(x => `- any ${x.count} of ${x.who.length ? x.who.map(w => `[${w}]`).join(' ') : 'them'}, picked by the dice: ${x.text}`)].join('\n') : 'NONE (nobody new asked for)')
            + (read?.changes || []).map(x => `\nCard to change: ${x.name}: ${x.steps.map(t => `${t.verb ?? 'set'} ${t.label}${t.words ? `: ${t.words}` : ''}`).join('; ') || 'nothing, given again as it is'}`).join('')
            + (read?.rerolls || []).map(x => `\nRerolled, somebody else in his place: ${x.name}`).join('')
            + (read?.here?.length ? `\nAlready in the story, met in this message: ${read.here.join(', ')}` : ''));
    }
    if (confirmed) lines.push('\n--- LAST MATCHED ASSEMBLED PROMPT (' + confirmed.time + ') ---\n' + confirmed.text);
    if (a?.text && a.text !== confirmed?.text) lines.push('\n--- LATEST GENERATED ROLL (NOT CONFIRMED IN PROMPT) ---\n' + a.text);
    if (p?.match === 'intentionally suppressed (Encounter pool: quiet)') {
        lines.push('\nLatest prompt event followed an intentional quiet-mode suppression. Any matched roll above is historical.');
    } else if (a?.suppressed && a.promptEvent === promptEventCount) {
        lines.push('\nLatest macro intentionally produced no dice (quiet mode); not yet confirmed by a prompt event.');
    } else if (!confirmed) lines.push('\nNo nonempty roll has been matched to an assembled prompt this session.');
    return lines.join('\n');
}

// ---- Cards filled in from the dice -----------------------------------------------------------
// A cast with a card section has the narrator write short cards: a Row line and the lines only he
// can write. Once the reply is in, every other line comes from that row, word for word. Rows of people
// the reply names are kept with the chat, so a card written for them in a later reply fills in too.
const KEPT_ROWS = 200;
function keptRows() {
    const meta = ctx().chatMetadata;
    if (!meta || typeof meta !== 'object') return {};
    meta[MODULE] ??= {};
    meta[MODULE].rows ??= {};
    return meta[MODULE].rows;
}

function keptLists() {
    const meta = ctx().chatMetadata;
    if (!meta || typeof meta !== 'object') return {};
    meta[MODULE] ??= {};
    meta[MODULE].lists ??= {};
    return meta[MODULE].lists;
}

/** One of this chat's own records: stored (a card's text as last put in the lorebook), asked (what a man was asked for as), made. */
function keptMeta(key) {
    const meta = ctx().chatMetadata;
    if (!meta || typeof meta !== 'object') return {};
    meta[MODULE] ??= {};
    return meta[MODULE][key] ??= {};
}

// Names of everyone a reply has given a card, so his state entry leaves out the list his card holds.
function keptCarded() {
    const meta = ctx().chatMetadata;
    if (!meta || typeof meta !== 'object') return [];
    meta[MODULE] ??= {};
    if (!Array.isArray(meta[MODULE].carded)) meta[MODULE].carded = [];
    return meta[MODULE].carded;
}

// A reply that came back empty because the model wrote it inside its reasoning goes into the chat, the
// notes staying in the reasoning. SillyTavern's regex scripts run on it as on any reply.
async function replyOutOfReasoning(id, type) {
    try {
        if (type === 'impersonate' || type === 'first_message' || type === 'command') return;
        const c = ctx();
        const msg = c.chat?.[id];
        if (!msg || msg.is_user || msg.is_system || !['', '...'].includes(String(msg.mes ?? '').trim())) return;
        const found = replyInReasoning(msg.extra?.reasoning);
        if (!found) return;
        let text = found.reply;
        try {
            const { getRegexedString, regex_placement } = await import('/scripts/extensions/regex/engine.js');
            text = getRegexedString(text, regex_placement.AI_OUTPUT);
        } catch (e) {
            console.warn('[Cast Generator] regex scripts did not run on a reply taken out of the reasoning', e);
        }
        if (!text.trim()) return;
        putReply(id, msg, text, found.notes);
        await c.saveChat?.();
        console.debug('[Cast Generator] moved a reply out of the reasoning');
    } catch (e) {
        console.error('[Cast Generator] moving a reply out of the reasoning failed', e);
    }
}

// A state block the narrator wrote without its tags gets them, so the chat boxes it and this extension reads it.
async function stateTagsPutBack(id, type) {
    try {
        if (type === 'impersonate' || type === 'first_message' || type === 'command') return;
        const c = ctx();
        const msg = c.chat?.[id];
        if (!msg || msg.is_user || msg.is_system) return;
        const text = tagState(msg.mes);
        if (text === String(msg.mes ?? '')) return;
        putReply(id, msg, text);
        await c.saveChat?.();
        console.debug('[Cast Generator] put the tags back on a state block');
    } catch (e) {
        console.error('[Cast Generator] putting the tags back on a state block failed', e);
    }
}

async function replyReceived(id, type) {
    // This reply's own dice and card request, taken before anything is waited for.
    const sent = lastSent.get(settings().activeId);
    const rows = sent && sent.event > generationEvent ? rowsSent(sent, casts.get(settings().activeId)) : [];
    const job = cardJob;
    cardJob = null;
    if (!job?.bare) await replyOutOfReasoning(id, type);
    await stateTagsPutBack(id, type);
    await cardsAsked(id, type, job);
    await cardsReceived(id, type, rows, job?.plan);
}

async function cardsReceived(id, type, rows, plan) {
    try {
        if (type === 'impersonate' || type === 'first_message' || type === 'command') return;
        const c = ctx();
        const s = settings();
        const cast = casts.get(s.activeId);
        const cfg = cast?.json.card;
        if (!cfg || !s.enabled || s.disabled.includes(s.activeId)) return;
        const msg = c.chat?.[id];
        if (!msg || msg.is_user || msg.is_system) return;
        const kept = keptRows();
        const before = String(msg.mes || '');
        let { text, filled, missing } = expandCards(before, rows, kept, cfg,
            (plan?.changes || []).map(x => ({ label: x.name, fields: new Map(), asked: x.steps.filter(s => s.verb !== 'remove').map(s => `${s.label}: ${s.words}`).join('; ') })));
        const asked = keptMeta('asked');
        for (const r of rowsNamed(rows, text)) {
            const name = r.fields.get('Name');
            delete kept[name];
            kept[name] = r.line;
            delete asked[name];
            if (r.asked) asked[name] = r.asked;
        }
        for (const n of Object.keys(asked).slice(0, Math.max(0, Object.keys(asked).length - KEPT_ROWS))) delete asked[n];
        const names = Object.keys(kept);
        for (const n of names.slice(0, Math.max(0, names.length - KEPT_ROWS))) delete kept[n];
        // Next to lines in the state block: left out for anyone with a card or a row (his card holds his
        // list); for someone with neither, from the size in his state heading, or the last whole list on record.
        const player = c.name1 || 'the player';
        const lists = keptLists();
        const cards = keptCarded();
        for (const [name, list] of Object.entries(cardNextTos(text, player))) {
            delete lists[name];
            lists[name] = list;
            if (!cards.includes(name)) cards.push(name);
        }
        if (cards.length > KEPT_ROWS * 4) cards.splice(0, cards.length - KEPT_ROWS * 4);
        const same = (a, b) => a.toLowerCase().trim() === b.toLowerCase().trim();
        // Someone with a card (rolled by the dice, or carded in a reply) has his list on that card, which
        // MemoryBooks keeps: the state block leaves his Next to line out instead of repeating it.
        const carded = name => Object.keys(kept).some(n => same(n, name)) || cards.some(n => same(n, name));
        const lookup = (name, value, heading) => {
            if (cast.compiled.sceneSizes || cast.compiled.scale || carded(name)) return false;
            const listed = Object.keys(lists).find(n => same(n, name));
            {
                const fromSize = sizeNextTo(cast.compiled, heading, name, player);
                if (fromSize) return fromSize;
                if (listed) return lists[listed];
            }
            if (isWholeList(value)) return null;
            for (let i = id - 1, seen = 0; i >= 0 && seen < 200; i--) {
                const m = c.chat[i];
                if (!m || m.is_user || m.is_system) continue;
                seen++;
                const found = Object.entries(stateNextTos(m.mes, player)).find(([n]) => same(n, name));
                if (found && isWholeList(found[1])) return found[1];
            }
            return null;
        };
        const nextTo = fillNextTo(text, player, lookup);
        text = nextTo.text;
        for (const [name, list] of Object.entries(stateNextTos(text, player))) {
            if (isWholeList(list) && !Object.keys(lists).some(n => same(n, name))) lists[name] = list;
        }
        const listNames = Object.keys(lists);
        for (const n of listNames.slice(0, Math.max(0, listNames.length - KEPT_ROWS))) delete lists[n];
        if (text !== before) putReply(id, msg, text);
        if (text !== before || rows.length) await c.saveChat?.();
        for (const ref of missing) {
            toastr.warning(`A card in this reply names the row "${ref}", which isn't in this reply's dice or a row kept from an earlier one, so it was left as the narrator wrote it.`, 'Cast Generator');
        }
        if (filled.length) console.debug('[Cast Generator] filled in cards for', filled.join(', '));
        if (s.cardBook) { await storeCards(text); await syncCards(c.chat.length); }
        if (nextTo.filled.length) console.debug('[Cast Generator] carried Next to lists for', nextTo.filled.join(', '));
    } catch (e) {
        console.error('[Cast Generator] filling in cards failed', e);
    }
}

// Reply text is sent again on every later turn, so with cards kept in the chat's lorebook the full
// cards are taken out of the history the prompt is built from (the chat itself keeps them): each one
// comes back from the lorebook when its man is mentioned. Cards from before the lorebook was on are
// saved to it first, and if saving fails, the history keeps its cards.
async function cardsOutOfHistory(chat, type) {
    try {
        if (!settings().cardBook || !Array.isArray(chat)) return;
        const carrying = chat.map((m, i) => [i, m]).filter(([, m]) => !m?.is_user && /<npc>/i.test(String(m?.mes || '')) && cardTexts(m.mes).length);
        const at = generationHistory(ctx().chat || [], type).length;
        await forgetSwiped(at);
        if (!carrying.length || !await syncCards(at)) return;
        // Someone whose place was taken goes by who has it now.
        const { gone } = cardsBefore(type);
        const now = n => { for (let i = 0; gone.has(n) && i < 50; i++) n = gone.get(n); return n; };
        for (const [i, m] of carrying) chat[i] = { ...m, mes: historyText(m.mes, [...new Set(cardTexts(m.mes).map(x => now(x.name)))]) };
    } catch (e) {
        console.error('[Cast Generator] taking cards out of the history failed', e);
    }
}

// Each card a reply writes is kept as its own entry in the chat's lorebook, keyed on his name, so it
// comes back only when he is mentioned, and brings in the lore keyed on what it says of him. The chat's bound lorebook is used (MemoryBooks' included);
// a chat with none gets one, bound to it. An entry already made for him is updated in place.
const ENTRY_DEFAULTS = {
    keysecondary: [], constant: false, vectorized: false, selective: true, selectiveLogic: 0, addMemo: true,
    order: 100, position: 0, disable: false, ignoreBudget: false, excludeRecursion: false, preventRecursion: false,
    matchPersonaDescription: false, matchCharacterDescription: false, matchCharacterPersonality: false,
    matchCharacterDepthPrompt: false, matchScenario: false, matchCreatorNotes: false, delayUntilRecursion: 0,
    probability: 100, useProbability: true, depth: 4, outletName: '', group: '', groupOverride: false, groupWeight: 100,
    scanDepth: null, caseSensitive: null, matchWholeWords: true, useGroupScoring: null, automationId: '', role: 0,
    sticky: null, cooldown: null, delay: null, characterFilterNames: [], characterFilterTags: [], characterFilterExclude: false, triggers: [],
};
const CARD_ENTRY = 'Cast Generator card: ';
const cardEntryName = e => String(e?.comment ?? '').startsWith(CARD_ENTRY) ? e.comment.slice(CARD_ENTRY.length).trim() : '';
const cardEntry = (data, name) => Object.values(data?.entries || {}).find(e => cardEntryName(e) === name);
const entryBody = e => String(e?.content ?? '').replace(/^\[Character card: [^\n]*\]\n/, '').trim();
/** A card's text in short, to tell whether it is still the one last put in the lorebook. */
const markOf = body => { let h = 5381; const t = String(body).trim(); for (let i = 0; i < t.length; i++) h = (h * 33 ^ t.charCodeAt(i)) >>> 0; return `${t.length}:${h.toString(36)}`; };

/** The chat's lorebook: { book, data }, or null. create binds a new one to a chat that has none. */
async function openBook(create) {
    const c = ctx();
    if (typeof c.loadWorldInfo !== 'function' || typeof c.saveWorldInfo !== 'function' || !c.chatMetadata) return null;
    let book = c.chatMetadata.world_info;
    let data = book ? await c.loadWorldInfo(book) : null;
    if (!book || !data) {
        if (!create) return null;
        const chatId = (typeof c.getCurrentChatId === 'function' ? c.getCurrentChatId() : c.chatId) || 'chat';
        book = `Cast cards - ${String(chatId).replace(/[\\/:*?"<>|]+/g, ' ').trim()}`;
        data = (c.getWorldInfoNames?.() || []).includes(book) ? await c.loadWorldInfo(book) : null;
        data ??= { entries: {} };
        c.chatMetadata.world_info = book;
        await c.saveMetadata?.();
    }
    data.entries ??= {};
    return { book, data };
}

async function saveBook({ book, data }) {
    const c = ctx();
    await c.saveWorldInfo(book, data, true);
    await c.updateWorldInfoList?.();
    c.reloadWorldInfoEditor?.(book, false);
}

function putCard(data, name, body) {
    let entry = cardEntry(data, name);
    if (!entry) {
        const used = new Set(Object.keys(data.entries).map(Number));
        let uid = 0;
        while (used.has(uid)) uid++;
        entry = data.entries[uid] = { uid, ...structuredClone(ENTRY_DEFAULTS), comment: CARD_ENTRY + name };
    }
    const first = name.split(/\s+/)[0];
    entry.key = [...new Set([name, ...(first.length > 2 ? [first] : [])])];
    entry.content = `[Character card: ${name}]\n${body}`;
    // His card's words (his species, hellhound, cosmic cat...) bring in the lore entries keyed on them,
    // now that state headings carry names alone.
    entry.preventRecursion = false;
    keptMeta('stored')[name] = markOf(body);
}

/** Every card in a reply that just came in, put in the lorebook as it stands there. */
async function storeCards(text) {
    try {
        const cards = cardTexts(text);
        const book = cards.length ? await openBook(true) : null;
        if (!book) return false;
        for (const { name, body } of cards) putCard(book.data, name, body);
        await saveBook(book);
        return true;
    } catch (e) {
        console.error('[Cast Generator] keeping cards in the lorebook failed', e);
        return false;
    }
}

// The lorebook brought in line with the chat's first `upTo` messages: a card the chat has and the lorebook
// never got, one another swipe says something else on, a name that changed because a roommate was rerolled.
// An entry deleted or rewritten by hand stays that way. False when the lorebook can't be used.
async function syncCards(upTo) {
    try {
        const { cards } = cardsNow(ctx().chat || [], upTo);
        if (!cards.size) return true;
        const fresh = !ctx().chatMetadata?.[MODULE]?.stored, stored = keptMeta('stored');
        if ([...cards].every(([name, body]) => stored[name] === markOf(body)) && ctx().chatMetadata?.world_info) return true;
        const book = await openBook(true);
        if (!book) return false;
        // Cards from before the roller kept track: with others of them in the lorebook, one that isn't there was deleted.
        const had = fresh && Object.values(book.data.entries).some(cardEntryName);
        let wrote = false;
        for (const [name, body] of cards) {
            const entry = cardEntry(book.data, name), mark = markOf(body);
            if (stored[name] === mark) continue;
            const put = stored[name] ? entry && markOf(entryBody(entry)) === stored[name] : !entry && !had;
            if (put) { putCard(book.data, name, body); wrote = true; }
            stored[name] = mark;
        }
        if (wrote) await saveBook(book);
        await ctx().saveMetadata?.();
        return true;
    } catch (e) {
        console.error('[Cast Generator] keeping cards in the lorebook failed', e);
        return false;
    }
}

// Someone rolled into a man's place by the reply that is being written anew is nobody any more: his entry
// comes out, unless it was rewritten by hand. Going back to that swipe brings him back.
async function forgetSwiped(at) {
    try {
        const made = ctx().chatMetadata?.[MODULE]?.made;
        if (!made?.names?.length) return;
        // Another swipe of that reply is the one that counts now.
        const msg = ctx().chat?.[made.at], now = Object.values(msg?.extra?.castgen?.replaced ?? {});
        const over = made.at === at ? made.names : made.names.filter(n => !now.includes(n) && (msg?.swipes || []).some(x => cardTexts(x).some(y => y.name === n)));
        if (!over.length) return;
        const stored = keptMeta('stored'), book = await openBook(false);
        let wrote = false;
        for (const name of over) {
            const entry = book && cardEntry(book.data, name);
            if (entry && markOf(entryBody(entry)) !== stored[name]) continue;
            if (entry) { delete book.data.entries[Object.keys(book.data.entries).find(k => book.data.entries[k] === entry)]; wrote = true; }
            delete stored[name];
        }
        made.names = made.names.filter(n => !over.includes(n));
        if (wrote) await saveBook(book);
    } catch (e) {
        console.error('[Cast Generator] taking a swiped-away card out of the lorebook failed', e);
    }
}

// Geometry has its own macro so a quiet encounter still receives position data.
let geometryNew = false;
let geometryLegacy = false;
function registerGeometry() {
    const c = ctx();
    const name = 'castgeometry';
    const description = 'Resolve prior-state live landmarks from the active cast and current chat.';
    const handler = () => {
        const cast = casts.get(settings().activeId);
        return geometryContext(ctx().chat, ctx().name1 || 'the player', cast?.json.geometry, {type:generationType});
    };
    if (c.macros?.register && !geometryNew) {
        c.macros.register(name, { category: 'other', description, handler });
        geometryNew = true;
    }
    if (!c.powerUserSettings?.experimental_macro_engine && !geometryLegacy) {
        c.registerMacro(name, handler, description);
        geometryLegacy = true;
    }
}
function registerAll() {
    for (const id of casts.keys()) registerMacro(id);
    registerMacro('active');
    registerScan();
    registerGeometry();
}

async function fetchJson(url) {
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) throw Object.assign(new Error(`${res.status} ${res.statusText}`), { status: res.status });
    return res.json();
}

function addCast(json, info) {
    const compiled = compileCast(json);
    const entry = { compiled, json, ...info };
    if (info.source === 'built-in') builtins.set(compiled.id, entry);
    // An imported cast with the same id replaces the built-in one.
    if (info.source === 'imported' || !casts.has(compiled.id) || casts.get(compiled.id).source === 'built-in') {
        casts.set(compiled.id, entry);
    }
    registerMacro(compiled.id);
    return compiled.id;
}

async function loadAll() {
    casts.clear();
    builtins.clear();
    hiddenBuiltins.clear();
    errors.length = 0;
    let files = [];
    try {
        files = await fetchJson(new URL('casts/index.json', BASE));
    } catch (e) {
        errors.push({ text: `casts/index.json: ${e.message}` });
    }
    for (const file of files) {
        try {
            const json = await fetchJson(new URL(`casts/${file}`, BASE));
            if (settings().hidden.includes(json?.id)) {
                hiddenBuiltins.set(json.id, file);
                continue;
            }
            addCast(json, { source: 'built-in', file });
        } catch (e) {
            errors.push({ text: `casts/${file}: ${e.message}` });
        }
    }
    const gone = [];
    for (const { path } of settings().imported) {
        try {
            addCast(await fetchJson(path), { source: 'imported', path });
        } catch (e) {
            // A saved cast whose file is gone is dropped from the list; one that no longer loads
            // stays listed with its error and a Remove button, since it has no card to delete it from.
            if (e.status === 404) gone.push(path);
            else errors.push({ text: `${path}: ${e.message}`, path });
        }
    }
    if (gone.length) {
        settings().imported = settings().imported.filter(x => !gone.includes(x.path));
        save();
    }
    for (const id of new Set([...inNew, ...inLegacy])) {
        if (id !== 'active' && !casts.has(id)) unregisterMacro(id);
    }
    registerAll();
    ensureSelection();
    drawList();
}

function toBase64(text) {
    const bytes = new TextEncoder().encode(text);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(bin);
}

function castName(id, cast) {
    return settings().labels.find(x => x.id === id)?.name || cast.compiled.name;
}

function sortedCasts() {
    return [...casts].sort((a, b) => castName(a[0], a[1]).localeCompare(castName(b[0], b[1])) || a[0].localeCompare(b[0]));
}

function ensureSelection() {
    const s = settings();
    // Preserve the saved ID if its file temporarily fails to load.
    if (!s.activeId && casts.size) {
        s.activeId = sortedCasts()[0][0];
        save();
    }
}

function selectCast(id) {
    settings().activeId = id;
    save();
    const out = document.querySelector('.castgen-output');
    if (out) out.hidden = true;
    drawList();
}

function uniqueId(base) {
    const used = new Set([...casts.keys(), ...builtins.keys(), ...settings().imported.map(x => x.id), 'active']);
    let id = base;
    for (let n = 2; used.has(id); n++) id = base + '-' + n;
    return id;
}

async function withAction(fn) {
    if (busy) return;
    busy = true;
    const select = document.getElementById('castgen_active');
    if (select) select.disabled = true;
    try {
        await fn();
    } catch (e) {
        toastr.error(e.message, 'Cast Generator');
    } finally {
        busy = false;
        drawList();
    }
}

async function importFile(file) {
    const text = await file.text();
    let json;
    try {
        json = JSON.parse(text);
    } catch (e) {
        throw new Error(`Not valid JSON: ${e.message}`);
    }
    const original = compileCast(json);
    return storeNewCast({ ...json, id: uniqueId(original.id) });
}

async function storeNewCast(json) {
    const compiled = compileCast(json);
    const res = await fetch('/api/files/upload', {
        method: 'POST',
        headers: ctx().getRequestHeaders(),
        body: JSON.stringify({ name: `castgen-${compiled.id}.json`, data: toBase64(JSON.stringify(json)) }),
    });
    if (!res.ok) throw new Error(`Upload failed: ${await res.text()}`);
    const { path } = await res.json();
    const s = settings();
    s.imported.push({ id: compiled.id, path });
    s.disabled = s.disabled.filter(x => x !== compiled.id);
    s.labels = s.labels.filter(x => x.id !== compiled.id);
    s.activeId = compiled.id;
    save();
    await loadAll();
    return compiled;
}

// A built-in cast ships with the extension, so removing it only takes it off this list.
async function hideBuiltin(id) {
    const s = settings();
    if (!s.hidden.includes(id)) s.hidden.push(id);
    s.labels = s.labels.filter(x => x.id !== id);
    s.disabled = s.disabled.filter(x => x !== id);
    if (s.activeId === id) s.activeId = '';
    recentRolls.delete(id);
    lastSent.delete(id);
    lastAttempt.delete(id);
    promptStatus.delete(id);
    save();
    await loadAll();
}

// Remove a saved cast that no longer loads, by its file: drops it from the list and deletes the file.
async function removeBroken(path) {
    const s = settings();
    const item = s.imported.find(x => x.path === path);
    if (!item) return;
    s.imported = s.imported.filter(x => x.path !== path);
    if (item.id && !s.imported.some(x => x.id === item.id) && !builtins.has(item.id)) {
        s.labels = s.labels.filter(x => x.id !== item.id);
        for (const [key, lock] of Object.entries(s.locks)) if (lock.cast === item.id) delete s.locks[key];
        s.disabled = s.disabled.filter(x => x !== item.id);
        if (s.activeId === item.id) s.activeId = '';
    }
    save();
    await fetch('/api/files/delete', {
        method: 'POST',
        headers: ctx().getRequestHeaders(),
        body: JSON.stringify({ path }),
    }).catch(() => {});
    await loadAll();
}

async function removeImported(id) {
    const s = settings();
    const item = s.imported.find(x => x.id === id);
    if (!item) return;
    s.imported = s.imported.filter(x => x.id !== id);
    s.labels = s.labels.filter(x => x.id !== id);
    if (!builtins.has(id)) for (const [key, lock] of Object.entries(s.locks)) if (lock.cast === id) delete s.locks[key];
    if (!builtins.has(id)) {
        s.disabled = s.disabled.filter(x => x !== id);
        if (s.activeId === id) s.activeId = '';
    }
    recentRolls.delete(id);
    lastSent.delete(id);
    lastAttempt.delete(id);
    promptStatus.delete(id);
    save();
    await fetch('/api/files/delete', {
        method: 'POST',
        headers: ctx().getRequestHeaders(),
        body: JSON.stringify({ path: item.path }),
    }).catch(() => {});
    await loadAll();
}

function download(name, text) {
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function show(title, text) {
    const out = document.getElementById('castgen_output');
    document.getElementById('castgen_output_title').textContent = title;
    out.value = text;
    out.closest('.castgen-output').hidden = false;
}

const el = (tag, props = {}, ...kids) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...kids);
    return node;
};

function lockedNames(id) {
    return Object.values(settings().locks).filter(l => l.cast === id).map(l => l.name).sort((a, b) => a.localeCompare(b));
}

function drawList() {
    const list = document.getElementById('castgen_list');
    if (!list) return;
    const s = settings();
    const select = document.getElementById('castgen_active');
    const entries = sortedCasts();
    select.replaceChildren();
    if (!casts.has(s.activeId)) {
        select.append(el('option', { value: s.activeId, textContent: s.activeId ? 'Unavailable: ' + s.activeId : 'No casts loaded' }));
    }
    for (const [id, cast] of entries) {
        select.append(el('option', { value: id, textContent: castName(id, cast) + ' (' + id + ')' }));
    }
    select.value = s.activeId;
    select.disabled = busy || !entries.length;
    const alias = document.getElementById('castgen_active_macro');
    alias.hidden = casts.has('active');
    list.replaceChildren();
    if (!casts.size) list.append(el('div', { className: 'castgen-empty', textContent: 'No casts loaded.' }));
    for (const [id, cast] of entries.filter(([id]) => id === s.activeId)) {
        const macro = `{{castdice-${id}}}`;
        const on = el('input', { type: 'checkbox', checked: !s.disabled.includes(id), title: 'Roll this cast' });
        on.addEventListener('change', () => {
            s.disabled = s.disabled.filter(x => x !== id);
            if (!on.checked) s.disabled.push(id);
            save();
            drawStatus();
        });
        const button = (label, icon, fn) => {
            const b = el('div', { className: 'menu_button menu_button_icon', title: label }, el('i', { className: `fa-solid ${icon}` }), el('span', { textContent: label }));
            b.addEventListener('click', () => { if (!busy) fn(); });
            return b;
        };
        const source = cast.source === 'imported' && builtins.has(id) ? 'imported, replaces built-in' : cast.source;
        const name = castName(id, cast);
        const buttons = [
            button('Copy macro', 'fa-copy', async () => {
                try {
                    await navigator.clipboard.writeText(macro);
                    toastr.info(`${macro} copied. It rolls this cast whichever cast is selected.`);
                } catch {
                    toastr.info(`Copy ${macro} into a preset.`);
                }
            }),
            button('Save as', 'fa-copy', () => withAction(async () => {
                const label = window.prompt('Name for the new cast', name + ' (copy)');
                if (!label?.trim()) return;
                const copy = await storeNewCast({ ...cast.json, id: uniqueId(id), name: label.trim() });
                toastr.success(copy.name + ' saved');
            })),
            button('Rename', 'fa-pen', () => {
                const label = window.prompt('Cast display name', name);
                if (!label?.trim()) return;
                s.labels = s.labels.filter(x => x.id !== id);
                s.labels.push({ id, name: label.trim() });
                save();
                drawList();
            }),
            button('Preview', 'fa-dice', () => show(`${name}: preview roll (not sent)`, cast.compiled.render(cryptoRandom, { player: ctx().name1 || 'the player' }, { message: lastPlayerMessage(), requested: requestedFor(lastPlayerMessage(), cast), context: recentChatText() }))),
            button('Last roll', 'fa-clock-rotate-left', () => show(`${name}: roll diagnostics`, rollReport(id))),
            button('Export', 'fa-file-export', () => download(`${id}.json`, JSON.stringify({ ...cast.json, name }, null, 1))),
        ];
        if (cast.source === 'imported') buttons.push(button('Delete', 'fa-trash-can', () => withAction(async () => {
            if (!window.confirm('Delete the saved cast "' + name + '"?' + (builtins.has(id) ? ' The built-in version will remain.' : ''))) return;
            await removeImported(id);
            toastr.info('Cast removed');
        })));
        else buttons.push(button('Remove', 'fa-trash-can', () => withAction(async () => {
            if (!window.confirm('Remove the built-in cast "' + name + '" from the list? Restore built-in casts brings it back.')) return;
            await hideBuiltin(id);
            toastr.info('Cast removed from the list');
        })));
        list.append(el('div', { className: 'castgen-cast' },
            el('div', { className: 'castgen-head' },
                el('label', { className: 'checkbox_label' }, on, el('b', { textContent: name })),
                el('small', { textContent: source })),
            lockedNames(id).length ? el('div', { className: 'castgen-desc', textContent: 'Locked to: ' + lockedNames(id).join(', ') }) : '',
            cast.compiled.description ? el('div', { className: 'castgen-desc', textContent: cast.compiled.description }) : '',
            el('div', { className: 'castgen-buttons' }, ...buttons)));
    }
    if (hiddenBuiltins.size) {
        const restore = el('div', { className: 'menu_button menu_button_icon', title: 'Put removed built-in casts back on the list' },
            el('i', { className: 'fa-solid fa-rotate-left' }), el('span', { textContent: `Restore built-in casts (${hiddenBuiltins.size})` }));
        restore.addEventListener('click', () => withAction(async () => {
            settings().hidden = [];
            save();
            await loadAll();
        }));
        list.append(el('div', { className: 'castgen-buttons' }, restore));
    }
    for (const { text, path } of errors) {
        const row = el('div', { className: 'castgen-error', textContent: text });
        if (path) {
            const b = el('div', { className: 'menu_button menu_button_icon', title: 'Remove this saved cast' },
                el('i', { className: 'fa-solid fa-trash-can' }), el('span', { textContent: 'Remove' }));
            b.addEventListener('click', () => withAction(async () => {
                if (!window.confirm('This saved cast no longer loads. Remove it and delete its file?\n' + path)) return;
                await removeBroken(path);
                toastr.info('Cast removed');
            }));
            list.append(el('div', { className: 'castgen-broken' }, row, b));
        } else list.append(row);
    }
    drawStatus();
    drawLock();
}

// Casts locked to characters, like SillyTavern's persona lock: opening a character or group
// chat with a lock selects its cast; one without a lock keeps whatever is selected.
// locks: { 'char:<avatar file>' | 'group:<id>': { cast: '<cast id>', name: '<display name>' } }
function currentCharacter() {
    const c = ctx();
    if (c.groupId) {
        const g = (c.groups || []).find(x => String(x.id) === String(c.groupId));
        return g ? { key: 'group:' + g.id, name: g.name || 'this group' } : null;
    }
    const ch = c.characterId !== undefined && c.characterId !== null ? c.characters?.[c.characterId] : null;
    return ch?.avatar ? { key: 'char:' + ch.avatar, name: ch.name || ch.avatar } : null;
}

function applyLock() {
    const who = currentCharacter();
    if (!who) return;
    const s = settings();
    const lock = s.locks[who.key];
    if (!lock || !casts.has(lock.cast) || s.activeId === lock.cast) return;
    s.activeId = lock.cast;
    save();
    drawList();
    toastr.info(`${castName(lock.cast, casts.get(lock.cast))} selected for ${who.name}`, 'Cast Generator');
}

function drawLock() {
    const box = document.getElementById('castgen_lock');
    if (!box) return;
    box.replaceChildren();
    const s = settings();
    const who = currentCharacter();
    if (!who) {
        box.append(el('small', { textContent: 'Open a character or group chat to lock a cast to it.' }));
        return;
    }
    if (s.locks[who.key] && s.locks[who.key].name !== who.name) {
        s.locks[who.key].name = who.name;
        save();
    }
    const lock = s.locks[who.key];
    const lockedHere = lock && lock.cast === s.activeId;
    const label = lockedHere ? `Locked to ${who.name}` : `Lock to ${who.name}`;
    const icon = lockedHere ? 'fa-lock' : 'fa-lock-open';
    const title = lockedHere
        ? `Opening ${who.name} selects this cast. Click to unlock.`
        : lock && casts.has(lock.cast)
            ? `${who.name} is locked to ${castName(lock.cast, casts.get(lock.cast))}. Click to lock it to the selected cast instead.`
            : `Select this cast whenever ${who.name} is opened.`;
    const b = el('div', { className: 'menu_button menu_button_icon' + (lockedHere ? ' castgen-locked' : ''), title }, el('i', { className: `fa-solid ${icon}` }), el('span', { textContent: label }));
    b.addEventListener('click', () => {
        if (busy || !casts.has(s.activeId)) return;
        if (lockedHere) delete s.locks[who.key];
        else s.locks[who.key] = { cast: s.activeId, name: who.name };
        save();
        drawList();
    });
    box.append(b);
    if (lock && !lockedHere && casts.has(lock.cast)) {
        box.append(el('small', { textContent: ` ${who.name} is locked to ${castName(lock.cast, casts.get(lock.cast))}.` }));
    }
}

// One line under the dropdown saying whether the dice are reaching the prompt.
function drawStatus() {
    const box = document.getElementById('castgen_status');
    if (!box) return;
    const s = settings();
    const id = s.activeId;
    const p = promptStatus.get(id);
    let text;
    let warn = false;
    if (!s.enabled) [text, warn] = ['Roll dice is off, so every cast macro comes out blank.', true];
    else if (casts.has('active')) [text, warn] = ['A cast uses the ID "active", so {{castdice-active}} rolls that cast. Use each cast\'s own macro instead.', true];
    else if (!casts.has(id)) [text, warn] = [casts.size ? 'Pick a cast above.' : 'Import a cast file to start.', true];
    else if (s.disabled.includes(id)) [text, warn] = ['This cast is switched off by its checkbox below.', true];
    else if (!p) text = 'Ready: the dice roll with your next reply.';
    else {
        const at = new Date(p.time).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
        if (p.match === 'exact match' || p.match === 'whitespace-normalized match') text = `Working: dice went out with the last reply (${at}).`;
        else if (p.match.startsWith('intentionally suppressed')) text = `Working: the last reply (${at}) was a quiet scene with nobody new, so it needed no dice.`;
        else [text, warn] = [`The last reply (${at}) had no dice from this cast. Check that {{castdice-active}} is in a prompt your preset has switched on.`, true];
    }
    if (s.enabled && s.aiRead && casts.get(id)?.compiled.takesRequests && readStatus) {
        const r = readStatus;
        const who = r.people?.length ? r.people.map(p => p.who || 'someone').join(', ') : '';
        text += r.state === 'reading' ? ' Reading your message for new characters…'
            : r.state === 'failed' ? ` Reading your last message failed (${r.why}).`
            : r.people.length ? ` Your last message asked for ${r.people.length}: ${who}.` : ' Your last message asked for nobody new.';
        if (r.state === 'failed') warn = true;
    }
    box.textContent = text;
    box.classList.toggle('castgen-warn', warn);
}

function drawProfiles() {
    const select = document.getElementById('castgen_readprofile');
    if (!select) return;
    const s = settings();
    let profiles = [];
    try {
        profiles = ctx().ConnectionManagerRequestService?.getSupportedProfiles?.() ?? [];
    } catch { profiles = []; }
    select.replaceChildren(el('option', { value: '', textContent: 'The current connection' }),
        ...profiles.map(p => el('option', { value: p.id, textContent: p.name || p.id })));
    if (s.readProfile && !profiles.some(p => p.id === s.readProfile)) {
        select.append(el('option', { value: s.readProfile, textContent: '(missing profile)' }));
    }
    select.value = s.readProfile || '';
}

function drawPanel() {
    const html = `
<div class="castgen-settings">
  <div class="inline-drawer">
    <div class="inline-drawer-toggle inline-drawer-header">
      <b>Cast Generator</b>
      <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
    </div>
    <div class="inline-drawer-content">
      <label class="checkbox_label" title="Off: every cast macro comes out blank"><input type="checkbox" id="castgen_enabled"> <span>Roll dice</span></label>
      <label for="castgen_active">Active cast</label>
      <select id="castgen_active" class="text_pole" disabled></select>
      <div class="castgen-hint"><small>The selected cast rolls by itself for every reply, wherever <code>{{castdice-active}}</code> is in your preset. There is nothing to click.</small>
        <i class="castgen-copy fa-solid fa-copy" id="castgen_active_macro" role="button" tabindex="0" title="Copy {{castdice-active}} to paste into a preset"></i></div>
      <div class="castgen-status" id="castgen_status"></div>
      <label class="checkbox_label" title="Before each reply the AI reads your message for the new characters it asks for, and the dice roll a Requested row for each of them. Off: the dice match words in your message instead."><input type="checkbox" id="castgen_airead"> <span>AI reads requests</span></label>
      <label class="checkbox_label" title="Each character card a reply writes goes into this chat's lorebook as an entry of its own, keyed on his name, so it comes back only when he is mentioned. Uses the chat's bound lorebook, or makes one and binds it."><input type="checkbox" id="castgen_cardbook"> <span>Keep cards in the chat's lorebook</span></label>
      <div class="castgen-readwith"><label for="castgen_readprofile"><small>Read with</small></label>
      <select id="castgen_readprofile" class="text_pole" title="A Connection Manager profile for a fast, cheap model is enough for this; the current connection works too."></select></div>
      <div class="castgen-lock" id="castgen_lock"></div>
      <div id="castgen_list"></div>
      <div class="castgen-buttons">
        <div class="menu_button menu_button_icon" id="castgen_import"><i class="fa-solid fa-file-import"></i><span>Import cast file</span></div>
        <div class="menu_button menu_button_icon" id="castgen_reload"><i class="fa-solid fa-rotate"></i><span>Reload casts</span></div>
        <input type="file" id="castgen_file" accept=".json,application/json" hidden>
      </div>
      <div class="castgen-output" hidden>
        <div class="castgen-head"><b id="castgen_output_title"></b><div class="menu_button menu_button_icon" id="castgen_close"><i class="fa-solid fa-xmark"></i></div></div>
        <textarea id="castgen_output" class="text_pole" rows="14" readonly></textarea>
      </div>
    </div>
  </div>
</div>`;
    const host = document.getElementById('extensions_settings2') || document.getElementById('extensions_settings');
    host.insertAdjacentHTML('beforeend', html);
    const s = settings();
    const enabled = document.getElementById('castgen_enabled');
    enabled.checked = s.enabled;
    enabled.addEventListener('change', () => {
        s.enabled = enabled.checked;
        save();
        drawStatus();
    });
    const aiRead = document.getElementById('castgen_airead');
    aiRead.checked = s.aiRead;
    aiRead.addEventListener('change', () => {
        s.aiRead = aiRead.checked;
        save();
        drawStatus();
    });
    const cardBook = document.getElementById('castgen_cardbook');
    cardBook.checked = s.cardBook;
    cardBook.addEventListener('change', () => {
        s.cardBook = cardBook.checked;
        save();
    });
    const readProfile = document.getElementById('castgen_readprofile');
    drawProfiles();
    readProfile.addEventListener('focus', drawProfiles);
    readProfile.addEventListener('change', () => {
        s.readProfile = readProfile.value;
        save();
    });
    const select = document.getElementById('castgen_active');
    select.addEventListener('change', () => { if (!busy && casts.has(select.value)) selectCast(select.value); });
    const activeMacro = document.getElementById('castgen_active_macro');
    async function copyActive() {
        if (casts.has('active')) return;
        try {
            await navigator.clipboard.writeText('{{castdice-active}}');
            toastr.info('{{castdice-active}} copied');
        } catch {
            toastr.info('Copy {{castdice-active}} into your preset.');
        }
    }
    activeMacro.addEventListener('click', copyActive);
    activeMacro.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); copyActive(); } });
    const file = document.getElementById('castgen_file');
    document.getElementById('castgen_import').addEventListener('click', () => { if (!busy) file.click(); });
    file.addEventListener('change', async () => {
        const f = file.files?.[0];
        file.value = '';
        if (!f) return;
        await withAction(async () => {
            const c = await importFile(f);
            toastr.success(`Use {{castdice-${c.id}}} or the active cast macro in a prompt`, `${c.name} imported`);
        });
    });
    document.getElementById('castgen_reload').addEventListener('click', () => withAction(async () => {
        await loadAll();
        toastr.info(`${casts.size} cast${casts.size === 1 ? '' : 's'} loaded`);
    }));
    document.getElementById('castgen_close').addEventListener('click', () => {
        document.querySelector('.castgen-output').hidden = true;
    });
}

jQuery(async () => {
    settings();
    drawPanel();
    try {
        await loadAll();
    } finally {
        busy = false;
        applyLock();
        drawList();
    }
    const { eventSource, eventTypes } = ctx();
    eventSource.on(eventTypes.GENERATION_STARTED, generationStarted);
    for (const event of [eventTypes.GENERATION_ENDED, eventTypes.GENERATION_STOPPED, eventTypes.CHAT_CHANGED]) {
        if (event) eventSource.on(event, generationFinished);
    }
    if (eventTypes.GENERATION_STOPPED) eventSource.on(eventTypes.GENERATION_STOPPED, generationStopped);
    eventSource.on(eventTypes.CHAT_COMPLETION_PROMPT_READY, noteSent);
    if (eventTypes.MESSAGE_RECEIVED) eventSource.on(eventTypes.MESSAGE_RECEIVED, replyReceived);
    if (eventTypes.CHAT_CHANGED) eventSource.on(eventTypes.CHAT_CHANGED, () => { applyLock(); drawList(); });
    const chat = document.getElementById('chat');
    if (chat) keepDropDowns(chat, {
        swipeOf: mes => ctx().chat?.[mes.getAttribute('mesid')]?.swipe_id ?? 0,
        writing: () => document.body.dataset.generating === 'true',
    });
    jQuery(document).on('input', '#experimental_macro_engine', () => setTimeout(registerAll));
});
