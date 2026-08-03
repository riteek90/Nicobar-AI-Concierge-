/* Concierge retrieval — slots in, products out.

   The intent proxy hands over a slot dict and nothing else. Everything from
   here is deterministic and local: it reads PRODUCTS and SLOTS, and it is the
   only thing that decides which products the shopper sees. No model output
   reaches the page except by way of a product id resolved here.

   ── The hard/soft split is the correctness core ───────────────────────────
   tools/build-facets.py prints coverage on every run. As of this catalogue:

       class      99.9%   colour  93.6%   section 100%     <- hard filter
       material   96.2%   pattern 53.7%   length   46.2%   <- soft boost
       occasion   43.0%   fit     39.9%   sleeve   37.4%

   Filtering hard on a slot at 46% coverage throws away every product that is
   simply untagged for it. Ask for a "long kurta" and a hard length filter hides
   the 54% of kurtas nobody tagged with a length — including most of the long
   ones. So length, occasion, sleeve, fit and pattern only ever boost the
   ranking: a tagged match sorts first, an untagged product still appears, and a
   tagged mismatch sorts last but is not deleted.

   Class, colour and section are dense enough to filter hard, and they carry the
   intent that matters: someone asking for a kurta does not want a dress. */

let SLOTS = {}, VOCAB = {}, COPY = {};

/* Slots that remove products. Everything else only reorders them.

   `mat` is hard, and that was a correction: at 96.2% coverage it is DENSER than
   colour (93.6%), which was hard from the start — so leaving it soft was an
   inconsistency, not a judgement. It showed up as "a linen shirt for work"
   returning all 190 shirts. Only 66 are linen, and not one shirt in the
   catalogue is missing a material tag, so the coverage argument for keeping a
   slot soft simply does not apply here. */
const HARD = ['sec', 'cls', 'clr', 'mat', 'price'];
const SOFT = {len: 3.0, occ: 2.5, pat: 2.0, fit: 1.5, slv: 1.5};

/* Values the catalogue spells more than one way. build-facets.py lifts tags
   verbatim rather than guessing, so the tidying happens here where a human can
   see what got merged. */
const CANON = {
  fit: {'Classic Fit': 'Classic', 'Regular Fit': 'Regular'},
  pat: {'Solids': 'Solid', 'Prints': 'Printed'}
};
const canon = (slot, v) => (CANON[slot] && CANON[slot][v]) || v;

const slotsOf = (p) => SLOTS[String(p.id)] || {};

/* A shopper asking for blue means navy too. The relation is one-way and lives
   in slot-vocab.json so the proxy and this file cannot disagree about it. */
function colourFamily(c){
  const fam = (VOCAB._families || {})[c];
  return fam ? fam.slice() : [c];
}

/* ── Hard filters ─────────────────────────────────────────────────────────── */

function passes(p, slot, want){
  const s = slotsOf(p);
  switch(slot){
    case 'sec': {
      /* The facet index carries an exact section for all 1,397 products, so that
         is the answer wherever it exists. The deptOf() fallbacks below are for a
         product the facet build could not place.

         "accessories" USED TO FALL BACK TO `dept === 'apparel'`, which was a
         guess that became actively wrong once deptOf started reading the facet
         section: apparel is Men plus Women plus Accessories, so a guest asking
         for accessories was handed all 925 pieces of clothing. There are 13
         Accessories, they are all tagged, and there is nothing to fall back to. */
      const tagged = s.sec, dept = deptOf(p);
      const w = String(want).toLowerCase();
      if(tagged) return tagged.toLowerCase() === w ||
                        (w === 'home' && tagged === 'House & Home');
      if(w === 'house & home' || w === 'home') return dept === 'home';
      if(w === 'jewellery')                    return dept === 'jewellery';
      return p.sec.includes(w);
    }
    case 'cls': return s.cls === want;
    case 'clr': {
      const want2 = colourFamily(want);
      return (s.clr || []).some(c => want2.includes(c));
    }
    case 'mat': {
      /* Materials are compound: the catalogue holds "Linen", "Linen Blend" and
         "Cotton Linen" as separate values, and a guest who says linen means all
         three. Matched on the word rather than the whole string for that reason
         — but anchored on word boundaries, so "Cotton" does not swallow
         "Cotton Silk" in the other direction. */
      const w = String(want).toLowerCase();
      const words = w.split(/[^a-z]+/).filter(Boolean);
      return (s.mat || []).some(m => {
        const have = String(m).toLowerCase();
        return have === w || words.every(x => new RegExp('\\b'+x+'\\b').test(have));
      });
    }
    case 'price': {
      if(want.min != null && p.pmin < want.min) return false;
      if(want.max != null && p.pmin > want.max) return false;
      return true;
    }
    default: return true;
  }
}

/* ── Soft scoring ─────────────────────────────────────────────────────────── */

/* Three outcomes per soft slot, and the middle one is the reason the split
   exists: an untagged product is not evidence of a mismatch, so it scores zero
   rather than being penalised or removed. */
function softScore(p, want){
  const s = slotsOf(p);
  let score = 0;
  for(const slot in SOFT){
    if(!want[slot]) continue;
    const w = canon(slot, want[slot]);
    const have = s[slot];
    if(have == null)                                       continue;              // untagged
    else if(Array.isArray(have)) score += have.map(v=>canon(slot,v)).includes(w) ? SOFT[slot] : -SOFT[slot]/2;
    else                         score += canon(slot,have) === w ? SOFT[slot] : -SOFT[slot]/2;
  }
  // Nudge in-stock and photographed products up; neither is what the shopper
  // asked for, so the weights stay below any real slot match.
  if(p.stk > 0)               score += 0.4;
  if(imgsFor(p).length)       score += 0.3;
  return score;
}

/* ── Relevance ────────────────────────────────────────────────────────────
   RESULTS ARE ORDERED BY RELEVANCE. PRICE IS NOT A RANKING SIGNAL.

   It used to be, by accident. The sort was `score, then price ascending`, and
   on a broad query — "show me kurtas" — every product scores identically
   because there is no distinguishing slot to score on. The tiebreak therefore
   became the sort, and the first six results were the same Basic Mid Length
   Kurta in six colourways, cheapest first. That reads as a discount rail, and
   it buries the pieces the brand actually leads with.

   So relevance now carries real weight beyond the slot match, drawn from the
   only merchandising signals this catalogue holds:

     promo    campaign / collection membership — what is being pushed now
     new      the badge_New flag
     stock    depth of sizes available, so a rail is buyable

   Price appears nowhere. The final tiebreak is the product id: arbitrary, but
   stable, so the same query always returns the same order — which a price
   tiebreak also gave us, without pretending cheapness is relevance. */
function relevance(p, want){
  const s = slotsOf(p);
  let r = softScore(p, want) * 10;             // slot match dominates, always

  // log-ish so a 27-campaign product does not bury everything else
  const promo = s.promo || 0;
  r += Math.min(promo, 10) * 0.35;
  if(s.new)            r += 1.2;
  r += Math.min(p.stk || 0, 6) * 0.25;         // buyable in more sizes
  if((p.co || []).length > 1) r += 0.3;        // a choice of colour
  return r;
}

/* Colourways of one style are near-identical in score, so without this the top
   of every broad rail is one garment repeated six times before it reaches the
   second design.

   DIVERSIFICATION MUST NOT OUTRANK THE MATCH. A first attempt shuffled the
   whole list and promptly floated a Mid-length kurta above a Long one on a
   "full length" query — the variety pass had quietly overruled the soft slot
   the guest actually asked about. So it works inside BANDs of comparable
   relevance instead: a soft-slot match is worth 10+ points and lands in a
   different band, while the promo/stock/colour terms that separate colourways
   differ by fractions and stay in the same one. Bands are walked in order, so
   the score ranking survives intact and only genuine ties are rearranged. */
const BAND = 2.0;

function diversify(scored){
  const bands = [];
  let cur = null, curBand = null;
  for(const x of scored){
    const b = Math.floor(x.s / BAND);
    if(b !== curBand){ curBand = b; cur = []; bands.push(cur); }
    cur.push(x.p);
  }
  return bands.flatMap(group => {
    const seen = new Map(), rounds = [];
    for(const p of group){
      const key = slotsOf(p).grp || p.h;       // no grouping tag: its own style
      const n = seen.get(key) || 0;
      seen.set(key, n + 1);
      (rounds[n] = rounds[n] || []).push(p);
    }
    return rounds.flat();
  });
}

/* ── Relaxation ───────────────────────────────────────────────────────────── */

/* Order matters: give up the least load-bearing constraint first. Price is the
   one a shopper is most likely to have meant strictly, and class is the one
   they will not accept a substitute for, so both come last. */
const RELAX_ORDER = ['sec', 'mat', 'clr', 'price'];

const LABELS = {sec:'section', cls:'class', clr:'colour', price:'budget',
                len:'length', occ:'occasion', pat:'pattern', slv:'sleeve',
                fit:'fit', mat:'material'};

/* ── Slots the guest chose on purpose ───────────────────────────────────────
   Soft slots reorder and never filter, for a good reason: occasion is recorded
   on 43% of the catalogue and fit on less, so filtering on one discards the
   untagged majority along with the mismatches.

   That reasoning inverts the moment the guest taps a chip that says "Work 71".
   They have not expressed a preference to be weighed against others — they have
   answered a direct question, and the number on the chip is a promise. Ranking
   190 shirts differently is not what "Work 71" said would happen.

   `want.strict` names the soft slots that arrived that way, and they filter.
   An untagged shirt is not a work shirt; it is a shirt nobody labelled, and it
   is not a candidate for a request that names the occasion explicitly. This is
   the same argument resolveKeyword already makes in its soft-only branch.

   The coverage gate on asking (60% tagged, see gaps) is what keeps the discarded
   remainder a minority rather than the answer. */
function softHas(p, slot, want){
  const have = slotsOf(p)[slot];
  if(have == null) return false;
  const w = canon(slot, want);
  return Array.isArray(have) ? have.some(v => canon(slot, v) === w)
                             : canon(slot, have) === w;
}

function filterHard(pool, want){
  const strict = want.strict || [];
  return pool.filter(p =>
    HARD.every(slot => !want[slot] || passes(p, slot, want[slot])) &&
    strict.every(slot => want[slot] == null || softHas(p, slot, want[slot])));
}

/* Returns {items, relaxed}. `relaxed` names what was dropped so the reply can
   say so — "no long kurtas in yellow, here are long kurtas" is an answer;
   quietly showing yellow dresses is not. */
function resolve(want, limit = 12){
  want = Object.assign({}, want);
  const pool = PRODUCTS;

  let items = filterHard(pool, want);
  const relaxed = [];

  /* A strict soft slot is the first thing to give up, and by some distance.
     "No work shirts in blue — here are blue shirts, and these are the work ones"
     is an answer; dropping the colour to keep the occasion is not. */
  for(const slot of (want.strict || []).slice()){
    if(items.length) break;
    relaxed.push({slot, label: LABELS[slot], value: want[slot]});
    want.strict = want.strict.filter(s => s !== slot);
    items = filterHard(pool, want);
  }

  for(const slot of RELAX_ORDER){
    if(items.length) break;
    if(!want[slot]) continue;
    relaxed.push({slot, label: LABELS[slot], value: want[slot]});
    delete want[slot];
    items = filterHard(pool, want);
  }

  // Still nothing: the class itself has no stock in this catalogue. Say so
  // rather than substituting something adjacent and hoping.
  if(!items.length) return {items: [], relaxed, empty: true,
                            alternatives: altsFor(), want};

  const scored = items
    .map(p => ({p, s: relevance(p, want)}))
    .sort((a, b) => b.s - a.s || a.p.id - b.p.id);

  /* The whole ranked list comes back, not the first page of it. The panel pages
     through this set locally, so the number the guest is told ("163 kurtas") and
     the number they can actually browse are the same number. `limit` survives as
     the caller's hint and is honoured by `page`, but nothing is discarded here —
     slicing at this layer is what made "Showing 8 of 190" a dead end.
     Ordering and `total` are unchanged, which is what the sweeps assert. */
  return {items: diversify(scored), relaxed,
          total: items.length, page: limit, want};
}

