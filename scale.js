// Everyone in the scene against everyone else, and against the place around them (cast option scale.everyone).
// Worked out each reply from each body's own numbers: whose eyes come where on whom, standing and seated, how many
// times as wide and as heavy each is as the next, how far a step takes him, how much of a couch he takes up and how
// he stands in a crowd. The player is one of the people, measured the same way as the rest. What each man's parts take
// of the other men comes from the cast's own body shapes and ladders; what they do to the player is the Scale table's.
// What a man's own body hides from him and how far his smell reaches are worked out here too (1.42.0).
import { LADDERS, rung } from './generator.js';

const FT = String.raw`(?:(\d+)\s*ft(?:\s*(\d+)\s*in)?|(\d+)\s*in)\b\s*`;
const measure = (text, after) => { const m = text.match(new RegExp(FT + after, 'i')); return m ? +(m[1] || 0) * 12 + +(m[2] || m[3] || 0) : null; };
const feet = n => { const i = Math.round(n), f = Math.floor(i / 12), r = i % 12; return f ? `${f} ft${r ? ` ${r} in` : ''}` : `${r} in`; };

/** A body line's numbers, in pounds and inches: { form, lb, h, w, l } (h is a feral's shoulder height), or null. */
export function bodySize(line) {
    const t = String(line ?? '').replace(/;?\s*Scale:.*$/i, '');
    const form = t.match(/\b(anthro|feral)\b/i)?.[1].toLowerCase();
    const lb = +(t.match(/([\d,]*\d)\s*lb\b/)?.[1] ?? '').replace(/,/g, '');
    const h = measure(t, 'tall') ?? measure(t, 'at the shoulder');
    if (!form || !lb || !h) return null;
    const feral = form === 'feral';
    // Without a width: an anthro here runs about 55 in³ to the pound in height times width squared.
    return { form, lb, h, w: measure(t, 'wide') ?? (feral ? h : Math.sqrt(55 * lb / h)), l: feral ? measure(t, 'long') ?? h * 1.667 : h };
}

// The parts of a body by height, as shares of his own ("~" is whose they are). An anthro's seated ones are measured
// up from the seat, on top of his own butt and thighs, which fat makes a sixth of his width thick; a feral's are
// for him lying on it with his head up.
const PARTS = {
    anthro: {
        up: [[1, 'the top of ~ head'], [0.965, '~ forehead'], [0.93, '~ eyes'], [0.9, '~ mouth'], [0.87, '~ chin'], [0.82, '~ shoulders'], [0.77, '~ upper chest'], [0.72, '~ chest'], [0.66, '~ lower chest'], [0.6, '~ navel'], [0.53, '~ lower belly'], [0.46, 'the bottom of ~ belly'], [0.38, '~ thighs'], [0.28, '~ knees'], [0.15, '~ shins']],
        down: [[0.52, 'the top of ~ head'], [0.49, '~ forehead'], [0.455, '~ eyes'], [0.425, '~ mouth'], [0.4, '~ chin'], [0.345, '~ shoulders'], [0.3, '~ upper chest'], [0.255, '~ chest'], [0.2, '~ lower chest'], [0.13, '~ belly'], [0.03, '~ lap']],
    },
    feral: {
        up: [[1.1, '~ eyes'], [1, '~ back'], [0.88, '~ shoulders'], [0.75, '~ chest'], [0.5, '~ elbows'], [0.42, 'the underside of ~ belly'], [0.25, '~ wrists'], [0.1, '~ paws']],
        down: [[0.75, 'the top of ~ head'], [0.65, '~ eyes'], [0.55, '~ back'], [0.3, '~ side'], [0.08, '~ paws']],
        behind: [[1, 'rump'], [0.93, 'tail root'], [0.76, 'asshole'], [0.6, 'the top of his balls'], [0.47, 'balls'], [0.35, 'hocks'], [0.15, 'below the hocks']],
    },
};
const EYES = { anthro: { up: 0.93, down: 0.455 }, feral: { up: 1.1, down: 0.65 } };
const HANDS = 0.43, STEP = 0.415, PAD = 1 / 6;
// A feral looking back over himself: his eyes stand a tenth of his height above his back, and this share of his length ahead of his rump.
const LOOK_BACK = 0.94;

