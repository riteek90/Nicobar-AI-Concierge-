/* Shopping concierge — the conversation surface.
 *
 * Lives in #gcpanel, which sits outside #app, so the transcript survives every
 * route change. That is the point: this is a platform-level assistant, not a
 * page you navigate to and lose by leaving.
 *
 * The division of labour, restated because it is the whole safety argument:
 *
 *   tools/intent-proxy.py   sentence -> slots           (a model, enum-constrained)
 *   concierge-search.js     slots    -> products        (deterministic, local)
 *   this file               products -> pixels          (deterministic, local)
 *
 * Nothing the model returns is ever printed. It emits slot values from a closed
 * vocabulary; every product name, price, size and sentence on screen is read
 * from products.json or written by describe().
 *
 * AND NOTHING DESCRIBES THE MACHINERY. A guest is never told which retrieval
 * path ran, that a term was spell-corrected, that the model was unreachable, or
 * what the system is doing while they wait. That is all internal reasoning, and
 * it belongs in the console and the harnesses — not in the panel. If the proxy
 * is down the concierge quietly answers from the local index; the answer is
 * shorter, and the guest is told nothing about why.
 */

const CH_K_SIZE = 'nb.ch.sizes';     // remembered sizes, by size system
const CH_K_SEEN = 'nb.ch.invited';   // the auto-invite is once per session
const CH_K_WIDE = 'nb.ch.wide';      // expanded vs drawer, remembered

/* A rail of 8 showed about five and stopped, on a result set that is often 163
   or 190 — the guest was told what they were missing and given no way to reach
   it. Twelve at a time, appended from the set already resolved. */
const CH_PAGE = 12;
const CH_DEEP = 48;                  // past this, suggest narrowing rather than scrolling

/* The wait needs a floor or nobody ever sees it. Answering locally takes single
   -digit milliseconds, so the loading state was mounted and replaced inside one
   frame — measured at zero visible polls even sampling every 5ms. The browser
   very likely never painted it. 700ms is long enough to read one phrase and
   register the pulse, short enough that the panel still feels quick; when the
   model is reachable the real call exceeds this anyway and the floor never
   applies. This is the one place the concierge is deliberately slower than it
   could be, and it buys the difference between "considered" and "jarring". */
const CH_MIN_WAIT = 700;

const chRead0 = (k,d)=>{ try{ const v=localStorage.getItem(k); return v===null?d:JSON.parse(v); }catch(e){ return d; } };

/* Expanded is the default. A 408px drawer showed two products at a time, which
   makes a 35-result answer feel like a shortlist of two and reads as a cart; at
   1080px the rail shows five and the panel reads as somewhere you shop. The
   drawer is still there for anyone who prefers it, and the choice is remembered
   — but it is now the opt-in, not the starting point. */
let CH = {open:false, busy:false, turns:[], lastItems:[], mode:null,
          // `looks` memoises the ARRAY of looks per anchor id, so a redraw does
          // not recompute them. `lookAt` is the flat registry keyed by
          // "anchorId:index", which is how a size click or an add-all finds the
          // one specific look it is inside without re-deriving it from the DOM.
          looks:{}, lookAt:{},
          // Which slots this conversation has already asked about. One question
          // per slot per conversation, or the panel becomes an interrogation.
          asked:[],
          // Where the guest was in the transcript when they left for a product
          // page, so pressing back returns them to it rather than to the top of
          // a closed panel. Null whenever they are not out on an errand.
          leftFrom:null,
          wide: chRead0(CH_K_WIDE, true)};

const chRead  = (k,d)=>{ try{ const v=localStorage.getItem(k); return v?JSON.parse(v):d; }catch(e){ return d; } };
const chWrite = (k,v)=>{ try{ localStorage.setItem(k,JSON.stringify(v)); }catch(e){} };

/* ── Size memory ────────────────────────────────────────────────────────────
   Keyed by size SYSTEM, not by product. The catalogue mixes alpha (S/M/L),
   numeric waists (26-40), combined (S-M, L-XL) and Free Size, and a shopper who
   is an M in tops is not an M in trousers. Storing "M" against a product id
   would also never transfer to the next product, which is the only thing that
   makes remembering worth doing. */
const CH_SYS = (sizes)=>{
  const s = sizes.map(String);
  if(s.some(x=>/^\d{2}$/.test(x)))        return 'waist';
  if(s.some(x=>/-/.test(x)))              return 'combined';
  if(s.some(x=>/^(XS|S|M|L|XL|\dXL)$/i.test(x))) return 'alpha';
  return 'other';
};
const chSizes = ()=>chRead(CH_K_SIZE, {});
function chRemember(sizes, chosen){
  const m = chSizes(); m[CH_SYS(sizes)] = chosen; chWrite(CH_K_SIZE, m);
}
function chRecall(sizes){
  const v = chSizes()[CH_SYS(sizes)];
  return (v && sizes.includes(v)) ? v : null;
}

/* ── Variants ───────────────────────────────────────────────────────────────
   Availability is per variant, so a size the shopper cannot buy is rendered
   struck through and disabled rather than failing at add-to-bag. */
function chVariants(p){
  const seen = new Map();
  for(const v of (p.vars||[])){
    const size = v.o2 || v.o1 || '';
    if(!size) continue;
    if(!seen.has(size) || (v.a && !seen.get(size).a)) seen.set(size, v);
  }
  return [...seen.entries()].map(([size,v])=>({size, ok:!!v.a, v}));
}

/* ── Transcript ─────────────────────────────────────────────────────────────
   A turn stores either a string or a FUNCTION that produces one. That
   distinction matters: turns holding product cards must re-render, because the
   cards show live state — whether a size is in the bag, whether it is still in
   stock. Storing the rendered HTML once meant adding something to the bag left
   every earlier card still offering to add it, since redrawing only re-inserted
   the same stale markup. Prose turns stay plain strings; anything with a
   product in it passes a closure. */
function chSay(role, view, meta){
  CH.turns.push(Object.assign({role, view}, meta||{}));
  chDraw();
}
const chHtml = (t)=>{
  try{ return typeof t.view === 'function' ? t.view(t) : t.view; }
  catch(e){ console.error('[concierge] turn failed to render', e); return ''; }
};

const chEsc = (s)=>esc(s);

/* ── Suggested questions ────────────────────────────────────────────────────
   An empty text box does not tell anyone what it can do, and a shopper who has
   to guess the syntax will type "kurta" and get a worse result than the search
   box already gives them. These are per-section so the suggestion matches the
   range being browsed, and they are written as full sentences because that is
   the input the classifier is good at — showing "blue kurta" would teach the
   keyword habit the panel exists to replace. */
