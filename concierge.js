/* ── Gifting concierge ──────────────────────────────────────────────────────
   Route #/concierge, rendered into #app by app.js's router.

   Loads after app.js. PRODUCTS / CART / STATE are `let` bindings in the global
   declarative record, not window properties, so they are read as bare
   identifiers. card / art / esc / inr / swatchOf / drawCart / toggleCart /
   render are function declarations and therefore reachable in both directions.
   CART is reassigned by app.js on remove, so it is always read live, never cached. */

/* Three keys, the three the spec sanctions. Availability is read from CART and
   nothing else — a persisted "already taken" ledger would never be released
   when a line is removed from the bag and would eat the thin categories for good. */
const GC_K = 'nb.gc', GC_K_NOTE = 'nb.gc.note', GC_K_DECL = 'nb.gc.declined';

const gcRead  = (k,d)=>{ try{ const v=localStorage.getItem(k); return v?JSON.parse(v):d; }catch(e){ return d; } };
const gcWrite = (k,v)=>{ try{ localStorage.setItem(k,JSON.stringify(v)); }catch(e){} };
const gcDrop  = (k)=>{ try{ localStorage.removeItem(k); }catch(e){} };

/* ── Brief ────────────────────────────────────────────────────────────────── */
const gcBlank = ()=>({st:'intake_1', name:'', rel:null, occ:null, date:'', budget:null, reg:null, cat:null,
                      baskets:[], scores:[], tier:0, notice:null,
                      namePress:0, nameNote:false, dateNote:false, fresh:false});
let GC = Object.assign(gcBlank(), gcRead(GC_K, {}));
/* STATE.concierge is the live brief, not a copy — app.js owns the field, this
   file owns the object. Re-pointed on every reassignment of GC. */
const gcHold = ()=>{ STATE.concierge = GC; };
const gcSave = ()=>{ gcHold(); gcWrite(GC_K, GC); };
const gcReset = ()=>{ GC = Object.assign(gcBlank(), {fresh:true}); gcSave(); };
gcHold();

const GC_RELS   = ['Partner','Parent','Sibling','Friend','Colleague','Client or corporate',"Someone I don't know well"];
const GC_OCCS   = ['Festive','Birthday','Housewarming','Wedding','Something else'];
const GC_BUDS   = ['Under ₹3,000','Under ₹5,000','Under ₹10,000','Above ₹10,000'];
const GC_REGS   = ['Understated','Colour-forward','Craft-led','Not sure'];
const GC_WHERE  = ['Let us decide','Womenswear','Menswear','Home','Jewellery'];
/* Baskets run to three pieces, but the rationale also counts distinct materials,
   which can run higher — without the tail the copy reads "4 materials". */
const GC_NUM    = ['','One','Two','Three','Four','Five','Six','Seven','Eight'];
const GC_ORD    = ['','One','Two','Three'];

/* ── Catalogue derivation ─────────────────────────────────────────────────── */
/* Delegates to app.js's deptOf() — the same classifier that drives the Home and
   Jewellery departments, so a piece the shop files under Jewellery cannot be
   filed elsewhere by the concierge. deptOf also catches the lone Ring and the
   lone Brooch, which this set previously dropped into `home`. */
const gcCat = (p)=>deptOf(p);
/* 31 gifting pieces carry an empty `ty` and they are the strongest gift sets in
   the range. Without a pseudo-type the within-basket ty-distinctness test would
   read them all as one type and keep all but one of them out of every basket. */
const gcTy = p => p.ty || 'giftset';

/* Types that cannot answer "Menswear" whatever tag they carry. */
const GC_NOT_MEN = new Set(['Women Dresses','Scarves','Apparel & Accessories','Luggage & Bags']);
const GC_CATS = {
  'Let us decide': () => true,
  'Womenswear'   : p => gcCat(p)==='apparel',
  /* CORRECTION to CONCIERGE-DESIGN.md §0/§3.4, which calls Menswear a guaranteed
     empty set ("0 products carry any Men tag"). 20 gifting products carry
     CATEGORY_Gifts For Him, so the claim is wrong — but the tag alone is not a
     menswear filter either: it drags in a pair of silver earrings and a cap
     typed Women Dresses, and answering "Menswear" with earrings is a worse
     answer than the spec's honest empty set. The tag is intersected with a guard
     on type. What is left is 18 pieces — barware, serveware, coffee sets, decor,
     bookends — which is a real, thin shelf rather than a fiction either way. */
  'Menswear'     : p => p.tags.includes('CATEGORY_Gifts For Him') &&
                        gcCat(p)!=='jewellery' && !GC_NOT_MEN.has(p.ty||''),
  'Home'         : p => gcCat(p)==='home',
  'Jewellery'    : p => gcCat(p)==='jewellery'
};

/* Occasion tag sets, chosen deliberately. CATEGORY_* is the catalogue's own
   occasion taxonomy and is the spine of each set (`full`, spec §2's 30 points).
   One campaign tag is folded in per occasion only where it names that occasion
   and nothing else — Campaign_Diwali and campaign_wedding (`near`, scored at
   spec §2's generic 12, because a campaign is a merchandising edit rather than a
   catalogue fact). Campaign_festivetable / Campaign_festivehosting are hosting
   edits, not the occasion, and are left out. Birthday and Housewarming have no
   campaign tag that is purely the occasion, so both stay narrow at 82 and 68.

   Occasion SCORES, it does not filter (spec §2). The hard filters are category
   and the basket total, and nothing else. Filtering on it read well on paper and
   cost 34% of all briefs a dead end — Womenswear alone lost three of five
   occasions — for a rule the spec never asked for.

   NO_MATCH is therefore category-and-budget bound, and there is exactly one
   genuinely empty cell in the whole 5×4 grid: Menswear + Under ₹3,000. Four
   guarded menswear pieces sit under ₹3,000 (₹1,450 Decor #B99757, ₹1,650 and
   ₹2,000 Coffee & Tea #B08D6A, ₹2,450 Decor #B08D6A); every pair that clears the
   ty-and-sw distinctness test totals ₹3,100 or more, and every pair inside the
   budget shares a type or a swatch. Verified against data/products.json. */
