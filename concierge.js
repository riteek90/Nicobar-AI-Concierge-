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
                      baskets:[], notice:null, namePress:0, nameNote:false, dateNote:false, fresh:false});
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
function gcCompose(b, ranked, used, swPage, relaxSw){
  const band = GC_BANDS[b.budget], cap = band.cap || Infinity, floor = band.floor || 0;
  const cheapest = ranked.reduce((m,p)=>Math.min(m,p.pmin), Infinity);
  const walk = (order, target, seed)=>{
    const pick=[], tys=new Set(), sws=new Set(); let total=0;
    for(let i=0;i<target;i++){
      const room = cap - total - (target-i-1)*cheapest;
      const share = (cap - total) / (target-i);
      const alloc = share * 1.35;
      // no floor on an uncapped band — `need` below is doing that job there instead
      const least = isFinite(share) ? share * 0.4 : 0;
      // on a floor band, the share each remaining slot still has to carry
      const need = floor ? (floor - total) / (target-i) : 0;
      const ok = p => !used.has(p.id) && !tys.has(gcTy(p)) && !sws.has(p.sw) &&
                      (relaxSw || (swPage[p.sw]||0) < 2) && p.pmin <= room;   // sw cap is page-wide and soft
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
    return pick.length>=2 && total>=floor && total<=cap ? pick : null;
  };
  /* Greedy does not backtrack, so a thin pool can dead-end on its first pick.
     24 seeded restarts — walk again from the next-best opening piece — is a
     bounded search that recovers those without turning into a combinatorial one. */
  const tries = (order,target)=>{ for(let s=0;s<24;s++){ const r=walk(order,target,s); if(r) return r; } return null; };
  const byPrice = floor ? [...ranked].sort((x,y)=>y.pmin-x.pmin) : null;
  return tries(ranked,3) || tries(ranked,2) ||
         (byPrice ? (tries(byPrice,3) || tries(byPrice,2)) : null);
}
function gcAssemble(b, limit){
  const pool = gcPool(b), cands = gcCands(pool, b);
  const ranked = [...cands].sort((x,y)=>gcScore(y,b)-gcScore(x,b) || y.pmin-x.pmin);
  const relaxSw = new Set(cands.map(p=>p.sw)).size < 5;
  const used = new Set(), swPage = {}, baskets = [];
  for(let i=0;i<limit;i++){
    const bk = gcCompose(b, ranked, used, swPage, relaxSw);
    if(!bk) break;
    bk.forEach(p=>{ used.add(p.id); swPage[p.sw]=(swPage[p.sw]||0)+1; });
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
   buyable set. A brief under the ranking floor still shows its best basket under
   register C — spec §3.8: "the set is real and buyable; we are only declining to
   call it a recommendation". Handing off is a drawer the shopper opens, not a
   wall the recommender puts up. */
function gcResolve(){
  const b = GC;
  const full = gcAssemble(b, 3);
  const n = full.baskets.length;
  if(!n){ GC.st='no_match'; GC.baskets=[]; GC.notice=null; gcSave(); render(); return; }
  const conf = gcConfidence(b, full.pool, full.cands);
  const shown = (conf>=0.75 && n>=3) ? 3 : (conf>=0.55 && n>=2) ? 2 : 1;
  GC.st = shown===3 ? 'results_confident' : shown===2 ? 'results_tentative' : 'below_floor';
  GC.baskets = full.baskets.slice(0, shown).map(bk=>bk.map(p=>p.id));
  GC.notice = null;
  gcSave(); render();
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
  const gone = [], took = [], next = [];
  let shrunkTo = 0, lost = 0;
  for(const ids of GC.baskets){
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
    } else { out.forEach(p=>held.delete(p.id)); lost++; }
  }
  GC.baskets = next;
  if(!gone.length){ GC.notice = null; return; }
  const head = (GC_NUM[Math.min(gone.length,3)] || String(gone.length)).toUpperCase() +
               (gone.length===1 ? ' PIECE CHANGED' : ' PIECES CHANGED');
  const body = took.length===gone.length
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
  const reg = b.reg==='Not sure' ? ''
            : regHit===bk.length ? `Every piece leans ${regLow}, the way you asked`
            : regHit>=2          ? `Most of it leans ${regLow}, the way you asked`
            : regHit===1         ? `One piece carries the ${regLow} note you asked for`
            :                      `It doesn't lean ${regLow} as hard as you asked`;
  const tone = GC_REL_TONE[b.rel], rel = GC_REL_LOW[b.rel];
  /* Only speak to the relationship when the ranking actually leaned on it. The
     term is weighted below occasion and register, so on a strongly-tagged brief
     the same pieces win whoever the gift is for — and a sentence claiming a set
     was chosen for a colleague, printed under a basket chosen for the occasion,
     is the copy writing a cheque the recommender did not sign. */
  const relFit = bk.reduce((s,p)=>s+gcRelM(p,b), 0) / bk.length;
  const claim = relFit >= 0.75 ? `, which is usually right for a ${rel}` : '';
  const rest = b.occ==='Something else'
    ? `it reads as ${tone}${claim}`
    : occHit===bk.length
      ? `all of it is what the range puts forward for ${GC_OCC_FOR[b.occ]}${claim}`
      : `${low(occHit)} of the pieces are the range's own ${occLow} picks${
          claim ? `, and the set reads as ${tone} for a ${rel}` : ''}`;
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
function gcFields(){
  return [['name','Name',GC.name],['rel','Relationship',GC.rel],['occ','Occasion',GC.occ],
          ['date','Date',GC.date?gcDate(GC.date):''],['budget','Budget',GC.budget],
          ['register','Register',GC.reg],['category','Where to look',GC.cat]].filter(f=>f[2]);
}
const gcPills = (withX)=>`<div class="chips">${gcFields().map(([k,label,v])=>
  `<span class="chip" title="${esc(label)}">${esc(v)}${withX?`<button data-gc-clr="${k}" aria-label="Clear ${esc(label)}">×</button>`:''}</span>`).join('')}${
  withX?`<button class="chip" data-gc-restart>Start again</button>`:''}</div>`;
const gcOpts = (attr, list, sel, dis)=>`<div class="opts">${list.map(v=>
  `<button class="sz" type="button" ${dis?'disabled ':''}data-gc-${attr}="${esc(v)}" aria-pressed="${sel===v}">${esc(v)}</button>`).join('')}</div>`;
const GC_TAIL = `<div class="chips"><button class="chip" data-gc-restart>Start another gift</button><a class="chip" href="#/c/gifting">See all gifting</a></div>`;
const gcNote = ()=>gcRead(GC_K_NOTE, null);
const gcDeclined = ()=>gcRead(GC_K_DECL, []);
/* Reads either shape: the live brief calls the field `occ`, the stored record
   calls it `occasion`, and keying on only one of them made every lookup miss. */
const gcOccKey = (b)=>`${b.occ||b.occasion||''}|${b.date||''}`;

/* ── Views ────────────────────────────────────────────────────────────────── */
function conciergeView(){
  /* No deep-link into a state: sub-paths under #/concierge are ignored on
     purpose, because a URL that jumps between states is a state switcher. */
  const note = gcNote();
  if(GC.st==='intake_1' && !GC.fresh && note && !gcDeclined().includes(gcOccKey(note))) GC.st = 'returning';
  switch(GC.st){
    case 'returning':          return gcReturning(note);
    case 'intake_2':           return gcIntake2();
    case 'intake_3':           return gcIntake3();
    case 'thinking':           return gcThinking();
    case 'results_confident':
    case 'results_tentative':
    case 'below_floor':        gcReconcile(); return GC.st==='no_match' ? gcNoMatch() : gcResults();
    case 'no_match':           return gcNoMatch();
    case 'consent':            return gcConsent();
    case 'saved':              return gcSaved();
    case 'declined':           return gcDeclinedView();
    case 'added':              return gcAdded();
    default:                   return gcIntake1();
  }
}

function gcIntake1(){
  const help = `Optional. Only used to address the shortlist, and it stays in this browser.`;
  const helper = GC.nameNote
    ? `We can't read that as a name. Correct it, or press continue again and we'll leave the name out.`
    : help;
  return `<div class="gc">
    <div class="crumb">Gifting · Step 1 of 3</div>
    <h1 tabindex="-1" id="gch1">Gifting concierge</h1>
    <p style="color:var(--ink-2);max-width:60ch">Six questions across three screens. We'll read the gifting range
       and put forward two or three ideas — whole gifts, not single pieces.</p>
    <div class="opt"><div class="lab">Who is it for</div>
      <input class="fld" type="text" id="gcname" placeholder="First name" autocomplete="off" value="${esc(GC.name)}">
      <div class="tax" id="gcfieldnote" data-gc-helper="${esc(help)}" style="margin-top:9px">${helper}</div></div>
    <div class="opt"><div class="lab">Your relationship</div>${gcOpts('rel', GC_RELS, GC.rel)}</div>
    <button class="add" type="button" data-gc-next="1"${GC.rel?'':' disabled'}>${GC.rel?'Continue':'Choose a relationship'}</button>
  </div>`;
}

function gcIntake2(){
  const sub = GC.name ? `For ${esc(GC.name)} · ${esc(GC.rel)}` : esc(GC.rel);
  const help = `Optional. Used once, at the end, to offer you a note for next year.`;
  const helper = GC.dateNote ? `That date has gone. Leave it blank, or set next year's.` : help;
  return `<div class="gc">
    <div class="crumb"><a href="#/concierge" data-gc-step="intake_1">Step 1</a> · Step 2 of 3</div>
    <h1 tabindex="-1" id="gch1">The occasion</h1>
    <div class="tax">${sub}</div>
    <div class="opt"><div class="lab">Occasion</div>${gcOpts('occ', GC_OCCS, GC.occ)}</div>
    <div class="opt"><div class="lab">When is it</div>
      <input class="fld" type="date" id="gcdate" min="${gcToday()}" value="${esc(GC.date)}">
      <div class="tax" id="gcfieldnote" data-gc-helper="${esc(help)}" style="margin-top:9px">${helper}</div></div>
    <button class="add" type="button" data-gc-next="2"${GC.occ?'':' disabled'}>${GC.occ?'Continue':'Choose an occasion'}</button>
  </div>`;
}

function gcIntake3(){
  const missing = !GC.budget ? 'Choose a budget' : !GC.reg ? 'Choose a register' : !GC.cat ? 'Choose where to look' : '';
  return `<div class="gc">
    <div class="crumb"><a href="#/concierge" data-gc-step="intake_2">Step 2</a> · Step 3 of 3</div>
    <h1 tabindex="-1" id="gch1">Three last things</h1>
    <div class="tax">Budget, register, and where to look.</div>
    <div class="opt"><div class="lab">Budget</div>${gcOpts('budget', GC_BUDS, GC.budget)}
      <div class="tax" style="margin-top:9px">This is the total for the gift, not the price of each piece.</div></div>
    <div class="opt"><div class="lab">Register</div>${gcOpts('reg', GC_REGS, GC.reg)}</div>
    <div class="opt"><div class="lab">Where to look</div>${gcOpts('cat', GC_WHERE, GC.cat)}</div>
    <button class="add" type="button" data-gc-next="3"${missing?' disabled':''}>${missing||'See the shortlist'}</button>
  </div>`;
}

function gcThinking(){
  const n = PRODUCTS.filter(p=>p.sec.includes('gifting')).length;
  return `<div class="gc">
    <div class="crumb">Gifting · Reading the catalogue</div>
    <div class="empty"><p>Going through ${n.toLocaleString('en-IN')} gifting pieces.</p>
      <p class="tax">Looking for two or three sets that hold together at your budget.</p></div>
  </div>`;
}

function gcBasketModule(bk, i, total, name, kind){
  const floor = kind==='below_floor';
  const sum = gcTotal(bk);
  const left = floor ? 'A set, within your budget'
             : `${GC_ORD[i+1]} of ${GC_NUM[total].toLowerCase()} — ${esc(name)}`;
  const body = floor ? gcFloorNote(bk, GC) : gcRationale(bk, GC);
  const prose = body || `We can't say much for why these ${GC_NUM[bk.length].toLowerCase()} go together beyond the
     fact that they hold to your budget and arrive boxed. The catalogue carries no material and no occasion
     detail for any of them, so we'd rather say that than make something up.`;
  const misses = floor ? gcMisses(bk, GC) : [];
  return `<div class="bar"><span class="n">${left}</span>
      <span class="n" style="color:var(--ink)">${inr(sum)} · ${bk.length} pieces</span></div>
    <div class="grid">
      <div class="gc-note">
        <div class="crumb">${floor?'What this is':'Why this'}</div>
        <p>${esc(prose)}</p>
        <div class="acc">
          <details><summary>What's inside</summary>
            <ul>${bk.map(p=>`<li>${esc(p.t)} — ${inr(p.pmin)}</li>`).join('')}</ul></details>
          ${misses.length?`<details><summary>What we couldn't match</summary>
            <ul>${misses.map(m=>`<li>${esc(gcCap(m))}</li>`).join('')}</ul></details>`:''}
        </div>
        <button class="add" type="button" data-gc-add="${i}">Add this basket</button>
      </div>
      ${bk.map(card).join('')}
    </div>`;
}

function gcResults(){
  const baskets = GC.baskets.map(ids=>ids.map(gcById).filter(Boolean)).filter(bk=>bk.length>=2);
  /* Re-derived from what is actually on the page, not from the state that was
     stored: gcReconcile can drop a basket to a piece already in the bag, and
     "Three ideas" over two baskets would be a plain misstatement. */
  const kind = GC.st==='below_floor' || baskets.length<2 ? 'below_floor'
             : baskets.length>=3 ? 'results_confident' : 'results_tentative';
  const seen = new Set();                              // two baskets on one page must not share a name
  const names = baskets.map(bk=>{ const opts = gcBasketNames(bk, GC);
    const n = opts.find(o=>!seen.has(o)) || opts[0];
    seen.add(n); return n; });
  const who = GC.name ? ` for ${esc(GC.name)}` : '';
  const head = kind==='results_confident'
    ? {h:`Three ideas${who}`, p:`All three sit inside your budget and lean the way you asked. Any of them would do the job; they differ in temperament, not in quality.`}
    : kind==='results_tentative'
    ? {h:`Two we'd put forward`, p:`The range is thinner than we'd like on this combination, so this is two ideas rather than three. Both are honest fits. Neither is obvious, and we'd not argue hard for either over the other.`}
    : {h:`Nothing we'd rank`, p:`We can put a set together inside your budget, but nothing in the gifting range answers this brief well enough for us to call it a recommendation. Here it is anyway, as a starting point rather than an answer.`};
  return `<div class="plp">
    <div class="plp-head"><h1 tabindex="-1" id="gch1">${head.h}</h1><p>${head.p}</p></div>
    ${gcPills(true)}
    ${GC.notice?`<div class="bar"><span class="n">${esc(GC.notice.head)}</span>
       <span style="color:var(--ink-2);font-size:15px">${GC.notice.body}</span></div>`:''}
    ${baskets.map((bk,i)=>gcBasketModule(bk, i, baskets.length, names[i], kind)).join('')}
    <div class="chips" style="margin-top:26px">
      <button class="chip" data-gc-handoff>Talk to a person</button>
      <a class="chip" href="#/c/gifting">See all gifting</a></div>
  </div>`;
}

/* Spec §4's three explanations, each on the constraint that actually bound.
   `thin` is the live path today — Menswear holds 18 pieces and four of them sit
   under ₹3,000, so the answer is the pair of answers, not either alone. */
function gcNoMatch(){
  const pool = gcPool(GC);
  const empty = pool.length === 0;                     // no such category at all
  const thin  = pool.length > 0 && pool.length < 25;   // a real shelf, too short to work at this budget
  const i = GC_BUDS.indexOf(GC.budget);
  const nearer = GC.budget==='Above ₹10,000' ? 'Under ₹10,000' : GC_BUDS[Math.min(i+1, GC_BUDS.length-1)];
  const noun = GC_CAT_NOUN[GC.cat], bud = GC.budget.toLowerCase();
  const why = empty
    ? `We hold nothing in ${esc(noun)} in the gifting range at all. Change that one answer and we'll have something to work with.`
    : thin
    ? `Nothing in ${esc(noun)} adds up to a set at ${esc(bud)}, and the range is thin there to begin with. Either answer is worth changing.`
    : `Nothing in ${esc(noun)} adds up to a set at ${esc(bud)}. The nearest we could work with is ${esc(nearer.toLowerCase())}.`;
  return `<div class="gc">
    <div class="crumb">Gifting · No result</div>
    ${gcPills(true)}
    <div class="empty"><p>No gift here answers that brief.</p><p>${why}</p></div>
    <div class="chips">
      <button class="chip" data-gc-step="intake_3" data-gc-clr2="${empty?'category':'budget'}">Change that answer</button>
      <button class="chip" data-gc-handoff>Talk to a person</button>
      <a class="chip" href="#/c/gifting">See all gifting</a></div>
  </div>`;
}

function gcConsent(){
  const lead = GC.name ? `${esc(GC.name)}'s ${esc(GC_OCC_POSS[GC.occ])}` : `That ${esc(GC_OCC_POSS[GC.occ])}`;
  return `<div class="gc">
    <div class="crumb">Gifting · Added to bag</div>
    <h1 tabindex="-1" id="gch1">Same date next year</h1>
    <p style="color:var(--ink-2)">${lead} falls on ${esc(gcDate(GC.date))}. We can keep a note of it in this browser.
       The next time you open the concierge, we'll raise it before anything else. Nothing is sent to you —
       there is no email and no message, and the note never leaves this device.</p>
    <button class="add" type="button" data-gc-consent="yes">Keep the note</button>
    <div class="chips" style="margin-top:20px"><button class="chip" data-gc-consent="no">No note</button></div>
  </div>`;
}
const gcSaved = ()=>`<div class="gc">
    <div class="crumb">Gifting · Noted</div>
    <div class="empty"><p>Noted — ${GC.name?esc(GC.name)+"'s ":''}${esc(GC_OCC_POSS[GC.occ])}, ${esc(gcDate(GC.date))}.</p>
      <p class="tax">We'll raise it the next time you open the concierge. You can remove it then.</p></div>
    ${GC_TAIL}</div>`;
const gcDeclinedView = ()=>`<div class="gc">
    <div class="crumb">Gifting · Added to bag</div>
    <div class="empty"><p>Left out.</p>
      <p class="tax">No note kept. Your bag is unchanged and ready when you are.</p></div>
    ${GC_TAIL}</div>`;
const gcAdded = ()=>`<div class="gc">
    <div class="crumb">Gifting · Added to bag</div>
    <div class="empty"><p>In your bag.</p>
      <p class="tax">${GC.addedK} pieces, ${inr(GC.addedT||0)}. Wrapped and boxed as one gift.</p></div>
    ${GC_TAIL}</div>`;

function gcReturning(note){
  const echo = (attr,list,sel)=>gcOpts(attr, list, sel, true);
  return `<div class="gc">
    <div class="crumb">Gifting</div>
    <h1 tabindex="-1" id="gch1">${note.name?esc(note.name)+"'s ":''}${esc(GC_OCC_POSS[note.occasion]||'gift')}${note.date?', '+esc(gcDate(note.date)):''}</h1>
    <p style="color:var(--ink-2)">You asked us to raise this. The brief last time was ${esc(note.relationship)},
       ${esc(String(note.register||'').toLowerCase())}, ${esc(String(note.budget||'').toLowerCase())}.
       We can pick it up from there, or start again — the range has moved since.</p>
    <div class="opt"><div class="lab">Last year's brief</div>
      ${echo('x', GC_RELS, note.relationship)}${echo('x', GC_OCCS, note.occasion)}
      ${echo('x', GC_BUDS, note.budget)}${echo('x', GC_REGS, note.register)}${echo('x', GC_WHERE, note.category)}</div>
    <button class="add" type="button" data-gc-resume>Start from this brief</button>
    <div class="chips" style="margin-top:20px">
      <button class="chip" data-gc-fresh>Start fresh</button>
      <button class="chip" data-gc-forget>Forget this note</button></div>
  </div>`;
}

/* ── Handoff panel — the bag drawer's geometry, shared, not a second drawer ── */
let GC_OPENER = null;
const gcPanel = ()=>document.getElementById('gcpanel');
function gcOpenPanel(from){
  const el = gcPanel(); if(!el) return;
  el.innerHTML = `<div class="cart-h"><span class="caps">Talk to a person</span><button id="gcx">Close</button></div>
    <div class="cart-b">
      <p>The gifting team answers Monday to Saturday, 9:30 to 17:30 IST.</p>
      <div class="crumb" style="margin-top:22px">Your brief</div>
      ${gcPills(false)}
      <div class="tax">This is a study build, so nothing can be sent from here. The brief is yours to copy
        and take with you.</div>
    </div>
    <div class="cart-f"><button type="button" data-gc-copy>Copy the brief</button></div>`;
  toggleCart(false);                       // the two drawers are mutually exclusive
  el.classList.add('on');
  document.getElementById('scrim').classList.add('on');
  GC_OPENER = from || null;
  el.querySelector('#gcx')?.focus();
}
function gcClosePanel(){
  const el = gcPanel(); if(!el) return;
  el.classList.remove('on');
  document.getElementById('scrim').classList.remove('on');
  if(GC_OPENER && document.body.contains(GC_OPENER)) GC_OPENER.focus();
  GC_OPENER = null;
}
const gcPanelOpen = ()=>!!gcPanel()?.classList.contains('on');
function gcCopyBrief(btn){
  const text = 'Gifting brief\n' + gcFields().map(([,l,v])=>`${l}: ${v}`).join('\n');
  const done = ()=>{ btn.textContent='Copied'; setTimeout(()=>{ btn.textContent='Copy the brief'; }, 2000); };
  if(navigator.clipboard?.writeText){ navigator.clipboard.writeText(text).then(done, ()=>gcCopyFallback(text, done)); }
  else gcCopyFallback(text, done);
}
function gcCopyFallback(text, done){
  const ta = document.createElement('textarea');
  ta.value = text; ta.setAttribute('readonly',''); ta.style.position='fixed'; ta.style.opacity='0';
  document.body.appendChild(ta); ta.select();
  try{ document.execCommand('copy'); done(); }catch(e){}
  ta.remove();
}

/* ── Bag ──────────────────────────────────────────────────────────────────── */
/* Not addToCart(): its first line reads STATE.pdp, which is undefined until a
   PDP has been opened and otherwise holds another product's colour and size.
   Same line shape, same drawCart / toggleCart. */
function addBasket(bk){
  bk.forEach(p=>{
    const colour = p.co[0] || null, size = null, key = p.id+'|'+(colour||'')+'|';
    const line = CART.find(l=>l.key===key);
    if(line) line.q++; else CART.push({key, id:p.id, t:p.t, sw:p.sw, colour, size, price:p.pmin, q:1});
  });
  drawCart(); toggleCart(true);
}

/* ── Retention ────────────────────────────────────────────────────────────── */
function gcRecord(consent){
  const rec = {name:GC.name, relationship:GC.rel, occasion:GC.occ, date:GC.date, budget:GC.budget,
               register:GC.reg, category:GC.cat, savedAt:new Date().toISOString(), consent};
  if(GC.date){
    const d = new Date(GC.date+'T00:00:00');
    d.setFullYear(d.getFullYear()+1); d.setDate(d.getDate()-21);   // a year on, three weeks ahead
    rec.remindOn = gcISO(d);
  }
  /* Consent gates the record itself. "No note" has to mean no note — writing the
     brief anyway and only suppressing the prompt would make the screen's own
     confirmation false. Declining files the occasion key instead, so a later
     save cannot resurrect the same one. */
  if(consent) gcWrite(GC_K_NOTE, rec);
  if(!consent){ const d = gcDeclined(); const k = gcOccKey(GC); if(!d.includes(k)){ d.push(k); gcWrite(GC_K_DECL, d); } }
}

/* ── Events ───────────────────────────────────────────────────────────────── */
const gcActive = ()=>location.hash.startsWith('#/concierge');
const GC_CHIP = {gcRel:'rel', gcOcc:'occ', gcBudget:'budget', gcReg:'reg', gcCat:'cat'};
const GC_NAME_OK = /^\p{L}[\p{L}\s'.\-]{0,23}$/u;
let GC_FOCUS = null;

function gcGo(st){ GC.st = st; GC.fresh = true; GC.nameNote = false; GC.dateNote = false; GC_FOCUS = '#gch1'; gcSave(); render(); }
function gcThink(){ GC.st='thinking'; GC.fresh=true; GC.notice=null; gcSave(); render(); }

function conciergeClick(e){
  const t = e.target;
  if(gcPanelOpen() && (t.id==='scrim' || t.id==='gcx' || t.closest('#gcx'))){ gcClosePanel(); return true; }
  const copy = t.closest('[data-gc-copy]');
  if(copy){ gcCopyBrief(copy); return true; }
  if(!gcActive()) return false;
  if(t.closest('.card')) return false;                 // tiles keep app.js's data-go navigation
  const b = t.closest('button, a[data-gc-step]');
  if(!b) return false;
  const d = b.dataset;

  if(d.gcHandoff !== undefined){ gcOpenPanel(b); return true; }
  /* Answering re-renders the screen, which would otherwise drop keyboard focus
     to <body> on every chip. Focus goes back to the chip that was pressed. */
  for(const key in GC_CHIP){
    if(d[key] === undefined) continue;
    GC[GC_CHIP[key]] = d[key]; GC.fresh = true;
    GC_FOCUS = `[data-${key.replace(/[A-Z]/g, c=>'-'+c.toLowerCase())}="${d[key]}"]`;
    gcSave(); render(); return true;
  }

  if(d.gcNext==='1'){
    const n = GC.name.trim();
    if(n && !GC_NAME_OK.test(n) && !GC.namePress){   // advisory once; a second press drops the name
      GC.namePress = 1; GC.nameNote = true; GC_FOCUS = '#gcname'; gcSave(); render(); return true;
    }
    if(n && !GC_NAME_OK.test(n)) GC.name = '';
    GC.namePress = 0; gcGo('intake_2'); return true;
  }
  if(d.gcNext==='2'){
    if(GC.date && GC.date < gcToday() && !GC.dateNote){
      GC.dateNote = true; GC_FOCUS = '#gcdate'; gcSave(); render(); return true;
    }
    if(GC.date && GC.date < gcToday()) GC.date = '';
    gcGo('intake_3'); return true;
  }
  if(d.gcNext==='3'){ gcThink(); return true; }
  if(d.gcStep){
    if(d.gcClr2) gcClear(d.gcClr2);
    gcGo(d.gcStep); return true;
  }
  if(d.gcClr){ gcClear(d.gcClr); gcGo(gcOwner(d.gcClr)); return true; }
  if(d.gcRestart !== undefined){ gcReset(); GC_FOCUS='#gch1'; render(); return true; }
  if(d.gcAdd !== undefined){
    const bk = (GC.baskets[+d.gcAdd]||[]).map(gcById).filter(Boolean);
    if(!bk.length) return true;
    GC.addedK = bk.length; GC.addedT = gcTotal(bk);
    GC.st = GC.date ? 'consent' : 'added';
    gcSave(); render();                                // the page changes under the bag, then the bag slides in
    addBasket(bk);
    return true;
  }
  if(d.gcConsent){ gcRecord(d.gcConsent==='yes'); GC.st = d.gcConsent==='yes' ? 'saved' : 'declined'; gcSave(); render(); return true; }
  if(d.gcResume !== undefined){
    const n = gcNote() || {};
    Object.assign(GC, {name:n.name||'', rel:n.relationship||null, occ:n.occasion||null, date:'',
                       budget:n.budget||null, reg:n.register||null, cat:n.category||null, fresh:true});
    gcThink(); return true;
  }
  if(d.gcFresh !== undefined){ gcReset(); GC_FOCUS='#gch1'; render(); return true; }
  if(d.gcForget !== undefined){ gcDrop(GC_K_NOTE); gcReset(); GC_FOCUS='#gch1'; render(); return true; }
  return false;
}
const gcOwner = (f)=>({name:'intake_1', rel:'intake_1', occ:'intake_2', date:'intake_2'})[f] || 'intake_3';
function gcClear(f){
  ({name:()=>GC.name='', rel:()=>GC.rel=null, occ:()=>GC.occ=null, date:()=>GC.date='',
    budget:()=>GC.budget=null, register:()=>GC.reg=null, category:()=>GC.cat=null}[f]||(()=>{}))();
}

function conciergeChange(e){
  if(!gcActive()) return false;
  if(e.target.id==='gcdate'){ GC.date = e.target.value; GC.dateNote = false; gcSave(); return true; }
  if(e.target.id==='gcname'){ GC.name = e.target.value; gcSave(); return true; }
  return false;
}

/* ── Wiring ───────────────────────────────────────────────────────────────── */
if(typeof document !== 'undefined'){
  document.addEventListener('input', e=>{
    if(!gcActive()) return;
    if(e.target.id==='gcname' || e.target.id==='gcdate'){
      if(e.target.id==='gcname'){ GC.name = e.target.value; GC.namePress = 0; GC.nameNote = false; }
      else { GC.date = e.target.value; GC.dateNote = false; }
      gcSave();
      // the advisory gives way to the helper on the next keystroke, without a re-render
      const n = document.getElementById('gcfieldnote');
      if(n && n.dataset.gcAdvisory){ n.textContent = n.dataset.gcHelper; delete n.dataset.gcAdvisory; }
    }
  });
  document.addEventListener('keydown', e=>{
    if(e.key!=='Escape') return;
    if(gcPanelOpen()) gcClosePanel();
    else if(document.getElementById('cart')?.classList.contains('on')) toggleCart(false);
  });

  /* Post-render work the router has no hook for: focus, the thinking dwell, and
     the one entry point the concierge adds to the gifting PLP. */
  let gcRunToken = 0;
  function gcAfter(){
    /* The concierge has one address. A sub-path renders the page but no handler
       recognises the route, so every control on it would be inert — normalise
       rather than paint a dead screen. Replace, not assign: it is not a step the
       shopper took and should not sit in history. */
    if(location.hash.startsWith('#/concierge/')){
      location.replace(location.pathname + location.search + '#/concierge');
      return;
    }
    if(GC_FOCUS){ document.querySelector(GC_FOCUS)?.focus(); GC_FOCUS = null; }
    const note = document.getElementById('gcfieldnote');
    if(note && (GC.nameNote || GC.dateNote)) note.dataset.gcAdvisory = '1';
    if(gcActive() && GC.st==='thinking'){
      const tok = ++gcRunToken;
      setTimeout(()=>{ if(tok===gcRunToken && GC.st==='thinking') gcResolve(); }, 700);  // minimum dwell
    }
    if(location.hash==='#/c/gifting'){
      const head = document.querySelector('.plp-head');
      if(head && !head.querySelector('[data-gc-entry]'))
        head.insertAdjacentHTML('beforeend',
          '<div class="chips" style="justify-content:center;margin-top:14px">' +
          '<a class="chip" data-gc-entry href="#/concierge">Ask the gifting concierge</a></div>');
    }
  }
  /* render() is a global function declaration, so replacing the global property
     re-points app.js's own bare `render()` calls — its first paint and every
     call from here. The hashchange listener is separate on purpose: app.js
     registered `render` by reference, so that path holds the original function
     and never sees the wrapper. Registered second, so it runs after the paint. */
  const gcBaseRender = render;
  window.render = function(){ gcBaseRender(); gcAfter(); };
  window.addEventListener('hashchange', gcAfter);
}
