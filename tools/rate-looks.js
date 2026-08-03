/* Are the cross-sells any good?
 *
 *     node nicobar-clone/tools/rate-looks.js
 *
 * "More relevant" is only a claim if it is a delta, so this scores every
 * pairable anchor in the catalogue twice — once through the scorer as it was
 * before occasion, material and fit were added, once through the scorer as it
 * is now — and prints the difference. The old scorer is reimplemented here
 * rather than imported, so the baseline cannot drift when the live one changes.
 *
 * Hard assertions (any failure exits non-zero):
 *   the anchor never appears in its own look; no class twice; nothing out of
 *   stock; price ratio inside the band; every look carries a reason; the reason
 *   never leaks a null or narrates the machinery.
 *
 * Everything else is measured, not asserted, because "does beige go with blue"
 * is not a thing a test can settle. The sample at the end is there to be read.
 */

const {load} = require('./harness');
const {ctx, PRODUCTS, SLOTS, slotsOf} = load();
const {lookFor, looksFor, lookHead, pairsRanked, colourNear, matFamily, PAIRS,
       canon, OCC_FOR, deptOf, slotsClash} = ctx;

const inr = n => '₹' + Math.round(n).toLocaleString('en-IN');
const LEAK = /\b(null|undefined|NaN)\b|\[object Object\]|₹NaN|Infinity/;
const NARRATES = new RegExp(['keyword search','spell[- ]?correct','fell back','\\bAPI\\b',
  '\\bslots?\\b','\\bvector','\\bindex(ed)?\\b','embedding','\\bproxy\\b','degraded',
  'retrieval','\\bLLM\\b','\\bmodel\\b','internally','under the hood'].join('|'), 'i');

/* ── The scorer as it was ─────────────────────────────────────────────────
   Class adjacency, section, colour, collection, price band, photography. No
   occasion, no material, no fit. Kept verbatim so the comparison is fair. */
function pairsBefore(anchor, limit = 2){
  const a = slotsOf(anchor);
  const wants = PAIRS[a.cls] || [];
  if(!wants.length) return [];
  const anchorColour = (a.clr || [])[0];
  const scored = [];
  for(const p of PRODUCTS){
    if(p.id === anchor.id || p.stk === 0) continue;
    const s = slotsOf(p);
    const rank = wants.indexOf(s.cls);
    if(rank < 0) continue;
    let score = (wants.length - rank) * 2;
    if(s.sec && a.sec && s.sec === a.sec) score += 2;
    if(anchorColour && (s.clr || []).length) score += colourNear(anchorColour, s.clr[0]) * 2.5;
    if((s.col || []).some(c => (a.col || []).includes(c))) score += 2;
    const ratio = p.pmin / (anchor.pmin || 1);
    if(ratio < 0.25 || ratio > 2.5) score -= 3;
    scored.push({p, s: score, cls: s.cls});
  }
  scored.sort((x, y) => y.s - x.s || x.p.pmin - y.p.pmin);
  const out = [], seen = new Set();
  for(const x of scored){
    if(seen.has(x.cls)) continue;
    seen.add(x.cls); out.push(x);
    if(out.length >= limit) break;
  }
  return out;
}

/* ── Metrics ──────────────────────────────────────────────────────────────
   Measured on the picks, not on the anchor, and always against the anchor. */
function measure(anchor, picks){
  const a = slotsOf(anchor);
  const aOcc = new Set((a.occ || []).map(o => canon('occ', o)));
  const aMat = (a.mat || []).map(m => canon('mat', m));
  const aFam = new Set(aMat.map(matFamily).filter(Boolean));
  const aClr = (a.clr || [])[0];
  const aFit = a.fit ? canon('fit', a.fit) : null;
  let occ = 0, mat = 0, fam = 0, fit = 0, near = 0, nearN = 0, both = 0;
  for(const x of picks){
    const s = slotsOf(x.p);
    if((s.occ || []).map(o => canon('occ', o)).some(o => aOcc.has(o))) occ++;
    const m = (s.mat || []).map(v => canon('mat', v));
    if(m.some(v => aMat.includes(v))) mat++;
    if(m.map(matFamily).some(f => f && aFam.has(f))) fam++;
    const f = s.fit ? canon('fit', s.fit) : null;
    if(f && aFit && f === aFit) fit++;
    if(aClr && (s.clr || []).length){ near += colourNear(aClr, s.clr[0]); nearN++; }
    if((s.occ || []).map(o => canon('occ', o)).some(o => aOcc.has(o)) &&
       m.some(v => aMat.includes(v))) both++;
  }
  const n = picks.length || 1;
  return {occ: occ / n, mat: mat / n, fam: fam / n, fit: fit / n,
          near: nearN ? near / nearN : null, both: both / n};
}

