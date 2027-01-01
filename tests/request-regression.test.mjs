// Neutral regression checks for the request parser and character resolver.
// Run: node --test tests/request-regression.test.mjs
// Optional: CAST_FILE=/path/to/export.json node --test tests/request-regression.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compileCast, seededRandom } from '../generator.js';
import { standingRecord, alignment, augmentStandingRow, liveRecord, geometryContext, generationHistory, resolveProfileName } from '../geometry.js';

const list = items => ({type:'list',items});
const range = (from,to) => ({type:'range',from,to});
const species = items => ({type:'species',items});
const keys = def => Array.isArray(def.items) ? def.items : Object.keys(def.items);
const forms = {anthro:1,feral:1};
const standingRows = [
    ['freshman',21,32], ['sophomore',22,33], ['junior',23,34], ['senior',24,35],
    ["1st-year master's student",25,36], ["1st-year doctoral student",26,37],
];
const ages = rows => rows.flatMap(([name,lo,hi]) => Array.from({length:hi-lo+1},(_,i)=>name+', age '+(lo+i)));
const row = (tier, branch) => 'Requested {i} ('+tier+'): Name: {name} | Default: {'+branch+'} | '+(tier==='student' ?
    "Standing & Age: {standingAge} | Roommate Standing & Age: {roommateStandingAge} | Freshman Age: {freshmanAge} | Undergrad Field: {undergradField} | Master's Field: {mastersField} | Doctoral Field: {doctoralField}" :
    'Rank & Age: {facultyStandingAge} | Faculty Age: {facultyAge} | Field: {facultyField}')+
    ' | Breed nature: {breedNature} | Voice: {voice} | Confidence: {confidence}';
