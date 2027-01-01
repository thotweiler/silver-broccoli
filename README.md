# Cast Generator

Rolls new-character dice for SillyTavern in JavaScript instead of with `{{random}}` macros in a
preset. Each cast file becomes one macro, `{{castdice-<id>}}`, that writes a fresh dice block every
time SillyTavern builds the prompt, and `{{castdice-active}}` rolls whichever cast is selected.
A cast can be anything: a university, a city, a ship's crew, a fantasy kingdom. Keep one cast per
setting and switch between them in the panel.

## Install

1. In SillyTavern, open Extensions → Install extension and paste this repository's URL
   (or copy this folder into `SillyTavern/data/default-user/extensions/`).
2. Reload SillyTavern. "Cast Generator" appears in the Extensions panel.
3. **Import cast file** for each cast you use, pick one under **Active cast**, and put
   `{{castdice-active}}` in your preset where the dice should go.

The extension ships with no casts of its own. A cast you import is saved in SillyTavern's user
files and stays until you delete it.

## Panel

- **Roll dice**: off makes every cast macro come out blank.
- **Active cast** selects a saved cast. The selection is remembered in SillyTavern settings.
- `{{castdice-active}}` rolls the selected cast by itself every time SillyTavern builds a prompt. Put it in your preset once; switching casts, switching presets and restarting SillyTavern need nothing else. The copy icon beside it only copies the macro.
- The status line under the dropdown says whether the dice went out with the last reply, whether that reply was a quiet scene that needed none, or whether the prompt had no dice from the selected cast (usually a preset without the macro, or with its prompt switched off).
- **Lock to <character>** ties the selected cast to the character or group chat that's open, the way SillyTavern locks a persona to a character: opening that character again selects its cast by itself, and a character without a lock keeps whatever is selected. Click it again to unlock; locking a character to another cast replaces its old lock. A cast's card lists the characters locked to it, and deleting an imported cast drops its locks.
- **Copy macro** copies the selected cast's own `{{castdice-<id>}}` macro, which rolls that cast whichever one is selected.
- The checkbox by the cast's name turns that one cast off.
- **Import cast file** saves a cast and selects it. If the ID is already taken, a numbered ID is assigned instead of overwriting the saved cast.
- **Save as** duplicates the selected cast under a new name and ID.
- **Rename** changes its display name without changing the macro ID.
- **Preview** rolls once and shows it. Nothing is sent.
- **Last roll** shows the dice that went out with the last reply.
- **Export** saves the cast file.
- **Delete** removes an imported cast after confirmation.
- A saved cast that no longer loads (an older cast this version rejects) is listed by its file with
  the reason and a **Remove** button, which drops it from the list and deletes its file. A saved
  cast whose file is already gone drops off the list by itself.
- **Reload casts** rereads the files after you edit them.
- **AI reads requests** (on by default): before each reply, the AI reads your message for the new
  characters it asks for, and the dice roll a Requested row for each of them. Off, the dice match
  words in your message instead (below).
- **Read with** picks the connection that does that reading: the current one, or any Connection
  Manager profile. A fast, cheap model is plenty; the narrator's own model with high reasoning
  works too, but adds its thinking time to every reply.

### Requests for cards alone (1.37.0)

The dice hold nearly all of a character card, so a message that asks for nothing else is answered from
a small prompt of its own: the new rows, the card form the preset already gives its narrator (its
`<npc>` block that starts with `Row: [`, and the lines about cards right after it), the character
card's description and scenario, and the message. That takes the place of the whole preset for that one
reply. The model writes only what a row can't give (Current status, Appearance, History), the dice fill
in the rest, and the cards go to the chat's lorebook as always. Streaming, swipes, Stop and regex
scripts work as in any reply, and the last `<state>` block is carried on under the cards, with each new
man's line under Offscreen saying he is yet to come into the story (1.40.1).

- A message counts when the AI that reads requests marks it `CARDS ONLY`, or when it says so itself: out
  of character, asks for cards, and says that's all it wants. A message with a scene in it gets the
  whole preset. So does one asking for somebody the dice couldn't roll, and any preset with no card form.
- A card that comes back missing, cut off or as stray characters is asked for once more, by itself. If
  that fails too, the card is made from what the dice hold and a warning says so. A card asked for along
  with a scene and left out of the reply is asked for the same way.
- **Last roll** shows how large the latest card request was and what it took the place of.

### Replies left in the reasoning

A model ends its reasoning with a token of its own, which a preset can't write for it. When it leaves that
token out, the whole reply is filed as reasoning and the chat gets an empty message. The extension then
moves the reply, word for word, from after the preset's line `Notes done.` into the chat (1.36.0). The planning notes stay in the
reasoning, and cards and the state block are then handled as in any reply. When the notes never came to
that line, a whole scene after them is moved the same way, from its header to the end of its state block
(1.39.1). A reply that arrived normally is never touched, and neither is reasoning where the model is
still arguing over a draft.

### The story state, with its tags or without (1.43.0)

The state block opens with its `As of:` line, has `Present:` under it, and runs to the end of the reply. The
narrator puts `<state>` and `</state>` around it, and a reply can come with either or both left out. The
extension finds the block by those first lines (`state.js`), so the scene's people, sizes and encounter pool
are read from it all the same. The reply itself stays as it was written.

### Built-in casts