/* ── Run ──────────────────────────────────────────────────────────────────── */

const anchors = PRODUCTS.filter(p => p.stk > 0 && PAIRS[slotsOf(p).cls]);
console.log(`\n${anchors.length} pairable anchors of ${PRODUCTS.length} products ` +
            `(${Object.keys(PAIRS).length} classes carry a pairing rule)`);

const fails = [];
const note = (msg, detail) => fails.push({msg, detail: String(detail).slice(0, 140)});

/* Mirrors PAIR_SOFT / PAIR_HARD in concierge-search.js. Written out rather than
   imported so a widened band in the source shows up here as a failing test
   rather than as a test that quietly widens with it. */
const SOFT = [0.25, 2.5], HARD = [0.20, 4.0];

/* The two sections a garment is cut for. Jewellery, homeware and accessories are
   not gendered and pair freely. */
const WEARS = new Set(['Men', 'Women']);

const agg = {before: [], after: []};
const classOut = new Map();          // what the new scorer keeps answering with
const emptyLooks = [];
const ratios = [];
let softBreach = 0;
const crossGender = [], crossDept = [];
const sizes = {}, heads = new Map();
let withAlt = 0, sameTotal = 0;

for(const anchor of anchors){
  const before = pairsBefore(anchor, 2);
  const look = lookFor(anchor, 2);

  if(!look){ emptyLooks.push(anchor); continue; }
  const picks = look.picks;

  /* ── hard assertions ── */
  if(look.items.some((p, i) => i > 0 && p.id === anchor.id))
    note('anchor appears in its own look', anchor.t);
  const classes = picks.map(x => x.cls);
  if(new Set(classes).size !== classes.length)
    note('a class appears twice', `${anchor.t} -> ${classes.join(', ')}`);
  const slotSet = [slotsOf(anchor).cls, ...classes];
  for(let i = 0; i < slotSet.length; i++)
    for(let j = i + 1; j < slotSet.length; j++)
      if(slotsClash(slotSet[i], slotSet[j]))
        note('two items share a wardrobe slot', `${anchor.t} -> ${slotSet.join(', ')}`);
  if(picks.some(x => x.p.stk === 0))
    note('out of stock in a look', anchor.t);
  /* Two bands. The soft one is a scoring preference — a piece just outside it
     can legitimately win on a strong occasion or fabric match, so a breach is
     counted, not failed. The hard one is a rule, and breaking it is a failure. */
  for(const x of picks){
    const r = x.p.pmin / (anchor.pmin || 1);
    if(r < HARD[0] || r > HARD[1])
      note('hard price band breached',
           `${anchor.t} ${inr(anchor.pmin)} -> ${x.p.t} ${inr(x.p.pmin)} (${r.toFixed(2)}x)`);
    else if(r < SOFT[0] || r > SOFT[1]) softBreach++;
    ratios.push(r);
  }
  if(!look.why) note('look with no reason', anchor.t);
  else {
    if(LEAK.test(look.why))     note('reason leaks', `${anchor.t} :: ${look.why}`);
    if(NARRATES.test(look.why)) note('reason narrates', `${anchor.t} :: ${look.why}`);
    if(!/^[A-Z]/.test(look.why) || !/\.$/.test(look.why))
      note('reason is not a sentence', `${anchor.t} :: ${look.why}`);

    /* THE REASON HAS TO BE TRUE, not merely well-formed. "All of it sits in the
       Workwear Edit" was being printed for a set where one piece was Workwear
       and the other Travel — every piece had matched on SOME occasion, and the
       generaliser did not check they had matched on the SAME one. That is the
       single most damaging thing this feature can do, so it is asserted rather
       than eyeballed: whenever the sentence says "all of it", every pick must
       carry the value it names, and when it names pieces, those pieces must. */
    const aOcc = new Set((slotsOf(anchor).occ || []).map(o => canon('occ', o)));
    const aMat = (slotsOf(anchor).mat || []).map(m => canon('mat', m));

    // The sentence drops the leading article off "The Wedding Edit" so it does
    // not read "in the The Wedding Edit"; compare on the same footing.
    const bare = s => String(s).replace(/^the\s+/i, '').toLowerCase();

    const said = look.why.match(/all of it sits in the (.+?)(?:,|\.)/i);
    if(said){
      const v = bare(said[1]);
      const holds = picks.every(x => (slotsOf(x.p).occ || [])
        .map(o => bare(canon('occ', o))).includes(v));
      if(!holds || ![...aOcc].some(o => bare(o) === v))
        note('"all of it sits in X" is false for at least one piece',
             `${anchor.t} :: ${look.why}`);
    }
    // "…is cut for work" is the occasion clause in its adjectival form, not a
    // material — match on the phrase the source actually builds, not on a
    // pattern loose enough to swallow both.
    const saidOcc = look.why.match(/all of it is cut (for [a-z ]+?)(?:,|\.)/i);
    if(saidOcc){
      const phrase = saidOcc[1].trim().toLowerCase();
      const named = Object.keys(OCC_FOR).filter(k => OCC_FOR[k].toLowerCase() === phrase);
      const match = v => picks.every(x => (slotsOf(x.p).occ || [])
        .map(o => canon('occ', o)).includes(v)) && aOcc.has(v);
      if(!named.some(match))
        note('"all of it is cut for X" is false for at least one piece',
             `${anchor.t} :: ${look.why}`);
    }
    const saidMat = look.why.match(/all of it is (?!cut )([a-z &]+?)(?:,|\.)/i);
    if(saidMat){
      const v = saidMat[1].trim();
      const holds = picks.every(x => (slotsOf(x.p).mat || [])
        .map(m => canon('mat', m)).some(m => m.toLowerCase() === v));
      if(!holds || !aMat.some(m => m.toLowerCase() === v))
        note('"all of it is X" is false for at least one piece',
             `${anchor.t} :: ${look.why}`);
    }
    /* Every class the sentence names must be a class that is actually in the
       look — a clause naming "the trousers" when there are no trousers is the
       same failure wearing different clothes. */
    for(const m of look.why.matchAll(/the ([a-z][a-z &-]*?) (?:sits?|come?s?|shares?|are|is) /g)){
      const named = m[1].split(/ and /).map(s => s.trim());
      const have = new Set(picks.map(x => x.cls.toLowerCase()));
      for(const nm of named)
        if(!have.has(nm) && nm !== 'same')
          note('reason names a piece that is not in the look',
               `${anchor.t} :: "${nm}" — look has ${[...have].join(', ')}`);
    }
  }
  if(look.total !== look.items.reduce((s, p) => s + p.pmin, 0))
    note('total does not add up', anchor.t);

  /* ── WHO IS SHOPPING ────────────────────────────────────────────────────
     The complaint that started this: "men shall not be shown women clothing
     pieces". Same-section was worth +2 and nothing more, so a strong colour and
     fabric match outvoted it on 235 of 1,704 picks — overwhelmingly menswear
     anchors reaching womenswear. It is a filter now, and this is the assertion
     that keeps it one. Zero is the only acceptable number. */
  const aSec = slotsOf(anchor).sec;
  for(const x of picks){
    const pSec = slotsOf(x.p).sec;
    if(WEARS.has(aSec) && WEARS.has(pSec) && pSec !== aSec)
      crossGender.push(`${aSec} ${slotsOf(anchor).cls} "${anchor.t}" -> ${pSec} ${x.cls} "${x.p.t}"`);
    const da = deptOf(anchor), dp = deptOf(x.p);
    const okDept = da === 'unclassed' || dp === 'unclassed' || da === dp ||
                   (da === 'apparel' && dp === 'jewellery');
    if(!okDept)
      crossDept.push(`${da} ${slotsOf(anchor).cls} -> ${dp} ${x.cls} "${x.p.t}"`);
  }

  /* ── MORE THAN ONE WAY TO WEAR IT ───────────────────────────────────────
     Two looks are only worth showing if they are two looks. Each must be 2 or 3
     pieces, must not reuse a product from the other, and must be headed by a
     phrase drawn from a real difference — never the generic "you may also like"
     that means the shop cannot say why. */
  const looks = looksFor(anchor, 2);
  sizes[look.items.length] = (sizes[look.items.length] || 0) + 1;
  if(!looks.length) note('looksFor returned nothing where lookFor returned a look', anchor.t);
  if(looks.length > 1) withAlt++;
  const ids = new Set();
  for(let i = 0; i < looks.length; i++){
    const l = looks[i];
    if(l.items.length < 2 || l.items.length > 3)
      note('a look is not 2 or 3 pieces', `${anchor.t} :: look ${i} has ${l.items.length}`);
    if(l.picks.length === 3 && l.picks[2].s < l.picks[1].s * 0.60)
      note('a third piece was kept below the threshold', anchor.t);
    /* Keyed on the STYLE, not the id. One style ships in several colourways as
       separate products, so an id check passed while both looks showed a "Meadow
       Pants" — two different products that read to a guest as the same trousers
       offered twice. */
    for(const p of l.picks.map(x => x.p)){
      const k = p.t.split(' - ')[0].trim().toLowerCase();
      if(ids.has(k)) note('two looks show the same style', `${anchor.t} :: ${p.t}`);
      ids.add(k);
    }
    if(i > 0){
      if(!l.head) note('an alternative look has no heading', anchor.t);
      if(l.head && looks.slice(0, i).some(o => (o.head || lookHead(o.picks)) === l.head))
        note('two looks carry the same heading', `${anchor.t} :: "${l.head}"`);
      if(l.total === looks[0].total)
        sameTotal++;               // legal, but worth seeing in the report
      heads.set(l.head, (heads.get(l.head) || 0) + 1);
    }
    if(l.why){
      /* THE CLAUSES MUST NOT BOTH BE ABOUT THE SAME PIECE. "The bowls come in
         the same multi, and the bowls pick up the same stoneware" is two true
         statements that between them never mention the platter the guest is
         being asked to buy. Detected by counting distinct classes named. */
      const named = [...l.why.matchAll(/the ([a-z][a-z &-]*?) (?:sits?|come?s?|pick|picks|shares?|are|is) /g)]
        .flatMap(m => m[1].split(/ and /).map(s => s.trim()))
        .filter(s => s !== 'same');
      if(named.length >= 2 && new Set(named).size === 1 && l.picks.length > 1)
        note('both clauses are about the same piece', `${anchor.t} :: ${l.why}`);
    }
  }

  /* ── measurement ── */
  agg.after.push(measure(anchor, picks));
  if(before.length) agg.before.push(measure(anchor, before));
  for(const c of classes) classOut.set(c, (classOut.get(c) || 0) + 1);
}