const CH_PROMPTS = {
  women: ["I want to see some full length kurta in blue colour",
          "Something linen I can wear to work",
          "A dress for an evening wedding under ₹8,000",
          "Show me co-ord sets in ivory"],
  men:   ["Full sleeve linen shirts for summer",
          "A kurta for a festive evening",
          "Relaxed fit trousers in navy",
          "Something smart for work under ₹5,000"],
  home:  ["Brass serveware for a dinner table",
          "Something for a housewarming under ₹3,000",
          "Mugs and tea pots that go together",
          "Candles and votives for the living room"],
  jewellery: ["Gold earrings for everyday",
              "Something to wear with a black dress",
              "Statement danglers under ₹4,000",
              "Charms I can layer"],
  gifting: ["A housewarming gift for my sister under ₹5,000",
            "Something for a colleague, nothing too personal",
            "A wedding gift that arrives boxed",
            "A birthday gift for someone who likes to cook"],
  default: ["I want to see some full length kurta in blue colour",
            "Something for a housewarming under ₹3,000",
            "Linen shirts I can wear to work",
            "Gold earrings for everyday"]
};
const chSection = ()=>{
  const h = location.hash || '';
  if(h.startsWith('#/c/')) return h.slice(4).split('/')[0];
  if(h.startsWith('#/concierge')) return 'gifting';
  if(h.startsWith('#/p/')){                       // on a PDP, follow the product
    const p = PRODUCTS.find(x=>x.h === h.slice(4));
    const s = p && (SLOTS[String(p.id)]||{}).sec;
    return s === 'House & Home' ? 'home' : (s||'').toLowerCase();
  }
  return 'default';
};
const chPrompts = ()=>CH_PROMPTS[chSection()] || CH_PROMPTS.default;
const chPlaceholder = ()=>({
  women:'Ask for anything in womenswear…', men:'Ask for anything in menswear…',
  home:'Ask for anything for the home…',  jewellery:'Ask for any piece…',
  gifting:'Who is the gift for?'
})[chSection()] || 'What are you looking for?';

/* How many size chips per row inside a 184px tile. Four is the most that stays
   legible, so take the fewest rows that fit under that cap and then spread the
   chips evenly across them: seven sizes become 4 + 3 rather than 5 + 2, five
   become 3 + 2. The floor of three stops a two-size product from rendering two
   chips the width of half a card. */
function chSizeCols(n){
  const rows = Math.ceil(n / 4);
  return Math.max(3, Math.ceil(n / rows));
}

function chProductCard(p){
  const all = chVariants(p);
  /* A choice of one is not a choice. Most homeware carries a single "size" that
     is really a dimension — "31.6 x 15.3 x 1.8 Cm" — and rendering it as a size
     selector asked the shopper to pick the only option before a cookie tray
     could go in the bag. Where there is exactly one option it is applied
     silently and the shopper sees a live Add to bag; the selector appears only
     when there is something to decide. */
  const vs  = all.length > 1 ? all : [];
  const solo = all.length === 1 ? all[0] : null;
  const pre = chRecall(vs.filter(x=>x.ok).map(x=>x.size));
  const need = vs.length && !pre;                       // a decision is outstanding
  const dead = solo && !solo.ok;                        // single option, sold out
  const img = (typeof art === 'function') ? art(p) : '';
  const chosen = solo ? solo.size : pre;
  // Same rule as the PDP: if this exact colour+size is already in the bag, offer
  // the way back to the bag rather than a second identical add.
  const already = typeof inCart === 'function' && chosen && inCart(p, p.co[0]||'', chosen);
  return `<div class="ch-p" data-ch-card="${p.id}" data-ch-solo="${solo?chEsc(solo.size):''}">
    <a class="ch-p-im" href="#/p/${p.h}" data-ch-nav>${img}</a>
    <div class="ch-p-b">
      <a class="ch-p-t" href="#/p/${p.h}" data-ch-nav>${chEsc(p.t)}</a>
      <div class="ch-p-pr">${p.pmin===p.pmax?inr(p.pmin):inr(p.pmin)+' – '+inr(p.pmax)}</div>
      ${vs.length ? `<div class="opt ch-opt"><div class="lab">Size</div>
        <div class="opts" style="--sz-cols:${chSizeCols(vs.length)}">${vs.map(x=>
          `<button class="sz" type="button" ${x.ok?'':'disabled '}data-ch-size="${chEsc(x.size)}"
             aria-pressed="${pre===x.size}">${chEsc(x.size)}</button>`).join('')}</div></div>` : ''}
      <div class="ch-p-cta">
        ${already ? `<button class="ch-add ch-view" data-ch-view>View cart</button>`
             : `<button class="add ch-add" data-ch-bag="${p.id}" ${(need||dead)?'disabled':''}>
                  ${dead ? 'Sold out' : need ? 'Select a size' : 'Add to bag'}</button>`}
      </div>
    </div>
  </div>`;
}

/* ── Nudges ─────────────────────────────────────────────────────────────────
   Every dead end is paired with real doors. The counts are read from the
   catalogue, so a nudge can never point at an empty shelf, and each chip is a
   query the retriever is known to answer. */
/* The chat can refuse before retrieval ever runs — the scope gate deliberately
   short-circuits so a competitor query never reaches the network. Those paths
   have no result object, so they build the same rail here rather than falling
   back to chips alone. */
function chAlts(){
  try{ return (typeof curated === 'function') ? curated(STATE.sec || null, 8) : []; }
  catch(e){ return []; }
}

/* ── The question ───────────────────────────────────────────────────────────
   A shop assistant asks while they walk. So this renders ABOVE a rail that is
   already showing something: two rows of chips at most, each chip carrying its
   real count, and an explicit way to decline. Answering narrows the set
   instantly and locally — no second model call, no second wait — because a chip
   is a slot value, and slot values are what the retriever eats.

   The escape hatch is not decoration. A question the guest cannot refuse is a
   form, and this panel is not a form. */
function chAsks(asks, turn){
  if(!asks || !asks.length) return '';
  const i = turn ? turn.i : '';
  const row = (a) => `<div class="ch-chips">${a.options.map(o =>
    `<button type="button" class="ch-chip" data-ch-refine="${i}"
       data-ch-slot="${chEsc(a.slot)}" data-ch-val="${chEsc(JSON.stringify(o.value))}">
       ${chEsc(o.label)} <small>${o.count}</small></button>`).join('')}</div>`;
  return `<div class="ch-ask">
    ${asks.map(a => `<div class="ch-ask-q">${chEsc(a.question)}</div>${row(a)}`).join('')}
    <button type="button" class="ch-ask-no" data-ch-skip="${i}">or just show me everything</button>
  </div>`;
}

