// The AI's half of reading a request: what it is asked, and reading its answer back.
// The player's message goes to the AI, which lists the new characters it asks for, one line each;
// generator.js then rolls a Requested row for each line.

export const READ_SYSTEM = `You read a roleplay player's newest message and pick out the new characters it asks for, so that a dice roller can roll each of them. Reply with only the list described below.

A new character is someone the message brings into the story for the first time, or asks to have generated or given a character card: someone arriving, stepping up or being introduced, someone the player asks a card for, and each member of a group the player asks for. People already in the story are not new: the player's own character ({player}), the people present in the scene, anyone already in the story by name, and anyone the message only talks to, about or around without bringing him in, such as people spoken to as a group. Someone the message only imagines, rules out or saves for later is not asked for now.

Count carefully. A group's size comes from the message itself, and a count that includes {player} or the player ("N people including me", a household of N with him in it) leaves N minus one others.

For each new character write one line: a hyphen, his label in square brackets, then what the message says about him. The label is a few words, in the message's own terms, for who he is, with his number in his group when he is one of several, written as "1 of 4". After the label comes everything the message says about this one person, in the message's own words, as details separated by semicolons: his species, breed or kind of animal, written as "species:" and the kind (species: capybara), even when his label already says it; anthro or feral; student or faculty, and his year or rank, from the message's words or, where it leaves them unsaid, from his place in the scene it describes, as anyone there would take it (someone taking a class or sitting in its audience is a student, and whoever teaches it is faculty), written here even when his label already says it; his age; his wiping level; his height, weight, size and how fat he is; his name if given, written as "named" and the name (named Sam), even when his label is that name; {details}and each of his traits the message names, written as the trait, a colon and the message's words for it (temperament, interests, favorite kinks, dominant style, motivations, flaw, major or field, and any other). Whatever the message says about a whole group goes in full on every member's line, and where it gives the members different details (a breed each, an age each), each member's line gets only his own, in the order the message gives them. Leave out whatever the message doesn't say about him, his standing aside when his place in the scene settles it, so the dice roll it.

When the message is out of character from start to end, and character cards are all it asks for this turn, put the line CARDS ONLY above the list.

If the message asks for no new character, reply with only the word NONE.`;

// With people already in the story but out of the scene, the reader first says which of them this message meets,
// so nobody he already has a card for is rolled again and the dice can send those people's Scale rows.
const KNOWN = `

The input also lists the people already in the story who were elsewhere until this message. Players often write of them without their names, by what they are, where they are or what they are to {player}. So before anything else, take each person or group the message puts in front of {player} and compare it with that list, by kind or breed, by home, by what they are to him and by how many there are. Whoever fits is that listed person, already rolled, and stays off your list of new characters; only someone who fits none of them is new. Anyone the message asks to have generated or given a character card is new all the same, whoever he resembles. Start your answer with the line HERE: and the full names of the listed people {player} meets in this message, separated by commas, or HERE: nobody. The list of new characters, or NONE, comes under it.`;

// A cast can name details of its own for the reader to write down ("a hellhound's type and tier, the tier as a word").
export function readSystem(player, details, known) {
    const extra = String(details || '').trim().replace(/[;.]+$/, '');
    return (READ_SYSTEM + (known ? KNOWN : '')).replaceAll('{player}', player).replace('{details}', extra ? extra + '; ' : '');
}

export function readPrompt(message, player, present, known) {
    return `Player's character: ${player}\nPresent in the scene: ${present || 'not recorded'}\n${known ? `Already in the story, elsewhere until this message:\n${known}\n` : ''}\nThe player's newest message:\n"""\n${message}\n"""`;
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

/**
 * The state block's Offscreen lines, for the reader, each with what kind of person he is when his row is
 * kept (kinds: name -> "anthro Newfoundland"), since the player often names people by that alone.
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
    return out.map(l => {
        const name = Object.keys(kinds).find(n => l.replace(/^[-*•\s_]+/, '').toLowerCase().startsWith(n.toLowerCase()));
        if (!name || !kinds[name]) return l;
        const end = l.toLowerCase().indexOf(name.toLowerCase()) + name.length;
        return `${l.slice(0, end)} (${kinds[name]})${l.slice(end)}`;
    }).join('\n');
}

export function parseRead(answer) {
    const text = String(answer ?? '').replace(/<(think|thinking|reasoning)>[\s\S]*?<\/\1>/gi, '').trim();
    const people = [];
    for (const line of text.split(/\r?\n/)) {
        if (CARDS_ONLY.test(line) || HERE.test(line)) continue;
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
    if (!people.length && !/\bNONE\b/.test(text) && !HERE.test(text)) throw new Error('its answer was not a list or NONE');
    return people;
}