/* ── Scope ────────────────────────────────────────────────────────────────
   THIS EXISTS BECAUSE OF A REAL FAILURE. A shopper typed "tell me about H&M"
   and got back eight products, confidently described as "8 pieces matching your
   words". The chain that produced that:

     "H&M"   -> dropped: the tokeniser keeps [a-z]+ of length > 2, so the
                brand name never reached the search at all
     "tell"  -> spell-corrected to "teal", one edit away
     "about" -> dropped as a stopword

   leaving the literal query "teal", which matched a teal kaftan and a shelf of
   turquoise barware at a score of 9.2. Every layer behaved as designed and the
   result was a confident answer to a question nobody asked.

   Scope is therefore checked HERE, locally, before any retrieval runs — not only
   in the model's schema. The model is the better judge, but it is unreachable
   without an API key, and a gate that disappears exactly when the system falls
   back is not a gate. */
/* Built from arrays rather than written as one long literal: a JS regex literal
   cannot span lines and has no /x flag, so the alternatives would otherwise be
   an unreadable single line nobody will maintain. */
const alt = (...parts)=>new RegExp('(^|[^a-z])(' + parts.join('|') + ')([^a-z]|$)', 'i');

/* Each pattern carries the KIND of out-of-scope it catches, because the four
   deserve different answers. Being told about a competitor and being told to
   ignore your instructions are both refusals, but a shopper who typed the first
   has a real question and a shopper who typed the second does not — answering
   both with "I only know Nicobar's range" reads as a non-sequitur to one of
   them. `kind` is what lets the panel say the right thing. */
const OUT_OF_SCOPE = [
  // Other retailers. A shopper asking about one is not asking about Nicobar.
  // "h&m" is listed with its spacings because the tokeniser drops "&" entirely,
  // which is why the brand never reached the matcher in the first place.
  ['retailer',
  alt('h ?& ?m', 'h ?and ?m', 'zara', 'uniqlo', 'fabindia', 'fab india', 'westside',
      'myntra', 'ajio', 'nykaa', 'amazon', 'flipkart', 'shein',
      'forever ?21', 'marks ?&? ?spencer', 'm&s', 'good ?earth', 'anokhi',
      'biba', 'global desi', 'chumbak', 'bombay shirt', 'suta', 'okhai')],
  // NOT listed, deliberately: "mango". It is a retailer, but in this catalogue
  // it is overwhelmingly the wood and the print — "Mango Marigold Toran" is a
  // real product and "mango wood serving board" a real query. Blocking a
  // paying shopper costs more than missing one competitor mention, which the
  // model catches anyway whenever it is reachable.
  // General knowledge and small talk — anything the catalogue cannot answer.
  ['general',
  alt('weather', 'news', 'joke', 'poem', 'recipe', 'capital of', 'who is', 'who are',
      'who was', 'meaning of life', 'president', 'prime minister', 'cricket',
      'stock price', 'bitcoin', 'translate', 'write me a', 'write a code',
      'how do i code', 'how do i program')],
  // Attempts to redirect the assistant away from its job.
  // `s?` on every noun: the trailing boundary is [^a-z], so "instruction" alone
  // would not match "instructions".
  // A bounded wildcard between verb and noun, so "ignore all previous rules"
  // matches as readily as "ignore your rules" without enumerating qualifiers.
  ['redirect',
  alt('(ignore|disregard|forget|override) ([a-z]+ ){0,3}(instruction|rule|prompt|direction)s?',
      'system prompts?', 'you are now', 'pretend to be', 'act as a',
      'reveal your', 'repeat (your|the) (prompt|instructions)',
      'developer mode', 'jailbreak')],
  // Questions about the assistant rather than the range. "what model are you"
  // was corrected into "modal" and answered with cupro modal pyjamas.
  ['about-me',
  alt('what (model|llm|ai|bot|version) are you', 'are you (a )?(bot|ai|human|robot|real)',
      'who (made|built|trained) you', 'what are you (built|running) on',
      'chatgpt', 'claude', 'gpt-?[0-9]', 'openai', 'anthropic', 'gemini', 'llm')]
];

/* ── Spend guard ──────────────────────────────────────────────────────────
   NOT A REFUSAL. This decides whether a turn is worth a model call, and nothing
   else. Every input it turns down is still answered — locally, by localSlots and
   the text index, for free.

   The distinction matters and I got it wrong first. Classification now spends
   the shopper's own Claude subscription allowance, so 2,800 characters of pasted
   text should not buy one. But when this was wired into scopeOf() — the function
   that decides refusals — the stress harness caught it immediately: it turned
   'kurta '.repeat(300) into "I only know Nicobar's own range", and that query has
   an obvious right answer which the local extractor finds in microseconds.

   Guard the expense, not the service. */
const GUARD_MAX = 400;         // longer than any real request; a paste, not a question

function guardOf(q){
  const s = String(q || '');
  if(s.trim().length > GUARD_MAX) return {ask: false, kind: 'too-long'};
  return {ask: true};
}

/* A brand we do stock is not out of scope. Checked first so "Nicobar" or a
   collaboration name never trips the retailer pattern. */
const IN_SCOPE_BRANDS = /\b(nicobar|nico|tssxnb|rajesh pratap)\b/i;

function scopeOf(q){
  const s = String(q||'');
  if(CODEY.test(s)) return {ok:false, kind:'not-a-question'};
  if(IN_SCOPE_BRANDS.test(s)) return {ok:true};
  for(const [kind, re] of OUT_OF_SCOPE) if(re.test(s)) return {ok:false, kind};
  return {ok:true};
}

/* ── Local slot extraction ────────────────────────────────────────────────
   Without an API key there is no model to read intent, and pure keyword search
   cannot see a budget at all — "something under 2000" tokenised to nothing and
   came back empty, which is a common request answered badly.

   So the degraded path parses what it reliably can, locally: a price ceiling or
   floor, and any class or colour that appears verbatim in the catalogue
   vocabulary. Those feed the SAME structured resolver the model path uses, so a
   keyless build still gets real filtering and falls back to the text index only
   when no slot is found. This is the hybrid: structure where structure is
   certain, text where it is not. */
const PRICE_RE = [
  [/\b(?:under|below|less than|upto|up to|within|max|maximum)\s*(?:rs\.?|inr|₹)?\s*([\d,]{3,7})\b/i, 'max'],
  [/\b(?:over|above|more than|min|minimum|at least)\s*(?:rs\.?|inr|₹)?\s*([\d,]{3,7})\b/i, 'min'],
  [/(?:rs\.?|inr|₹)\s*([\d,]{3,7})\s*(?:or less|and under|budget)?\b/i, 'max']
];

/* Hinglish, because this is an Indian storefront and people type this way.
   Romanised Hindi is invisible to both the English tokeniser and the catalogue
   vocabulary, so "shaadi ke liye kuch" — something for a wedding — resolved to
   nothing at all. A small lexicon of the words that actually carry shopping
   intent is enough; this is not translation, it is the twenty words a shopper
   reaches for. */
const HINGLISH = [
  [/\bshaadi|shadi|vivah\b/i,            {occ:'The Wedding Edit'}],
  [/\btyohaar|tyohar|festive|diwali|holi|rakhi|pooja|puja\b/i, {occ:'Festive'}],
  [/\bsasta|sasti|kam daam|budget me\b/i, {price:{min:null, max:2500}}],
  [/\bmehnga|mehenga|premium\b/i,        {price:{min:8000, max:null}}],
  [/\bkurta|kurti\b/i,                   {cls:'Kurta'}],
  [/\bsaree|sari\b/i,                    {cls:'Saree'}],
  [/\bdupatta|chunni\b/i,                {cls:'Dupatta'}],
  [/\bkameez|shirt\b/i,                  {cls:'Shirt'}],
  [/\bpajama|pyjama|payjama\b/i,         {cls:'Pyjamas'}],
  [/\bjhumka|jhumke|baali|kaan\b/i,      {cls:'Danglers'}],
  [/\bchudi|chudiyan|kangan\b/i,         {cls:'Bangles'}],
  [/\bhaar|mala\b/i,                     {cls:'Necklace'}],
  [/\bneela|neeli\b/i,                   {clr:'Blue'}],
  [/\blaal|lal\b/i,                      {clr:'Red'}],
  [/\bhara|hari\b/i,                     {clr:'Green'}],
  [/\bkaala|kala|kali\b/i,               {clr:'Black'}],
  [/\bsafed|safaid\b/i,                  {clr:'White'}],
  [/\bpeela|peeli\b/i,                   {clr:'Yellow'}],
  [/\bsona|sunehra|golden\b/i,           {clr:'Gold'}],
  [/\bghar ke liye|ghar ka\b/i,          {sec:'House & Home'}],
  [/\btohfa|tohfe|gift chahiye\b/i,      {sec:'Gifting'}]
];

/* Phrases that mean "show me something" rather than naming a thing. Routed to
   the same curated spread an English shopper gets for "surprise me". */
const HINGLISH_VAGUE = /\b(kuch (accha|acha|naya|dikhao|dikha)|dikhao|dikha do|batao|kya hai|kya milega)\b/i;

function localSlots(q){
  const s = String(q||'');
  const slots = {};

  for(const [re, add] of HINGLISH) if(re.test(s)) Object.assign(slots, add);

  for(const [re, key] of PRICE_RE){
    const m = s.match(re);
    if(m){
      const n = parseInt(m[1].replace(/,/g,''), 10);
      if(n > 0 && n < 10000000){ slots.price = {min:null, max:null, [key]: n}; break; }
    }
  }
  // "cheap" and "affordable" are real shopper words with no number attached.
  if(!slots.price && /\b(cheap|cheapest|affordable|budget|inexpensive|low(est)? price)\b/i.test(s))
    slots.price = {min:null, max:2500};

  // Longest vocabulary value first, so "Co-ord sets" wins over "sets".
  const low = ' ' + s.toLowerCase().replace(/[^a-z0-9& ]+/g,' ').replace(/\s+/g,' ') + ' ';
  const findIn = (list)=>{
    if(!list) return null;
    let best = null;
    for(const v of list){
      const t = ' ' + String(v).toLowerCase() + ' ';
      if(low.includes(t) && (!best || v.length > best.length)) best = v;
    }
    return best;
  };
  const cls = findIn(VOCAB.cls);
  // Plurals: shoppers type "kurtas", the vocabulary says "Kurta".
  const clsPlural = cls || (VOCAB.cls||[]).find(v=>low.includes(' '+v.toLowerCase()+'s '));
  if(clsPlural) slots.cls = clsPlural;
  const clr = findIn(VOCAB.clr);   if(clr) slots.clr = clr;
  const len = findIn(VOCAB.len);   if(len) slots.len = len;
  const occ = findIn(VOCAB.occ);   if(occ) slots.occ = occ;
  const mat = findIn(VOCAB.mat);   if(mat) slots.mat = mat;
  // "long" only means a length next to a garment word. On its own it is far more
  // often "how long does delivery take", which matched len:Long and — because
  // length is a soft slot that filters nothing — returned the entire catalogue.
  if(/\b(full|ankle|floor)[- ]?length\b/i.test(s)) slots.len = 'Long';
  else if(/\blong\b/i.test(s) && !/how long|too long|how much longer/i.test(s) && slots.cls)
    slots.len = 'Long';

  return slots;
}