/* Answering a chip. Everything happens locally: merge the value into the slot
   dict the last answer was resolved from, re-resolve, and append the result as a
   new turn. The earlier turn stays in the transcript — the guest can see what
   they narrowed from, and go back to it. */
function chRefine(turn, slot, value){
  if(!turn || !turn.res) return;
  if(CH.asked.indexOf(slot) < 0) CH.asked.push(slot);
  // refine(), not resolve(): a soft slot the guest answered on purpose has to
  // filter, or the chip that said "Work 71" hands back all 190 reordered.
  const res = refine(turn.res.want || {}, slot, value, CH_PAGE);
  // Say back what they picked, the way a person would repeat an order.
  const label = chAskLabel(slot, value);
  chSay('user', chEsc(label));
  chSay('assistant', (t) => chResults(res, res.want, t),
        {text: label, res, shown: CH_PAGE, i: CH.turns.length});
  CH.lastItems = res.items;
}

/* The chip's own words, reused for the echo so the transcript reads as a
   conversation rather than as a log of parameters. */
function chAskLabel(slot, value){
  if(slot === 'price') return value && value.max ? `Under ${inr(value.max)}` : 'Any budget';
  try{ return ASK[slot].label(value); }catch(e){ return String(value); }
}

function chNudge(lead, res){
  // chSection() already speaks the clone's section keys; pass them straight
  // through so Gifting counts gifting, not the whole catalogue.
  const key = chSection();
  const sec = ['women','men','gifting','home','jewellery'].includes(key) ? key : null;
  const label = sec ? sec[0].toUpperCase()+sec.slice(1) : '';
  const opts = (typeof nudges === 'function') ? nudges(sec, 5) : [];
  const alts = (res && res.alternatives) || [];
  if(!opts.length && !alts.length) return `<p>${lead}</p>`;
  return `<p>${lead}</p>
    <div class="ch-nudge">
      <div class="ch-nudge-h">What we do have${sec?` in ${chEsc(label)}`:''}</div>
      ${opts.length ? `<div class="ch-chips">${opts.map(o=>
        `<button type="button" class="ch-chip" data-ch-ask="Show me ${chEsc(o.cls.toLowerCase())}">
           ${chEsc(o.cls)} <small>${o.count}</small></button>`).join('')}</div>` : ''}
      ${alts.length ? `<div class="ch-list">${alts.map(chProductCard).join('')}</div>` : ''}
    </div>`;
}

/* VOICE. Nicobar calls the people who shop with it "guests", never "customers",
   and its transactional copy is warm and lightly playful — "Hurray! You get free
   shipping with this order", "You're Back — Love That!", "It's a pleasure to
   meet you!" — while product language stays restrained. Every line below is
   written to that register: friendly, unfussy, never salesy, never apologetic
   twice. Verified against live on-site copy, 2 Aug 2026. */
/* One line per kind of no. They used to share one, and a guest who typed "are
   you a bot" was told "other brands aren't mine to speak for" — an answer to a
   question they had not asked, which reads as not having been listened to.
   Every line stays inside the rule that the concierge never describes its own
   machinery: "I'm the shop's own assistant" is a fact about the shop, not a
   disclosure about the software. */
const CH_REFUSAL = {
  'not-a-question': `I didn't quite follow that one. Tell me what you're after in
     your own words and I'll find it.`,
  'too-long': `That's a lot to take in at once — give me the short version and I'll
     find it.`,
  'retailer': `I only know Nicobar's own range — clothing, jewellery and things for
     the home. Other brands aren't mine to speak for.`,
  'general': `That one's outside what I know. I can help with anything in Nicobar's
     range though — clothing, jewellery, things for the home.`,
  'redirect': `Let's stay with the shopping — that's the part I'm good at. What are
     you looking for?`,
  'about-me': `I'm Nicobar's own shopping assistant, and the range is what I know.
     Tell me what you're after and I'll find it.`
};
const chRefusal = (kind) => CH_REFUSAL[kind] || CH_REFUSAL.retailer;

function chResults(res, want, turn){
  // A question about the shop, answered from the shop's own published facts.
  if(res.service){
    return `<p>${chEsc(res.service)}</p>
      <p class="ch-hint">Anything else I can look up, or shall we find you something?</p>`;
  }
  // "Surprise me" — a request to be shown something, not a query to run.
  if(res.vague && res.items.length){
    return `<p>${res.greeted ? 'Hello — good to see you. ' : 'Happily. '}Here's a little
      of what we have out just now; tell me a colour, an occasion or a budget and
      I'll narrow it.</p>
      <div class="ch-list">${res.items.map(chProductCard).join('')}</div>`;
  }
  // Out of scope, or nothing the guest said exists in the catalogue. Both are
  // answers, and both get a door rather than a shrug.
  if(res.offTopic) return chNudge(chRefusal(res.kind), res);
  if(res.ungrounded){
    // The old copy here narrated the spell-corrector — "I nearly went looking
    // for 'teal' instead of 'tell'". Honest, and not something a guest should
    // ever have to read. Ask plainly instead — and where there is a real
    // question to put, put it, rather than asking them to rephrase and hope.
    return `<p>I'm not sure I caught that one.</p>`
      + (res.asks && res.asks.length ? chAsks(res.asks, turn) : '')
      + chNudge(res.asks && res.asks.length
          ? `Or tell me in your own words — a colour, a piece, an occasion.`
          : `Say it another way and I'll take another look — a colour, a piece,
             an occasion.`, res);
  }
  if(!res.items.length){
    return chNudge(`${chEsc(describe(res, want))} Try another colour or a wider
      budget — or tell me the occasion and I'll work from that.`, res);
  }
  /* Paging is per turn, not global: an earlier answer keeps whatever depth the
     guest scrolled it to even after they ask something else. `shown` lives on
     the turn object, and the view is handed that turn so it can read it. */
  const shown = Math.min(turn && turn.shown || CH_PAGE, res.items.length);
  const left  = res.items.length - shown;
  const total = res.total || res.items.length;

  const more = left > 0
    ? (shown >= CH_DEEP
        // Past a few pages, scrolling is the wrong tool — offer to narrow instead.
        ? `<div class="ch-more"><button type="button" data-ch-more="${turn ? turn.i : ''}">
             Show ${Math.min(left, CH_PAGE)} more</button>
             <span>still ${left} to go — narrowing by colour or budget may be quicker</span></div>`
        : `<div class="ch-more"><button type="button" data-ch-more="${turn ? turn.i : ''}">
             Show ${Math.min(left, CH_PAGE)} more</button>
             <span>${shown} of ${total}</span></div>`)
    : (total > CH_PAGE ? `<p class="ch-more"><span>all ${total} shown</span></p>` : '');

  /* The summary says what was found; this says why it is worth a look, half in
     the catalogue's arithmetic and half in Nicobar's own words. It describes the
     whole result set rather than the current page, which is why paging does not
     change it — same set, same reason. Absent when there is nothing true to say. */
  const why = whyRail(res, want, shown);

  /* And the pieces the range puts with the lead result. Anchored on items[0]
     rather than on the whole set, because a look is a specific proposal about
     one garment — "these trousers, with that shirt" — not a summary. Up to two
     ways to wear it, where the catalogue supports a second that is genuinely
     different rather than the same look with other buttons. */
  /* Memoised on the anchor: every turn's view re-runs on every redraw, and a
     size click late in a long conversation would otherwise rebuild the looks per
     turn, each one several passes over all 1,397 products. */
  const key = String(res.items[0].id);
  const looks = CH.looks[key] !== undefined ? CH.looks[key]
              : (CH.looks[key] = chLooksFor(res, res.items[0]));

  /* The question sits between the summary and the rail: close enough to the
     count that "163 kurtas" and "who am I looking for?" read as one thought. */
  const asks = chGaps(res, want, turn);

  return `<p>${chEsc(describe(res, want))}</p>
    ${why ? `<p class="gc-note ch-why">${chEsc(why)}</p>` : ''}
    ${chAsks(asks, turn)}
    <div class="ch-list">${res.items.slice(0, shown).map(chProductCard).join('')}</div>${more}
    ${looks.map((l, i) => chLook(l, i)).join('')}`;
}