A cast listed in `casts/index.json` loads for everyone who installs this copy of the extension.
The list is empty here. A built-in cast can be taken off the list with **Remove**, and
**Restore built-in casts** brings removed ones back. An imported cast with the same ID as a
built-in one replaces it.

## Cast files

```json
{
  "format": "cast-generator/1",
  "id": "my-setting",
  "name": "My Setting",
  "description": "What this cast rolls.",
  "layout": [ "...lines of the block..." ],
  "generators": { "...named rolls..." }
}
```

`layout` is the block, one entry per line. A text entry is written as-is, with `{name}` replaced
by a roll of that generator. A repeat entry writes several items on one line:

```json
{ "repeat": 3, "prefix": "Dog breed: ", "item": "{ordinal}: {catDogBreed}", "join": " | " }
```

Inside a repeat, `{i}` is 1, 2, 3 and `{ordinal}` is 1st, 2nd, 3rd. `{{double braces}}` are left
for SillyTavern, so its own macros still work in a cast.

Generator types:

- `list`: one item. `items` is a list (all equal) or an object of weights,
  e.g. `{"student": 5, "professor": 1}`. With `"template": true` an item can roll other
  generators, e.g. `"{hellhoundBase} hellhound"`.
- `range`: a whole number from `from` to `to`, optionally in steps of `step`.
- `choose`: `count` different items, joined `a, b and c` with `"join": "and"`. `exclusive` lists
  groups that never come up together. `suffix` adds text to particular items, and can roll,
  e.g. `" at {hyperTimes} times their weight a day"`.
- `species`: `items` maps each species to a weight per form, e.g. `{"anthro": 11, "feral": 11}`;
  the result is `{form} {species}`. `expand` rolls a base for species that need one.
- `bySpecies` (1.43.0): an item from a list of the row's own species, such as his coloring: `items` maps each
  species to a list or an object of weights, and an item can roll other generators. `format` is the text it goes
  in (`" | Coloring: {it}"`), so a row with nothing to say shows nothing. It comes after the species in the row's
  text. A species without a list, a kind the cast has no rows for, and a row with a mark named in `unless` (a
  hellhound who is black all over) get nothing. A request's `fix` stands for anyone.
- `body`: sizes worked out from a rolled weight. `weight` names the generator that rolls it.
  The box (height x width x length) holds `weight / density` cubic feet. `width` and `length`
  are each divided by height, either one number or `[[weight, value], ...]` points with a smooth
  line between them. `vary` lets each body differ by up to that fraction. `parts` are fractions of
  height (paw, head). `"like": "otherBody"` copies another body's rules, so several share one set.
  `"source": "someList"` takes a ready-made size line from a list instead of working one out.
  `fits` adds how the body compares to the player, measured against `player.height` at the top
  of the cast file, with `{player}` filled in from your persona's name. Each part has a `takes`:
  `reach` (where he comes up to), `into` (a crack, armpit or fupa: how far in he goes, by its
  `depth`, plus "all of him lengthwise" when its `length` is longer than he is), `mouth`, `hole`,
  `cover` (hands, footpaws, balls), `cock` (its `length` and `thickness`), or `gas`, `liquid`
  and `solid` for what comes out, sized by `per`: the liters a 155 lb body puts out at once,
  scaled by the body's weight. Sizes are fractions of the body's height, width or length; give
  more than one to add them together (`{"height": 0.36, "width": 0.15}`), for something like how
  much of the player a sitter covers, which grows with both. `along` (1.19.0) says where each part
  of a long body sits along it, in feet from its front end: its `marks` are a list of
  `{"name": "head", "to": {...}}`, `{"name": "belly", "from": {...}, "to": {...}}` or
  `{"name": "tail root", "at": {"length": 1}}`, giving "along his length from his nose (head to
  2 ft 1 in; belly from 4 ft 3 in to 9 ft 6 in; tail root at 12 ft 2 in)".

`"drop": {"mark": ["item", ...]}` (1.20.0) leaves those items out of a roll on a row that carries
the mark (a roll with `"marks"` sets it): a cosmic cat's row drops magical majors and hobbies. The roll
is made again until it holds none of them, so the rest keep their weights.

`"itemMarks": {"item": ["mark", ...]}` (1.35.0), on a list or choose generator, sets a mark only when
that item rolls, so a later roll in the same row can `drop` what would contradict it: a speech
register with `"itemMarks": {"formal": ["formal"]}` and a manner with `"drop": {"formal":
["nicknaming"]}` never give one person a formal register and a nicknaming habit. The marking roll
has to come before the dropping one in the row's text.

`"unique": "line"` keeps a list from repeating within one line (1st, 2nd and 3rd differ) and
`"unique": "render"` keeps it from repeating anywhere in the block (names). When a list is shorter
than the line, it starts over.