const GC_OCC = {
  'Festive'       : {full:['CATEGORY_Festive'],      near:['Campaign_Diwali']},
  'Birthday'      : {full:['CATEGORY_Birthday'],     near:[]},
  'Housewarming'  : {full:['CATEGORY_Housewarming'], near:[]},
  'Wedding'       : {full:['CATEGORY_Wedding'],      near:['campaign_wedding']},
  'Something else': null
};
const GC_BANDS = {'Under ₹3,000':{cap:3000},'Under ₹5,000':{cap:5000},'Under ₹10,000':{cap:10000},'Above ₹10,000':{floor:10000}};
const GC_WANT = 6;        // shortlist length we aim for
const GC_BUILD = 8;       // candidates assembled, so ranking has something to discard
const GC_MAX_USE = 2;     // times one piece may appear across the whole shortlist
const GC_REL_SIGNAL = {'Partner':1.00,'Parent':0.95,'Sibling':0.95,'Friend':0.90,'Colleague':0.60,
                       'Client or corporate':0.55,"Someone I don't know well":0.35};

/* ── Scarcity ─────────────────────────────────────────────────────────────── */
/* 476 of 485 gifting pieces hold stk 1 and none is genuinely out of stock, so
   availability is a scarcity question, not a sold-out one. What is in the bag is
   spoken for; taking it back out releases it again. */
function gcStock(p){
  return p.stk - CART.reduce((n,l)=>n+(l.id===p.id?l.q:0), 0);
}

/* ── Ranking ──────────────────────────────────────────────────────────────── */
const GC_GIFT_TAGS = ['Campaign_Comesinbox','Campaign_giftwrap','Filterclass_Gift Sets','Category_Gift Box'];
const GC_UNDER_SW  = ['#B4A896','#EDE6D8','#F2EFE9','#B9B7B2','#8C8880'];
const GC_SAT_SW    = ['#3F5E7A','#2A3A4F','#5A6B52','#9C4438','#6B5A78','#C97B4A','#6E3038','#3F6E6B','#A2593B','#C9A227','#38445F','#D7B65C','#6E6B45'];

/* Spec §2's occasion row, scaled to 0–1: exact tag 30, the generic gift signal
   12, nothing 0. `Something else` is a flat 12 for every piece, as specified. */
function gcOccM(p, occ){
  const o = GC_OCC[occ];
  if(!o) return 0.4;
  if(o.full.some(t=>p.tags.includes(t))) return 1;
  if(o.near.some(t=>p.tags.includes(t))) return 0.4;
  return (p.tags.includes('Best_gift') || p.tags.includes('Category_Gift Box')) ? 0.4 : 0;
}
function gcRegM(p, reg){
  const mat = p.mat.join(' ');
  let a=false, b=false;
  if(reg==='Understated'){    a = GC_UNDER_SW.includes(p.sw);       b = /wood|ceramic|linen|cotton/.test(mat); }
  else if(reg==='Colour-forward'){ a = p.co.includes('Multi');      b = !!p.co.length && GC_SAT_SW.includes(swatchOf(p.co[0])); }
  else if(reg==='Craft-led'){ a = /brass|glass|marble/.test(mat);   b = p.tags.some(t=>t.startsWith('COLLECTION_')); }
  else return 0.5;  // Not sure — flat, so the term neither helps nor punishes
  return a&&b ? 1 : (a||b ? 0.5 : 0);
}
const gcGiftM = p => p.tags.some(t=>GC_GIFT_TAGS.includes(t)) ? 1 : 0;

/* Spec §2's price row, which the first build omitted. Without it the ranking has
   no opinion about what a piece should cost, and since the composer's `alloc`
   guard prefers whatever is cheap enough to leave room, ₹300 novelty socks
   ranked into ₹10,000 wedding baskets. A piece scores full between 25% and 55%
   of the band cap — the range where three pieces make a whole gift — and slides
   to zero outside it. The floor band has no cap, so the basket floor stands in:
   a third of it, widened, is what a piece there ought to be carrying. */
function gcPriceM(p, b){
  const band = GC_BANDS[b.budget];
  const ref = band.cap || band.floor * 0.6;
  const r = p.pmin / ref;
  if(r >= 0.25 && r <= 0.55) return 1;
  if(r < 0.25) return Math.max(0, r/0.25);            // 0 at free, 1 at a quarter of the band
  return Math.max(0, 1 - (r-0.55)/0.45);              // 0 once a piece eats the whole band
}

/* Spec §2's relationship row, also omitted first time. It is the reason the
   feature asks who the gift is for, and the rationale copy has been claiming it
   all along ("which is usually right for a colleague"). Kept deliberately weak —
   affinity is a lean, not a filter, and a colleague can still be given jewellery. */