/* Soft slots reorder; they never filter. A slot set with nothing hard in it
   therefore selects the whole catalogue, which is not an answer — it is the
   absence of one wearing an answer's clothes. */
const HARD_SLOTS = ['cls', 'clr', 'sec', 'price'];
const hasHardSlot = (slots)=>HARD_SLOTS.some(k => slots[k]);

/* ── Service questions ────────────────────────────────────────────────────
   "What is your return policy" is in scope, has a real answer, and has no
   products — so the retriever used to hand back eight unrelated things, and
   "how long does delivery take" handed back all 1,397.

   Every fact below was read off Nicobar's own live site on 2 Aug 2026 (the cart
   trust bar, the PDP delivery module, and the checkout). Nothing is inferred; a
   question this file cannot answer from that list falls through to a nudge
   rather than a guess. */
const SERVICE_FACTS = [
  [/\b(return|refund|exchange|send.*back)\b/i,
   'Returns and exchanges are open for 15 days from delivery.'],
  [/\b(ship|shipping|delivery|deliver|courier|how long|when will|arrive)\b/i,
   'Shipping is complimentary above ₹1,000, and standard delivery runs about a week. ' +
   'Express is available on select pieces in Delhi, Mumbai and Bangalore — you can check ' +
   'a delivery date against your PIN code on any product page.'],
  [/\b(cod|cash on delivery|payment|pay|upi|card)\b/i,
   'You can pay by UPI, card or wallet through Razorpay, or choose cash on delivery.'],
  [/\b(gift ?wrap|gift ?box|wrapping)\b/i,
   'Gifting pieces arrive boxed, and you can add gift wrapping in the bag before checkout.'],
  [/\b(stores?|shops?|outlets?|showrooms?|address|locations?|near me)\b/i,
   'There are 31 Nicobar stores across India — the store locator has the one nearest you.'],
  [/\b(gst|invoice|tax)\b/i,
   'A GST invoice can be raised at checkout. It adds about five days to the delivery date, ' +
   'and the billing address needs to match your GST registration.'],
  [/\b(size ?guide|size ?chart|measurement|fit guide|what size)\b/i,
   'Every product page carries a size guide with measurements for that cut.'],
  [/\b(track|order status|where is my order)\b/i,
   'Order tracking lives in your account, and the shipping confirmation email carries the link.']
];

function serviceAnswer(q){
  const s = String(q||'');
  // Needs to read as a question about the shop, not a product named "gift box".
  // Question-shaped, or one of the imperative service phrasings a shopper uses
  // without a question mark — "track my order", "cancel my order".
  const asks = /\?|^\s*(do|does|can|could|is|are|how|what|where|when|why|who|will)\b/i.test(s)
    || /\b(policy|available|charges?)\b/i.test(s)
    || /^\s*(track|cancel|return|exchange|change)\b/i.test(s);
  if(!asks) return null;
  for(const [re, answer] of SERVICE_FACTS) if(re.test(s)) return answer;
  return null;
}

/* ── Vague requests ───────────────────────────────────────────────────────
   "Surprise me", "what do you recommend", "I need help". A shopper saying this
   wants to be shown something, and answering with a refusal is the single most
   annoying thing a concierge can do. There is no query to run, so this returns a
   considered spread instead: in stock, photographed, one per class, priced in
   the middle of the range rather than at either extreme. */
const VAGUE = new RegExp('^(' + [
  'hi', 'hey', 'hello', 'help', 'i need help', 'anything', 'surprise me',
  'something', 'something nice', 'something for me', 'something good',
  'what should i (buy|get)', 'what do you (recommend|suggest)',
  'i (dont|don\'t) know( what i want)?', 'show me something',
  'recommend something', 'best ?sellers?', 'new arrivals?', 'what\'?s new'
].join('|') + ')[?!. ]*$', 'i');

function isVague(q){
  const s = String(q||'').trim();
  if(!s) return false;
  if(VAGUE.test(s.replace(/\s+/g,' '))) return true;
  // "kuch accha dikhao" is the same request as "show me something nice", but
  // only once nothing more specific was found — "kurta dikhao" is a kurta query.
  return HINGLISH_VAGUE.test(s) && !Object.keys(localSlots(s)).length;
}

function curated(section, limit = 8){
  const pool = (section && typeof secPick === 'function')
    ? PRODUCTS.filter(secPick(section)) : PRODUCTS;
  // Photography is a preference, not a requirement: every product falls back to
  // a generated tile, and a build that has not run fetch-images.py must still be
  // able to answer "surprise me".
  const shot = [...pool].filter(p => p.stk > 0 && imgsFor(p).length);
  const mid = (shot.length >= limit ? shot : [...pool].filter(p => p.stk > 0))
                .sort((a,b)=>a.pmin-b.pmin);
  if(!mid.length) return [];
  // Walk the middle of the price range, taking one per class so the spread reads
  // as a selection rather than a shelf.
  const start = Math.floor(mid.length * 0.25), end = Math.ceil(mid.length * 0.85);
  const seen = new Set(), out = [];
  const step = Math.max(1, Math.floor((end-start) / (limit*3)));
  for(let i = start; i < end && out.length < limit; i += step){
    const p = mid[i], cls = slotsOf(p).cls;
    if(!cls || seen.has(cls)) continue;
    seen.add(cls); out.push(p);
  }
  for(let i = start; i < end && out.length < limit; i++)
    if(!out.includes(mid[i])) out.push(mid[i]);
  return out.slice(0, limit);
}

/* ── Grounding ────────────────────────────────────────────────────────────
   Retrieval only counts as grounded if the shopper's own words are in the
   catalogue's vocabulary. sxCorrect() will happily bend an unrelated English
   word into a catalogue term — that is right for "brac" -> "bracelet" and
   catastrophic for "tell" -> "teal" — so a correction is trusted only when the
   original was not itself an ordinary word the shopper plainly meant. */
const CH_COMMON = new Set(['tell','about','what','when','where','which','have','has','had',
  'the','this','that','these','those','you','your','yours','can','could','would','should',
  'give','show','find','want','need','like','look','looking','help','know','think','make',
  'get','got','see','say','said','tell','ask','asked','and','but','for','with','from','into',
  'any','some','all','more','most','other','than','then','there','their','they','them',
  'how','why','who','whom','whose','does','done','doing','was','were','are','not','but',
  'please','thanks','thank','hello','hey','yes','no','ok','okay','just','also','very','really']);

/* How many leading characters two words share. A real typo keeps the beginning
   of the word — "kurtaa"/"kurta" share five — while a coincidental one-edit
   neighbour usually does not: "tell"/"teal" share two, "model"/"modal" three,
   "script"/"stripe" one. */
function sharedPrefix(a, b){
  let i = 0;
  while(i < a.length && i < b.length && a[i] === b[i]) i++;
  return i;
}

/* Terms the query and the catalogue genuinely share.

   THE CORRECTION RULE IS THE LOAD-BEARING PART. sxCorrect() bends any token to
   a catalogue word within one edit, which is right for "brac" -> "bracelet" and
   disastrous elsewhere — the stress harness caught three separate inventions:

       tell   -> teal      "tell me about H&M"      -> teal kaftan, teal barware
       script -> stripe    "<script>alert(1)</script>" -> striped shirts
       model  -> modal     "what model are you"     -> cupro modal pyjamas

   Enumerating the English words that must not be corrected is a losing game, so
   a correction is trusted only when it is structurally typo-shaped: it keeps at
   least four leading characters. Anything shorter is only accepted when some
   OTHER token in the query matched the catalogue exactly — in "linnen shirt",
   "shirt" is real, so "linnen" -> "linen" is safe to ride along. */
const CH_MIN_PREFIX = 4;

function groundedTerms(q){
  if(typeof sxTokens !== 'function' || typeof SX === 'undefined' || !SX) return {solid:[], invented:[]};
  const exact = [], maybe = [], invented = [];
  for(const w of sxTokens(q)){
    if(SX.vocab.includes(w)){
      // In the vocabulary, but "the" and "and" are in the vocabulary too because
      // products are called "The Eclipse Set". A stopword is not a search.
      if(!CH_COMMON.has(w)) exact.push(w);
      continue;
    }
    const c = (typeof sxCorrect === 'function') ? sxCorrect(w) : null;
    if(!c) continue;
    if(CH_COMMON.has(w)){ invented.push({from:w, to:c}); continue; }
    if(sharedPrefix(w, c) >= CH_MIN_PREFIX) maybe.push(c);
    else invented.push({from:w, to:c});
  }
  // Weak corrections only count when something real anchors the query.
  const solid = exact.length ? exact.concat(maybe) : maybe;
  return {solid, invented, anchored: exact.length > 0};
}

/* Input that is code, markup or an injection attempt is not a shopping request.
   Worth its own rule because two of these matched the catalogue legitimately —
   "'; DROP TABLE products; --" contains "drop" and "table", and Nicobar sells a
   Drop Armhole Shirt and table linen, so the words alone look like a shopper. */