const floorOf = (p, pose, seat) => pose === 'down' ? seat + (p.form === 'anthro' ? p.w * PAD : 0) : 0;
const eyesAt = (p, pose, seat) => floorOf(p, pose, seat) + EYES[p.form][pose] * p.h;
const nearest = (marks, share) => marks.reduce((a, b) => Math.abs(b[0] - share) < Math.abs(a[0] - share) ? b : a)[1];

/** What on a body is level with a height off the floor: "~ chest", "over ~ head". */
function level(y, p, pose, seat) {
    const marks = PARTS[p.form][pose], up = y - floorOf(p, pose, seat);
    if (up > marks[0][0] * p.h + 2) return 'over ~ head';
    const part = nearest(marks, up / p.h);
    return p.form === 'feral' && pose === 'up' && up <= p.h ? `${part} in front, ${nearest(PARTS.feral.behind, up / p.h)} behind` : part;
}

const SHARES = [[1, 'all'], [0.9, 'nine tenths'], [0.8, 'four fifths'], [0.75, 'three quarters'], [0.667, 'two thirds'], [0.6, 'three fifths'], [0.5, 'half'], [0.4, 'two fifths'], [0.333, 'a third'], [0.25, 'a quarter'], [0.2, 'a fifth'], [0.167, 'a sixth'], [0.125, 'an eighth'], [0.1, 'a tenth'], [0.067, 'a fifteenth'], [0.05, 'a twentieth']];
const share = x => x > 1.03 ? 'more than all' : nearest(SHARES, x);
const times = x => `${x >= 9.95 ? Math.round(x).toLocaleString('en-US') : x.toFixed(1)}×`;
const list = a => a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a.at(-1)}`;
/** [[name, "~ chest"], ...] as "Ray's and Jonah's chest, Hadi's chin", each part once. */
function named(pairs) {
    const by = new Map();
    for (const [name, part] of pairs) by.set(part, [...(by.get(part) ?? []), `${name}'s`]);
    return [...by].map(([part, whose]) => part.replace('~', list(whose))).join('; ');
}

/** The parts the cast's scale.everyone.parts asks for, { anthro: { shape, use: [names] }, feral: ... }, read from those shapes. */
export function partsOf(cast) {
    const ladders = { ...LADDERS, ...(cast.ladders || {}) };
    const read = ({ shape, use }) => use.map(name => {
        const f = cast.generators?.[shape]?.fits?.parts?.find(p => p.part === name);
        if (!f) return null;
        const of = Object.entries(f.size || f.depth || {});
        return { name, plural: !!f.plural, scale: f.scale || {}, ladder: ladders[f.ladder || f.takes], size: p => of.reduce((n, [k, x]) => n + x * p[{ height: 'h', width: 'w', length: 'l' }[k]], 0) };
    }).filter(Boolean);
    return Object.fromEntries(Object.entries(cast.scale?.everyone?.parts || {}).map(([form, x]) => [form, read(x)]));
}

const VERBS = [['takes', 'take'], ['covers', 'cover'], ['swallows', 'swallow']];
/** What one man's parts take of another: "crack takes his head; fupa and armpits take his face". */
function takes(a, b, parts) {
    const by = new Map();
    for (const p of parts) {
        const by1 = Object.entries(p.scale).reduce((n, [mark, x]) => a.marks?.includes(mark) ? n * x : n, 1);
        const words = rung(p.ladder, by1 * p.size(a) / b.l).replace(/,.*$/, '');
        by.set(words, [...(by.get(words) ?? []), p]);
    }
    return [...by].map(([words, ps]) => `${list(ps.map(p => p.name))} ${ps.length > 1 || ps[0].plural ? VERBS.reduce((w, [one, many]) => w.replace(new RegExp(`^${one}\\b`), many), words) : words}`).join('; ');
}