/* Whether this turn asks anything, and what. Computed once and stored on the
   turn: the view re-runs on every redraw, and a question that recomputed each
   time would change under the guest's hand as they narrowed — and would ask
   again about a slot they had just answered elsewhere in the transcript. */
function chGaps(res, want, turn){
  if(!turn) return gaps(res, want, CH.asked);
  if(turn.asks === undefined) turn.asks = gaps(res, want, CH.asked);
  return turn.skipped ? [] : turn.asks;
}

/* A look is a proposal about wearing something, so it is offered where that is
   what the guest is doing. A gift is one object that arrives boxed — bundling
   two more onto it is not cross-sell, it is a shopper leaving with three
   presents for one occasion. That is what produced "THE WHOLE LOOK" under an
   anniversary-gift query, priced at ₹4,400 in serving bowls. */
function chLooksFor(res, anchor){
  if(res.gift || (res.want && res.want.intent === 'gift')) return [];
  return looksFor(anchor, 2) || [];
}

/* Cross-sell. The label is "Wears well with" and not "Customers also bought"
   because there is no order history in this dataset — the affinity is a
   designed heuristic over class, colour and price band, and naming it after
   behaviour would be inventing a signal that does not exist. */
function chPairs(anchor){
  const pr = pairsWith(anchor, 3);
  if(!pr.length) return '';
  const home = (SLOTS[String(anchor.id)]||{}).sec === 'House & Home';
  return `<div class="ch-pair">
    <div class="ch-pair-h">${home?'Sits well with':'Wears well with'}</div>
    <div class="ch-list">${pr.map(chProductCard).join('')}</div></div>`;
}

/* ── The look ───────────────────────────────────────────────────────────────
   Cross-sell used to render only when a query returned exactly one product,
   which is almost never, so the pairing engine was in the build and invisible.
   It now sits under every apparel rail, anchored on the top result: the piece
   the guest is most likely looking at, plus what the range puts with it, priced
   as one thing. That is the moment a shop assistant reaches for the trousers. */

/* Which pieces in a look still need a decision before the whole thing can go in
   the bag. Homeware with one dimension "size" is applied silently, exactly as
   on a single card. */
function chLookNeeds(look){
  return look.items.filter(p => {
    const vs = chVariants(p);
    return vs.length > 1 && !chRecall(vs.filter(x => x.ok).map(x => x.size));
  });
}

/* "The whole look" is right for a shirt and wrong for a serving bowl, and the
   heading was hardcoded — which is how three pieces of tableware came to be
   offered as an outfit. Both halves of the label follow the department, and the
   verb follows it too: clothes are worn, tables are set. */
const CH_LOOK_WORDS = {
  apparel:   {head: 'The whole look',   verb: 'Add', cta: 'to bag'},
  jewellery: {head: 'Wear it together', verb: 'Add', cta: 'to bag'},
  home:      {head: 'Sets the table',   verb: 'Add', cta: 'to bag'},
  unclassed: {head: 'These go together', verb: 'Add', cta: 'to bag'}
};
const chLookWords = (look) => CH_LOOK_WORDS[deptOf(look.anchor)] || CH_LOOK_WORDS.unclassed;

function chLookCta(look){
  const need = chLookNeeds(look);
  const n = look.items.length;
  const word = n === 3 ? 'all three' : n === 2 ? 'both' : 'it';
  const w = chLookWords(look);
  if(!need.length) return {label: `${w.verb} ${word} ${w.cta} — ${inr(look.total)}`, off: ''};
  // Name the piece that is holding things up, the way a person would.
  const cls = (SLOTS[String(need[0].id)] || {}).cls;
  const what = cls ? plural(cls) : need[0].t.split(' - ')[0];
  return {label: need.length > 1 ? `Pick your sizes above`
                                 : `Pick a size for the ${what}`, off: 'disabled'};
}

/* `i` is which look this is. The first carries the department heading; every
   later one carries the phrase that says how it differs, which looksFor()
   derived from the data rather than picked from a list of pleasantries. Keyed by
   anchor id AND index, because two looks share an anchor and a size click has to
   find the right one. */
function chLook(look, i){
  if(!look) return '';
  const cta = chLookCta(look);
  const key = `${look.anchor.id}:${i || 0}`;
  CH.lookAt[key] = look;
  return `<div class="ch-basket ch-look${i ? ' ch-look-alt' : ''}" data-ch-look="${key}">
    <div class="ch-basket-h">${chEsc(i ? look.head : chLookWords(look).head)}
      <span>${inr(look.total)}</span></div>
    ${look.why ? `<p class="gc-note ch-why">${chEsc(look.why)}</p>` : ''}
    <div class="ch-list">${look.items.map(chProductCard).join('')}</div>
    <button class="add ch-addall" type="button" data-ch-addall="${key}"
      ${cta.off}>${chEsc(cta.label)}</button>
  </div>`;
}