const GC_TABLEISH = /serveware|barware|bowl|plate|coffee|tea|dinnerware|drinkware|glass|tray|napkin|platter/i;
/* Spec §2 names only `Client or corporate` and `Someone I don't know well` here,
   but the rest of the design already treats Colleague as the same kind of
   relationship — GC_REL_TONE gives all three "considered without being personal"
   and GC_REL_SIGNAL scores them 0.55–0.60 against 0.90+ for the personal ones.
   Leaving Colleague out meant the rationale printed "considered without being
   personal, which is usually right for a colleague" over a basket led by
   earrings. Grouped here so the sentence is earned. */
const GC_PROFESSIONAL = new Set(['Colleague','Client or corporate',"Someone I don't know well"]);
function gcRelM(p, b){
  const cat = gcCat(p), tableish = GC_TABLEISH.test(p.ty || '');
  if(GC_PROFESSIONAL.has(b.rel))
    return cat==='jewellery' ? 0 : (cat==='home' && tableish ? 1 : 0.6);
  if(b.rel==='Partner') return cat==='jewellery' ? 1 : 0.5;
  return gcOccM(p, b.occ) > 0 ? 0.75 : 0.5;
}

const gcScore = (p,b) => 3.0*gcOccM(p,b.occ) + 2.0*gcRegM(p,b.reg)
                       + 1.5*gcPriceM(p,b) + 2.0*gcRelM(p,b) + 0.5*gcGiftM(p);

/* Spec §2's basket score, the third term the first build left out. Without it the
   shortlist came back in whatever order the greedy composer happened to build in,
   which is a construction artefact, not a ranking — the second basket was not the
   second-best gift, only the second one assembled. This is what the display order
   sorts on.

   `reuse` is the count of pieces this basket shares with a higher-ranked one. A set
   built entirely from fresh pieces should outrank one leaning on a repeat, so it is
   subtracted rather than folded into the mean. */
function gcBasketScore(bk, b, reuse=0){
  const mean = bk.reduce((s,p)=>s+gcScore(p,b), 0) / bk.length;
  const allTy = new Set(bk.map(gcTy)).size === bk.length ? 0.6 : 0;
  const occHits = bk.filter(p=>gcOccM(p,b.occ) >= 1).length;
  const onOcc = occHits >= 2 ? 0.3 : 0;
  /* A pair is a smaller gift than a trio, and the mean hides that entirely —
     three good pieces and two good pieces score identically without this. Weighted
     to sink pairs to the bottom of the shortlist without making it a rule: across
     all 2,800 briefs a pair still outranks a trio in about 5% of shortlists, which
     is where the pair is genuinely the better answer. At 0.4 that figure was 24%,
     and a shopper who asked for a gift was being shown two pieces above three for
     no reason they could see. */
  const full = bk.length >= 3 ? 1.5 : 0;
  return mean + allTy + onOcc + full - 0.5*reuse;
}

/* The pool is the category, before the budget cap — the denominator budgetFit
   measures against. Occasion is not in here; it scores. */
function gcPool(b){
  const keep = GC_CATS[b.cat] || (()=>true);
  return PRODUCTS.filter(p => p.sec.includes('gifting') && keep(p));
}
function gcCands(pool, b){
  /* On capped bands a single piece cannot exceed the basket total, so the cap is
     a real per-piece filter. The floor band has no per-piece rule: a ₹700 piece
     is a perfectly good third of an ₹10,200 basket, and screening pieces out by
     price there would refuse baskets the budget plainly allows. */
  const cap = GC_BANDS[b.budget].cap;
  return pool.filter(p => (!cap || p.pmin<=cap) && gcStock(p)>0);
}
function gcConfidence(b, pool, cands){
  const occS = b.occ==='Something else' ? 0.45 : 1;
  const budgetFit = pool.length ? Math.min(1, cands.length/pool.length) : 0;
  const relS = GC_REL_SIGNAL[b.rel] ?? 0.35;
  const depth = Math.min(1, cands.length/6);
  return 0.35*occS + 0.25*budgetFit + 0.20*relS + 0.20*depth;
}

/* Bounded greedy, three pieces then two. A rank-order slice overshoots the
   ceiling badly — the tie-break is price-descending, and on `Not sure` the
   register term is flat, so the ranking degenerates to dearest-first. Three
   bounds fix that: `room` reserves the cheapest candidate's price for every slot
   still to fill, so a dear pick cannot close the basket out one piece short;
   `alloc` is the even share of what is left, widened a third, so each pick
   spends about its share instead of the whole budget; and `least` is the same
   share taken the other way, so a piece cannot be a token third of a gift. That
   last bound is what keeps ₹300 socks out of a ₹9,000 basket — the price term in
   gcScore expresses the same preference, but a preference alone loses to a piece
   that maxes the occasion and register terms, and the shopper still ends up
   opening a box with a rounding error in it.

   All three are preferences, not walls — if nothing sits inside them the walk
   falls back to anything that still fits, so a thin category degrades to a
   slightly odd basket rather than to no basket. Floor bands re-walk by price
   when the score-ordered walk lands short. */
