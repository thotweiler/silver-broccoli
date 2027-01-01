import { augmentStandingRow } from './geometry.js';
import { plainTraits } from './read.js';
// Cast Generator core. Turns a cast file into a dice block.
// Nothing in here touches SillyTavern, so the same file runs in Node for testing.

export const FORMAT = 'cast-generator/1';

// {key} is a roll. {{anything}} is left alone so SillyTavern macros pass through.
const PLACEHOLDER = /(?<!\{)\{([A-Za-z][\w-]*)\}(?!\})/g;
// {who} is filled only in Requested rows: who the row is for, in the message's own words.
const RESERVED = new Set(['i', 'ordinal', 'player', 'who']);
// Words that say only that there is someone: a {who} label keeps his place in the group instead.
// A request's "contains" value may name alternatives: "freshman|sophomore" is either one.
const hasPart = (text, want) => String(want).toLowerCase().split('|').some(alt => text.toLowerCase().includes(alt));
const GENERIC_PERSON = /^(?:characters?|persons?|people|guys?|dudes?|men|man|someone|somebody|ones?|others?|npcs?|cards?)$/i;
const whoOf = (said, k, count) => {
    const word = said && !GENERIC_PERSON.test(said) ? said : '';
    if (count > 1) return word ? `${word}, ${ordinal(k + 1)} of ${count}` : `${ordinal(k + 1)} of ${count}`;
    return word || undefined;
};
const MAX_DEPTH = 8;

// Recoverable request errors must not erase unrelated rows.
class RequestMismatchError extends Error {}

export function cryptoRandom() {
    const a = new Uint32Array(2);
    globalThis.crypto.getRandomValues(a);
    return (a[0] * 2 ** 21 + (a[1] >>> 11)) / 2 ** 53;
}

/** Repeatable generator for tests and previews: sfc32 seeded from a string or number. */
export function seededRandom(seed) {
    let h = 1779033703 ^ String(seed).length;
    for (const ch of String(seed)) {
        h = Math.imul(h ^ ch.charCodeAt(0), 3432918353);
        h = (h << 13) | (h >>> 19);
    }
    const next = () => {
        h = Math.imul(h ^ (h >>> 16), 2246822507);
        h = Math.imul(h ^ (h >>> 13), 3266489909);
        return (h ^= h >>> 16) >>> 0;
    };
    let a = next(), b = next(), c = next(), d = next();
    return () => {
        a >>>= 0; b >>>= 0; c >>>= 0; d >>>= 0;
        let t = (a + b) | 0;
        a = b ^ (b >>> 9);
        b = (c + (c << 3)) | 0;
        c = (c << 21) | (c >>> 11);
        d = (d + 1) | 0;
        t = (t + d) | 0;
        c = (c + t) | 0;
        return (t >>> 0) / 4294967296;
    };
}

export function ordinal(n) {
    const s = n % 100;
    if (s >= 11 && s <= 13) return `${n}th`;
    return n + ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th');
}

function joinList(parts, join) {
    if (join === 'and' || join === 'or') {
        if (parts.length <= 1) return parts.join('');
        return `${parts.slice(0, -1).join(', ')} ${join} ${parts[parts.length - 1]}`;
    }
    return parts.join(join ?? ', ');
}

function fail(path, msg) {
    throw new Error(`${path}: ${msg}`);
}

/** Weighted table with a cumulative array so big lists pick in log time. */
class Table {
    constructor(entries, path) {
        if (!entries.length) fail(path, 'has no items');
        this.values = [];
        this.cum = [];
        let total = 0;
        for (const [value, weight] of entries) {
            if (!(typeof weight === 'number' && weight > 0 && Number.isFinite(weight))) {
                fail(path, `weight for "${value}" must be a positive number`);
            }
            total += weight;
            this.values.push(value);
            this.cum.push(total);
        }
        this.total = total;
    }

    index(rng) {
        const r = rng() * this.total;
        let lo = 0, hi = this.cum.length - 1;
        while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (this.cum[mid] > r) hi = mid; else lo = mid + 1;
        }
        return lo;
    }

    /** Pick a value whose index is not in `used`. Starts over when every value has been used. */
    pickUnused(rng, used) {
        if (used.size >= this.values.length) used.clear();
        for (let tries = 0; tries < 32; tries++) {
            const i = this.index(rng);
            if (!used.has(i)) {
                used.add(i);
                return this.values[i];
            }
        }
        let rest = 0;
        for (let i = 0; i < this.values.length; i++) if (!used.has(i)) rest += this.weight(i);
        let r = rng() * rest, pick = -1;
        for (let i = 0; i < this.values.length; i++) {
            if (used.has(i)) continue;
            pick = i;
            r -= this.weight(i);
            if (r < 0) break;
        }
        used.add(pick);
        return this.values[pick];
    }

    weight(i) {
        return this.cum[i] - (i ? this.cum[i - 1] : 0);
    }

    /** Weighted pick among values that pass a test; undefined when none do. */
    pickWhere(rng, test) {
        let total = 0;
        const ok = [];
        for (let i = 0; i < this.values.length; i++) {
            if (test(this.values[i])) {
                ok.push(i);
                total += this.weight(i);
            }
        }
        if (!ok.length) return undefined;
        let r = rng() * total;
        for (const i of ok) {
            r -= this.weight(i);
            if (r < 0) return this.values[i];
        }
        return this.values[ok[ok.length - 1]];
    }
}

function entriesOf(items, path) {
    if (Array.isArray(items)) {
        const seen = new Set();
        return items.map(v => {
            if (typeof v !== 'string' && typeof v !== 'number') fail(path, 'items must be text or numbers');
            const s = String(v);
            if (seen.has(s)) fail(path, `"${s}" is listed twice; use weights instead of repeats`);
            seen.add(s);
            return [s, 1];
        });
    }
    if (items && typeof items === 'object') return Object.entries(items);
    fail(path, 'items must be a list or an object of weights');
}

function templateKeys(tpl) {
    return [...String(tpl).matchAll(PLACEHOLDER)].map(m => m[1]);
}

/** A number, or [[weight, value], ...] read as a smooth line between those weights (on a log scale). */
function curve(spec, path, name) {
    if (typeof spec === 'number' && spec > 0) return () => spec;
    if (!Array.isArray(spec) || !spec.length || !spec.every(p => Array.isArray(p) && p[0] > 0 && p[1] > 0)) {
        fail(path, `${name} must be a positive number or a list of [weight, value] pairs`);
    }
    const pts = spec.map(([w, v]) => [Math.log(w), v]).sort((a, b) => a[0] - b[0]);
    return w => {
        const x = Math.log(w);
        if (x <= pts[0][0]) return pts[0][1];
        for (let i = 1; i < pts.length; i++) {
            if (x <= pts[i][0]) {
                const [x0, y0] = pts[i - 1], [x1, y1] = pts[i];
                return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
            }
        }
        return pts[pts.length - 1][1];
    };
}

/** 7.25 -> "7 ft 3 in", 1.5 -> "18 in", 12 -> "12 ft" */
function feetText(ft) {
    const inches = Math.round(ft * 12);
    if (inches < 24) return `${inches} in`;
    const f = Math.floor(inches / 12), i = inches % 12;
    return i ? `${f} ft ${i} in` : `${f} ft`;
}

// How a body compares to the player, by a measure as a fraction of the player's height
// (or, for what comes out of a body, of the player's volume). Each rung applies below its number;
// the last covers everything bigger. Phrases are written for one part ("takes"); a part marked
// plural gets the plural verb ("take").
export const LADDERS = {
    // where the player comes up to: his height divided by theirs
    reachAnthro: [[0.3, 'comes up to his knee'], [0.45, 'comes up to his thigh'], [0.55, 'comes up to his crotch'], [0.64, 'comes up to his gut'],
        [0.74, 'comes up to his chest'], [0.83, 'comes up to his shoulder'], [0.92, 'comes up to his chin'], [1.05, 'comes up to his eyes'], [Infinity, 'stands over his head']],
    reachFeral: [[0.25, 'comes up to his wrist'], [0.5, 'comes up to his elbow'], [0.75, 'comes up to his chest'], [1, 'comes up to his shoulder'],
        [1.3, 'looks over his back'], [Infinity, 'stands well over his back']],
    // a crack, an armpit or leg pit, a fupa: how far in he goes, head first
    into: [[0.08, 'takes his face'], [0.16, 'takes his head'], [0.3, 'takes his head and shoulders'], [1, 'takes his upper body'], [Infinity, 'takes all of him']],
    // a mouth: how wide it opens
    mouth: [[0.12, 'takes his mouth and nose'], [0.2, 'takes his face'], [0.3, 'takes his head'], [0.5, 'takes his head and shoulders'], [0.9, 'takes his upper body'], [Infinity, 'takes all of him']],
    // an asshole: how wide it is
    hole: [[0.06, 'takes only his tongue'], [0.12, 'covers his mouth and nose'], [0.16, 'covers his face'], [Infinity, 'swallows his head']],
    // a hand, a footpaw, balls: how much of him it covers
    cover: [[0.2, 'covers his face'], [0.75, 'covers his head'], [Infinity, 'covers all of him']],
    // a cock: its length and its thickness
    length: [[0.13, 'as long as his hand'], [0.22, 'as long as his forearm'], [0.42, 'as long as his arm'], [0.6, 'as long as his leg'], [1.05, 'nearly as long as he is tall'], [Infinity, 'longer than he is tall']],
    thickness: [[0.04, 'as thick as his wrist'], [0.06, 'as thick as his forearm'], [0.085, 'as thick as his calf'], [0.13, 'as thick as his thigh'], [0.22, 'as thick as his waist'], [Infinity, 'thicker than his whole body']],
    // what comes out of a body, by volume against his whole body's volume
    gas: [[0.05, 'is as big as his face'], [0.12, 'is as big as his head'], [0.3, 'is as big as his head and shoulders'], [0.6, 'is as big as his upper body'], [1.3, 'is as big as all of him'],
        [3, 'is twice his size'], [6, 'is four times his size'], [15, 'is ten times his size'], [Infinity, 'would fill a room']],
    liquid: [[0.0005, 'is a mouthful'], [0.002, 'is a few mouthfuls'], [0.01, 'is more than he can swallow'], [0.06, 'would soak his head and chest'], [0.3, 'would soak him head to toe'],
        [0.7, 'would soak him head to toe and puddle all around him'], [1.5, "is about his own body's worth"], [4, 'would fill a tub around him'], [Infinity, "is several tubs' worth"]],
    solid: [[0.01, 'is a handful'], [0.05, 'would cover his face'], [0.15, 'would bury his head'], [0.5, 'would bury his upper body'], [1.5, 'would bury all of him'], [Infinity, 'is a pile taller than he is']],
};

export function rung(ladder, x) {
    return ladder.find(([upTo]) => x < upTo)[1];
}

/** "8,550 lb, 7 ft 3 in tall, 6 ft 1 in wide, ..." -> { weight, height, width, length } in pounds and feet */
function readSize(text) {
    const feet = t => {
        const m = /^(?:(\d+) ft)?\s*(?:(\d+) in)?$/.exec(t.trim());
        return m && (m[1] || m[2]) ? Number(m[1] || 0) + Number(m[2] || 0) / 12 : NaN;
    };
    const grab = re => (re.exec(text) || [])[1];
    return {
        weight: Number((grab(/^([\d,]+) lb/) || '').replace(/,/g, '')),
        height: feet(grab(/lb, (.+?) tall/) || ''),
        width: feet(grab(/, ([^,]+?) wide/) || ''),
        length: feet(grab(/wide, ([^,]+?) long/) || ''),
    };
}

function commas(n) {
    return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}


const NUMBER_WORDS = { two: 2, three: 3, four: 4, five: 5, six: 6, 'a couple of': 2, 'a pair of': 2 };
const escapeRe = t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ---- Size bounds: "at least 7 ft", "under 9,000 lb", "taller than 90% of undergraduates" ----
// A bound is { hMin, hMax, wMin, wMax } in feet and pounds, plus pct: { hAbove, hBelow, wAbove, wBelow }
// as fractions of a population ("taller than 90%" is hAbove 0.9), resolved against that population's
// sizes when the row is rolled.
const SMALL_NUMBERS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };
const smallNumber = s => SMALL_NUMBERS[String(s).toLowerCase()] ?? Number(s);
const NUM_TEXT = '(\\d+(?:\\.\\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)';
const HEIGHT_TEXT = new RegExp(`(?<![\\w.])${NUM_TEXT}\\s*(?:ft\\.?|foot|feet|['’])(?:\\s*(\\d{1,2}(?:\\.\\d+)?)\\s*(?:in\\.?|inch(?:es)?|["”])?(?![\\d.]))?(?![a-z])`, 'gi');
const WEIGHT_TEXT = /(?<![\w.])(\d[\d,]*(?:\.\d+)?)\s*(k|thousand)?\s*(lbs?\.?|pounds?|tons?)(?![a-z])/gi;
const MIN_BEFORE = /(?:at\s+least|at\s+(?:a\s+)?minimum(?:\s+of)?|a\s+minimum\s+of|minimum(?:\s+of)?|min\.?|no\s+(?:shorter|less|lighter|smaller)\s+than|not\s+(?:shorter|less|lighter|smaller)\s+than|(?:well\s+)?over|above|more\s+than|upwards\s+of|taller\s+than|heavier\s+than|bigger\s+than)\s*$/i;
const MAX_BEFORE = /(?:at\s+most|at\s+(?:a\s+)?maximum(?:\s+of)?|a\s+maximum\s+of|maximum(?:\s+of)?|max\.?|no\s+(?:taller|more|heavier|bigger)\s+than|not\s+(?:taller|more|heavier|bigger)\s+than|under|below|less\s+than|shorter\s+than|lighter\s+than|smaller\s+than|up\s+to)\s*$/i;
// the first number of a range can carry thousands commas: "between 5,000 and 6,000 lb"
const RANGE_BEFORE = new RegExp(`(?:between\\s+)?(?<![\\d,.])(\\d{1,3}(?:,\\d{3})+|\\d+(?:\\.\\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\\s*(?:ft\\.?|foot|feet|['’]|lbs?\\.?|pounds?|k)?\\s*(?:and|to|-|–|—)\\s*$`, 'i');
// "he weighs 11,700 lb": that weight, or as near as the rows come; "weighs about" allows 5% either way
const WEIGHS_BEFORE = /\b(?:weighs?|weighing|weighed|weight(?:\s+of|\s*:|\s+is)?|tips\s+the\s+scales?\s+at)\s+(?:in\s+at\s+)?(?:(about|around|roughly|approximately|~|nearly|almost|close\s+to)\s+|exactly\s+)?$/i;
const UNIT_TAIL = '(?:\\s+(?:tall|high|in\\s+height|heavy|in\\s+weight))?';
const MIN_AFTER = new RegExp(`^${UNIT_TAIL}\\s*,?\\s*(?:at\\s+(?:a\\s+|the\\s+)?minimum|at\\s+(?:the\\s+)?(?:very\\s+)?least|minimum|min\\.?|or\\s+(?:taller|more|over|above|bigger|heavier|higher|larger|up)|and\\s+(?:up|over|above|taller|heavier)|\\+|plus)(?![\\w'’-])`, 'i');
const MAX_AFTER = new RegExp(`^${UNIT_TAIL}\\s*,?\\s*(?:at\\s+(?:the\\s+)?most|at\\s+(?:a\\s+|the\\s+)?maximum|maximum|max\\.?|or\\s+(?:shorter|less|under|below|lighter|smaller|lower)|and\\s+(?:under|below|shorter|lighter))(?![\\w'’-])`, 'i');
const COMPARE = '(taller|shorter|fatter|thinner|heavier|lighter|bigger|smaller|larger|wider)';
const COMPARE_LEAD = `(?:(?:much|far|way|a\\s+lot|significantly|considerably|noticeably|even)\\s+)?${COMPARE}(?:\\s*(?:,|and|or|&|\\/)\\s*${COMPARE})?\\s+than\\s+`;
const PERCENT_TEXT = new RegExp(`${COMPARE_LEAD}(?:(?:>|over|more\\s+than|about|around|roughly|approximately|~|at\\s+least|nearly|almost)\\s*)?(\\d{1,2}(?:\\.\\d+)?)\\s*(?:%|percent|per\\s+cent)(?:\\s+of)?((?:\\s+(?:the|all|other|our|my|every|their|his|its|her))*)(?:\\s+([\\w'’-]+))?`, 'gi');
const SHARE_TEXT = new RegExp(`${COMPARE_LEAD}((?:the\\s+)?(?:average|usual|norm|typical)|most|almost\\s+(?:all|every(?:one|body)?)|nearly\\s+(?:all|every(?:one|body)?)|virtually\\s+(?:all|every(?:one|body)?)|(?:every|any)(?:one|body)\\s+else|all\\s+(?:the\\s+)?others?|everyone|everybody)(?:\\s+(?:of\\s+)?(?:the\\s+)?(?:other\\s+)?([\\w'’-]+))?`, 'gi');
// "weighs >90% more than the average for his breed": read as above 90% of his breed
const PERCENT_MORE = new RegExp(`\\b(weighs?|weighing|stands?|is|he['’]s)?\\s*(?:(?:>|over|more\\s+than|at\\s+least|about|around|~)\\s*)?(\\d{1,2}(?:\\.\\d+)?)\\s*(?:%|percent|per\\s+cent)\\s+(more|heavier|fatter|bigger|larger|taller|bulkier)\\s+than\\s+(?:the\\s+)?(?:average|norm|typical|usual)(?:\\s+(?:for|of|in)\\s+(?:(?:the|their|his|its|her|all|an?)\\s+)*([\\w'’-]+))?`, 'gi');
// "as tall and as fat as an undergrad can get", "hit the limits for height and weight for
// undergraduates", "the biggest possible", "maximum size": the very top of that population,
// height, weight or both (pct 1, the largest size its rows reach).
const LIMIT_DIM = '(tall|fat|heavy|big|large|huge|massive|wide|height|weight|size)';
const LIMIT_DIMS = `${LIMIT_DIM}(?:\\s*(?:,|and|&|\\/)\\s*(?:as\\s+)?${LIMIT_DIM})?`;
const LIMIT_WHO = "(?:(?:a|an|any|the|my|our)\\s+)?((?:[\\w'’-]+\\s+){0,2}?)";
const LIMIT_TEXTS = [
    // "as tall and as fat (of an anthro) as a sophomore can get", "as big as they come", "as fat as possible"
    new RegExp(`(?<![\\w'’-])as\\s+${LIMIT_DIMS}(?:\\s+(?:of|for)\\s+an?\\s+[\\w'’-]+)?\\s+as\\s+(?:possible|(?:it|they)\\s+(?:gets?|comes?)|${LIMIT_WHO}(?:can|could|will|is\\s+able\\s+to|are\\s+able\\s+to)\\s+(?:ever\\s+)?(?:get|be|go|grow|come)|(?:an?\\s+)?([\\w'’-]+)\\s+(?:gets?|comes?))(?![\\w'’-])`, 'gi'),
    // "hits the limits for height and weight for undergraduates", "maxes out his height", "at the top of the range for size"
    new RegExp(`(?<![\\w'’-])(?:hits?|hitting|at|reach(?:es|ing)?|push(?:es|ing)?|max(?:es|ed|ing)?\\s+out)\\s+(?:the\\s+|his\\s+)?(?:very\\s+)?(?:upper\\s+|top\\s+)?(?:limits?|max(?:imums?)?|top|caps?|ceilings?)(?:\\s+of\\s+the\\s+range)?(?:\\s+(?:for|of|on|in))?\\s+(?:(?:his|the|their|both)\\s+)?${LIMIT_DIMS}(?:\\s+(?:for|of|among|in)\\s+(?:all\\s+)?(?:the\\s+)?(?:an?\\s+)?([\\w'’-]+))?`, 'gi'),
    // "maximum height and weight for an undergrad", "max size"; a number after it is a bound of its own
    new RegExp(`(?<![\\w'’-])(?:max(?:imum)?|maxed[- ]out|top|upper[- ]limit|highest\\s+possible)\\s+(?:(?<mid>[\\w'’-]+)\\s+)?${LIMIT_DIMS}(?!\\s*(?:of\\s+|:\\s*|is\\s+|=\\s*)?(?:about\\s+|around\\s+)?\\d)(?:\\s+(?:for|of|among)\\s+(?:all\\s+)?(?:the\\s+)?(?:an?\\s+)?([\\w'’-]+))?`, 'gi'),
    // "the tallest, fattest undergrad possible", "the biggest possible", "the fattest a sophomore can be"
    // "height and weight: undergrad max", "size: maximum"
    new RegExp(`(?<![\\w'’-])${LIMIT_DIMS}\\s*[:=–—-]\\s*(?:the\\s+)?(?:(?<mid>[\\w'’-]+)\\s+)?(?:max(?:imum)?|limit|cap|top)(?![\\w'’-])`, 'gi'),
    new RegExp(`(?<![\\w'’-])(tallest|fattest|heaviest|biggest|largest|widest)(?:\\s*(?:,|and|&)\\s*(tallest|fattest|heaviest|biggest|largest|widest))?\\s+(?:([\\w'’-]+)\\s+)?(?:possible|imaginable|there\\s+is|(?:a|an)\\s+([\\w'’-]+)\\s+(?:can|could)\\s+(?:get|be))(?![\\w'’-])`, 'gi'),
];
const limitPct = dims => {
    const pct = {};
    for (const d of dims.filter(Boolean).map(d => d.toLowerCase())) {
        if (/^(?:tall|tallest|height)$/.test(d)) pct.hAbove = 1;
        else if (/^(?:fat|fattest|heavy|heaviest|weight|wide|widest)$/.test(d)) pct.wAbove = 1;
        else { pct.hAbove = 1; pct.wAbove = 1; }
    }
    return pct;
};
const SHARE_WORDS = [[/^(?:most|(?:the\s+)?(?:average|usual|norm|typical))$/i, 0.5], [/^(?:almost|nearly|virtually)\s/i, 0.9], [/./, 0.99]];

const cloneBounds = b => b && { ...b, pct: { ...(b.pct || {}) }, ...(b.own && { own: { ...b.own } }) };
function mergeBounds(a, b) {
    if (!b) return a;
    if (!a) return cloneBounds(b);
    const out = cloneBounds(a);
    for (const k of ['hMin', 'wMin']) if (b[k] != null) out[k] = out[k] == null ? b[k] : Math.max(out[k], b[k]);
    for (const k of ['hMax', 'wMax']) if (b[k] != null) out[k] = out[k] == null ? b[k] : Math.min(out[k], b[k]);
    for (const k of ['hAbove', 'wAbove']) if (b.pct?.[k] != null) out.pct[k] = Math.max(out.pct[k] ?? 0, b.pct[k]);
    for (const k of ['hBelow', 'wBelow']) if (b.pct?.[k] != null) out.pct[k] = Math.min(out.pct[k] ?? 1, b.pct[k]);
    if (b.population) out.population = b.population;
    if (b.own) {
        out.own = { ...(out.own || {}) };
        for (const [k, v] of Object.entries(b.own)) out.own[k] = out.own[k] == null ? v : /Above$/.test(k) ? Math.max(out.own[k], v) : Math.min(out.own[k], v);
    }
    return out;
}