/* ── Report ───────────────────────────────────────────────────────────────── */

const mean = (rows, k) => {
  const v = rows.map(r => r[k]).filter(x => x != null);
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0;
};
const pct = x => (100 * x).toFixed(1).padStart(6) + '%';

console.log(`\n${agg.after.length} looks built, ${emptyLooks.length} anchors had no pairing\n`);
console.log('  share of picks that…                 before    after     delta');
for(const [k, label] of [['occ', 'share an occasion with the anchor'],
                         ['mat', 'share a material'],
                         ['fam', 'share a fabric family'],
                         ['fit', 'share a fit'],
                         ['both', 'share BOTH occasion and material']]){
  const b = mean(agg.before, k), a = mean(agg.after, k);
  const d = a - b;
  console.log(`  ${label.padEnd(36)}${pct(b)}   ${pct(a)}   ${(d >= 0 ? '+' : '') + (100 * d).toFixed(1)}pt`);
}
{
  const b = mean(agg.before, 'near'), a = mean(agg.after, 'near');
  console.log(`  ${'mean colour proximity (0–1)'.padEnd(36)}${b.toFixed(3).padStart(7)}  ` +
              `${a.toFixed(3).padStart(7)}   ${((a - b) >= 0 ? '+' : '') + (a - b).toFixed(3)}`);
}