function gcCompose(b, ranked, use, swPage, swCap, seen){
  const band = GC_BANDS[b.budget], cap = band.cap || Infinity, floor = band.floor || 0;
  const cheapest = ranked.reduce((m,p)=>Math.min(m,p.pmin), Infinity);
  const walk = (order, target, seed, useCap)=>{
    const pick=[], tys=new Set(), sws=new Set(); let total=0;
    for(let i=0;i<target;i++){
      const room = cap - total - (target-i-1)*cheapest;
      const share = (cap - total) / (target-i);
      const alloc = share * 1.35;
      // no floor on an uncapped band — `need` below is doing that job there instead
      const least = isFinite(share) ? share * 0.4 : 0;
      // on a floor band, the share each remaining slot still has to carry
      const need = floor ? (floor - total) / (target-i) : 0;
      /* GC_MAX_USE, not a Set. A piece used once is still available to a second,
         differently-paired set. Womenswear holds twelve products in total, so
         one-piece-one-basket capped that brief at two ideas however the walk ran;
         the range is short there, and refusing to say so by simply returning less
         is the worse answer. Two is the ceiling — a third appearance reads as the
         concierge having run out rather than as a piece worth repeating. */
      const ok = p => (use[p.id]||0) < useCap && !tys.has(gcTy(p)) && !sws.has(p.sw) &&
                      (swPage[p.sw]||0) < swCap && p.pmin <= room;   // sw cap is page-wide and soft
      const fit = q => q.pmin<=alloc && q.pmin>=Math.max(need, least);
      let p;
      if(i===0){
        /* The restart seed indexes the pieces that fit, and only walks the wider
           eligible list when nothing fits at all. Indexing the wider list directly
           meant every seed past the end of the fitting set reopened the opening
           pick to any price — which is how a ₹300 piece kept opening baskets it
           had already been ruled out of. */
        const elig = order.filter(ok), good = elig.filter(fit);
        p = (good.length ? good : elig)[seed];
      }
      /* Two rungs down, not one. The old fallback dropped both bounds together,
         so the moment the share was unsatisfiable it would take the top-scored
         piece at any price. Overshooting the share is already caught by `room`,
         so that is the bound to give up first; the lower one is about the gift
         not containing a token, and it goes last. */
      else p = order.find(q=>ok(q) && fit(q))
            || order.find(q=>ok(q) && q.pmin>=Math.max(need, least))
            || order.find(ok);
      if(!p) break;
      pick.push(p); tys.add(gcTy(p)); sws.add(p.sw); total += p.pmin;
    }
    if(!(pick.length>=2 && total>=floor && total<=cap)) return null;
    // reuse makes repeats possible, so the same three pieces can be walked twice
    return seen.has(gcKey(pick)) ? null : pick;
  };
  /* Greedy does not backtrack, so a thin pool can dead-end on its first pick.
     Seeded restarts — walk again from the next-best opening piece — are a bounded
     search that recovers those without turning into a combinatorial one. The count
     rose with the shortlist: six baskets out of a twelve-product pool need to open
     from further down the order than three ever did. */
  const tries = (order,target,useCap)=>{ for(let s=0;s<40;s++){ const r=walk(order,target,s,useCap); if(r) return r; } return null; };
  const byPrice = floor ? [...ranked].sort((x,y)=>y.pmin-x.pmin) : null;
  /* Fresh pieces first, always. The walk reads a score-ordered list, so allowing a
     repeat from the outset means the best-scoring piece is taken twice before the
     fourth-best is taken once — a broad brief with 478 candidates was coming back
     with five pieces anchoring two sets each, which reads as the concierge having
     run dry when it plainly has not. Reuse is what thin pools fall back to, so it
     is attempted only once every fresh combination has failed.

     A trio carrying one repeat still beats a fresh pair: gcBasketScore adds 1.5 for
     the third piece and subtracts 0.5 for the repeat, so the order below matches
     the order the ranking would put them in anyway. */
  const attempt = (order)=>tries(order,3,1) || tries(order,3,GC_MAX_USE)
                        || tries(order,2,1) || tries(order,2,GC_MAX_USE);
  return attempt(ranked) || (byPrice ? attempt(byPrice) : null);
}

const gcKey = (bk)=>bk.map(p=>p.id).sort().join(',');

/* Assemble wide, then rank. `limit` is how many candidates to build, not how many
   to show — gcResolve scores these and keeps the best. */
function gcAssemble(b, limit){
  const pool = gcPool(b), cands = gcCands(pool, b);
  const ranked = [...cands].sort((x,y)=>gcScore(y,b)-gcScore(x,b) || y.pmin-x.pmin);
  /* The colour cap used to be a flat 2 per page, relaxed entirely below five
     distinct swatches. Both halves were wrong at this depth: a flat 2 caps a
     17-colour pool at roughly eight baskets and a 4-colour pool at two, and
     relaxing it altogether gives up the variety it exists to protect. Scale it —
     enough headroom to reach `limit` sets of three, never below 2. */
  const swN = new Set(cands.map(p=>p.sw)).size || 1;
  const swCap = Math.max(2, Math.ceil(limit * 3 / swN));
  const use = {}, swPage = {}, seen = new Set(), baskets = [];
  for(let i=0;i<limit;i++){
    const bk = gcCompose(b, ranked, use, swPage, swCap, seen);
    if(!bk) break;
    bk.forEach(p=>{ use[p.id]=(use[p.id]||0)+1; swPage[p.sw]=(swPage[p.sw]||0)+1; });
    seen.add(gcKey(bk));
    baskets.push(bk);
  }
  return {pool, cands, ranked, baskets};
}

/* There was a `timeout` state here, fired by a hash of the brief on about 4% of
   briefs. Assembling takes under a millisecond and the search has never once run
   long, so the screen was telling the shopper something that had not happened.
   Removed rather than re-tuned: a failure state that cannot be earned is worse
   than no failure state. If a real budget is ever needed, it belongs in
   gcCompose's walk as a genuine trial counter, not as a coin flip out here. */

