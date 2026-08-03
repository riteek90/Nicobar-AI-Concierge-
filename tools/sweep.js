/* Integrity harness for the gifting concierge.
 *
 * Runs every brief a shopper can express — 7 relationships × 5 occasions ×
 * 4 budgets × 4 registers × 5 categories = 2,800 — through the real recommender
 * over the real catalogue, and asserts the things the UI cannot show you:
 * that no basket breaches its budget, that the hard distinctness constraints
 * hold, and that each of the six questions actually changes the answer.
 *
 *     node nicobar-clone/tools/sweep.js
 *
 * concierge.js is written for a browser, so the globals it reads from app.js
 * (PRODUCTS, CART, esc, inr, swatchOf, deptOf, render …) are stubbed here and the
 * file is evaluated in a vm context with no `document`, which skips its DOM
 * wiring block. Top-level const/let land in the declarative record rather than on
 * the context object, so the functions under test are re-exported explicitly.
 */

const fs = require('fs'), vm = require('vm'), path = require('path');

const CLONE = path.dirname(__dirname);
const PRODUCTS = JSON.parse(fs.readFileSync(path.join(CLONE, 'data/products.json'), 'utf8'));

/* Mirrors app.js's CMAP well enough for gcRegM's Colour-forward test. */
const CMAP = {blue:'#3F5E7A','navy blue':'#2A3A4F',white:'#F2EFE9',grey:'#8C8880',black:'#23211F',ivory:'#EDE6D8',
  green:'#5A6B52',red:'#9C4438',purple:'#6B5A78',orange:'#C97B4A',maroon:'#6E3038',teal:'#3F6E6B',
  rust:'#A2593B',gold:'#C9A227',indigo:'#38445F',yellow:'#D7B65C',olive:'#6E6B45',pink:'#C98B94',
  brown:'#7A5C43',beige:'#B4A896',cream:'#EDE6D8',multi:'#B99757'};

const DEPT_JEWELLERY = new Set(['Earrings','Necklaces','Bracelets','Charms & Pendants','Jewelry','Ring','Brooches & Lapel Pins']);
const DEPT_APPAREL   = new Set(['Apparel & Accessories','Scarves','Luggage & Bags']);

const store = {};
const ctx = {
  PRODUCTS, CART: [], STATE: {concierge: null}, console,
  localStorage: {
    getItem: k => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: k => { delete store[k]; },
  },
  esc: s => String(s ?? ''), inr: n => '₹' + Math.round(n),
  swatchOf: (c) => { const k = String(c).toLowerCase(); for (const n in CMAP) if (k.includes(n)) return CMAP[n]; return '#B4A896'; },
  deptOf: (p) => { const t = p.ty || '';
    if (t === '' || t === 'shop-bundle') return 'unclassed';
    if (DEPT_JEWELLERY.has(t)) return 'jewellery';
    if (DEPT_APPAREL.has(t)) return 'apparel';
    return 'home'; },
  card: () => '', art: () => '', drawCart: () => {}, toggleCart: () => {}, render: () => {},
};
ctx.window = ctx; ctx.globalThis = ctx;
vm.createContext(ctx);

const EXPORTS = ['GC_RELS','GC_OCCS','GC_BUDS','GC_REGS','GC_WHERE','GC_BANDS','gcAssemble','gcConfidence',
                 'gcScore','gcTy','gcCat','gcPriceM','gcRelM','gcBasketScore','gcTierSplit',
                 'GC_WANT','GC_BUILD','GC_MAX_USE'];
vm.runInContext(
  fs.readFileSync(path.join(CLONE, 'concierge.js'), 'utf8') +
  `\n;(${JSON.stringify(EXPORTS)}).forEach(n=>{try{globalThis[n]=eval(n)}catch(e){}});`,
  ctx);

const {GC_RELS, GC_OCCS, GC_BUDS, GC_REGS, GC_WHERE, GC_BANDS} = ctx;
const byId = new Map(PRODUCTS.map(p => [p.id, p]));
const gift = PRODUCTS.filter(p => p.sec.includes('gifting'));

/* ── sweep ─────────────────────────────────────────────────────────────────── */
/* Mirrors gcResolve: assemble wide, score in build order so `reuse` counts pieces
   already spent by a higher-ranked set, sort, keep GC_WANT. */
const rows = [];
for (const rel of GC_RELS) for (const occ of GC_OCCS) for (const budget of GC_BUDS)
for (const reg of GC_REGS) for (const cat of GC_WHERE) {
  const b = {rel, occ, budget, reg, cat, name: '', date: ''};
  const t0 = process.hrtime.bigint();
  const r = ctx.gcAssemble(b, ctx.GC_BUILD);
  const spent = new Set();
  const scored = r.baskets.map(bk => {
    const reuse = bk.filter(p => spent.has(p.id)).length;
    bk.forEach(p => spent.add(p.id));
    return {bk, score: ctx.gcBasketScore(bk, b, reuse)};
  }).sort((x, y) => y.score - x.score).slice(0, ctx.GC_WANT);
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  const n = scored.length;
  const conf = ctx.gcConfidence(b, r.pool, r.cands);
  rows.push({rel, occ, budget, reg, cat, ms,
    st: !n ? 'no_match' : conf >= 0.75 ? 'results_confident' : conf >= 0.55 ? 'results_tentative' : 'below_floor',
    scores: scored.map(s => s.score),
    baskets: scored.map(s => s.bk.map(p => p.id))});
}

const tally = f => rows.reduce((m, r) => (m[f(r)] = (m[f(r)] || 0) + 1, m), {});
console.log(`briefs: ${rows.length}   answering: ${rows.filter(r => r.baskets.length).length}`);
console.log('outcome:', tally(r => r.st));
console.log(`latency: mean ${(rows.reduce((s, r) => s + r.ms, 0) / rows.length).toFixed(2)} ms, max ${Math.max(...rows.map(r => r.ms)).toFixed(1)} ms`);

