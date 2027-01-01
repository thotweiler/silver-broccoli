import { isCardLine } from './edit.js';

// The AI's half of reading a request: what it is asked, and reading its answer back.
// The player's message goes to the AI, which lists the new characters it asks for, one line each;
// generator.js then rolls a Requested row for each line.

export const READ_SYSTEM = `You read a roleplay player's newest message and pick out the new characters it asks for, so that a dice roller can roll each of them. Reply with only the list described below.

A new character is someone the message brings into the story for the first time, or asks to have generated or given a character card: someone arriving, stepping up or being introduced, someone the player asks a card for, and each member of a group the player asks for. People already in the story are not new: the player's own character ({player}), the people present in the scene, anyone already in the story by name, and anyone the message only talks to, about or around without bringing him in, such as people spoken to as a group. Someone the message only imagines, rules out or saves for later is not asked for now.

Count carefully. A group's size comes from the message itself, and a count that includes {player} or the player ("N people including me", a household of N with him in it) leaves N minus one others.

For each new character write one line: a hyphen, his label in square brackets, then what the message says about him. The label is a few words, in the message's own terms, for who he is, with his number in his group when he is one of several, written as "1 of 4". After the label comes everything the message says about this one person, in the message's own words, as details separated by semicolons: his species, breed or kind of animal, written as "species:" and the kind (species: capybara), even when his label already says it; anthro or feral; student or faculty, and his year or rank, from the message's words or, where it leaves them unsaid, from his place in the scene it describes, as anyone there would take it (someone taking a class or sitting in its audience is a student, and whoever teaches it is faculty), written here even when his label already says it; his age; his wiping level; his height, weight, size and how fat he is; his name if given, written as "named" and the name (named Sam), even when his label is that name; {details}and each of his traits the message names, written as the trait's bare name, a colon and what the message names for it, in the same form when the message wants it on top of whatever the dice roll (temperament, interests, favorite kinks, dominant style, motivations, flaw, major or field, and any other). A trait the message shows instead of naming it is written in that same form, besides the message's own words for it: any play, mess or gear it has him in or at is among his favorite kinks (a wolf strolling past in a loaded diaper: favorite kinks: diaper play), and a pastime it has him at is among his interests.{kinks} A thing the message rules out for him is written as "not:" and its name (not: Samoyed). Whatever the message says about a whole group goes in full on every member's line, and where it gives the members different details (a breed each, an age each), each member's line gets only his own, in the order the message gives them. Something the message gives to one or some of a group while leaving open which of them ("one of them", "any two of you") goes on a line of its own under the members' lines, and only there: a hyphen, the word ANY, how many of them get it, the word OF, the label of each one it could go to in its square brackets, a colon, and then the details in the form above, such as "- ANY 1 OF [roommate 1 of 3] [roommate 2 of 3] [roommate 3 of 3]: favorite kinks: mind games, maw play". The dice pick who gets it. Leave out whatever the message doesn't say about him, his standing aside when his place in the scene settles it, so the dice roll it.

When the message is out of character from start to end, and character cards are all it asks for this turn, put the line CARDS ONLY above the list.

If the message asks for no new character, reply with only the word NONE.`;

// With people already in the story but out of the scene, the reader first says which of them this message meets,
// so nobody he already has a card for is rolled again and the dice can send those people's Scale rows.
const KNOWN = `

The input also lists the people already in the story who were elsewhere until this message. Players often write of them without their names, by what they are, where they are or what they are to {player}. So before anything else, take each person or group the message puts in front of {player} and compare it with that list, by kind or breed, by home, by what they are to him and by how many there are. Whoever fits is that listed person, already rolled, and stays off your list of new characters; only someone who fits none of them is new. Anyone the message asks to have generated or given a character card is new all the same, whoever he resembles. Start your answer with the line HERE: and the full names of the listed people {player} meets in this message, separated by commas, or HERE: nobody. The list of new characters, or NONE, comes under it.`;