/* Confidence sets the register the results are spoken in; it never withholds a
   buyable set, and — since the shortlist went to six — it no longer decides how
   many of them the shopper may see either. It used to: a brief in the middle band
   was shown exactly two ideas out of three built, with no way to ask for more, and
   the two it showed were the first two the composer happened to assemble rather
   than the best two. Depth is now a question for the catalogue and rank is a
   question for gcBasketScore. Confidence answers neither; it chooses the words.

   A brief under the ranking floor still shows its sets under register C — spec
   §3.8: "the set is real and buyable; we are only declining to call it a
   recommendation". Handing off is a drawer the shopper opens, not a wall the
   recommender puts up. */
function gcResolve(){
  const b = GC;
  const full = gcAssemble(b, GC_BUILD);
  if(!full.baskets.length){ GC.st='no_match'; GC.baskets=[]; GC.notice=null; gcSave(); render(); return; }

  /* Score in build order so `reuse` counts pieces already spent by a basket that
     outranks this one, then sort. Build order is a reasonable proxy for rank going
     in — the composer walks a score-ordered list — so the penalty lands on the
     later, thinner sets, which is where it belongs. */
  const spent = new Set();
  const scored = full.baskets.map(bk=>{
    const reuse = bk.filter(p=>spent.has(p.id)).length;
    bk.forEach(p=>spent.add(p.id));
    return {bk, reuse, score: gcBasketScore(bk, b, reuse)};
  }).sort((x,y)=>y.score-x.score);

  const keep = scored.slice(0, GC_WANT);
  const conf = gcConfidence(b, full.pool, full.cands);
  GC.st = conf>=0.75 ? 'results_confident' : conf>=0.55 ? 'results_tentative' : 'below_floor';
  GC.baskets = keep.map(k=>k.bk.map(p=>p.id));
  GC.scores  = keep.map(k=>+k.score.toFixed(3));
  /* How many of the top tier are "closest to your brief". A gap in the scores is
     the honest place to split; absent one, the top three lead. */
  GC.tier = gcTierSplit(keep.map(k=>k.score));
  GC.notice = null;
  gcSave(); render();
}

/* Where to draw the line between the two headings. Prefer the widest score gap in
   the first half of the list, so the split falls where the sets actually stop being
   comparable rather than at a fixed index. */
function gcTierSplit(scores){
  if(scores.length <= 2) return scores.length;
  const upto = Math.min(scores.length-1, Math.ceil(scores.length/2));
  let at = Math.min(3, scores.length), best = -1;
  for(let i=1;i<=upto;i++){
    const gap = scores[i-1] - scores[i];
    if(gap > best){ best = gap; at = i; }
  }
  return Math.max(1, at);
}

/* ── Restore and substitution (oos_notice) ────────────────────────────────── */
/* A shortlist is stored as ids and never re-ranked on return, so nothing
   reshuffles under the shopper. The one thing that can change is availability:
   a piece added to the bag is gone, because we hold one of each. */
function gcReconcile(){
  const byId = new Map(PRODUCTS.map(p=>[p.id,p]));
  const held = new Set(GC.baskets.flat());
  const {ranked} = gcAssemble(GC, 0);
  const band = GC_BANDS[GC.budget], cap = band.cap || Infinity, floor = band.floor || 0;
  const gone = [], took = [], next = [], keptScores = [];
  let shrunkTo = 0, lost = 0;
  for(const [bi, ids] of GC.baskets.entries()){
    const slots = ids.map(id=>byId.get(id)).filter(Boolean);
    /* Vacate every unavailable slot before substituting into any of them, so
       `spent` is measured against what the basket will actually hold — counting
       a piece that is itself about to be replaced is how a second substitution
       walks the basket over the ceiling. */
    slots.forEach((p,i)=>{ if(gcStock(p)<=0){ slots[i]=null; gone.push(p); } });
    for(let i=0;i<slots.length;i++){
      if(slots[i]) continue;
      const rest = slots.filter(Boolean);
      const tys = new Set(rest.map(gcTy)), sws = new Set(rest.map(x=>x.sw));
      const spent = rest.reduce((n,q)=>n+q.pmin, 0);
      const fits = q => !held.has(q.id) && gcStock(q)>0 &&
                        !tys.has(gcTy(q)) && !sws.has(q.sw) && spent+q.pmin<=cap;
      // on a floor band, prefer a replacement that carries the basket back over the floor
      const sub = (floor ? ranked.find(q=>fits(q) && spent+q.pmin>=floor) : null) || ranked.find(fits);
      if(sub){ held.add(sub.id); took.push(sub); slots[i]=sub; }
    }
    const out = slots.filter(Boolean);
    const total = out.reduce((n,q)=>n+q.pmin, 0);
    /* A basket that no longer reaches the budget it was assembled to meet is not
       the set the shopper asked for. It goes, and the notice says so, rather
       than being quietly restated at a total that answers a different brief. */
    if(out.length>=2 && total>=floor && total<=cap){
      if(out.length<ids.length && !shrunkTo) shrunkTo = out.length;
      next.push(out.map(p=>p.id));
      keptScores.push(GC.scores?.[bi] ?? 0);
    } else { out.forEach(p=>held.delete(p.id)); lost++; }
  }
  GC.baskets = next;
  /* Scores and the tier split are positional, so a dropped basket would leave them
     pointing at the wrong sets. Carry the survivors' scores through and re-split. */
  GC.scores = keptScores;
  GC.tier = gcTierSplit(keptScores);
  if(!gone.length){ GC.notice = null; return; }
  /* One piece can now anchor two sets, so it can be reported gone twice. */
  const goneN = new Set(gone.map(p=>p.id)).size;
  const head = (GC_NUM[Math.min(goneN,3)] || String(goneN)).toUpperCase() +
               (goneN===1 ? ' PIECE CHANGED' : ' PIECES CHANGED');
  const body = took.length>=gone.length
    ? `${esc(gone[0].t)} is in your bag already and we hold one of each, so we've put ${esc(took[0].t)} in its place.`
    : lost
      ? `${esc(gone[0].t)} is in your bag already and we hold one of each, and there was nothing left to build that set around, so it has gone.`
      : `${esc(gone[0].t)} is in your bag already and we hold one of each. That basket is ${GC_NUM[shrunkTo].toLowerCase()} pieces now.`;
  GC.notice = {head, body};
  if(!GC.baskets.length) GC.st = 'no_match';
}