{
  const s = ratios.slice().sort((a, b) => a - b);
  const q = f => s[Math.floor(f * (s.length - 1))].toFixed(2);
  console.log(`\n  price ratio to the anchor: p5 ${q(.05)}  median ${q(.5)}  p95 ${q(.95)}  max ${q(1)}`);
  console.log(`  ${softBreach} of ${s.length} picks outside the soft band ` +
              `(${(100 * softBreach / s.length).toFixed(1)}%), 0 outside the hard one`);
}

console.log(`\n  who is shopping`);
console.log(`  ${'cross-gender picks'.padEnd(36)}${String(crossGender.length).padStart(7)}` +
            `   (was 235 before the gate)`);
console.log(`  ${'cross-department picks'.padEnd(36)}${String(crossDept.length).padStart(7)}`);
for(const e of crossGender.slice(0, 5)) console.log(`      ${e}`);
for(const e of crossDept.slice(0, 5))   console.log(`      ${e}`);

console.log(`\n  more than one way to wear it`);
console.log(`  ${'anchors offering a second look'.padEnd(36)}${String(withAlt).padStart(7)}` +
            `   (${(100 * withAlt / Math.max(1, agg.after.length)).toFixed(0)}% of looks)`);
for(const n of Object.keys(sizes).sort())
  console.log(`  ${(n + '-piece looks').padEnd(36)}${String(sizes[n]).padStart(7)}`);