const allSpecies = {'rottweiler':forms,'Leonberger':forms,'red wolf':forms,'arctic wolf':forms,'red fox':forms,'fennec fox':forms,'Siberian tiger':forms,'spotted hyena':forms,'Lucario':{anthro:1},'Renamon':{anthro:1},'Arcanine':{feral:1},'Kyubimon':{feral:1},'wingless felkin':{feral:1},'fluffy Western dragon':forms,'sergal':forms};
const groups = {
    canine:['rottweiler','Leonberger','red wolf','arctic wolf'], dog:['rottweiler','Leonberger'], wolf:['red wolf','arctic wolf'],
    fox:['red fox','fennec fox'], feline:['Siberian tiger'], hyena:['spotted hyena'],
    pokemon:['Lucario','Arcanine'], digimon:['Renamon','Kyubimon'], felkin:['wingless felkin'], dragon:['fluffy Western dragon'],
    'magical beast':['Lucario','Arcanine','Renamon','Kyubimon','wingless felkin','fluffy Western dragon','sergal'],
};
function fixture() {
    const generators = {species:species(allSpecies),
        name:list(['Example Person']), standingAge:list(ages(standingRows)), roommateStandingAge:list(ages(standingRows.slice(0,2))),
        facultyStandingAge:list(ages([['lecturer',35,55],['full professor (tenured)',43,55]])),
        freshmanAge:range(21,32), facultyAge:range(35,55),
        undergradField:list(['Political Science','Economics']), mastersField:list(['History']), doctoralField:list(['Physics']), facultyField:list(['Biology']),
        breedNature:list(['strong','moderate','faint','one strong trait','against type']),
        voicePitch:list({'deep-voiced':30,'low-pitched':25,'baritone':25,'mid-pitched':20}),
        voiceTexture:list({'clear-voiced':20,'smooth-voiced':20,resonant:15,rich:10,velvety:10,gravelly:10,warm:10,bright:5}),
        voice:{...list(['{voicePitch}, {voiceTexture}']),template:true},
        confidence:list(['moderate','solid','high'])};
    for (const form of ['anthro','feral']) {
        generators['species'+form] = species(Object.fromEntries(Object.entries(allSpecies).filter(([,f])=>f[form]).map(([sp,f])=>[sp,{[form]:f[form]}])));
    }
    for(const tier of ['Student','Faculty']) generators['rowForm'+tier] = {...list(['{speciesanthro}','{speciesferal}']),template:true};
    const categories = {};
    Object.entries(groups).forEach(([word,names],i)=>{const k='group'+i;generators[k]=list(names);categories[word]=[k]});
    categories['magical creature']=categories['magical beast'];
    const requests = {species:'species', maxPeople:6, categories, groupClauses:true, strictRowForms:['rowFormStudent','rowFormFaculty'],
        forms:{anthro:['anthro','anthros','anthropomorphic'],feral:['feral','ferals']},
        tiers:{student:['student','students','roommate','roommates'],faculty:['professor','professors','lecturer','lecturers']},
        people:['character','characters','someone','stranger','strangers'],
        ageBounds:{listGenerators:['standingAge','roommateStandingAge','facultyStandingAge'],rangeGenerators:['freshmanAge','facultyAge']},
        fields:[{match:'\\bfreshm[ae]n\\b',tier:'student',contains:{standingAge:'freshman',roommateStandingAge:'freshman'}},{match:'\\blecturer\\b',tier:'faculty',contains:{facultyStandingAge:'lecturer'}},{match:'\\baged? (\\d{2})\\b',fix:{freshmanAge:'$1',facultyAge:'$1'},contains:{standingAge:'age $1',roommateStandingAge:'age $1',facultyStandingAge:'age $1'}}],
        rows:{student:row('student','rowFormStudent'),faculty:row('faculty','rowFormFaculty')},heading:'Requested candidates'};
    return {format:'cast-generator/1',id:'regression',name:'Neutral regression fixture',generators,requests,
        rowResolution:{version:1,academic:true,speciesTraits:Object.fromEntries(Object.keys(allSpecies).map(s=>[s,['observant','independent','sociable']]))},
        layout:['Dice',{requests:true},{repeat:4,item:'Student {i}: {rowFormStudent} | Voice: {voice}'},{repeat:3,item:'Faculty {i}: {rowFormFaculty} | Voice: {voice}'}],
        adaptiveDice:{version:1,openLayout:[0,1,2,3],openRepeats:{2:2,3:1}}};
}
const cast=fixture();
const compiled=compileCast(cast);
const seeds=Array.from({length:32},(_,i)=>'regression-'+i);
const requested = text => text.split('\n').filter(s=>/^(?:Requested|Newcomer) \d+ \(/.test(s));
const field=(line,key)=>line.split(' | ').find(s=>s.startsWith(key+': '))?.slice(key.length+2);
const roll=(c,message,seed='test',encounterPool='full')=>c.render(seededRandom(seed),{player:'Player'},{message,encounterPool});
function checkRow(line, allowed, form) {
    const got=field(line,'Default');
    assert.ok(got,'Missing Default field');
    const match=/^(anthro|feral) (.+)$/.exec(got);
    assert.ok(match,'Invalid species/form field');
    if(form) assert.equal(match[1],form);
    assert.ok(allowed.includes(match[2]),'Species outside the requested pool');
}
test('same seed produces identical output',()=>assert.equal(roll(compiled,'Two anthro wolves.'),roll(compiled,'Two anthro wolves.')));
test('group continuation applies count, standing, form and age to both people',()=>{
    const message='Inside, two of my roommates are already there; they got here before me. Two anthro canines; both freshman between ages 21 and 24. They do not know each other.';
    const p=compiled.read(message);
    assert.equal(p.length,2);
    for(const person of p){assert.deepEqual([...person.species.forms],['anthro']);assert.deepEqual(person.ageRange,[21,24]);assert.equal(person.tier,'student');assert.ok(person.contains.standingAge.includes('freshman'))}
    for(const seed of seeds){const rows=requested(roll(compiled,message,seed));assert.equal(rows.length,2);for(const r of rows){checkRow(r,groups.canine,'anthro');assert.equal(field(r,'Standing'),'freshman');assert.ok(Number(field(r,'Age'))>=21&&Number(field(r,'Age'))<=24);assert.ok(['Political Science','Economics'].includes(field(r,'Field')));assert.equal(field(r,'Freshman Age'),undefined);assert.equal(field(r,'Roommate Standing & Age'),undefined)}}
});
test('multiple distinct requests bind separately',()=>{
    for(const seed of seeds){const rows=requested(roll(compiled,'An anthro canine student and a feral magical beast student.',seed));assert.equal(rows.length,2);checkRow(rows[0],groups.canine,'anthro');checkRow(rows[1],groups['magical beast'],'feral')}
});
test('literal species and category × compatible form matrix',()=>{
    for(const [word,names] of [...Object.entries(groups),...Object.keys(allSpecies).map(n=>[n,[n]])]){
        for(const form of ['anthro','feral']){
            const eligible=names.filter(s=>allSpecies[s][form]);
            if(!eligible.length)continue;
            for(const seed of seeds){const rows=requested(roll(compiled,'One '+form+' '+word+' student.',seed));assert.equal(rows.length,1);checkRow(rows[0],eligible,form)}
        }
    }
});
test('impossible form is rejected locally',()=>{
    const output=roll(compiled,'An anthro Arcanine student.');
    const rows=requested(output);
    assert.equal(rows.length,1);
    assert.match(rows[0],/\[MISMATCH - No compatible/);
    assert.equal(output.split('\n').filter(s=>/^Student \d+:/.test(s)).length,4);
    assert.equal(output.split('\n').filter(s=>/^Faculty \d+:/.test(s)).length,3);
});
test('one impossible request preserves valid requests before and after it',()=>{
    for(const seed of seeds){
        const output=roll(compiled,'An anthro red wolf student. An anthro Arcanine student. A feral arctic wolf student.',seed);
        const rows=requested(output);
        assert.equal(rows.length,3);
        checkRow(rows[0],['red wolf'],'anthro');
        assert.match(rows[1],/\[MISMATCH - No compatible/);
        checkRow(rows[2],['arctic wolf'],'feral');
        assert.equal(output.split('\n').filter(s=>/^Student \d+:/.test(s)).length,4);
    }
});
test('size selectors intersect with species and form despite tiny branch weights',()=>{
    const cfg=fixture(),g=cfg.generators;
    for(const tier of ['Student','Faculty']){
        const k='rowForm'+tier;
        g[k].items=Object.fromEntries(g[k].items.map(v=>[v,2084]));
        for(const form of ['anthro','feral'])for(const size of ['Small','Large']){
            const key=tier.toLowerCase()+form+'Size'+size;
            g[key]=list([size.toLowerCase()]);
            g[k].items['{species'+form+'} | Size: {'+key+'}']=0.000002;
        }
    }
    for(const [word,size] of [['huge','sizelarge'],['tiny','sizesmall']]){
        cfg.requests.fields.push({match:'\\b'+word+'\\b',contains:{rowFormStudent:size,rowFormFaculty:size}});
    }
    const c=compileCast(cfg);
    for(const seed of seeds)for(const [form,sp] of [['anthro','rottweiler'],['feral','red wolf'],['anthro','Lucario'],['feral','Arcanine']])for(const role of ['student','lecturer'])for(const [word,size] of [['huge','large'],['tiny','small']]){
        const rows=requested(roll(c,'A '+word+' '+form+' '+sp+' '+role+'.',seed));
        assert.equal(rows.length,1);
        checkRow(rows[0],[sp],form);
        assert.equal(field(rows[0],'Size'),size);
    }
    for(const seed of seeds){
        for(const message of ['A huge tiny anthro wolf student.', 'A huge anthro wolf student beside a tiny table.']){
            const rows=requested(roll(c,message,seed));
            assert.equal(rows.length,1);
            checkRow(rows[0],groups.wolf,'anthro');
            assert.equal(field(rows[0],'Size'),undefined);
        }
        const invalid=requested(roll(c,'A huge tiny anthro Arcanine student.',seed));
        assert.equal(invalid.length,1);
        assert.match(invalid[0],/\[MISMATCH - No compatible/);
    }
});
test('same species may appear in two requested records',()=>{const rows=requested(roll(compiled,'Two anthro red wolves.'));assert.equal(rows.length,2);rows.forEach(r=>checkRow(r,['red wolf'],'anthro'))});
test('faculty standing, age and discipline resolve together',()=>{
    for(const seed of seeds){const rows=requested(roll(compiled,'An anthro wolf lecturer aged 40.',seed));assert.equal(rows.length,1);assert.equal(field(rows[0],'Standing'),'lecturer');assert.equal(field(rows[0],'Age'),'40');assert.equal(field(rows[0],'Field'),'Biology');assert.equal(field(rows[0],'Faculty Age'),undefined)}
});
test('unspecified standing retains alternatives',()=>{const r=requested(roll(compiled,'An anthro wolf student.'))[0];assert.ok(field(r,'Standing & Age'));assert.ok(field(r,'Roommate Standing & Age'));assert.equal(field(r,'Standing'),undefined)});
test('nature comes from chosen species and voice has exactly two components',()=>{
    const seen=new Set();
    for(let i=0;i<128;i++){const r=requested(roll(compiled,'An anthro red wolf student.','nature-'+i))[0];const nature=field(r,'Breed nature');assert.ok(nature.includes('('));const strength=nature.split(' (')[0];seen.add(strength);if(strength==='one strong trait')assert.ok(['observant','independent','sociable'].includes(nature.match(/\((.*)\)/)[1]));const voice=field(r,'Voice').split(', ');assert.equal(voice.length,2);assert.ok(keys(cast.generators.voicePitch).includes(voice[0]));assert.ok(keys(cast.generators.voiceTexture).includes(voice[1]))}
    assert.equal(seen.size,5);
});
test('quiet, open and explicit request layouts',()=>{assert.equal(roll(compiled,'The door is closed.','q','quiet'),'');const open=roll(compiled,'The door is closed.','q','open');assert.equal(open.split('\n').filter(s=>/^Student \d+:/.test(s)).length,2);assert.equal(requested(roll(compiled,'An anthro wolf student.','q','quiet')).length,1)});
test('invalid template fails compilation',()=>{const bad=fixture();bad.layout.push('{missing}');assert.throws(()=>compileCast(bad),/missing/)});

// Optional real-cast audit: compile its actual configuration without rendering its
// private narrative fields. Compare real category/form data and parser constraints.
if(process.env.CAST_FILE&&JSON.parse(readFileSync(process.env.CAST_FILE,'utf8')).requests?.rows?.student){
    const actual=JSON.parse(readFileSync(process.env.CAST_FILE,'utf8'));
    const g=actual.generators,r=actual.requests;
    const rawSpecies=g[r.species||'species'].items;
    const namesFor=word=>[...new Set((r.categories[word]||[]).flatMap(k=>keys(g[k])).filter(s=>s in rawSpecies))];
    const base=compileCast(actual);
    test('exported cast: voice options and removed species',()=>{
        assert.deepEqual(keys(g.voicePitch).sort(),keys(cast.generators.voicePitch).sort());
        assert.deepEqual(keys(g.voiceTexture).sort(),keys(cast.generators.voiceTexture).sort());
        assert.equal(g.voiceVolume,undefined);
        for(const name of ['kitsune','nine-tailed fox','dire wolf','Garurumon','maned wolf','red wolf'])assert.ok(!Object.keys(rawSpecies).some(s=>s.toLowerCase()===name.toLowerCase()));
        const canines=namesFor('canine');assert.ok(canines.includes('gray wolf'));assert.ok(!canines.includes('red fox'));
        for(const name of ['Lucario','Arcanine','Renamon','Kyubimon','sergal'])assert.ok(namesFor('magical beast').includes(name),'Missing magical species '+name);
    });
    test('exported cast: every literal category and form parses correctly',()=>{
        for(const word of Object.keys(groups)){
            const names=namesFor(word);
            if(!names.length)continue;
            for(const form of ['anthro','feral']){
                if(!names.some(s=>rawSpecies[s][form]))continue;
                const p=base.read('Two '+form+' '+word+' students.');
                assert.equal(p.length,2,word+' '+form);
                for(const person of p){assert.deepEqual([...person.species.names].sort(),names.sort());assert.deepEqual([...person.species.forms],[form]);assert.equal(person.tier,'student')}
            }
        }
    });
    if(r.tagFields?.major?.aliases?.['something magical'])test('exported cast: four roommates described as a group before their breeds',()=>{
        const msg=['Out of character: my housing lottery assignment is a cabin with 4 rooms and 5 residents, including me. ',
            '',
            "They're all majoring in something magical; all 4 of them are freshman anthros who enjoy boxing and wrestling, and they're over 7 feet tall. They're all dogs. They all have a wiping level of 4. One of them is a schemer who becomes more loyal to the group as a found family over time; another is more of a leader and also physically protective of me (if anyone from outside the group is a threat).",
            '',
            "It's a husky, a doberman, an akita, and a Samoyed. ",
            '',
            'All I want you to do is generate character cards for them. Let me know if you need more than 1 reply for that. '].join('\n');
        const magical=new Set(r.tagFields.major.aliases['something magical']);
        for(let seed=1;seed<=20;seed++){
            const out=base.render(seededRandom('four-dogs-'+seed),{player:'James'},{message:msg,encounterPool:'quiet'});
            const rows=out.split('\n').filter(l=>/^(?:Requested|Newcomer) \d/.test(l));
            assert.equal(rows.length,4,out.slice(0,400));
            rows.forEach((row,i)=>{
                const f=k=>row.split(' | ').find(x=>x.startsWith(k+': '))?.slice(k.length+2);
                assert.equal(f('Default').replace(/ (?:hellhound|cosmic cat)$/,''),['anthro Siberian husky','anthro Doberman','anthro Akita','anthro Samoyed'][i]);
                assert.match(row,/^(?:Requested|Newcomer) \d \(student[;)]/);
                const h=row.match(/Anthro: [\d,]+ lb, (\d+) ft(?: (\d+) in)? tall/);
                assert.ok(h&&(+h[1]*12+ +(h[2]||0))>84,row.slice(0,200));
                assert.match(f('Standing'),/freshman/);
                assert.ok(magical.has(f('Field')),f('Field'));
                assert.match(f('Interests'),/boxing/);assert.match(f('Interests'),/wrestling/);
                assert.match(f('Wiping'),/packed in/);
            });
        }
    });
    test('exported cast: exact opening request',()=>{
        const p=base.read('Inside, two of my roommates are already there; they must have gotten here a minute or two before me. Two anthro canines; both freshman between ages 21 and 24. They do not know each other any better than I know either of them.');
        assert.equal(p.length,2);
        for(const person of p){assert.deepEqual([...person.species.forms],['anthro']);assert.deepEqual([...person.species.names].sort(),namesFor('canine').sort());assert.deepEqual(person.ageRange,[21,24]);assert.ok(person.contains.standingAge.includes('freshman'))}
    });
}


test('additive personality requests preserve random counts and deduplicate',()=>{
    const cfg=fixture();
    cfg.generators.temperament={type:'choose',count:2,items:['cheerful','sunny','reserved','curious','patient','direct','calm','witty'],exclusive:[['cheerful','sunny']],join:', '};
    cfg.generators.insecurity={type:'list',items:['being misunderstood','being unprepared','being boring','being unreliable'],join:', '};
    cfg.requests.tagFields={
        temperament:{mode:'append',patterns:['\\btemperament:\\s*([^.!?;\\n]+)']},
        insecurity:{mode:'append',patterns:['\\binsecurit(?:y|ies):\\s*([^.!?;\\n]+)']}
    };
    cfg.requests.rows.student+=' | Temperament: {temperament} | Insecurity: {insecurity}';
    const c=compileCast(cfg);
    for(const seed of seeds){
        const cases=[
            ['An anthro wolf student.',2,1,[],[]],
            ['An anthro wolf student, temperament: cheerful and reserved; his insecurity: being boring.',4,2,['cheerful','reserved'],['being boring']],
            ['An anthro wolf student, temperament: cheerful and cheerful; his insecurity: being boring and being boring.',3,2,['cheerful'],['being boring']],
            ['An anthro wolf student, temperament: cheerful and sunny.',4,1,['cheerful','sunny'],[]],
            ['An anthro wolf student, insecurities: being boring and being unprepared.',2,3,[],['being boring','being unprepared']]
        ];
        for(const [message,nt,ni,traits,fears] of cases){
            const rows=requested(roll(c,message,seed));
            assert.equal(rows.length,1);
            const t=field(rows[0],'Temperament').split(', ');
            const i=field(rows[0],'Insecurity').split(', ');
            assert.equal(t.length,nt);
            assert.equal(i.length,ni);
            assert.equal(new Set(t).size,nt);
            assert.equal(new Set(i).size,ni);
            for(const trait of traits)assert.ok(t.includes(trait));
            for(const fear of fears)assert.ok(i.includes(fear));
            // the two never roll together; a player who asks for both gets both
            if(traits.length<2||!traits.includes('sunny'))assert.ok(!(t.includes('cheerful')&&t.includes('sunny')));
        }
    }
});


test('six-level breed nature selects distinct species traits and preserves legacy labels',()=>{
    const traits=['loyal','alert','curious','patient','social','independent'];
    for(const pool of [traits,traits.slice(0,3)]){
        for(const level of [1,2,3,4,5,6,'strong','moderate','faint','one strong trait','against type']){
            const label=typeof level==='number'?level+'/6':level;
            const cfg={format:'cast-generator/1',id:'nature-test',
                generators:{breedNature:{type:'list',items:[label]}},
                layout:[{repeat:1,item:'Student {i} | Default: anthro red wolf | Breed nature: {breedNature}'}],
                rowResolution:{version:1,speciesTraits:{'red wolf':pool}}};
            const c=compileCast(cfg);
            for(let i=0;i<64;i++){
                const out=c.render(seededRandom(i));
                assert.equal(out,c.render(seededRandom(i)));
                const got=out.match(/Breed nature: .*? \((.*)\)$/)?.[1];
                assert.ok(got);
                if(level===1)assert.equal(got,'no breed tendencies');
                else if(typeof level==='number'||level==='one strong trait'){
                    const expected=level===6?pool.length:level==='one strong trait'?1:Math.min(level-1,pool.length);
                    const picked=got.split(', ');
                    assert.equal(picked.length,expected);
                    assert.equal(new Set(picked).size,expected);
                    assert.ok(picked.every(p=>pool.includes(p)));
                }else if(level==='against type'){
                    assert.equal(got,'typical tendencies are not characteristic of this individual: '+pool.join(', '));
                }else assert.equal(got,pool.join(', '));
            }
        }
    }
});


test('supernatural nature and breed displacement across all six levels and four displacement modes',()=>{
    const base=['loyal','alert','curious','patient','social','independent'];
    const alignment=['loyal','patient','calm','generous','observant','determined'];
    for(const kind of ['Hellhound','Cosmic cat'])for(let bl=1;bl<=6;bl++)for(let sl=1;sl<=6;sl++)for(const d of ['unchanged','partial','heavy','total']){
        const superKey=kind==='Hellhound'?'Iron':'Celestial';
        const nature=kind==='Hellhound'?'Hellhound':'Cosmic';
        const cfg={format:'cast-generator/1',id:'neutral-nature',generators:{},
            layout:[{repeat:1,item:'Default: anthro red wolf '+kind.toLowerCase()+' | Breed nature: '+bl+'/6 | '+kind+': '+superKey+'; '+nature+' nature: '+sl+'/6 — example; Breed displacement: '+d+'.'}],
            rowResolution:{version:1,speciesTraits:{'red wolf':base},supernaturalTraits:{[superKey]:alignment}}};
        const c=compileCast(cfg);
        for(let i=0;i<16;i++){
            const out=c.render(seededRandom(i));
            assert.equal(out,c.render(seededRandom(i)));
            const basePart=out.split(' | ')[1],superPart=out.split(' | ')[2];
            const bn=bl===6?base.length:bl-1,sn=sl===6?alignment.length:sl-1;
            const kept=(bl===1||sl===1||d==='unchanged')?bn:d==='total'?0:d==='heavy'?1:Math.max(1,Math.ceil(bn/2));
            const baseTraits=base.filter(k=>new RegExp('\\b'+k+'\\b').test(basePart));
            assert.equal(baseTraits.length,kept,basePart);
            const superTraits=alignment.filter(k=>new RegExp('\\b'+k+'\\b').test(superPart));
            assert.equal(superTraits.length,sn,superPart);
            for(const k of superTraits)assert.equal(superPart.includes(k+' (reinforced)'),baseTraits.includes(k));
            assert.ok(!superPart.includes('Breed displacement: .'));
        }
    }
    const legacy={format:'cast-generator/1',id:'legacy-nature',generators:{},
        layout:[{repeat:1,item:'Default: anthro red wolf hellhound | Breed nature: strong | Hellhound: Iron; Hellhound nature: 4/6 — example; Breed displacement: heavy.'}],
        rowResolution:{version:1,speciesTraits:{'red wolf':base},supernaturalTraits:{Iron:alignment}}};
    assert.match(compileCast(legacy).render(seededRandom(1)),/Breed displacement: heavy\./);
});
test('rank-up rolls retain quiet suppression and provide reproducible keyword orders',()=>{
    const alignment=['loyal','patient','calm','generous','observant','determined'];
    const cfg={format:'cast-generator/1',id:'rank-test',generators:{},
        layout:['[DICE FOR THIS REPLY]',{repeat:2,item:'Student {i}'}],
        adaptiveDice:{version:1,openLayout:[0,1],openRepeats:{1:1}},
        rowResolution:{version:1,rankUp:{trigger:'\\b(?:awakens|rank up)\\b'},supernaturalTraits:{Iron:alignment}}};
    for(const tier of ['Moderate','Strong','Extreme','Maximum']){
        cfg.generators['superImpact'+tier]=list(['3/6']);
        cfg.generators['breedDisplace'+tier]=list(['partial']);
    }
    const c=compileCast(cfg);
    for(let i=0;i<32;i++){
        const render=(message,encounterPool)=>c.render(seededRandom(i),{}, {message,encounterPool});
        assert.equal(render('He studies.','quiet'),'');
        const q=render('He awakens.','quiet');
        assert.match(q,/RANK-UP/);
        assert.doesNotMatch(q,/Student \d/);
        assert.match(q,/Maximum: impact 3\/6, displacement partial/);
        const shuffled=q.split('Shuffled alignment keyword draw order: Iron: ')[1].split(', ');
        assert.deepEqual([...shuffled].sort(),[...alignment].sort());
        assert.equal(q,render('He awakens.','quiet'));
        assert.match(render('He awakens.','open'),/Student 1/);
        assert.doesNotMatch(render('He awakens.','open'),/Student 2/);
        assert.match(render('He awakens.','full'),/Student 2/);
        assert.doesNotMatch(render('He studies.','full'),/RANK-UP/);
    }
});


test('geometry: standing heights, support offsets, posture uncertainty and latest-state scope',()=>{
    const cfg={version:1,playerStanding:{crown:60,eyes:56,shoulders:49,chest:43,navel:36}};
    const body=(h,e,s,c,n,k)=>h+' tall, 2,750 lb; standing heights from floor: eyes '+e+', shoulders '+s+', chest '+c+', navel '+n+', knees '+k+')';
    const marco=body('6 ft 2 in','5 ft 9 in','5 ft 1 in','4 ft 5 in','3 ft 8 in','1 ft 9 in');
    const record=standingRecord(marco,'anthro');
    assert.deepEqual(record,{form:'anthro',crown:74,eyes:69,shoulders:61,chest:53,navel:44,knees:21});
    assert.equal(alignment(56,record),'3 in above chest, 5 in below shoulders');
    const jalil=standingRecord(body('7 ft 9 in','7 ft 2 in','6 ft 4 in','5 ft 7 in','4 ft 8 in','2 ft 2 in'),'anthro');
    assert.equal(alignment(56,jalil),'level with navel');
    assert.equal(alignment(60,record),'7 in above chest, 1 in below shoulders');
    const feral=standingRecord('16 ft 7 in tall at the shoulder; standing heights from floor: shoulders/back 16 ft 7 in, chest 12 ft 5 in, elbow 8 ft 4 in, wrist 4 ft 2 in)','feral');
    assert.equal(feral.shoulders,199);
    assert.equal(feral.eyes,undefined);
    assert.equal(feral.crown,undefined);
    for(let height=66;height<=108;height++){
        for(let support=0;support<=36;support+=3){
            const standing={form:'anthro',crown:height,eyes:height-5,chest:Math.round(height*.72)};
            const live=liveRecord({posture:'standing',support},standing);
            assert.equal(live.crown,height+support);
            assert.equal(live.eyes,height-5+support);
            assert.equal(live.chest,standing.chest+support);
        }
    }
    assert.deepEqual(liveRecord({posture:'seated',support:24},record),{});
    assert.deepEqual(liveRecord({posture:'seated',support:24,eyes:56},record),{eyes:56});
    assert.deepEqual(liveRecord({posture:'standing'},record),{});
    assert.deepEqual(liveRecord({posture:'seated',support:24,eyes:12},record),{});
    assert.equal(augmentStandingRow('Requested 1 (student): Name: Marco | Anthro: '+marco,cfg).split('Standing geometry (in): ')[1],
        'crown=74, eyes=69, shoulders=61, chest=53, navel=44, knees=21; standing player eyes: 3 in above chest, 5 in below shoulders; standing height difference NPC minus player=14 in');
    assert.equal(augmentStandingRow('Category: wolf',cfg),'Category: wolf');
    const card='<npc>\nName: Marco\nBody: anthro wolf; '+marco+'\n</npc>';
    const state='<state>\nGeometry: Player; posture=standing; support=0\nGeometry: Marco; posture=standing; support=12\n</state>';
    const chat=[{mes:card},{mes:state},{is_user:true,mes:'I walk away.'}];
    const out=geometryContext(chat,'Player',cfg);
    assert.match(out,/previous completed state/);
    assert.match(out,/Marco: standing; support=12; crown=86, eyes=81/);
    assert.doesNotMatch(geometryContext([...chat,{mes:'<state>\nGeometry: Player; posture=standing; support=0\n</state>'}],'Player',cfg),/Marco/);
    assert.equal(geometryContext([...chat,{mes:'No completed state.'}],'Player',cfg),'');
    assert.equal(geometryContext(chat,'Player',{}),'');
});
test('geometry: each individual repeated dice row receives its own static resolution, legacy and quiet mode unchanged',()=>{
    const cfg={format:'cast-generator/1',id:'geometry-fixture',generators:{},
        layout:['Dice',{repeat:3,item:'Student {i}: Name: Example | Anthro: 6 ft 2 in tall; standing heights from floor: eyes 5 ft 9 in, shoulders 5 ft 1 in, chest 4 ft 5 in)'}],
        adaptiveDice:{version:1,openLayout:[0,1],openRepeats:{1:1}},
        geometry:{version:1,playerStanding:{crown:60,eyes:56}}};
    const c=compileCast(cfg);
    const full=c.render(seededRandom(1));
    const lines=full.split('\n').filter(x=>x.startsWith('Student '));
    assert.equal(lines.length,3);
    for(const line of lines)assert.match(line,/Standing geometry \(in\): crown=74, eyes=69, shoulders=61, chest=53; standing player eyes: 3 in above chest, 5 in below shoulders/);
    assert.equal(c.render(seededRandom(1),{},{encounterPool:'quiet'}),'');
    assert.equal(c.render(seededRandom(1),{},{encounterPool:'open'}).split('\n').filter(x=>x.includes('Standing geometry (in)')).length,1);
    delete cfg.geometry;
    assert.doesNotMatch(compileCast(cfg).render(seededRandom(1)),/Standing geometry/);
});

import {bodyModel,projectPose,pairGeometry,surfaceFit} from '../postures.js';

test('v2 posture model: body proportions, elevation, pairwise and footprint consistency',()=>{
    const anthro=bodyModel({form:'anthro',crown:74,eyes:69,shoulders:61,chest:53,navel:44,knees:21},'6 ft 2 in tall, 3 ft 9 in wide, arm 2 ft 6 in');
    assert.equal(anthro.width,45);
    assert.equal(anthro.arm,30);
    assert.equal(anthro.depth,38.3);
    assert.equal(anthro.depthEstimated,true);
    const feral=bodyModel({form:'feral',shoulders:199,chest:149,elbow:100,wrist:50},'16 ft 7 in tall at the shoulder, 20 ft 8 in wide, 27 ft 5 in long, head 5 ft long');
    assert.equal(feral.width,248);
    assert.equal(feral.length,329);
    assert.equal(feral.head,60);
    assert.ok(feral.points.eyes>199);
    for(const [model,poses] of [[anthro,['standing','seated','kneeling','crouched','bent','reclined','prone','side','curled']],[feral,['standing','haunches','seated','crouched','prone','side','curled','reclined']]]){
        for(const posture of poses){
            const p=projectPose(model,{posture,support:0,x:0,y:0,heading:0});
            assert.ok(p,posture);
            assert.ok(p.envelope.width>0&&p.envelope.depth>0);
            for(let support=0;support<=72;support+=3){
                const lifted=projectPose(model,{posture,support,x:0,y:0,heading:90});
                for(const k of Object.keys(p.landmarks))assert.ok(Math.abs(lifted.landmarks[k]-p.landmarks[k]-support)<.11);
                assert.deepEqual(lifted.envelope,p.envelope);
                assert.ok(Math.abs((lifted.bounds.maxY-lifted.bounds.minY)-p.envelope.depth)<.11);
            }
        }
        assert.equal(projectPose(model,{posture:'standing'}),null);
        assert.equal(projectPose(model,{posture:'unknown',support:0}),null);
    }
    const stand=projectPose(anthro,{posture:'standing',support:0,x:0,y:0,heading:0});
    const seat=projectPose(anthro,{posture:'seated',support:24,x:0,y:0,heading:0});
    assert.equal(stand.landmarks.eyes,69);
    assert.ok(seat.landmarks.eyes<69);
    assert.ok(projectPose(feral,{posture:'haunches',support:0}).landmarks.eyes>projectPose(feral,{posture:'prone',support:0}).landmarks.eyes);
    assert.ok(projectPose(anthro,{posture:'prone',support:0}).envelope.depth>stand.envelope.depth);
    const other=projectPose(anthro,{posture:'standing',support:12,x:100,y:0,heading:0});
    assert.deepEqual(pairGeometry(other,stand),{eyeDifference:12,envelopeGap:61.7,envelopesOverlap:false});
    assert.equal(surfaceFit(stand,{width:100,depth:100,x:0,y:0}),'within envelope');
    assert.equal(surfaceFit(stand,{width:10,depth:10,x:0,y:0}),'extends beyond envelope');
});
test('v2 geometry macro uses named surface elevations and compares all same-room pairs',()=>{
    const cfg={version:2,playerStanding:{form:'anthro',crown:60,eyes:56,width:15,depth:9}};
    const card='<npc>\nName: Example\nBody: anthro wolf; 6 ft 2 in tall, 3 ft 9 in wide; standing heights from floor: eyes 5 ft 9 in, shoulders 5 ft 1 in, chest 4 ft 5 in)\n</npc>';
    const card2='<npc>\nName: Another\nBody: feral wolf; 10 ft tall at the shoulder, 8 ft wide, 15 ft long, head 3 ft long; standing heights from floor: shoulders/back 10 ft, chest 7 ft 6 in)\n</npc>';
    const state='<state>\nSurface: couch; room=living; height=24; width=240; depth=360; x=0; y=0\nGeometry: Player; posture=standing; room=living; support=0; x=100; y=0; heading=0\nGeometry: Example; posture=seated; surface=couch; x=0; y=0; heading=0\nGeometry: Another; posture=haunches; room=living; support=0; x=200; y=0; heading=90\n</state>';
    const out=geometryContext([{mes:card},{mes:card2},{mes:state}], 'Player',cfg);
    assert.match(out,/Example: seated; surface=couch; support=24/);
    assert.match(out,/Example \/ Another: eye difference/);
    assert.match(out,/horizontal envelope gap=/);
    const separated=geometryContext([{mes:card},{mes:card2},{mes:state.replace('posture=haunches; room=living','posture=haunches; room=other')}], 'Player',cfg);
    assert.doesNotMatch(separated,/Example \/ Another:/);
    const row=augmentStandingRow('Requested 1 (student): Name: Example | Anthro: 6 ft 2 in tall, 3 ft 9 in wide; standing heights from floor: eyes 5 ft 9 in)',cfg);
    assert.match(row,/width=45/);
    assert.match(row,/Posture estimates/);
});


test('singular roommate and successive bare species/academic descriptors form one request',()=>{
    const prompts=[
        'One of my roommates is already here. An anthro canine; a freshman between ages 21 and 24.',
        'Inside is one of my roommates. (Anthro canines; a freshman between ages 21 and 24.)',
        'Anthro canines; a freshman between ages 21 and 24.',
        'An anthro canine freshman, 21–24.',
        'One of my roommates is already here. An anthro canine. A freshman aged 21 to 24.',
    ];
    for(const prompt of prompts){
        const parsed=compiled.read(prompt);
        assert.equal(parsed.length,1,prompt);
        assert.equal(parsed[0].tier,'student',prompt);
        assert.deepEqual([...parsed[0].species.forms],['anthro'],prompt);
        assert.deepEqual(parsed[0].ageRange,[21,24],prompt);
        for(const seed of seeds){
            const rows=requested(roll(compiled,prompt,seed));
            assert.equal(rows.length,1,prompt);
            checkRow(rows[0],groups.canine,'anthro');
            assert.equal(field(rows[0],'Standing'),'freshman');
            assert.ok(Number(field(rows[0],'Age'))>=21&&Number(field(rows[0],'Age'))<=24);
        }
    }
    const distinct=compiled.read('An anthro canine student and a feral magical beast student.');
    assert.equal(distinct.length,2);
});

test('a pronoun sentence describes the person just brought up instead of adding one',()=>{
    const one=[
        "I walk inside, to see that one of my roommates is already here. He's an anthro canine; a freshman between ages 21 and 24.",
        "One of my roommates is already here. He's an anthro canine, a freshman between ages 21 and 24.",
        "One of my roommates is already here. He is a big anthro canine. He's a freshman aged 21 to 24.",
        "Someone is sitting on the couch. He's an anthro canine; a freshman between ages 21 and 24.",
        "I walk inside, to see that one of my roommates is already here. He's a totally naked, very sweaty anthro canine; a freshman between ages 21 and 24.",
    ];
    for(const prompt of one){
        const parsed=compiled.read(prompt);
        assert.equal(parsed.length,1,prompt);
        assert.deepEqual([...parsed[0].species.forms],['anthro'],prompt);
        assert.deepEqual(parsed[0].ageRange,[21,24],prompt);
        for(const seed of seeds.slice(0,8)){
            const rows=requested(roll(compiled,prompt,seed));
            assert.equal(rows.length,1,prompt);
            checkRow(rows[0],groups.canine,'anthro');
            assert.equal(field(rows[0],'Standing'),'freshman',prompt);
        }
    }
    const named=compiled.read("A red wolf walks in. He's an anthro.");
    assert.equal(named.length,1);
    assert.deepEqual([...named[0].species.names],['red wolf']);
    assert.deepEqual([...named[0].species.forms],['anthro']);
    const both=compiled.read("Two of my roommates are here. They're anthro foxes.");
    assert.equal(both.length,2);
    both.forEach(p=>assert.deepEqual([...p.species.forms],['anthro']));
    assert.equal(compiled.read("My roommate is here. He's talking to a hyena.").length,2);
    assert.equal(compiled.read("A red wolf walks in. He's with a hyena.").length,2);
    assert.equal(compiled.read("A red wolf walks in. He's a hyena too, somehow.").length,2);
});

test('a descriptor that goes on after a comma still describes the person just brought up',()=>{
    const one=[
        "I walk inside, to see that one of my roommates is already here: an anthro canine; a freshman between ages 21 and 24, totally naked and very sweaty.",
        "One roommate is already here. Anthro canine, freshman, age 21-24. Totally naked, very sweaty.",
        "One of my roommates is here. An anthro canine, sweaty from the heat. A freshman aged 21 to 24, still catching his breath.",
    ];
    for(const prompt of one){
        const parsed=compiled.read(prompt);
        assert.equal(parsed.length,1,prompt);
        assert.deepEqual([...parsed[0].species.forms],['anthro'],prompt);
        assert.deepEqual(parsed[0].ageRange,[21,24],prompt);
        for(const seed of seeds.slice(0,8)){
            const rows=requested(roll(compiled,prompt,seed));
            assert.equal(rows.length,1,prompt);
            checkRow(rows[0],groups.canine,'anthro');
            assert.equal(field(rows[0],'Standing'),'freshman',prompt);
        }
    }
    assert.equal(compiled.read("A red wolf is here. An anthro fox walks in after him.").length,2);
    assert.equal(compiled.read("A red wolf is here. A freshman walks in after him.").length,2);
});

test('naming the same person again describes him instead of adding a second one',()=>{
    const one=[
        "*I lost a bet to a feral red wolf, and now I'm tied across his back.* *The wolf is a freshman aged 22.*",
        "*I lost a bet to a feral red wolf.* *He's a red wolf freshman aged 22.*",
        "*The feral red wolf who won the bet ties me up. The red wolf is a freshman aged 22.*",
        "*A feral red wolf won the bet, and the big sweaty wolf is a freshman aged 22.*",
        "A feral red wolf won the bet. That wolf is a freshman aged 22.",
    ];
    for(const prompt of one){
        const parsed=compiled.read(prompt);
        assert.equal(parsed.length,1,prompt);
        assert.deepEqual([...parsed[0].species.names],['red wolf'],prompt);
        assert.deepEqual([...parsed[0].species.forms],['feral'],prompt);
        assert.equal(parsed[0].tier,'student',prompt);
        for(const seed of seeds.slice(0,8)){
            const rows=requested(roll(compiled,prompt,seed));
            assert.equal(rows.length,1,prompt);
            checkRow(rows[0],['red wolf'],'feral');
            assert.equal(field(rows[0],'Standing'),'freshman',prompt);
            assert.equal(field(rows[0],'Age'),'22',prompt);
        }
    }
    const group=compiled.read('Two anthro wolves are here. The wolves are freshmen.');
    assert.equal(group.length,2);
    group.forEach(p=>{assert.deepEqual([...p.species.forms],['anthro']);assert.ok(p.contains.standingAge.includes('freshman'))});
    assert.equal(compiled.read('A red wolf is here. The other wolf is a freshman.').length,2);
    assert.equal(compiled.read('A feral red wolf is here. The anthro wolf is a freshman.').length,2);
    assert.equal(compiled.read('A hyena is here. The wolf is a freshman.').length,2);
    assert.equal(compiled.read('I lost the bet to a feral wolf.').length,1);
    assert.equal(compiled.read('A red wolf walks in. He\'s a hyena too, somehow.').length,2);
});

test('a mention that says nothing about the person asks for no row',()=>{
    assert.equal(compiled.read('Someone notices my kink list as he walks in.').length,0);
    assert.equal(compiled.read('Out of character notes: the newcomer needs a character card.').length,0);
    const one=compiled.read("*The new arrival is an anthro canine freshman aged 22.*\n\n*Someone notices my kink list as he walks in.*\n\nOut of character notes: newcomer needs a character card.");
    assert.equal(one.length,1);
    assert.deepEqual([...one[0].species.forms],['anthro']);
    assert.equal(one[0].tier,'student');
    assert.equal(compiled.read("Someone is sitting on the couch. He's an anthro canine.").length,1);
    assert.equal(compiled.read('A stranger walks in, a freshman.').length,1);
});

test('replacement generation excludes discarded reply, but continuation preserves selected state',()=>{
    const config={version:2,playerStanding:{form:'anthro',crown:60,eyes:56,width:15,depth:9}};
    const card=name=>'<npc>\nName: '+name+'\nBody: anthro wolf; 6 ft 2 in tall, 3 ft 9 in wide; standing heights from floor: eyes 5 ft 9 in, shoulders 5 ft 1 in, chest 4 ft 5 in)\n</npc>';
    const state=name=>'<state>\nPresent: Player; '+name+'\nGeometry: Player; posture=standing; room=living; support=0\nGeometry: '+name+'; posture=standing; room=living; support=0\n</state>';
    const accepted={mes:card('Accepted')+'\n'+state('Accepted')};
    const prompt={is_user:true,mes:'I greet another roommate.'};
    const discarded={mes:card('Discarded')+'\n'+state('Discarded')};
    const chat=[{is_user:true,mes:'I enter.'},accepted,prompt,discarded];
    for(const type of ['regenerate','swipe']){
        assert.deepEqual(generationHistory(chat,type),chat.slice(0,3));
        const out=geometryContext(chat,'Player',config,{type});
        assert.match(out,/Accepted:/);
        assert.doesNotMatch(out,/Discarded/);
        assert.equal(geometryContext([prompt,discarded],'Player',config,{type}),'');
        assert.equal(geometryContext([discarded],'Player',config,{type}),'');
        assert.deepEqual(generationHistory(chat.slice(0,3),type),chat.slice(0,3));
    }
    assert.match(geometryContext(chat,'Player',config,{type:'continue'}),/Discarded:/);
    assert.match(geometryContext([...chat,{is_user:true,mes:'I say hello.'}],'Player',config,{type:'normal'}),/Discarded:/);
    assert.equal(chat.length,4);
});


test('opt-in requested layout excludes all ordinary candidates, while previews and old casts retain them',()=>{
    const config=fixture();
    config.adaptiveDice.requestedLayout=[0,1];
    const c=compileCast(config);
    for(const mode of ['quiet','open','full']){
        const output=roll(c,'One anthro canine freshman aged 21–24.','requested-only',mode);
        assert.equal(requested(output).length,1);
        assert.doesNotMatch(output,/^(?:Student|Faculty) \d+:/m);
        checkRow(requested(output)[0],groups.canine,'anthro');
        assert.equal(field(requested(output)[0],'Standing'),'freshman');
        assert.ok(Number(field(requested(output)[0],'Age'))>=21&&Number(field(requested(output)[0],'Age'))<=24);
        assert.equal(requested(roll(c,'Two anthro canines; both freshmen aged 21–24.','two',mode)).length,2);
    }
    assert.equal(roll(c,'I look at the window.','quiet','quiet'),'');
    assert.match(roll(c,'','preview','full'),/^Student 1:/m);
    assert.match(roll(c,'I look at the window.','open','open'),/^Student 1:/m);
    assert.match(roll(compiled,'One anthro canine freshman aged 21–24.','old','full'),/^Student 1:/m);
    const invalid=fixture();
    invalid.adaptiveDice.requestedLayout=[0,1,2];
    assert.throws(()=>compileCast(invalid),/requestedLayout/);
});

test('standing landmark aliases and semicolon delimiters retain all supplied neutral measurements',()=>{
    const prefix='anthro red wolf; 5,500 lb, 7 ft 1 in tall, 5 ft wide, hand 11 in long, arm 2 ft 10 in; ';
    const values='eyes 6 ft 7 in, shoulders 5 ft 10 in, chest 5 ft 1 in, navel 4 ft 3 in, knees 2 ft';
    const expected={form:'anthro',crown:85,eyes:79,shoulders:70,chest:61,navel:51,knees:24};
    for(const label of ['standing heights from floor','standing landmarks']){
        for(const suffix of [')','; stride estimate', '']){
            assert.deepEqual(standingRecord(prefix+label+': '+values+suffix,'anthro'),expected);
        }
    }
    const row='Requested 1 (student): Name: Example | Anthro: '+prefix+'standing landmarks: '+values+'; stride estimate';
    const cfg={version:2,compactStanding:true,playerStanding:{form:'anthro',crown:60,eyes:56,width:15,depth:9}};
    const compact=augmentStandingRow(row,cfg);
    assert.ok(compact.startsWith(row));
    const derived=compact.split(' | Standing geometry (in): ')[1].split(' | Posture estimates')[0];
    assert.match(derived,/recorded landmarks in body; derived: hip=42.5/);
    assert.doesNotMatch(derived.split('; standing player eyes:')[0],/\b(?:crown|eyes|shoulders|chest|navel|knees|width)=/);
    assert.match(derived,/5 in above navel, 5 in below chest/);
    assert.match(compact,/crouched eyes=59.9/);
    assert.match(augmentStandingRow(row,{...cfg,compactStanding:false}),/Standing geometry \(in\): crown=85, eyes=79/);
});


test('standing crown, standing gaze, and height difference are independent comparisons',()=>{
    const row='Requested 1 (student): Name: Example Person | Anthro: 8,400 lb, 7 ft 8 in tall, 5 ft 11 in wide; standing heights from floor: eyes 7 ft 2 in, shoulders 6 ft 3 in, chest 5 ft 6 in, navel 4 ft 7 in, knees 2 ft 2 in';
    const config={version:2,compactStanding:true,playerStanding:{form:'anthro',crown:60,eyes:56,width:15,depth:9}};
    const out=augmentStandingRow(row,config);
    assert.match(out,/standing player eyes: 1 in above navel, 10 in below chest/);
    assert.match(out,/standing player crown: 5 in above navel, 6 in below chest/);
    assert.match(out,/standing NPC eyes minus player eyes=30 in/);
    assert.match(out,/standing height difference NPC minus player=32 in/);
});

test('live geometry resolves a unique short state name and separates center distance from envelope gap',()=>{
    const profiles=new Map([['Example Person',{}],['Other Person',{}],['Other Name',{}]]);
    assert.equal(resolveProfileName('Example',profiles),'Example Person');
    assert.equal(resolveProfileName('EXAMPLE PERSON',profiles),'Example Person');
    assert.equal(resolveProfileName('Other',profiles),null);
    assert.equal(resolveProfileName('Missing',profiles),null);
    const config={version:2,playerStanding:{form:'anthro',crown:60,eyes:56,width:15,depth:9}};
    const chat=[{mes:'<npc>\nName: Example Person\nBody: anthro red wolf; 7 ft 8 in tall, 5 ft 11 in wide; standing heights from floor: eyes 7 ft 2 in, shoulders 6 ft 3 in, chest 5 ft 6 in, navel 4 ft 7 in, knees 2 ft 2 in\n</npc>\n<state>\nGeometry: Player; posture=standing; room=room; surface=floor; support=0; x=240; y=180; heading=0\nGeometry: Example; posture=standing; room=room; surface=floor; support=0; x=600; y=360; heading=180\n</state>'}];
    const out=geometryContext(chat,'Player',config);
    assert.match(out,/Example: standing/);
    assert.match(out,/horizontal center distance=402.5 in/);
    assert.match(out,/Player crown: 5 in above navel, 6 in below chest/);
    assert.match(out,/eye difference Player minus Example=-30 in/);
    assert.doesNotMatch(out,/geometry unknown/);
});


test('scene planner control tags do not create or modify character requests',()=>{
    const base='One anthro canine freshman aged 21–24.';
    const metadata='\n<scene-task>\nIntroduce the requested roommate. Mention a professor only as an example.\n</scene-task>\n<player-pose>standing; living-room; floor; 0; ?; ?</player-pose>';
    assert.deepEqual(compiled.read(base+metadata),compiled.read(base));
    assert.equal(compiled.read(base+metadata).length,1);
    assert.deepEqual(compiled.read(metadata),[]);
});

test('request tiers can have any names, and the first one is the fallback',()=>{
    const c=compileCast({format:'cast-generator/1',id:'crew',name:'Crew',
        generators:{species:species({'red fox':{anthro:1},'gray wolf':{anthro:1,feral:1}}),name:list(['Example Person']),
            role:list(['deckhand','officer'])},
        requests:{species:'species',maxPeople:4,people:['someone','sailor'],tiers:{officer:['officer','captain']},
            rows:{crew:'Requested {i} (crew): Name: {name} | Default: {species}',officer:'Requested {i} (officer): Name: {name} | Default: {species}'}},
        layout:['Dice',{requests:true}]});
    for(const seed of seeds){
        const rows=requested(c.render(seededRandom(seed),{},{message:'A gray wolf comes aboard. A red fox captain follows him.'}));
        assert.equal(rows.length,2);
        assert.match(rows[0],/^(?:Requested|Newcomer) 1 \(crew\)/);
        assert.match(rows[1],/^Requested 2 \(officer\)/);
    }
});

test('rows can call themselves something other than Requested',()=>{
    const c=compileCast({format:'cast-generator/1',id:'newc',name:'Newcomers',
        generators:{species:species({'red fox':{anthro:1},'gray wolf':{anthro:1,feral:1}}),name:list(['Example Person'])},
        requests:{species:'species',maxPeople:4,people:['someone'],
            rows:{person:'Newcomer {i} ({who}): Name: {name} | Default: {species}'}},
        layout:['Dice',{requests:true}]});
    assert.equal(c.requestLabel,'Newcomer');
    const out=c.render(seededRandom('n1'),{},{requested:[{who:'the fox',text:'red fox; anthro'}]});
    assert.match(out,/^Newcomer 1 \(the fox\): Name: Example Person/m);
    assert.doesNotMatch(out,/Requested/);
});

test('a cast can word its own rank-up heading',()=>{
    const c=compileCast({format:'cast-generator/1',id:'rank',name:'Rank',
        generators:{superImpactMaximum:list(['2/6']),breedDisplaceMaximum:list(['heavy'])},
        rowResolution:{version:1,rankUp:{trigger:'\\bascends\\b',tiers:['Maximum'],heading:'[ASCENSION ROLLS]'}},
        layout:['Dice']});
    const out=c.render(seededRandom('x'),{},{message:'He ascends.'});
    assert.match(out,/^\[ASCENSION ROLLS\]$/m);
    assert.doesNotMatch(out,/RANK-UP/);
});

test('supernatural field labels can be named by the cast',()=>{
    const traits={'gray wolf':['steady','loyal','watchful','stubborn','warm']};
    const c=compileCast({format:'cast-generator/1',id:'fae',name:'Fae',
        generators:{species:species({'gray wolf':{anthro:1}}),nature:list(['4/6 — moderate'])},
        rowResolution:{version:1,speciesTraits:traits,supernaturalFields:['Fae touch'],supernaturalTraits:{Seelie:['bright','proud','fickle','gracious','cruel']}},
        layout:['Dice',{repeat:1,item:'Student {i}: Name: X | Default: {species} | Breed nature: {nature} | Fae touch: [Seelie; Fae nature: 3/6 — faint; Breed displacement: partial.]'}]});
    const out=c.render(seededRandom('y'),{},{message:''});
    assert.match(out,/Fae nature: 3\/6 — faint \([^)]+\); Breed displacement: partial/);
    assert.match(out,/Breed nature: 4\/6 — moderate \(/);
});

test('a fits part can use a ladder named by the cast',()=>{
    const c=compileCast({format:'cast-generator/1',id:'grip',name:'Grip',player:{height:5,weight:100},
        ladders:{grip:[[0.18,'closes around his forearm'],[1e9,'closes around his upper arm']]},
        generators:{size:list(['5,000 lb, 8 ft 0 in tall, 6 ft 0 in wide']),
            body:{type:'body',source:'size',fits:{label:'next to {player}',parts:[
                {part:'hands',takes:'cover',plural:true,size:{height:0.125}},
                {part:'one hand',takes:'cover',size:{height:0.125},ladder:'grip'}]}}},
        layout:['{body}']});
    const out=c.render(seededRandom('g'),{player:'Pat'},{message:''});
    assert.match(out,/hands cover his head, one hand closes around his upper arm$/);
});

test('a fits size can add several measures together',()=>{
    const cfg=fixture();
    cfg.player={height:5,weight:100};
    cfg.ladders={sit:[[0.5,'covers him to the waist'],[1,'covers him to the knees'],[1000000,'covers all of him']]};
    cfg.generators.sized={type:'list',items:['4,000 lb, 6 ft 10 in tall, 4 ft 4 in wide, hand 10 in long']};
    cfg.generators.bodyShape={type:'body',fits:{label:'next to {player}',parts:[{part:'sitting on his face',takes:'cover',ladder:'sit',size:{height:0.36,width:0.15}}]}};
    cfg.generators.body={type:'body',like:'bodyShape',source:'sized'};
    cfg.layout.push('Body: {body}');
    const out=compileCast(cfg).render(seededRandom('sum'),{player:'Player'},{message:''});
    // 6.83 ft x 0.36 + 4.33 ft x 0.15 = 3.11 ft, against 5 ft: between the waist and the knees
    assert.match(out,/sitting on his face covers him to the knees/);
    const bad=fixture();
    bad.generators.bodyShape={type:'body',fits:{parts:[{part:'x',takes:'cover',size:{height:0.3,girth:0.1}}]}};
    bad.generators.body={type:'body',like:'bodyShape',source:'name'};
    assert.throws(()=>compileCast(bad),/must be like/);
});

test('a nature can be rolled as a trait count or as one very strong trait',()=>{
    const base=['steady','loyal','watchful','stubborn','warm'];
    const alignment=['bright','proud','fickle','gracious','cruel'];
    const make=(nature,superNature)=>compileCast({format:'cast-generator/1',id:'counts',name:'Counts',
        generators:{species:species({'gray wolf':{anthro:1}}),nature:list([nature])},
        rowResolution:{version:1,speciesTraits:{'gray wolf':base},supernaturalTraits:{Seelie:alignment}},
        layout:['Dice',{repeat:1,item:'Student {i}: Name: X | Default: {species} | Breed nature: {nature}'+(superNature?' | Hellhound: [Seelie; Hellhound nature: '+superNature+'; Breed displacement: unchanged.]':'')}]});
    const kws=out=>out.match(/Breed nature: [^(|]+\(([^)]*)\)/)[1].split(', ');
    for (const n of [1,2,3,4]) {
        const out=make(n+(n===1?' trait':' traits')).render(seededRandom('c'+n),{},{message:''});
        assert.equal(kws(out).length,n);
        assert.ok(kws(out).every(k=>base.includes(k)));
    }
    assert.deepEqual(kws(make('all 5 traits').render(seededRandom('a'),{},{message:''})),base);
    const strong=make('1 very strong trait').render(seededRandom('s'),{},{message:''});
    assert.match(strong,/Breed nature: 1 very strong trait \(\w+\)/);
    const both=make('2 traits','3 traits').render(seededRandom('h'),{},{message:''});
    assert.match(both,/Hellhound nature: 3 traits \((?:[\w ()]+, ){2}[\w ()]+\); Breed displacement: unchanged \(base breed coexists in full\)\./);
    assert.equal(kws(both).length,2);
});

test('a generator rolled once per row can steer a switch, so a body follows the standing',()=>{
    const c=compileCast({format:'cast-generator/1',id:'grad',name:'Grad',
        generators:{
            standingAge:{type:'list',once:'line',items:['freshman, age 21','4th-year doctoral student, age 30','6th-year doctoral student, age 33']},
            ugWeight:list(['1,000']), g4Weight:list(['4,000']), g56Weight:list(['9,000']),
            weight:{type:'switch',on:'standingAge',cases:[['^4th-year doctoral','{g4Weight}'],['^(?:5th|6th)-year doctoral','{g56Weight}']],default:'{ugWeight}'},
        },
        layout:[{repeat:40,item:'Student {i}: {weight} lb | Standing & Age: {standingAge}'}]});
    const out=c.render(seededRandom('w'),{},{message:''});
    const rows=out.split('\n');
    assert.equal(rows.length,40);
    for (const r of rows) {
        const w=r.match(/: ([\d,]+) lb/)[1];
        if (/freshman/.test(r)) assert.equal(w,'1,000');
        if (/4th-year/.test(r)) assert.equal(w,'4,000');
        if (/6th-year/.test(r)) assert.equal(w,'9,000');
    }
    assert.ok(new Set(rows.map(r=>r.match(/Standing & Age: ([^,]+)/)[1])).size>1, 'each row rolls its own standing');
    assert.throws(()=>compileCast({format:'cast-generator/1',id:'bad',generators:{a:list(['x']),s:{type:'switch',on:'nope',cases:[],default:''}},layout:['{s}']}),/on must name a generator/);
});

// ---- References back into a group, and size bounds ----
test('"two of them", "the other two" and "each of them" describe the people already asked for',()=>{
    const p=compiled.read('Four anthro canine students walk in. Two of them are between ages 21 and 24. The other two are between ages 28 and 30. Each of them is a freshman.');
    assert.equal(p.length,4);
    assert.deepEqual(p.map(x=>x.ageRange),[[21,24],[21,24],[28,30],[28,30]]);
    for(const x of p){assert.ok(x.contains.standingAge.includes('freshman'));assert.deepEqual([...x.species.forms],['anthro'])}
});
test('a list of species after "they" gives one to each person, in order',()=>{
    let p=compiled.read('Four anthro canines walk in. They are a rottweiler, a Leonberger, a red wolf and an arctic wolf.');
    assert.equal(p.length,4);
    assert.deepEqual(p.map(x=>[...x.species.names]),[['rottweiler'],['Leonberger'],['red wolf'],['arctic wolf']]);
    p=compiled.read('Two anthro canines walk in. One is a rottweiler, the other is a red wolf.');
    assert.deepEqual(p.map(x=>[...x.species.names]),[['rottweiler'],['red wolf']]);
    p=compiled.read('Four anthro canines walk in. Two of them are wolves. The other two are a rottweiler and a Leonberger.');
    assert.deepEqual(p.map(x=>[...x.species.names].sort()),[['arctic wolf','red wolf'],['arctic wolf','red wolf'],['rottweiler'],['Leonberger']]);
    p=compiled.read('Three anthro canines. The first two are rottweilers. The third is a red wolf.');
    assert.deepEqual(p.map(x=>[...x.species.names]),[['rottweiler'],['rottweiler'],['red wolf']]);
    for(const seed of seeds){const rows=requested(roll(compiled,'Two anthro canines walk in. One is a rottweiler, the other is a red wolf.',seed));assert.equal(rows.length,2);checkRow(rows[0],['rottweiler'],'anthro');checkRow(rows[1],['red wolf'],'anthro')}
});
test('"these are my roommates" and "those two" point back instead of adding people',()=>{
    let p=compiled.read('Two anthro wolves walk in. These are my roommates. Those two are both freshmen.');
    assert.equal(p.length,2);
    for(const x of p){assert.equal(x.tier,'student');assert.ok(x.contains.standingAge.includes('freshman'))}
    p=compiled.read('Four anthro canines. Two of them are rottweilers, and those two are aged 22 to 23. The other two of them, the bigger roommates, are red wolves.');
    assert.equal(p.length,4);
    assert.deepEqual(p.map(x=>[...x.species.names]),[['rottweiler'],['rottweiler'],['red wolf'],['red wolf']]);
    assert.deepEqual(p.map(x=>x.ageRange||null),[[22,23],[22,23],null,null]);
});
function sizedFixture(){
    const cfg=fixture(),g=cfg.generators;
    const lines=[];
    for(let h=66;h<=96;h+=2)for(const w of [2000,4000,6000,8000,10000,12000]){if(Math.abs((h-66)/30-(w-2000)/10000)<0.35)lines.push(w.toLocaleString('en-US')+' lb, '+Math.floor(h/12)+' ft'+(h%12?' '+(h%12)+' in':'')+' tall, 4 ft wide')}
    g.anthroSize=list(lines);
    g.anthroBody={type:'body',source:'anthroSize'};
    g.feralSize=list(['60,000 lb, 9 ft tall, 12 ft wide','90,000 lb, 11 ft tall, 14 ft wide','150,000 lb, 13 ft tall, 16 ft wide']);
    g.feralBody={type:'body',source:'feralSize'};
    g.speciesanthro.expand=Object.fromEntries(Object.keys(g.speciesanthro.items).map(s=>[s,s+' | Body: {anthroBody}']));
    g.speciesferal.expand=Object.fromEntries(Object.keys(g.speciesferal.items).map(s=>[s,s+' | Body: {feralBody}']));
    cfg.requests.sizeBounds={populations:{student:['students','undergraduates'],faculty:['professors']}};
    cfg.requests.fields.push({match:'\\b7\\s*(?:ft|feet)\\b',contains:{anthroSize:'7 ft tall'}});
    return {cfg,lines};
}
const bodyOf=line=>{const m=/Body: ([\d,]+) lb, (\d+) ft(?: (\d+) in)? tall/.exec(line);return m&&{w:Number(m[1].replace(/,/g,'')),h:Number(m[2])+Number(m[3]||0)/12}};
test('height and weight bounds keep requested rows inside them',()=>{
    const {cfg}=sizedFixture(),c=compileCast(cfg);
    for(const [message,ok] of [
        ['An anthro wolf student at least 7 ft tall.',b=>b.h>=7],
        ['An anthro wolf student, 7 feet tall at minimum.',b=>b.h>=7],
        ['An anthro wolf student under 4,000 lb.',b=>b.w<=4000],
        ['An anthro wolf student between 6 and 7 ft tall.',b=>b.h>=6&&b.h<=7],
        ['An anthro wolf student, 7ft+ and over 9,000 lb.',b=>b.h>=7&&b.w>=9000],
    ]){
        const heights=new Set();
        for(const seed of seeds){const r=requested(roll(c,message,seed));assert.equal(r.length,1,message);const b=bodyOf(r[0]);assert.ok(b&&ok(b),message+': '+r[0]);heights.add(b.h)}
        if(/minimum|least/.test(message))assert.ok(heights.size>1,'a minimum is not an exact height: '+message);
    }
});
test('"taller than 90% of students" is measured against the tier\'s own rows, and a weight no roll meets is the weight asked',()=>{
    const {cfg}=sizedFixture(),c=compileCast(cfg);
    const plain=[];
    for(let i=0;i<300;i++){const r=requested(roll(c,'An anthro wolf student.','plain-'+i))[0];plain.push(bodyOf(r).h)}
    plain.sort((a,b)=>a-b);
    const p80=plain[Math.floor(plain.length*0.8)];
    for(const seed of seeds){
        const b=bodyOf(requested(roll(c,'An anthro wolf student taller and fatter than 90% of students.',seed))[0]);
        assert.ok(b.h>=p80,'taller than most: '+b.h);
        // what the player gives replaces the roll: past every listed weight, the body is the one asked
        const f=bodyOf(requested(roll(c,'A feral wolf student over 500,000 lb.',seed))[0]);
        assert.equal(f.w,500000);
        assert.ok([9,11,13].includes(f.h),'his height is rolled from the lines: '+f.h);
    }
    const p=c.read('Two anthro wolf students. Both are bigger than most students.');
    assert.equal(p.length,2);
    for(const x of p)assert.deepEqual(x.bounds.pct,{hAbove:0.5,wAbove:0.5});
});
test('"as tall and as fat as an undergrad can get" and other limits roll the very top of that tier',()=>{
    const {cfg}=sizedFixture(),c=compileCast(cfg);
    for(const message of [
        'An anthro wolf student, as tall and as fat of an anthro as a sophomore can get.',
        'An anthro wolf student; as tall and as fat as an undergraduate can get.',
        'An anthro wolf student who hits the limits for height and weight for undergraduates.',
        'An anthro wolf student; max undergraduate height and weight.',
        'An anthro wolf student; height and weight: student max.',
        'An anthro wolf student, the tallest, fattest undergrad possible.',
        'An anthro wolf student, as big as they come.',
    ])for(const seed of seeds){const b=bodyOf(requested(roll(c,message,seed))[0]);assert.deepEqual(b,{w:12000,h:8},message)}
    // one dimension alone: only that one is at the top
    for(const seed of seeds){const b=bodyOf(requested(roll(c,'An anthro wolf student, as tall as possible.',seed))[0]);assert.equal(b.h,8)}
    // a number after "maximum" is a bound, a word that names no population is not a limit, and comparisons are not limits
    assert.equal(c.read('An anthro wolf student, as big as a house.')[0].bounds,undefined);
    assert.equal(c.read('An anthro wolf student, maximum wolf size.')[0].bounds,undefined);
    assert.notEqual(c.read('An anthro wolf student, maximum height 7 ft.')[0].bounds?.pct?.hAbove,1);
});
test('a cast\'s size words and "fatter than average" ask for more than the median',()=>{
    const {cfg}=sizedFixture();
    cfg.requests.sizeBounds.words=[{match:"(?<![\\w'’-])(?:(?:quite|very)\\s+)*fat(?![\\w'’-])(?!\\s+play\\b)",pct:{wAbove:0.5}}];
    const c=compileCast(cfg);
    const plain=[];
    for(let i=0;i<300;i++)plain.push(bodyOf(requested(roll(c,'An anthro wolf student.','m-'+i))[0]).w);
    plain.sort((a,b)=>a-b);
    const median=plain[Math.floor(plain.length/2)];
    for(const message of ['An anthro wolf student, quite fat.','An anthro wolf student fatter than average.'])
        for(const seed of seeds)assert.ok(bodyOf(requested(roll(c,message,seed))[0]).w>=median,message);
    assert.equal(c.read('An anthro wolf student into fat play.')[0].bounds,undefined);
});
test('numbered blocks: "The first roommate: … (he\'s an anthro X) … Freshman. Age between …" each describe one person',()=>{
    const msg=[
        'OOC: Player is a freshman in the lottery. Generate 3 character cards for his roommates.',
        'The first roommate: freshman. Is aged between 26 and 32 (he\'s an anthro rottweiler).',
        'The second roommate: age between 21 and 24. They\'re an anthro red wolf.',
        'The third roommate: he\'s feral, a freshman. He is an arctic wolf.',
    ].join('\n\n');
    const p=compiled.read(msg,'Player');
    assert.equal(p.length,3);
    assert.deepEqual(p.map(x=>[...x.species.names]),[['rottweiler'],['red wolf'],['arctic wolf']]);
    assert.deepEqual(p.map(x=>x.ageRange||null),[[26,32],[21,24],null]);
    assert.ok(p[0].contains.standingAge.includes('freshman'));
    assert.ok(p[2].contains.standingAge.includes('freshman'));
    assert.deepEqual([...p[2].species.forms],['feral']);
    // the player's own name is not a newcomer
    assert.equal(compiled.read('Player is a freshman. Two anthro wolves walk in.','Player').length,2);
    // "he's talking to a hyena" is someone else
    assert.equal(compiled.read("Two anthro wolves walk in. The first one: he's talking to a hyena.").length,3);
});
test('"taller than 90% of his breed" is measured against his own species',()=>{
    const {cfg}=sizedFixture(),g=cfg.generators;
    g.smallSize=list(['2,000 lb, 5 ft 6 in tall, 3 ft wide','2,500 lb, 5 ft 8 in tall, 3 ft wide','3,000 lb, 5 ft 10 in tall, 3 ft wide','3,500 lb, 6 ft tall, 3 ft wide']);
    g.smallBody={type:'body',source:'smallSize'};
    g.speciesanthro.expand.rottweiler='rottweiler | Body: {smallBody}';
    const c=compileCast(cfg);
    for(const seed of seeds){
        const b=bodyOf(requested(roll(c,'An anthro rottweiler student, taller and heavier than 90% of his breed.',seed))[0]);
        assert.ok(b.h>=5+10/12&&b.w>=3000,'his own breed: '+JSON.stringify(b));
        const w=bodyOf(requested(roll(c,'An anthro rottweiler student who weighs >90% more than the average for his breed.',seed))[0]);
        assert.ok(w.w>=3000,'"90% more than the average for his breed": '+w.w);
    }
});
test('a group described before anyone in it is named is filled by the names that follow',()=>{
    // what's said about "all 4 of them" before the breeds are given goes to every one of them
    const msg=['Out of character: my housing lottery assignment is a cabin with 4 rooms and 5 roommates, including me.',
        '',
        "They're all freshmen; all 4 of them are anthros, and they're over 7 feet tall. They're all canines.",
        '',
        "It's a rottweiler, a Leonberger, a red wolf, and an arctic wolf.",
        '',
        'All I want you to do is generate character cards for them.'].join('\n');
    const p=compiled.read(msg,'James');
    assert.equal(p.length,4);
    assert.deepEqual(p.map(x=>[...x.species.names]),[['rottweiler'],['Leonberger'],['red wolf'],['arctic wolf']]);
    for(const x of p){
        assert.deepEqual([...x.species.forms],['anthro']);
        assert.equal(x.tier,'student');
        assert.ok(x.contains.standingAge.includes('freshman'));
    }
    // "Out of character" is nobody; "5 roommates, including me" is four others
    assert.equal(compiled.read('Out of character: 5 roommates, including me. They are all canines.','James').length,4);
    assert.equal(compiled.read('A cabin with 5 roommates including James. They are all canines.','James').length,4);
    // the same four counted again are not four more
    assert.equal(compiled.read('He gets a cabin with 5 roommates including himself. Generate 4 character cards for his roommates. The first roommate is a rottweiler.','James').length,4);
});
test('a list alias asks for one of its entries on top of the rolled ones',()=>{
    const cfg=fixture();
    cfg.generators.interests={type:'choose',count:2,join:', ',items:['chess','philosophy','history','boxing','wrestling','hiking','cooking','gaming']};
    cfg.rowResolution.academic=false;
    cfg.requests.rows.student=cfg.requests.rows.student+' | Interests: {interests}';
    cfg.requests.tagFields={interests:{mode:'append',patterns:['\\b(?:enjoys|has)\\s+([^.!?;\\n]+)'],aliases:{'intellectual interests':['chess','philosophy','history']}}};
    const c=compileCast(cfg);
    for(const seed of seeds){
        const r=requested(roll(c,'An anthro wolf student. Enjoys boxing and wrestling, but has intellectual interests as well.',seed))[0];
        const got=field(r,'Interests').split(', ');
        assert.equal(got.length,5,r);
        assert.ok(got.includes('boxing')&&got.includes('wrestling'));
        assert.ok(got.some(x=>['chess','philosophy','history'].includes(x)));
        assert.equal(new Set(got).size,got.length);
    }
});
test('a counted group asked for first is filled in one person at a time',()=>{
    let p=compiled.read([
        'OOC: generate 4 character cards. They will be my roommates.',
        '',
        '- 1 roommate will be an anthro freshman rottweiler. (Aged 22 to 23.)',
        '- 1 roommate will be an anthro freshman Leonberger.',
        '- 1 roommate will be an anthro freshman red wolf.',
        '- 1 roommate will be a feral freshman arctic wolf.',
    ].join('\n'),'Player');
    assert.equal(p.length,4);
    assert.deepEqual(p.map(x=>[...x.species.names]),[['rottweiler'],['Leonberger'],['red wolf'],['arctic wolf']]);
    assert.deepEqual(p.map(x=>[...x.species.forms]),[['anthro'],['anthro'],['anthro'],['feral']]);
    assert.deepEqual(p[0].ageRange,[22,23]);
    for(const x of p)assert.ok(x.contains.standingAge.includes('freshman'));
    p=compiled.read('Generate 3 cards for my roommates.\n1. An anthro rottweiler.\n2. A feral Leonberger.\n3. Another one will be a red wolf.');
    assert.deepEqual(p.map(x=>[...x.species.names]),[['rottweiler'],['Leonberger'],['red wolf']]);
    p=compiled.read('Generate 3 cards for my roommates. One will be a rottweiler, one a Leonberger and one a red wolf, all freshmen.');
    assert.deepEqual(p.map(x=>[...x.species.names]),[['rottweiler'],['Leonberger'],['red wolf']]);
    for(const x of p)assert.ok(x.contains.standingAge.includes('freshman'));
    // people who walk in after a group are still new
    assert.equal(compiled.read('Two students are here. A wolf and a fox walk in.').length,4);
    assert.equal(compiled.read('Two students are here. Another wolf walks in.').length,3);
});

test('a kind word right after a species it includes is that one person; a ranking number counts nobody',()=>{
    const compiled=compileCast(fixture());
    const names=m=>compiled.read(m).map(x=>[...x.species.names].sort());
    assert.deepEqual(names('A rottweiler dog walks in.'),[['rottweiler']]);
    assert.deepEqual(names('An arctic wolf canine walks in.'),[['arctic wolf']]);
    assert.deepEqual(names('A feral rottweiler canine walks in.'),[['rottweiler']]);
    // two breeds side by side, or joined by "and", are two people
    assert.deepEqual(names('A Leonberger rottweiler walks in.'),[['Leonberger'],['rottweiler']]);
    assert.deepEqual(names('A rottweiler and a dog walk in.'),[['rottweiler'],['Leonberger','rottweiler']]);
    // a number that ranks someone is not how many of them there are
    assert.equal(compiled.read('A tier 3 red fox walks in.').length,1);
    assert.equal(compiled.read('A level-5 red fox walks in.').length,1);
    assert.equal(compiled.read('A 4/5 red fox walks in.').length,1);
    assert.equal(compiled.read('Three red foxes walk in.').length,3);
    assert.equal(compiled.read('Three tier-2 red foxes walk in.').length,3);
});
test('a cast can name details of its own for the AI reader',async()=>{
    const {readSystem}=await import('../read.js');
    const plain=readSystem('James','');
    assert.ok(plain.includes('his name if given, written as "named" and the name (named Sam), even when his label is that name; and each of his traits'));
    assert.ok(!plain.includes('{details}')&&!plain.includes('{player}'));
    const extra=readSystem('James','his tier as a word.');
    assert.ok(extra.includes('his name if given, written as "named" and the name (named Sam), even when his label is that name; his tier as a word; and each of his traits'));
});

test('a roll can mark its row so the body measures on that row scale, and a part can show only on marked rows',()=>{
    const shape={type:'body',fits:{parts:[
        {part:'asshole',takes:'hole',size:{width:0.13},scale:{big:2}},
        {part:'tongue',takes:'cover',size:{height:0.13},when:'big'},
        {part:'ordinary burp',takes:'gas',per:0.5,scale:{big:1.5}},
    ]}};
    const make=kind=>compileCast({format:'cast-generator/1',id:'marks',name:'Marks',player:{height:5},
        generators:{shape,w:list(['3000']),body:{type:'body',like:'shape',weight:'w',density:40,width:0.6,length:0.5},
            kind:{type:'list',items:[kind],...(kind==='big'?{marks:['big']}:{})}},
        layout:[{repeat:2,item:'{kind} | {body}'}]});
    const plain=make('plain').render(seededRandom('m')).split('\n'), big=make('big').render(seededRandom('m')).split('\n');
    for(const line of plain)assert.ok(!/tongue/.test(line),line);
    for(const line of big)assert.match(line,/tongue covers/);
    assert.notEqual(big[0].match(/asshole [^,]+/)[0],plain[0].match(/asshole [^,]+/)[0]);
    assert.throws(()=>compileCast({format:'cast-generator/1',id:'bad',generators:{x:{type:'list',items:['a'],marks:'big'}},layout:['{x}']}),/marks must be a list/);
});

test('a weight written in front of who it describes is his weight, and a role that cannot be that size gives way',()=>{
    const f=fixture();f.requests.sizeBounds={populations:{student:['students'],faculty:['professors']},words:[]};
    const compiled=compileCast(f);
    for(const m of ['A 60,000lb feral rottweiler walks in.','One is a 35,000 lb red fox.','A feral 9,000 lb Leonberger walks in.']){
        const p=compiled.read(m);
        assert.equal(p.length,1,m);
        const n=Number(m.match(/([\d,]+)\s*lb/)[1].replace(/,/g,''));
        assert.deepEqual([p[0].bounds.wMin,p[0].bounds.wMax],[n,n],m);
    }
    for(const m of ['He carries 500 lb of gear for a rottweiler.'])
        assert.ok(!(compiled.read(m)[0]?.bounds?.wMin===500&&compiled.read(m)[0]?.bounds?.wMax===500),m);
});

// ---- Requests the AI has read: one description per person ----
import { parseRead } from '../read.js';
const rollRead=(c,requested,seed='test',message='',encounterPool='full')=>c.render(seededRandom(seed),{player:'Player'},{message,encounterPool,requested});
test('the AI\'s list reads back as one person per line, and NONE as nobody',()=>{
    assert.deepEqual(parseRead('NONE'),[]);
    assert.deepEqual(parseRead('<think>they say "you guys"; nobody new</think>\nNONE'),[]);
    assert.deepEqual(parseRead('- [roommate 1 of 2] dog, freshman\n- [roommate 2 of 2] dog, freshman'),
        [{who:'roommate 1 of 2',text:'dog, freshman'},{who:'roommate 2 of 2',text:'dog, freshman'}]);
    assert.deepEqual(parseRead('Here you go:\n1. **[the stranger]** an anthro wolf\n2) [professor]: feral'),
        [{who:'the stranger',text:'an anthro wolf'},{who:'professor',text:'feral'}]);
    assert.throws(()=>parseRead('I think the player wants some dogs.'));
});
test('a read request rolls one row per described person, whatever words the message used',()=>{
    const cfg=fixture();
    for(const t of Object.keys(cfg.requests.rows))cfg.requests.rows[t]=cfg.requests.rows[t].replace('Requested {i} ('+t+')','Requested {i} ('+t+'; {who})');
    const withWho=compileCast(cfg);
    for(const seed of seeds.slice(0,8)){
        const rows=requested(rollRead(withWho,[
            {who:'roommate 1 of 3',text:'dog, freshman, over 7 feet tall'},
            {who:'roommate 2 of 3',text:'a rottweiler or a Leonberger, feral'},
            {who:'the stranger',text:''},
        ],seed,'Eugh, you guys stink. Five people including me.'));
        assert.equal(rows.length,3,rows.join('\n'));
        assert.match(rows[0],/^(?:Requested|Newcomer) 1 \(student; roommate 1 of 3\)/);
        assert.match(field(rows[0],'Default'),/(rottweiler|Leonberger)$/);
        assert.match(rows[0],/Standing: freshman|freshman, age/);
        assert.match(field(rows[1],'Default'),/^feral (rottweiler|Leonberger)$/);
        assert.match(rows[2],/^Requested 3 \([a-z]+; the stranger\)/);
    }
    // the narrower kind named beside a broader one is the one asked for; a group's kinds copied
    // onto each member's line go one each, in order; "or" leaves either
    for(const seed of seeds.slice(0,8)){
        let rows=requested(rollRead(compiled,[{who:'a',text:'anthro dog; Leonberger; freshman'}],seed));
        assert.equal(field(rows[0],'Default'),'anthro Leonberger');
        rows=requested(rollRead(compiled,[1,2].map(n=>({who:'roommate '+n,text:'anthro dog; there should be a rottweiler and a Leonberger'})),seed));
        assert.deepEqual(rows.map(r=>field(r,'Default')),['anthro rottweiler','anthro Leonberger']);
        rows=requested(rollRead(compiled,[{who:'a',text:'a rottweiler or a red fox, anthro'}],seed));
        assert.match(field(rows[0],'Default'),/^anthro (rottweiler|red fox)$/);
    }
    // read as asking for nobody: no Requested rows, whatever the message says
    assert.equal(requested(rollRead(compiled,[],'test','A rottweiler walks in.')).length,0);
    // quiet scene, nobody asked for: no dice at all
    const adaptive=compileCast({...cast,adaptiveDice:{version:1,openLayout:cast.layout.map((_,i)=>i)}});
    assert.equal(rollRead(adaptive,[],'test','A rottweiler walks in.','quiet'),'');
    assert.equal(requested(rollRead(adaptive,[{who:'newcomer',text:'rottweiler'}],'test','','quiet')).length,1);
});
if(process.env.CAST_FILE&&JSON.parse(readFileSync(process.env.CAST_FILE,'utf8')).requests?.rows?.student){
    const actual=compileCast(JSON.parse(readFileSync(process.env.CAST_FILE,'utf8')));
    test('exported cast: a requested trait joins a rolled list and takes a single roll\'s place',()=>{
        const line='anthro husky; freshman; 25 years old; majoring in Enchanting; temperament: grumpy and sly; favorite kinks: diaper play; interests: boxing and wrestling; dominant style: rough. Over 7 feet tall';
        for(const seed of seeds.slice(0,12)){
            const r=requested(rollRead(actual,[{who:'roommate',text:line}],seed,'','quiet'))[0];
            const kinks=field(r,'Favorite kinks').replace(/ \(his favorites.*$/,'').split(/, | and /).map(k=>k.replace(/ at all hours .*$/,''));
            assert.equal(kinks.length,4,r.slice(0,400));
            assert.ok(kinks.includes('diaper play'));
            const temp=field(r,'Temperament').split(/, | and /);
            assert.ok(temp.length>=4&&temp.includes('grumpy')&&temp.includes('sly'),field(r,'Temperament'));
            const interests=field(r,'Interests').split(/, | and /);
            assert.ok(interests.length>=4&&interests.includes('boxing')&&interests.includes('wrestling'));
            assert.ok(/(?:^|, | and )rough$/.test(field(r,'Dom')),field(r,'Dom'));
            assert.equal(field(r,'Age'),'25');
            assert.equal(field(r,'Field'),'Enchanting');
        }
    });
    test('exported cast: "anthro dog; Samoyed" is a Samoyed, and a group\'s breeds go one each',()=>{
        const base='freshman; wiping level of 4; interests: wrestling and boxing; extremely fat; over 7 feet tall';
        const breeds=['Samoyed','doberman','golden retriever','husky'];
        const want=['anthro Samoyed','anthro Doberman','anthro golden retriever','anthro Siberian husky'];
        const shapes=[
            breeds.map((b,i)=>({who:`roommate ${i+1} of 4`,text:`anthro dog; ${b}; ${base}`})),
            breeds.map((b,i)=>({who:`roommate ${i+1} of 4`,text:`anthro ${b}; ${base}`})),
            [1,2,3,4].map(i=>({who:`roommate ${i} of 4`,text:`anthro dog; ${base}; there should be a Samoyed, a doberman, a golden retriever, and a husky`})),
        ];
        for(const req of shapes)for(const seed of seeds.slice(0,16))
            assert.deepEqual(requested(rollRead(actual,req,seed,'','quiet')).map(r=>field(r,'Default').replace(/ (?:hellhound|cosmic cat)$/,'')),want);
    });
    test('exported cast: a wiping level or an age written with a colon still lands',()=>{
        const want={1:/^wipes his butt/,2:/^doesn't wipe, lightly/,3:/^doesn't wipe, and it builds up/,4:/^doesn't wipe, and it's packed in/};
        for(const [lv,re] of Object.entries(want))for(const form of [`wiping level ${lv}`,`wiping level of ${lv}`,`wiping level: ${lv}`,`wiping: level ${lv}`,`wiping: ${lv}`])
            for(const seed of seeds.slice(0,6)){
                const r=requested(rollRead(actual,[{who:'r',text:`anthro Samoyed; freshman; ${form}; age: 25`}],seed,'','quiet'))[0];
                assert.match(field(r,'Wiping')||'',re,`${form}: ${field(r,'Wiping')}`);
                assert.equal(field(r,'Age'),'25');
            }
    });
    test('exported cast: a cosmic cat or hellhound described across a line is one creature on its base',()=>{
        const cases=[
            ['feral cheetah; maximum void cosmic cat; senior',/^feral cheetah cosmic cat$/,/^\[void cosmic cat[^\]]*Maximum Cosmic Cat/],
            ['feral cheetah cosmic cat; void; maximum',/^feral cheetah cosmic cat$/,/^\[void cosmic cat[^\]]*Maximum Cosmic Cat/],
            ['feral striped hyena; maximum mire hellhound',/^feral striped hyena hellhound$/,/^\[mire hellhound[^\]]*Maximum Hellhound/],
            ['anthro Doberman; fire hellhound; strong',/^anthro Doberman hellhound$/,/^\[fire hellhound[^\]]*strong power/],
        ];
        for(const [text,body,power] of cases)for(const seed of seeds.slice(0,8)){
            const r=requested(rollRead(actual,[{who:'r',text}],seed,'','quiet'))[0];
            assert.match(field(r,'Default'),body,`${text}: ${field(r,'Default')}`);
            assert.match(field(r,'Cosmic cat')||field(r,'Hellhound')||'',power,`${text}: ${(field(r,'Cosmic cat')||field(r,'Hellhound')||'').slice(0,120)}`);
        }
    });
    test('exported cast: four requested dogs come out as four dogs, freshmen, over 7 ft',()=>{
        const line='dog, freshman, wiping level of 4, enjoys wrestling and boxing as interests, extremely fat, over 7 feet tall';
        for(const seed of seeds){
            const rows=requested(rollRead(actual,[1,2,3,4].map(n=>({who:`roommate ${n} of 4`,text:line})),seed,'','quiet'));
            assert.equal(rows.length,4);
            for(const r of rows){
                assert.match(r,/^(?:Requested|Newcomer) \d \(student; roommate \d of 4\)/);
                const body=r.match(/(Anthro|Feral): [\d,]+ lb, (\d+) ft(?: (\d+) in)?/);
                assert.ok(body&&(+body[2]*12+ +(body[3]||0))>84,r.slice(0,300));
                assert.ok(/Standing: freshman/.test(r),r.slice(0,300));
                assert.ok(/packed in/.test(field(r,'Wiping')||''),r.slice(0,300));
            }
        }
    });
    const rawCast=JSON.parse(readFileSync(process.env.CAST_FILE,'utf8'));
    if(rawCast.generators.hhMark&&rawCast.generators.ccMark){
        const hhAble=new Set(keys(rawCast.generators.hellhoundBase)),ccAble=new Set(keys(rawCast.generators.cosmicCatBase));
        test('exported cast: a hellhound is 2% of any non-magical canine, fox or hyena, a cosmic cat 2% of any wild feline',()=>{
            let hh=0,hhRows=0,cc=0,ccRows=0;
            for(let i=0;i<1500;i++)for(const line of actual.render(seededRandom('mark-'+i),{player:'Player'},{message:'',encounterPool:'full'}).split('\n').filter(s=>/^(?:Student|Faculty) \d/.test(s))){
                const d=field(line,'Default'),sp=d.replace(/^(?:anthro|feral) /,'').replace(/ (?:hellhound|cosmic cat)$/,'');
                if(/ hellhound$/.test(d))assert.ok(hhAble.has(sp),d);
                if(/ cosmic cat$/.test(d))assert.ok(ccAble.has(sp),d);
                if(hhAble.has(sp)){hhRows++;if(/ hellhound$/.test(d)){hh++;assert.ok(field(line,'Hellhound'),line.slice(0,200))}}
                if(ccAble.has(sp)){ccRows++;if(/ cosmic cat$/.test(d)){cc++;assert.ok(field(line,'Cosmic cat'),line.slice(0,200))}}
            }
            assert.ok(hh/hhRows>0.008&&hh/hhRows<0.035,`hellhounds ${hh}/${hhRows}`);
            assert.ok(cc/ccRows>0.008&&cc/ccRows<0.035,`cosmic cats ${cc}/${ccRows}`);
        });
        test('exported cast: each hellhound tier draws 1 to 5 looks, powers and battle powers, the grounded ones below Strong',()=>{
            const T=['light','moderate','strong','extreme','maximum'];
            const seg=(h,a,b)=>{const i=h.indexOf(a);const rest=h.slice(i+a.length);return rest.slice(0,rest.search(b)).split('; ')};
            for(const type of ['fire','shadow','iron','mire','thunder'])for(let t=0;t<5;t++)for(const seed of seeds.slice(0,6)){
                const r=requested(rollRead(actual,[{who:'r',text:`anthro Samoyed; ${T[t]} ${type} hellhound`}],seed,'','quiet'))[0];
                assert.match(field(r,'Default'),/^anthro Samoyed hellhound$/);
                const h=field(r,'Hellhound');
                assert.ok(h.startsWith('['+type+' hellhound'),h.slice(0,80));
                const Ty=type[0].toUpperCase()+type.slice(1);
                for(const [part,a,b] of [['Looks','Looks: ',/\. Powers: /],['Powers','Powers: ',/\. (?:Minor magic talent|Battle mode)/],['Battle',/Battle mode, [^:]*: he /.exec(h)?.[0]||'In battle mode he also ',/\. Hellhound nature/]]){
                    const got=seg(h,a,b);
                    assert.equal(got.length,t+1,`${type} ${T[t]} ${part}: ${got.join(' / ')}`);
                    if(t<2){const grounded=keys(rawCast.generators['hh'+Ty+part+'Light']);for(const x of got)assert.ok(grounded.some(b=>x.startsWith(b)),`${type} ${T[t]} ${part}: ${x}`)}
                }
                if(t===4)assert.match(h,/Battle mode, instantly:/);
            }
        });
        if(rawCast.generators.hhMireLight.marks)test('exported cast: a mire hellhound\'s oversized parts and plentiful output are in his measurements',()=>{
            for(const seed of seeds.slice(0,8)){
                const rows=requested(rollRead(actual,[{who:'a',text:'anthro Samoyed; strong mire hellhound; 7 ft tall; 5400 lb'},{who:'b',text:'anthro Samoyed; strong fire hellhound; 7 ft tall; 5400 lb'}],seed,'','quiet'));
                assert.match(field(rows[0],'Anthro'),rawCast.scale?/Scale: (?:H\d+a\/)?W\d+a\+mire$/:/tongue /);
                assert.ok(!/tongue |\+mire/.test(field(rows[1],'Anthro')));
                assert.match(field(rows[0],'Hellhound'),/^\[mire hellhound/);
            }
        });
        if(rawCast.generators.major?.drop?.cosmic)test('exported cast: a cosmic cat rolls no magical major, program, field, staff division or hobby, and his field holds only his own facts',()=>{
            const magic=new RegExp('(?:'+[...new Set(['major','mastersProgram','doctoralProgram','staffDivision','facultyField','interests','interestsFeral'].flatMap(k=>rawCast.generators[k].drop.cosmic))].map(x=>x.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('|')+')');
            let cats=0;
            for(let i=0;i<60;i++)for(const text of ['feral cheetah; cosmic cat','anthro snow leopard; strong solar cosmic cat']){
                const r=requested(rollRead(actual,[{who:'r',text}],'cc'+i,'','quiet'))[0];
                const fields=['Undergrad Field',"Master's Field",'Doctoral Field','Staff Division','Interests'].map(k=>field(r,k)||'').join(' | ');
                assert.ok(!magic.test(fields),fields);
                const cc=field(r,'Cosmic cat');assert.ok(cc&&!/fallback|Ages like anyone|As an? \w+ cosmic cat:|shown in/.test(cc),cc);cats++;
            }
            assert.ok(cats>=100);
        });
        if(/dark energy/.test(rawCast.requests.readDetails||''))test('exported cast: "wiping level 4" beside a tier is no tier, and a requested cosmic cat comes out whole however the reader writes him',()=>{
            const lines=[
                ['the cheetah','feral; cheetah; freshman; wiping level: 4; 35,000 lb; maximum void cosmic cat; favorite kinks: diaper play'],
                ['the freshman feral cheetah','cheetah; feral; student: freshman; wiping level 4; 35,000lb; maximum dark energy cosmic cat; favorite kinks: diapers'],
                ['the dark energy cheetah','feral; freshman; wiping level: 4; 35,000lb; maximum; sagging brown diaper; kinks: diaper kink'],
                ['the cheetah','species: cheetah; anthro or feral: feral; student: freshman; wiping level: 4; weight: 35,000 lb; maximum void cosmic cat; favorite kinks: diaper play'],
                ['the cheetah','freshman feral cheetah; wiping level 4; 35,000lb feral maximum dark energy cheetah; has a diaper kink'],
                ['the cheetah','wiping level 4; dark energy cosmic cat; maximum; 35,000 lb; feral cheetah'],
            ];
            for(const [who,text] of lines)for(const seed of seeds.slice(0,6)){
                const r=requested(rollRead(actual,[{who,text}],seed,'','open'))[0];
                assert.ok(!/MISMATCH/.test(r),`${text}: ${r.slice(0,200)}`);
                assert.equal(field(r,'Default'),'feral cheetah cosmic cat',text);
                assert.match(field(r,'Cosmic cat'),/^\[void cosmic cat[^\]]*Maximum Cosmic Cat/,text);
                assert.match(field(r,'Feral'),/^35,000 lb/,text);
                assert.match(field(r,'Feral'),rawCast.scale?/; Scale: (?:H\d+f\/)?W\d+f$/:/sitting or lying on him covers all of him/,text);
                const kinks=field(r,'Favorite kinks').replace(/ \(his favorites.*$/,'');
                if(/diaper/.test(text)){assert.match(kinks,/diaper play(?: at all hours [^,]*)?$/,text);assert.equal(kinks.split(/, | and /).length,4,kinks)}
                else assert.equal(kinks.split(/, | and /).length,3,kinks);
                assert.match(field(r,'Wiping'),/packed/,text);
            }
        });
        if(/dark energy/.test(rawCast.requests.readDetails||''))test('exported cast: a dating pair each roll as themselves, a cosmic cat and a hellhound, with their bare kinks added',()=>{
            for(const seed of seeds.slice(0,8)){
                const [a,b]=requested(rollRead(actual,[
                    {who:'the cheetah, 1 of 2',text:'freshman; feral; cheetah; wiping level 4; 23,000lb; maximum dark energy cosmic cat; diaper kink; relationship: dating the rottweiler'},
                    {who:'the rottweiler, 2 of 2',text:'feral rottweiler; freshman; wiping level: 4; 65,000 lb; maximum mire hellhound; absolutely reeks; dating the cheetah; knew him before attending'}],seed,'','open'));
                assert.equal(field(a,'Default'),'feral cheetah cosmic cat');
                assert.match(field(a,'Cosmic cat'),/^\[void cosmic cat[^\]]*Maximum Cosmic Cat/);
                assert.match(field(a,'Feral'),/^23,000 lb/);
                if(rawCast.requests.tagFields.feralKinks.patterns.some(x=>x.includes('lovers?')))assert.match(field(a,'Favorite kinks'),/diaper play(?: at all hours [^,(]*)? \(his favorites/);
                assert.equal(field(b,'Default'),'feral rottweiler hellhound');
                assert.match(field(b,'Hellhound'),/^\[mire hellhound[^\]]*Maximum Hellhound/);
                assert.match(field(b,'Feral'),/^65,000 lb/);
            }
        });
        if(/dark energy/.test(rawCast.requests.readDetails||''))test('exported cast: a cosmic cat or hellhound named by subtype or type alone is one',()=>{
            const cases=[
                ['feral maximum dark energy cheetah; 35,000 lb',/^feral cheetah cosmic cat$/,/^\[void cosmic cat[^\]]*Maximum Cosmic Cat/],
                ['feral cheetah; maximum dark energy',/^feral cheetah cosmic cat$/,/^\[void cosmic cat[^\]]*Maximum Cosmic Cat/],
                ['anthro maximum mire rottweiler',/^anthro rottweiler hellhound$/,/^\[mire hellhound[^\]]*Maximum Hellhound/],
                ['feral Samoyed; fire; extreme',/^feral Samoyed hellhound$/,/^\[fire hellhound[^\]]*extremely powerful/],
            ];
            for(const [text,body,power] of cases)for(const seed of seeds.slice(0,6)){
                const r=requested(rollRead(actual,[{who:'r',text}],seed,'','quiet'))[0];
                assert.match(field(r,'Default'),body,`${text}: ${field(r,'Default')}`);
                assert.match(field(r,'Cosmic cat')||field(r,'Hellhound')||'',power,text);
            }
            for(const seed of seeds.slice(0,6)){
                const r=requested(rollRead(actual,[{who:'r',text:'anthro husky with fire-red fur'}],seed,'','quiet'))[0];
                assert.equal(actual.read('An anthro husky with fire-red fur walks in.','Player')[0].contains.hhMark,undefined);
            }
        });
        test('exported cast: weights written in front of the animal land, whatever role the dice first pick',()=>{
            const req=[{who:'1 of 2',text:'35,000lb feral maximum dark energy cheetah'},{who:'2 of 2',text:'60,000lb feral maximum mire hellhound rottweiler'}];
            for(const seed of seeds.slice(0,10)){
                const rows=requested(rollRead(actual,req,seed,'','quiet'));
                assert.match(field(rows[0],'Feral'),/^3[45],\d{3} lb/,rows[0].slice(0,200));
                assert.match(field(rows[1],'Feral'),/^(?:59|60|61),\d{3} lb/,rows[1].slice(0,200));
            }
        });
        test('exported cast: tiers asked for by number, and a wiping level that is not a tier',()=>{
            const one=m=>{const p=actual.read(m,'Player');assert.equal(p.length,1,m);return p[0]};
            assert.deepEqual(one('A tier 3 fire hellhound walks in.').contains.hellhoundTraits.sort(),['fire','strong']);
            assert.deepEqual(one('A level-5 cosmic cat walks in.').contains.cosmicCatTraits,['maximum']);
            assert.deepEqual(one('A 4/5 hellhound walks in.').contains.hellhoundTraits,['extreme']);
            assert.deepEqual(one('A Samoyed hellhound (2) walks in.').contains.hellhoundTraits,['moderate']);
            assert.deepEqual(one('A light fire hellhound walks in.').contains.hellhoundTraits.sort(),['fire','light']);
            const w=one('A Samoyed hellhound with a wiping level of 4 walks in.');
            assert.deepEqual([...w.species.names],['Samoyed']);
            assert.equal(w.contains.hellhoundTraits,undefined);
            assert.deepEqual(w.contains.hhMark,['hellhound']);
            const both=one('A Samoyed hellhound, wiping level 4, tier 2, walks in.');
            assert.deepEqual(both.contains.hellhoundTraits,['moderate']);
            assert.equal(one('A Samoyed walks in.').contains.hhMark,undefined);
            assert.deepEqual([...one('A light gray wolf hellhound walks in.').species.names],['gray wolf']);
            assert.equal(one('A light gray wolf hellhound walks in.').contains.hellhoundTraits,undefined);
        });
    }
}

test('a read description that names no species, or only a wider kind, takes his species from his own label',()=>{
    const c=compileCast(fixture());
    for(const seed of seeds){
        const [a]=requested(rollRead(c,[{who:'the Leonberger',text:'feral; freshman'}],seed));
        checkRow(a,['Leonberger'],'feral');
        const [b]=requested(rollRead(c,[{who:'the arctic wolf, 1 of 2',text:'canine; anthro; freshman'}],seed));
        checkRow(b,['arctic wolf'],'anthro');
        // the description's own species stands against a label that names another
        const [d]=requested(rollRead(c,[{who:'the Leonberger',text:'red fox; feral'}],seed));
        checkRow(d,['red fox'],'feral');
    }
    // someone named by another person is not that person's species
    const seen=new Set();
    for(let i=0;i<40;i++)for(const who of ["the Leonberger's roommate",'roommate of the Leonberger'])
        seen.add(field(requested(rollRead(c,[{who,text:'feral; canine'}],'lab'+i))[0],'Default'));
    assert.ok(seen.size>1,[...seen].join(', '));
});

test('a bare maximum after a size starts the next phrase when words follow it in that phrase',()=>{
    const f=fixture();f.requests.sizeBounds={populations:{student:['students'],faculty:['professors']},words:[]};
    const c=compileCast(f);
    const b=m=>c.read(m).map(p=>p.bounds).filter(Boolean)[0];
    assert.deepEqual([b('A feral rottweiler, 35,000 lb, maximum strength.').wMin,b('A feral rottweiler, 35,000 lb, maximum strength.').wMax],[35000,35000]);
    assert.deepEqual([b('A feral rottweiler, 35,000 lb maximum.').wMin,b('A feral rottweiler, 35,000 lb maximum.').wMax],[undefined,35000]);
    // a reader line's details: "35,000 lb; maximum" is a weight and then a detail of its own
    assert.deepEqual([b('A feral rottweiler, 35,000 lb, maximum.').wMin,b('A feral rottweiler, 35,000 lb, maximum.').wMax],[35000,35000]);
    assert.deepEqual([b('A feral rottweiler, 35,000 lb max, please.').wMin,b('A feral rottweiler, 35,000 lb max, please.').wMax],[undefined,35000]);
    assert.deepEqual([b('A feral rottweiler, 9 ft tall minimum.').hMin,b('A feral rottweiler, 9 ft tall minimum.').hMax],[9,undefined]);
});

test('the reader\'s own "anthro or feral:" lead-in reads as the form it gives',()=>{
    const c=compileCast(fixture());
    for(const seed of seeds)checkRow(requested(rollRead(c,[{who:'r',text:'species: red fox; anthro or feral: feral; freshman'}],seed))[0],['red fox'],'feral');
});

test('an along part says where each part of a long body sits, in feet from its front end',()=>{
    const c=compileCast({format:'cast-generator/1',id:'along',name:'Along',player:{height:5},
        generators:{size:list(['30,000 lb, 7 ft 0 in tall, 7 ft 0 in wide, 12 ft 0 in long']),
            body:{type:'body',source:'size',fits:{label:'next to {player}',parts:[
                {part:'along his length from his nose',takes:'along',marks:[
                    {name:'head',to:{height:0.3}},
                    {name:'belly',from:{length:0.35},to:{length:0.75}},
                    {name:'tail root',at:{length:1}}]}]}}},
        layout:['{body}']});
    const out=c.render(seededRandom('a'),{player:'Pat'},{message:''});
    assert.match(out,/next to Pat: along his length from his nose \(head to 2 ft 1 in; belly from 4 ft 2 in to 9 ft; tail root at 12 ft\)$/);
    const bad=marks=>()=>compileCast({format:'cast-generator/1',id:'b',generators:{size:list(['1 lb, 1 ft 0 in tall, 1 ft 0 in wide, 1 ft 0 in long']),
        body:{type:'body',source:'size',fits:{parts:[{part:'x',takes:'along',marks}]}}},layout:['{body}']});
    assert.throws(bad([]),/marks must be a list/);
    assert.throws(bad([{name:'x',at:{length:1},to:{length:1}}]),/needs either/);
    assert.throws(bad([{name:'x',from:{length:1}}]),/without "to"/);
    assert.throws(bad([{name:'x',at:{girth:1}}]),/must be like/);
});

test('a roll leaves out its dropped items on a row carrying the mark, and only there',()=>{
    const make=kind=>compileCast({format:'cast-generator/1',id:'drop',name:'Drop',
        generators:{kind:{type:'list',items:[kind],...(kind==='odd'?{marks:['odd']}:{})},
            hobby:{type:'list',items:{'spellcraft':5,'chess':1,'running':1},drop:{odd:['spellcraft']}},
            hobbies:{type:'choose',count:2,join:'and',items:['spellcraft','alchemy','chess','running','singing'],drop:{odd:['spellcraft','alchemy']}}},
        layout:[{repeat:40,item:'{kind} | {hobby} | {hobbies}'}]});
    const odd=make('odd').render(seededRandom('d')).split('\n'), plain=make('plain').render(seededRandom('d')).split('\n');
    for(const line of odd)assert.ok(!/spellcraft|alchemy/.test(line),line);
    assert.ok(plain.some(line=>/spellcraft/.test(line)));
    assert.throws(()=>compileCast({format:'cast-generator/1',id:'bad',generators:{x:{type:'list',items:['a'],drop:{odd:'a'}}},layout:['{x}']}),/drop must be like/);
});

test('a read row keeps the reader\'s label for who he is',()=>{
    const cfg=fixture();
    for(const t of Object.keys(cfg.requests.rows))cfg.requests.rows[t]=cfg.requests.rows[t].replace('Requested {i} ('+t+')','Requested {i} ('+t+'; {who})');
    const rows=requested(rollRead(compileCast(cfg),[{who:'the Leonberger, 1 of 2',text:'feral; anthro or feral: feral'},{who:'the fox',text:'red fox'}],'w','','quiet'));
    assert.match(rows[0],/^(?:Requested|Newcomer) 1 \(student; the Leonberger, 1 of 2\)/);
    assert.match(rows[1],/^Requested 2 \(student; the fox\)/);
    checkRow(rows[0],['Leonberger'],'feral');
});

test('details that each name forms narrow him to the ones they share, and forms named either way never ask for a row that is both',()=>{
    const f=fixture();f.requests.sizeBounds={populations:{student:['students'],faculty:['professors']},words:[]};
    const c=compileCast(f);
    for(const seed of seeds){
        for(const text of ['red fox; anthro/feral: feral','red fox; feral or anthro: feral','red fox; feral; anthro or feral (feral)'])
            checkRow(requested(rollRead(c,[{who:'r',text}],seed,'','quiet'))[0],['red fox'],'feral');
        for(const text of ['red fox; anthro or feral; 600 lb','red fox; anthro; feral'])
            assert.ok(!/MISMATCH/.test(requested(rollRead(c,[{who:'r',text}],seed,'','quiet'))[0]),text);
    }
});

test('a weight the player asks for that no listed weight meets is his weight, and a ready-made line is scaled to it',()=>{
    const {cfg}=sizedFixture(),c=compileCast(cfg);
    for(const seed of seeds){
        const a=requested(roll(c,'An anthro wolf student, 20,000 lb.',seed))[0];
        assert.match(a,/Body: 20,000 lb, \d+ ft(?: \d+ in)? tall, (\d+) ft(?: \d+ in)? wide/,a);
        assert.ok(Number(/, (\d+) ft(?: \d+ in)? wide/.exec(a.slice(a.indexOf('Body:')))[1])>=5,'the extra weight goes into his width: '+a);
        assert.equal(bodyOf(requested(roll(c,'A feral wolf student, 30,000 lb.',seed))[0]).w,30000);
        assert.equal(bodyOf(requested(roll(c,'An anthro wolf student, 8,000 lb.',seed))[0]).w,8000);
        const r=bodyOf(requested(roll(c,'An anthro wolf student between 5,000 and 7,000 lb.',seed))[0]);
        assert.ok(r.w>=5000&&r.w<=7000,'inside the range: '+r.w);
    }
    // an exact weight rolls his height from the bodies near it rather than always the same one
    const heights=new Set(Array.from({length:30},(_,i)=>bodyOf(requested(roll(c,'An anthro wolf student, 8,000 lb.','h'+i))[0]).h));
    assert.ok(heights.size>1,[...heights].join(', '));
});

test('a detail about how he stands with someone else is not his species, and the label decides between two species',()=>{
    const c=compileCast(fixture());
    for(const seed of seeds){
        const rows=requested(rollRead(c,[
            {who:'the Leonberger, 1 of 2',text:'feral Leonberger; freshman; dating the red fox; knew him before'},
            {who:'the red fox, 2 of 2',text:'feral red fox; freshman; relationship: dating the Leonberger'}],seed,'','quiet'));
        checkRow(rows[0],['Leonberger'],'feral');
        checkRow(rows[1],['red fox'],'feral');
        checkRow(requested(rollRead(c,[{who:'r',text:"anthro red fox; the Leonberger's boyfriend"}],seed,'','quiet'))[0],['red fox'],'anthro');
        // two species in the details, the label naming one: that one
        checkRow(requested(rollRead(c,[{who:'the arctic wolf',text:'feral; arctic wolf; red fox'}],seed,'','quiet'))[0],['arctic wolf'],'feral');
    }
});

test('a rank-up prints draw orders for new looks, powers and battle powers of the types in the message or the recent chat',()=>{
    const c=compileCast({format:'cast-generator/1',id:'rank-draws',name:'Rank draws',
        generators:{superImpactStrong:list(['3 traits']),breedDisplaceStrong:list(['partial']),
            mireLooksLight:{type:'choose',count:1,items:{'a glossy nose':1,'glossy fur':1}},
            mireLooksMaximum:{type:'choose',count:3,items:{'a glossy nose':1,'glossy fur':1,'eyes like':1},suffix:{'eyes like':' {metal}'}},
            metal:list(['polished steel']),
            firePowersLight:list(['lights candles']),firePowersMaximum:list(['lights candles','steps through fire'])},
        rowResolution:{version:1,rankUp:{trigger:'\\branks? up\\b',tiers:['Strong'],draws:[
            {label:'mire hellhound',match:'\\bmire hellhound',parts:{Looks:['mireLooksLight','mireLooksMaximum']}},
            {label:'fire hellhound',match:'\\bfire hellhound',parts:{Powers:['firePowersLight','firePowersMaximum']},maximum:'full-body flame armor'}]}},
        layout:['Dice']});
    const r=(message,context='')=>c.render(seededRandom('d'),{},{message,context});
    const named=r('The mire hellhound ranks up.');
    const line=named.split('\n').find(l=>l.startsWith('Rank-up draw order, mire hellhound'));
    assert.ok(line,named);
    const looks=line.split('Looks: ')[1].split('; ');
    assert.deepEqual([...looks].sort(),['a glossy nose','eyes like polished steel (Strong+)','glossy fur']);
    assert.doesNotMatch(named,/fire hellhound —/);
    const fromChat=r('Hasan ranks up.','Hellhound: [fire hellhound, ancestor from Hell');
    assert.match(fromChat,/Rank-up draw order, fire hellhound — Powers: .*steps through fire \(Strong\+\).* \| At Maximum: full-body flame armor/);
    assert.doesNotMatch(fromChat,/mire hellhound —/);
    assert.doesNotMatch(r('Hasan ranks up.'),/Rank-up draw order/);
    assert.throws(()=>compileCast({format:'cast-generator/1',id:'bad',generators:{},layout:['x'],
        rowResolution:{version:1,rankUp:{trigger:'x',draws:[{label:'a',match:'a',parts:{Looks:['nope','nope']}}]}}}),/parts\.Looks/);
});

// ---- A year asked for always reaches the row (1.35.1) ----
const FOUR_FRESHMEN='Out of character instructions: for this RP, my roommate lottery assignment is a 4 bedroom cabin with 5 residents. I want you to generate 4 character cards for my roommates. This is all I want you to do this turn. They should all be freshman anthro dogs.';
const yearOf=p=>[...(p.contains.standingAge||[]),...(p.contains.facultyStandingAge||[])].join('|');
test('a year the reader wrote only in the label is his, like one written after it',()=>{
    for(const who of ['freshman roommate # of 4','freshman # of 4','roommate # of 4 (freshman)',"Player's freshman roommate # of 4"])for(const seed of seeds.slice(0,8)){
        const rows=requested(rollRead(compiled,[1,2,3,4].map(i=>({who:who.replace('#',i),text:'species: dog; anthro; student'})),seed));
        assert.equal(rows.length,4,who);
        for(const r of rows){assert.match(r,/Standing: freshman/,who+'\n'+r);assert.match(field(r,'Default'),/^anthro (rottweiler|Leonberger)$/);}
    }
    const one=(who,text)=>compiled.readEach([{who,text}],'Player')[0];
    // the description comes first, and a role it gives isn't changed by the label
    const cfg=fixture();
    cfg.requests.fields.push({match:'\\bsophomores?\\b',tier:'student',contains:{standingAge:'sophomore',roommateStandingAge:'sophomore'}});
    assert.equal(yearOf(compileCast(cfg).readEach([{who:'freshman roommate',text:'species: dog; sophomore'}],'Player')[0]),'sophomore');
    assert.equal(one('the freshman','species: dog; professor').tier,'faculty');
    assert.equal(yearOf(one('the freshman','species: dog; professor')),'');
    // someone else's year in the label, or a year ruled out, is not his
    for(const who of ["the freshman's roommate",'roommate of the freshman','non-freshman roommate'])assert.equal(yearOf(one(who,'species: dog; anthro')),'',who);
    // a roommate the message gives no year still rolls one, as a student
    assert.equal(one('roommate 1 of 4','species: dog; anthro').tier,'student');
    assert.equal(yearOf(one('roommate 1 of 4','species: dog; anthro')),'');
});
test('"my roommate lottery assignment is a cabin with 5 residents" brings in nobody besides the four roommates',()=>{
    for(const seed of seeds.slice(0,8)){
        const rows=requested(compiled.render(seededRandom(seed),{player:'Player'},{message:FOUR_FRESHMEN}));
        assert.equal(rows.length,4,rows.join('\n'));
        for(const r of rows){assert.match(r,/Standing: freshman/);assert.match(field(r,'Default'),/^anthro (rottweiler|Leonberger)$/);}
    }
    assert.equal(compiled.read('My roommate lottery assignment came in the mail.','Player').length,0);
    assert.equal(compiled.read('My roommate assignment is a cabin with 4 other students.','Player').length,4);
    assert.equal(compiled.read('My new roommate walks in.','Player').length,1);
    assert.equal(compiled.read('Two roommates walk in.','Player').length,2);
});

// ---- A trait asked for without a species, form or role still reaches the row (1.37.1) ----
test('traits are read when they are all the message says about him',()=>{
    const cfg=fixture();
    cfg.generators.interests={type:'choose',count:1,items:['chess','hiking','painting']};
    cfg.requests.tagFields={interests:{mode:'append',patterns:['\\binterests?\\s*:\\s*([^.!?;\\n]+)','\\binto\\s+([^.!?;\\n]+)'],aliases:{hikes:'hiking'}}};
    cfg.requests.rows=Object.fromEntries(Object.entries(cfg.requests.rows).map(([k,v])=>[k,v+' | Interests: {interests}']));
    const c=compileCast(cfg);
    for(const text of ['interests: hiking','into hiking','male; interests: hikes'])for(const seed of seeds)
        assert.match(field(requested(rollRead(c,[{who:'the guy',text}],seed))[0],'Interests'),/\bhiking\b/,text);
    // he is still one person, with whatever the message leaves out rolled for him
    const p=c.readEach([{who:'the guy',text:'interests: hiking'}],'Player');
    assert.equal(p.length,1);
    assert.equal(p[0].tier,null);
    assert.ok(!p[0].species.names&&!p[0].species.forms);
    // nothing the dice know about him: nothing added
    assert.deepEqual(c.readEach([{who:'the guy',text:'carrying a box'}],'Player')[0].add,{});
});
if(process.env.CAST_FILE)test('exported cast: a kink asked for is his with or without a species or form',()=>{
    const cast=JSON.parse(readFileSync(process.env.CAST_FILE,'utf8'));
    if(!cast.generators?.anthroKinks||!cast.requests?.tagFields?.anthroKinks)return;
    const c=compileCast(cast),kinks=Object.keys(cast.generators.anthroKinks.items).filter(k=>k in cast.generators.feralKinks.items);
    for(const k of kinks)for(const text of [`favorite kinks: ${k}`,`into ${k}`])for(const seed of seeds.slice(0,3)){
        const r=c.render(seededRandom(seed),{player:'Player'},{message:'',encounterPool:'quiet',requested:[{who:'the guy',text}]}).split('\n').find(s=>/^(?:Requested|Newcomer) 1/.test(s));
        assert.ok(field(r,'Favorite kinks').replace(/ \(his favorites.*$/,'').includes(k),text+'\n'+field(r,'Favorite kinks'));
    }
});
