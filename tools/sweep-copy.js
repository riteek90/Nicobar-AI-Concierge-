/* Is the reason line true?
 *
 *     node nicobar-clone/tools/fetch-copy.py   # must have run first
 *     node nicobar-clone/tools/sweep-copy.js
 *
 * whyRail() puts two claims in front of a guest: an arithmetic one about the
 * result set ("Nearly all are in cotton and linen") and a quoted one attributed
 * to a named product. Both are checkable, and both are the kind of thing that
 * degrades silently — a threshold drifts, a trim starts cutting mid-word, a
 * paraphrase creeps in — so they are checked here rather than eyeballed.
 *
 * Five properties, over every class in the catalogue plus a spread of queries:
 *
 *   1  ARITHMETIC   the share the quantifier implies really holds, recomputed
 *                   from facet-index.json rather than from whyRail's own maths
 *   2  VERBATIM     the quoted fragment is a literal prefix of a real bullet on
 *                   the product it is attributed to — not a paraphrase, and not
 *                   another product's copy
 *   3  CLEAN CUT    trimming never ends mid-word and never orphans a quote
 *   4  NO LEAK      no null/undefined/NaN reaches the sentence
 *   5  NO NARRATION the same regex stress-concierge.js uses; product copy is
 *                   third-party text and could carry "the model wears…"
 */

const {load} = require('./harness');
const {ctx, PRODUCTS, SLOTS, COPY, slotsOf} = load({needCopy: true});
const {resolve, describe, whyRail, whyShare, whyName, canon, WHY_PHRASE} = ctx;

/* Kept in step with tools/stress-concierge.js on purpose: a sentence that would
   fail there must fail here too. */
const LEAK = /\b(null|undefined|NaN)\b|\[object Object\]|₹NaN|Infinity/;
const NARRATES = new RegExp(['keyword search','spell[- ]?correct','fell back','falling back',
  '\\bAPI\\b','\\bslots?\\b','\\bvector','\\bindex(ed)?\\b','embedding','\\bproxy\\b',
  'degraded','I nearly','retrieval','\\bLLM\\b','\\bmodel\\b','rougher than usual',
  'internally','under the hood'].join('|'), 'i');

/* The quantifiers whyRail can print, and the share each one asserts. */
const BANDS = [
  ['Every one is',  0.999],
  ['Nearly all are', 0.85],
  ['Most are',       0.70]
];
/* Slot -> the phrase fragment it produces, so a line can be traced back to the
   slot that made it and the claim re-derived from the raw facets. */
const SLOT_KEYS = ['mat', 'fit', 'occ', 'pat', 'len', 'slv', 'col'];

let pass = 0;
const fails = [];
const check = (name, ok, detail) => ok ? pass++
  : fails.push({name, detail: String(detail || '').slice(0, 160)});

/* ── The cases ────────────────────────────────────────────────────────────── */

// Every class with enough stock to form a rail, plus colour, section, occasion
// and budget queries — the shapes the proxy actually emits.
const classes = [...new Set(PRODUCTS.map(p => slotsOf(p).cls).filter(Boolean))];
const counted = classes.map(c => [c, PRODUCTS.filter(p => slotsOf(p).cls === c).length])
                       .filter(([, n]) => n >= 4)
                       .sort((a, b) => b[1] - a[1]);

const CASES = []
  .concat(counted.map(([cls]) => ({cls})))
  .concat(['Blue', 'White', 'Green', 'Black', 'Pink', 'Beige'].map(clr => ({clr})))
  .concat(['Men', 'Women', 'House & Home', 'Jewellery', 'Accessories'].map(sec => ({sec})))
  .concat(['Workwear Edit', 'Travel Edit', 'The Wedding Edit', 'Festive'].map(occ => ({occ})))
  .concat([{cls: 'Kurta', len: 'Long', clr: 'Blue'}, {cls: 'Shirt', mat: 'Linen'},
           {cls: 'Dress', clr: 'Green'}, {sec: 'Men', price: {max: 5000}},
           {cls: 'Shirt', occ: 'Workwear Edit'}, {cls: 'Trousers', fit: 'Relaxed'}]);