// People with character cards, when the message may be about those cards. Its lines are read back by edit.js.
const CARDED = `

The input also lists people who already have character cards, each with what he is and, where it is known, what {player}'s player asked for when he was made. Whoever the message names from that list is that person, a "new card" for him included: he already exists, so he gets no line in the list of new characters. When the message asks for something to be done with his card, write one of these two lines for him under that list, with his full name in the square brackets:

- CHANGE [full name]: for a message that wants his card to say something else, or wants his card itself. After the colon comes each thing to change, separated by semicolons, as one of four words, the card's own name for the line, a colon and the message's words: add (add interests: chess) puts something more in a line that is a list, remove (remove interests: chess) takes something out of one, set (set age: 27) has a line say this in place of what it says, and reroll (reroll temperament) has the dice roll that one line again. When he is to be handed over as he is, nothing comes after the colon.
- REROLL [full name]: for a message that wants somebody else in his place, rolled from scratch. After the colon come the details the new one has to have, written like a new character's: everything the list says he was asked for as, and where it doesn't say, his form, the kind of animal his breed belongs to (species: dog), his standing and his field; with what the message changes about any of that, and what it rules out as "not:" and its name.

These lines are only for what the message asks of the cards themselves. What it has happen to someone in the story asks for none. Changing cards and rerolling people count as asking for character cards when you decide on the line CARDS ONLY, and so does a message that only talks to you about a card that is missing or wrong. When the input also gives the message before this one, that one has been answered and asks for nothing again; it is there to show what the newest one means, such as what a card that never came was to say. The word NONE stands only for a message that asks for no new character and nothing of the cards.`;

// A cast can name details of its own for the reader to write down ("a hellhound's type and tier, the tier as a word").
export function readSystem(player, details, known, kinks, carded) {
    const extra = String(details || '').trim().replace(/[;.]+$/, '');
    // With cards to change in the message, a card asked for someone who has one isn't a new character.
    const met = carded ? KNOWN.replace('Anyone the message asks to have generated or given a character card is new all the same, whoever he resembles.', 'Somebody else the message asks to have generated or given a character card is new all the same, whoever he resembles.') : KNOWN;
    return (READ_SYSTEM + (known ? met : '') + (carded ? CARDED : '')).replaceAll('{player}', player).replace('{details}', extra ? extra + '; ' : '')
        .replace('{kinks}', kinks?.length ? ` The dice have these favorite kinks: ${kinks.join(', ')}. When what the message names or shows is one of these, write it by this name.` : '');
}

export function readPrompt(message, player, present, known, carded, before) {
    return `Player's character: ${player}\nPresent in the scene: ${present || 'not recorded'}\n${known ? `Already in the story, elsewhere until this message:\n${known}\n` : ''}${carded ? `People with character cards:\n${carded}\n` : ''}${before ? `\nThe player's message before it, already answered:\n"""\n${before}\n"""\n` : ''}\nThe player's newest message:\n"""\n${message}\n"""`;
}

const CARDS_ONLY = /^\W*cards only\W*$/i;

/** Whether the reader marked the message as a request for cards and nothing else. */
export function saidCardsOnly(answer) {
    return String(answer ?? '').replace(/<(think|thinking|reasoning)>[\s\S]*?<\/\1>/gi, '').split(/\r?\n/).some(l => CARDS_ONLY.test(l));
}

const HERE = /^[\s*_-]*HERE[*_]*:[*_]*[ \t]*(.*)$/im;
const hasName = (text, name) => new RegExp(`(?<![\\p{L}\\p{N}])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'iu').test(text);