/**
 * What a standing man's own body hides from him. An anthro's belly is out ahead of his eyes, cfg.jut of his width at
 * cfg.at of his height, and covers the floor as far as his line of sight over the front of it lands. A feral sees over
 * his own rump, which hides whoever is shorter than his back for as far as that line takes to come down to him.
 */
function hides(p, all, cfg) {
    const span = n => `${Math.max(1, Math.round(n / 12))} ft`;
    if (p.form === 'anthro') return `${p.name}, the floor for ${span(cfg.jut * p.w * EYES.anthro.up / (EYES.anthro.up - cfg.at))} in front of him`;
    const low = all.filter(q => q !== p && PARTS[q.form].up[0][0] * q.h < p.h);
    const behind = low.map(q => `${q.name} for ${span((p.h - PARTS[q.form].up[0][0] * q.h) * LOOK_BACK * p.l / ((EYES.feral.up - 1) * p.h))}`);
    return `${p.name}, all that is under him${behind.length ? `, and behind his rump ${list(behind)}` : ''}`;
}

/**
 * How near someone shorter can come with a taller man still seeing his whole face, both on their feet, as inches in
 * front of the belly: an anthro looks down over the front of it, to the shorter one's chin. Worked out for the
 * shortest one here, since whoever is taller is in view from nearer. Null for a man nobody's face is below.
 */
function facing(p, all, cfg) {
    const chin = q => (q.form === 'anthro' ? 0.87 : 1) * q.h, mouth = (p.form === 'anthro' ? 0.9 : 1) * p.h;
    const q = all.filter(x => x !== p && chin(x) < mouth).sort((a, b) => chin(a) - chin(b))[0];
    if (!q) return null;
    if (p.form !== 'anthro') return { p, q, gap: 0 };
    const jut = cfg.jut * p.w, eyes = EYES.anthro.up * p.h;
    return { p, q, gap: Math.max(0, jut * (eyes - chin(q)) / (eyes - cfg.at * p.h) - jut) };
}
const near = n => n < 3 ? 'at any distance' : `from ${feet(n)} off his belly and farther`;

/** How far a man's own smell reaches, strong and then faint: it grows with the size of him, the cube root of his weight. */
function smells(p, cfg) {
    const by = Math.cbrt(p.lb / cfg.lb) * (p.marks || []).reduce((n, m) => n * (cfg.marks?.[m] ?? 1), 1);
    return `${p.name} ${Math.max(1, Math.round(cfg.strong * by / 12))} and ${Math.max(2, Math.round(cfg.faint * by / 12))} ft`;
}

/**
 * The block for these people, [{ name, form, lb, h, w, l, marks, player }], the player among them. cfg is the cast's
 * scale.everyone, sizes in inches: { seat, place: [{ name, along | up }], things, crowd: [{ name, form, from, to }],
 * sight: { jut, at }, smell: { lb, strong, faint, marks } };
 * parts is what partsOf read.
 */