console.log(`\n${CASES.length} result sets through whyRail`);

let withLine = 0, withClause = 0, withQuote = 0;
const quotedFrom = new Map();

for(const want of CASES){
  const res = resolve(want, 12);
  if(!res.items || res.items.length < 2) continue;
  const line = whyRail(res, res.want);
  if(!line) continue;
  withLine++;
  const label = JSON.stringify(want);

  check('no leak', !LEAK.test(line), `${label} :: ${line}`);
  check('no narration', !NARRATES.test(line), `${label} :: ${line}`);
  check('ends in a full stop', /\.$/.test(line), `${label} :: ${line}`);

  /* ── 1. ARITHMETIC ─────────────────────────────────────────────────────
     Re-derive the claim from the facet index. The band the quantifier names
     must actually hold over the whole result set, and the slot it is talking
     about must not be one the summary line already stated. */
  const band = BANDS.find(([word]) => line.startsWith(word));
  if(band){
    withClause++;
    const [word, floor] = band;
    const clause = line.slice(word.length, line.indexOf('.')).trim();

    /* Identify the (slot, values) behind the clause by rebuilding every phrase
       the source could have produced and matching exactly. Reusing WHY_PHRASE
       rather than re-deriving the wording is what makes this precise: an
       earlier version fuzzy-matched value names against the clause text and
       could not see that "Long" prints as "full-length", so it reported a
       correct line as untraceable. */
    let found = null;
    for(const slot of SLOT_KEYS){
      const vals = new Set();
      for(const p of res.items){
        const v = slotsOf(p)[slot];
        if(v == null) continue;
        for(const one of (Array.isArray(v) ? v : [v])) vals.add(canon(slot, one));
      }
      const list = [...vals];
      const tries = list.map(v => [v]);
      for(const a of list) for(const b of list) if(a !== b) tries.push([a, b]);
      const hit = tries.find(t => WHY_PHRASE[slot](t) === clause);
      if(hit){ found = {slot, hit}; break; }
    }
    check('clause traces to a slot', !!found, `${label} :: ${line}`);
    if(found){
      const share = whyShare(res.items, found.slot, found.hit);
      check(`"${word}" is arithmetically true`, share >= floor - 1e-9,
        `${label} :: ${found.slot}=${found.hit.join('/')} covers ${(share*100).toFixed(1)}% ` +
        `of ${res.items.length}, "${word}" claims ${(floor*100).toFixed(0)}%+`);
      check('claim is not a restatement of the query', !want[found.slot],
        `${label} :: repeats ${found.slot} from the query`);
    }
  }

  /* ── 2. VERBATIM ───────────────────────────────────────────────────────
     "On the X: “…”." must quote X's own copy, character for character. */
  const m = line.match(/On the (.+?): “(.+?)”\.$/);
  if(m){
    withQuote++;
    const [, name, quote] = m;
    /* Match on the same naming rule the line was written with. A handful of
       products share an identical title, so the name can legitimately resolve to
       more than one — whyQuote avoids those where it can, and where it cannot,
       the quote has to belong to one of them. */
    const owners = res.items.filter(p => whyName(p, res.items) === name);
    const owner = owners[0];
    check('attributed product is in the result set', !!owner, `${label} :: "${name}"`);
    if(owner){
      quotedFrom.set(owner.id, (quotedFrom.get(owner.id) || 0) + 1);
      const bullets = owners.flatMap(o =>
        [...((COPY[o.h] || {}).why || []), ...((COPY[o.h] || {}).desc || [])]);
      const norm = s => String(s).trim().replace(/\s+/g, ' ').replace(/[.…]+$/, '');
      const verbatim = bullets.some(b => norm(b) === quote || norm(b).startsWith(quote));
      check('quote is verbatim', verbatim,
        `${label} :: ${name} — “${quote}” is not a prefix of any of its ${bullets.length} bullets`);

      /* ── 3. CLEAN CUT ─────────────────────────────────────────────────
         A trimmed quote must stop at a clause boundary in the source, never
         part-way through a word. */
      const src = bullets.find(b => norm(b).startsWith(quote));
      if(src && norm(src) !== quote){
        const next = norm(src).charAt(quote.length);
        check('trim did not cut a word', /[\s,;—]/.test(next),
          `${label} :: “…${quote.slice(-24)}” + ${JSON.stringify(next)}`);
        /* A comma is a word boundary but not always a thought boundary: cutting
           "is a full-sleeved, floor-length piece" at the comma left the guest
           reading "…is a full-sleeved". Only a TRIMMED quote can fail this —
           an untrimmed bullet ends however Nicobar wrote it. */
        const w = quote.toLowerCase().replace(/[^a-z\s-]/g, '').split(' ').filter(Boolean);
        const last = w[w.length - 1] || '', before = w[w.length - 2] || '';
        check('trim did not leave a dangling phrase',
          !['a','an','the','and','or','with','for','in','on','of','to','is','are',
            'its','their','that','which','as','so'].includes(last) &&
          !(['a','an','the'].includes(before) && /-|ed$|ing$/.test(last)),
          `${label} :: “…${quote.slice(-40)}”`);
      }
      check('quote is balanced', !/[“”]/.test(quote), `${label} :: ${quote}`);
      check('quote is a reasonable length', quote.length >= 20 && quote.length <= 110,
        `${label} :: ${quote.length} chars`);
    }
  } else {
    // No quote means the line is clause-only, which is allowed — but then it
    // must BE a clause, not some third shape nobody designed.
    check('line without a quote is a bare clause', !!band, `${label} :: ${line}`);
  }
}