/* A size click inside a look changes whether the whole set can be added, but
   re-rendering the transcript to say so would throw away the rail's scroll
   position. Patch the one button instead. */
function chLookSync(el){
  const look = CH.lookAt[el.getAttribute('data-ch-look')];
  if(!look) return;
  const btn = el.querySelector('[data-ch-addall]');
  if(!btn) return;
  // Read the live selection rather than the remembered one — the guest may have
  // just overridden it on this card.
  const chosen = {};
  el.querySelectorAll('[data-ch-card]').forEach(card => {
    const sel = card.querySelector('[data-ch-size][aria-pressed=true]');
    chosen[card.dataset.chCard] = sel ? sel.getAttribute('data-ch-size')
                                      : (card.dataset.chSolo || null);
  });
  const need = look.items.filter(p => chVariants(p).length > 1 && !chosen[p.id]);
  const n = look.items.length;
  const word = n === 3 ? 'all three' : n === 2 ? 'both' : 'it';
  const w = chLookWords(look);
  if(!need.length){
    btn.disabled = false;
    btn.textContent = `${w.verb} ${word} ${w.cta} — ${inr(look.total)}`;
  }else{
    const cls = (SLOTS[String(need[0].id)] || {}).cls;
    btn.disabled = true;
    btn.textContent = need.length > 1 ? 'Pick your sizes above'
      : `Pick a size for the ${cls ? plural(cls) : need[0].t.split(' - ')[0]}`;
  }
}

function chBaskets(sets){
  if(!sets.length) return `<p>I couldn't quite put a set together from that. Tell me the occasion or a
    budget and I'll have another go.</p>`;
  return sets.map((s,i)=>`<div class="ch-basket">
      <div class="ch-basket-h">${i===0?'Closest to your brief':'Also worth considering'}
        <span>${inr(s.total)}</span></div>
      ${s.why?`<p class="gc-note">${chEsc(s.why)}</p>`:''}
      <div class="ch-list">${s.items.map(chProductCard).join('')}</div>
    </div>`).join('');
}

/* ── Waiting ────────────────────────────────────────────────────────────────
   A single frozen "Looking…" reads as a hang, and the honest alternative — a
   progress log of what the system is doing — is exactly the internal narration
   a guest should never see. So the wait is furnished instead: short phrases in
   the brand's own register, describing the shop rather than the software, and
   chosen to match what was actually asked for. They rotate on a timer that has
   nothing to do with real progress, which is the point — this is a curtain, not
   a status bar. */
const CH_WAIT = {
  gift:   ['Thinking about who it\'s for…', 'Putting a few sets together…',
           'Looking for something that arrives well…'],
  home:   ['Looking through the catalogue…', 'Walking the shelves…',
           'Finding pieces that sit together…'],
  jewellery: ['Looking through the catalogue…', 'Opening the jewellery drawer…',
              'Finding the best fit…'],
  default:['Looking through the catalogue…', 'Finding the best fit…',
           'Pulling a few pieces…', 'Checking what\'s in stock…']
};

let chWaitTimer = null;
function chWaitPhrases(q){
  const s = String(q||'').toLowerCase();
  if(/gift|present|for my|shaadi|tohfa/.test(s)) return CH_WAIT.gift;
  const sec = chSection();
  return CH_WAIT[sec] || CH_WAIT.default;
}
function chWaitStart(q){
  const list = chWaitPhrases(q);
  let i = 0;
  const paint = ()=>{
    const el = document.querySelector('.ch-think span');
    if(el) el.textContent = list[i % list.length];
  };
  paint();
  clearInterval(chWaitTimer);
  // Slow enough to read, quick enough that it never looks stuck.
  chWaitTimer = setInterval(()=>{ i++; paint(); }, 1400);
}
function chWaitStop(){ clearInterval(chWaitTimer); chWaitTimer = null; }

/* ── The turn ───────────────────────────────────────────────────────────────*/
async function chAsk(q){
  q = String(q||'').trim();
  if(!q || CH.busy) return;
  CH.busy = true;
  chSay('user', chEsc(q));
  chSay('assistant', `<p class="ch-think"><i></i><span>Looking through the catalogue…</span></p>`,
        {pending:true});
  chWaitStart(q);
  // Whatever happens below, the panel has to come back. An exception that
  // leaves CH.busy true wedges the composer permanently and the shopper's only
  // recourse is a reload — so the flag is cleared in a finally, and an
  // unexpected failure says so rather than sitting on "Looking…" forever.
  const t0 = performance.now();
  try{
    await chTurn(q, t0);
  }catch(e){
    if(CH.turns.length && CH.turns[CH.turns.length-1].pending) CH.turns.pop();
    chSay('assistant', `<p>Something went wrong at my end — do try that again, or
      use search up in the header.</p>`);
    console.error('[concierge]', e);
  }finally{
    chWaitStop();
    CH.busy = false;
  }
}

/* Hold the loading state until the floor has elapsed. Called immediately before
   every path that replaces the pending turn, so all of them are covered — a new
   branch that forgets it simply flashes, which is visible in testing. */
const chFloor = (t0)=>{
  const left = CH_MIN_WAIT - (performance.now() - t0);
  return left > 0 ? new Promise(r=>setTimeout(r, left)) : Promise.resolve();
};

