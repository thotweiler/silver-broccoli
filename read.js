// The AI's half of reading a request: what it is asked, and reading its answer back.
// The player's message goes to the AI, which lists the new characters it asks for, one line each;
// generator.js then rolls a Requested row for each line.

export const READ_SYSTEM = `You read a roleplay player's newest message and pick out the new characters it asks for, so that a dice roller can roll each of them. Reply with only the list described below.

A new character is someone the message brings into the story for the first time, or asks to have generated or given a character card: someone arriving, stepping up or being introduced, someone the player asks a card for, and each member of a group the player asks for. People already in the story are not new: the player's own character ({player}), the people present in the scene, anyone already in the story by name, and anyone the message only talks to, about or around without bringing him in, such as people spoken to as a group. Someone the message only imagines, rules out or saves for later is not asked for now.

Count carefully. A group's size comes from the message itself, and a count that includes {player} or the player ("N people including me", a household of N with him in it) leaves N minus one others.

For each new character write one line: a hyphen, his label in square brackets, then what the message says about him. The label is a few words, in the message's own terms, for who he is, with his number in his group when he is one of several, written as "1 of 4". After the label comes everything the message says about this one person, in the message's own words, as details separated by semicolons: his species, breed or kind of animal, written as "species:" and the kind (species: capybara), even when his label already says it; anthro or feral; student or faculty, and his year or rank, from the message's words or, where it leaves them unsaid, from his place in the scene it describes, as anyone there would take it (someone taking a class or sitting in its audience is a student, and whoever teaches it is faculty), written here even when his label already says it; his age; his wiping level; his height, weight, size and how fat he is; his name if given, written as "named" and the name (named Sam), even when his label is that name; {details}and each of his traits the message names, written as the trait, a colon and the message's words for it (temperament, interests, favorite kinks, dominant style, motivations, flaw, major or field, and any other). Whatever the message says about a whole group goes in full on every member's line, and where it gives the members different details (a breed each, an age each), each member's line gets only his own, in the order the message gives them. Leave out whatever the message doesn't say about him, his standing aside when his place in the scene settles it, so the dice roll it.

When the message is out of character from start to end, and character cards are all it asks for this turn, put the line CARDS ONLY above the list.

If the message asks for no new character, reply with only the word NONE.`;

// A cast can name details of its own for the reader to write down ("a hellhound's type and tier, the tier as a word").
export function readSystem(player, details) {
    const extra = String(details || '').trim().replace(/[;.]+$/, '');
    return READ_SYSTEM.replaceAll('{player}', player).replace('{details}', extra ? extra + '; ' : '');
}

export function readPrompt(message, player, present) {
    return `Player's character: ${player}\nPresent in the scene: ${present || 'not recorded'}\n\nThe player's newest message:\n"""\n${message}\n"""`;
}

const CARDS_ONLY = /^\W*cards only\W*$/i;

/** Whether the reader marked the message as a request for cards and nothing else. */
export function saidCardsOnly(answer) {
    return String(answer ?? '').replace(/<(think|thinking|reasoning)>[\s\S]*?<\/\1>/gi, '').split(/\r?\n/).some(l => CARDS_ONLY.test(l));
}

export function parseRead(answer) {
    const text = String(answer ?? '').replace(/<(think|thinking|reasoning)>[\s\S]*?<\/\1>/gi, '').trim();
    const people = [];
    for (const line of text.split(/\r?\n/)) {
        if (CARDS_ONLY.test(line)) continue;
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
    if (!people.length && !/\bNONE\b/.test(text)) throw new Error('its answer was not a list or NONE');
    return people;
}