/* ── Coverage ─────────────────────────────────────────────────────────────── */

const bySec = {};
for(const p of PRODUCTS){
  const rec = COPY[p.h] || {};
  for(const s of (p.sec || ['-'])){
    const cell = bySec[s] || (bySec[s] = {n: 0, why: 0, desc: 0});
    cell.n++; cell.why += rec.why && rec.why.length ? 1 : 0;
    cell.desc += rec.desc && rec.desc.length ? 1 : 0;
  }
}
console.log('\ncopy coverage');
for(const s of Object.keys(bySec).sort()){
  const c = bySec[s];
  console.log(`  ${s.padEnd(10)} why ${(100*c.why/c.n).toFixed(0).padStart(3)}%   ` +
              `desc ${(100*c.desc/c.n).toFixed(0).padStart(3)}%   (${c.n})`);
}

console.log('\nreason lines');
console.log(`  ${withLine} of ${CASES.length} sets got one`);
console.log(`  ${withClause} carried an arithmetic clause, ${withQuote} carried a quote`);
console.log(`  quoted from ${quotedFrom.size} distinct products`);

/* A sample, because a line can pass every assertion and still read badly, and
   that is a judgement no assertion makes. */
console.log('\nsample');
let shown = 0;
for(const want of CASES){
  if(shown >= 12) break;
  const res = resolve(want, 12);
  if(!res.items || res.items.length < 2) continue;
  const line = whyRail(res, res.want);
  if(!line) continue;
  shown++;
  console.log(`  ${describe(res, res.want)}`);
  console.log(`    ${line}`);
}

if(fails.length){
  const byName = {};
  for(const f of fails) (byName[f.name] || (byName[f.name] = [])).push(f.detail);
  console.log('\nFAILURES');
  for(const name of Object.keys(byName)){
    console.log(`  ${name} — ${byName[name].length}`);
    for(const d of byName[name].slice(0, 5)) console.log(`      ${d}`);
    if(byName[name].length > 5) console.log(`      … and ${byName[name].length - 5} more`);
  }
}
console.log(`\n${pass} passed, ${fails.length} failed`);
process.exit(fails.length ? 1 : 0);