// "very fat", "a particularly rotund bear": well past the middle of his kind
const STRONGLY = /(?<![\w'’-])(?:very|really|super|extra|seriously|especially|particularly|exceptionally|unusually|extremely|incredibly|insanely|absurdly|ridiculously|massively|enormously|hugely|impossibly|unbelievably|morbidly|so|too)(?:\s+(?:very|super|extra))*\s+(?:[\w'’-]+\s*)?$/i;

// Words for size a cast that reads sizes has none of its own for: [a word to look for in the cast's, pattern, share].
const NO_WORD = "(?<![\\w'’-])(?<!\\bas\\s)";
// not a word for a part of him or something he has on him: "a huge sagging diaper", "small dark eyes"
const HIS_OWN = "(?![\\w'’-])(?!,?\\s+(?:(?!(?:with|in|and|whose|his|of|has|wearing|who)\\b)[\\w'’-]+,?\\s+){0,2}(?:cats?|otters?|loads?|dump|diapers?|belly|gut|cock|dick|ass|butt|chest|head|muzzle|teeth|horns?|antlers?|wings?|eyes?|paws?|feet|hands?|tails?|ears?|mane|grin|smile|yawn|farts?|burps?|piles?|mess|bulge|balls|fur|hair|coat|sleeves?|shorts|talk|while|time|bit)\\b)";
const SIZE_WORDS = [
    ['huge', `${NO_WORD}(?:huge|huger|hugest|massive|enormous|gigantic|giant|colossal)${HIS_OWN}`, { wAbove: 0.92 }],
    ['big', `${NO_WORD}(?:big|bigger|biggest|hulking)${HIS_OWN}`, { wAbove: 0.5 }],
    ['tall', `(?<!\\d\\s*(?:ft\\.?|feet|foot|in\\.?|inch(?:es)?|['’"”])\\s*)${NO_WORD}(?:tall|taller|tallest)${HIS_OWN}`, { hAbove: 0.5 }],
    ['small', `${NO_WORD}(?:short|shorter|shortest|small|smaller|smallest|tiny)${HIS_OWN}`, { hBelow: 0.5, wBelow: 0.5 }],
];