/* ── Basket naming ────────────────────────────────────────────────────────── */
/* Descriptive, keyed on what is actually in the basket. Returned in preference
   order rather than as one string, because three baskets drawn from the same
   thin pool will often qualify for the same name and no page should carry it
   twice — the caller takes the first name still free. */
function gcBasketNames(bk, b){
  const mats = bk.map(p=>p.mat.join(' ')).join(' ');
  const tys  = bk.map(p=>gcTy(p));
  const has  = (re)=>tys.filter(t=>re.test(t)).length;
  const count= (re)=>bk.filter(p=>re.test(p.mat.join(' '))).length;
  const out = [];
  if(has(/Coffee & Tea|Mug/i))                      out.push('Tea, at length');
  if(count(/brass/) >= 2)                           out.push('The brass table');
  if(has(/Candle|Lantern|Fragrance|Warmer/i))       out.push('Something to light');
  if(count(/glass/) || has(/Barware|Drinkware|Glass/i)) out.push('Glass and water');
  if(bk.some(p=>gcCat(p)==='jewellery'))            out.push('Small and worn daily');
  if(has(/Photo Frame|Decor|Bookend/i))             out.push('The desk');
  if(has(/Serveware|Plate|Bowl|Dinnerware|Cutler/i) && /wood/.test(mats)) out.push('Board and knife');
  if(tys.some(t=>t==='giftset'||t==='shop-bundle')) out.push('To be unwrapped slowly');
  if(b.occ === 'Housewarming')                      out.push('For the new place');
  if(!mats.trim())                                  out.push('Plain and useful');
  out.push(bk.length===3 ? 'Three pieces' : 'Two pieces');
  return out;
}

/* ── Rationale ────────────────────────────────────────────────────────────── */
const GC_REL_LOW = {'Partner':'partner','Parent':'parent','Sibling':'sibling','Friend':'friend','Colleague':'colleague',
                    'Client or corporate':'client',"Someone I don't know well":"someone you don't know well"};
const GC_REL_TONE = {'Partner':'personal without being a private joke','Parent':'warm without being sentimental',
                     'Sibling':'warm without being sentimental','Friend':'easy to give and easy to receive',
                     'Colleague':'considered without being personal','Client or corporate':'considered without being personal',
                     "Someone I don't know well":'considered without being personal'};
const gcList = (a)=>a.length<2 ? (a[0]||'') : a.slice(0,-1).join(', ')+' and '+a[a.length-1];
const gcCap  = (s)=>s.charAt(0).toUpperCase()+s.slice(1);

function gcRationale(bk, b){
  const mats = [...new Set(bk.flatMap(p=>p.mat))];
  const occHit = bk.filter(p=>gcOccM(p,b.occ)>0).length;
  const regHit = bk.filter(p=>gcRegM(p,b.reg)>0).length;
  /* Genuinely nothing to say: no occasion tag, no register signal, no material
     on any piece. The generator declines rather than inventing a reason. */
  if(!mats.length && !occHit && (b.reg==='Not sure' || !regHit)) return null;
  const low = (n)=>(GC_NUM[n]||String(n)).toLowerCase();
  const k = low(bk.length), regLow = String(b.reg).toLowerCase(), occLow = String(b.occ).toLowerCase();
  const s1 = mats.length>=2 ? `${gcCap(gcList(mats))} — ${low(mats.length)} materials, ${k} pieces, one box.`
           : mats.length===1 ? `All ${mats[0]}, and ${k} pieces that were made to sit together.`
           : `${gcCap(gcList([...new Set(bk.map(p=>gcTy(p)==='giftset'?'a gift set':p.ty.toLowerCase()))]))} — ${k} pieces, one box.`;
  /* Both halves are counted off the basket in hand, not off the brief, so three
     baskets from one brief do not come back with three copies of one sentence. */
  /* "the way you asked" has to be earned. The form guaranteed a register and an
     occasion because it would not proceed without them; a conversation does
     not, and a shopper who only said "a gift for my sister" gets a brief with
     both null. Printing the clause anyway produced "Every piece leans null, the
     way you asked" — a claim about a preference nobody expressed. Each clause
     is now conditional on the term that earns it, which is the rule the
     relationship clause below already followed. */
  const reg = (!b.reg || b.reg==='Not sure') ? ''
            : regHit===bk.length ? `Every piece leans ${regLow}, the way you asked`
            : regHit>=2          ? `Most of it leans ${regLow}, the way you asked`
            : regHit===1         ? `One piece carries the ${regLow} note you asked for`
            :                      `It doesn't lean ${regLow} as hard as you asked`;
  /* No occasion means there is no occasion sentence to write. The materials
     stand on their own; inventing a reason to fill the gap is what the null
     guard at the top of this function already declines to do. */
  if(!b.occ) return reg ? `${s1} ${gcCap(reg)}.` : s1;
  const tone = GC_REL_TONE[b.rel], rel = GC_REL_LOW[b.rel];
  /* Only speak to the relationship when the ranking actually leaned on it. The
     term is weighted below occasion and register, so on a strongly-tagged brief
     the same pieces win whoever the gift is for — and a sentence claiming a set
     was chosen for a colleague, printed under a basket chosen for the occasion,
     is the copy writing a cheque the recommender did not sign. */
  /* Two conditions, not one. relFit alone was enough when the form guaranteed a
     relationship; from a conversation b.rel can be null, gcRelM still returns a
     neutral score above the threshold, and the clause printed "usually right
     for a undefined". The fit has to be there AND the shopper has to have said
     who it is for. */
  const relFit = bk.reduce((s,p)=>s+gcRelM(p,b), 0) / bk.length;
  const claim = (rel && relFit >= 0.75) ? `, which is usually right for a ${rel}` : '';
  const rest = b.occ==='Something else'
    ? (tone ? `it reads as ${tone}${claim}` : `it holds together as a set`)
    : occHit===bk.length
      ? `all of it is what the range puts forward for ${GC_OCC_FOR[b.occ]}${claim}`
      : `${low(occHit)} of the pieces are the range's own ${occLow} picks${
          (claim && tone) ? `, and the set reads as ${tone} for a ${rel}` : ''}`;
  return s1 + ' ' + (reg ? `${reg}, and ${rest}.` : `${gcCap(rest)}.`);
}
function gcMisses(bk, b){
  const out = [];
  if(b.occ!=='Something else' && !bk.filter(p=>gcOccM(p,b.occ)>0).length) out.push(`nothing here is made for ${GC_OCC_FOR[b.occ]}`);
  if(b.reg!=='Not sure' && !bk.filter(p=>gcRegM(p,b.reg)>0).length) out.push(`nothing here is ${b.reg.toLowerCase()}`);
  if(b.cat!=='Let us decide' && bk.length<3) out.push(`${b.cat.toLowerCase()} does not run to a third piece at this budget`);
  return out;
}
const GC_CAT_PHRASE = {'Let us decide':'from the gifting range','Womenswear':'from womenswear','Menswear':'from the pieces we hold for men',
                       'Home':'from home','Jewellery':'of jewellery'};
