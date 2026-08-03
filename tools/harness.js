/* Shared loader for the node-side harnesses.
 *
 * concierge-search.js is browser code: it reads PRODUCTS, SLOTS, VOCAB, COPY and
 * a handful of helpers that live in app.js, and it declares everything with
 * top-level const/let, which land in the vm's declarative record and are
 * invisible on the context object. So each harness has to stub the globals and
 * re-export the names it wants. sweep-intent.js and stress-concierge.js each
 * grew their own copy of that dance; these two are the third and fourth, which
 * is where it becomes worth having one.
 *
 * sweep-intent.js and stress-concierge.js are deliberately NOT migrated onto
 * this. They are green, their stub sets differ in ways that matter (stress
 * loads search.js for the real tokeniser; sweep-intent stubs imgsFor to kill the
 * photography term), and rewriting a passing integrity harness to save some
 * lines is how you end up with a harness that agrees with itself.
 */

const fs = require('fs'), vm = require('vm'), path = require('path');

const CLONE = path.dirname(__dirname);
const read = (f, fallback) => {
  try { return JSON.parse(fs.readFileSync(path.join(CLONE, f), 'utf8')); }
  catch (e) { if (fallback !== undefined) return fallback; throw e; }
};

/* app.js's swatch map, near enough. colourNear() reads it, so the pairing
   scores in a harness only mean something if these are the same colours the
   browser resolves. */
const CMAP = {blue:'#3F5E7A','navy blue':'#2A3A4F',white:'#F2EFE9',grey:'#8C8880',black:'#23211F',
  ivory:'#EDE6D8',green:'#5A6B52',pink:'#C9A0A0',multi:'#B08D6A',brown:'#6B5140',beige:'#CBB99F',
  yellow:'#D7B65C',red:'#9C4438',purple:'#6B5A78',silver:'#B9B7B2',orange:'#C97B4A',gold:'#B99757',
  natural:'#CBB99F',charcoal:'#3A3A38',olive:'#5A6B52',teal:'#3F6B6B',maroon:'#6B2F2F'};
const DEPT_JEWELLERY = new Set(['Earrings','Necklaces','Bracelets','Charms & Pendants','Jewelry','Ring','Brooches & Lapel Pins']);
const DEPT_APPAREL   = new Set(['Apparel & Accessories','Scarves','Luggage & Bags']);
const DEPT_FOR_SEC   = {'Men':'apparel', 'Women':'apparel', 'Accessories':'apparel',
                        'Jewellery':'jewellery', 'House & Home':'home'};

/* Every name a harness may want out of concierge-search.js. Adding one here is
   how a new function becomes testable. */
const EXPORTS = ['resolve', 'resolveKeyword', 'describe', 'whyRail', 'whyDominant',
  'whyShare', 'whyTagged', 'whyTrim', 'whyName', 'copyOf', 'pairsWith', 'pairsRanked',
  'pairOK', 'lookFor', 'looksFor', 'lookWhy', 'lookHead', 'colourNear', 'matFamily', 'slotsClash',
  'PAIRS', 'plural', 'scopeOf', 'guardOf', 'gaps', 'refine', 'askLocal', 'askSlot',
  'askPrice', 'localSlots', 'hasHardSlot', 'softHas', 'SOFT', 'HARD',
  'nudges', 'groundedTerms', 'secPick', 'slotsOf', 'canon',
  'WHY_MIN', 'WHY_LIFT', 'WHY_ORDER', 'WHY_PHRASE', 'LOOK_NEAR', 'OCC_FOR',
  'CLARIFY_MIN', 'ASK'];

function load(opts){
  opts = opts || {};
  const PRODUCTS = read('data/products.json');
  let SLOTS, VOCAB;
  try {
    SLOTS = read('data/facet-index.json');
    VOCAB = read('data/slot-vocab.json');
  } catch (e) {
    console.error('data/facet-index.json missing — run: python3 tools/build-facets.py');
    process.exit(1);
  }
  const COPY = read('data/copy.json', null);
  if (!COPY && opts.needCopy) {
    console.error('data/copy.json missing — run: python3 tools/fetch-copy.py');
    process.exit(1);
  }

  const ctx = {
    PRODUCTS, console, Math, JSON, Map, Set, Object, Array, String, Number,
    RegExp, Date, Error, isNaN, parseInt, parseFloat,
    inr: n => '₹' + Math.round(n).toLocaleString('en-IN'),
    // Photography is on disk or it is not; either way it must not be the reason
    // one product outranks another in a scoring test.
    imgsFor: () => [],
    sxSearch: () => [],
    swatchOf: c => { const k = String(c).toLowerCase();
      if (CMAP[k]) return CMAP[k];
      for (const n in CMAP) if (k.includes(n)) return CMAP[n];
      return '#B4A896'; },
    // Mirrors app.js exactly, including its precedence: the facet section is
    // authoritative and `ty` is only the fallback. A stub that kept the old
    // ty-only rule would let the harness pass a gate the browser fails.
    deptOf: p => {
      const sec = (SLOTS[String(p.id)] || {}).sec;
      if (DEPT_FOR_SEC[sec]) return DEPT_FOR_SEC[sec];
      const t = p.ty || '';
      if (t === '' || t === 'shop-bundle') return 'unclassed';
      if (DEPT_JEWELLERY.has(t)) return 'jewellery';
      if (DEPT_APPAREL.has(t)) return 'apparel';
      return 'home'; }
  };
  // Mirrors app.js's secPick. Omitting it makes nudges() fall through to
  // catalogue-wide counts, and the test then agrees with itself.
  ctx.secPick = (k) => {
    if (k === 'home')      return p => p.sec.includes('gifting') && ctx.deptOf(p) === 'home';
    if (k === 'jewellery') return p => p.sec.includes('gifting') && ctx.deptOf(p) === 'jewellery';
    return p => p.sec.includes(k);
  };
  ctx.window = ctx; ctx.globalThis = ctx;
  vm.createContext(ctx);

  const src = fs.readFileSync(path.join(CLONE, 'concierge-search.js'), 'utf8');
  vm.runInContext(src + '\n;(' + JSON.stringify(EXPORTS) +
    ').forEach(n => { try { globalThis[n] = eval(n); } catch (e) {} });', ctx);

  /* The module's own `let SLOTS = {}` shadows anything set before evaluation and
     the export epilogue has just copied those empties onto the context, so the
     real data has to be pushed back in afterwards. */
  ctx.SLOTS = SLOTS; ctx.VOCAB = VOCAB; ctx.COPY = COPY || {};
  vm.runInContext('SLOTS=this.SLOTS;VOCAB=this.VOCAB;COPY=this.COPY;', ctx);

  return {ctx, PRODUCTS, SLOTS, VOCAB, COPY: COPY || {},
          slotsOf: p => SLOTS[String(p.id)] || {}};
}

module.exports = {load, CLONE, read};