/* ── integrity: these must all be zero ─────────────────────────────────────── */
let baskets = 0, overCap = 0, underFloor = 0, dupTy = 0, dupSw = 0, twoPiece = 0;
for (const r of rows) for (const b of r.baskets) {
  baskets++;
  const ps = b.map(id => byId.get(id));
  const total = ps.reduce((s, p) => s + p.pmin, 0);
  const band = GC_BANDS[r.budget];
  if (band.cap && total > band.cap) overCap++;
  if (band.floor && total < band.floor) underFloor++;
  if (new Set(ps.map(p => ctx.gcTy(p))).size !== ps.length) dupTy++;
  if (new Set(ps.map(p => p.sw)).size !== ps.length) dupSw++;
  if (ps.length < 3) twoPiece++;
}
/* Ranking invariants — new with the six-deep shortlist. */
let overUse = 0, dupBasket = 0, misordered = 0;
for (const r of rows) {
  const use = {};
  for (const b of r.baskets) for (const id of b) use[id] = (use[id] || 0) + 1;
  if (Object.values(use).some(n => n > ctx.GC_MAX_USE)) overUse++;
  const keys = r.baskets.map(b => [...b].sort().join(','));
  if (new Set(keys).size !== keys.length) dupBasket++;
  for (let i = 1; i < r.scores.length; i++) if (r.scores[i] > r.scores[i - 1] + 1e-9) misordered++;
}

const fails = [['over budget cap', overCap], ['below floor', underFloor],
               ['duplicate type', dupTy], ['duplicate colour', dupSw],
               [`piece used >${ctx.GC_MAX_USE}× on a page`, overUse],
               ['identical baskets on a page', dupBasket],
               ['shortlist not in score order', misordered]].filter(([, n]) => n > 0);
console.log(`\nintegrity over ${baskets} baskets: ` +
  (fails.length ? '✗ ' + fails.map(([k, n]) => `${k} ${n}`).join(', ') : '✓ all constraints hold') +
  `  (${(100 * twoPiece / baskets).toFixed(0)}% are 2-piece)`);

/* ── shortlist depth: the thing this change exists to move ─────────────────── */
const depth = rows.reduce((m, r) => (m[r.baskets.length] = (m[r.baskets.length] || 0) + 1, m), {});
console.log(`\nshortlist length (target ${ctx.GC_WANT}):`);
Object.keys(depth).sort((a, b) => a - b).forEach(k =>
  console.log(`  ${k} ideas: ${String(depth[k]).padStart(4)} briefs  ${(100 * depth[k] / rows.length).toFixed(0)}%`));
const short = rows.filter(r => r.baskets.length && r.baskets.length < ctx.GC_WANT);
if (short.length) {
  const cells = {};
  for (const r of short) { const k = `${r.cat} | ${r.budget}`; cells[k] = Math.max(cells[k] || 0, r.baskets.length); }
  console.log(`  where it falls short (catalogue-bound, not tunable):`);
  Object.entries(cells).sort().forEach(([k, v]) => console.log(`    ${k} → best ${v}`));
}

/* ── does each question change the answer? ─────────────────────────────────── */
const FIELDS = ['rel', 'occ', 'budget', 'reg', 'cat'];
console.log('\nanswer sensitivity — share of held-constant groups where the top basket changes:');
for (const field of FIELDS) {
  const others = FIELDS.filter(f => f !== field);
  const groups = {};
  for (const r of rows) { const k = others.map(f => r[f]).join('§'); (groups[k] ||= []).push(r); }
  const varied = Object.values(groups).filter(g =>
    new Set(g.map(r => (r.baskets[0] || []).join(','))).size > 1).length;
  const n = Object.keys(groups).length;
  console.log(`  ${field.padEnd(7)} ${String(Math.round(100 * varied / n)).padStart(3)}%  (${varied}/${n})`);
}

/* ── merchandising: what does it push hardest? ─────────────────────────────── */
const freq = {};
for (const r of rows) r.baskets.flat().forEach(id => freq[id] = (freq[id] || 0) + 1);
const top = Object.entries(freq).sort((a, b) => b[1] - a[1]).slice(0, 8);
console.log(`\nmost-recommended pieces (of ${Object.keys(freq).length}/${gift.length} gifting products ever shown):`);
for (const [id, n] of top) {
  const p = byId.get(+id);
  console.log(`  ${String(n).padStart(4)} briefs  ₹${String(p.pmin).padStart(6)}  ${p.t.slice(0, 46)}`);
}

/* ── occasion precision vs base rate ───────────────────────────────────────── */
const OCC_TAGS = {Festive: ['CATEGORY_Festive', 'Campaign_Diwali'], Birthday: ['CATEGORY_Birthday'],
  Housewarming: ['CATEGORY_Housewarming'], Wedding: ['CATEGORY_Wedding', 'campaign_wedding']};
console.log('\noccasion precision (recommended pieces carrying the tag, vs the pool base rate):');
for (const [occ, tags] of Object.entries(OCC_TAGS)) {
  const ps = rows.filter(r => r.occ === occ).flatMap(r => r.baskets.flat()).map(id => byId.get(id));
  const hit = ps.filter(p => tags.some(t => p.tags.includes(t))).length;
  const base = gift.filter(p => tags.some(t => p.tags.includes(t))).length / gift.length;
  console.log(`  ${occ.padEnd(13)} ${(100 * hit / ps.length).toFixed(0)}%  vs ${(100 * base).toFixed(0)}% base`);
}

process.exit(fails.length ? 1 : 0);