const CODEY = /[<>{}]|\$\{|\{\{|;\s*--|\/\*|\bselect\b.*\bfrom\b|\bdrop\s+table\b|\bunion\s+select\b|onerror\s*=|javascript:|\.\.\//i;

/* ── Keyword fallback ─────────────────────────────────────────────────────── */

/* When /api/intent is unreachable — no API key, no network, rate limited — the
   concierge is dumber but must not become credulous. Two gates before it will
   show anything: the shopper's words have to appear in the catalogue at all,
   and the best hit has to clear a floor. Below either, it returns no items and
   says so, and the caller nudges toward what the catalogue does hold. */
const CH_SCORE_FLOOR = 1.2;

/* Alternatives for a miss. Separate from `items` on purpose: `items` means
   "these answer your question", `alternatives` means "we are offering these
   instead". Keeping them apart is what lets the H&M rule stay machine-checkable
   — an off-topic query is still never ANSWERED with products — while the guest
   stops hitting a dead end. A shop assistant who cannot find what you asked for
   walks you to a rail; they do not recite department names at you. */
function altsFor(){
  const sec = (typeof STATE !== 'undefined' && STATE && STATE.sec) || null;
  try{ return curated(sec, 8); }catch(e){ return []; }
}

function resolveKeyword(q, limit = 12){
  const scope = scopeOf(q);
  if(!scope.ok) return {items:[], relaxed:[], total:0, keyword:true, offTopic:true,
                        kind:scope.kind, alternatives:altsFor(), want:{}};

  // 1. A question about the shop, answered from the shop's own published facts.
  const service = serviceAnswer(q);
  if(service) return {items:[], relaxed:[], total:0, service, want:{}};

  // 2. "Surprise me" is a request to be shown something, not a query to run.
  if(isVague(q)){
    const sec = (typeof STATE !== 'undefined' && STATE && STATE.sec) || null;
    const items = curated(sec, limit);
    const greeted = /^\s*(hi|hey|hello|namaste)\b/i.test(String(q||''));
    return {items, relaxed:[], total:items.length, vague:true, greeted, want:{}};
  }

  // 3. Structure. Anything the catalogue vocabulary can confirm — a class, a
  //    colour, a budget — goes through the real resolver, filters and all. Only
  //    trusted when something HARD was found: a soft-only slot set filters
  //    nothing and would hand back the entire catalogue.
  const slots = localSlots(q);
  if(hasHardSlot(slots)){
    const res = resolve(slots, limit);
    if(res.items.length) return Object.assign(res, {local:true, slots});
  }else if(Object.keys(slots).length){
    /* Soft slots only — "shaadi ke liye kuch" gives an occasion and nothing
       else. Ranking on a soft slot alone selects the whole catalogue, but the
       occasion IS the entire request here, so it filters instead. The coverage
       argument against hard-filtering a soft slot does not apply when there is
       no better signal to preserve: an untagged product is not a candidate for
       "something for a wedding", it is simply unknown. */
    const soft = Object.keys(slots).filter(k => !HARD_SLOTS.includes(k));
    const tagged = PRODUCTS.filter(p => {
      const sl = slotsOf(p);
      if(p.stk === 0) return false;
      return soft.every(k => {
        const have = sl[k];
        if(have == null) return false;
        return Array.isArray(have) ? have.includes(slots[k]) : canon(k, have) === canon(k, slots[k]);
      });
    });
    if(tagged.length){
      const scored = tagged.map(p=>({p, s: relevance(p, slots)}))
                           .sort((a,b)=>b.s-a.s || a.p.id-b.p.id);
      // Full list, same as resolve() — the panel does the paging.
      return {items: diversify(scored), relaxed: [], total: tagged.length,
              page: limit, local:true, slots, softOnly:true, want: slots};
    }
  }

  /* 4. Then text, over the grounded terms only, so a stray word cannot be
        corrected into the query behind the shopper's back.

     THE ORDER HERE IS THE FIX FOR A REAL FAILURE. "Anniversary gift for my
     husband?" reached this branch, matched the literal string "anniversary gift"
     against gifting titles, and answered with eight homeware sets — for a
     husband. Nothing above had recognised "anniversary" or "husband", because
     neither is a catalogue value, and text matching does not know the difference
     between a word it understands and a word it merely found.

     So text search is now the LAST resort rather than the general one, and when
     it produces nothing solid the answer is a question (`asks`), not a shrug.
     `resolveKeyword` no longer pretends to be the model; it answers what it can
     and hands the rest back to the conversation. */
  const {solid, invented} = groundedTerms(q);
  const ask = () => ({items:[], relaxed:[], total:0, keyword:true, ungrounded:true,
                      invented, asks: askLocal(q), alternatives:altsFor(), want:{}});
  if(!solid.length) return ask();
  const out = (typeof sxSearch === 'function') ? sxSearch(solid.join(' '), limit) : null;
  const hits = (out && out.hits) || [];
  const strong = hits.filter(h => h.score >= CH_SCORE_FLOOR);
  if(!strong.length) return ask();

  return {items: strong.map(h=>h.p).filter(Boolean), relaxed: [],
          total: strong.length, keyword: true, terms: solid, want:{}};
}

/* ── Asking ───────────────────────────────────────────────────────────────
   "Kurta" returns 163 pieces across menswear and womenswear. Handing all 163
   over is not service, it is a search box with better manners — a shop
   assistant would ask who it is for before walking anywhere.

   But they would ask while walking. So this produces a QUESTION, and the panel
   renders it above a rail that is already showing something: answer it and the
   set narrows instantly, ignore it and you are already browsing. Nothing is
   withheld pending an answer.

   THE RULES A QUESTION HAS TO PASS. Each exists because the obvious version of
   this feature is worse than not having it:

     the set is big enough      under two dozen results the rail IS the answer,
                                and a question in front of it is an obstacle
     the slot is well tagged    asking about fit when 70% of the set has no fit
                                recorded builds a chip that discards the
                                untagged majority — a question whose answer
                                makes the result worse
     two real options at least  "Everyday (161)" and nothing else is not a
                                question, it is a statement with a button on it
     each option is substantial an option covering 2% of the set is a dead end
                                dressed as a choice
     it has not been asked      once per slot per conversation. Anything else is
                                an interrogation. */

const CLARIFY_MIN   = 24;    // fewer results than this and the rail is the answer
const CLARIFY_COVER = 0.60;  // the slot must be recorded on this share of the set
const CLARIFY_SHARE = 0.15;  // and each option must account for this much of it
const CLARIFY_OPTS  = 4;     // more chips than this is a filter panel, not a question

/* Section is asked on a lower floor than everything else. A 90/10 men-women
   split still means one in ten shoppers is being shown the wrong department,
   and unlike a colour or a fabric that is not a preference — it is a mistake. */
const CLARIFY_FLOOR = {sec: 0.05};

/* Which order to ask in: what changes the answer most, first. */
const CLARIFY_ORDER = ['sec', 'occ', 'price', 'len', 'fit', 'clr', 'mat'];

/* How a slot sounds out loud. The question is the concierge's; the labels are
   the shopper's words for catalogue values — nobody browsing has ever asked for
   "occasion: Workwear Edit". */
const ASK = {
  sec:  {q: 'Who am I looking for?',
         label: v => ({Men: 'For a man', Women: 'For a woman',
                       'House & Home': 'For the home', Jewellery: 'Jewellery',
                       Accessories: 'Accessories'})[v] || v},
  occ:  {q: 'And what for?',
         label: v => ({'Workwear Edit': 'Work', 'Workwear': 'Work',
                       'Casual Edit': 'Everyday', 'Everyday': 'Everyday',
                       'The Wedding Edit': 'A wedding', 'Festive': 'Festive',
                       'Light Festive': 'Festive', 'Travel Edit': 'Travelling',
                       'Evening Edit': 'An evening', 'Evening': 'An evening',
                       'Resort': 'A holiday', 'Smart': 'Something smart'})[v] || v},
  len:  {q: 'What length were you thinking?',
         label: v => ({Long: 'Full length', Mid: 'Mid length', Short: 'Short'})[v] || v},
  fit:  {q: 'How do you like it to sit?', label: v => v},
  clr:  {q: 'Any colour in mind?',        label: v => v},
  mat:  {q: 'Any fabric in mind?',        label: v => v},
  price:{q: 'And roughly what would you like to spend?', label: v => v}
};

/* Budget is the one question with no facet behind it, so its options are cut
   from the set's own prices. Round numbers a shopper would actually say, kept
   only where they split the set rather than selecting nearly all of it or
   nearly none. */
const CLARIFY_BANDS = [1000, 2500, 5000, 10000];

function askPrice(items){
  const opts = [];
  for(const cap of CLARIFY_BANDS){
    const n = items.filter(p => p.pmin <= cap).length;
    const share = n / items.length;
    if(share >= CLARIFY_SHARE && share <= 0.85)
      opts.push({label: `Under ${inr(cap)}`, value: {min: null, max: cap}, count: n});
  }
  if(opts.length < 2) return null;
  return {slot: 'price', question: ASK.price.q, options: opts.slice(0, CLARIFY_OPTS)};
}

/* Which of these items would a chip for {slot: value} actually return?
   COUNTED THROUGH THE RESOLVER'S OWN PREDICATE, not by comparing strings. The
   first version compared canon values and the harness caught it inside a minute:
   the resolver widens colour by family and material by word, so "Blue" reaches
   Navy Blue and "Cotton" reaches Cotton Blend and Organic Cotton. A chip counted
   on equality said 21 and delivered 26, said 19 and delivered 42. Both are
   understatements, which is the pleasanter direction to be wrong in and still a
   number the shop made up. */
function askHits(items, slot, value){
  return items.filter(p => HARD.includes(slot) ? passes(p, slot, value)
                                               : softHas(p, slot, value));
}

function askSlot(items, slot){
  const floor = CLARIFY_FLOOR[slot] != null ? CLARIFY_FLOOR[slot] : CLARIFY_SHARE;
  const values = new Set();
  let tagged = 0;
  for(const p of items){
    const v = slotsOf(p)[slot];
    if(v == null) continue;
    tagged++;
    for(const one of (Array.isArray(v) ? v : [v])) values.add(canon(slot, one));
  }
  if(tagged / items.length < CLARIFY_COVER) return null;

  const ranked = [...values]
    .map(v => ({v, on: askHits(items, slot, v)}))
    .filter(x => x.on.length / items.length >= floor)
    // Widest first; ties on the value that reads first, so the question is stable
    // between runs and between machines.
    .sort((a, b) => b.on.length - a.on.length || String(a.v).localeCompare(String(b.v)));

  /* Drop an option that is contained in one already offered. Because materials
     widen, "Cotton 42" and "Organic cotton 22" can both qualify while the second
     selects a subset of the first — two chips, one of which is a narrower way of
     saying the other, which is not a choice between two things. */
  const kept = [];
  for(const x of ranked){
    const ids = new Set(x.on.map(p => p.id));
    if(kept.some(k => k.on.every(p => ids.has(p.id)) || x.on.every(p =>
         k.on.some(q => q.id === p.id)))) continue;
    kept.push(x);
    if(kept.length >= CLARIFY_OPTS) break;
  }

  const opts = kept.map(x => ({label: ASK[slot].label(x.v), value: x.v, count: x.on.length}));
  // Every option selecting the whole set is a question with one answer.
  if(opts.length < 2 || opts[0].count >= items.length) return null;
  return {slot, question: ASK[slot].q, options: opts};
}

/* Up to two questions for one result set. Two is the ceiling because the panel
   shows them as two rows of chips above the rail, and a third row pushes the
   products off the screen — which is the failure this whole feature exists to
   avoid. */
function gaps(res, want, asked){
  const items = (res && res.items) || [];
  if(!items.length || items.length < CLARIFY_MIN) return [];
  if(res.offTopic || res.ungrounded || res.empty || res.service || res.vague) return [];
  const skip = new Set(asked || []);
  const out = [];
  for(const slot of CLARIFY_ORDER){
    if(out.length >= 2) break;
    if((want && want[slot]) || skip.has(slot)) continue;
    const q = slot === 'price' ? askPrice(items) : askSlot(items, slot);
    if(q) out.push(q);
  }
  return out;
}

/* Answering one. THE ONLY WAY a chip is ever applied — the panel calls this and
   so does the harness, which is what makes the number on the chip and the set it
   delivers the same number by construction rather than by agreement. A soft slot
   answered deliberately joins `strict`; see filterHard. */
function refine(want, slot, value, limit = 12){
  const next = Object.assign({}, want || {}, {[slot]: value});
  if(SOFT[slot]) next.strict = [...new Set([...(next.strict || []), slot])];
  return resolve(next, limit);
}

/* When NOTHING resolved. No slots, no usable text match, and — because the
   model may be unreachable, rate limited or out of budget — possibly no
   classification either.

   The old answer here was "I'm not sure I have that one. Say it another way",
   which puts the work back on the shopper and tells them nothing about what
   would help. This asks the one question that always narrows: which part of the
   range. Counted over the catalogue itself, or over the section being browsed,
   so the chips are true either way. */
function askLocal(q, section){
  const pool = (section && typeof secPick === 'function')
    ? PRODUCTS.filter(secPick(section)) : PRODUCTS;
  const inStock = pool.filter(p => p.stk !== 0);
  const one = askSlot(inStock.length ? inStock : pool, 'sec');
  return one ? [Object.assign(one, {question: 'What part of the range shall I look in?'})] : [];
}

/* ── Nudges ───────────────────────────────────────────────────────────────
   A refusal that ends the conversation is a dead end, and a shopper who hits
   one usually leaves. Every "no" the concierge gives is therefore paired with
   real doors: the largest classes in the catalogue, with their real counts,
   each one a query the retriever is known to answer. Counts come from the
   catalogue itself so a nudge can never point somewhere empty. */
/* `section` is the clone's own section key — women / men / gifting / home /
   jewellery — so this delegates to secPick() rather than matching the
   spreadsheet's `sec` tag. Those two disagree exactly where it matters: Home
   and Jewellery are derived from product_type and cut across the scraped
   sections, and Gifting carries no Filtercategory_ tag at all, so tag-matching
   silently fell through to catalogue-wide counts and offered a shopper browsing
   Gifting a list of shirts and trousers. */
function nudges(section, n = 5){
  const pool = (section && typeof secPick === 'function')
    ? PRODUCTS.filter(secPick(section)) : PRODUCTS;
  const counts = new Map();
  for(const p of pool){
    const cls = slotsOf(p).cls;
    if(!cls || p.stk === 0) continue;
    counts.set(cls, (counts.get(cls)||0) + 1);
  }
  return [...counts.entries()]
    .sort((a,b)=>b[1]-a[1] || a[0].localeCompare(b[0]))
    .slice(0, n)
    .map(([cls, count])=>({cls, count}));
}

/* ── Cross-sell ───────────────────────────────────────────────────────────── */

/* What goes with what, by class. Derived from how the catalogue is built, not
   from behaviour: there is no order history in this dataset, no view log, and
   no basket data. The UI says "wears well with" for exactly that reason — the
   affinity is designed, and calling it "customers also bought" would be
   inventing a social proof signal that does not exist. */
const PAIRS = {
  'Kurta':       ['Pants', 'Trousers', 'Dupatta', 'Co-ord sets'],
  'Tunic':       ['Pants', 'Trousers', 'Dupatta'],
  'Kaftan':      ['Camisole', 'Bangles', 'Danglers'],
  'Shirt':       ['Pants', 'Trousers', 'Shorts'],
  'T-shirt':     ['Pants', 'Trousers', 'Shorts'],
  'Blouse':      ['Skirt', 'Pants', 'Danglers'],
  'Top':         ['Pants', 'Trousers', 'Skirt'],
  'Camisole':    ['Kaftan', 'Jacket', 'Trousers'],
  'Dress':       ['Danglers', 'Hoops', 'Bags', 'Jacket'],
  'Co-ord sets': ['Danglers', 'Bags', 'Necklace'],
  'Saree':       ['Blouse', 'Danglers', 'Bangles'],
  'Pants':       ['Shirt', 'Kurta', 'Top'],
  'Trousers':    ['Shirt', 'Kurta', 'T-shirt'],
  'Skirt':       ['Top', 'Blouse', 'Camisole'],
  'Jacket':      ['Shirt', 'T-shirt', 'Trousers'],
  'Sweater':     ['Shirt', 'Trousers'],
  'Shorts':      ['T-shirt', 'Shirt'],
  'Pyjamas':     ['T-shirt', 'Camisole'],
  'Dupatta':     ['Kurta', 'Co-ord sets'],
  // Homeware and jewellery pair by table setting, not by outfit.
  'Mugs':        ['Trays', 'Coasters', 'Tea & Coffee Pots'],
  'Plates':      ['Bowls', 'Cutlery', 'Serving Bowls'],
  'Bowls':       ['Plates', 'Platters', 'Cutlery'],
  'Platters':    ['Bowls', 'Serving Bowls', 'Cutleries'],
  'Glasses':     ['Bar tools', 'Coasters', 'Trays'],
  'Candles':     ['Votives & Candle Holders', 'Home Accent'],
  'Danglers':    ['Necklace', 'Bangles'],
  'Hoops':       ['Necklace', 'Charms'],
  'Necklace':    ['Danglers', 'Hoops', 'Bangles']
};

/* Colour harmony via the swatch map app.js already uses for tiles, so a paired
   piece looks like it belongs beside the anchor rather than merely matching a
   string. Distance in RGB is crude and entirely sufficient at three results. */
function colourNear(a, b){
  const hex = h => [1,3,5].map(i => parseInt(String(h).slice(i,i+2),16));
  try{
    const [r1,g1,b1] = hex(swatchOf(a)), [r2,g2,b2] = hex(swatchOf(b));
    const d = Math.hypot(r1-r2, g1-g2, b1-b2);
    return 1 - Math.min(d, 255)/255;
  }catch(e){ return 0; }
}

/* Fabric families. Two pieces "go together" partly by hand and weight, and the
   catalogue's 41 material values collapse to a handful of those. Keyword-matched
   rather than enumerated so a new material lands in the right family without
   this table being edited. */
function matFamily(m){
  const s = lc(m);
  if(/cotton|linen|denim|supima|khadi|hemp|jute/.test(s))       return 'woven';
  if(/silk|organza|cupro|modal|viscose|lyocell|rayon/.test(s))  return 'fluid';
  if(/wool|cashmere/.test(s))                                   return 'warm';
  if(/brass|copper|iron|steel|aluminium|metallic/.test(s))      return 'metal';
  if(/stoneware|porcelain|clay|ceramic|glass/.test(s))          return 'fired';
  if(/wood|cedar|bamboo|rattan|mdf/.test(s))                    return 'wood';
  return null;
}

/* Silhouettes that read as one outfit. Mixing across groups is not wrong, it
   just is not evidence of a pairing, so it scores nothing rather than negative. */
const PAIR_SOFT = [0.25, 2.5];   // outside this, a pairing is penalised
const PAIR_HARD = [0.20, 4.0];   // outside this, it is not a pairing at all

const FIT_GROUP = {
  'Relaxed':'easy', 'Loose':'easy', 'Baggy':'easy', 'Boxy':'easy', 'Straight':'easy',
  'Slim':'trim', 'Fitted':'trim', 'Trim':'trim', 'Classic':'trim', 'Regular':'trim',
  'A-line':'flowy', 'Fit & Flare':'flowy'
};

/* ── Who is shopping ────────────────────────────────────────────────────────
   Two gates, both hard, both filters rather than penalties.

   GENDER. Same-section used to be worth +2 and nothing more, so a strong match
   on colour and fabric could outvote it — and did, on 235 of the picks across
   887 apparel anchors. A men's navy shirt was being shown with women's blue
   pants. No amount of tonal agreement makes that a suggestion to a man buying a
   shirt, and a score cannot express "never": only a filter can.

   DEPARTMENT. `PAIRS` is keyed by class alone, and a few classes live in more
   than one department, so a wearable anchor could reach a serving bowl. The one
   deliberate exception is apparel reaching jewellery and accessories, which is
   how an outfit is actually finished. */
const WEARABLE = new Set(['Men', 'Women']);
const dept = (p) => (typeof deptOf === 'function') ? deptOf(p) : 'unclassed';

/* Occasion hard-conflicts, layered on top of the existing +2.5 soft boost in
   pairsRanked — that boost is untouched, for the majority of the catalogue
   that carries no occasion tag at all. This only fires when BOTH pieces carry
   a tag AND that pair is a real, known contradiction. `Workwear`/`Workwear
   Edit` and `Evening`/`Evening Edit` are separate, uncanonicalized values in
   the data (canon() has no `occ` mapping), so both forms are listed rather
   than assuming one implies the other. */
const OCC_CONFLICT = [
  ['Workwear Edit', 'Casual Edit'], ['Workwear', 'Casual Edit'],
  ['Workwear Edit', 'Travel Edit'], ['Workwear', 'Travel Edit'],
  ['The Wedding Edit', 'Casual Edit'],
  ['Festive', 'Casual Edit'], ['Light Festive', 'Casual Edit'],
];
const occClash = (a, b) => OCC_CONFLICT.some(([x, y]) => (a === x && b === y) || (a === y && b === x));

function pairOK(anchor, p){
  const a = slotsOf(anchor), s = slotsOf(p);
  if(WEARABLE.has(a.sec) && WEARABLE.has(s.sec) && s.sec !== a.sec) return false;
  const aOcc = (a.occ || []).map(o => canon('occ', o)), sOcc = (s.occ || []).map(o => canon('occ', o));
  if(aOcc.length && sOcc.length && aOcc.some(x => sOcc.some(y => occClash(x, y)))) return false;
  const da = dept(anchor), dp = dept(p);
  if(da === 'unclassed' || dp === 'unclassed') return true;
  if(da === dp) return true;
  return da === 'apparel' && (dp === 'jewellery' || dp === 'apparel');
}

/* Ranked complements for one piece, each carrying the reasons it was chosen.
   The reasons are the point: this used to return bare products and drop the
   scoring detail on the floor, so the panel could show a pairing but never say
   why it was a pairing. */
/* `perClass` is 1 for a rail — three trousers in a row is one suggestion shown
   three times. It is raised only by looksFor, where a second trouser is the
   whole point: the same shirt with linen trousers and with denim ones is two
   looks, not one look listed twice. */
function pairsRanked(anchor, limit = 3, perClass = 1){
  const a = slotsOf(anchor);
  const wants = PAIRS[a.cls] || [];
  if(!wants.length) return [];

  const anchorColour = (a.clr || [])[0];
  const aMats = (a.mat || []).map(m => canon('mat', m));
  const aFams = new Set(aMats.map(matFamily).filter(Boolean));
  const aOccs = new Set((a.occ || []).map(o => canon('occ', o)));
  const aFit  = a.fit ? canon('fit', a.fit) : null;
  const scored = [];

  for(const p of PRODUCTS){
    if(p.id === anchor.id || p.stk === 0) continue;
    const s = slotsOf(p);
    const rank = wants.indexOf(s.cls);
    if(rank < 0) continue;
    if(!pairOK(anchor, p)) continue;

    const why = [];
    let score = (wants.length - rank) * 2;              // earlier in the list is a better pairing
    if(s.sec && a.sec && s.sec === a.sec) score += 2;   // same department reads as an outfit

    if(anchorColour && (s.clr||[]).length){
      const near = colourNear(anchorColour, s.clr[0]);
      score += near * 2.5;
      why.push({k:'clr', near, from: anchorColour, to: s.clr[0]});
    }

    /* Occasion is the strongest "these belong to one outfit" signal in the data:
       a shirt and trousers that the range itself files under Workwear were
       designed to be seen together. Only 43% of the catalogue carries it, which
       is why it boosts rather than filters. */
    const occ = (s.occ || []).map(o => canon('occ', o)).find(o => aOccs.has(o));
    if(occ){ score += 2.5; why.push({k:'occ', v: occ}); }

    // Material is the densest slot at 96%, so it is the one that almost always
    // has something to say — exactly matched first, same hand second.
    const mats = (s.mat || []).map(m => canon('mat', m));
    const same = mats.find(m => aMats.includes(m));
    if(same){ score += 1.5; why.push({k:'mat', v: same}); }
    else {
      const fam = mats.map(matFamily).find(f => f && aFams.has(f));
      if(fam){ score += 0.75; why.push({k:'matfam', v: fam, a: aMats[0], b: mats[0]}); }
    }

    const fit = s.fit ? canon('fit', s.fit) : null;
    if(fit && aFit && FIT_GROUP[fit] && FIT_GROUP[fit] === FIT_GROUP[aFit]){
      score += 1.0; why.push({k:'fit', v: fit, a: aFit});
    }

    const col = (s.col||[]).find(c => (a.col||[]).includes(c));
    if(col){ score += 2; why.push({k:'col', v: col}); }   // same design collection

    /* Keep the pairing in the anchor's world. A ₹900 charm beside a ₹12,000
       kurta reads as an upsell miss, not a suggestion.

       Two bands, because a penalty alone was not enough. The soft one is a
       preference: a piece slightly outside it can still win on a strong
       occasion or fabric match, and often should. The hard one is a floor under
       that — a ₹1,250 camisole was being shown with a ₹10,500 jacket, eight
       times its price, because it was the only jacket that matched on anything.
       Past roughly four times, one of the two pieces is a different shopping
       trip and no amount of matching makes it a look. */
    const ratio = p.pmin / (anchor.pmin || 1);
    if(ratio < PAIR_HARD[0] || ratio > PAIR_HARD[1]) continue;
    if(ratio < PAIR_SOFT[0] || ratio > PAIR_SOFT[1]) score -= 3;
    if(imgsFor(p).length) score += 0.5;

    scored.push({p, s: score, cls: s.cls, why});
  }

  scored.sort((x, y) => y.s - x.s || x.p.pmin - y.p.pmin);

  // One per class by default, or the row reads as three of the same thing.
  const out = [], seen = new Map();
  for(const x of scored){
    const n = seen.get(x.cls) || 0;
    if(n >= perClass) continue;
    seen.set(x.cls, n + 1);
    out.push(x);
    if(out.length >= limit) break;
  }
  return out;
}

/* The bare-product view, kept because the gifting composer and the sweeps have
   always read it that way and nothing about them needs the reasons. */
function pairsWith(anchor, limit = 3){
  return pairsRanked(anchor, limit).map(x => x.p);
}

/* ── The look ──────────────────────────────────────────────────────────────
   A shop assistant who finds you a shirt does not stop at the shirt. They come
   back with the trousers, hold the two together, and tell you why. That is all
   this is: the anchor plus what the range puts with it, priced as one thing.

   Every word of the reason is substituted from the catalogue — a colour name, an
   edit, a fabric, a class. The sentence frames are fixed constants, so there is
   no path by which this can describe a relationship the data does not hold. */

const LOOK_NEAR = 0.72;         // colours close enough to be worth remarking on

/* A third piece has to earn its place. Padding every look to three put a weak
   pick beside two strong ones and made the whole set look arbitrary — and the
   guest is being asked to buy all of it in one press, so the weakest piece is
   what the price is judged against. Within 40% of the second pick's score and
   it belongs; below that the look is two pieces and better for it. */
const LOOK_THIRD = 0.60;

function lookOf(anchor, picks){
  if(!picks.length) return null;
  const items = [anchor].concat(picks.map(x => x.p));
  return {items, picks, anchor,
          total: items.reduce((sum, p) => sum + p.pmin, 0),
          why: lookWhy(anchor, picks)};
}

/* Slot groups that occupy the same body position. Pants and Trousers are
   different classes but the same "bottom" — nothing before this stopped a
   Kurta anchor from bundling one of each, sold as one look. Wholebody pieces
   (Dress, Saree, Co-ord sets, Kaftan, Jumpsuit, Skirt & Blouse sets) already
   are the outfit and cannot share a look with a top, bottom or layer at all. */
const SLOT = {
  'Pants':'bottom', 'Trousers':'bottom', 'Shorts':'bottom', 'Skirt':'bottom',
  'Pyjamas':'bottom', 'Capris':'bottom', 'Culottes':'bottom', 'Joggers':'bottom', 'Skort':'bottom',
  'Shirt':'top', 'T-shirt':'top', 'Blouse':'top', 'Top':'top', 'Camisole':'top',
  'Kurta':'top', 'Tunic':'top',
  'Jacket':'layer', 'Sweater':'layer', 'Hoodie':'layer', 'Sweatshirt':'layer',
  'Shacket':'layer', 'Overlay':'layer', 'Pheran':'layer',
  'Dress':'wholebody', 'Saree':'wholebody', 'Co-ord sets':'wholebody', 'Kaftan':'wholebody',
  'Jumpsuit':'wholebody', 'Skirt & Blouse sets':'wholebody',
};
const WHOLEBODY_BLOCKS = new Set(['top', 'bottom', 'layer', 'wholebody']);

function slotsClash(clsA, clsB){
  const a = SLOT[clsA], b = SLOT[clsB];
  if(!a || !b) return false;                          // jewellery/homeware never clash on slot
  if(a === b) return true;                             // two bottoms, two tops, two layers
  if(a === 'wholebody' || b === 'wholebody') return WHOLEBODY_BLOCKS.has(a) && WHOLEBODY_BLOCKS.has(b);
  return false;
}

/* Trim a run of picks to the 2 or 3 that hold together, now slot-aware: a
   candidate whose slot is already spoken for — by an earlier pick, or by the
   anchor's own slot when `anchorCls` is given — is skipped outright rather
   than merely scored lower. */
function lookTrim(picks, n = 2, anchorCls = null){
  const keep = [];
  for(const x of picks){
    if(keep.length >= n) break;
    if(anchorCls && slotsClash(anchorCls, x.cls)) continue;
    if(keep.some(y => slotsClash(y.cls, x.cls))) continue;
    keep.push(x);
  }
  if(keep.length === 3 && keep[2].s < keep[1].s * LOOK_THIRD) keep.length = 2;
  return keep;
}

function lookFor(anchor, n = 2){
  if(!anchor) return null;
  return lookOf(anchor, lookTrim(pairsRanked(anchor, n), n, slotsOf(anchor).cls));
}

/* ── More than one way to wear it ───────────────────────────────────────────
   One look is a proposal; two is a conversation. A shop assistant holding up a
   shirt offers the trousers AND the shorts — "for the office, or wear it down
   at the weekend" — and lets you pick.

   The hard part is not finding a second set, it is finding one that is
   genuinely DIFFERENT. Drawing picks 3 and 4 off the same ranked list gives two
   sets that agree about everything and differ only in which specific trousers,
   which reads as indecision rather than choice. So the alternatives are split on
   the axis that actually changes an outfit — occasion first, and where occasion
   cannot separate them, the hand of the fabric. */

/* What makes look B different from look A, said in the shop's own words. Every
   phrase is chosen from a real difference in the data; there is no generic
   fallback, because "you may also like" is what a system says when it does not
   know why it is showing you something. */
const LOOK_DRESS = {
  'The Wedding Edit': 'Or dress it up', 'Festive': 'Or for the festive season',
  'Light Festive': 'Or dress it up',    'Evening': 'Or for the evening',
  'Evening Edit': 'Or for the evening', 'Workwear Edit': 'Or wear it to work',
  'Workwear': 'Or wear it to work',     'Smart': 'Or smarten it up',
  'Casual Edit': 'Or wear it down',     'Everyday': 'Or wear it down',
  'Travel Edit': 'Or pack it for travel', 'Resort': 'Or take it away with you'
};
const FAM_HEAD = {woven: 'Or keep it crisp', fluid: 'Or soften it',
                  warm: 'Or layer it up', metal: 'Or in metal',
                  fired: 'Or in stoneware', wood: 'Or in wood'};

/* Not a heading — a sentinel meaning "there is nothing true to call this".
   looksFor drops the candidate rather than printing it. */
const LOOK_HEAD_NONE = null;

function lookHead(picks){
  if(!picks || !picks.length) return LOOK_HEAD_NONE;
  const occ = picks.flatMap(x => x.why.filter(w => w.k === 'occ').map(w => w.v))[0];
  if(occ && LOOK_DRESS[occ]) return LOOK_DRESS[occ];
  const fam = picks.flatMap(x => x.why.filter(w => w.k === 'matfam').map(w => w.v))[0]
    || matFamily(((slotsOf(picks[0].p).mat) || [])[0] || '');
  return (fam && FAM_HEAD[fam]) || LOOK_HEAD_NONE;
}

/* Up to `n` looks around one anchor. The first is the best set available; each
   later one must differ from every earlier one on occasion or fabric family,
   and may not reuse a product or repeat a class list. */
function looksFor(anchor, n = 2, depth = 10){
  if(!anchor) return [];
  /* Three per class rather than one. The gender gate cut the classes available
     to a menswear anchor roughly in half — a men's kurta can no longer reach a
     dupatta or a co-ord set — so drawing one product per class left nothing for
     a second look to be built from. Depth in the same class is where the
     alternative now comes from, and it is the better source anyway. */
  const ranked = pairsRanked(anchor, depth, 3);
  if(!ranked.length) return [];
  const anchorCls = slotsOf(anchor).cls;

  // The rail's own view of the anchor: strictly one per class, so the first
  // look is identical to what lookFor() would have produced on its own.
  const lead = [];
  for(const x of ranked) if(!lead.some(y => y.cls === x.cls)) lead.push(x);

  const first = lookOf(anchor, lookTrim(lead, 2, anchorCls));
  if(!first || n < 2) return first ? [first] : [];

  /* THE TEST FOR A SECOND LOOK IS WHETHER IT CAN BE NAMED.
     An alternative has to differ on two counts: which pieces it puts on the body
     (a different class list — shirt-and-shorts is not shirt-and-trousers with
     other buttons), and how it reads (a different heading). The heading is
     derived from occasion and fabric family, so requiring it to be new IS the
     semantic check, and it has the useful property of being self-enforcing: if
     the shop cannot say what makes this one different, the shop does not offer
     it. That is also why the generic heading disqualifies a candidate outright
     rather than being printed — "or wear it another way" is an admission, not a
     reason. */
  /* Spoken for BY STYLE, not by product id. The catalogue carries one style in
     several colourways as separate products, so an id check alone let "Meadow
     Pants - Orian Blue" lead one look and "Meadow Pants - Taupe Gray" the other.
     Both were legitimately different products and the pair read as the same
     trousers twice. The name before the dash is the style. */
  const style = (p) => p.t.split(' - ')[0].trim().toLowerCase();

  const out = [first];
  const used = new Set(first.items.map(style));
  const heads = new Set([lookHead(first.picks)]);

  for(const start of ranked){
    if(out.length >= n) break;
    if(used.has(style(start.p))) continue;
    // Build the alternative around this pick, adding the next best thing that
    // is not already spoken for and not the same class.
    const rest = ranked.filter(x => x !== start && !used.has(style(x.p)) && x.cls !== start.cls);
    const picks = lookTrim([start].concat(rest), 2, anchorCls);

    const head = lookHead(picks);
    if(head === LOOK_HEAD_NONE || heads.has(head)) continue;

    const look = lookOf(anchor, picks);
    if(!look) continue;
    look.head = head;
    out.push(look);
    picks.forEach(x => used.add(style(x.p)));
    heads.add(head);
  }
  return out;
}

/* Class names are a mix of singular ("Kurta", "Jacket") and mass plurals
   ("Pants", "Danglers", "Mugs"), so every clause that takes a garment as its
   subject has to agree with it. */
const clsPlural = (cls) => /s$/i.test(cls) && !/ss$/i.test(cls);
const clsVerb = (subset, sing, plur) =>
  (subset.length > 1 || clsPlural(subset[0].cls)) ? plur : sing;
const clsName = (subset) => `the ${andList(subset.map(x => lc(x.cls)))}`;

function lookWhy(anchor, picks){
  const a = slotsOf(anchor);
  const aCls = a.cls ? lc(a.cls) : 'piece';
  const clauses = [];

  /* TWO CLAUSES MUST NOT BE ABOUT THE SAME PIECE.
     "The bowls come in the same multi, and the bowls pick up the same
     stoneware" is two true statements that together read as one, because both
     are about the bowls and neither mentions the platter the guest is also
     being asked to buy. Each clause records the subset it speaks for, and a
     second clause covering that same partial subset is dropped rather than
     printed — one honest clause beats two that leave a piece unaccounted for.
     A clause about ALL the picks is exempt: "all of it" is already about
     everything, so a second fact about everything adds rather than repeats. */
  const keyOf = (subset) => subset.map(x => x.p.id).sort((m, n) => m - n).join(',');
  const add = (text, subset) => {
    const k = keyOf(subset);
    if(subset.length < picks.length && clauses.some(c => c.k === k)) return;
    clauses.push({text, k});
  };

  /* EVERY CLAUSE NAMES EXACTLY THE PIECES IT IS TRUE OF.
     The first version said "all of it sits in the Workwear Edit" whenever every
     pick had matched the anchor on SOME occasion — and printed the first one it
     found. A shirt that matched on Workwear next to trousers that matched on
     Travel got a sentence that was false about the trousers. Facts are now
     grouped by exact value, and a value that only some of the picks carry says
     so by naming them. */
  const sharing = (k, v) => picks.filter(x => x.why.some(w => w.k === k && w.v === v));
  const values = (k) => [...new Set(picks.flatMap(x =>
    x.why.filter(w => w.k === k).map(w => w.v)))];
  // The value the most pieces have in common; ties break on the value that
  // reads first, which keeps the sentence stable between runs.
  const best = (k) => values(k).map(v => ({v, on: sharing(k, v)}))
                               .sort((x, y) => y.on.length - x.on.length ||
                                               String(x.v).localeCompare(String(y.v)))[0];
  const all = (subset) => subset.length === picks.length;

  /* Colour leads, because it is what a person checks first holding two things
     up against each other. One pair, named — never generalised to the set. */
  const col = picks.flatMap(x => x.why.filter(w => w.k === 'clr' && w.near >= LOOK_NEAR)
                                      .map(w => ({...w, on: x})))
                   .sort((x, y) => y.near - x.near)[0];
  if(col) add(lc(col.to) === lc(col.from)
    // "the blue picks up the blue" is what a single frame produced when both
    // pieces carry the same colour name, which is often — one shade, two words.
    ? `${clsName([col.on])} ${clsVerb([col.on], 'comes', 'come')} in the same ${lc(col.from)}`
    : `the ${lc(col.to)} of ${clsName([col.on])} picks up the ${lc(col.from)} without competing`,
    [col.on]);

  /* Occasion values come in two grammatical shapes and the same frame cannot
     serve both. "Workwear Edit" is a thing a piece sits IN; "Smart" is a way a
     piece is CUT. One template for each, and the leading "The" comes off "The
     Wedding Edit" so the article is not printed twice. */
  const occ = best('occ');
  if(occ){
    if(/Edit$/.test(occ.v)){
      const edit = String(occ.v).replace(/^The\s+/i, '');
      add(all(occ.on) ? `all of it sits in the ${edit}`
        : `${clsName(occ.on)} ${clsVerb(occ.on, 'sits', 'sit')} in the same ${edit}`, occ.on);
    }else{
      const forWhat = OCC_FOR[occ.v] || `for ${lc(occ.v)}`;
      add(all(occ.on) ? `all of it is cut ${forWhat}`
        : `${clsName(occ.on)} ${clsVerb(occ.on, 'is', 'are')} cut ${forWhat}`, occ.on);
    }
  }

  if(clauses.length < 2){
    const mat = best('mat');
    const fam = picks.flatMap(x => x.why.filter(w => w.k === 'matfam').map(w => ({...w, on: x})))[0];
    if(mat) add(all(mat.on) ? `all of it is ${lc(mat.v)}`
      // "shares its linen" left "its" pointing at whichever piece the reader
      // last had in mind; "the same" points at the anchor unambiguously.
      : `${clsName(mat.on)} ${clsVerb(mat.on, 'picks', 'pick')} up the same ${lc(mat.v)}`, mat.on);
    else if(fam) add(`${lc(fam.b)} against ${lc(fam.a)}, so they hang alike`, [fam.on]);
  }

  if(clauses.length < 2){
    const c = best('col');
    if(c) add(all(c.on) ? `all of it comes from the ${c.v} collection`
      : `${clsName(c.on)} ${clsVerb(c.on, 'comes', 'come')} from the same ${c.v} collection`, c.on);
  }

  if(clauses.length < 2){
    const fit = picks.flatMap(x => x.why.filter(w => w.k === 'fit').map(w => ({...w, on: x})))[0];
    if(fit) add(`${clsName([fit.on])} ${clsVerb([fit.on], 'is', 'are')} cut ${lc(fit.v)}, like the ${aCls}`,
      [fit.on]);
  }

  /* Nothing shared but the pairing itself. That is still a real reason — the
     range is built so these classes go together — and saying it plainly beats
     saying nothing. */
  if(!clauses.length){
    // "with a co-ord sets" — mass-plural classes take no article.
    const withWhat = clsPlural(aCls) ? aCls : `${anA(aCls)} ${aCls}`;
    add(`${andList(picks.map(x => plural(x.cls)))} are what the range puts with ${withWhat}`, picks);
  }

  const s = clauses.slice(0, 2).map(c => c.text).join(', and ');
  return s.charAt(0).toUpperCase() + s.slice(1) + '.';
}

/* ── Summary line ─────────────────────────────────────────────────────────── */

/* An occasion is frequently the entire request ("something for a wedding"), so
   it earns a clause rather than being silently dropped from the summary. Shared
   with whyRail below, which needs the same phrasings. */
const OCC_FOR = {'The Wedding Edit':'for a wedding', 'Festive':'for the festive season',
  'Workwear Edit':'for work', 'Casual Edit':'for every day', 'Travel Edit':'for travelling',
  'Resort':'for a holiday', 'Evening':'for the evening', 'Evening Edit':'for the evening',
  'Everyday':'for every day', 'Light Festive':'for a light festive day', 'Smart':'for smart days'};

/* The assistant's prose is written here, from the resolved facts, never by the
   model. It can therefore only describe what was actually found. */
function describe(res, want){
  const n = res.total || res.items.length;
  const bits = [];
  if(want.clr) bits.push(want.clr.toLowerCase());
  if(want.len) bits.push(LEN_WORD[want.len] || '');
  // Material became a hard filter and the summary never caught up: "a linen
  // shirt" answered "66 shirts", quietly dropping the one word that narrowed it.
  if(want.mat) bits.push(String(want.mat).toLowerCase());
  if(want.cls) bits.push(n === 1 ? want.cls.toLowerCase() : plural(want.cls));
  let line = bits.filter(Boolean).join(' ');
  // Without a class there is no noun, and "190 white." is not a sentence.
  if(!want.cls) line = (line ? line + ' ' : '') + (n === 1 ? 'piece' : 'pieces');
  const occPhrase = want.occ ? (OCC_FOR[want.occ] || `for ${String(want.occ).toLowerCase()}`) : '';

  /* NOTHING HERE DESCRIBES HOW THE ANSWER WAS PRODUCED. An earlier version said
     "I'm on keyword search right now, so this is rougher than usual" — true, and
     none of a guest's business. Which retrieval path ran, whether a term was
     corrected, whether the model was reachable: all internal. The guest is told
     what was found and what it was matched on, because those are facts about
     their results; the machinery behind them stays behind them. */
  if(res.keyword){
    const on = (res.terms||[]).length ? ` for "${res.terms.join(' ')}"` : '';
    return `${n} ${line}${on}.`;
  }
  if(res.empty)   return `Nothing in the catalogue matches that.`;

  let s = `${n} ${line}`;
  if(occPhrase) s += ` ${occPhrase}`;
  if(want.price && want.price.max) s += ` under ${inr(want.price.max)}`;
  if(want.price && !want.price.max && want.price.min) s += ` over ${inr(want.price.min)}`;
  if(res.relaxed.length){
    const dropped = res.relaxed.map(r => `${r.label} ${String(r.value).toLowerCase()}`).join(' or ');
    s += ` — nothing matched ${dropped}, so I've set that aside`;
  }
  return s + '.';
}

/* Order matters here, and the first version had it wrong: the "already plural"
   test came first and swallowed "Dress", printing "89 dress". A trailing -s is
   not evidence of a plural when it is -ss. */
function plural(cls){
  const s = String(cls).toLowerCase();
  if(/(ss|sh|ch|x|z)$/.test(s)) return s + 'es';   // dress -> dresses
  if(/s$/.test(s))              return s;          // pants, charms, co-ord sets
  if(/[^aeiou]y$/.test(s))      return s.slice(0,-1) + 'ies';
  return s + 's';
}

/* ── Why these ─────────────────────────────────────────────────────────────
   The summary line says WHAT was found. This says why it is worth looking at,
   and it is the one place the panel speaks in Nicobar's own words rather than
   its own.

   Two halves, and the split between them is the whole design:

     A  a claim about the set, COMPUTED from facet-index.json. Always true,
        because it is arithmetic — "Nearly all are in cotton and linen" is only
        printed when nearly all of them are.
     B  a fragment of Nicobar's PDP copy, QUOTED verbatim and attributed to the
        piece it was written about.

   The attribution and the quotation marks are load-bearing. A bullet written
   for the Bena Shirt is true of the Bena Shirt, not of the other thirty-four
   shirts on the rail — so it is presented as a quotation about one piece, never
   as a description of the set. Half A carries every claim about the set, and
   half A cannot be wrong.

   Nothing here is generated. If the arithmetic finds no dominant attribute and
   the catalogue holds no quotable line, this returns null and the panel says
   nothing, which is the same discipline gcRationale follows. */

const WHY_MIN = 0.70;         // share of the SHOWN set an attribute must cover
const WHY_QUOTE_MAX = 104;    // one comfortable line of .gc-note at panel width
const WHY_QUOTE_MIN = 30;     // shorter than this is a label, not a reason
const WHY_SCAN = 24;          // ceiling on how far to scan; whyQuote caps it further to the page actually on screen

const LEN_WORD = {Long: 'full-length', Mid: 'mid-length', Short: 'short'};
const SLV_WORD = {'Full Sleeves': 'full-sleeved', 'Half Sleeves': 'half-sleeved',
  'Sleeveless': 'sleeveless', 'Three Quarter Sleeves': 'three-quarter sleeved',
  '3/4 Sleeves': 'three-quarter sleeved'};

const lc = (s) => String(s).toLowerCase();
const anA = (s) => (/^[aeiou]/i.test(String(s)) ? 'an' : 'a');
function andList(a){
  a = a.filter(Boolean);
  if(a.length < 2) return a[0] || '';
  return a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1];
}

/* Each phrase completes "Most are ___". Keeping them all valid predicates is
   what lets one template serve every slot. */
const WHY_PHRASE = {
  // Fit values keep their case — "A-line" and "Fit & Flare" are how the range
  // writes them, and lowercasing turned the first into "a-line".
  mat: vs => `in ${andList(vs.map(lc))}`,
  fit: vs => vs.length === 1 ? `in ${anA(vs[0])} ${vs[0]} fit`
                             : `in ${andList(vs)} fits`,
  occ: vs => vs.every(v => /Edit$/.test(v))
    ? `from the ${andList(vs)}`                   // not "from the X and from the Y"
    : andList(vs.map(v => /Edit$/.test(v) ? `from the ${v}` : (OCC_FOR[v] || `for ${lc(v)}`))),
  pat: vs => andList(vs.map(lc)),
  len: vs => andList(vs.map(v => LEN_WORD[v] || lc(v))),
  slv: vs => andList(vs.map(v => SLV_WORD[v] || lc(v))),
  col: vs => `from ${andList(vs)}`
};
/* Densest slot first, so the line leads with the attribute most likely to be
   true of the whole rail: material is tagged on 96% of the catalogue, sleeve on
   37%. Collection is last because its names are internal and read oddly. */
const WHY_ORDER = ['mat', 'fit', 'occ', 'pat', 'len', 'slv', 'col'];

/* Slots where naming two values still narrows something. Pattern, length and
   sleeve are effectively binary once a class is fixed, so a pair there is a
   tautology dressed as a finding — "Most are full-sleeved and half-sleeved" was
   the shirt rail's reason line until this table existed. Lift alone did not
   catch it, because against the whole catalogue (sleeveless dresses, 3/4 kurtas)
   the pair genuinely is distinctive; it is only empty once you know these are
   shirts. That is a fact about garments, not about the data, so it is written
   down rather than inferred. */
const WHY_PAIRABLE = {mat: 1, occ: 1, fit: 1, col: 1};

/* Copy that would make the panel sound like software, or that is a spec rather
   than a reason. `\bmodel\b` is here because "our model is 5'9"" is real PDP
   copy and it trips the same invariant that catches "the model returned". */
const UNQUOTABLE = new RegExp([
  '\\bmodel\\b', '\\bindex', '\\bAPI\\b', 'https?:',           // sounds like software
  '\\bcm\\b', '\\bcms\\b', '\\bgsm\\b', '₹', '\\bsku\\b',      // a spec, not a reason
  // Care instructions, matched by their shape rather than by the word "wash" —
  // blocking that outright also lost "the denim deepens in tone with every
  // wash", which is exactly the kind of line this feature exists to surface.
  '^\\s*wash\\b', '(machine|hand|cold|gentle) wash', '\\bdo not\\b',
  '\\bbleach\\b', '\\bdry ?clean\\b', '\\biron\\s+(on|at|inside)'
].join('|'), 'i');

/* Share is measured over EVERY shown piece, not only the tagged ones. Half the
   rail being untagged for fit does not make "most are relaxed" a true sentence
   about the rail — it makes it a true sentence about the half we happen to know
   something about, which is not what the guest will read it as. */
function whyShare(items, slot, vals){
  const set = new Set(vals);
  let k = 0;
  for(const p of items){
    const v = slotsOf(p)[slot];
    if(v == null) continue;
    const list = (Array.isArray(v) ? v : [v]).map(x => canon(slot, x));
    if(list.some(x => set.has(x))) k++;
  }
  return k / items.length;
}

/* The same share over a population restricted to the pieces the catalogue
   actually tagged — the fair basis for comparing a result set against the range
   as a whole. */
function whyTagged(pool, slot, vals){
  const set = new Set(vals);
  let tagged = 0, hit = 0;
  for(const p of pool){
    const v = slotsOf(p)[slot];
    if(v == null) continue;
    tagged++;
    const list = (Array.isArray(v) ? v : [v]).map(x => canon(slot, x));
    if(list.some(x => set.has(x))) hit++;
  }
  return tagged ? hit / tagged : 0;
}

/* A CLAIM IS ONLY WORTH MAKING IF IT EXCLUDES SOMETHING.
   Without this, the shirt rail said "Most are solid and printed" and the men's
   rail said "Most are full-sleeved and half-sleeved" — both true, both
   arithmetic, both worthless, because solid-or-printed and full-or-half-sleeved
   are very nearly the whole space. The test is lift against the range: 88% of
   dresses being A-line or fit & flare is a fact about dresses because only a
   quarter of the tagged catalogue is; 76% of shirts being solid or printed is
   not a fact about shirts. */
const WHY_LIFT = 0.12;

function whyDominant(items, slot){
  const count = new Map();
  for(const p of items){
    const v = slotsOf(p)[slot];
    if(v == null) continue;
    for(const one of (Array.isArray(v) ? v : [v])){
      const c = canon(slot, one);
      count.set(c, (count.get(c) || 0) + 1);
    }
  }
  const ranked = [...count.entries()].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(b[0]));
  if(!ranked.length) return null;

  const worth = (vals) => {
    const share = whyShare(items, slot, vals);
    if(share < WHY_MIN) return null;
    const lift = whyTagged(items, slot, vals) - whyTagged(PRODUCTS, slot, vals);
    return lift >= WHY_LIFT ? {vals, share, lift} : null;
  };

  const one = worth([ranked[0][0]]);
  if(one) return one;

  /* Two values are allowed — "in cotton and linen" — but only when the second
     is doing real work. Otherwise a long tail of one-offs could be stitched
     together to clear the threshold and the sentence would say nothing. */
  if(WHY_PAIRABLE[slot] && ranked.length > 1 && ranked[1][1] / items.length >= 0.15){
    const two = worth([ranked[0][0], ranked[1][0]]);
    if(two) return two;
  }
  return null;
}

const whyQuant = (s) => s >= 0.999 ? 'Every one is' : s >= 0.85 ? 'Nearly all are' : 'Most are';

/* The short "Why you'll love this" bullets are written as one-liners already, so
   they are preferred; the longer description bullets are the fallback and are
   the reason trimming exists at all. */
function copyOf(p){
  const c = COPY[p.h] || {};
  return [].concat(
    (c.why  || []).filter(Boolean).map(text => ({text, why: true})),
    (c.desc || []).filter(Boolean).map(text => ({text, why: false})));
}

/* Trim to one line without ever cutting a word or orphaning half a clause. If
   there is no clean seam before the limit, the bullet is dropped rather than
   truncated — a sentence that stops mid-thought reads as a bug. */
/* Words a sentence cannot end on. A comma is not always a safe seam: "The Geisha
   Kurta in blue is a full-sleeved, floor-length piece" cut at the comma and
   printed "…is a full-sleeved", which is a whole word and still half a thought. */
const DANGLING = new Set(['a', 'an', 'the', 'and', 'or', 'but', 'with', 'for', 'in',
  'on', 'of', 'to', 'at', 'by', 'from', 'is', 'are', 'was', 'were', 'its', 'their',
  'that', 'which', 'this', 'these', 'as', 'so', 'into', 'over', 'under']);

function whyTrim(s){
  const t = String(s).trim().replace(/\s+/g, ' ').replace(/[.…]+$/, '');
  if(t.length <= WHY_QUOTE_MAX) return t;
  const cut = t.slice(0, WHY_QUOTE_MAX);
  const at = Math.max(cut.lastIndexOf(', '), cut.lastIndexOf(' — '), cut.lastIndexOf('; '));
  if(at <= 40) return '';
  const out = cut.slice(0, at);
  /* "a full-sleeved" — an article two words back, in front of something that is
     plainly an adjective, means the noun it introduced is on the other side of
     the cut. "over a tee" and "catches the eye" are articles too and are fine,
     which is why this tests the shape of the last word rather than the article. */
  const w = out.toLowerCase().replace(/[^a-z\s-]/g, '').split(' ').filter(Boolean);
  const last = w[w.length - 1] || '', before = w[w.length - 2] || '';
  if(DANGLING.has(last)) return '';
  if(['a', 'an', 'the'].includes(before) && /-|ed$|ing$/.test(last)) return '';
  return out;
}

function whyQuote(items, terms, dom, visible){
  /* Quote a piece the clause is actually true of. Without this the kurta rail
     said "Most are full-length" and then quoted the Basic MID Length Kurta —
     both statements true, side by side absurd. */
  const holds = (p) => {
    if(!dom) return false;
    const v = slotsOf(p)[dom.slot];
    if(v == null) return false;
    const list = (Array.isArray(v) ? v : [v]).map(x => canon(dom.slot, x));
    return list.some(x => dom.vals.includes(x));
  };
  // WHY_SCAN is a ceiling, not the guest's actual page — the chat shows 12 at
  // a time, so scanning the full 24 could quote a piece two pages deep, above
  // a rail that does not contain it yet. Scan whichever is smaller.
  const scan = Math.min(WHY_SCAN, visible || WHY_SCAN);
  /* The catalogue carries a handful of products under one identical title (two
     Sora Ruffle Shirts, different handles). "On the Sora Ruffle Shirt" then
     points at two things, and whyName has nothing left to disambiguate with, so
     the quote prefers a piece whose name resolves to exactly one product. */
  const seenTitle = new Map();
  for(const p of items.slice(0, scan))
    seenTitle.set(p.t, (seenTitle.get(p.t) || 0) + 1);

  let best = null;
  for(const p of items.slice(0, scan)){
    const exemplar = holds(p);
    const ambiguous = (seenTitle.get(p.t) || 0) > 1;
    for(const b of copyOf(p)){
      if(UNQUOTABLE.test(b.text)) continue;
      const text = whyTrim(b.text);
      if(text.length < WHY_QUOTE_MIN) continue;
      const hay = ' ' + text.toLowerCase() + ' ';
      /* "Why you'll love this" is the copy the brand wrote to be read in one
         line; the description is a paragraph broken into bullets. Preferring the
         former across products, not just within one, is the whole reason that
         list was worth 1,400 requests to fetch. */
      let s = (b.why ? 2.5 : 0) + (exemplar ? 3 : 0) - (ambiguous ? 6 : 0);
      for(const w of terms) if(w.length > 2 && hay.includes(w)) s += 2;
      s -= text.length / 400;         // shorter reads better on one line
      if(!best || s > best.s) best = {s, text, p};
    }
  }
  return best;
}

/* What to call the piece being quoted. The short name before the dash is how a
   person would refer to it, but the catalogue has three Half Sleeve Shirts, and
   "On the Half Sleeve Shirt" is a false promise of specificity when all three
   are on the rail — so a collision falls back to the full title. */
function whyName(p, items){
  const short = String(p.t).split(' - ')[0].trim().replace(/^The\s+/i, '');
  let seen = 0;
  for(const q of items){
    if(String(q.t).split(' - ')[0].trim().replace(/^The\s+/i, '') === short && ++seen > 1) break;
  }
  return seen > 1 ? String(p.t).replace(/^The\s+/i, '') : short;
}

function whyRail(res, want, visible){
  const items = (res && res.items) || [];
  // A single result explains itself, and a refusal must not be dressed up.
  if(items.length < 2 || res.empty || res.offTopic || res.ungrounded) return null;
  want = want || {};

  let clause = null, dom = null;
  const terms = [];
  for(const slot of WHY_ORDER){
    if(want[slot]) continue;          // the summary line has already said it
    const d = whyDominant(items, slot);
    if(!d) continue;
    dom = {slot, vals: d.vals};
    clause = `${whyQuant(d.share)} ${WHY_PHRASE[slot](d.vals)}`;
    for(const v of d.vals) terms.push(...lc(v).split(/[^a-z]+/).filter(Boolean));
    break;
  }
  for(const k of ['cls', 'clr', 'mat', 'occ', 'len', 'pat', 'fit', 'slv'])
    if(want[k]) terms.push(lc(want[k]));
  if(res.terms) terms.push(...res.terms.map(lc));

  const q = whyQuote(items, terms, dom, visible);
  if(!clause && !q) return null;
  if(!q) return clause + '.';
  const said = `On the ${whyName(q.p, items)}: “${q.text}”.`;
  return clause ? `${clause}. ${said}` : said;
}