/** Which of these names the reader's HERE line gives: by full name, or by a first name only one of them has. */
export function saidHere(answer, names) {
    let line = String(answer ?? '').replace(/<(think|thinking|reasoning)>[\s\S]*?<\/\1>/gi, '').match(HERE)?.[1] ?? '';
    const out = names.filter(n => hasName(line, n));
    for (const n of out) line = line.replace(new RegExp(n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '');
    const first = n => n.split(/\s+/)[0];
    const rest = names.filter(n => !out.includes(n));
    return [...out, ...rest.filter(n => first(n).length > 1 && hasName(line, first(n)) && rest.filter(m => first(m).toLowerCase() === first(n).toLowerCase()).length === 1)];
}

/** What an Offscreen line says of somebody whose card was made before the story got to him. */
export const UNSEEN = 'yet to come into the story';

/**
 * The state block's Offscreen lines, for the reader, each with what kind of person he is when his row is
 * kept (kinds: name -> "anthro Newfoundland"), since the player often names people by that alone. Somebody
 * yet to come into the story has his card and his row all the same, so the reader isn't told that part: it
 * would take him for a new character and have him rolled again.
 */
export function offscreenPeople(state, kinds = {}) {
    const lines = String(state ?? '').split('\n');
    const at = lines.findIndex(l => /^[ \t]*[*_]{0,2}Offscreen[*_]{0,2}:/i.test(l));
    if (at < 0) return '';
    const inline = lines[at].slice(lines[at].indexOf(':') + 1).replace(/^[*_]+/, '').trim();
    const out = /\p{L}/u.test(inline) ? ['- ' + inline] : [];
    for (const l of lines.slice(at + 1)) {
        if (!/^[ \t]*[-*•]/.test(l)) break;
        if (/\p{L}/u.test(l)) out.push(l.trim());
    }
    return out.map(line => {
        const l = line.replace(new RegExp(`(:\\s*)${UNSEEN}[\\s;,.]*`, 'i'), '$1').trimEnd();
        const name = Object.keys(kinds).find(n => l.replace(/^[-*•\s_]+/, '').toLowerCase().startsWith(n.toLowerCase()));
        if (!name || !kinds[name]) return l;
        const end = l.toLowerCase().indexOf(name.toLowerCase()) + name.length;
        return `${l.slice(0, end)} (${kinds[name]})${l.slice(end)}`;
    }).join('\n');
}

const COUNTS = { a: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };
const SHARE = new RegExp(`^[\\s*_•–-]*ANY[ \\t]+(\\d{1,2}|${Object.keys(COUNTS).join('|')})[ \\t]+OF\\b[*_]*[ \\t]*(.*\\S)[ \\t]*$`, 'i');

/**
 * The reader's ANY lines: what the message gives to some of a group without settling which of them.
 * One { count, who: the labels it could go to, text } each.
 */
export function saidShares(answer) {
    const out = [];
    for (const line of String(answer ?? '').replace(/<(think|thinking|reasoning)>[\s\S]*?<\/\1>/gi, '').split(/\r?\n/)) {
        const m = line.match(SHARE);
        if (!m) continue;
        const who = [];
        let rest = m[2];
        for (let l; (l = rest.match(/^(?:[\s,;&]|and\b|or\b)*\[([^\]]{1,80})\]/i)); rest = rest.slice(l[0].length)) who.push(l[1].trim());
        if (!who.length) rest = rest.replace(/^[^:;]*:/, '');
        rest = rest.replace(/^[\s:;,*–—-]+/, '').replace(/\s*\*+$/, '');
        if (rest) out.push({ count: COUNTS[m[1].toLowerCase()] ?? Number(m[1]), who, text: rest });
    }
    return out;
}

/**
 * The people with each ANY line given to whoever the dice pick, afresh every roll. Two such lines go to
 * different people while there are any left. `picked` on a person is what he was picked for.
 */
export function dealShares(people, shares, rng = Math.random, max = Infinity) {
    const out = people.map(p => ({ ...p }));
    const had = new Set();
    const plain = s => s.toLowerCase().replace(/\s+/g, ' ').trim();
    for (const { count, who, text } of shares || []) {
        const rolled = out.slice(0, max);
        const named = rolled.filter(p => p.who && who.some(w => plain(w) === plain(p.who) || (p.replaces && plain(w) === plain(p.replaces))));
        const pool = named.length ? named : rolled;
        for (let n = Math.min(count, pool.length); n > 0; n--) {
            const fresh = pool.filter(p => !had.has(p));
            const free = fresh.length ? fresh : pool.filter(p => !p.picked?.includes(text));
            if (!free.length) break;
            const p = free[Math.floor(rng() * free.length)];
            p.text = [p.text, text].filter(Boolean).join('; ');
            p.picked = [...(p.picked || []), text];
            had.add(p);
        }
    }
    return out;
}