const GC_CAT_NOUN   = {'Let us decide':'the gifting range','Womenswear':'womenswear','Menswear':'the pieces we hold for men',
                       'Home':'home','Jewellery':'jewellery'};
/* `Festive` is an adjective and the rest are nouns, so the copy needs both a
   "made for ___" form and a "{name}'s ___" form or the sentences come out broken. */
const GC_OCC_FOR  = {'Festive':'the festive season','Birthday':'a birthday','Housewarming':'a housewarming',
                     'Wedding':'a wedding','Something else':'this'};
const GC_OCC_POSS = {'Festive':'festive gift','Birthday':'birthday','Housewarming':'housewarming',
                     'Wedding':'wedding','Something else':'gift'};
function gcFloorNote(bk, b){
  const misses = gcMisses(bk, b);
  const s1 = `${GC_NUM[bk.length]} pieces ${GC_CAT_PHRASE[b.cat]} ${b.budget.toLowerCase()}, ${bk.length===2?'both':'all three'} in stock.`;
  const s2 = misses.length ? `${gcCap(gcList(misses))}, so treat this as the catalogue's nearest offer rather than ours.`
                           : `It is the only set the range will make at this budget, so treat it as the catalogue's nearest offer rather than ours.`;
  return s1 + ' ' + s2;
}

/* ── Small helpers ────────────────────────────────────────────────────────── */
const gcById = (id)=>PRODUCTS.find(p=>p.id===id);
const gcTotal = (bk)=>bk.reduce((n,p)=>n+p.pmin, 0);
/* Local-calendar ISO. toISOString() is UTC and in IST shifts the date back a
   day, which put the reminder and the date-input floor on the wrong day. */
const gcISO   = (d)=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
const gcToday = ()=>gcISO(new Date());
function gcDate(d){
  const t = new Date(d+'T00:00:00');
  return isNaN(t) ? d : t.getDate()+' '+t.toLocaleString('en-IN',{month:'long'});
}

/* ── Bridge to the chat ─────────────────────────────────────────────────────
   Everything above this line is the gifting recommender, unchanged: the scoring
   terms, the greedy composer with its type-and-swatch diversity constraints,
   the basket score, and the rationale writer. It is the strongest thing in this
   file and none of it assumed a form — it only ever needed a brief.

   What was removed is the three-screen intake that used to produce that brief
   (gcIntake1/2/3, the pill chrome, the thinking dwell, the eight view states)
   and the route that hosted it. concierge-chat.js now assembles the same brief
   from conversation and calls in here, so the same baskets come out of a
   sentence instead of a form.

   #/concierge still resolves — app.js's nav links to it and a bookmark may
   exist — but it now opens the chat with gifting primed rather than rendering a
   wizard. */

/* The brief the composer wants, from whatever the shopper has told us so far.
   Missing answers stay null and gcAssemble copes; the chat asks for whichever
   one would most change the result rather than demanding all of them up front. */