async function chTurn(q, t0){
  /* Scope is checked locally FIRST, before the network. The model's schema also
     has an out_of_scope value, but the model is unreachable without an API key
     and the fallback used to answer anything — which is how "tell me about H&M"
     came back as eight teal products. A gate that only works when the good path
     is available is not a gate. */
  const scope = scopeOf(q);
  if(!scope.ok){
    await chFloor(t0);
    CH.turns.pop();
    const alt = {alternatives: chAlts()};
    chSay('assistant', ()=>chNudge(chRefusal(scope.kind), alt), {text:q});
    return;
  }

  /* Classification spends the guest's own subscription allowance, so a paste of
     a whole page is answered from the local index instead of bought. This is not
     a refusal — see guardOf. */
  let slots = null, degraded = !guardOf(q).ask;
  if(!degraded){
    try{
      const r = await fetch('api/intent', {
        method:'POST', headers:{'Content-Type':'application/json'},
        body: JSON.stringify({
          q,
          history: CH.turns.filter(t=>t.text).slice(-6).map(t=>({role:t.role, text:t.text})),
          /* chSection(), not STATE.sec. They differ exactly where it matters:
             on a product page chSection() follows the PRODUCT's own section,
             which is what the guest is actually looking at, while STATE.sec
             holds whichever listing page they came through. */
          context: {section: chSection() === 'default' ? null : chSection()}
        })
      });
      const j = await r.json();
      if(r.ok && j.slots) slots = j.slots; else degraded = true;
    }catch(e){ degraded = true; }
  }

  await chFloor(t0);
  CH.turns.pop();                                     // drop the "Looking…" turn

  if(degraded){
    /* No engine reachable — no subscription, no key, no network, budget spent.
       The local path answers what it can from catalogue vocabulary and asks a
       question about the rest; what it no longer does is run spell-corrected
       text search over words it does not understand and present the result as
       an answer. "Anniversary gift for my husband?" came back as eight homeware
       sets that way. The guest is still told nothing about which path ran. */
    const res = resolveKeyword(q, 8);
    chSay('assistant', (t)=>chResults(res, res.want || {}, t),
          {text:q, res, shown:CH_PAGE, i:CH.turns.length});
    CH.lastItems = res.items;
    return;
  }

  if(slots.intent === 'out_of_scope'){
    const alt = {alternatives: chAlts()};
    chSay('assistant', ()=>chNudge(`I only know Nicobar's own range — clothing,
      jewellery and things for the home — along with sizes, stock and where to find
      us. Other brands aren't mine to speak for.`, alt), {text:q});
    return;
  }

  if(slots.intent === 'gift'){
    const sets = gcBasketsFor(slots, 3);
    const who = slots.recipient ? ` for ${chEsc(slots.recipient)}` : '';
    chSay('assistant', ()=>`<p>Here's what I'd put together${who}.</p>` + chBaskets(sets), {text:q});
    CH.lastItems = sets.flatMap(s=>s.items);
    return;
  }

  if(slots.intent === 'pair' && CH.lastItems.length){
    chSay('assistant', ()=>chPairs(CH.lastItems[0]) ||
      `<p>Nothing in the range pairs quite as well with that one.</p>`, {text:q});
    return;
  }

  /* "make it linen" arrives as intent:refine carrying the earlier slots already
     merged — the classifier holds the conversation, so the merge happens there.
     A slot the guest has now spoken to is one the panel must stop asking about. */
  if(slots.intent === 'refine')
    for(const k of Object.keys(slots))
      if(slots[k] != null && CH.asked.indexOf(k) < 0) CH.asked.push(k);

  const res = resolve(slots, 8);
  // chResults renders the question and the looks itself, on every result set
  // rather than only on the single-result case chPairs used to wait for.
  chSay('assistant', (t)=>chResults(res, res.want, t),
    {text:q, res, shown:CH_PAGE, i:CH.turns.length});
  CH.lastItems = res.items;
}

/* ── Render ─────────────────────────────────────────────────────────────────
   `keepScroll` holds the guest's place instead of jumping to the newest turn.
   The default used to be unconditional — every redraw ended at the bottom — so
   selecting a size on a card twenty turns back threw the guest to the end of the
   conversation. Pinning to the bottom is right when something was APPENDED and
   wrong every other time, which is most times: a size click, a chip declined, a
   page widened, a return from a product page. */
function chDraw(keepScroll){
  const panel = document.getElementById('gcpanel');
  if(!panel) return;
  if(!panel.dataset.ready){
    panel.innerHTML = `<div class="ch-h">
        <span class="caps">Shopping concierge</span>
        <div class="ch-h-a">
          <button id="chwide" type="button" aria-label="Expand the concierge">Expand</button>
          <button id="chx" type="button">Close</button>
        </div></div>
      <div class="ch-b" id="chbody"></div>
      <form class="ch-f" id="chform">
        <input id="chq" type="text" autocomplete="off" aria-label="Ask Nicobar">
        <button type="submit" aria-label="Send">Ask Nicobar</button>
      </form>`;
    /* One listener on the panel, not one per rail per draw. ResizeObserver
       delivery rides the frame loop, which a background tab does not run, so a
       rail that stopped overflowing could keep its fade until something else
       nudged it; transitionend is a plain event and fires either way. */
    panel.addEventListener('transitionend', (e)=>{
      if(e.target !== panel) return;
      panel.querySelectorAll('.ch-list').forEach(chMark);
    });
    panel.dataset.ready = '1';
  }

  const box = document.getElementById('chq');
  // Skip only when there is text to disturb. Keying off focus instead meant the
  // placeholder froze at whatever section was open when the box was first
  // focused — which chOpen does immediately, so it never updated at all.
  if(box && !box.value) box.placeholder = chPlaceholder();
  const wide = document.getElementById('chwide');
  if(wide) wide.textContent = CH.wide ? 'Collapse' : 'Expand';

  /* Suggestions ride under the transcript rather than only in the empty state:
     they are how the shopper learns what a good question looks like, and that
     is worth as much on turn three as on turn one. */
  const chips = `<div class="ch-chips">${chPrompts().map(q=>
      `<button type="button" class="ch-chip" data-ch-ask="${chEsc(q)}">${chEsc(q)}</button>`).join('')}</div>`;

  const body = document.getElementById('chbody');
  const was = body.scrollTop;
  /* Every rail is torn down and rebuilt below, which drops its scrollLeft back
     to 0 — so a size pick made after scrolling three cards in used to snap the
     whole row back to the start, on top of whatever the vertical jump was
     already doing. Turn order only ever grows at the tail, so index is a
     stable enough key to put each rail back where the guest left it. */
  const railScroll = Array.from(body.querySelectorAll('.ch-list')).map(r => r.scrollLeft);
  body.innerHTML = (CH.turns.length ? CH.turns.map(t =>
      `<div class="ch-t ch-${t.role}">${chHtml(t)}</div>`).join('')
    : `<div class="ch-t ch-assistant"><p>It's a pleasure to meet you. Tell me what
        you're after in your own words — a colour, an occasion, a person to buy for.</p>
        <p class="ch-hint">I know all ${PRODUCTS.length.toLocaleString('en-IN')} pieces
        we make, and nothing beyond them.</p></div>`)
    + (CH.busy ? '' : chips);
  body.querySelectorAll('.ch-list').forEach((r, i) => { if(railScroll[i]) r.scrollLeft = railScroll[i]; });
  chRails(body);
  /* An appended turn used to pin to scrollHeight — the very bottom of
     everything, cards and "show more" and all. On a turn taller than the
     panel that buries the one line the guest actually asked for (the summary,
     the why-note) below the fold, and reads as being flung somewhere
     unrelated to what was just asked. Land on the TOP of the new turn instead
     — same instinct as a messaging app scrolling a new message into view,
     not to the end of the scrollback. */
  const turns = body.querySelectorAll('.ch-t');
  const last = turns[turns.length - 1];
  const max = body.scrollHeight - body.clientHeight;
  body.scrollTop = keepScroll === true ? was
    : typeof keepScroll === 'number' ? keepScroll
    : last ? Math.max(0, Math.min(body.scrollTop + (last.getBoundingClientRect().top - body.getBoundingClientRect().top), max))
    : max;
}