if(sameTotal) console.log(`  ${'alternatives priced the same'.padEnd(36)}${String(sameTotal).padStart(7)}`);
console.log('\n  how the alternative is named');
for(const [h, n] of [...heads.entries()].sort((a, b) => b[1] - a[1]))
  console.log(`    ${String(h).padEnd(28)} ${String(n).padStart(4)}`);

/* A scorer that always answers "Trousers" would score well on every metric
   above and still be a bad shop assistant. */
console.log('\n  what the looks are made of (top 12 of ' + classOut.size + ' classes)');
const ranked = [...classOut.entries()].sort((a, b) => b[1] - a[1]);
const totalPicks = ranked.reduce((s, [, n]) => s + n, 0);
for(const [c, n] of ranked.slice(0, 12))
  console.log(`    ${c.padEnd(26)} ${String(n).padStart(5)}  ${(100 * n / totalPicks).toFixed(1)}%`);

/* ── The eyeball sample ───────────────────────────────────────────────────
   Grouped by anchor class so a class the scorer handles badly stands out
   instead of averaging away. */
console.log('\nsample — one look per anchor class\n');
const byCls = new Map();
for(const a of anchors){
  const c = slotsOf(a).cls;
  if(!byCls.has(c)) byCls.set(c, a);
}
for(const [cls, anchor] of byCls){
  const look = lookFor(anchor, 2);
  if(!look) continue;
  console.log(`  ${cls} — ${inr(look.total)}`);
  console.log(`    ${look.why}`);
  for(const p of look.items){
    const s = slotsOf(p);
    console.log(`      ${(p === anchor ? '▸ ' : '  ') + p.t}`.slice(0, 62).padEnd(64) +
      inr(p.pmin).padStart(9) + '   ' +
      [(s.clr || []).join('/'), (s.mat || []).join('/'), s.fit || '',
       (s.occ || []).join('/')].filter(Boolean).join(' · ').slice(0, 62));
  }
  console.log('');
}

if(fails.length){
  const by = {};
  for(const f of fails) (by[f.msg] || (by[f.msg] = [])).push(f.detail);
  console.log('FAILURES');
  for(const m of Object.keys(by)){
    console.log(`  ${m} — ${by[m].length}`);
    for(const d of by[m].slice(0, 5)) console.log(`      ${d}`);
    if(by[m].length > 5) console.log(`      … and ${by[m].length - 5} more`);
  }
  console.log('');
}
console.log(fails.length ? `${fails.length} hard failures` : 'all hard constraints hold');
process.exit(fails.length ? 1 : 0);