`"spread": "favorite kinks"` (1.40.0), on a `choose` generator with `"once": "line"`, keeps the people of
one block apart: each row takes items no other row of that block has while there are enough of them left,
and after that as few repeats as it can, so four roommates rolled together come out with different
favorites. The next block starts over. Generators with the same word share one count (an anthro's list and
a feral's of the same things). What a message names for somebody is kept for him, whoever is
rolled first, and what it rules out for him (`not: golf`) is left out of his roll. Weights still decide between the items left, so over many blocks
each item comes up about as often as without it.

Weights are relative: an item at 10 comes up twice as often as one at 5.

### Body shapes and "next to" lists

A `body` generator works sizes out from a rolled weight. Its settings sit in the generator itself:

- `density`: pounds per cubic foot of the height x width x length box. Lower it to make everyone
  bigger for the same weight.
- `width`: width divided by height, one number or `[[weight, value], ...]` points with a smooth
  line between them. Higher means more of the weight goes into width instead of height.
- `length`: length divided by height.
- `vary`: how far one body can differ from those (0.08 = 8%).
- `parts`: paw and head as fractions of height.
- `fits`: the "next to" list, worked out against `player.height` (and `player.weight`, if set)
  at the top of the cast: where the player comes up to on him, what of the player each part takes
  in, and how big what comes out of him is against the player. Raise a part's number and it comes
  out bigger against the player at the same body size.

`ladders` at the top of a cast file replace the built-in comparison wording, one list of
`[threshold, text]` rungs per comparison, so a cast can word its comparisons its own way and
extend them past the built-in top rungs. A `fits` part can also name a ladder of its own with `"ladder"`, so one
body part can get several comparisons (a hand that covers his head, and what one hand closes
around), each on its own rungs.

A roll can change how the rest of its row measures (1.18.0). Give any generator `"marks": ["mire"]`
and, once it rolls, its row carries that mark; a `fits` part with `"scale": {"mire": 1.4}` comes out
1.4 times as big on a marked row (sizes, lengths, and how much a burp, piss or load puts out), and one
with `"when": "mire"` is listed only on marked rows. A mark lasts for the row it was rolled in, so the
next row starts without it. The roll has to come before the body in the row's text.

### Rolling once per row, and switching on it

A generator with `"once": "line"` is rolled once per row: every place the same row refers to it
gets the same value, so other generators can depend on it. A `switch` generator picks a template
by what another generator rolled, trying `cases` (`[pattern, template]` pairs, patterns matched
case-insensitively) in order and falling back to `default`:

```json
"standingAge": {"type": "list", "once": "line", "items": ["freshman, age 21", "5th-year doctoral student, age 31"]},
"feralWeight": {"type": "switch", "on": "standingAge",
  "cases": [["^(?:5th|6th)-year doctoral", "{gradFeralWeight}"]], "default": "{undergradFeralWeight}"}
```

A body rolled from `feralWeight` then always fits the standing the same row shows. Requests still
steer the `once` generator, since the first roll in a row is made with the request applied.

## People your message asks for

### Read by the AI (1.16.0)

With **AI reads requests** on, SillyTavern runs the extension before it builds each prompt. The
extension sends your newest message (and the Present line of the last `<state>` block, if there is
one) to the AI with one question: which new characters does this message ask for? The AI answers
with one line per person, a label for who he is and everything the message says about him, or
`NONE`. A message that asks for character cards and nothing else also gets the line `CARDS ONLY`
(see "Requests for cards alone"). Each line becomes one Requested row, rolled from what the line says with everything else
random; a person asked for with nothing said about him gets a row with everything rolled. The AI
writes each trait it names as the trait, a colon and your words ("temperament: grumpy"), so the
cast's tag fields catch it: a trait the cast rolls as a list (`append` mode: interests, favorite
kinks, temperament…) gets yours added to the rolled ones, and one it rolls as a single thing
(`replace` mode: flaw, major…) takes yours in its place. That works even when a trait is all the
message says about him ("a guy who's into chess"), with no species, form or role (1.37.1).
"Three extra kinks on top of what's rolled" is that same list: the row has its ordinary count of rolled
kinks and yours besides, all different, however the AI words the list (1.38.0).
What your message shows counts like what it names: a man walking past in a loaded diaper has diaper play among
his favorites, and one strumming a guitar has it among his interests. The AI is given the cast's own names for the
favorite kinks to write them by, and a kind of play or a diaper it leaves in its description is picked up from
there (1.38.2).

What you give to "one of them" or "two of them" without saying which goes on a line of its own
(`ANY 1 OF [roommate 1 of 3] [roommate 2 of 3] [roommate 3 of 3]: favorite kinks: …`). The dice pick who
gets it on every roll, so a swipe can pick someone else; two such lines go to different people while
there are any left, and a line under the rows says who was picked (1.38.0).
That line goes along with a request for cards alone too, and a card the narrator writes with something
that was asked for another of the new people keeps its own row's line instead (1.38.1).

When the last `<state>` block lists people under Offscreen, the AI gets those lines too, each with the
kind of person his row makes him, and says first which of them your message meets (`HERE: Ivo Marsh,
Bram Tolle`, or `HERE: nobody`). So "three dogs lounging in the living room" are the roommates you
already have cards for: they aren't rolled again, and their rows of the Scale table come with the dice
for that same reply. Anyone you ask a card for is still new. With nobody offscreen, the AI is asked
exactly as before (1.37.2).