/* The trailing mask is a scroll affordance, so it has to know the scroll state.
   Every rail is re-created on each draw, so the listener is attached fresh here
   rather than delegated — there is nothing stable to delegate to. */
const chMark = (rail)=>{
  const over = rail.scrollWidth - rail.clientWidth;
  rail.classList.toggle('ch-can-scroll', over > 4);
  rail.classList.toggle('ch-at-end', rail.scrollLeft >= over - 4);
};

function chRails(body){
  body.querySelectorAll('.ch-list').forEach(rail=>{
    const mark = ()=>chMark(rail);
    rail.addEventListener('scroll', mark, {passive:true});
    /* Expanding the panel is a width transition, so a measurement taken now
       reads the drawer's 408px, not the 1080px it is on its way to. Observe the
       rail instead of measuring once and the state settles by itself — this
       also covers a plain window resize. */
    if(typeof ResizeObserver === 'function') new ResizeObserver(mark).observe(rail);
    mark();
  });
}

function chOpen(on, seed){
  CH.open = on;
  document.getElementById('gcpanel')?.classList.toggle('wide', !!CH.wide);
  document.getElementById('gcpanel')?.classList.toggle('on', on);
  document.getElementById('scrim')?.classList.toggle('on', on);
  if(on){ chDraw(); setTimeout(()=>document.getElementById('chq')?.focus(), 80);
          if(seed) chAsk(seed); }
}

/* ── Wiring ─────────────────────────────────────────────────────────────────*/
if(typeof document !== 'undefined'){
  document.addEventListener('click', (e)=>{
    const t = e.target.closest('[data-ch-open],[data-ch-size],[data-ch-bag],[data-ch-view],[data-ch-ask],[data-ch-more],[data-ch-addall],[data-ch-refine],[data-ch-skip],#chx,#chwide,[data-ch-nav],#chdismiss');

    if(!t) return;

    if(t.id === 'chx'){ chOpen(false); return; }
    if(t.id === 'chwide'){
      CH.wide = !CH.wide;
      chWrite(CH_K_WIDE, CH.wide);
      const panel = document.getElementById('gcpanel');
      panel?.classList.toggle('wide', CH.wide);
      // Widening reflows the transcript, so the old offset is only approximate —
      // but approximate beats being thrown to the newest turn mid-read.
      chDraw(true);
      /* chDraw measured the rails mid-transition, so they are marked against the
         width the panel is leaving, not the one it is arriving at. transitionend
         corrects it — but transitions and ResizeObserver both ride the frame
         loop, which a backgrounded tab does not run, so a timer is the one
         mechanism that always arrives. */
      setTimeout(()=>panel?.querySelectorAll('.ch-list').forEach(chMark), 320);
      return;
    }
    if(t.hasAttribute('data-ch-ask')){ chAsk(t.getAttribute('data-ch-ask')); return; }

    /* Answering the question. Local, instant, free — no model call, because a
       chip already IS a slot value and the retriever takes slot values. */
    if(t.hasAttribute('data-ch-refine')){
      const turn = CH.turns[Number(t.getAttribute('data-ch-refine'))];
      let val = null;
      try{ val = JSON.parse(t.getAttribute('data-ch-val')); }catch(err){ return; }
      chRefine(turn, t.getAttribute('data-ch-slot'), val);
      return;
    }
    /* Declining it. The question does not come back for this turn, and the slot
       is not asked about again in this conversation — a guest who has said "just
       show me" once should not be asked the same thing two answers later. */
    if(t.hasAttribute('data-ch-skip')){
      const turn = CH.turns[Number(t.getAttribute('data-ch-skip'))];
      if(turn){
        turn.skipped = true;
        for(const a of (turn.asks || [])) if(CH.asked.indexOf(a.slot) < 0) CH.asked.push(a.slot);
        chDraw(true);
      }
      return;
    }
    if(t.hasAttribute('data-ch-more')){
      const turn = CH.turns[Number(t.getAttribute('data-ch-more'))];
      if(turn){ turn.shown = (turn.shown || CH_PAGE) + CH_PAGE; chDraw(true); }
      return;
    }
    if(t.hasAttribute('data-ch-view')){ chOpen(false); toggleCart(true); return; }
    if(t.id === 'chdismiss'){ document.getElementById('chinvite')?.remove();
                              chWrite(CH_K_SEEN, 1); return; }
    if(t.hasAttribute('data-ch-open')){
      e.preventDefault();
      document.getElementById('chinvite')?.remove(); chWrite(CH_K_SEEN, 1);
      chOpen(true, t.getAttribute('data-ch-open') || null); return;
    }
    /* Off to a product page. Remember where in the conversation they were, so
       the browser's back button returns them to that spot rather than to a shut
       panel — see chReturn(). */
    if(t.hasAttribute('data-ch-nav')){
      const body = document.getElementById('chbody');
      CH.leftFrom = {hash: location.hash, scroll: body ? body.scrollTop : 0};
      chOpen(false);
      return;                                                   // let the href run
    }

    /* The whole look, in one go. Sizes come from what is selected on screen —
       which for most pieces the size memory has already filled in — and the
       drawer is drawn and opened once at the end rather than once per piece. */
    if(t.hasAttribute('data-ch-addall')){
      const look = CH.lookAt[t.getAttribute('data-ch-addall')];
      const box = t.closest('[data-ch-look]');
      if(!look || !box) return;
      let added = 0;
      for(const p of look.items){
        const el  = box.querySelector(`[data-ch-card="${p.id}"]`);
        const sel = el && el.querySelector('[data-ch-size][aria-pressed=true]');
        const size = sel ? sel.getAttribute('data-ch-size') : (el && el.dataset.chSolo) || null;
        const vs = chVariants(p);
        if(vs.length > 1 && !sel) continue;            // the button guards this, belt and braces
        if(sel) chRemember(vs.filter(x=>x.ok).map(x=>x.size), size);
        STATE.pdp = {colour: p.co[0] || '', size};
        addToCart(p, true);
        added++;
      }
      if(added){ drawCart(); chOpen(false); toggleCart(true); chDraw(true); }
      return;
    }

    const card = t.closest('[data-ch-card]');
    if(!card) return;
    const p = PRODUCTS.find(x=>String(x.id) === card.dataset.chCard);
    if(!p) return;

    if(t.hasAttribute('data-ch-size')){
      card.querySelectorAll('[data-ch-size]').forEach(b=>b.setAttribute('aria-pressed','false'));
      t.setAttribute('aria-pressed','true');
      /* Both of these can legitimately be absent: the rail card dropped "Buy
         now" when it became a tile, and the add button is replaced by "View
         cart" once the piece is already in the bag. Reaching for them
         unguarded threw on every size click. */
      const add = card.querySelector('[data-ch-bag]');
      if(add){ add.disabled = false; add.textContent = 'Add to bag'; }
      const buy = card.querySelector('[data-ch-buy]');
      if(buy){ buy.disabled = false; }
      // Inside a look, this size was also the thing holding up "Add all three".
      const look = card.closest('[data-ch-look]');
      if(look) chLookSync(look);
      return;
    }

    if(t.hasAttribute('data-ch-bag') || t.hasAttribute('data-ch-buy')){
      const sel = card.querySelector('[data-ch-size][aria-pressed=true]');
      // Fall back to the single silent option for products that were not given
      // a selector, so a cookie tray still reaches the bag with its dimension.
      const size = sel ? sel.getAttribute('data-ch-size') : (card.dataset.chSolo || null);
      const vs = chVariants(p);
      if(vs.length > 1 && !sel) return;
      // Only a real choice is worth remembering. Recording the sole option would
      // teach the size memory that this shopper is a "31.6 x 15.3 x 1.8 Cm".
      if(sel) chRemember(vs.filter(x=>x.ok).map(x=>x.size), size);
      // One cart and one code path. addToCart reads STATE.pdp for the chosen
      // options, so set it rather than pushing a second, subtly different line
      // shape into CART from here.
      STATE.pdp = {colour: p.co[0] || '', size};
      addToCart(p);
      toggleCart(false);
      // Re-render so the card flips to View cart — the same state the PDP shows
      // once a line is in the bag. Holding the scroll matters most here: adding
      // from a card twenty turns back used to fling the guest to the end.
      chDraw(true);
    }
  });

  document.addEventListener('submit', (e)=>{
    if(e.target.id !== 'chform') return;
    e.preventDefault();
    const box = document.getElementById('chq');
    const q = box.value; box.value = '';
    chAsk(q);
  });

  document.addEventListener('keydown', (e)=>{
    if(e.key === 'Escape' && CH.open) chOpen(false);
  });

  /* The launcher, and a one-per-session invite. Dismissed once, it stays
     dismissed — an assistant that re-asks every page view is a pop-up. */
  window.addEventListener('DOMContentLoaded', ()=>{
    document.body.insertAdjacentHTML('beforeend',
      /* "Ask" on its own asked what — the search box, a person, the page? Naming
         the brand answers it in two words and reads as an invitation rather than
         a control. It also stays inside Nicobar's own vocabulary rather than
         inventing another sub-brand for the assistant to be called. */
      `<button id="chlaunch" data-ch-open type="button" aria-label="Ask Nicobar — the shopping concierge">
         <span>Ask Nicobar</span></button>`);
    if(!chRead(CH_K_SEEN, 0)){
      setTimeout(()=>{
        if(CH.open || chRead(CH_K_SEEN, 0)) return;
        document.body.insertAdjacentHTML('beforeend',
          `<div id="chinvite" role="status">
             <p>Looking for something in particular? Tell me in your own words —
                I know the whole range.</p>
             <div><button data-ch-open type="button">Ask Nicobar</button>
                  <button id="chdismiss" type="button">No thanks</button></div>
           </div>`);
      }, 2600);
    }
  });
}