export function everyoneScale(people, cfg = {}, parts = {}) {
    if (!people.length) return '';
    const seat = cfg.seat ?? 18;
    const first = n => n.split(/\s+/)[0];
    const all = people.map(p => ({ ...p, name: people.filter(q => first(q.name).toLowerCase() === first(p.name).toLowerCase()).length > 1 ? p.name : first(p.name) }));
    const tall = [...all].sort((a, b) => eyesAt(b, 'up') - eyesAt(a, 'up')), heavy = [...all].sort((a, b) => b.lb - a.lb);
    const each = f => tall.map(p => `${p.name} ${f(p)}`).join(', ');
    const out = ['[SCALE: everyone here against everyone else and the place, worked out from their measurements]'];
    if (all.length > 1) {
        out.push(`Where the shorter one's eyes come on the taller one${all.some(p => p.form === 'feral') ? ' (seated, for a feral, is lying on the couch with his head up)' : ''}:`);
        tall.forEach((v, i) => {
            if (!i) return;
            const up = tall.slice(0, i).reverse();
            const at = (mine, theirs) => named(up.map(t => [t.name, level(eyesAt(v, mine, seat), t, theirs, seat)]));
            const hands = v.form === 'anthro' ? up.filter(t => t.form === 'anthro' && v.h / t.h <= 0.85) : [];
            const where = new Map();
            for (const t of hands) { const part = level(HANDS * t.h, v, 'up').replace('~', 'his'); where.set(part, [...(where.get(part) ?? []), `${t.name}'s`]); }
            out.push(`${v.name}'s eyes. Both standing: ${at('up', 'up')}. Both seated: ${at('down', 'down')}. ${v.name} standing, the other seated: ${at('up', 'down')}. ${v.name} seated, the other standing: ${at('down', 'up')}.`
                + [...where].map(([part, whose]) => ` ${list(whose)} hanging hands come to ${part}.`).join(''));
        });
        out.push('How much wider and heavier each one is than whoever is lighter:');
        heavy.slice(0, -1).forEach((p, i) => out.push(`${p.name}: ${heavy.slice(i + 1).map((q, n) => `${times(p.w / q.w)} ${n ? 'and' : 'as wide and'} ${times(p.lb / q.lb)} ${n ? 'as' : 'as heavy as'} ${q.name}`).join('; ')}.`));
    }
    const men = heavy.filter(p => !p.player && parts[p.form]?.length);
    if (men.length > 1) {
        out.push("What each one's parts take of the others:");
        for (const a of men) {
            const on = new Map();
            for (const b of men) if (b !== a) { const t = takes(a, b, parts[a.form]); on.set(t, [...(on.get(t) ?? []), b.name]); }
            out.push(`${a.name}. ${[...on].map(([t, who]) => `On ${list(who)}: ${t}.`).join(' ')}`);
        }
    }
    const bodies = tall.filter(p => !p.player);
    if (cfg.sight && bodies.length) out.push(`What his own body hides from each, standing: ${bodies.map(p => hides(p, all, cfg.sight)).join('; ')}.`);
    if (cfg.sight) {
        const by = new Map();
        for (const f of bodies.map(p => facing(p, all, cfg.sight)).filter(Boolean)) {
            const key = `${f.q.name}'s whole face ${near(f.gap)}`;
            by.set(key, [...(by.get(key) ?? []), f.p.name]);
        }
        if (by.size) out.push(`Eye to eye with both on their feet, the taller one looking down and the shorter one up: ${[...by].map(([what, who]) => `${list(who)} ${who.length > 1 ? 'see' : 'sees'} ${what}`).join('; ')}.`);
    }
    if (cfg.smell && bodies.length) out.push(`How far each one's own smell reaches, strong within the first distance and gone past the second: ${bodies.map(p => smells(p, cfg.smell)).join(', ')}.`);
    out.push(`One step covers: ${each(p => feet(STEP * p.h))}.`);
    for (const t of cfg.place || []) {
        if (t.along) out.push(`How much of ${t.name} each takes up: ${tall.map(p => `${p.name} ${p.form === 'feral' ? '' : `${share(p.w / t.along)} sitting, `}${share(p.l / t.along)} lying`).join('; ')}.`);
        else if (t.up) out.push(`Where ${t.name} comes to on each, standing: ${named(tall.map(p => [p.name, level(t.up, p, 'up').replace(/ in front, .*$/, '')]))}.`);
    }
    if (cfg.things) out.push(`Other things here keep one size: ${cfg.things}.`);
    if (cfg.crowd?.length) {
        out.push('Where their eyes come on other people on campus, both standing, from the shortest of those to the tallest:');
        const on = (p, c, h) => level(eyesAt(p, 'up'), { form: c.form, h, w: 0 }, 'up').replace('of ~', 'of the').replace('~ ', '').replace(/ in front, .*$/, '');
        for (const c of cfg.crowd) out.push(`${c.name}: ${each(p => { const a = on(p, c, c.from), b = on(p, c, c.to); return a === b ? a : `${a} to ${b}`; })}.`);
    }
    return out.join('\n');
}