// The dice match "favorite kinks: a, b". A reader that says he gets them on top of the rolled ones, or
// writes the list some other way ("3 extra kinks (a, b)"), means that same list.
const TRAIT = '(?:favou?rite\\s+)?(?:kinks|fetishes)|interests|hobbies|temperaments?|personality(?:\\s+traits)?|dom(?:inant|inance|ination)?\\s+styles?|motivations|goals';
const ON_TOP = /\s*[,(]?\s*\b(?:in addition to|additional to|added to|on top of|besides|beyond|over and above|alongside|along with|together with|as well as|aside from|apart from|plus)\s+(?:what(?:ever)?|anything|everything|those|the|his|their|any)\b[^;:,()]{0,40}?\b(?:roll(?:s|ed)?|dice(?:\s+(?:gives?|picks?|chooses?))?|random\s+ones?|randomly\s+(?:chosen|picked))\b(?:\s+(?:ones?|for him|him|on him|already|kinks|interests))*(?:\s*\))?/gi;
const LABEL_TAIL = new RegExp(`^([^:;]*\\b(?:${TRAIT}))\\s*(?:\\([^)]*\\)|,?\\s[^:;,]{1,40})\\s*:`, 'i');
const LIST_AFTER = new RegExp(`^([^:;]*?\\b(?:${TRAIT}))\\s*(?:[–—]|-\\s|\\bof\\b|\\()\\s*([^:;]+?)\\)?$`, 'i');
const HAS_TRAIT = new RegExp(`^(?:also\\s+)?(?:has|have|gets?|given|with)\\s+(?:(?:the|these|those|following|additional|extra|more|bonus|specific|two|three|four|five|\\d+)\\s+)*(${TRAIT})\\s+(?!and\\b|that\\b|which\\b|as\\b|for\\b)([^:;]+)$`, 'i');

export function plainTraits(text) {
    return String(text ?? '').split(/([;\n])/).map(d => {
        const one = d.replace(ON_TOP, '').trim();
        return /^[;\n]?$/.test(d) ? d : ' ' + one.replace(LABEL_TAIL, '$1:').replace(LIST_AFTER, '$1: $2').replace(HAS_TRAIT, '$1: $2');
    }).join('').trim();
}

export function parseRead(answer) {
    const text = String(answer ?? '').replace(/<(think|thinking|reasoning)>[\s\S]*?<\/\1>/gi, '').trim();
    const people = [];
    for (const line of text.split(/\r?\n/)) {
        if (CARDS_ONLY.test(line) || HERE.test(line) || SHARE.test(line) || isCardLine(line)) continue;
        const m = line.match(/^\s*(?:[-*•–]|\d{1,2}[.)])\s+(.*\S)\s*$/);
        if (!m) continue;
        let rest = m[1].replace(/^\*+\s*/, '').trim();
        let who = '';
        const label = rest.match(/^\[([^\]]{1,80})\]\s*[:–—-]?\s*/);
        if (label) {
            who = label[1].trim();
            rest = rest.slice(label[0].length).replace(/^\*+\s*[:–—-]?\s*/, '').trim();
        }
        rest = rest.replace(/\s*\*+$/, '');
        if (who || rest) people.push({ who, text: rest });
    }
    // A group with nothing said about its members but an ANY line can come back as that line alone.
    if (!people.length) for (const who of new Set(saidShares(answer).flatMap(s => s.who))) people.push({ who, text: '' });
    if (!people.length && !/\bNONE\b/.test(text) && !HERE.test(text) && !text.split(/\r?\n/).some(isCardLine)) throw new Error('its answer was not a list or NONE');
    return people;
}