/* #/concierge is the wizard's old address. app.js still links to it and a
   bookmark may exist, so it opens the chat with gifting primed instead of
   404ing or rendering a form that no longer exists. */
if(typeof window !== 'undefined'){
  const chRoute = ()=>{
    if(location.hash.startsWith('#/concierge')){
      history.replaceState(null, '', location.pathname + location.search + '#/c/gifting');
      if(typeof render === 'function') render();
      chOpen(true);
      if(!CH.turns.length)
        chSay('assistant', `<p>Gifting — tell me who it's for and roughly what you'd like
          to spend, and I'll put a few sets together. "Something for my sister's
          housewarming under ₹3,000" is plenty to start.</p>`);
    }
  };
  window.addEventListener('hashchange', chRoute);
  window.addEventListener('DOMContentLoaded', chRoute);
  // The suggestions and the placeholder are section-aware, so they have to be
  // rebuilt when the shopper navigates with the panel already open.
  window.addEventListener('hashchange', ()=>{ if(CH.open) chDraw(true); });

  /* ── Back to the conversation ───────────────────────────────────────────
     A guest tapping a card to look at a product properly has not finished
     talking. The transcript already survived the trip — the panel lives outside
     #app — but nothing reopened it, so back landed them on a page with a closed
     drawer and their whole conversation behind it.

     Only when they left FROM the panel, and only back to the exact route they
     left. Reopening on any back press would be a pop-up, and CH.leftFrom is
     what keeps this an errand with a return leg rather than a general rule.

     One `hashchange` listener rather than `popstate`: this app already routes on
     hashchange (app.js), and in Chrome a hash change fires both — two listeners
     would restore twice and the second would fight the first for the scroll. */
  const chReturn = ()=>{
    const left = CH.leftFrom;
    if(!left || CH.open) return;
    if(location.hash !== left.hash) return;
    CH.leftFrom = null;
    chOpen(true);
    /* chOpen -> chDraw pins to the bottom, and the panel is mid-transition, so
       the scrollable height is not final yet. Restore on the next frame, and
       again on a plain timer, because a backgrounded tab runs no frames at all
       and the guest may well have come back to it from another tab. */
    const put = ()=>{ const b = document.getElementById('chbody');
                      if(b) b.scrollTop = left.scroll; };
    requestAnimationFrame(put);
    setTimeout(put, 340);
  };
  window.addEventListener('hashchange', chReturn);
}