/* ── Reading a conversation into the wizard's brief ─────────────────────────
   THIS WAS SILENTLY BROKEN FROM THE DAY THE CHAT REPLACED THE WIZARD. It read
   `slots.relationship` and `slots.register`, which the classifier has never
   emitted — the schema's field is `recipient`, and it holds the guest's own
   words, "my husband". It also matched `slots.occ` against GC_OCCS
   (Festive | Birthday | Housewarming | Wedding | Something else) while the
   classifier answers from the catalogue's occasion vocabulary
   (The Wedding Edit | Travel Edit | Casual Edit | …). The two lists overlap on
   exactly one value.

   So `b.rel` was always null and `b.occ` almost always was, and the composer has
   been scoring every conversational gift request with its two heaviest signals
   switched off: gcRelM (weight 2.0), the relationship term in gcBasketScore, and
   the tone clause in the rationale. Nothing failed visibly, which is why it
   lasted — a basket composed on four of six signals is still a plausible basket.

   Both are now mapped from what actually arrives. */

/* The relationship, from how the guest referred to the person. Deliberately
   conservative: an unrecognised description stays null rather than guessing at a
   closeness the composer will then score on. */
const GC_REL_WORDS = [
  [/\b(husband|wife|partner|boyfriend|girlfriend|fianc[eé]e?|spouse)\b/i, 'Partner'],
  [/\b(mother|mom|mum|father|dad|papa|mummy|parents?|mother[- ]?in[- ]?law|father[- ]?in[- ]?law)\b/i, 'Parent'],
  [/\b(sister|brother|sibling|bhai|behen|cousin)\b/i, 'Sibling'],
  [/\b(friend|best ?friend|bestie|flatmate|roommate)\b/i, 'Friend'],
  [/\b(colleague|coworker|co[- ]?worker|boss|manager|team ?mate)\b/i, 'Colleague'],
  [/\b(client|customer|corporate|vendor|supplier)\b/i, 'Client or corporate'],
  [/\b(acquaintance|neighbour|neighbor|someone i (barely|hardly|don'?t) know)\b/i,
   "Someone I don't know well"]
];
function gcRelFrom(slots){
  const s = String(slots.recipient || slots.query || '');
  for(const [re, rel] of GC_REL_WORDS) if(re.test(s)) return rel;
  return null;
}

/* The occasion, across the two vocabularies. The catalogue's "Edit" names are
   merchandising ranges and the wizard's are events, so this is a real
   translation and not a rename — where there is no honest counterpart the answer
   is null, and the composer falls back to its occasion-agnostic scoring. */
const GC_OCC_MAP = {
  'The Wedding Edit': 'Wedding', 'Festive': 'Festive', 'Light Festive': 'Festive'
};
const GC_OCC_WORDS = [
  [/\b(wedding|shaadi|shadi|vivah|nikah|marriage)\b/i, 'Wedding'],
  [/\b(housewarming|new (home|house|flat|apartment)|griha ?pravesh)\b/i, 'Housewarming'],
  [/\b(birthday|bday|janamdin)\b/i, 'Birthday'],
  [/\b(diwali|holi|rakhi|raksha bandhan|pongal|onam|eid|christmas|festive|tyohaar|tyohar)\b/i, 'Festive'],
  [/\b(anniversary|farewell|retirement|graduation|baby shower|thank ?you)\b/i, 'Something else']
];
function gcOccFrom(slots){
  if(slots.occ && GC_OCCS.includes(slots.occ)) return slots.occ;
  if(slots.occ && GC_OCC_MAP[slots.occ])       return GC_OCC_MAP[slots.occ];
  const s = String(slots.query || '');
  for(const [re, occ] of GC_OCC_WORDS) if(re.test(s)) return occ;
  return null;
}

function gcBriefFrom(slots){
  const b = gcBlank();
  b.rel    = gcRelFrom(slots);
  b.occ    = gcOccFrom(slots);
  b.budget = gcBandFor(slots.price);
  // `register` is a wizard-only question — understated / colour-forward /
  // craft-led. Nobody says it in a sentence and the classifier does not guess at
  // it, so it stays null and gcRegM scores flat, which is the honest answer.
  b.reg    = null;
  b.cat    = gcCatFor(slots);
  return b;
}

/* Map a rupee ceiling onto the composer's bands. The bands are the composer's
   own vocabulary and it scores against them, so a free-form number has to land
   on one rather than be passed through.
   gcCands() reads GC_BANDS[b.budget].cap unguarded, so a null budget throws
   rather than meaning "no limit". An unstated budget therefore has to land on a
   real band: 'Under ₹10,000' is the neutral one — it caps well above the ₹2,450
   median gifting piece, so it constrains almost nothing, while 'Above ₹10,000'
   would score the shopper toward the seven most expensive things in the range. */
function gcBandFor(price){
  const max = price && price.max;
  if(max == null) return 'Under ₹10,000';
  for(const n of Object.keys(GC_BANDS)){
    const cap = GC_BANDS[n].cap;
    if(cap && max <= cap) return n;
  }
  return 'Above ₹10,000';
}

function gcCatFor(slots){
  const sec = (slots.sec||'').toLowerCase();
  if(sec.includes('home'))      return 'Home';
  if(sec.includes('jewel'))     return 'Jewellery';
  if(sec === 'women')           return 'Womenswear';
  if(sec === 'men')             return 'Menswear';
  return null;                                   // "let us decide"
}

/* One shortlist of baskets for the chat to render. Returns [] when the brief
   cannot be assembled at all, which the chat reports as an answer rather than
   dressing up as a near miss. */
function gcBasketsFor(slots, limit=3){
  const b = gcBriefFrom(slots);
  try{
    // gcAssemble returns the whole working set — {pool, cands, ranked, baskets}
    // — not the baskets alone.
    const sets = (gcAssemble(b, limit) || {}).baskets || [];
    return sets.map(bk => ({
      items: bk,
      total: gcTotal(bk),
      why:   gcRationale(bk, b)
    }));
  }catch(e){
    return [];
  }
}