/** Every height or weight bound a sentence asks for, with where it sits in the sentence. */
function findBounds(sentence, populationOf, words = []) {
    const out = [];
    // the cast's own words for size, like "quite fat" for heavier than average. They hold for his own kind as
    // well as for everyone: the lightest polar bears outweigh most people, and none of them is a fat polar bear.
    for (const { re, bounds } of words) {
        for (const m of sentence.matchAll(re)) {
            const much = STRONGLY.test(m[0]) || STRONGLY.test(sentence.slice(0, m.index) + ' ');
            const own = Object.fromEntries(Object.entries(bounds.pct || {}).map(([k, v]) => [k, !much ? v : /Above$/.test(k) ? Math.max(v, 0.8) : Math.min(v, 0.2)]));
            out.push({ start: m.index, end: m.index + m[0].length, bounds: { ...cloneBounds(bounds), own } });
        }
    }
    const measures = [];
    for (const m of sentence.matchAll(HEIGHT_TEXT)) {
        measures.push({ start: m.index, end: m.index + m[0].length, kind: 'h', value: smallNumber(m[1]) + Number(m[2] || 0) / 12 });
    }
    for (const m of sentence.matchAll(WEIGHT_TEXT)) {
        const n = Number(m[1].replace(/,/g, '')) * (m[2] ? 1000 : 1) * (/^ton/i.test(m[3]) ? 2000 : 1);
        measures.push({ start: m.index, end: m.index + m[0].length, kind: 'w', value: n });
    }
    for (const x of measures) {
        const before = sentence.slice(Math.max(0, x.start - 40), x.start);
        const after = sentence.slice(x.end);
        const lo = x.kind + 'Min', hi = x.kind + 'Max';
        let bounds = null, start = x.start, end = x.end, m;
        // A bare "maximum" or "minimum" after a size bounds it only where it ends that phrase: in
        // "35,000 lb, maximum void cosmic cat" it starts the next one, a tier.
        // "35,000 lb; maximum" is a weight and then a detail of its own.
        const startsNext = mm => /(?:^|[\s,])(?:maximum|minimum|max\.?|min\.?)$/i.test(mm[0]) && (/,/.test(mm[0]) ||
            /^\s+(?!(?:for|and|or|but|please|though|if|in|as|of|weight|height|size|tall|heavy)\b)[a-z]/i.test(after.slice(mm[0].length)));
        if ((m = MIN_AFTER.exec(after)) && !startsNext(m)) { bounds = { [lo]: x.value }; end += m[0].length; }
        else if ((m = MAX_AFTER.exec(after)) && !startsNext(m)) { bounds = { [hi]: x.value }; end += m[0].length; }
        else if ((m = MIN_BEFORE.exec(before))) {
            // "over 7 feet" is more than 7 ft; "at least 7 feet" can be 7 ft
            const past = /(?:over|above|more\s+than|upwards\s+of|taller\s+than|heavier\s+than|bigger\s+than)\s*$/i.test(m[0]);
            bounds = { [lo]: x.value + (past ? (x.kind === 'w' ? 1 : 1 / 12) : 0) };
            start -= m[0].length;
        }
        else if ((m = MAX_BEFORE.exec(before))) { bounds = { [hi]: x.value }; start -= m[0].length; }
        else if (x.kind === 'w' && (m = WEIGHS_BEFORE.exec(before))) {
            const give = m[1] ? 0.05 * x.value : 0;
            bounds = { wMin: x.value - give, wMax: x.value + give };
            start -= m[0].length;
        }
        else if (x.kind === 'w' && (/(?:\b(?:is|was|['’]s|at|and)|,)\s*$/i.test(before) || /^\s*(?:,|and)\s*\d+\s*(?:ft|feet|foot|['’])/i.test(after)
            // "a 60,000lb feral rottweiler", "one is a 35,000lb cheetah": the weight in front of who it describes
            || (/(?:^|\b(?:a|an|one|the|is|was|['’]s|another|other|feral|anthro)\b|[(*_"“])\s*$/i.test(before) && /^[\s-]*[a-z]/i.test(after) && !/^[\s-]*(?:or|to|and|of|worth|more|less|heavier|lighter|bigger|smaller)\b/i.test(after)))
            && !RANGE_BEFORE.test(before)) {
            // "a freshman anthro canine, 11,700 lb and 8 ft tall": his weight
            bounds = { wMin: x.value, wMax: x.value };
        }
        else if ((m = RANGE_BEFORE.exec(before)) && (/^between\b/i.test(m[0]) || !/\band\s*$/i.test(m[0]))) {
            // "between 7 and 8 ft", "7-8 ft", "9,000 to 11,000 lb": the first number takes the second's unit
            let first = smallNumber(String(m[1]).replace(/,/g, ''));
            if (x.kind === 'w' && /k\s*(?:and|to|-|–|—)\s*$/i.test(m[0])) first *= 1000;
            if (first < x.value) bounds = { [lo]: first, [hi]: x.value };
            start -= m[0].length;
        }
        if (!bounds) continue;
        const tail = /^\s+(?:tall|high|heavy)\b/i.exec(sentence.slice(end));
        if (tail) end += tail[0].length;
        out.push({ start, end, bounds: { ...bounds, pct: {} } });
    }
    // "taller and fatter than 90%": above the 90th percentile of height and of weight;
    // "shorter than 90%": below the 10th.
    const share = (p, dims) => {
        const pct = {};
        for (const d of dims.filter(Boolean)) {
            const w = d.toLowerCase();
            const up = !/^(?:shorter|thinner|lighter|smaller)$/.test(w);
            const height = /^(?:taller|shorter|bigger|larger|smaller)$/.test(w);
            const weight = /^(?:fatter|thinner|heavier|lighter|bigger|larger|smaller|wider)$/.test(w);
            if (height) pct[up ? 'hAbove' : 'hBelow'] = up ? p : 1 - p;
            if (weight) pct[up ? 'wAbove' : 'wBelow'] = up ? p : 1 - p;
        }
        return pct;
    };
    for (const m of sentence.matchAll(PERCENT_TEXT)) {
        const p = Math.min(99, Number(m[3])) / 100;
        out.push({ start: m.index, end: m.index + m[0].length, bounds: { pct: share(p, [m[1], m[2]]), population: populationOf(m[5]) } });
    }
    for (const m of sentence.matchAll(PERCENT_MORE)) {
        if (out.some(o => o.start < m.index + m[0].length && o.end > m.index && o.bounds.pct && Object.keys(o.bounds.pct).length)) continue;
        const p = Math.min(99, Number(m[2])) / 100;
        const how = m[3].toLowerCase();
        const dims = how === 'more' ? (/^weigh/i.test(m[1] || '') ? ['heavier'] : /^stand/i.test(m[1] || '') ? ['taller'] : ['bigger']) : [how === 'bulkier' ? 'heavier' : how];
        out.push({ start: m.index, end: m.index + m[0].length, bounds: { pct: share(p, dims), population: populationOf(m[4]) } });
    }
    for (const m of sentence.matchAll(SHARE_TEXT)) {
        const p = SHARE_WORDS.find(([re]) => re.test(m[3]))[1];
        out.push({ start: m.index, end: m.index + m[0].length, bounds: { pct: share(p, [m[1], m[2]]), population: populationOf(m[4]) } });
    }
    for (const re of LIMIT_TEXTS) {
        for (const m of sentence.matchAll(re)) {
            const dims = m.slice(1, 3), words = m.slice(3).filter(Boolean).join(' ').trim().split(/\s+/);
            const popOf = w => populationOf(w) || populationOf(w + 's');
            // "maximum undergrad height" names whose maximum; "maximum hellhound size" is a tier and a size, not a limit
            if (m.groups?.mid && !popOf(m.groups.mid)) continue;
            // whoever "can get" there: "a sophomore", "undergraduates"; a word that names no population is his own tier
            const population = words.map(popOf).find(Boolean) || null;
            out.push({ start: m.index, end: m.index + m[0].length, bounds: { pct: limitPct(dims), population } });
        }
    }
    return out;
}

/**
 * Reads the player's message for people it asks for, using the cast's own words:
 * its species names and category words, form and tier words, and patterns for
 * things like age, name and wiping. Each person becomes a set of constraints the
 * rolls respect; everything not mentioned is rolled as usual.
 */
function compileRequests(spec, defs, noteRefs) {
    const path = 'requests';
    const speciesKey = spec.species || 'species';
    const speciesDef = defs[speciesKey];
    if (!speciesDef || speciesDef.type !== 'species') fail(path, `species must name a species generator`);
    if (!spec.rows || typeof spec.rows !== 'object' || !Object.keys(spec.rows).length) fail(path, 'rows needs at least one row template, one per tier');
    const firstTier = Object.keys(spec.rows)[0];
    for (const [tier, tpl] of Object.entries(spec.rows)) noteRefs(`${path}.rows.${tier}`, tpl);
    noteRefs(`${path}.heading`, spec.heading || '');

    const itemsOf = key => {
        const d = defs[key];
        if (!d) fail(path, `"${key}" is not a generator`);
        return Array.isArray(d.items) ? d.items.map(String) : Object.keys(d.items);
    };
    const variants = w => {
        const out = new Set([w, `${w}s`, `${w}es`]);
        if (/f$/.test(w)) out.add(`${w.slice(0, -1)}ves`);
        if (/y$/.test(w)) out.add(`${w.slice(0, -1)}ies`);
        if (/é/.test(w)) variants(w.replace(/é/g, 'e')).forEach(v => out.add(v));
        return [...out];
    };

    // word -> species names it means
    const speciesWords = new Map();
    // which of those words are plurals ("wolves", "horses"), so "the wolves" can mean everyone just brought up
    const baseWords = new Set(), pluralWords = new Set();
    const addSpecies = (word, names) => {
        const lower = word.toLowerCase();
        baseWords.add(lower);
        for (const v of variants(lower)) {
            if (!speciesWords.has(v)) speciesWords.set(v, new Set());
            names.forEach(n => speciesWords.get(v).add(n));
            if (v !== lower) pluralWords.add(v);
        }
    };
    const speciesNames = Object.keys(speciesDef.items);
    speciesNames.forEach(n => addSpecies(n, [n]));
    for (const [word, keys] of Object.entries(spec.categories || {})) {
        const names = [].concat(keys).flatMap(itemsOf).filter(n => n in speciesDef.items);
        addSpecies(word, names);
    }
    baseWords.forEach(w => pluralWords.delete(w));
    const byLength = [...speciesWords.keys()].sort((a, b) => b.length - a.length);
    const speciesRe = new RegExp(`(?<![\\w'’-])(${byLength.map(escapeRe).join('|')})(?![\\w'’-])`, 'gi');

    // a species written right before one that takes a base is that base: "Doberman protogen"
    const bases = spec.bases || {};
    const baseItems = Object.fromEntries(Object.entries(bases).map(([sp, key]) => [sp, itemsOf(key)]));

    const wordList = (words, make) => words.map(w => ({ re: new RegExp(`(?<![\\w'’-])${escapeRe(w)}(?![\\w'’-])`, 'gi'), make }));
    const markers = [];
    for (const [form, words] of Object.entries(spec.forms || {})) markers.push(...wordList(words, () => ({ form })));
    for (const [tier, words] of Object.entries(spec.tiers || {})) markers.push(...wordList(words, () => ({ tier })));
    for (const f of spec.fields || []) {
        markers.push({
            re: new RegExp(f.match, f.caseSensitive ? 'g' : 'gi'),
            make: m => {
                const sub = t => String(t).replace(/\$(\d)/g, (_, d) => m[d] ?? '');
                const got = {};
                if (f.fix) got.fix = Object.fromEntries(Object.entries(f.fix).map(([k, v]) => [k, sub(v)]));
                if (f.contains) got.contains = Object.fromEntries(Object.entries(f.contains).map(([k, v]) => [k, sub(v).toLowerCase()]));
                if (f.tier) got.tier = f.tier;
                return got;
            },
        });
        for (const k of [...Object.keys(f.fix || {}), ...Object.keys(f.contains || {})]) {
            if (!defs[k]) fail(path, `field "${f.match}" names "${k}", which is not a generator`);
        }
    }
    // The cast's words for favorite kinks: { key, words: word -> item, values }, one for each generator of them.
    const kinkWords = [];
    // tagField generator -> its own words and the patterns that lead into them
    const tagWords = [];
    // Optional cast-defined closed vocabulary. A pattern's first capture is the
    // requested text; longest whole labels or aliases win, never invented tags.
    for (const [key, config] of Object.entries(spec.tagFields || {})) {
        const d = defs[key];
        if (!d || !['choose', 'list'].includes(d.type)) fail(path, 'tagFields: ' + key + ' must be a list or choose generator');
        const mode = config.mode || (d.type === 'choose' ? 'append' : 'replace');
        if (!['append', 'replace'].includes(mode) || (mode === 'replace' && d.type !== 'list'))
            fail(path, 'tagFields: invalid mode for ' + key);
        const values = itemsOf(d.like && !d.items ? d.like : key);
        const words = new Map(values.map(v => [v.toLowerCase(), v]));
        for (const [alias, raw] of Object.entries(config.aliases || {})) {
            // An alias can name one entry, or a list of entries meaning "one of these": "intellectual interests".
            const list = Array.isArray(raw);
            if (list && !((mode === 'append' && d.type === 'choose') || (mode === 'replace' && d.type === 'list'))) fail(path, 'tagFields: a list alias for ' + key + ' needs a choose generator in append mode or a list generator in replace mode');
            for (const v of [].concat(raw)) if (!values.includes(v)) fail(path, 'tagFields: alias for ' + key + ' names unknown item ' + v);
            const value = list ? { anyOf: [...raw] } : raw;
            const lower = alias.toLowerCase();
            if (words.has(lower) && JSON.stringify(words.get(lower)) !== JSON.stringify(value)) fail(path, 'tagFields: ambiguous alias ' + alias);
            words.set(lower, value);
        }
        tagWords.push({ key, words, values });
        const terms = [...words.keys()].sort((a, b) => b.length - a.length);
        const matchTag = new RegExp('(?<![\\w\\x27’-])(' + terms.map(escapeRe).join('|') + ')(?![\\w\\x27’-])', 'gi');
        const patterns = config.patterns || ['\\b' + escapeRe(key) + '\\s*:\\s*([^.;!?\n]+)'];
        if (patterns.some(p => /^something$/.test(new RegExp(p, 'i').exec('favorite kinks: something')?.[1]?.trim() ?? ''))) kinkWords.push({ key, words, values });
        tagWords.at(-1).patterns = patterns;
        for (const pattern of patterns) {
            markers.push({
                re: new RegExp(pattern, 'gdi'),
                scan: m => {
                    const fragment = m[1] || '';
                    const offset = m.indices[1]?.[0] ?? m.index;
                    const hits = [];
                    for (const hit of fragment.matchAll(matchTag)) {
                        const before = fragment.slice(0, hit.index);
                        if (/\b(?:not|never|no|without|isn't|doesn't like)\s+(?:a\s+|an\s+|very\s+)?$/i.test(before)) continue;
                        const value = words.get(hit[1].toLowerCase());
                        hits.push({
                            start: offset + hit.index,
                            end: offset + hit.index + hit[0].length,
                            got: mode === 'append' ? { add: { [key]: [value] } } : { fix: { [key]: value } },
                        });
                    }
                    return hits;
                },
            });
        }
    }
    const loneWords = new RegExp(`(?<![\\w'’-])(${(spec.people || []).map(escapeRe).join('|') || '(?!)'})(?![\\w'’-])`, 'gi');
    const self = new RegExp(spec.self || "\\b(?:i'?m|i am)\\s+(?:a|an)\\s+(?:[\\w'’-]+\\s+){0,2}$", 'i');
    // "a tier 3 hellhound", "a level-5 cosmic cat", "a 4/5 hellhound": a number that ranks someone doesn't count people
    const count = /(?<!\b(?:tiers?|levels?|lvl|ranks?|class|grade|stage|number|no\.?|#)[\s:=#-]*)(?<!\/\s*)\b(two|three|four|five|six|a couple of|a pair of|[2-6])(?!\s*(?:\/|%)|(?:st|nd|rd|th)?-(?:tier|level|rank)\b|(?:st|nd|rd|th)?\s+(?:tier|level|rank)\b(?!\s*[-:=#]?\s*\d))\s+(?:(?!(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten)\b)[\w'’-]+\s+){0,3}$/i;
    // "5 residents, including me" is four other people
    const countOf = (before, after, player) => {
        const n = (before.match(count) || [])[1];
        let k = n ? (NUMBER_WORDS[n.toLowerCase()] || Number(n)) : 1;
        const who = '(?:me|myself|us|him|himself' + (player ? '|' + escapeRe(player) : '') + ')';
        if (n && new RegExp('^[\\s,(]*(?:(?:and\\s+)?(?:including|counting|with)\\s+' + who + '\\b|' + who + '\\s+included\\b)', 'i').test(after)) k = Math.max(1, k - 1);
        return k;
    };
    // "Current status: housemate" on a pasted card says what someone already described is
    const cardLabel = /^\s*[-*•]?\s*(?:current\s+status|status|standing|role|occupation|relationships?|knows\s+about\s+[\w'’-]+)\s*:/i;
    const continues = /^\s*(?:he|he's|he is|his|him)\b/i;
    const max = spec.maxPeople || 6;
    // Opt-in: age intervals are constraints, not extra people or exact ages.
    const agePattern = /\b(?:between\s+(?:the\s+)?ages?\s+(\d{2})\s+and\s+(\d{2})|(?:ages?|aged)\s+(\d{2})\s*(?:[-–—]|to)\s*(\d{2})|between\s+(\d{2})\s+and\s+(\d{2})\s+years?\s+old|(?:ages?|aged)\s*:?\s*(?:between|from)\s+(\d{2})\s+(?:and|to)\s+(\d{2}))\b/gi;
    if (spec.ageBounds) {
        for (const [group,type] of [['listGenerators','list'],['rangeGenerators','range']]) {
            if (!Array.isArray(spec.ageBounds[group]) || spec.ageBounds[group].some(k => defs[k]?.type !== type))
                fail(path, 'ageBounds.' + group + ' must name ' + type + ' generators');
        }
    }

    // Whether a later description can be the same person as one already asked for, and folding it in.
    const overlap = (a, b) => !a || !b || [...a].some(x => b.has(x));
    const fits = (q, p) => (!p.tier || !q.tier || p.tier === q.tier) &&
        overlap(q.species.names, p.species.names) && overlap(q.species.forms, p.species.forms) &&
        Object.entries(p.fix).every(([k, v]) => q.fix[k] === undefined || q.fix[k] === v);
    const fold = (q, p) => {
        if (p.species.names) q.species.names = q.species.names ? new Set([...q.species.names].filter(n => p.species.names.has(n))) : new Set(p.species.names);
        if (p.species.forms) q.species.forms = q.species.forms ? new Set([...q.species.forms].filter(f => p.species.forms.has(f))) : new Set(p.species.forms);
        if (p.tier) q.tier ??= p.tier;
        Object.assign(q.fix, p.fix);
        for (const [k, v] of Object.entries(p.contains)) (q.contains[k] ??= []).push(...v);
        for (const [k, v] of Object.entries(p.add)) (q.add[k] ??= []).push(...v);
        if (p.ageRange) q.ageRange = [...p.ageRange];
        if (p.bounds) q.bounds = mergeBounds(q.bounds, p.bounds);
        if (p.said && !GENERIC_PERSON.test(p.said) && !(q.who || '').includes(p.said)) q.who = q.who ? `${p.said}, ${q.who}` : p.said;
    };
    // "the horse", "that feral", "the big sweaty Shire horse": a definite mention, with nothing between
    // the article and the species or form but describing words.
    const definite = /\b(?:the|that|this|these|those)\s+(?:(?!(?:a|an|and|or|but|to|of|for|with|from|by|at|on|in|into|onto|over|under|behind|beside|near|like|than|is|was|are|were|other|another|second|third|fourth|fifth|sixth|next|new|different|last)\b)[\w'’-]+,?\s+){0,4}$/i;

    const merge = (person, got) => {
        if (got.ageRange) person.ageRange = [...got.ageRange];
        if (got.bounds) person.bounds = mergeBounds(person.bounds, got.bounds);
        if (got.form) (person.species.forms ??= new Set()).add(got.form);
        if (got.tier) person.tier ??= got.tier;
        if (got.fix) Object.assign(person.fix, got.fix);
        if (got.add) for (const [k, vs] of Object.entries(got.add)) (person.add[k] ??= []).push(...vs);
        // two patterns that read the same thing ("tier 3" and "strong") ask for it once
        if (got.contains) for (const [k, v] of Object.entries(got.contains)) { const has = (person.contains[k] ??= []); if (!has.includes(v)) has.push(v); }
    };

    // Size bounds are opt-in. populations names the words for each tier's people, so
    // "taller than 90% of undergraduates" is measured against students.
    const populations = new Map();
    if (spec.sizeBounds) {
        if (typeof spec.sizeBounds !== 'object') fail(path, 'sizeBounds must be an object');
        for (const [tier, words] of Object.entries(spec.sizeBounds.populations || {})) {
            if (!spec.rows[tier]) fail(path, `sizeBounds.populations names "${tier}", which has no row`);
            [].concat(words).forEach(w => populations.set(String(w).toLowerCase(), tier));
        }
    }
    // "than 90% of his breed": measured against his own species
    const populationOf = word => !word ? null : /^(?:breed|breeds|species|kind|type)$/i.test(word) ? '#species' : populations.get(word.toLowerCase()) || null;
    // sizeBounds.words: [{"match": "...", "pct": {"wAbove": 0.5}}] or with hMin/hMax/wMin/wMax
    const castSizes = spec.sizeBounds?.words || [];
    const sizeWords = [...castSizes, ...(spec.sizeBounds ? SIZE_WORDS.filter(([w]) => !castSizes.some(c => new RegExp(c.match, 'i').test(w))).map(([, match, pct]) => ({ match, pct })) : [])].map((w, n) => {
        const at = `${path}.sizeBounds.words[${n}]`;
        if (typeof w?.match !== 'string') fail(at, 'needs a match pattern');
        let re;
        try { re = new RegExp(w.match, 'gi'); } catch (err) { fail(at, err.message); }
        const pct = w.pct || {};
        if (Object.entries(pct).some(([k, v]) => !['hAbove', 'hBelow', 'wAbove', 'wBelow'].includes(k) || !(v >= 0 && v <= 1))) fail(at, 'pct takes hAbove, hBelow, wAbove or wBelow between 0 and 1');
        const bounds = { pct: { ...pct } };
        for (const k of ['hMin', 'hMax', 'wMin', 'wMax']) if (w[k] != null) bounds[k] = Number(w[k]);
        return { re, bounds };
    });

    // Words that point back at people already asked for: "two of them", "the other two",
    // "those two", "they", "my roommates". A group of two or more is what they point into.
    const N = '(one|two|three|four|five|six|[1-6])';
    const NOT_NOUN = 'are|is|were|was|have|has|had|should|shall|will|would|can|could|may|might|must|get|gets|got|do|does|did|need|needs|want|wants|like|likes|love|loves|of|and|or|but|to|in|on|at|with|who|that|both|all|each|also|just|seem|seems|look|looks|walk|walks|come|comes';
    const NOUN = `(?:\\s+(?!(?:${NOT_NOUN})\\b)[a-z][\\w'’-]*)?`;
    const VERB_NEXT = "(?=\\s+(?:is|was|has|'s|’s|should|will|would|can|gets|needs|wants|likes|loves|enjoys|seems|looks)\\b)";
    const OF_THEM = '(?:\\s+of\\s+(?:them|those|these|us))';
    const REF_PATTERNS = [
        ['ends', new RegExp(`^the\\s+(first|last)\\s+${N}${OF_THEM}?${NOUN}(?![\\w'’-])`, 'i')],
        ['index', /^the\s+(first|second|third|fourth|fifth|sixth|last)(?:\s+(?:one|guy|dude|of\s+them))?(?![\w'’-])/i],
        ['other', new RegExp(`^(?:the\\s+)?(?:other|remaining)\\s+${N}${OF_THEM}?${NOUN}(?![\\w'’-])`, 'i')],
        ['other', new RegExp(`^the\\s+other(?:\\s+one)?(?:${VERB_NEXT}|(?=\\s*[,.;!?)]|$))`, 'i'), 1],
        ['other', new RegExp(`^the\\s+rest${OF_THEM}?(?![\\w'’-])`, 'i'), null],
        ['some', new RegExp(`^${N}${OF_THEM}(?![\\w'’-])`, 'i')],
        ['some', new RegExp(`^one${VERB_NEXT}`, 'i'), 1],
        ['recent', new RegExp(`^(?:those|these|the)\\s+${N}${OF_THEM}?${NOUN}(?![\\w'’-])`, 'i')],
        ['both', new RegExp(`^both${OF_THEM}?(?![\\w'’-])`, 'i'), 2],
        ['all', new RegExp(`^(?:all|each|every\\s+one)(?:\\s+${N})?${OF_THEM}?(?![\\w'’-])`, 'i')],
        ['group', /^(?:they|these|those)(?:['’](?:re|ve|ll|d))?(?![\w'’-])/i, null],
        ['he', /^(?:he|he['’](?:s|ll|d)|his|him)(?![\w'’-])/i, null],
    ];
    const ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth'];
    const clauseStart = /(?:^|[,;:(—–]|\b(?:and|but|while|whereas|though|although|that|so|because|since|as|then)\b)[\s*_(]*/gi;
    // "my roommate lottery assignment", "the roommate agreement": the word says what kind of lottery or
    // paper it is and brings nobody in. A home it gives the player ("my roommate lottery assignment is
    // a cabin with 5 residents") counts him among its residents.
    const personWord = `(?<![\\w'’-])(?:${[...(spec.people || []), ...Object.values(spec.tiers || {}).flat()].map(escapeRe).join('|') || '(?!)'})`;
    const paperwork = "\\s+(?:housing\\s+)?(?:lottery|lotteries|assignments?|agreements?|contracts?|notices?|notifications?|arrangements?|placements?|questionnaires?|surveys?|applications?)(?![\\w'’-])";
    const aboutPeople = new RegExp(`${personWord}(?=${paperwork})`, 'gi');
    const homeOf = new RegExp(`(\\b(?:my|our)\\s+(?:[\\w'’-]+\\s+){0,3}?${personWord}${paperwork}[^.!?;\\n]*?\\b(?:two|three|four|five|six|[2-6])\\s+(?:residents|occupants|tenants|people|students))(?![\\w'’-])(?!\\s*,?\\s*\\(?(?:and\\s+)?(?:including|counting|excluding|besides|other|not|with\\s+(?:me|myself|us))\\b)`, 'gi');
    const pluralPeople = [...(spec.people || []), ...Object.values(spec.tiers || {}).flat(), ...(spec.forms ? Object.values(spec.forms).flat() : [])]
        .filter(w => /[^s]s$/i.test(w));
    // "the taller and fatter roommates", "my roommates": plural people already met, not new ones
    const definitePeople = pluralPeople.length ? new RegExp(`(?<![\\w'’-])(?:the|these|those|my|our)\\s+(?:(?!(?:a|an|of|to|for|with|from|than|is|are|was|were|two|three|four|five|six|\\d)\\b)[\\w'’-]+,?\\s+(?:(?:and|or|&)\\s+)?){0,3}(?:${pluralPeople.map(escapeRe).join('|')})(?![\\w'’-])`, 'gi') : null;
    function findRefs(sentence) {
        const refs = [];
        for (const c of sentence.matchAll(clauseStart)) {
            const at = c.index + c[0].length;
            const rest = sentence.slice(at);
            for (const [kind, re, fixed] of REF_PATTERNS) {
                const m = re.exec(rest);
                if (!m) continue;
                if (refs.some(r => r.start === at)) break;
                if (kind === 'ends') refs.push({ start: at, end: at + m[0].length, kind, from: m[1].toLowerCase(), n: smallNumber(m[2]) });
                else if (kind === 'index') refs.push({ start: at, end: at + m[0].length, kind, at: ORDINALS.indexOf(m[1].toLowerCase()) });
                else refs.push({ start: at, end: at + m[0].length, kind, n: fixed !== undefined ? fixed : m[1] ? smallNumber(m[1]) : null });
                break;
            }
        }
        if (definitePeople) for (const m of sentence.matchAll(definitePeople)) {
            if (!refs.some(r => m.index < r.end && m.index + m[0].length > r.start)) refs.push({ start: m.index, end: m.index + m[0].length, kind: 'recent', n: null });
        }
        return refs.sort((a, b) => a.start - b.start);
    }
    // Which of the group a reference means. "Two of them" takes the next two nobody has picked out
    // yet; "the other two" the ones the last reference left out; "those two" the last ones named.
    function resolveRefs(refs, group, state) {
        let { focus, taken } = state;
        taken = new Set(taken);
        const out = [];
        for (const r of refs) {
            let targets = null;
            // one person can only be "he" or "the first"
            if (group.length < 2 && !['he', 'index'].includes(r.kind)) continue;
            if (r.kind === 'he') {
                targets = focus?.length === 1 ? focus : group.length === 1 ? group : null;
            } else if (r.kind === 'some') {
                const free = group.filter(p => !taken.has(p));
                if (r.n && free.length >= r.n) targets = free.slice(0, r.n);
            } else if (r.kind === 'other') {
                const free = focus && focus.length < group.length ? group.filter(p => !focus.includes(p)) : group.filter(p => !taken.has(p));
                targets = r.n == null ? free : free.length >= r.n ? free.slice(0, r.n) : null;
            } else if (r.kind === 'recent') {
                targets = focus && (r.n == null || focus.length === r.n) ? focus : (r.n == null || group.length === r.n) ? group : null;
            } else if (r.kind === 'ends') {
                if (group.length >= r.n) targets = r.from === 'first' ? group.slice(0, r.n) : group.slice(-r.n);
            } else if (r.kind === 'index') {
                const i = r.at < 0 ? group.length - 1 : r.at;
                if (i < group.length) targets = [group[i]];
            } else if (r.kind === 'both') {
                targets = focus?.length === 2 ? focus : group.length === 2 ? group : null;
            } else if (r.kind === 'all') {
                targets = r.n == null || r.n === group.length ? group : null;
            } else if (focus && focus.length < group.length) {
                // "they" right after "the second roommate" is him; a list that fits the whole group can still take it
                targets = focus;
                r.alt = group;
            } else targets = group;
            if (!targets?.length) continue;
            if (['some', 'other', 'ends', 'index'].includes(r.kind)) targets.forEach(p => taken.add(p));
            focus = targets;
            out.push({ ...r, targets });
        }
        return { refs: out, state: { focus, taken } };
    }

    const isWhat = new RegExp("^(?:\\s*,)?\\s*(?:(?:is|are|was|were|be|['’]s|['’]re|should\\s+be|will\\s+be|would\\s+be|must\\s+be|ha(?:s|ve)\\s+to\\s+be|looks?\\s+like|seems?\\s+(?:like|to\\s+be)|turns?\\s+out\\s+to\\s+be|both|all|each|also|just|still|really)\\s+)*(?:(?:a|an|one|two|three|four|five|six|[1-6])\\s+)?(?:(?!(?:with|to|for|beside|next|near|by|and|or|from|behind|of|at|on|in|into|onto|over|under|like|than|talking|looking|sitting|standing|lying|watching|holding|carrying|followed|joined)\\b)[\\w'’-]+,?\\s+){0,6}$", 'i');
    function read(message, player) {
        const people = [];
        const name = typeof player === 'string' && player.trim() && player.trim() !== 'the player' ? player.trim() : null;
        const playerSelf = name ? new RegExp(`\\b${escapeRe(name)}(?:['’]s|\\s+(?:is|was|will\\s+be|becomes))\\s+(?:(?:a|an|also|still|now|just)\\s+)*(?:[\\w'’-]+\\s+){0,2}$`, 'i') : null;
        const isSelf = before => self.test(before) || (playerSelf && playerSelf.test(before));
        let last = null;
        let lastGroup = [];
        let groupState = { focus: null, taken: new Set() };
        // A counted group asked for before anyone in it was described ("generate 4 character cards
        // for my roommates") is filled in by the descriptions that follow one person at a time:
        // "- 1 roommate will be an anthro Samoyed." takes the next member nobody has described yet.
        let announced = null;
        // "…a cabin with 5 residents including himself. Generate 4 character cards for his roommates."
        // counts the same four again rather than four more: the undescribed people already asked for
        const recount = (p, n, sentence) => {
            if (!announced || p.species.names || p.species.forms) return null;
            const open = announced.members.filter(m => !announced.filled.has(m));
            if (n !== open.length || !open.every(m => !m.species.names && !m.species.forms && fits(m, p))) return null;
            if (/\b(?:more|another|other|others|new|else|extra|additional)\b/i.test(sentence)) return null;
            if (/\b(?:walks?|walked|walking|comes?|came|coming|arrives?|arrived|arriving|enters?|entered|entering|shows?\s+up|showed\s+up|joins?|joined|steps?\s+(?:in|out|up)|stepped\s+(?:in|out|up))\b/i.test(sentence)) return null;
            return open;
        };
        // a numbered list item ("1. An anthro Samoyed") is a list item, not a sentence ending after "1."
        // "Out of character:" talks about the message, not a character in it
        for (const sentence of String(message).replace(/<(scene-task|player-pose)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '\n').replace(/\b(?:out[\s-]+of|in)[\s-]+character\b|\bOOC\b/gi, m => ' '.repeat(m.length)).replace(homeOf, '$1 including me').replace(aboutPeople, m => ' '.repeat(m.length)).replace(/^([ \t]*)\(?\d{1,2}[.)][ \t]+/gm, '$1- ').split(/(?<=[.!?;][*_)"”’']*)\s+|\n+/)) {
            if (!sentence.trim()) continue;
            // who this sentence brings up
            let anchors = [];
            // what the request patterns recognize in this sentence ("maximum", "fire-type", "feral"),
            // so a kind word after a species with only those between can be read as the same person
            const described = [];
            for (const { re } of markers) for (const m of sentence.matchAll(re)) described.push([m.index, m.index + m[0].length]);
            // "Samoyed hellhound", "feral cheetah maximum void cosmic cat", "husky dog": a word for a kind
            // right after a species it includes, with nothing but descriptors between, is that one person
            const sameOne = (prev, start, names) => {
                const gap = sentence.slice(prev.end, start);
                if (/[,;:()&/]|\b(?:and|or|nor|plus|with|but|then|another|a|an|the|his|their|of|to)\b/i.test(gap)) return null;
                for (let i = 0; i < gap.length; i++) {
                    if (/[\s-]/.test(gap[i])) continue;
                    const at = prev.end + i;
                    if (!described.some(([s, e]) => s <= at && at < e)) return null;
                }
                const both = [...prev.names].filter(n => names.has(n));
                return both.length ? new Set(both) : null;
            };
            for (const m of sentence.matchAll(speciesRe)) {
                const word = m[1].toLowerCase();
                const before = sentence.slice(0, m.index);
                const prev = anchors[anchors.length - 1];
                const names = speciesWords.get(word);
                const takesBase = [...names].find(n => n in bases);
                if (prev && takesBase && names.size === 1 && /^\s*$/.test(sentence.slice(prev.end, m.index))) {
                    // "Doberman protogen": the earlier word was this one's base
                    // a base can itself be built on a base: "{hellhoundBase} hellhound"
                    const plain = b => b.replace(/\{[^}]+\}\s*/g, '').toLowerCase();
                    const base = baseItems[takesBase].find(b => prev.names.has(b) || plain(b) === prev.word || [...prev.names].some(n => n.toLowerCase() === plain(b)));
                    if (base) prev.fix[bases[takesBase]] = base;
                    prev.names = new Set([takesBase]);
                    prev.end = m.index + m[0].length;
                    prev.word = word;
                    continue;
                }
                const joined = prev && sameOne(prev, m.index, names);
                if (joined) {
                    prev.names = joined;
                    prev.end = m.index + m[0].length;
                    prev.word = word;
                    continue;
                }
                if (isSelf(before)) continue;
                anchors.push({ start: m.index, end: m.index + m[0].length, word, names: new Set(names), fix: {}, count: countOf(before, sentence.slice(m.index + m[0].length), name) });
            }
            const found = [];
            for (const { re, make, scan } of markers) for (const m of sentence.matchAll(re)) {
                if (scan) found.push(...scan(m));
                else found.push({ start: m.index, end: m.index + m[0].length, got: make(m) });
            }
            if (spec.ageBounds) {
                for (const m of sentence.matchAll(agePattern)) {
                    const lo = Number(m[1] ?? m[3] ?? m[5] ?? m[7]);
                    const hi = Number(m[2] ?? m[4] ?? m[6] ?? m[8]);
                    if (lo > hi) continue;
                    const end = m.index + m[0].length;
                    // A range beginning with "aged 21" is not a request for exact age 21.
                    for (let j = found.length - 1; j >= 0; j--) {
                        const f = found[j];
                        if (f.start < end && f.end > m.index && Object.keys(f.got.fix || {}).some(k => spec.ageBounds.rangeGenerators.includes(k))) found.splice(j, 1);
                    }
                    found.push({start: m.index, end, got: {ageRange: [lo, hi]}});
                }
            }
            if (spec.ageBounds && !found.some(f => f.got.ageRange)) {
                for (const m of sentence.matchAll(/\bfreshm[ae]n\s*[,:(]?\s*(\d{2})\s*[-–—]\s*(\d{2})(?=\s*[*).,;!?]*\s*$)/gi)) {
                    const lo=Number(m[1]), hi=Number(m[2]);
                    if (lo <= hi) found.push({start:m.index,end:m.index+m[0].length,got:{ageRange:[lo,hi]}});
                }
            }
            if (spec.sizeBounds) {
                for (const b of findBounds(sentence, populationOf, sizeWords)) {
                    // "7 feet tall at minimum" is a bound, not an exact 7 ft or a word for big.
                    for (let j = found.length - 1; j >= 0; j--) {
                        const f = found[j];
                        if (f.start < b.end && f.end > b.start && !f.got.tier && !f.got.form && !f.got.ageRange && !f.got.add && !f.got.bounds) found.splice(j, 1);
                    }
                    found.push({ start: b.start, end: b.end, got: { bounds: b.bounds } });
                }
            }
            if (spec.tagFields) found.sort((a, b) => a.start - b.start || a.end - b.end);
            // "All 4 of them are freshman anthros" with nobody brought up yet: four people, described
            // before anyone in them is named, who wait to be filled in one at a time.
            if (spec.groupClauses && !lastGroup.length) {
                const r = findRefs(sentence).find(r => ['all', 'recent', 'both', 'some'].includes(r.kind) && (r.kind === 'both' ? 2 : r.n) >= 2);
                if (r) {
                    const n = r.kind === 'both' ? 2 : r.n;
                    const firstNew = people.length;
                    for (let k = 0; k < n && people.length < max; k++) people.push({ species: { names: null, forms: null }, tier: null, fix: {}, contains: {}, add: {}, who: `${ordinal(k + 1)} of the ${n}` });
                    lastGroup = people.slice(firstNew);
                    groupState = { focus: lastGroup, taken: new Set() };
                    if (lastGroup.length > 1) announced = { members: lastGroup, filled: new Set() };
                }
            }
            // "2 of them are 21 to 24. The other 2 are huge. They should be a Samoyed, an arctic wolf, a
            // Tibetan mastiff and a malamute." describes the group just asked for instead of adding people.
            if (spec.groupClauses && lastGroup.length >= 1) {
                // what the player says about himself ("James is a freshman", "I'm not a wolf") describes nobody here
                // (only the player and negations: "each of them" in the cast's own skip list still describes them)
                const notThem = before => /\b(?:i['’]?m|i\s+am)\s+(?:(?:a|an|also|still)\s+)*(?:[\w'’-]+\s+){0,2}$/i.test(before) ||
                    (playerSelf && playerSelf.test(before)) || /\b(?:not|no|never)\s+(?:(?:a|an|any)\s+)?(?:[\w'’-]+\s+)?$/i.test(before);
                for (let j = found.length - 1; j >= 0; j--) if (notThem(sentence.slice(0, found[j].start))) found.splice(j, 1);
                let { refs, state } = resolveRefs(findRefs(sentence), lastGroup, groupState);
                // A sentence that names nobody goes on about whoever was just being described:
                // "The first roommate: wiping level 4. Freshman. Enjoys boxing. Age between 26 and 32."
                const aboutPlayer = /^[\s*_("“]*(?:i|i['’](?:m|ve|ll|d)|my|me|we|our|us)\b/i.test(sentence) || (name && new RegExp(`^[\\s*_("“]*${escapeRe(name)}\\b`, 'i').test(sentence));
                // Anything that could be someone new ("a freshman, 21-24", "a professor walks in") is left
                // to the readings below.
                // A bare "Freshman." just goes on describing him.
                const mayBeNew = [...sentence.matchAll(loneWords)].length ||
                    found.some(f => (f.got.form || f.got.tier) && /\b(?:a|an|another|one|two|three|four|five|six|[1-6])\s+(?:[\w'’-]+\s+){0,2}$/i.test(sentence.slice(0, f.start)));
                if (!refs.length && !anchors.length && groupState.focus?.length && found.length && !aboutPlayer && !mayBeNew) {
                    refs = [{ start: 0, end: 0, kind: 'recent', targets: groupState.focus }];
                    state = groupState;
                }
                const lead = refs.filter(r => !anchors.length || r.start < anchors[0].start);
                let handled = false;
                if (refs.length && !anchors.length) {
                    // Anyone new in the same sentence still comes in: "They watch as a stranger walks in."
                    // A role or form word brings someone in only with an article or a count of its own:
                    // "a professor walks in" does, "both freshmen" describes the group.
                    // "Each of them is a freshman" and "those two are both freshmen" say what they are.
                    const indefinite = /\b(?:a|an|another|one|two|three|four|five|six|[1-6])\s+(?:[\w'’-]+\s+){0,2}$/i;
                    const predicate = /(?<!\bthere\s)\b(?:is|are|was|were|be|been|being|become|becomes|['’]s|['’]re)\s+(?:(?:both|all|also|each|still|now|just)\s+)*(?:(?:a|an|one|two|three|four|five|six|[1-6])\s+)?(?:[\w'’-]+\s+){0,2}$/i;
                    const said = r => /['’](?:s|re)$/i.test(sentence.slice(r.start, r.end)) ? '' : 'is ';
                    const bringsIn = f => {
                        const before = sentence.slice(0, f.start);
                        const m = indefinite.exec(before);
                        const ofRef = refs.some(r => r.end <= f.start && /^(?:\s*,)?\s*(?:is|are|was|were|['’]s|['’]re)\b/i.test(said(r) ? sentence.slice(r.end, f.start) : ' is' + sentence.slice(r.end, f.start)) && isWhat.test(sentence.slice(r.end, f.start)));
                        return m && !refs.some(r => m.index >= r.start && m.index < r.end) && !predicate.test(before) && !ofRef;
                    };
                    const lone = (cardLabel.test(sentence) ? [] : [...sentence.matchAll(loneWords)].map(m => ({ start: m.index, end: m.index + m[0].length }))
                        .concat(found.filter(f => (f.got.form || f.got.tier) && bringsIn(f)).map(f => ({ start: f.start, end: f.end }))))
                        .filter(a => !refs.some(r => a.start < r.end && a.end > r.start) && !isSelf(sentence.slice(0, a.start)))
                        .sort((a, b) => a.start - b.start);
                    const slots = refs.map(r => ({ ...r, got: [] }));
                    let fresh = null;
                    if (lone.length) {
                        fresh = { start: lone[0].start, end: lone[0].end, got: [], count: countOf(sentence.slice(0, lone[0].start), sentence.slice(lone[0].end), name) };
                        slots.push(fresh);
                    }
                    for (const f of found) {
                        let best = slots[0], gap = Infinity;
                        for (const s of slots) {
                            const g = f.end <= s.start ? s.start - f.end : f.start >= s.end ? f.start - s.end : 0;
                            if (g < gap || (g === gap && f.start >= s.end)) { best = s; gap = g; }
                        }
                        best.got.push(f.got);
                    }
                    for (const s of slots) if (s !== fresh) for (const t of s.targets) s.got.forEach(g => merge(t, g));
                    groupState = state;
                    last = refs[refs.length - 1].targets.at(-1);
                    if (fresh) {
                        const p = { species: { names: null, forms: null }, tier: null, fix: {}, contains: {}, add: {} };
                        fresh.got.forEach(g => merge(p, g));
                        const again = recount(p, fresh.count, sentence);
                        if (again) { for (const m of again) fold(m, p); fresh = null; }
                    }
                    if (fresh) {
                        const p = { species: { names: null, forms: null }, tier: null, fix: {}, contains: {}, add: {} };
                        fresh.got.forEach(g => merge(p, g));
                        const firstNew = people.length;
                        const said = sentence.slice(fresh.start, fresh.end);
                        for (let k = 0; k < fresh.count && people.length < max; k++) people.push({ ...p, species: { names: null, forms: p.species.forms && new Set(p.species.forms) }, fix: { ...p.fix }, contains: Object.fromEntries(Object.entries(p.contains).map(([k, v]) => [k, [...v]])), add: Object.fromEntries(Object.entries(p.add).map(([k, v]) => [k, [...v]])), bounds: cloneBounds(p.bounds), who: whoOf(said, k, fresh.count) });
                        if (people.length > firstNew) {
                            last = people[people.length - 1];
                            lastGroup = people.slice(firstNew);
                            groupState = { focus: lastGroup, taken: new Set() };
                        }
                    }
                    handled = true;
                } else if (lead.length) {
                    // Each species named after a reference describes the people that reference means:
                    // "They are a Samoyed and a malamute", "One is a wolf, the other a fox".
                    const made = anchors.map(a => ({ species: { names: a.names, forms: null }, tier: null, fix: { ...a.fix }, contains: {}, add: {}, count: a.count, at: a, said: sentence.slice(a.start, a.end) }));
                    // "the other two are a Samoyed and…": the two counts the reference, not the Samoyed
                    for (const p of made) {
                        const m = sentence.slice(0, p.at.start).match(count);
                        if (m && refs.some(r => m.index >= r.start && m.index < r.end)) p.count = 1;
                    }
                    const slots = [...refs.map(r => ({ ...r, got: [] })), ...made.map(p => ({ start: p.at.start, end: p.at.end, person: p }))];
                    const toRef = [];
                    for (const f of found) {
                        let best = slots[0], gap = Infinity;
                        for (const s of slots) {
                            const g = f.end <= s.start ? s.start - f.end : f.start >= s.end ? f.start - s.end : 0;
                            if (g < gap || (g === gap && f.end <= s.start)) { best = s; gap = g; }
                        }
                        if (best.person) merge(best.person, f.got); else toRef.push([best, f.got]);
                    }
                    const plan = [];
                    let ok = true;
                    for (const [n, r] of refs.entries()) {
                        const next = refs[n + 1]?.start ?? Infinity;
                        const mine = made.filter(p => p.at.start >= r.start && p.at.start < next);
                        if (!mine.length) continue;
                        // the species has to be what they are ("he's an anthro mastiff", "they should be a
                        // Samoyed"), not someone they're with ("he's talking to a hyena")
                        if (!isWhat.test(sentence.slice(r.end, mine[0].at.start))) { ok = false; break; }
                        let done = false;
                        for (const T of [r.targets, r.alt].filter(Boolean)) {
                            const each = mine.length === T.length && mine.every(p => p.count === 1) && mine.every((p, i) => fits(T[i], p));
                            const one = mine[0];
                            const together = !each && mine.length === 1 && (pluralWords.has(one.at.word) || one.count === T.length || T.length === 1) && T.every(q => fits(q, one));
                            if (!each && !together) continue;
                            plan.push(() => each ? mine.forEach((p, i) => fold(T[i], p)) : T.forEach(q => fold(q, one)));
                            if (T !== r.targets) state.focus = T;
                            done = true;
                            break;
                        }
                        if (!done) { ok = false; break; }
                    }
                    if (ok && plan.length && made.every(p => refs.some(r => r.start <= p.at.start))) {
                        plan.forEach(f => f());
                        for (const [s, g] of toRef) for (const t of s.targets) merge(t, g);
                        groupState = state;
                        last = refs[refs.length - 1].targets.at(-1);
                        handled = true;
                    }
                }
                if (handled) continue;
            }
            // "Two anthro canines; both freshmen aged 21–24" is one group, not three people.
            if (spec.groupClauses && !anchors.length && lastGroup.length > 1 && /^\s*[*_(]*\s*(?:both|all(?:\s+of\s+them)?)\b/i.test(sentence) && found.length) {
                for (const p of lastGroup) for (const f of found) merge(p, f.got);
                continue;
            }
            if (!anchors.length) {
                // nobody named by species: a role, a form or a word like "someone" still brings someone in
                const lone = (cardLabel.test(sentence) ? [] : [...sentence.matchAll(loneWords)].map(m => ({ start: m.index, end: m.index + m[0].length }))
                    .concat(found.filter(f => f.got.form || f.got.tier).map(f => ({ start: f.start, end: f.end }))))
                    .sort((a, b) => a.start - b.start)
                    .filter(a => !isSelf(sentence.slice(0, a.start)));
                if (lone.length) {
                    anchors = [{ start: lone[0].start, end: lone[0].end, names: null, fix: {}, count: countOf(sentence.slice(0, lone[0].start), sentence.slice(lone[0].end), name) }];
                }
            }
            if (!anchors.length) {
                // "He's 25 and doesn't wipe." goes with the person before it
                if (last && continues.test(sentence)) found.forEach(f => merge(last, f.got));
                continue;
            }
            const made = anchors.map(a => ({ species: { names: a.names, forms: null }, tier: null, fix: { ...a.fix }, contains: {}, add: {}, count: a.count, at: a, said: sentence.slice(a.start, a.end) }));
            for (const f of found) {
                let best = null, gap = Infinity;
                for (const p of made) {
                    const a = p.at;
                    const g = f.end <= a.start ? a.start - f.end : f.start >= a.end ? f.start - a.end : 0;
                    if (g < gap || (g === gap && f.end <= a.start)) {
                        best = p;
                        gap = g;
                    }
                }
                merge(best, f.got);
            }
            // "A feral Shire horse won the bet. The horse is a junior majoring in Spellcraft." names
            // him again rather than bringing in a second horse: a definite mention of a species or a
            // form that fits someone already asked for in this message describes him. A plural one
            // ("the wolves") describes the group just brought up. "The other wolf" is someone new.
            // Someone named earlier in the same sentence counts too: "a feral horse won, and the horse…".
            for (let i = 0; i < made.length; i++) {
                const p = made[i];
                if (!definite.test(sentence.slice(0, p.at.start))) continue;
                let targets = null;
                if ((p.at.word && pluralWords.has(p.at.word)) || p.count > 1) {
                    if (lastGroup.length > 1 && lastGroup.every(q => fits(q, p))) targets = lastGroup;
                } else {
                    const q = made.slice(0, i).reverse().find(q => fits(q, p)) || [...people].reverse().find(q => fits(q, p));
                    if (q) targets = [q];
                }
                if (!targets) continue;
                for (const q of targets) fold(q, p);
                made.splice(i--, 1);
                if (targets.every(q => people.includes(q))) {
                    last = targets[targets.length - 1];
                    lastGroup = targets;
                    groupState = { focus: targets, taken: new Set() };
                }
            }
            if (!made.length) continue;
            // "One of my roommates is here. He's an anthro canine, a freshman." describes the
            // person just brought up rather than a second one: a sentence that opens on a
            // pronoun and goes straight to what he is refines the previous request when one
            // of the two hasn't named a species yet.
            if (made.length === 1 && lastGroup.length) {
                const p = made[0];
                const lead = sentence.slice(0, p.at.start);
                const what = '(?:(?:a|an|one|two|three|four|five|six|both|all)\\s+)?(?:(?!(?:with|to|for|beside|next|near|by|and|or|from|behind|of|at|on|in|into|onto|over|under|like|than|talking|looking|sitting|standing|lying|watching|holding|carrying|followed|joined)\\b)[\\w\'’-]+,?\\s+){0,6}$';
                const he = new RegExp('^\\s*[*_(]*\\s*(?:he|she)(?:[\'’]s|\\s+(?:is|was|looks like|seems like))\\s+' + what, 'i');
                const they = new RegExp('^\\s*[*_(]*\\s*(?:they)(?:[\'’]re|\\s+(?:are|were|look like|seem like))\\s+' + what, 'i');
                const sameOne = (he.test(lead) && lastGroup.length === 1) ||
                    (they.test(lead) && (p.count === lastGroup.length || (p.count === 1 && lastGroup.length > 1)));
                const unnamed = !p.species.names || lastGroup.every(q => q.species.names === null);
                // "A feral Shire horse won the bet. He's a Shire horse junior." is still him.
                if (sameOne && !unnamed && lastGroup.every(q => fits(q, p))) {
                    for (const q of lastGroup) fold(q, p);
                    last = lastGroup[lastGroup.length - 1];
                    continue;
                }
                if (sameOne && unnamed) {
                    for (const q of lastGroup) {
                        if (p.species.names) q.species.names = new Set(p.species.names);
                        if (p.species.forms) q.species.forms = new Set([...(q.species.forms || []), ...p.species.forms]);
                        if (p.tier) q.tier = p.tier;
                        Object.assign(q.fix, p.fix);
                        for (const [k, v] of Object.entries(p.contains)) (q.contains[k] ??= []).push(...v);
                        for (const [k, v] of Object.entries(p.add)) (q.add[k] ??= []).push(...v);
                        if (p.ageRange) q.ageRange = [...p.ageRange];
                        if (p.bounds) q.bounds = mergeBounds(q.bounds, p.bounds);
                    }
                    last = lastGroup[lastGroup.length - 1];
                    continue;
                }
            }
            // Bare descriptors extend the preceding request, including a singular roommate.
            if (spec.groupClauses && made.length === 1 && lastGroup.length) {
                const p = made[0];
                const prefix = sentence.slice(0, p.at.start);
                const suffix = sentence.slice(p.at.end);
                const bareSpecies = p.species.names?.size &&
                    /^\s*[*_(]*\s*(?:(?:a|an|one|two|three|four|five|six|a couple of|a pair of|[1-6])\s+)?(?:anthro(?:s|pomorphic)?|ferals?)?\s*$/i.test(prefix) &&
                    /^(?:\s*[,;:—–][\s\S]*)?[\s*_.!?,;:)]*$/.test(suffix);
                const academicOnly = !p.species.names && !p.species.forms &&
                    /^\s*[*_(]*\s*(?:(?:a|an|both|all|each)\s+)?(?:freshm[ae]n|sophomores?|juniors?|seniors?)\b/i.test(sentence) &&
                    /^\s*(?:between\s+(?:the\s+)?ages?\s+\d{2}\s+and\s+\d{2}|(?:ages?|aged)\s+\d{2}\s*(?:[-–—]|to)\s*\d{2}|(?:,\s*)?\d{2}\s*[-–—]\s*\d{2})?(?:\s*[,;:—–][\s\S]*)?[\s*_.!?,;:)]*$/i.test(suffix);
                if ((bareSpecies && lastGroup.every(q => q.species.names === null) && p.count === lastGroup.length) ||
                    (academicOnly && lastGroup.every(q => q.species.names?.size) && (lastGroup.length === 1 || /^\s*[*_(]*\s*(?:both|all|each)\b/i.test(sentence)))) {
                    for (const q of lastGroup) {
                        if (p.species.names) q.species.names = new Set(p.species.names);
                        if (p.species.forms) q.species.forms = new Set(p.species.forms);
                        if (p.tier) q.tier = p.tier;
                        Object.assign(q.fix,p.fix);
                        for (const [k,v] of Object.entries(p.contains)) (q.contains[k] ??= []).push(...v);
                        for (const [k,v] of Object.entries(p.add)) (q.add[k] ??= []).push(...v);
                        if (p.ageRange) q.ageRange = [...p.ageRange];
                        if (p.bounds) q.bounds = mergeBounds(q.bounds, p.bounds);
                    }
                    last = lastGroup[lastGroup.length - 1];
                    continue;
                }
            }
            // A bare counted species fragment may refine the immediately preceding
            // role-only group ("two roommates are inside. Two anthro canines.").
            if (spec.groupClauses && made.length === 1 && lastGroup.length > 1 &&
                made[0].count === lastGroup.length && made[0].species.names?.size &&
                lastGroup.every(p => p.species.names === null) &&
                /^\s*[*_(]*\s*(?:two|three|four|five|six|a couple of|a pair of|[2-6])\s+(?:[\w'’-]+\s+){0,3}$/i.test(sentence.slice(0, made[0].at.start)) &&
                /^[\s*_.!?,;:)]*$/.test(sentence.slice(made[0].at.end))) {
                const p = made[0];
                for (const previous of lastGroup) {
                    previous.species.names = new Set(p.species.names);
                    if (p.species.forms) previous.species.forms = new Set(p.species.forms);
                    if (p.tier) previous.tier = p.tier;
                    Object.assign(previous.fix,p.fix);
                    for (const [k,v] of Object.entries(p.contains)) (previous.contains[k] ??= []).push(...v);
                    for (const [k,v] of Object.entries(p.add)) (previous.add[k] ??= []).push(...v);
                    if (p.ageRange) previous.ageRange = [...p.ageRange];
                    if (p.bounds) previous.bounds = mergeBounds(previous.bounds, p.bounds);
                }
                last = lastGroup[lastGroup.length - 1];
                continue;
            }
            // "- 1 roommate will be an anthro freshman Samoyed.", "One roommate is a Samoyed." or
            // "One will be a Samoyed, one an Akita": one person at a time, into the group announced before.
            const listItem = /^\s*(?:[-•–]|\*(?=\s))\s+/.test(sentence);
            // in a list, "another one will be a wolf" is the next of them; in prose it's someone new
            if (announced && made.every(p => p.count === 1) && (listItem || !/\b(?:another|a\s+new|one\s+more|an\s+extra|someone\s+else)\b/i.test(sentence))) {
                const item = listItem;
                let from = 0;
                const counted = made.every(p => {
                    const lead = sentence.slice(from, p.at.start);
                    from = p.at.end;
                    return /\b(?:1|one)\s+(?!of\b|more\b|other\b|another\b)(?:[\w'’-]+[\s,]+){0,7}$/i.test(lead) || /^\s*(?:1|one)\s*$/i.test(lead);
                });
                // "It's / they're / those are a husky, a Doberman…" says who they are, one each
                const named = /^\s*[*_("“]*\s*(?:it|that|this|these|those|they)\s*(?:['’]s|['’]re|is|are|was|were|will\s+be|['’]ll\s+be|should\s+be|would\s+be)\s+(?:(?:a|an|one)\s+)?$/i.test(sentence.slice(0, made[0].at.start)) &&
                    made.length <= announced.members.filter(m => !announced.filled.has(m)).length;
                if ((item && made.length === 1) || counted || named) {
                    const picks = [];
                    for (const p of made) {
                        const q = announced.members.find(m => !announced.filled.has(m) && !picks.includes(m) && fits(m, p));
                        if (!q) break;
                        picks.push(q);
                    }
                    if (picks.length === made.length) {
                        made.forEach((p, i) => { fold(picks[i], p); announced.filled.add(picks[i]); });
                        // ", all freshmen" after the list goes to every one of them
                        const after = made.length > 1 ? sentence.slice(made[made.length - 1].at.end) : '';
                        const all = /\b(?:all|both|each)(?:\s+(?:of\s+them|three|four|five|six))?\b/i.exec(after);
                        if (all) {
                            const at = made[made.length - 1].at.end + all.index;
                            for (const f of found) if (f.start >= at) picks.slice(0, -1).forEach(q => merge(q, f.got));
                        }
                        last = picks[picks.length - 1];
                        lastGroup = announced.members;
                        groupState = { focus: picks, taken: new Set(announced.filled) };
                        continue;
                    }
                }
            }
            const again = made.length === 1 && recount(made[0], made[0].count, sentence);
            if (again) {
                for (const m of again) fold(m, made[0]);
                last = again[again.length - 1];
                lastGroup = announced.members;
                groupState = { focus: lastGroup, taken: new Set() };
                continue;
            }
            const firstNew = people.length;
            for (const p of made) {
                delete p.at;
                for (let k = 0; k < p.count && people.length < max; k++) people.push({ ...p, species: { names: p.species.names && new Set(p.species.names), forms: p.species.forms && new Set(p.species.forms) }, fix: { ...p.fix }, contains: Object.fromEntries(Object.entries(p.contains).map(([k,v]) => [k,[...v]])), add: Object.fromEntries(Object.entries(p.add).map(([k,v]) => [k,[...v]])), bounds: cloneBounds(p.bounds), who: whoOf(p.said, k, p.count), said: undefined });
                last = people[people.length - 1] || last;
            }
            lastGroup = people.slice(firstNew);
            groupState = { focus: lastGroup.length ? lastGroup : null, taken: new Set() };
            // a group of two or more with nobody in it described yet waits to be filled in
            if (lastGroup.length > 1 && lastGroup.every(q => !q.species.names)) announced = { members: lastGroup, filled: new Set() };
        }
        // "Someone notices…" or "newcomer needs a card" with nothing said about him asks for
        // nobody in particular; a row with every roll left open is what the ordinary rows are for.
        return people.filter(p => p.species.names || p.species.forms || p.tier || p.ageRange || p.bounds ||
            Object.keys(p.fix).length || Object.keys(p.contains).length || Object.keys(p.add).length);
    }

    // People already picked out of the player's message by the AI, one description each: each
    // description is one person, whatever words it uses, and someone asked for with nothing
    // said about him still gets a row with everything rolled.
    const RELATION_PIECE = /^(?:(?:he(?:'s| is)|they(?:'re| are)|is|are|was|were)\s+)?(?:clearly\s+|obviously\s+)?(?:dating|married to|engaged to|in love with|(?:boy|girl)friends? (?:of|with)|partners? (?:of|with)|mates? (?:of|with)|(?:best )?friends? (?:of|with)|roommates? (?:of|with)|together with|close to|related to|brothers? (?:of|with)|knew|knows|met)\b/i;
    const OTHERS_PIECE = /^(?:the\s+)?[\w'’ -]{1,40}?['’]s\s+(?:boyfriend|girlfriend|partner|mate|friend|best friend|roommate|husband|lover|brother)\b/i;
    // "hypershitting" and "hyper-shitting" are the cast's "hyper shitting".
    const hyperWords = [...new Set(kinkWords.flatMap(k => [...k.words.keys()]).filter(w => /^hyper \w/.test(w)).map(w => w.slice(6)))].sort((a, b) => b.length - a.length);
    const hyperJoined = hyperWords.length ? new RegExp(`\\bhyper-?(?=(?:${hyperWords.map(escapeRe).join('|')})(?![\\w'’-]))`, 'gi') : /(?!)/g;
    // Play he is described in the middle of, or in the gear for ("in a loaded diaper", "pissing as he walks"),
    // is one of his favorites, also when the description leaves it at that.
    function shownKinks(text) {
        const out = {};
        for (const { key, words, values } of kinkWords) {
            const got = new Set();
            for (const d of text.split(/[;\n]+/)) {
                if (/^\s*[a-z][a-z /-]{0,30}:/i.test(d)) continue;
                for (const [w, item] of words) {
                    if (typeof item !== 'string' || /^edging$/.test(w) || /\bclothes\b/.test(item)) continue;
                    const doing = /ing$/.test(w), gear = /^diapers?$/.test(w);
                    if (!doing && !gear) continue;
                    const m = new RegExp(`(^|.*?[^\\w'’-])${escapeRe(w)}(?![\\w'’-])`, 'i').exec(d);
                    if (!m || /\b(?:not|never|no|without|stops?|stopped|isn't|isn’t|hates?|smell of|sound of)\s+(?:[\w'’-]+\s+){0,2}$/i.test(m[1])) continue;
                    if (gear && !/\b(?:in|wear(?:s|ing)?|wore|has|with|filling|fills|loading|loads|soiling|soils)\s+(?:[\w'’,-]+\s+){0,5}$/i.test(m[1])) continue;
                    got.add(item);
                }
            }
            if (got.size) out[key] = [...got].filter(v => values.includes(v));
        }
        return out;
    }
    // What a description rules out ("not: Kuvasz", "a dog other than a Kuvasz"): taken out of what he is
    // read from, and kept as tests his finished row has to pass.
    const RULED_OUT = /(?:^|(?<=[;,\n(])|\b(?:but|and|or)\b)\s*(?:but\s+)?\bnot\s*:\s*([^;\n]+)/gi;
    const LOOSELY = /[\s,(]*\b(?:but\s+not|not|except(?:\s+for)?|excluding|other\s+than|anything\s+but|besides|never)\s+(?:(?:an?|the|another|also|any|be|being)\s+)*/gi;
    const tagItems = w => [...new Set(tagWords.flatMap(t => [t.words.get(w.toLowerCase())].flatMap(v => v?.anyOf ?? (v === undefined ? [] : [v]))))];
    const kindAt = s => { speciesRe.lastIndex = 0; const m = speciesRe.exec(s); return m?.index === 0 ? m[1] : null; };
    function ruledOut(word) {
        const w = word.replace(/^\s*(?:(?:an?|the|another|any|be|being|species|breed)\b\s*:?\s*)+/i, '').replace(/^(?:anthro|feral)\s+(?=\S)/i, '').replace(/[.!?*)\s]+$/, '').trim();
        if (!w) return null;
        const names = speciesWords.get(w.toLowerCase());
        if (names) return row => ![...names].some(n => new RegExp(`(?<![\\w'’-])${escapeRe(n)}(?![\\w'’-])`, 'i').test(row.match(/ \| Default: ([^|]*)/)?.[1] ?? ''));
        const own = tagItems(w);
        const re = own.length ? new RegExp(`(?:: |, | and |\\()(?:${own.map(escapeRe).join('|')})(?= at |,| and | \\(|\\)| \\||$)`, 'i')
            : new RegExp(`(?<![\\w'’-])${escapeRe(w)}(?![\\w'’-])`, 'i');
        return row => !re.test(row.slice(row.indexOf(': ')));
    }
    function takeRuledOut(text) {
        const tests = [];
        const take = list => { for (const w of tagItems(list.trim()).length ? [list] : list.split(/\s*,\s*(?:(?:and|or)\s+)?|\s+(?:and|or)\s+/)) { const t = ruledOut(w); if (t) tests.push(t); } };
        let out = String(text ?? '').replace(RULED_OUT, (_, list) => { take(list); return ''; });
        // Said without the colon, only a kind or one of the cast's own words is taken for something ruled out.
        out = out.replace(LOOSELY, (m, at) => {
            const rest = out.slice(at + m.length);
            const word = kindAt(rest) ?? rest.match(/^[^;,\n()]+/)?.[0].trim();
            return word && (speciesWords.has(word.toLowerCase()) || tagItems(word).length) ? `\u0000${m.length}\u0000` : m;
        }).replace(/\u0000\d+\u0000([^;,\n()]+)/g, (_, rest) => {
            const kind = kindAt(rest) ?? rest.trim();
            take(kind);
            let left = rest.slice(kind.length);
            for (let m, k; (m = /^\s+n?or\s+(?:an?\s+|the\s+)?/i.exec(left)) && (k = kindAt(left.slice(m[0].length))); left = left.slice(m[0].length + k.length)) take(k);
            return left;
        });
        return { text: out.replace(/(?:[ \t]*[;,])+(?=[ \t]*(?:;|\n|$))/g, '').replace(/^[\s;,]+/, '').trim(), tests };
    }
    // A detail that goes on his row exactly as it is written ("coloring: fox red, with a white chest"). Its
    // words are about that one thing, so they are lifted out before the rest is read for who he is.
    const written = Object.entries(spec.written || {}).map(([key, labels]) => {
        if (!defs[key]) fail(path, `written names "${key}", which is not a generator`);
        return { key, re: new RegExp(`^(?:${[].concat(labels).map(escapeRe).join('|')})\\s*:\\s*(.*\\S)`, 'i') };
    });
    function takeWritten(text) {
        const fix = {};
        const rest = String(text ?? '').split(/\s*[\n;]+\s*/).filter(piece => {
            const hit = written.map(({ key, re }) => [key, re.exec(piece.trim())?.[1]]).find(([, said]) => said);
            if (hit) fix[hit[0]] ??= hit[1].replace(/[|{}]+/g, ' ').replace(/\s+/g, ' ').replace(/[\s.]+$/, '').trim();
            return !hit;
        });
        return Object.keys(fix).length ? { rest: rest.join('; '), fix } : { rest: text, fix };
    }
    const formKeys = Object.keys(spec.forms || {}).map(escapeRe).join('|');
    const formLeadIn = formKeys ? new RegExp(`(?<![\\w'’-])(?:${formKeys})(?:\\s*(?:or|and|\\/)\\s*(?:${formKeys}))+\\s*:\\s*`, 'gi') : /(?!)/g;
    function readEach(list, player) {
        const out = [];
        const mentionsOf = new Map();
        for (const item of [].concat(list || []).slice(0, max)) {
            const own = takeWritten(typeof item === 'string' ? item : item?.text);
            const { text, tests } = takeRuledOut(plainTraits(own.rest).replace(hyperJoined, 'hyper '));
            const label = typeof item === 'string' ? '' : takeRuledOut(item?.who).text;
            for (const w of item?.avoid || []) { const t = ruledOut(w); if (t) tests.push(t); }
            // one description is one person: read it as a single sentence
            // A detail about how he stands with someone else ("dating the cheetah", "the cheetah's
            // boyfriend", "relationship: knew him before") is about that other person as much as him,
            // and gives the dice nothing to roll for him: the other's species is not his.
            const aboutOthers = piece => {
                const p = piece.replace(/^\s*[a-z][a-z ]{0,24}:\s*/i, '');
                return RELATION_PIECE.test(p) || OTHERS_PIECE.test(p);
            };
            const ownText = text.split(/\s*[\n;]+\s*/).filter(x => x && !aboutOthers(x)).join('; ');
            // The reader's own name for a detail ("anthro or feral: feral", "anthro/feral: feral")
            // is not part of what it says.
            let one = ownText.replace(formLeadIn, '')
                .replace(/\s*[\n;]+\s*|[.!?]+(?=\s|$)/g, ', ').replace(/(?:,\s*)+$/, '').trim();
            let found = one ? read(one, player) : [];
            // Traits with no species, form or role beside them ("favorite kinks: burping") have nobody to
            // belong to in the message's own grammar. Here they are his, so they are read as someone's.
            if (one && !found.length && spec.people?.length) {
                const his = `${spec.people[0]}, ${one}`;
                found = read(his, player);
                if (found.length) one = his;
            }
            // The label is who he is in the message's own words ("the dark energy cheetah"), so its
            // words are read with the description whenever its species agrees with the description's
            // or the description names none: "maximum void cosmic cat" for "the cheetah" is a
            // cheetah, and "cheetah; maximum" for "the dark energy cheetah" is a void cosmic cat.
            // Only the label's words for him count: not his place in a group ("1 of 2") or someone
            // else he is named by ("the cheetah's roommate", "roommate of the cheetah"), and a label
            // naming another species than the description is left out.
            let labelNames = [];
            if (label) {
                const own = label.replace(/\b\d+\s+of\s+\d+\b/gi, ' ')
                    .replace(/\b(?:of|for|with|to|from|by|beside|behind|near|next to|and)\b[\s\S]*$/i, ' ')
                    .replace(/\b[\w-]+(?:['’]s|s['’])(?=\s|$)/gi, ' ').replace(/\s+/g, ' ').trim();
                const textNames = new Set(found.flatMap(q => [...(q.species.names || [])]));
                labelNames = (own ? read(own, player) : []).map(q => q.species.names).filter(s => s?.size);
                const agrees = labelNames.length && (!textNames.size ||
                    labelNames.every(s => [...s].some(n => textNames.has(n))));
                if (agrees) {
                    one = one ? `${own}, ${one}` : own;
                    found = read(one, player);
                }
            }
            // and once more as one run-on phrase, for what a field only sees within a phrase:
            // "feral cheetah, void, maximum, cosmic cat" is one maximum void cosmic cat
            const runOn = one.replace(/\s*[,;]+\s*/g, ' ');
            const joined = runOn && runOn !== one ? read(runOn, player) : [];
            const p = { species: { names: null, forms: null }, tier: null, fix: {}, contains: {}, add: {} };
            // "anthro dog, Samoyed" is a Samoyed: a kind that takes in a narrower one named beside it
            // gives way to it. What is left ("a husky or a malamute") is either of them.
            const named = found.map(q => q.species.names).filter(s => s?.size);
            const specific = named.filter(s => !named.some(o => o !== s && o.size < s.size && [...o].every(n => s.has(n))));
            let distinct = specific.filter((s, i) => specific.findIndex(o => o.size === s.size && [...o].every(n => s.has(n))) === i);
            // a kind that takes a base, named beside one of its bases, is that kind on that base:
            // "feral cheetah; maximum void cosmic cat", "anthro Doberman; hellhound"
            const based = distinct.filter(s => s.size === 1 && [...s][0] in bases);
            if (based.length === 1 && distinct.length > 1) {
                const kind = [...based[0]][0];
                const plain = b => b.replace(/\{[^}]+\}\s*/g, '').toLowerCase();
                const others = distinct.filter(s => s !== based[0]);
                const fitting = others.map(s => baseItems[kind].filter(b => s.has(b) || [...s].some(n => n.toLowerCase() === plain(b))));
                if (fitting.every(f => f.length)) {
                    const choices = [...new Set(fitting.flat())];
                    p.fix[bases[kind]] = choices.length === 1 ? choices[0] : { anyOf: choices };
                    distinct = [based[0]];
                }
            }
            // several kinds left that are none of them the others' narrower kind, and a label naming
            // one of them: the label is who he is
            if (distinct.length > 1 && labelNames.length) {
                const his = distinct.filter(s => labelNames.some(l => [...s].some(n => l.has(n))));
                if (his.length && his.length < distinct.length) distinct = his;
            }
            if (distinct.length) p.species.names = new Set(distinct.flatMap(s => [...s]));
            for (const q of found) {
                if (q.species.forms) p.species.forms = new Set([...(p.species.forms || []), ...q.species.forms]);
                p.tier ??= q.tier;
                for (const [k, v] of Object.entries(q.fix)) if (!(k in p.fix)) p.fix[k] = v;
                for (const [k, v] of Object.entries(q.contains)) (p.contains[k] ??= []).push(...v);
                for (const [k, v] of Object.entries(q.add)) (p.add[k] ??= []).push(...v);
                if (q.ageRange) p.ageRange = [...q.ageRange];
                if (q.bounds) p.bounds = mergeBounds(p.bounds, q.bounds);
            }
            // what only the run-on reading caught fills in what the phrase-by-phrase one left open;
            // it reads across details, so what it alone adds is loose: a row it makes impossible
            // ("wiping level 4; maximum void cosmic cat" read as "level 4 ... void") is rolled again
            // without it
            for (const q of joined) {
                for (const [k, v] of Object.entries(q.fix)) if (!(k in p.fix)) p.fix[k] = v;
                for (const [k, v] of Object.entries(q.contains)) for (const x of v) if (!(p.contains[k] ??= []).includes(x)) {
                    p.contains[k].push(x);
                    ((p.loose ??= {})[k] ??= []).push(x);
                }
            }
            // A year or role the reader wrote only in the label ("freshman roommate 4 of 4") is his as
            // much as one written after it. Someone else's in the label ("the freshman's roommate",
            // "roommate of the freshman") isn't, and what the description says comes first.
            if (label && !labelNames.length) {
                const his = label.replace(/\b\d+\s+of\s+\d+\b/gi, ' ').replace(/\bnon[\s-]+[\w'’-]+/gi, ' ').replace(/^.*(?:['’]s|s['’])(?=\s|$)/i, ' ')
                    .replace(/\b(?:of|for|with|to|from|by|beside|behind|near|next to|and)\b[\s\S]*$/i, ' ').replace(/\s+/g, ' ').trim();
                const standingKeys = spec.ageBounds?.listGenerators || [];
                const standingOf = q => standingKeys.flatMap(k => (q.contains[k] || []).filter(v => !/^age \d+$/i.test(v)).map(v => [k, v]));
                const said = standingOf(p).length > 0;
                for (const q of his ? read(his, player) : []) {
                    if (p.tier && q.tier && p.tier !== q.tier) continue;
                    p.tier ??= q.tier;
                    if (!said) for (const [k, v] of standingOf(q)) if (!(p.contains[k] ??= []).includes(v)) p.contains[k].push(v);
                }
            }
            for (const [k, v] of Object.entries(shownKinks(text))) (p.add[k] ??= []).push(...v);
            for (const [k, v] of Object.entries(p.add)) p.add[k] = [...new Set(v)].filter(x => typeof x !== 'string' || !v.includes('hyper ' + x));
            // Details that each name forms narrow him to the forms they share: "anthro or feral:
            // feral" is feral. Details that disagree ("anthro; feral") leave either.
            if (p.species.forms?.size > 1) {
                const sets = ownText.replace(formLeadIn, '').split(/\s*[\n;]+\s*/).filter(Boolean)
                    .map(piece => new Set(read(piece, player).flatMap(q => [...(q.species.forms || [])]))).filter(f => f.size);
                const shared = [...p.species.forms].filter(f => sets.every(set => set.has(f)));
                if (shared.length && shared.length < p.species.forms.size) p.species.forms = new Set(shared);
            }
            // A bare height ("12 ft tall", "16 ft at the shoulder") that no cast field took and no bound
            // holds is his height: the body works out the weight that goes with it (1.27.0).
            if (!p.bounds && !Object.keys(p.fix).some(k => /body|size/i.test(k))) {
                for (const m of one.matchAll(HEIGHT_TEXT)) {
                    const tail = one.slice(m.index + m[0].length);
                    if (!/^\s*(?:tall|high|in\s+height|at\s+the\s+shoulders?)(?![\w'’-])/i.test(tail)) continue;
                    if (/(?:at\s+least|over|under|above|below|between|than|up\s+to|minimum|maximum|and|to|-)\s*$/i.test(one.slice(0, m.index))) continue;
                    const v = smallNumber(m[1]) + Number(m[2] || 0) / 12;
                    p.bounds = { hMin: v - 1 / 24, hMax: v + 1 / 24, pct: {} };
                    break;
                }
            }
            // A kind the cast has no rows for, written by the reader as "species: capybara", is still
            // what he is: the row is rolled from a species of his form and printed with his kind.
            if (!p.species.names) {
                const kind = /(?:^|[;\n])\s*(?:species|breed|kind)(?:\s*\/\s*(?:breed|kind|species))*\s*:\s*([^;\n]+)/i.exec(text)?.[1]
                    ?.replace(/\b(?:anthro|feral|anthropomorphic)\b/gi, ' ').replace(/[.,!?*]+/g, ' ').replace(/\s+/g, ' ').trim();
                if (kind && /^[\p{L}][\p{L}'’ -]{0,40}$/u.test(kind) && !/\b(?:any|random|unknown|unspecified|none)\b/i.test(kind)) p.literalSpecies = kind;
            }
            Object.assign(p.fix, own.fix);
            p.who = label || found.find(q => q.who)?.who || undefined;
            if (tests.length) p.passes = row => tests.every(t => t(row));
            mentionsOf.set(p, distinct);
            out.push(p);
        }
        // "There should be a Samoyed, a Doberman, a golden retriever and a husky" copied onto each
        // of four lines is one each, in the order named, not any of the four for every one of them.
        const groups = new Map();
        for (const p of out) {
            const m = mentionsOf.get(p);
            if (m.length < 2) continue;
            const key = m.map(s => [...s].sort().join('|')).join('||');
            if (!groups.has(key)) groups.set(key, []);
            groups.get(key).push(p);
        }
        for (const members of groups.values()) {
            const m = mentionsOf.get(members[0]);
            const disjoint = m.every((s, i) => m.every((o, j) => i === j || ![...s].some(n => o.has(n))));
            if (members.length === m.length && disjoint) members.forEach((p, i) => { p.species.names = new Set(m[i]); });
        }
        return out;
    }

    const roll = spec.tierRoll;
    // what the rows call themselves ("Requested 1", "Newcomer 1"): the word before {i} in the first row template
    const label = (String(spec.rows[firstTier]).match(/^\s*([^{}\s][^{}]*?)\s+\{i\}/) || [])[1] || 'Requested';
    // The cast's own words for a card line that is a list ("Favorite kinks"): { items, resolve(words) -> items }.
    const tagsFor = label => {
        const own = tagWords.filter(t => t.patterns.some(p => { const m = new RegExp(p, 'i').exec(`${label}: something`); return m?.index === 0 && m[1]?.trim() === 'something'; }));
        if (!own.length) return null;
        return { items: [...new Set(own.flatMap(t => t.values))],
            resolve: w => { const v = own.map(t => t.words.get(String(w).toLowerCase().replace(/\s+/g, ' ').trim())).find(x => x !== undefined); return v === undefined ? [] : v?.anyOf ? [v.anyOf[0]] : [v]; } };
    };
    // The words for a group of kinds he is one of ("dog" for a Kuvasz), the narrowest first.
    const groupsOf = kind => [...speciesWords].filter(([, names]) => names.size > 1 && [...names].some(n => n.toLowerCase() === String(kind).toLowerCase())).sort((a, b) => a[1].size - b[1].size).map(([w]) => w);
    return {
        label,
        kinks: [...new Set(kinkWords.flatMap(k => k.values))],
        tagsFor,
        groupsOf,
        heading: spec.heading || '',
        rows: spec.rows,
        read,
        readEach,
        tierFromRoll: ctx => {
            if (!roll) return firstTier;
            const v = String(ctx.fill(`{${roll.generator}}`));
            const tier = Object.entries(roll.tiers).find(([, vals]) => [].concat(vals).includes(v))?.[0];
            return tier && spec.rows[tier] ? tier : firstTier;
        },
    };
}

// Reads a rolled nature strength. Two scales are understood. The older one is "N/6 — label": 1/6 has no
// tendencies, each step above it adds one keyword, and 6/6 has all of them. The trait-count scale says how many
// keywords he has: "1 trait" up to "all 5 traits", or "1 very strong trait". lvl puts both on the older scale
// so displacement and rank-up comparisons work the same for either.
function natureStrength(text) {
    const s = String(text ?? '').trim();
    const old = s.match(/^([1-6])\/6\b/);
    if (old) {
        const lvl = Number(old[1]);
        return { lvl, count: lvl === 1 ? 0 : lvl === 6 ? Infinity : lvl - 1 };
    }
    const m = s.match(/^(all\s+)?(\d+)\s+(very\s+strong\s+)?traits?\b/i);
    if (!m) return null;
    const count = Number(m[2]);
    return { lvl: Math.min(6, count + 1), count: m[1] ? Infinity : count, strong: Boolean(m[3]) };
}

function resolveCharacterFields(line, person, tier, config, rng) {
    if (config?.version !== 1) return line;
    const parts = line.split(' | ');
    const find = label => parts.findIndex(p => p.startsWith(label + ': '));
    const value = label => { const i = find(label); return i < 0 ? undefined : parts[i].slice(label.length + 2); };
    const pickFrom = (list, count) => {
        const pool = [...list];
        const out = [];
        const n = Math.min(count, pool.length);
        for (let i = 0; i < n; i++) {
            const j = Math.floor(rng() * pool.length);
            out.push(pool.splice(j, 1)[0]);
        }
        return out;
    };
    const species = value('Default')?.replace(/^(?:anthro|feral)\s+/i, '').toLowerCase();
    // Fields that carry a supernatural payload layered over a base species. A cast can name its own.
    const superFields = Array.isArray(config.supernaturalFields) && config.supernaturalFields.length ? config.supernaturalFields : ['Hellhound', 'Cosmic cat'];
    const natureIndex = find('Breed nature');
    let baseLvl = null;
    let baseStrength = null;
    let baseKws = null;
    if (species && natureIndex >= 0 && config.speciesTraits) {
        const base = Object.keys(config.speciesTraits).sort((a,b) => b.length-a.length).find(n => species === n.toLowerCase() || superFields.some(f => species.startsWith(n.toLowerCase() + ' ' + f.toLowerCase())));
        const traits = base && config.speciesTraits[base];
        const strength = value('Breed nature');
        baseStrength = strength;
        if (Array.isArray(traits) && traits.length) {
            const ns = natureStrength(strength);
            if (ns) {
                baseLvl = ns.lvl;
                baseKws = ns.count === 0 ? [] : ns.count >= traits.length ? [...traits] : pickFrom(traits, ns.count);
            } else if (strength === 'one strong trait') parts[natureIndex] += ' (' + traits[Math.floor(rng() * traits.length)] + ')';
            else if (strength === 'against type') parts[natureIndex] += ' (typical tendencies are not characteristic of this individual: ' + traits.join(', ') + ')';
            else if (['strong','moderate','faint'].includes(strength)) parts[natureIndex] += ' (' + traits.join(', ') + ')';
        } else if (!base && strength && !/\(/.test(strength)) {
            parts[natureIndex] += ` (the narrator picks the keywords, single words, from what a ${species} is known for)`;
        }
    }
    const superIndex = superFields.map(find).find(i => i >= 0) ?? -1;
    let superApplied = false;
    if (superIndex >= 0 && config.supernaturalTraits) {
        const superPart = parts[superIndex];
        const payload = superPart.slice(superPart.indexOf(': ') + 2);
        const superKey = Object.keys(config.supernaturalTraits).sort((a,b) => b.length-a.length).find(k => payload.toLowerCase().includes(k.toLowerCase()));
        const superTraits = superKey && config.supernaturalTraits[superKey];
        const markerRe = new RegExp('(' + superFields.map(f => escapeRe(f.split(' ')[0])).join('|') + ') nature: ((?:[1-6]\\/6 — |(?:all )?\\d+ (?:very strong )?traits?)[^;.]*); Breed displacement: (unchanged|partial|heavy|total)\\.');
        const sm = superTraits && superPart.match(markerRe);
        if (sm) {
            const [, kindLabel, superStrength, rawDisplace] = sm;
            const superNs = natureStrength(superStrength);
            const superLvl = superNs.lvl;
            const superKws = superNs.count === 0 ? [] : superNs.count >= superTraits.length ? [...superTraits] : pickFrom(superTraits, superNs.count);
            let survivingBase = baseKws ? [...baseKws] : null;
            let displaceDesc = rawDisplace;
            if (baseLvl === 1) {
                displaceDesc = 'none (base breed already outlier)';
            } else if (superLvl === 1) {
                displaceDesc = 'none (alignment personality outlier)';
            } else if (baseLvl && baseKws) {
                const shuffledBase = baseLvl === 6 ? pickFrom(baseKws, baseKws.length) : [...baseKws];
                if (rawDisplace === 'unchanged') {
                    survivingBase = [...baseKws];
                    displaceDesc = 'unchanged (base breed coexists in full)';
                } else if (rawDisplace === 'partial') {
                    const keep = Math.max(1, Math.ceil(shuffledBase.length / 2));
                    survivingBase = shuffledBase.slice(0, keep);
                    displaceDesc = survivingBase.length === baseKws.length
                        ? 'partial (single base trait held on)'
                        : 'partial (~half of base breed overwritten)';
                } else if (rawDisplace === 'heavy') {
                    survivingBase = shuffledBase.slice(0, 1);
                    displaceDesc = survivingBase.length === baseKws.length
                        ? 'heavy (single base trait held on)'
                        : 'heavy (base breed reduced to 1 survivor)';
                } else if (rawDisplace === 'total') {
                    survivingBase = [];
                    displaceDesc = 'total (base breed completely overwritten)';
                }
            }
            const shared = new Set((survivingBase || []).filter(k => superKws.includes(k)));
            const superKwText = superLvl === 1
                ? 'no alignment tendencies'
                : superKws.map(k => shared.has(k) ? k + ' (reinforced)' : k).join(', ');
            parts[superIndex] = superPart.replace(
                markerRe,
                `${kindLabel} nature: ${superStrength} (${superKwText}); Breed displacement: ${displaceDesc}.`,
            );
            if (natureIndex >= 0 && baseLvl !== null && survivingBase !== null) {
                if (baseLvl === 1) {
                    parts[natureIndex] = `Breed nature: ${baseStrength} (no breed tendencies)`;
                } else if (superLvl === 1 || rawDisplace === 'unchanged') {
                    parts[natureIndex] = `Breed nature: ${baseStrength} (${survivingBase.join(', ')})`;
                } else if (rawDisplace === 'total') {
                    parts[natureIndex] = `Breed nature: overwritten by ${superKey} nature (originally ${/^[1-6]\/6\b/.test(baseStrength) ? baseLvl + '/6' : baseStrength} — zero breed tendencies remain)`;
                } else if (survivingBase.length === baseKws.length) {
                    parts[natureIndex] = `Breed nature: ${baseStrength} (${survivingBase[0]}; held onto his one base trait despite ${superKey} influence)`;
                } else {
                    const adv = rawDisplace === 'heavy' ? 'heavily' : 'partially';
                    parts[natureIndex] = `Breed nature: ${baseStrength} (${survivingBase.join(', ')}; ${adv} displaced from ${baseKws.length} traits by ${superKey} nature)`;
                }
                superApplied = true;
            }
        }
    }
    if (!superApplied && natureIndex >= 0 && baseLvl !== null && baseKws !== null) {
        parts[natureIndex] += baseLvl === 1 ? ' (no breed tendencies)' : ' (' + baseKws.join(', ') + ')';
    }
    if (!person || !config.academic) return parts.join(' | ');
    const standingMarkers = (person.contains?.standingAge || []).filter(v => !/^age \d+$/i.test(v));
    const rankMarkers = (person.contains?.facultyStandingAge || []).filter(v => !/^age \d+$/i.test(v));
    // An unspecified student standing can depend on the existing scene or roommate relationship.
    // Preserve conditional alternatives in that case. Explicit standing and rank use the correlated roll.
    const label = tier === 'faculty' ? 'Rank & Age' : 'Standing & Age';
    if (tier !== 'faculty' && !standingMarkers.length) return parts.join(' | ');
    const raw = value(label);
    const match = raw?.match(/^(.+), age (\d+)$/);
    if (!match) return parts.join(' | ');
    const [,standing,ageText] = match;
    const age = Number(ageText);
    const markers = tier === 'faculty' ? rankMarkers : standingMarkers;
    if (markers.some(v => !hasPart(raw, v))) return parts.join(' | ');
    if (person.ageRange && (age < person.ageRange[0] || age > person.ageRange[1])) return parts.join(' | ');
    const fieldLabel = tier === 'faculty' ? 'Field' : /doctoral/i.test(standing) ? 'Doctoral Field' : /master/i.test(standing) ? "Master's Field" : 'Undergrad Field';
    const field = value(fieldLabel);
    if (!field) return parts.join(' | ');
    const alternatives = new Set(['Standing & Age','Roommate Standing & Age','Freshman Age','Sophomore Age','Junior Age','Senior Age','Masters Age','Doctoral Age','Staff Age','Undergrad Field',"Master's Field",'Doctoral Field','Staff Division','Rank & Age','Faculty Age','Field']);
    const result = [];
    for (const part of parts) {
        const key = part.split(': ',1)[0];
        if (key === label) result.push('Standing: ' + standing,'Age: ' + age,'Field: ' + field);
        else if (!alternatives.has(key)) result.push(part);
    }
    return result.join(' | ');
}

// Scale codes (cast option scale): a body's height and weight against the player's, as the bands of
// the cast's Scale table. H is his height (a feral's at the shoulder) over the player's, W his
// weight over the player's; each band starts at its edge, and the letter is the form (a or f). A cast
// with scale.everyone has every height worked out from man to man, and its table can leave H out.
export function scaleCode(scale, hRatio, wRatio, form) {
    const band = (edges, r) => 1 + (edges || []).filter(e => r >= e).length;
    return `${scale.H ? `H${band(scale.H, hRatio)}${form}/` : ''}W${band(scale.W, wRatio)}${form}`;
}

/** The Scale table rows for a set of codes ("H4a", "W6f"): each code's own row, or the nearest band's. */
export function scaleRows(scale, codes) {
    const rows = scale?.rows || {};
    const out = [];
    for (const code of codes) {
        const m = /^([HW])(\d+)([af])$/.exec(code);
        if (!m) { if (rows[code] && !out.includes(rows[code])) out.push(rows[code]); continue; }
        let row = rows[code];
        for (let d = 1; !row && d < 9; d++) row = rows[`${m[1]}${+m[2] - d}${m[3]}`] || rows[`${m[1]}${+m[2] + d}${m[3]}`];
        if (row && !out.includes(row)) out.push(row);
    }
    return out;
}

export function compileCast(cast) {
    if (!cast || typeof cast !== 'object') throw new Error('Cast file is not an object');
    if (cast.format !== FORMAT) throw new Error(`Cast file format must be "${FORMAT}"`);
    if (typeof cast.id !== 'string' || !/^[a-zA-Z][\w-]*$/.test(cast.id)) {
        throw new Error('Cast id must start with a letter and use only letters, digits, - and _');
    }
    if (!Array.isArray(cast.layout)) throw new Error('Cast layout must be a list');
    const defs = cast.generators || {};
    const gens = {};

    const playerHeight = cast.player?.height ?? 5;
    if (!(typeof playerHeight === 'number' && playerHeight > 0)) throw new Error('player.height must be a number of feet');
    let shapeOnly = null;
    const refs = new Map(); // generator -> generators it references, for cycle checks
    const noteRefs = (from, tpl, locals = RESERVED) => {
        for (const k of templateKeys(tpl)) {
            if (locals.has(k)) continue;
            if (!(k in defs)) fail(from, `refers to {${k}}, which is not a generator`);
            if (shapeOnly?.has(k)) fail(from, `refers to {${k}}, which is only shape rules for other body rolls`);
            if (!refs.has(from)) refs.set(from, new Set());
            refs.get(from).add(k);
        }
    };

    // A body roll with no weight of its own is a shared set of shape rules that others copy with "like".
    shapeOnly = new Set(Object.entries(defs).filter(([, d]) => d?.type === 'body' && !d.like && !d.weight && !d.source).map(([k]) => k));

    // ---- What sizes a roll can come out at, so a requested row with size bounds picks a branch
    // that can actually meet them. A reach is { form: box } with '*' for a size whose form isn't
    // known yet; a box is { wMin, wMax, hMin, hMax } in pounds and feet.
    const resolved = {};
    const weightKeys = new Set();
    const unionBox = (a, b) => {
        if (!a) return b && { ...b };
        if (!b) return a;
        const out = {};
        for (const k of ['wMin', 'hMin']) out[k] = a[k] == null || b[k] == null ? undefined : Math.min(a[k], b[k]);
        for (const k of ['wMax', 'hMax']) out[k] = a[k] == null || b[k] == null ? undefined : Math.max(a[k], b[k]);
        return out;
    };
    const unionReach = (a, b) => {
        if (!a) return b;
        if (!b) return a;
        const out = { ...a };
        for (const [f, box] of Object.entries(b)) out[f] = f in out ? unionBox(out[f], box) : box;
        return out;
    };
    const allBoxes = r => r && Object.values(r).reduce((acc, b) => unionBox(acc, b), null);
    const textReach = text => {
        const s = readSize(String(text));
        const w = s.weight > 0 ? s.weight : undefined, h = s.height > 0 ? s.height : undefined;
        return w || h ? { '*': { wMin: w, wMax: w, hMin: h, hMax: h } } : null;
    };
    const numReach = text => {
        const n = Number(String(text).replace(/,/g, ''));
        return n > 0 ? { '*': { wMin: n, wMax: n } } : null;
    };
    const reachMemo = new Map();
    const wantKey = want => want ? [...(want.names || [])].sort().join(',') + '|' + [...(want.forms || [])].sort().join(',') : '';
    function reachOf(key, want, stack = new Set()) {
        const memo = key + '#' + wantKey(want);
        if (reachMemo.has(memo)) return reachMemo.get(memo);
        if (stack.has(key) || !resolved[key]) return null;
        stack.add(key);
        const def = resolved[key];
        let out = null;
        if (def.type === 'list') {
            for (const v of Array.isArray(def.items) ? def.items.map(String) : Object.keys(def.items || {})) {
                out = unionReach(out, def.template ? reachOfTemplate(v, want, stack) : weightKeys.has(key) ? numReach(v) : textReach(v));
            }
        } else if (def.type === 'species') {
            const expand = def.expand || {};
            for (const [sp, forms] of Object.entries(def.items || {})) {
                if (want?.names && !want.names.has(sp)) continue;
                for (const f of Object.keys(forms)) {
                    if (want?.forms && !want.forms.has(f)) continue;
                    // the species' own expansion carries its size; whatever else it names (a base breed) isn't filtered
                    const box = expand[sp] ? allBoxes(reachOfTemplate(expand[sp], null, stack)) : null;
                    out = unionReach(out, { [f]: box || {} });
                }
            }
        } else if (def.type === 'body') {
            if (def.source) out = reachOf(def.source, null, stack);
            else if (def.weight) {
                const wd = resolved[def.weight];
                if (wd?.type === 'range') out = { '*': { wMin: wd.from, wMax: wd.to } };
                else out = reachOf(def.weight, null, stack);
            }
        } else if (def.type === 'switch') {
            for (const [, tpl] of def.cases || []) out = unionReach(out, reachOfTemplate(tpl, want, stack));
            out = unionReach(out, reachOfTemplate(def.default || '', want, stack));
        } else if (def.type === 'range' && weightKeys.has(key)) {
            out = { '*': { wMin: def.from, wMax: def.to } };
        }
        stack.delete(key);
        reachMemo.set(memo, out);
        return out;
    }
    // A template's forms come from the species it rolls; its size from the first roll that has one
    // (later ones, like a graduate's alternative body, are extras, not this body).
    const templateMemo = new Map();
    function reachOfTemplate(tpl, want, stack = new Set()) {
        const memo = tpl + '#' + wantKey(want);
        if (templateMemo.has(memo)) return templateMemo.get(memo);
        const out = reachOfTemplateRaw(tpl, want, stack);
        templateMemo.set(memo, out);
        return out;
    }
    function reachOfTemplateRaw(tpl, want, stack) {
        let forms = null, size = null;
        for (const k of templateKeys(tpl)) {
            const r = reachOf(k, want, stack);
            if (!r) continue;
            if (resolved[k]?.type === 'species') { forms = unionReach(forms, r); continue; }
            if (!size && Object.values(r).some(b => Object.values(b).some(v => v != null))) size = r;
        }
        if (!size) {
            const own = textReach(tpl);
            if (own) size = own;
        }
        if (!forms) return size;
        // the species' own body comes first; a separate size roll counts when the species has none
        const out = {};
        for (const [f, box] of Object.entries(forms)) {
            out[f] = Object.values(box).some(v => v != null) ? box : (size && (size[f] || size['*'])) || box;
        }
        return out;
    }
    const boxFits = (box, b) => !box ||
        ((b.hMin == null || box.hMax == null || box.hMax >= b.hMin) && (b.hMax == null || box.hMin == null || box.hMin <= b.hMax) &&
         (b.wMin == null || box.wMax == null || box.wMax >= b.wMin) && (b.wMax == null || box.wMin == null || box.wMin <= b.wMax));
    // The sizes of each tier's ordinary rows, sampled once, so "taller than 90% of undergraduates"
    // has a height to be taller than. Seeded, so the same cast always gives the same table.
    const sizeTables = new Map();
    // With a species, the table is that species' own rows in that form: "taller than 90% of his breed".
    function sizeTable(tier, form, species) {
        if (!requests?.rows?.[tier] || !form) return null;
        // species that share a body share its table
        const roll = species && speciesRollOf(tier, form, species);
        const body = roll && resolved[roll].expand?.[species];
        const id = species ? `${tier}|${form}|${body ? roll + '|' + body.replace(species, '').replace(/^(?:\{[\w-]+\})+/, '') : species}` : tier;
        if (!sizeTables.has(id)) {
            const table = {};
            const ctx = newContext(seededRandom('size-table-' + id), { player: 'the player' });
            if (species) ctx.person = { species: { names: new Set([species]), forms: new Set([form]) }, tier, fix: {}, contains: {}, add: {} };
            // a species' own sizes come with the species roll itself, so the rest of the row isn't rolled for them
            const own = species && speciesRollOf(tier, form, species);
            for (let n = 0; n < (species ? 300 : 400); n++) {
                ctx.newItem();
                ctx.lineTier = tier;
                try { if (own) gens[own](ctx); else ctx.fill(requests.rows[tier], { i: 1, ordinal: '1st' }); } catch { continue; }
                if (!ctx.lineForm || !ctx.lineDims) continue;
                const t = table[ctx.lineForm] ??= { h: [], w: [] };
                if (ctx.lineDims.height > 0) t.h.push(ctx.lineDims.height);
                if (ctx.lineDims.weight > 0) t.w.push(ctx.lineDims.weight);
            }
            for (const t of Object.values(table)) { t.h.sort((a, b) => a - b); t.w.sort((a, b) => a - b); }
            sizeTables.set(id, table);
        }
        return sizeTables.get(id)[form] || null;
    }
    // The species generator a tier's rows roll this species of this form from.
    const speciesRolls = new Map();
    function speciesRollOf(tier, form, species) {
        const id = `${tier}|${form}|${species}`;
        if (!speciesRolls.has(id)) {
            const seen = new Set(), queue = templateKeys(requests.rows[tier]);
            let found = null;
            while (queue.length && !found) {
                const k = queue.shift(), def = resolved[k];
                if (!def || seen.has(k)) continue;
                seen.add(k);
                if (def.type === 'species') { if (def.items?.[species]?.[form]) found = k; continue; }
                if (def.type === 'list' && def.template) for (const v of Array.isArray(def.items) ? def.items : Object.keys(def.items || {})) queue.push(...templateKeys(String(v)));
                if (def.type === 'switch') for (const t of [...(def.cases || []).map(c => c[1]), def.default || '']) queue.push(...templateKeys(t));
            }
            speciesRolls.set(id, found);
        }
        return speciesRolls.get(id);
    }
    // The largest height and weight a tier's rows can reach in a form.
    const limitOf = (tier, form) => {
        const tpl = requests?.rows?.[tier];
        if (!tpl || !form) return null;
        const r = reachOfTemplate(tpl, { forms: new Set([form]) });
        const box = r && (r[form] || r['*']);
        return box && (box.hMax != null || box.wMax != null) ? box : null;
    };
    const quantile = (sorted, p) => sorted.length ? sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(p * (sorted.length - 1) + 1e-9)))] : null;
    function boundsFor(person, form, tier, species) {
        const b = person.bounds;
        if (!b) return null;
        const out = { hMin: b.hMin, hMax: b.hMax, wMin: b.wMin, wMax: b.wMax };
        const pct = b.pct || {};
        if (Object.keys(pct).length && form) {
            const only = person.species?.names?.size === 1 ? [...person.species.names][0] : null;
            const t = b.population === '#species'
                ? (species || only) && sizeTable(person.tier || tier, form, species || only)
                : sizeTable(b.population || tier, form);
            // the top itself ("as tall as an undergrad can get") is the most that tier's rows can reach, not a sample's
            const top = (pct.hAbove >= 1 || pct.wAbove >= 1) && b.population !== '#species' ? limitOf(b.population || tier, form) : null;
            if (top) {
                if (pct.hAbove >= 1 && top.hMax != null) { out.hMin = out.hMin == null ? top.hMax : Math.max(out.hMin, top.hMax); }
                if (pct.wAbove >= 1 && top.wMax != null) { out.wMin = out.wMin == null ? top.wMax : Math.max(out.wMin, top.wMax); }
            }
            if (t) {
                const up = (k, v) => { if (v != null) out[k] = out[k] == null ? v : Math.max(out[k], v); };
                const down = (k, v) => { if (v != null) out[k] = out[k] == null ? v : Math.min(out[k], v); };
                // strictly past the share named: half an inch or a pound beyond it
                // a share of 1 is the top itself: as tall or heavy as anyone there gets
                if (pct.hAbove != null && t.h.length) up('hMin', quantile(t.h, pct.hAbove) + (pct.hAbove >= 1 ? 0 : 1 / 24));
                if (pct.hBelow != null && t.h.length) down('hMax', quantile(t.h, pct.hBelow) - 1 / 24);
                if (pct.wAbove != null && t.w.length) up('wMin', quantile(t.w, pct.wAbove) + (pct.wAbove >= 1 ? 0 : 1));
                if (pct.wBelow != null && t.w.length) down('wMax', quantile(t.w, pct.wBelow) - 1);
            }
        }
        // His own kind's share comes after everyone's: where no roll of his kind meets both, his kind decides.
        const kind = b.own && form && (species || (person.species?.names?.size === 1 ? [...person.species.names][0] : null));
        const mine = kind && sizeTable(person.tier || tier, form, kind);
        if (mine) {
            const o = b.own, clamp = (k, list, p, up) => {
                if (p == null || !list.length) return;
                const v = quantile(list, p), top = list[list.length - 1], low = list[0];
                if (up) out[k] = out[k] == null || out[k] > top ? v : Math.max(out[k], v);
                else out[k] = out[k] == null || out[k] < low ? v : Math.min(out[k], v);
            };
            clamp('hMin', mine.h, o.hAbove, true);
            clamp('hMax', mine.h, o.hBelow, false);
            clamp('wMin', mine.w, o.wAbove, true);
            clamp('wMax', mine.w, o.wBelow, false);
        }
        return Object.values(out).some(v => v != null) ? out : null;
    }
    // How far a box falls short of a bound, as a share of the bound; 0 when it can meet it.
    const shortfall = (box, b) => {
        if (!box || !b) return 0;
        let v = 0;
        if (b.hMin != null && box.hMax != null && box.hMax < b.hMin) v += (b.hMin - box.hMax) / b.hMin;
        if (b.hMax != null && box.hMin != null && box.hMin > b.hMax) v += (box.hMin - b.hMax) / b.hMax;
        if (b.wMin != null && box.wMax != null && box.wMax < b.wMin) v += (b.wMin - box.wMax) / b.wMin;
        if (b.wMax != null && box.wMin != null && box.wMin > b.wMax) v += (box.wMin - b.wMax) / b.wMax;
        return v;
    };
    // A test for the current requested row: does a roll whose reach is r still allow its bounds?
    // Its score says how far off a roll is, for when nothing can meet them.
    function sizeFilter(ctx) {
        const person = ctx.person;
        if (!person?.bounds) return null;
        const onlyForm = person.species?.forms?.size === 1 ? [...person.species.forms][0] : null;
        const each = (r, judge, sp) => {
            const out = [];
            for (const [f, box] of Object.entries(r)) {
                if (f !== '*' && person.species?.forms && !person.species.forms.has(f)) continue;
                out.push(judge(box, boundsFor(person, f === '*' ? ctx.lineForm || onlyForm : f, ctx.lineTier, sp || ctx.lineSpecies)));
            }
            return out;
        };
        const accept = (r, sp) => {
            if (!r) return true;
            const got = each(r, (box, b) => !b || boxFits(box, b), sp);
            return !got.length || got.some(Boolean);
        };
        accept.score = (r, sp) => (r ? Math.min(Infinity, ...each(r, shortfall, sp)) : 0);
        return accept;
    }
    const sizeTest = (ctx, key) => {
        const accept = sizeFilter(ctx);
        // only rolls that can carry a size are steered; names, kinks and the rest roll as usual
        if (!accept || !reachOf(key, null)) return null;
        const def = resolved[key];
        const reach = v => (def.template ? reachOfTemplate(v, ctx.person.species) : weightKeys.has(key) ? numReach(v) : textReach(v));
        const test = v => accept(reach(v));
        test.score = v => accept.score(reach(v));
        return test;
    };
    // A pick that keeps to the bounds when it can; when nothing can, the rolls that come closest.
    const within = (test, pick) => {
        if (!test) return pick(null);
        const v = pick(test);
        if (v !== undefined || !test.score) return v ?? pick(null);
        let best = Infinity;
        pick(x => { best = Math.min(best, test.score(x)); return false; });
        return best === Infinity ? pick(null) : pick(x => test.score(x) <= best + 1e-9);
    };
    // A body's weight the player asked for that none of the cast's weights can meet is his weight
    // all the same: what the player gives a person replaces that roll. Both ends asked: between
    // them; one end: that end, or just under a ceiling.
    const askedWeightOf = (ctx, have) => {
        const b = ctx.person && boundsFor(ctx.person, ctx.lineForm, ctx.lineTier, ctx.lineSpecies);
        if (!b || (b.wMin == null && b.wMax == null)) return undefined;
        // a weight already within the asked one (as the row check allows) stands
        if (have != null && (b.wMin == null || have >= b.wMin * 0.97) && (b.wMax == null || have <= b.wMax * 1.03)) return undefined;
        const w = b.wMin != null && b.wMax != null ? (b.wMin + b.wMax) / 2 : b.wMin ?? b.wMax * 0.95;
        if (!(w > 0)) return undefined;
        const step = w >= 100000 ? 1000 : w >= 1000 ? 50 : 1;
        return Math.round(w / step) * step;
    };
    const askedWeight = ctx => {
        const w = askedWeightOf(ctx);
        return w === undefined ? undefined : commas(w);
    };

    for (const [key, raw] of Object.entries(defs)) {
        const d = raw?.like !== undefined && defs[raw.like] ? { ...defs[raw.like], ...raw } : raw;
        resolved[key] = d;
        if (d?.type === 'body' && d.weight) weightKeys.add(d.weight);
    }

    for (const [key, raw] of Object.entries(defs)) {
        const path = `generators.${key}`;
        let def = raw;
        if (raw?.like !== undefined) {
            const base = defs[raw.like];
            if (!base || base.type !== raw.type) fail(path, `like "${raw.like}" must name a generator of the same type`);
            if (base.like !== undefined) fail(path, `like "${raw.like}" must name a generator that doesn't use like itself`);
            def = { ...base, ...raw };
        }
        if (!/^[A-Za-z][\w-]*$/.test(key) || RESERVED.has(key)) fail(path, 'is not a usable generator name');
        if (def.unique && !['render', 'line'].includes(def.unique)) fail(path, 'unique must be "render" or "line"');
        if (def.once !== undefined && def.once !== 'line') fail(path, 'once must be "line"');
        // "spread": the rows of one block avoid what its other rows already have of this. Generators with the
        // same word share one count, so an anthro's and a feral's list of the same things spread together.
        if (def.spread !== undefined && (typeof def.spread !== 'string' || !def.spread || def.type !== 'choose' || def.once !== 'line' || def.drop !== undefined))
            fail(path, 'spread must be a word, on a choose generator with "once": "line" and no drop');
        switch (def.type) {
            case 'list': {
                const table = new Table(entriesOf(def.items, path), path);
                // template: true lets an item roll other generators, e.g. "{hellhoundBase} hellhound".
                if (def.template) table.values.forEach(v => noteRefs(key, v));
                gens[key] = ctx => {
                    const want = ctx.person;
                    if (want?.fix && key in want.fix) {
                        const asked = want.fix[key];
                        // "one of these": a weighted roll among the named entries
                        const v = asked && Array.isArray(asked.anyOf) ? table.pickWhere(ctx.rng, x => asked.anyOf.includes(x)) : asked;
                        if (v !== undefined) return def.template ? ctx.fill(v) : v;
                    }
                    // A requested row with size bounds keeps to rolls that can meet them.
                    const size = sizeTest(ctx, key);
                    // A requested row must choose a compatible form BEFORE rolling
                    // its nested species/body generator. Preserve ordinary cast weights.
                    if (cast.requests?.strictRowForms?.includes(key) && want?.species && (want.species.forms || want.species.names)) {
                        const { forms, names } = want.species;
                        const eligible = tpl => {
                            const first = /^\{([A-Za-z][\w-]*)\}/.exec(tpl)?.[1];
                            const branch = defs[first];
                            return branch?.type === 'species' && Object.entries(branch.items || {}).some(([sp, fs]) =>
                                (!names || names.has(sp)) && Object.keys(fs).some(f => !forms || forms.has(f)));
                        };
                        // The forms asked for are any of them, and eligible() already holds the row to
                        // those: a form word is not also a tag every branch must carry, or "anthro or
                        // feral" would ask for a branch that is both.
                        const formWords = new Set(Object.keys(cast.requests?.forms || {}));
                        const has = (want?.contains?.[key] || []).filter(t => !formWords.has(t));
                        // Size words are approximate sentence-level hints, not
                        // dimensional constraints. Contradictory hints cancel,
                        // but all other explicit constraints still apply.
                        const conflictingSizes = has.includes('sizelarge') && has.includes('sizesmall');
                        const required = conflictingSizes ? has.filter(t => t !== 'sizelarge' && t !== 'sizesmall') : has;
                        const v = within(size, t => table.pickWhere(ctx.rng, tpl => eligible(tpl) && required.every(x => hasPart(tpl, x)) && (!t || t(tpl))));
                        if (v === undefined) throw new RequestMismatchError('No compatible requested species/form/size branch for ' + key);
                        return ctx.fill(v);
                    }
                    const extra = [...new Set((want?.add?.[key] || []).filter(v => typeof v === 'string'))].filter(v => table.values.includes(v));
                    if (extra.length) {
                        const candidates = table.values.filter(v => !extra.includes(v));
                        const rolled = within(size, t => table.pickWhere(ctx.rng, v => candidates.includes(v) && (!t || t(v))));
                        const parts = [...(rolled === undefined ? [] : [rolled]), ...extra];
                        return joinList(parts.map(v => def.template ? ctx.fill(v) : v), def.join || 'and');
                    }
                    const has = want?.contains?.[key];
                    const ageRange = want?.ageRange;
                    if (ageRange && cast.requests?.ageBounds?.listGenerators.includes(key)) {
                        const v = within(size, s => table.pickWhere(ctx.rng, x => {
                            const age = Number(/\bage\s+(\d+)\b/i.exec(x)?.[1]);
                            return age >= ageRange[0] && age <= ageRange[1] && (!has || has.every(t => hasPart(x, t))) && (!s || s(x));
                        }));
                        if (v !== undefined) return def.template ? ctx.fill(v) : v;
                        // Unused standing alternatives can have disjoint age domains.
                        // Leave those alternatives on their normal generator path.
                    }
                    if (has) {
                        const v = within(size, s => table.pickWhere(ctx.rng, x => has.every(t => hasPart(x, t)) && (!s || s(x))));
                        if (v !== undefined) return def.template ? ctx.fill(v) : v;
                        // MU: Never silently substitute a different explicitly requested supernatural roll.
                        if (key === 'cosmicCatTraits' || key === 'hellhoundTraits') {
                            throw new RequestMismatchError('Incompatible supernatural request for ' + key + ': ' + has.join(', ') + '. No matching type/power tier; refusing a random substitute.');
                        }
                    }
                    if (size) {
                        if (weightKeys.has(key) && !def.template && table.pickWhere(ctx.rng, x => size(x)) === undefined) {
                            const w = askedWeight(ctx);
                            if (w !== undefined) return w;
                        }
                        const v = within(size, t => table.pickWhere(ctx.rng, x => !t || t(x)));
                        if (v !== undefined) return def.template ? ctx.fill(v) : v;
                    }
                    const v = def.unique ? table.pickUnused(ctx.rng, ctx.used(def.unique, key)) : table.values[table.index(ctx.rng)];
                    return def.template ? ctx.fill(v) : v;
                };
                break;
            }
            case 'range': {
                const { from, to, step = 1 } = def;
                if (![from, to, step].every(Number.isInteger) || step <= 0 || to < from) fail(path, 'needs whole numbers from <= to and a positive step');
                const values = [];
                for (let v = from; v <= to; v += step) values.push([String(v), 1]);
                const table = new Table(values, path);
                gens[key] = ctx => {
                    if (ctx.person?.fix && key in ctx.person.fix) return String(ctx.person.fix[key]);
                    const ageRange = ctx.person?.ageRange;
                    if (ageRange && cast.requests?.ageBounds?.rangeGenerators.includes(key)) {
                        const v = table.pickWhere(ctx.rng, x => Number(x) >= ageRange[0] && Number(x) <= ageRange[1]);
                        if (v !== undefined) return v;
                    }
                    // a body's weight roll keeps to a requested row's weight bounds
                    const size = weightKeys.has(key) && sizeTest(ctx, key);
                    if (size) {
                        if (table.pickWhere(ctx.rng, x => size(x)) === undefined) {
                            const w = askedWeight(ctx);
                            if (w !== undefined) return w;
                        }
                        const v = within(size, t => table.pickWhere(ctx.rng, x => !t || t(x)));
                        if (v !== undefined) return v;
                    }
                    return def.unique ? table.pickUnused(ctx.rng, ctx.used(def.unique, key)) : table.values[table.index(ctx.rng)];
                };
                break;
            }
            case 'choose': {
                const entries = entriesOf(def.items, path);
                const count = def.count ?? 1;
                if (!Number.isInteger(count) || count < 1 || count > entries.length) fail(path, 'count must fit the list');
                const index = new Map(entries.map(([v], i) => [v, i]));
                const blocks = entries.map(() => new Set());
                for (const group of def.exclusive || []) {
                    for (const a of group) {
                        if (!index.has(a)) fail(path, `exclusive group names "${a}", which is not an item`);
                        for (const b of group) if (a !== b) blocks[index.get(a)].add(index.get(b));
                    }
                }
                const suffix = def.suffix || {};
                for (const [item, tpl] of Object.entries(suffix)) {
                    if (!index.has(item)) fail(path, `suffix names "${item}", which is not an item`);
                    noteRefs(key, tpl);
                }
                const weights = entries.map(([v, w]) => {
                    if (!(typeof w === 'number' && w > 0)) fail(path, `weight for "${v}" must be a positive number`);
                    return w;
                });
                gens[key] = ctx => {
                    // Reserve requested entries first: every one the player names stays, two that
                    // exclude each other included; duplicates reserve only one slot.
                    const requested = [];
                    const asked = ctx.person?.add?.[key] || [];
                    // "one of these" requests ({anyOf: [...]}) go after the named ones, each taking one it can
                    const named = asked.filter(v => typeof v === 'string');
                    const anyOf = asked.filter(v => v && Array.isArray(v.anyOf));
                    const seenAny = new Set();
                    const picks = anyOf.filter(v => { const k = JSON.stringify(v.anyOf); return !seenAny.has(k) && seenAny.add(k); }).map(v => {
                        const blockedBy = new Set(named.map(n => index.get(n)).filter(i => i !== undefined).flatMap(i => [i, ...blocks[i]]));
                        const options = v.anyOf.map(o => index.get(o)).filter(i => i !== undefined && !blockedBy.has(i));
                        return options.length ? entries[options[Math.floor(ctx.rng() * options.length)]][0] : null;
                    }).filter(Boolean);
                    for (const value of [...named, ...picks]) {
                        const i = index.get(value);
                        if (i === undefined || requested.includes(i)) continue;
                        requested.push(i);
                    }
                    const taken = [];
                    const blocked = new Set();
                    for (const i of requested) {
                        blocked.add(i);
                        for (const b of blocks[i]) blocked.add(b);
                    }
                    // How many of the block's other rows have an item, for a roll that spreads.
                    const others = def.spread ? ctx.dealt(def.spread) : null;
                    const had = i => others?.get(entries[i][0]) || 0;
                    // Do not accidentally strand a slot by drawing a mutually exclusive
                    // option first. Opt-in fields also preserve counts on ordinary rolls.
                    // spare: how many repeats of what other rows have the slots may still take.
                    function canFill(available, need, spare = Infinity) {
                        if (need <= 0) return true;
                        if (available.length < need) return false;
                        if (need === 1 && spare === Infinity) return true;
                        for (let p = 0; p <= available.length - need; p++) {
                            const i = available[p];
                            if (had(i) <= spare && canFill(available.slice(p + 1).filter(j => !blocks[i].has(j)), need - 1, spare - had(i))) return true;
                        }
                        return false;
                    }
                    const fullCount = requested.length > 0 || Boolean(def.spread) || Boolean(cast.requests?.tagFields?.[key]);
                    let target = count;
                    if (fullCount) {
                        const available = entries.map((_, i) => i).filter(i => !blocked.has(i));
                        while (target && !canFill(available, target)) target--;
                        if (target < count) console.warn('[Cast Generator] ' + key + ': only ' + target + ' of ' + count + ' random slots can be filled with compatible entries.');
                    }
                    // What he is ruled out for is left out of a roll that spreads: nobody else having it would
                    // otherwise put it first in line for him.
                    if (def.spread && ctx.person?.passes) {
                        const out = entries.map((_, i) => i).filter(i => !blocked.has(i) && !ctx.person.passes(`: ${entries[i][0]} |`));
                        if (canFill(entries.map((_, i) => i).filter(i => !blocked.has(i) && !out.includes(i)), target)) out.forEach(i => blocked.add(i));
                    }
                    // As few repeats as the list allows: none while it has enough left that nobody else has.
                    let spare = Infinity;
                    if (others?.size) {
                        const available = entries.map((_, i) => i).filter(i => !blocked.has(i));
                        for (spare = 0; !canFill(available, target, spare); ) spare++;
                    }
                    for (let n = 0; n < target; n++) {
                        const available = entries.map((_, i) => i).filter(i => !blocked.has(i));
                        const eligible = new Set(spare < Infinity || (fullCount && target - n > 1 && (def.exclusive || []).length) ? available.filter(i =>
                            had(i) <= spare && canFill(available.filter(j => j !== i && !blocks[i].has(j)), target - n - 1, spare - had(i))
                        ) : available);
                        let total = 0;
                        for (let i = 0; i < entries.length; i++) if (eligible.has(i)) total += weights[i];
                        if (total <= 0) break;
                        let r = ctx.rng() * total, pick = -1;
                        for (let i = 0; i < entries.length; i++) {
                            if (!eligible.has(i)) continue;
                            pick = i;
                            r -= weights[i];
                            if (r < 0) break;
                        }
                        taken.push(pick);
                        spare -= had(pick);
                        blocked.add(pick);
                        for (const b of blocks[pick]) blocked.add(b);
                    }
                    if (def.spread) ctx.lineSpread.set(def.spread, [...taken, ...requested].map(i => entries[i][0]));
                    const parts = [...taken, ...requested].map(i => {
                        const v = entries[i][0];
                        return suffix[v] ? v + ctx.fill(suffix[v]) : v;
                    });
                    return joinList(parts, def.join);
                };
                break;
            }
            case 'species': {
                const entries = [];
                for (const [species, forms] of Object.entries(def.items || {})) {
                    for (const [form, weight] of Object.entries(forms)) entries.push([[form, species], weight]);
                }
                const table = new Table(entries, path);
                const expand = def.expand || {};
                const format = def.format || '{form} {species}';
                for (const [sp, tpl] of Object.entries(expand)) {
                    if (!(sp in def.items)) fail(path, `expand names "${sp}", which is not a species`);
                    noteRefs(key, tpl);
                }
                noteRefs(key, format, new Set(['form', 'species']));
                gens[key] = ctx => {
                    const want = ctx.person?.species;
                    let pick;
                    if (want) {
                        const fits = ([form, sp]) => (!want.forms || want.forms.has(form)) && (!want.names || want.names.has(sp));
                        const accept = sizeFilter(ctx);
                        const reachOf1 = ([form, sp]) => ({ [form]: (expand[sp] && allBoxes(reachOfTemplate(expand[sp], null))) || {} });
                        const sized = accept && Object.assign(x => accept(reachOf1(x), x[1]), { score: x => accept.score(reachOf1(x), x[1]) });
                        pick = within(sized, t => table.pickWhere(ctx.rng, x => fits(x) && (!t || t(x))));
                        if (pick === undefined && cast.requests?.strictRowForms && (want.names || want.forms)) {
                            throw new RequestMismatchError('No compatible species/form in requested generator ' + key);
                        }
                        // Legacy casts retain the previous fallback.
                        if (pick === undefined && want.names) pick = table.pickWhere(ctx.rng, ([, sp]) => want.names.has(sp));
                    }
                    const [form, species] = pick ?? table.values[table.index(ctx.rng)];
                    if (ctx.lineForm == null) { ctx.lineForm = form; ctx.lineSpecies = species; }
                    const literal = ctx.person?.literalSpecies;
                    // his own kind in the stand-in's place, without the stand-in's own marks (a hellhound roll)
                    const tpl = literal && expand[species]?.startsWith(species) ? literal + expand[species].slice(species.length).replace(/^(?:\{[A-Za-z][\w-]*\})+/, '') : expand[species];
                    const name = tpl ? ctx.fill(tpl) : literal || species;
                    return ctx.fill(format, { form, species: name });
                };
                break;
            }
            case 'bySpecies': {
                // A roll from a list of the row's own species: "items": {"Akita": [...], "red fox": {"...": 3}}.
                // It comes after the species in the row's text. A species without a list, a kind the cast has no rows
                // for, and a row with a mark in "unless" get nothing; what the message asked for stands for anyone.
                const tables = new Map(Object.entries(def.items || {}).map(([sp, items]) => [sp, new Table(entriesOf(items, `${path}.items.${sp}`), `${path}.items.${sp}`)]));
                if (!tables.size) fail(path, 'items must map species to lists');
                const format = def.format ?? '{it}', unless = def.unless ?? [];
                if (typeof format !== 'string' || !format.includes('{it}')) fail(path, 'format must be text with {it} in it');
                if (!Array.isArray(unless) || unless.some(m => typeof m !== 'string' || !m)) fail(path, 'unless must be a list of marks');
                noteRefs(key, format, new Set(['it']));
                for (const t of tables.values()) t.values.forEach(v => noteRefs(key, v));
                gens[key] = ctx => {
                    const asked = ctx.person?.fix?.[key];
                    const table = ctx.person?.literalSpecies || unless.some(m => ctx.lineMarks.has(m)) ? undefined : tables.get(ctx.lineSpecies);
                    const it = asked ?? (table && ctx.fill(table.values[table.index(ctx.rng)]));
                    return it ? ctx.fill(format, { it: String(it).trim() }) : '';
                };
                break;
            }
            case 'body': {
                // Sizes worked out from a rolled weight:
                // box (height x width x length) = weight / density; width and length are set relative to height.
                if (shapeOnly.has(key)) {
                    gens[key] = () => {
                        throw new Error(`${key} is a set of shape rules; roll a body that uses "like": "${key}"`);
                    };
                    break;
                }
                const fits = def.fits;
                const ladders = { ...LADDERS, ...(cast.ladders || {}) };
                const KINDS = {
                    reach: ['ladder'], into: ['depth', 'length?'], mouth: ['size'], hole: ['size'], cover: ['size'],
                    cock: ['length', 'thickness'], gas: ['per'], liquid: ['per'], solid: ['per'], along: ['marks'],
                };
                let fitParts = [];
                if (fits) {
                    if (!Array.isArray(fits.parts)) fail(path, 'fits.parts must be a list');
                    fitParts = fits.parts.map((f, n) => {
                        const at = `${path}.fits.parts[${n}]`;
                        if (typeof f.part !== 'string' || !KINDS[f.takes]) fail(at, `needs a part name and takes: ${Object.keys(KINDS).join(', ')}`);
                        // One measure or several added together: {"width": 0.25} or {"height": 0.36, "width": 0.15}.
                        const measureOf = (spec, name) => {
                            const terms = spec && typeof spec === 'object' && !Array.isArray(spec) ? Object.entries(spec) : [];
                            if (!terms.length || terms.some(([of, frac]) => !['height', 'width', 'length'].includes(of) || !(frac > 0))) {
                                fail(at, `${name} must be like {"width": 0.25} or {"height": 0.36, "width": 0.15}`);
                            }
                            return dims => terms.reduce((sum, [of, frac]) => sum + dims[of] * frac, 0);
                        };
                        const measure = name => f[name] === undefined ? null : measureOf(f[name], name);
                        if (f.scale !== undefined && (typeof f.scale !== 'object' || Array.isArray(f.scale) || Object.values(f.scale).some(v => !(typeof v === 'number' && v > 0)))) {
                            fail(at, 'scale must be like {"mire": 1.4}');
                        }
                        if (f.when !== undefined && (typeof f.when !== 'string' || !f.when)) fail(at, 'when must be a mark');
                        const need = name => measure(name) || fail(at, `needs ${name}`);
                        const ladder = name => ladders[name] || fail(at, `there is no ladder called "${name}"`);
                        switch (f.takes) {
                            case 'reach': return { ...f, ladder: ladder(f.ladder), size: dims => dims.height };
                            // Where each part of a long body sits along it, in feet from its front end:
                            // {"name": "head", "to": {"height": 0.3}}, {"name": "belly", "from": {...}, "to": {...}},
                            // {"name": "tail root", "at": {"length": 1}}.
                            case 'along': {
                                if (!Array.isArray(f.marks) || !f.marks.length) fail(at, 'marks must be a list of {"name", "at"} or {"name", "from", "to"}');
                                const marks = f.marks.map((m, i) => {
                                    const where = `marks[${i}]`;
                                    if (!m || typeof m.name !== 'string' || !m.name) fail(at, `${where} needs a name`);
                                    if ((m.at === undefined) === (m.from === undefined && m.to === undefined) || (m.at !== undefined && (m.from !== undefined || m.to !== undefined))) {
                                        fail(at, `${where} needs either "at", or "to" with or without "from"`);
                                    }
                                    if (m.from !== undefined && m.to === undefined) fail(at, `${where} has "from" without "to"`);
                                    return {
                                        name: m.name,
                                        at: m.at === undefined ? null : measureOf(m.at, `${where}.at`),
                                        from: m.from === undefined ? null : measureOf(m.from, `${where}.from`),
                                        to: m.to === undefined ? null : measureOf(m.to, `${where}.to`),
                                    };
                                });
                                return { ...f, marks };
                            }
                            case 'into': return { ...f, ladder: ladder('into'), size: need('depth'), long: measure('length') };
                            case 'cock': return { ...f, size: need('length'), thick: need('thickness') };
                            case 'gas': case 'liquid': case 'solid':
                                if (!(f.per > 0)) fail(at, 'per must be the liters a 155 lb body puts out at once');
                                return { ...f, ladder: ladder(f.takes) };
                            // A part can name its own ladder from the cast's ladders: {"takes": "cover", "ladder": "grip"}.
                            default: return { ...f, ladder: ladder(f.ladder || f.takes), size: need('size') };
                        }
                    });
                    noteRefs(key, fits.label || '');
                }
                // The player's volume in cubic feet: from player.weight if given, otherwise from his height.
                const playerVolume = cast.player?.weight > 0 ? cast.player.weight / 62.4 : 0.016 * playerHeight ** 3;
                const plural = text => text.replace(/^(\w+?)s\b/, '$1');
                const scaleForm = fits && fitParts.some(p => p.takes === 'along') ? 'f' : 'a';
                const fitText = (ctx, dims) => {
                    if (fits && cast.scale) {
                        // A mark that changes his measurements (a mire hellhound's) rides on the code; its own Scale row says how.
                        const marked = [...(ctx.lineMarks || [])].filter(m => fitParts.some(p => p.when === m || p.scale?.[m]));
                        return `; Scale: ${scaleCode(cast.scale, dims.height / playerHeight, dims.weight / (cast.player?.weight || 100), scaleForm)}${marked.map(m => '+' + m).join('')}`;
                    }
                    if (!fits || ctx.noFits) return '';
                    const you = playerHeight;
                    const name = ctx.fill('{player}');
                    const marks = ctx.lineMarks || new Set();
                    const said = fitParts.filter(p => !p.when || marks.has(p.when)).map(p => {
                        let r;
                        const k = Object.entries(p.scale || {}).reduce((m, [mark, by]) => marks.has(mark) ? m * by : m, 1);
                        if (p.takes === 'reach') return `${name} ${rung(p.ladder, you / p.size(dims))}`;
                        if (p.takes === 'along') {
                            const spots = p.marks.map(m => m.at ? `${m.name} at ${feetText(m.at(dims))}`
                                : m.from ? `${m.name} from ${feetText(m.from(dims))} to ${feetText(m.to(dims))}` : `${m.name} to ${feetText(m.to(dims))}`);
                            return `${p.part} (${spots.join('; ')})`;
                        }
                        if (p.takes === 'cock') {
                            return `${p.part} ${rung(ladders.length, k * p.size(dims) / you)} and ${rung(ladders.thickness, k * p.thick(dims) / you)}`;
                        }
                        if (['gas', 'liquid', 'solid'].includes(p.takes)) {
                            const cubicFeet = (k * p.per * dims.weight) / 155 / 28.317;
                            r = rung(p.ladder, cubicFeet / playerVolume);
                        } else {
                            const size = k * p.size(dims);
                            r = rung(p.ladder, size / you);
                            if (p.long && k * p.long(dims) >= you && size >= 0.2 * you && !r.endsWith('all of him')) r += ' deep or all of him lengthwise';
                        }
                        return `${p.part} ${p.plural ? plural(r) : r}`;
                    });
                    return `; ${ctx.fill(fits.label || 'next to {player}')}: ${said.join(', ')}`;
                };
                if (!refs.has(key)) refs.set(key, new Set());

                if (def.source !== undefined) {
                    // A ready-made size line from a list; only the fits are worked out.
                    if (typeof def.source !== 'string' || !(def.source in defs)) fail(path, 'source must name a generator that rolls a size line');
                    refs.get(key).add(def.source);
                    gens[key] = ctx => {
                        let line = String(gens[def.source](ctx));
                        let dims = readSize(line);
                        // A ready-made line for someone whose weight the player gave: his height is rolled
                        // like anyone's and the weight is his. An exact weight rolls the line from the bodies
                        // near it (or, past every listed weight, from all of them) and sets it to that weight;
                        // a range rolls the line inside it, and one that can't be is moved to its nearer end.
                        // The difference goes into the line's width.
                        const p = ctx.person;
                        const b = p && boundsFor(p, ctx.lineForm, ctx.lineTier, ctx.lineSpecies);
                        let asked;
                        if (b && (b.wMin != null || b.wMax != null)) {
                            const kept = p.bounds;
                            const { wAbove, wBelow, ...pct } = kept.pct || {};
                            const near = (lo, hi) => {
                                p.bounds = { ...kept, wMin: lo, wMax: hi, pct };
                                try { return String(gens[def.source](ctx)); } finally { p.bounds = kept; }
                            };
                            const outside = (w, lo, hi) => (lo != null && w < lo) || (hi != null && w > hi);
                            const exact = b.wMin != null && b.wMin === b.wMax;
                            if (exact || outside(dims.weight, b.wMin, b.wMax)) {
                                const lo = b.wMin != null ? b.wMin * 0.85 : undefined, hi = b.wMax != null ? b.wMax * 1.15 : undefined;
                                line = near(lo, hi);
                                dims = readSize(line);
                                if (outside(dims.weight, lo, hi)) { line = near(undefined, undefined); dims = readSize(line); }
                            }
                            const to = Math.min(b.wMax ?? Infinity, Math.max(b.wMin ?? 0, dims.weight));
                            if (dims.weight > 0 && to !== dims.weight) asked = Math.round(to / (to >= 100000 ? 1000 : 50)) * (to >= 100000 ? 1000 : 50) || Math.round(to);
                        }
                        if (asked !== undefined && dims.width > 0) {
                            const wide = dims.width * Math.sqrt(asked / dims.weight);
                            line = line.replace(/^[\d,]+ lb/, `${commas(asked)} lb`).replace(/(, )([^,]+?)( wide)/, `$1${feetText(wide)}$3`);
                            dims = readSize(line);
                        }
                        if (!(dims.height > 0 && dims.width > 0 && dims.weight > 0)) throw new Error(`${key}: can't read weight, height and width from "${line}"`);
                        if (ctx.lineDims == null) ctx.lineDims = { weight: dims.weight, height: dims.height };
                        return line + fitText(ctx, dims);
                    };
                    break;
                }

                if (typeof def.weight !== 'string' || !(def.weight in defs)) fail(path, 'weight must name a generator that rolls the weight');
                if (!(typeof def.density === 'number' && def.density > 0)) fail(path, 'density must be a positive number (lb per cubic foot of the box)');
                const width = curve(def.width, path, 'width');
                const length = curve(def.length, path, 'length');
                const vary = def.vary || {};
                const parts = def.parts || {};
                for (const [name, f] of Object.entries(parts)) {
                    if (!(typeof f === 'number' && f > 0)) fail(path, `part "${name}" must be a positive fraction of height`);
                }
                const locals = new Set(['weight', 'height', 'width', 'length', ...Object.keys(parts)]);
                const format = def.format || '{weight} lb, {height} tall, {width} wide, {length} long';
                noteRefs(key, format, locals);
                refs.get(key).add(def.weight);
                const jitter = (rng, v) => 1 + (v || 0) * (2 * rng() - 1);
                gens[key] = ctx => {
                    let w = Number(String(gens[def.weight](ctx)).replace(/,/g, ''));
                    if (!(w > 0)) throw new Error(`${key}: weight roll "${w}" is not a number`);
                    const jw = jitter(ctx.rng, vary.width), jl = jitter(ctx.rng, vary.length);
                    const heightAt = x => Math.cbrt(x / def.density / (width(x) * jw * length(x) * jl));
                    // A height the player asks for with no weight (1.27.0): the weight that body has at that
                    // height, so "a 12 ft tall feral wolf" is 12 ft tall whatever the weight lists hold.
                    const b = ctx.person?.bounds;
                    if (b && ctx.lineDims == null && b.wMin == null && b.wMax == null && (b.hMin != null || b.hMax != null)) {
                        const h0 = heightAt(w);
                        const exact = b.hMin != null && b.hMax != null && b.hMax - b.hMin <= 1 / 6;
                        const want = exact ? (b.hMin + b.hMax) / 2 : Math.min(b.hMax ?? Infinity, Math.max(b.hMin ?? 0, h0));
                        if (Math.abs(want - h0) > 1 / 24) {
                            let lo = 1, hi = 1e9;
                            for (let i = 0; i < 80; i++) { const mid = Math.sqrt(lo * hi); if (heightAt(mid) < want) lo = mid; else hi = mid; }
                            const step = hi >= 100000 ? 1000 : hi >= 1000 ? 50 : 1;
                            const down = Math.max(step, Math.floor(hi / step) * step), up = Math.ceil(hi / step) * step;
                            w = Math.abs(heightAt(up) - want) < Math.abs(heightAt(down) - want) ? up : down;
                        }
                    }
                    const rw = width(w) * jw;
                    const rl = length(w) * jl;
                    const h = Math.cbrt(w / def.density / (rw * rl));
                    if (ctx.lineDims == null) ctx.lineDims = { weight: w, height: h };
                    const out = { weight: commas(w), height: feetText(h), width: feetText(h * rw), length: feetText(h * rl) };
                    for (const [name, f] of Object.entries(parts)) out[name] = feetText(h * f);
                    return ctx.fill(format, out) + fitText(ctx, { weight: w, height: h, width: h * rw, length: h * rl });
                };
                break;
            }
            case 'switch': {
                // Picks a template by what another generator rolled for this line, e.g. a body by standing.
                // The generator it reads should use "once": "line" so the row shows the same roll.
                if (typeof def.on !== 'string' || !(def.on in defs)) fail(path, 'on must name a generator');
                if (!Array.isArray(def.cases)) fail(path, 'cases must be a list of [pattern, template] pairs');
                if (typeof def.default !== 'string') fail(path, 'default must be a template');
                if (!refs.has(key)) refs.set(key, new Set());
                refs.get(key).add(def.on);
                const cases = def.cases.map((c, n) => {
                    if (!Array.isArray(c) || c.length !== 2 || typeof c[0] !== 'string' || typeof c[1] !== 'string') fail(path, `cases[${n}] must be [pattern, template]`);
                    let re;
                    try { re = new RegExp(c[0], 'i'); } catch (err) { fail(path, `cases[${n}] pattern: ${err.message}`); }
                    noteRefs(key, c[1]);
                    return [re, c[1]];
                });
                noteRefs(key, def.default);
                gens[key] = ctx => {
                    const v = String(gens[def.on](ctx));
                    const hit = cases.find(([re]) => re.test(v));
                    return ctx.fill(hit ? hit[1] : def.default);
                };
                break;
            }
            default:
                fail(path, `unknown type "${def.type}"`);
        }
        if (def.marks !== undefined) {
            // A roll that changes how the rest of its row's body measures: a body's "fits" parts can
            // scale by a mark ("scale": {"mire": 1.4}) or appear only with it ("when": "mire").
            if (!Array.isArray(def.marks) || !def.marks.length || def.marks.some(m => typeof m !== 'string' || !m)) fail(path, 'marks must be a list of words');
            const roll = gens[key];
            gens[key] = ctx => {
                def.marks.forEach(m => ctx.lineMarks.add(m));
                return roll(ctx);
            };
        }
        if (def.drop !== undefined) {
            // A roll that leaves some of its items out on a row carrying a mark: "drop": {"cosmic":
            // ["Spellcraft", ...]} keeps a cosmic cat's major or hobbies off magic. The roll is made
            // again until it holds none of them, so the rest keep their weights; an item asked for
            // by name stays if nothing else will do.
            if (!def.drop || typeof def.drop !== 'object' || Array.isArray(def.drop) ||
                Object.values(def.drop).some(v => !Array.isArray(v) || !v.length || v.some(x => typeof x !== 'string' || !x))) {
                fail(path, 'drop must be like {"mark": ["item", ...]}');
            }
            const dropRes = Object.entries(def.drop).map(([mark, items]) =>
                [mark, new RegExp(`(?<![\\w'’-])(?:${[...items].sort((a, b) => b.length - a.length).map(escapeRe).join('|')})(?![\\w'’-])`, 'i')]);
            const roll = gens[key];
            gens[key] = ctx => {
                const res = dropRes.filter(([mark]) => ctx.lineMarks?.has(mark)).map(([, re]) => re);
                let v = roll(ctx);
                for (let i = 0; res.length && i < 40 && res.some(re => re.test(String(v))); i++) v = roll(ctx);
                return v;
            };
        }
        if (def.itemMarks !== undefined) {
            // Marks that one item puts on its row when it rolls, for a later roll's "drop" to read:
            // "itemMarks": {"formal": ["formal"]} on a speech register lets the same row's manner
            // drop "nicknaming". Set from the roll as it stands, after any drop of its own.
            if (!['list', 'choose'].includes(def.type)) fail(path, 'itemMarks needs a list or choose generator');
            if (!def.itemMarks || typeof def.itemMarks !== 'object' || Array.isArray(def.itemMarks) ||
                Object.values(def.itemMarks).some(v => !Array.isArray(v) || !v.length || v.some(x => typeof x !== 'string' || !x))) {
                fail(path, 'itemMarks must be like {"item": ["mark", ...]}');
            }
            const own = new Set(entriesOf(def.items, path).map(([v]) => v));
            for (const item of Object.keys(def.itemMarks)) if (!own.has(item)) fail(path, `itemMarks names "${item}", which is not an item`);
            const markRes = Object.entries(def.itemMarks).map(([item, marks]) =>
                [new RegExp(`(?<![\\w'’-])${escapeRe(item)}(?![\\w'’-])`, 'i'), marks]);
            const roll = gens[key];
            gens[key] = ctx => {
                const v = roll(ctx);
                for (const [re, marks] of markRes) if (re.test(String(v))) marks.forEach(m => ctx.lineMarks.add(m));
                return v;
            };
        }
        if (def.once === 'line') {
            // Rolled once per row: every reference in the same row gets the same value.
            const roll = gens[key];
            gens[key] = ctx => ctx.memo(key, () => roll(ctx));
        }
    }

    // A generator that ends up rolling itself would never finish.
    const visiting = new Set(), done = new Set();
    const visit = k => {
        if (done.has(k)) return;
        if (visiting.has(k)) fail(`generators.${k}`, 'refers back to itself');
        visiting.add(k);
        for (const r of refs.get(k) || []) visit(r);
        visiting.delete(k);
        done.add(k);
    };
    Object.keys(defs).forEach(visit);

    const requests = cast.requests ? compileRequests(cast.requests, defs, noteRefs) : null;
    cast.layout.forEach((item, n) => {
        const path = `layout[${n}]`;
        if (typeof item === 'string') return noteRefs(path, item);
        if (item && item.requests === true) {
            if (!requests) fail(path, 'a requests entry needs a "requests" section in the cast');
            return;
        }
        if (!item || typeof item !== 'object' || typeof item.item !== 'string') fail(path, 'must be text or a repeat block');
        if (!Number.isInteger(item.repeat) || item.repeat < 1) fail(path, 'repeat must be a whole number');
        noteRefs(path, item.item);
        noteRefs(path, item.prefix || '');
        noteRefs(path, item.suffix || '');
    });

    // Opt-in adaptive dice layouts. Unconfigured casts and previews retain their full layout.
    let adaptiveOpen = null;
    if (cast.adaptiveDice?.version === 1) {
        const cfg = cast.adaptiveDice;
        if (!Array.isArray(cfg.openLayout) || !cfg.openLayout.length) fail('adaptiveDice.openLayout', 'must contain layout indices');
        if (new Set(cfg.openLayout).size !== cfg.openLayout.length) fail('adaptiveDice.openLayout', 'indices must be unique');
        adaptiveOpen = cfg.openLayout.map(i => {
            if (!Number.isInteger(i) || i < 0 || i >= cast.layout.length) fail('adaptiveDice.openLayout', 'invalid layout index');
            const item = cast.layout[i];
            const n = cfg.openRepeats?.[i];
            if (n === undefined) return item;
            if (!item || typeof item !== 'object' || !Number.isInteger(item.repeat) || !Number.isInteger(n) || n < 1 || n > item.repeat) fail('adaptiveDice.openRepeats', 'invalid repeat override');
            return { ...item, repeat: n };
        });
        if (requests && !adaptiveOpen.some(item => item?.requests === true)) fail('adaptiveDice.openLayout', 'must preserve requested rows');
    }

    // A cast may explicitly opt into a request-only layout. This applies even
    // when a request arrives in a previously quiet scene or during full preview
    // mode with a supplied message. Empty-message previews still use full layout.
    let requestedOnly = null;
    if (cast.adaptiveDice?.requestedLayout !== undefined) {
        const indices = cast.adaptiveDice.requestedLayout;
        if (!requests || !Array.isArray(indices) || !indices.length ||
            new Set(indices).size !== indices.length ||
            indices.some(i => !Number.isInteger(i) || i < 0 || i >= cast.layout.length))
            fail('adaptiveDice.requestedLayout', 'must contain unique valid layout indices and a request generator');
        requestedOnly = indices.map(i => cast.layout[i]);
        if (requestedOnly.filter(item => item?.requests === true).length !== 1 ||
            requestedOnly.some(item => typeof item !== 'string' && item?.requests !== true))
            fail('adaptiveDice.requestedLayout', 'must contain one requests block and optional text headings only');
    }

    const rankUpCfg = cast.rowResolution?.rankUp;
    const rankUpRe = rankUpCfg?.trigger ? new RegExp(rankUpCfg.trigger, 'i') : null;
    // rankUp.draws: for each hellhound type or cosmic cat subtype, the pools a rank-up draws new
    // looks, powers and battle powers from. Each part names [grounded generator, full generator];
    // a rank-up prints the full pool in a shuffled order, marking what only opens from Strong up.
    const rankUpDraws = (rankUpCfg?.draws || []).map((d, n) => {
        const path = `rowResolution.rankUp.draws[${n}]`;
        if (!d || typeof d.label !== 'string' || typeof d.match !== 'string') fail(path, 'needs a label and a match');
        let re;
        try { re = new RegExp(d.match, 'i'); } catch { fail(path, 'match is not a valid regular expression'); }
        const parts = Object.entries(d.parts || {}).map(([name, pair]) => {
            if (!Array.isArray(pair) || pair.length !== 2 || !pair.every(k => defs[k] && ['choose', 'list'].includes(defs[k].type)))
                fail(path, `parts.${name} must name a grounded and a full choose or list generator`);
            const itemsOf = k => Array.isArray(defs[k].items) ? defs[k].items : Object.keys(defs[k].items);
            return { name, low: new Set(itemsOf(pair[0])), full: itemsOf(pair[1]), suffix: defs[pair[1]].suffix || {} };
        });
        if (!parts.length) fail(path, 'needs at least one part');
        return { label: d.label, re, parts, maximum: typeof d.maximum === 'string' ? d.maximum : '' };
    });

    // The state one render works in: what has been used, what this line has rolled once, and
    // (for size bounds) the form and size this line's body came out at.
    function newContext(rng, given) {
        const renderUsed = new Map();
        const renderDealt = new Map();
        let lineUsed = new Map();
        let lineMemo = new Map();
        const bucket = (map, key) => {
            if (!map.has(key)) map.set(key, new Set());
            return map.get(key);
        };
        let depth = 0;
        const ctx = {
            rng,
            person: null,
            lineForm: null,
            lineSpecies: null,
            lineDims: null,
            lineTier: null,
            // what this row has rolled that changes how its body measures ("marks" on a generator)
            lineMarks: new Set(),
            // what this row has rolled of anything that spreads: its word -> items
            lineSpread: new Map(),
            // how many rows of the block have each item: { item -> rows } for one word
            dealt(word) {
                if (!renderDealt.has(word)) renderDealt.set(word, new Map());
                return renderDealt.get(word);
            },
            deal(word, items, by = 1) {
                const rows = ctx.dealt(word);
                for (const v of new Set(items)) rows.set(v, (rows.get(v) || 0) + by);
            },
            used: (scope, key) => bucket(scope === 'render' ? renderUsed : lineUsed, key),
            memo(key, roll) {
                if (!lineMemo.has(key)) lineMemo.set(key, roll());
                return lineMemo.get(key);
            },
            fill(tpl, locals = {}) {
                if (++depth > MAX_DEPTH) throw new Error('Templates nest too deeply');
                try {
                    return String(tpl).replace(PLACEHOLDER, (whole, k) => {
                        if (k in locals) return String(locals[k]);
                        if (k in given) return String(given[k]);
                        if (gens[k]) return gens[k](ctx);
                        return whole;
                    });
                } finally {
                    depth--;
                }
            },
            newItem() {
                lineUsed = new Map();
                ctx.newLine();
            },
            newLine() {
                lineMemo = new Map();
                ctx.lineForm = null;
                ctx.lineSpecies = null;
                ctx.lineDims = null;
                ctx.lineMarks = new Set();
                ctx.lineSpread = new Map();
            },
        };
        return ctx;
    }

    // requested: the people the AI read the message as asking for ({who, text} each). Given, it
    // replaces reading the message by its words, and an empty list means nobody was asked for.
    function render(rng = cryptoRandom, vars = {}, { message = '', encounterPool = 'full', requested = null, context = '' } = {}) {
        const asked = !requests ? [] : Array.isArray(requested) ? requests.readEach(requested, vars.player)
            : message ? requests.read(message, vars.player) : [];
        const wantRankUp = Boolean(rankUpRe && message && rankUpRe.test(message));
        // Requests take their opt-in layout; older casts retain the full layout.
        // Quiet scenes without requests or rank-ups need no dice. Open scenes retain a small incidental pool.
        if (adaptiveOpen && encounterPool === 'quiet' && !asked.length && !wantRankUp) return '';
        const layout = requestedOnly && asked.length
            ? requestedOnly
            : adaptiveOpen && encounterPool === 'quiet' && !asked.length && wantRankUp
                ? []
                : adaptiveOpen && encounterPool === 'open' && !asked.length
                    ? adaptiveOpen
                    : cast.layout;
        const given = { player: 'the player', ...vars };
        const ctx = newContext(rng, given);
        const out = [];
        for (const item of layout) {
            ctx.newItem();
            if (typeof item === 'string') {
                out.push(ctx.fill(item));
                continue;
            }
            if (item.requests === true) {
                if (!asked.length) continue;
                out.push(ctx.fill(requests.heading));
                // What the player names for one man is kept for him until his own row is rolled, so nobody rolled
                // ahead of him comes up with it: { word -> items } for each person.
                const named = asked.map(person => {
                    const own = new Map();
                    for (const [k, asks] of Object.entries(person.add || {})) {
                        const word = resolved[k]?.spread;
                        if (word) own.set(word, new Set([...(own.get(word) || []), ...asks.map(v => v?.anyOf?.length === 1 ? v.anyOf[0] : v).filter(v => typeof v === 'string')]));
                    }
                    for (const [word, items] of own) ctx.deal(word, items);
                    return own;
                });
                asked.forEach((person, n) => {
                    ctx.newItem();
                    for (const [word, items] of named[n]) ctx.deal(word, items, -1);
                    let tier = person.tier || requests.tierFromRoll(ctx);
                    ctx.person = person;
                    ctx.lineTier = tier;
                    try {
                        const who = (person.who || 'the person the message describes').replace(/\s+/g, ' ').trim();
                        const rollOnce = t => {
                            ctx.newLine();
                            ctx.lineTier = t;
                            return resolveCharacterFields(ctx.fill(requests.rows[t], { i: n + 1, ordinal: ordinal(n + 1), who }), person, t, cast.rowResolution, rng);
                        };
                        // A row with something the player ruled out for him is rolled again.
                        const roll = t => {
                            let row = rollOnce(t);
                            for (let k = 0; person.passes && !person.passes(row) && k < 300; k++) row = rollOnce(t);
                            return row;
                        };
                        // a size asked for with no role asked for: a role whose people can't be that size isn't his
                        const b = person.bounds;
                        const meets = () => !b || !ctx.lineDims || ((b.wMin == null || ctx.lineDims.weight >= b.wMin * 0.97) && (b.wMax == null || ctx.lineDims.weight <= b.wMax * 1.03)
                            && (b.hMin == null || ctx.lineDims.height >= b.hMin - 1 / 12) && (b.hMax == null || ctx.lineDims.height <= b.hMax + 1 / 12));
                        let row;
                        try {
                            row = roll(tier);
                        } catch (err) {
                            // what only the run-on reading added gives way before the row does
                            if (!(err instanceof RequestMismatchError) || !person.loose) throw err;
                            for (const [k, v] of Object.entries(person.loose)) {
                                person.contains[k] = (person.contains[k] || []).filter(x => !v.includes(x));
                                if (!person.contains[k].length) delete person.contains[k];
                            }
                            person.loose = null;
                            row = roll(tier);
                        }
                        let rolled = ctx.lineSpread;
                        if (!person.tier && !meets()) {
                            for (const other of Object.keys(requests.rows).filter(t => t !== tier)) {
                                const again = roll(other);
                                if (meets()) { row = again; tier = other; rolled = ctx.lineSpread; break; }
                            }
                        }
                        for (const [word, items] of rolled) ctx.deal(word, items);
                        out.push(row);
                    } catch (err) {
                        if (!(err instanceof RequestMismatchError)) throw err;
                        out.push(`${requests.label} ${n + 1} (${tier}): [MISMATCH - ${err.message} No row for this person this reply: nothing about him is rolled, so he has no name, numbers or card until a later reply's dice.]`);
                    } finally {
                        ctx.person = null;
                        ctx.lineTier = null;
                    }
                });
                // What the player gave to "one of them" went to whoever the dice picked (read.js dealShares).
                const picked = new Map();
                (Array.isArray(requested) ? requested : []).slice(0, asked.length).forEach((p, n) => {
                    for (const text of p?.picked || []) picked.set(text, [...(picked.get(text) || []), `${requests.label} ${n + 1}`]);
                });
                for (const [text, who] of picked) out.push(`The dice picked ${who.join(' and ')} for what the player left open to any of them: ${text}.`);
                continue;
            }
            const parts = [];
            // With scene sizes on, ordinary rows carry their size alone: whoever steps out of them gets his
            // comparisons from the scene's size lines once he is in the scene.
            ctx.noFits = Boolean(cast.sceneSizes);
            try {
                for (let i = 1; i <= item.repeat; i++) {
                    ctx.newLine();
                    const line = ctx.fill(item.item, { i, ordinal: ordinal(i) });
                    for (const [word, items] of ctx.lineSpread) ctx.deal(word, items);
                    parts.push(resolveCharacterFields(line, null, null, cast.rowResolution, rng));
                }
            } finally { ctx.noFits = false; }
            out.push(ctx.fill(item.prefix || '') + parts.join(item.join ?? '\n') + ctx.fill(item.suffix || ''));
        }
        if (wantRankUp) {
            const tiers = rankUpCfg.tiers || ['Moderate', 'Strong', 'Extreme', 'Maximum'];
            const tierRolls = tiers.map(t => {
                const imp = gens['superImpact' + t] ? gens['superImpact' + t](ctx) : '';
                const disp = gens['breedDisplace' + t] ? gens['breedDisplace' + t](ctx) : '';
                return `${t}: impact ${imp}, displacement ${disp}`;
            });
            const shuffle = list => {
                const pool = [...list];
                const res = [];
                while (pool.length) res.push(pool.splice(Math.floor(rng() * pool.length), 1)[0]);
                return res;
            };
            const traitOrders = Object.entries(cast.rowResolution?.supernaturalTraits || {})
                .map(([k, list]) => `${k}: ${shuffle(list).join(', ')}`)
                .join(' | ');
            if (!out.length) out.push('[DICE FOR THIS REPLY]');
            out.push(rankUpCfg.heading ||
                '[RANK-UP RECALCULATION ROLLS — use ONLY when an established character advances to a higher power tier in this reply; ignore for new characters whose row already resolved their tier. Strictly monotonic: keep max(old, rolled) for both impact (1/6–6/6) and displacement (unchanged < partial < heavy < total). Keep all existing alignment keywords and add only newly gained ones by taking the first unowned keyword(s) in order from the shuffled pool below.]',
            );
            out.push('New-tier rolls: ' + tierRolls.join(' | '));
            if (traitOrders) out.push('Shuffled alignment keyword draw order: ' + traitOrders);
            // Draw orders for the types the message names, else for those in the recent chat.
            const named = rankUpDraws.filter(d => d.re.test(message));
            const drawFor = named.length ? named : rankUpDraws.filter(d => context && d.re.test(context));
            for (const d of drawFor) {
                ctx.newItem();
                const parts = d.parts.map(p => p.name + ': ' + shuffle(p.full).map(item =>
                    item + (p.suffix[item] ? ctx.fill(p.suffix[item]) : '') + (p.low.has(item) ? '' : ' (Strong+)')).join('; '));
                out.push(`Rank-up draw order, ${d.label} — ${parts.join(' | ')}` + (d.maximum ? ` | At Maximum: ${d.maximum}` : ''));
            }
        }
        return out.join('\n').split('\n').map(line => augmentStandingRow(line, cast.geometry)).join('\n');
    }

    return {
        id: cast.id,
        name: cast.name || cast.id,
        description: cast.description || '',
        macro: `castdice-${cast.id}`,
        render,
        read: (message, player) => (requests ? requests.read(message, player) : []),
        readEach: (list, player) => (requests ? requests.readEach(list, player) : []),
        takesRequests: Boolean(requests),
        kinks: requests?.kinks || [],
        tagsFor: label => requests?.tagsFor(label) ?? null,
        groupsOf: kind => requests?.groupsOf(kind) ?? [],
        speciesTraits: cast.rowResolution?.speciesTraits || {},
        sceneSizes: Boolean(cast.sceneSizes),
        scale: cast.scale && typeof cast.scale === 'object' ? cast.scale : null,
        requestLabel: requests ? requests.label : 'Requested',
        readDetails: typeof cast.requests?.readDetails === 'string' ? cast.requests.readDetails : '',
    };
}