So the AI decides who is being asked for and how many ("5 people including me" is four, "you guys
stink" is nobody), and the dice decide everything you didn't. A message that asks for nobody new
gets no Requested rows, and in a quiet scene no dice at all. The reading is kept per message, so
swiping or regenerating rolls fresh dice without asking the AI again. If the reading fails, that
reply has no Requested rows and a warning says so; swipe to try again. **Last roll** shows the AI's
reading of your last message above the dice.

Within one person's line, a narrower kind named beside a broader one is the one asked for ("anthro
dog; Samoyed" is a Samoyed), and kinds named as alternatives stay alternatives ("a husky or a
malamute"). If the same list of kinds lands on every member's line of a group as big as the list
("there should be a Samoyed, a Doberman, a golden retriever and a husky" on each of four lines),
they go one each, in the order named. A kind that takes a base (a hellhound, a cosmic cat) named on
the same line as one of its bases is that kind on that base, wherever on the line each is
("feral cheetah; maximum void cosmic cat" is a maximum void cosmic cat on a cheetah base), and a
line is also read as one run-on phrase, so details a cast's fields only catch within a phrase (a
cosmic cat's type and tier) still land when the line spreads them out.

A line whose details name no species, or only a wider kind ("maximum void cosmic cat"), takes the
species from the person's own label ("[the dark energy cheetah]"), leaving out his place in a group
("1 of 2") and anyone he is named by ("the cheetah's roommate"); a label naming another species than
the details leaves the details' (1.19.0). A bare "maximum" or "minimum" after a size caps it only
where it ends that phrase: "35,000 lb, maximum void cosmic cat" is 35,000 lb and a maximum tier, and
"35,000 lb maximum" is at most 35,000 lb (1.19.0).

Forms named in a request are alternatives: "anthro or feral" asks for either, never for a row that is
both, so a request that names both forms no longer comes back as a MISMATCH. A line whose details
each name forms narrows to the ones they share ("anthro or feral: feral", "anthro/feral: feral" and
"feral; anthro or feral (feral)" are feral), and the reader's own "anthro or feral:" lead-in in any
order is left out (1.20.0).

The label's own words are read with the line whenever its species agrees with the details' or the
details name none, so "[the dark energy cheetah] cheetah; feral; maximum" is a maximum void cosmic
cat. What only the run-on reading adds is loose: if it makes the row impossible ("wiping level 4;
maximum void cosmic cat" run together as "level 4 … void cosmic cat maximum"), the row is rolled again
without it. ", maximum" after a size is a detail of its own, not a cap. A row that still can't be rolled
says plainly that the person has no row this reply (1.21.0).

A weight the player asks for is that person's weight even where none of the cast's weights can meet it:
a body that works its size out from a weight roll takes the asked weight itself (1.22.0). A ready-made
size line is rolled like anyone's, so his height comes from the dice: for an exact weight, from the
bodies near it (or all of them, past every listed weight), and the line is then set to that weight;
for a range, inside it, moved to its nearer end if it can't be. The difference goes into the line's
width. "Between 5,000 and 6,000 lb" and other ranges whose first number has thousands commas are read
(1.22.1).

A detail about how a person stands with someone else ("dating the cheetah", "the cheetah's boyfriend",
"relationship: knew him before") is left out of what the dice read for him, so the other person's
species isn't his. When a line still names several species, none narrower than another, and his label
names one of them, that one is his (1.22.2).

The reader writes a name it is given as "named Sam", even when the label is already that name, so a cast's name pattern catches it and the row carries it (1.34.0).

A kind the cast has no rows for (1.34.0) is still what he is. The reader writes each kind as "species: capybara"; when that names no species the cast knows, his row is rolled from a species of his form (so his size comes from the dice like anyone's) and printed under his own kind, "anthro capybara", with no stand-in's hellhound or cosmic cat roll, and his Breed nature line leaves its keywords to the narrator. A kind the cast knows still takes its own rows and keywords.

A height asked for with no weight ("a 12 ft tall feral wolf", "16 ft at the shoulder") that none of the cast's fields catch is his height (1.34.0): a body worked out from a weight takes the weight that gives it that height, past the weight lists if it has to.

The reading lives in `read.js` (the question and how its answer is read back); `readEach` in
`generator.js` turns the lines into people. A cast needs nothing new for it, though it can ask the
AI to write down details of its own: `requests.readDetails` is a phrase that joins the list of
details in the question, such as "for a hellhound, his type and tier, with the tier as a word"
(1.17.0).

`requests.written` (1.43.0) lists details that go on his row exactly as they are written: the generator each one
stands in for, and the names it goes by, such as `{"coloring": ["coloring", "coat", "fur"]}`. "coloring: fox red,
with big white patches" is his coloring word for word, and its words say nothing else about him, so he isn't read as
a fox or as big.

### Read by words

Every time a reply is generated, the extension reads your latest message first. A cast with a
`requests` section turns the people the message asks for ("a feral bear", "four bears", "my
roommate is a 25 year old samoyed") into Requested rows, rolled with what you said already in
them. Everything else on the row is rolled as usual, so swiping rolls a different bear. What it
doesn't recognize ("punk rocker") is left for the narrator to add from your message.

A kind word right after a species it takes in is that one person ("a husky dog", "a Samoyed
hellhound"), and so is one with nothing between them but words the cast's patterns recognize ("a
Doberman maximum fire hellhound", "a feral cheetah maximum void cosmic cat"). Two species that share
nothing stay two people ("a Samoyed husky"), as does anything joined by "and", "or" or a comma. A
number that ranks someone ("a tier 3 hellhound", "a level-5 cosmic cat", "a 4/5 hellhound") counts
nobody; "three tier-2 foxes" is still three (1.17.0). Two patterns that read the same detail ("tier 3" and "strong") ask for it once (1.18.1). A weight written in front of who it describes ("a 60,000lb feral rottweiler", "one is a 35,000 lb cheetah") is his weight, and a Requested row whose role wasn't asked for switches to the other role when the first can't be the size asked for (1.18.2).

It reads words, not meaning, so it can't tell a new bear from one already in the story; a row
nobody uses just goes unused. A sentence that opens on "he's", "she's" or "they're" and goes
straight to what someone is ("One of my roommates is already here. He's an anthro canine, a
freshman.") describes the person just brought up, so it fills in that request instead of adding
a second one. So does a bare descriptor sentence that trails on after a comma ("Anthro canine,
freshman, age 21-24." or "a freshman between ages 21 and 24, totally naked and sweaty"). Naming
someone again does too: a definite mention ("the horse", "that feral", "the big sweaty wolf") or a
"he's a …" sentence whose species and form fit someone the same message already asked for
("I lost a bet to a feral Shire horse.* *The horse is a junior majoring in Spellcraft.") describes
him, and a plural one ("the wolves") describes the group just brought up. A species or form that
doesn't fit, or "the other wolf", is someone new. A mention that says nothing about the person ("Someone
notices…", "the newcomer needs a card") asks for no row of its own, since a row with every roll
left open is what the ordinary rows are for. A sentence ends at its punctuation even when
closing asterisks or quotes follow it. Species names and category words come from the species table and
category lists. `forms`, `tiers`, `people`, `fields` and `self` (patterns for mentions to skip)
can be added to.

Once a message has asked for a group, it can go on describing parts of it (with `groupClauses`
on). "Two of them" takes the next two nobody has picked out yet; "the other two" or "the rest"
the ones the last mention left out; "those two" the ones just named; "the first two", "the third"
and "the last one" go by order; "both", "each of them", "all four", "they", "these" and "those"
mean the whole group; and "the bigger roommates" or "my roommates" point back at the people just
named. Whatever the sentence says goes to those people instead of adding new ones. A list of
species after one of these gives one species to each, in order ("They should be a Samoyed, an
arctic wolf, a Tibetan mastiff and a malamute."), and a single plural one goes to all of them
("Two of them are wolves."). Someone new in the same sentence still comes in ("They watch as a
professor walks in."), but a role said of them doesn't ("Each of them is a freshman."). A counted group asked for before anyone in it is described ("Generate 4 character cards. They
will be my roommates.") is filled in by what follows, one person at a time: list items ("- 1
roommate will be an anthro freshman Samoyed.", "2. A feral Akita, a chess nerd.") and counted
mentions ("One will be a Samoyed, one an Akita and one a wolf, all freshmen.") each take the next
member nobody has described yet. In prose, "another wolf walks in" is still someone new. Numbered
blocks work the same way: "The first roommate: wiping level 4. Weighs more than 90% of his breed
(he's an anthro Tibetan mastiff). Freshman. Enjoys boxing. Age between 26 and 32." A sentence that
names nobody goes on about whoever was just being described, "he's" and "they're" right after one
person mean him, and a species after one of these has to be what he is ("he's an anthro mastiff"),
not someone he's with ("he's talking to a hyena"). What the player says about himself ("James is
a freshman", with the player's name from the render) describes nobody.

A group can also be described whole before anyone in it is named. "A cabin with 5 residents,
including me" is four people ("including me", "including himself" or the player's name leaves him
out, and a count reaches back only to its own number, so "4 rooms and 5 residents" is five
residents); "all 4 of them" with nobody brought up yet is four. What's said of them next goes to
every one of them ("They're all majoring in something magical; all 4 of them are freshman anthros
who enjoy boxing and wrestling, and they're over 7 feet tall. They're all dogs."), and a list that
says who they are ("It's a husky, a Doberman, an Akita and a Samoyed.") gives one to each, in
order. The same group counted again ("Generate 4 character cards for his roommates.") is the same
people, not four more, unless the sentence says more, other or new people, or has them arrive.
"Out of character" and "OOC" are nobody, and "Current status: housemate" on a pasted card brings
no one in. "Over 7 feet" is more than 7 ft; "at least 7 feet" can be 7 ft exactly.

A Requested row template can use `{who}`: who the row is for, in the message's own words, such
as "husky, residents, 2nd of 4" or "polar bear". A word that only says there is someone
("character", "guy", "someone") gives his place in the group instead. A request's `contains`
value can name alternatives with `|`: "freshman|sophomore" is either standing.

A list alias works for a list field in replace mode too: a cast can make "majoring in something
magical" roll one of its magical majors, as interest kinds already do for interests.

`requests.sizeBounds` (1.10.0) turns sizes into bounds the body rolls keep to: "at least 7 ft",
"7 feet tall at minimum", "7ft+", "under 4,000 lb", "between 6 and 7 ft tall", "weighs 11,700 lb"
or "a freshman anthro canine, 11,700 lb and 8 ft tall" (that weight, or as near as the rows come;
"weighs about" allows 5% either way), and shares of a population: "taller and fatter than 90% of
undergraduates", "taller than 90% of his breed" (his own species' rows), "weighs >90% more than the
average for his breed" (read the same way), "bigger than most students",
"shorter than nearly all professors", "fatter than average". Limits (1.30.0) roll the very top
of a population, the most its rows can reach: "as tall and as fat as an undergrad can get", "hits the
limits for height and weight for undergraduates", "max undergrad height and weight", "the tallest,
fattest undergrad possible", "as big as they come" (tall/height is height, fat/heavy/weight is weight,
big/size is both). `words` lets a cast give its own size words
a bound (`[{"match": "(?:quite\\s+)?fat", "pct": {"wAbove": 0.5}}]` makes "quite fat" heavier than the
median, for his own species as well as for everyone; "very fat" or "particularly fat" is the top fifth of his
species: 1.38.2), with `pct` (`hAbove`, `hBelow`, `wAbove`, `wBelow` as shares) or `hMin`, `hMax`, `wMin`, `wMax`
(feet and pounds). Huge, big, tall and small have a share of their own where the cast gives them none (1.38.2).
`populations` names each tier's words for its people
(`{"student": ["undergraduates", "students"], "faculty": ["professors"]}`); without one the
person's own tier is used. A share is measured against 400 of that tier's ordinary rows, sampled
once with a fixed seed, for the form the row comes out as. Rolls then keep to branches and size
lines that can meet the bounds; when none can, the ones that come closest are used. A word like
"tall" or an exact-height field inside a bound ("7 feet tall at minimum") is read as part of the
bound, not as its own request. Size lines are read the way body `source` lists are written
(`"8,550 lb, 7 ft 3 in tall, ..."`); a body worked out from a weight roll keeps to weight bounds.

`requests.rows` holds one row template per tier, named however the setting needs
(`{"student": "...", "professor": "..."}`, `{"crew": "..."}`, `{"townsfolk": "...", "noble": "..."}`).
Tier words in `requests.tiers` pick a tier; otherwise `tierRoll` rolls one, or the first tier in
`rows` is used.


A cast's rows can call themselves anything (1.29.0): the word before `{i}` in the first row template is the rows' label, so `"Newcomer {i} ({who}): ..."` rolls `Newcomer 1`, `Newcomer 2`, and a mismatch and the card's own character's sizing use it too. A label other than "Requested" keeps the story from reading a row as somebody's request.

## Closed-vocabulary requests (1.6.0)

Casts opt in through `requests.tagFields`. Each key names an existing list or choose
generator. A pattern is a regular expression whose first capture contains the requested
text. Exact whole table entries and configured aliases are matched case-insensitively.
Aliases must point to actual entries in that generator. An alias can also be a list of entries
(append mode, choose generators), which asks for one of them on top of the rolled ones:
`"intellectual interests": ["chess", "philosophy", "history"]`. For example:

```json
{
  "tagFields": {
    "temperament": {
      "mode": "append",
      "patterns": ["\\btemperament:\\s*([^.!?;]+)", "\\bhe has\\s+([^.!?;]+)"],
      "aliases": {"anger issues": "hot-tempered"}
    },
    "major": {
      "mode": "replace",
      "patterns": ["\\b(?:studies|major:)\\s+([^.!?;]+)"]
    }
  }
}
```

Add this inside the cast's existing requests section. The values in the example must
exist in the corresponding tables. Append mode retains the full normal draw count
and then appends distinct requested values. Requested entries and their exclusive
alternatives are removed from the random candidate pool. The engine checks whether
each draw leaves enough compatible choices to fill the remaining slots. Repeating
the same request does not create a duplicate. Two requested values that exclude
each other both stay, since the player named both (1.38.0). If the pool is too small, return the largest compatible
set instead of looping; choose generators report the shortfall in the console.
Replace mode substitutes a single list value. Existing species, form, age and fixed
field handling stays in place. Old casts without tagFields retain their prior behavior.

This is deterministic text matching, not an AI semantic classifier. Use explicit
field labels or add aliases for wording that is not already represented. Unknown
wording never creates a new tag. The request parser still cannot distinguish every
reference to an existing person, negation, or conditional future arrival from a new
character request. Narrators should use only rows that correspond to actual arrivals
and copy the final returned tag lists without adding invented tags.

## Scale table (1.33.0)

`"scale"` at the top of a cast replaces every "next to" list with two codes and a table written once:

```json
"scale": { "H": [1.15, 1.3, 1.5, 1.75, 2, 2.5, 3], "W": [40, 80, 160, 320, 640, 1280, 2560],
           "rows": { "H4a": "H4a (1.5–1.75×): ...", "W5f": "W5f (320–640×): ...", "+mire": "+mire (...): ..." } }
```

- `H` is his height (a feral's at the shoulder) over `player.height`, `W` his weight over `player.weight`;
  each number is the edge where the next band starts, so the first band is H1 or W1. The letter after
  the band is his form, `a` for anthro, `f` for feral.
- Every body ends on `; Scale: H4a/W5a` instead of a list. A mark that changes his measurements (a
  mire hellhound's) adds `+mire`, and the table's `+mire` row says how.
- With `"card": {"rawBody": true}`, a card's Body is the size alone, in semicolons, with its codes:
  `Body: anthro Shire horse; 11,450 lb; 8 ft tall; 6 ft 9 in wide; hand 12 in; arm 3 ft 2 in; Scale: H4a/W8a`.
- Each reply, the dice end with `[SCALE ROWS]`: the table rows for the codes of the people on the last
  state block's Present line (from their kept rows), anyone from its Offscreen lines your message meets
  (1.37.2), this reply's Newcomer rows and the open card's own character, each row once, with whose
  codes they are. Absent people and background rows add none.
- A code with no row of its own gets the nearest band's.

### Everyone against everyone (1.41.0, 1.42.0)

`"scale": { "everyone": { ... } }` puts a `[SCALE]` block before the Scale rows, worked out each reply from
each person's own numbers, the player one of them:

- for every two people, where the shorter one's eyes come on the taller one with both standing, both seated,
  and each mix of the two, and where the taller one's hanging hands come;
- how many times as wide and as heavy each one is as the next, and how far a step takes him;
- what each man's parts take of each other man (`parts`), read from the cast's own body shapes and ladders;
  what they do to the player stays in the Scale rows;
- how much of a thing in the place each takes up (`along`), or where its top comes to on him (`up`);
- what each man's own body hides from him while he stands (`sight`): the floor in front of an anthro, whose
  belly juts `jut` of his width at `at` of his height, and whoever is under or behind a feral; and from how
  near he has the whole face of somebody shorter in view, both on their feet (1.43.0);
- how far his own smell reaches, strong and then faint (`smell`): `strong` and `faint` are for a man of `lb`
  pounds and grow with the cube root of weight, times `marks` for a marked row (`mire`);
- the sizes of other things in the place, as you write them (`things`);
- where his eyes come on each kind of crowd, from its shortest to its tallest.

```json
"everyone": { "seat": 18,
  "sight": { "jut": 0.3, "at": 0.6 },
  "smell": { "lb": 4000, "strong": 42, "faint": 126, "marks": { "mire": 1.5 } },
  "things": "a bed 20 ft square, a table 2 ft 6 in high",
  "parts": { "anthro": { "shape": "anthroShape", "use": ["crack", "armpits"] } },
  "place": [{ "name": "a 30-ft couch", "along": 360 }, { "name": "a counter 3 ft 6 in high", "up": 42 }],
  "crowd": [{ "name": "Student anthros", "form": "anthro", "from": 66, "to": 96 }] }
```

Sizes are in inches (`seat` is how high a couch's seat is). The player's are `player.height` (feet),
`player.weight` (pounds) and `player.width`. Everyone on the Present line, anyone your message meets, this
reply's Newcomers and the open card's own character are in it. A man's numbers come from his card as it
stands, so an edited card counts, and from his row before he has one. His Scale codes are worked out again
from those numbers. With this block the table needs no `H` edges or rows, and codes are then `W5a` alone.

## Per-scene sizes and the card lorebook (1.32.0)

- `"sceneSizes": true` (casts without a Scale table): background rows print only their raw size, and
  the dice end with one `[SIZES IN THIS SCENE]` list for each person on the Present line.
- **Keep cards in the chat's lorebook** (panel, on by default): every card a reply writes is saved as its
  own entry in the chat's lorebook, keyed on his full and first name, so it comes back only when he is
  mentioned; its words (his species, a hellhound's or cosmic cat's field) bring in the lore entries
  keyed on them, so keep the lorebook's recursive scan on. The chat's bound lorebook is used (MemoryBooks' included); a chat with none gets a
  `Cast cards - <chat>` lorebook, bound to it. While it's on, full cards are taken out of the chat
  history the prompt is built from (the chat itself keeps them), so reply text never sends a card
  again; cards written before it was on are saved to the lorebook first.

## Lorebooks keyed on the dice (1.33.0)

SillyTavern scans lorebooks before it fills in the preset's macros, so the extension rolls the
reply's dice at the scan, keeps them, and hands the same dice to `{{castdice-active}}`. The scan
reads only the rows (Newcomer and background), the scene sizes block and the Card character line,
not the dice's option lists, and nothing is added to the prompt for it. A lorebook entry keyed on a
word in them, such as `felkin` or `Hellhound`, fires whenever a row of that kind is rolled, so it
is there in the reply that brings him in.

## Optional cast features

- `adaptiveDice` (`version: 1`): reads `Encounter pool: quiet` or `open` from the last `<state>`
  block. A quiet scene with no request sends no dice; an open one sends `openLayout`, a smaller
  pool. A message about an arrival, a scene change, an introduction or new people sends the full
  pool anyway. `fullPattern` adds a setting's own words to that list as a regular expression,
  matched case-insensitively (a place name, `waygate|portal`, `new roommate`). `requestedLayout`
  sends only the Requested rows when the message asks for someone.
- `rowResolution`: resolves rolled personality keywords into each row after it is drawn.
  `speciesTraits` lists keywords per species; `supernaturalTraits` and `supernaturalFields`
  (the labels of fields that carry a supernatural payload over a base species, `Hellhound` and
  `Cosmic cat` unless the cast names its own) layer a second nature over the first; `rankUp`
  adds a recalculation block when `trigger` matches the message, under `heading` if the cast
  gives one; `rankUp.draws` (1.28.0) lists each hellhound type or cosmic cat subtype as `{label, match,
  parts, maximum}`, where `parts` maps a name (`Looks`, `Powers`, `Battle`) to `[grounded generator, full
  generator]`: a rank-up prints the full pool in a shuffled draw order, items outside the grounded pool
  marked `(Strong+)`, plus the `maximum` note, for each type whose `match` the message hits, or else
  each one found in the last eight chat messages, so new looks and powers come from the dice; `academic` collapses standing, age and field alternatives for requested rows.
- `geometry` (`version: 1` or `2`): adds standing landmark heights to rows that match
  `rowPattern` (Requested, Student and Faculty rows unless the cast gives its own) and fills
  `{{castgeometry}}` from the last state block. `version: 0` or no `geometry` turns both off.

- `card` (1.23.0): fills in the narrator's character cards from the dice. The narrator writes a
  short card, `<npc>` with a `Row:` line naming the row it is for (its label as this reply's dice
  print it, or the name of someone whose row came in an earlier reply) and only the lines a row
  can't give. When the reply is in, the extension rebuilds the card in the order `lines` gives:
  each entry is `[label, template, aliases]`, where the template fills `{Field}` from the row's
  fields and `{body}` from its body (`graduateBody.field` when the card's Standing matches
  `graduateBody.when`, else the one of `bodies` that matches the row's Default form), a template
  of plain text is that text, and no template means the narrator writes that line. A line the
  narrator wrote replaces the row's line under the same label or an alias; lines under other
  labels stay, at the end; a line whose template names a field the row doesn't have is left off.
  A card with no `Row:` line whose `Name:` is a row's, and that lacks lines the row could give,
  is filled the same way; a full card the narrator wrote stays as he wrote it. The rows of people
  a reply names are kept in the chat's metadata (the last 200), which is how a card written in a
  later reply finds a row from an earlier one. A `Row:` line that matches nothing is left as
  written, with a warning. Swipes fill from their own dice.
  Since 1.31.0 the state block holds no list a card already holds: anyone with a card or a row has
  his `Next to <player>:` line taken out (his card, kept by MemoryBooks, has it), and anyone off the
  block's `Present:` line loses both Next to lines. What follows applies to people with neither.
  Each person's `Next to <player>:` line in the reply's last `<state>` block (1.24.0) is filled the
  same way: from the list on his filled card, else his kept row's body, else, when the line is a
  stand-in (`on record`, `[as recorded …]`, `unchanged` and the like) or too short to be a list,
  the last whole list an earlier state block recorded for him. Whole lists are kept in the chat's
  metadata too, so the narrator can write `on record` and never retype a list.
  Someone with no row (1.25.0), such as a character card's own character, gets the list for the
  size in his state heading: his form (`anthro` or `feral`), weight and height are rolled through
  the cast's requests as an exact body, and that body's list goes on his line, the same list for
  the same size every time. The cock clause is left out, since his card says what he has. A size
  the cast can't make exactly (an anthro outside its heights, a feral more than 3 in off his
  heading) leaves the line to the rules above.
  The open character card's own character gets that list from the first reply on (1.26.0): his
  card's `Weight:` (or "weighs N lb"), `Height:` and anthro or feral from its `Species:` line
  give him the same exact body, and the dice end with a `Card character <name> (…):` line holding
  his size and next to list. A heading's height is the measurement called tall, or else the first
  one in feet that isn't a width, a length or a hand, arm, tail, stride or step.

## Changing a card, and somebody else in his place (1.39.0)

Ask in your own words, in or out of character: "add hyper scat to Farshid's kinks", "make Quang 27", "roll his
interests again", "reroll Giga so we don't have two Kuvasz", or "give me Farshid's card again". The AI that
reads your message is given everyone with a card (from the chat's lorebook, else from the chat) and writes a
line for each one the message changes or replaces.

- **Changing a card.** The dice and plain text change the line itself (`edit.js`): a list keeps what it has and
  gets the new thing, or loses one; a line can be set, or rolled again by itself; a new weight, height, breed or
  hellhound type comes with a body to match, and a new breed with a coloring of its own where the card has a Coloring
  line (1.43.0); "make his fur black" sets that line. Only prose (looks, history) goes back to the AI, and only when it says
  something that no longer holds, such as his old age. The reply gets the whole card, and his lorebook entry is
  updated where it is. Every other line stays word for word.
- **Rerolling somebody** gives you a new person: name, body, personality and history all rolled, with only what
  the place he takes was asked for (a freshman dog in Alchemy) and what your message says. He never gets the name
  or breed of anyone who has a card, unless you ask for that breed. He gets his own lorebook entry, the others' cards
  and the state block say his name from then on, and the old entry is left for you to delete.
- A swipe does it all afresh from the cards as they were before that reply, and the newcomer of the swipe you left
  goes from the lorebook. An entry you deleted or edited by hand stays that way.

## Drop-downs stay as you set them (1.38.0)

SillyTavern draws a streaming reply again every few words, and every drawing starts from the reply's
text, where each drop-down is closed. So a character card or the story state you opened while it was
being written shut again at once. The extension keeps which ones you opened or closed in a message, by
kind and order, and sets them again after each drawing (`drops.js`). It covers every `<details>` in a
message, whatever regex made it. Another swipe is another reply, so it starts with its drop-downs closed.

## Tests

`node --test tests/*.test.mjs` runs the regression tests. With `CAST_FILE` set, the Millennium University audits run for a cast with student rows, and `tests/open-cast.test.mjs` runs for a cast with Person rows (the furry open-world cast).
`CAST_FILE=/path/to/cast.json node --test tests/request-regression.test.mjs tests/card.test.mjs` also checks a cast file of your own.
