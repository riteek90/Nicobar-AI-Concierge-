/* Nicobar storefront study — demo build.
   Data: public Shopify catalogue endpoints (facts: titles, prices, options, availability).
   Imagery: generated locally from each product's real colour metafield. No Nicobar assets used. */

/* Product → department. The gifting section is a merchandising edit, not a
   category: most of its 485 pieces are homeware and about a fifth jewellery, so
   Home and Jewellery are real browsable ranges that have to be derived.
   concierge.js's gcCat() delegates here so there is one classifier, not two.

   THIS USED TO READ `ty` ALONE AND DEFAULT EVERYTHING ELSE TO HOME, which put
   1,200 of 1,397 products in Home — every "Women Shirts & Tops", every "Men
   Kurtas", every "Women Dresses", because none of those strings was in either
   set. It went unnoticed because the two places that consumed it both filtered
   to gifting first, where the default happened to be right. It stopped being
   invisible the moment the cross-sell gate and the section filter started
   trusting it: `sec: House & Home` selected 1,200 pieces of mostly clothing.

   facet-index.json already carries an authoritative section for all 1,397 —
   Women 627, House & Home 374, Men 285, Jewellery 98, Accessories 13 — built by
   tools/build-facets.py from the same tags the site itself filters on. So that
   is what this reads, and `ty` is now only the fallback for a product the facet
   build could not place. */
const DEPT_JEWELLERY = new Set(['Earrings','Necklaces','Bracelets','Charms & Pendants','Jewelry','Ring','Brooches & Lapel Pins']);
const DEPT_APPAREL   = new Set(['Apparel & Accessories','Scarves','Luggage & Bags']);
const DEPT_FOR_SEC   = {'Men':'apparel', 'Women':'apparel', 'Accessories':'apparel',
                        'Jewellery':'jewellery', 'House & Home':'home'};
function deptOf(p){
  const sec = (typeof SLOTS !== 'undefined' && SLOTS[String(p.id)] || {}).sec;
  if(DEPT_FOR_SEC[sec]) return DEPT_FOR_SEC[sec];
  const t = p.ty || '';
  if(t===''||t==='shop-bundle')  return 'unclassed';
  if(DEPT_JEWELLERY.has(t))      return 'jewellery';
  if(DEPT_APPAREL.has(t))        return 'apparel';
  return 'home';
}

/* `pick` defaults to section membership; Home and Jewellery override it because
   they cut across the scraped sections rather than sitting inside one. */
const SECTIONS = [
  {k:'women',  label:'Women',   blurb:'Everyday pieces in natural fabrics, cut for the Indian summer and the long way home.'},
  {k:'men',    label:'Men',     blurb:'Relaxed shirting, kurtas and easy trousers — made to be worn hard and often.'},
  {k:'gifting',label:'Gifting', blurb:'Considered objects that arrive ready to give, boxed and wrapped by hand.'},
  {k:'home',   label:'Home',    blurb:'Tableware, serveware, barware and decor — the homeware Nicobar holds in its gifting range.',
   pick: p => p.sec.includes('gifting') && deptOf(p)==='home'},
  {k:'jewellery', label:'Jewellery', blurb:'Earrings, necklaces, bangles and charms — the jewellery Nicobar holds in its gifting range.',
   pick: p => p.sec.includes('gifting') && deptOf(p)==='jewellery'}
];
const secPick = (k)=>{ const s = SECTIONS.find(x=>x.k===k); return (s&&s.pick) || (p=>p.sec.includes(k)); };
const secPool = (k)=>PRODUCTS.filter(secPick(k));
let PRODUCTS = [], FACETS = {}, IMAGES = {}, CART = [], STATE = {sec:null, filters:{}, sort:'featured', concierge:null};

const inr = n => '₹' + Math.round(n).toLocaleString('en-IN');
const el  = (h) => { const d=document.createElement('div'); d.innerHTML=h.trim(); return d.firstElementChild; };
const esc = (s) => String(s??'').replace(/[&<>"]/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));

/* ── Product art ────────────────────────────────────────────────────────────
   Real photography where we hold it: data/images.json maps each handle to the
   files on disk, hero first. tools/fetch-images.py writes both. The manifest is
   authoritative rather than the filesystem, because extensions vary (a handful
   of products are gif/png/webp) and angle counts differ per product.

   Where no file exists, the tile falls back to a generated silhouette — a shape
   chosen from the product's real product_type, filled with its real colour
   attribute, on a studio ground, deterministic per product id. That path also
   covers a run of the site before fetch-images.py has been run at all. */
const imgsFor = (p)=>(p && IMAGES[p.h]) || [];

window.__sil = (id,i)=>{ const p=PRODUCTS.find(x=>x.id===id); return p?silhouette(p,i):''; };
const SIL = {
  shirt:  'M150 44 L196 60 L214 78 L232 150 L206 160 L198 132 L198 356 L102 356 L102 132 L94 160 L68 150 L86 78 L104 60 Z',
  tshirt: 'M150 46 L192 60 L222 84 L206 132 L184 124 L184 348 L116 348 L116 124 L94 132 L78 84 L108 60 Z',
  kurta:  'M150 44 L194 60 L212 80 L228 146 L204 156 L196 128 L200 372 L100 372 L104 128 L96 156 L72 146 L88 80 L106 60 Z',
  dress:  'M150 44 L190 58 L206 78 L192 128 L200 200 L222 366 L78 366 L100 200 L108 128 L94 78 L110 58 Z',
  pants:  'M104 92 L196 92 L204 150 L192 366 L156 366 L150 200 L144 366 L108 366 L96 150 Z',
  skirt:  'M108 104 L192 104 L224 358 L76 358 Z',
  jacket: 'M150 46 L196 62 L216 82 L234 156 L208 166 L200 136 L200 358 L100 358 L100 136 L92 166 L66 156 L84 82 L104 62 Z M150 62 L150 358',
  scarf:  'M96 60 Q150 92 204 60 L216 352 Q150 320 84 352 Z',
  object: 'M84 150 L216 150 L206 356 L94 356 Z M84 150 L150 108 L216 150 M150 108 L150 356',
};
function silFor(p){
  const t = ((p.ty||'') + ' ' + (p.t||'')).toLowerCase();
  if(/dupatta|scarf|stole|sari|saree|lehenga/.test(t)) return 'scarf';
  if(/dress|jumpsuit|kaftan|gown/.test(t))            return 'dress';
  if(/t-?shirt|tee/.test(t))                          return 'tshirt';
  if(/kurta|tunic|shrug/.test(t))                     return 'kurta';
  if(/jacket|coat|shacket|blazer|sweater|winter/.test(t)) return 'jacket';
  if(/pant|trouser|bottom|short|pyjama|churidar/.test(t)) return 'pants';
  if(/skirt/.test(t))                                 return 'skirt';
  if(/shirt|top|blouse/.test(t))                      return 'shirt';
  return 'object';
}
function shade(hex, amt){
  const n=parseInt(hex.slice(1),16);
  const cl=v=>Math.max(0,Math.min(255,v));
  return '#'+[cl((n>>16)+amt),cl(((n>>8)&255)+amt),cl((n&255)+amt)]
    .map(v=>v.toString(16).padStart(2,'0')).join('');
}
function art(p, i=0){
  const file = imgsFor(p)[i];
  if(file){
    // onerror still stands: a manifest entry whose file was deleted degrades to the
    // silhouette rather than showing a broken tile.
    return `<img src="data/images/${encodeURIComponent(file)}" alt="${esc(p.t)}"
      style="width:100%;height:100%;object-fit:cover;display:block" loading="lazy"
      onerror="this.outerHTML=window.__sil(${p.id},${i})">`;
  }
  return silhouette(p,i);
}
function silhouette(p, i=0){
  const seed=(p.id+i*7919)%9973, rnd=n=>((seed*(n+13)*9301+49297)%233280)/233280;
  const base=p.sw||'#B4A896', kind=silFor(p), id='s'+p.id+'_'+i;
  const light=shade(base,26), dark=shade(base,-30);
  const rot=(rnd(1)*6-3).toFixed(2), sc=(0.94+rnd(2)*0.12).toFixed(3);
  const weave=3+Math.floor(rnd(3)*3);
  return `<svg viewBox="0 0 300 400" preserveAspectRatio="xMidYMid slice"
      style="width:100%;height:100%;display:block">
   <defs>
    <linearGradient id="f${id}" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${light}"/><stop offset=".55" stop-color="${base}"/>
      <stop offset="1" stop-color="${dark}"/></linearGradient>
    <pattern id="w${id}" width="${weave*2}" height="${weave*2}" patternUnits="userSpaceOnUse">
      <rect width="${weave}" height="${weave*2}" fill="#000" opacity=".035"/>
      <rect width="${weave*2}" height="${weave}" fill="#fff" opacity=".045"/></pattern>
    <radialGradient id="v${id}" cx="50%" cy="38%" r="72%">
      <stop offset="0" stop-color="#fff" stop-opacity=".5"/>
      <stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
    <clipPath id="c${id}"><path d="${SIL[kind]}"/></clipPath>
   </defs>
   <rect width="300" height="400" fill="var(--studio,#F4F1EB)"/>
   <rect width="300" height="400" fill="url(#v${id})"/>
   <g transform="rotate(${rot} 150 200) scale(${sc}) translate(${(150*(1-sc)/sc).toFixed(1)} ${(200*(1-sc)/sc).toFixed(1)})">
     <path d="${SIL[kind]}" fill="url(#f${id})"/>
     <g clip-path="url(#c${id})">
       <rect width="300" height="400" fill="url(#w${id})"/>
       <ellipse cx="112" cy="150" rx="46" ry="150" fill="#fff" opacity=".10"/>
       <ellipse cx="206" cy="240" rx="34" ry="160" fill="#000" opacity=".07"/>
     </g>
     <path d="${SIL[kind]}" fill="none" stroke="${dark}" stroke-opacity=".5" stroke-width="1.1"/>
   </g>
  </svg>`;
}

/* ── Facet model, derived from the live Shopify filter taxonomy ───────────── */
function facetsFor(sec){
  const pool = secPool(sec);
  const groups = {};
  const add=(g,v)=>{ if(!v) return; (groups[g]=groups[g]||new Map()).set(v,(groups[g].get(v)||0)+1); };
  pool.forEach(p=>{
    add('Category', p.ty);
    p.co.forEach(c=>add('Colour', c));
    p.sz.forEach(s=>add('Size', s));
    p.mat.forEach(m=>add('Material', m.charAt(0).toUpperCase()+m.slice(1)));
    const b = p.pmin<2000?'Under ₹2,000':p.pmin<4000?'₹2,000 – ₹4,000':p.pmin<7000?'₹4,000 – ₹7,000':
              p.pmin<12000?'₹7,000 – ₹12,000':'₹12,000+';
    add('Price', b);
    if(p.stk>0) add('Availability','In stock');
  });
  const order=['Category','Size','Colour','Price','Material','Availability'];
  return order.filter(g=>groups[g]).map(g=>({
    name:g, opts:[...groups[g].entries()].sort((a,b)=>b[1]-a[1]).slice(0,40)
  }));
}
function matches(p){
  const f = STATE.filters;
  for(const g in f){
    const want=f[g]; if(!want.size) continue;
    let have=[];
    if(g==='Category') have=[p.ty];
    else if(g==='Colour') have=p.co;
    else if(g==='Size') have=p.sz;
    else if(g==='Material') have=p.mat.map(m=>m.charAt(0).toUpperCase()+m.slice(1));
    else if(g==='Availability') have=p.stk>0?['In stock']:[];
    else if(g==='Price') have=[p.pmin<2000?'Under ₹2,000':p.pmin<4000?'₹2,000 – ₹4,000':
             p.pmin<7000?'₹4,000 – ₹7,000':p.pmin<12000?'₹7,000 – ₹12,000':'₹12,000+'];
    if(!have.some(v=>want.has(v))) return false;
  }
  return true;
}
const SORTS={featured:'Featured', newest:"What's new", asc:'Price — low to high', desc:'Price — high to low'};
function sorted(list){
  const c=[...list];
  if(STATE.sort==='asc')  c.sort((a,b)=>a.pmin-b.pmin);
  if(STATE.sort==='desc') c.sort((a,b)=>b.pmin-a.pmin);
  if(STATE.sort==='newest') c.sort((a,b)=>b.id-a.id);
  return c;
}

/* ── Views ────────────────────────────────────────────────────────────────── */
function home(){
  return `<section class="hero">
      <h1>Good things,<br>made to be lived in</h1>
      <p>A storefront study rebuilt from Nicobar's public catalogue — ${PRODUCTS.length.toLocaleString('en-IN')} products,
         real prices and real size and colour options, wired into a working shop.</p>
      <a class="lnk" href="#/c/women">Start with women</a>
    </section>
    ${/* Home and Jewellery are carved out of the gifting pool, so picking "first
          product with a photograph" gave Gifting and Home the same tile. Track what
          each tile used and skip it for the next. */''}
    <div class="tiles">${(()=>{ const used=new Set();
      return SECTIONS.map(s=>{
        const pool=secPool(s.k);
        const p = pool.find(x=>IMAGES[x.h] && !used.has(x.h)) || pool.find(x=>!used.has(x.h)) || pool[0];
        if(p) used.add(p.h);
        return `<a class="tile" href="#/c/${s.k}">
          <div style="position:absolute;inset:0">${art(p||{id:1,sw:'#8C7B68'})}</div>
          <div style="position:relative"><h3>${s.label}</h3><span>${pool.length} pieces</span></div></a>`;
      }).join(''); })()}</div>`;
}

function plp(sec){
  const meta = SECTIONS.find(s=>s.k===sec) || {label:sec, blurb:''};
  const pick = secPick(sec);
  const pool = sorted(PRODUCTS.filter(p=>pick(p) && matches(p)));
  const groups = facetsFor(sec);
  const active = Object.entries(STATE.filters).flatMap(([g,s])=>[...s].map(v=>[g,v]));
  return `<div class="plp">
   <div class="plp-head"><h1>${esc(meta.label)}</h1><p>${esc(meta.blurb)}</p></div>
   <div class="bar">
     <span class="n">${pool.length} item${pool.length===1?'':'s'}</span>
     <label class="n">Sort by
       <select id="sort">${Object.entries(SORTS).map(([k,v])=>
         `<option value="${k}"${STATE.sort===k?' selected':''}>${v}</option>`).join('')}</select></label>
   </div>
   <div class="layout">
     <aside class="rail"><h4>Refine</h4>
       ${groups.map((g,i)=>`<details class="fgrp"${i<2?' open':''}>
         <summary>${g.name}</summary>
         <div class="fopts">${g.opts.map(([v,n])=>{
           const on = STATE.filters[g.name]?.has(v);
           return `<label><input type="checkbox" data-g="${esc(g.name)}" value="${esc(v)}"${on?' checked':''}>
             <span>${esc(v)} <span style="color:var(--ink-3)">(${n})</span></span></label>`;
         }).join('')}</div></details>`).join('')}
     </aside>
     <section>
       ${active.length?`<div class="chips">${active.map(([g,v])=>
         `<span class="chip">${esc(v)}<button data-clr-g="${esc(g)}" data-clr-v="${esc(v)}">×</button></span>`
        ).join('')}<button class="chip" id="clrall">Clear all</button></div>`:''}
       <div class="grid">${pool.length?pool.map(card).join(''):
         `<div class="empty"><p>Nothing matches those filters.</p>
          <button class="chip" id="clrall2">Clear all filters</button></div>`}</div>
     </section>
   </div></div>`;
}

function card(p){
  const oos = p.stk===0;
  return `<article class="card" data-go="${p.h}">
    <div class="thumb">${art(p)}
      ${p.sec.includes('gifting')?'<span class="badge">Gift box</span>':''}
      ${oos?'<div class="oos">Sold out</div>':''}</div>
    <h4>${esc(p.t)}</h4>
    <div class="pr">${p.pmin===p.pmax?inr(p.pmin):inr(p.pmin)+' – '+inr(p.pmax)}</div>
    ${p.co.length?`<div class="sws">${p.co.slice(0,5).map(c=>
      `<i style="background:${swatchOf(c)}" title="${esc(c)}"></i>`).join('')}
      ${p.co.length>5?`<span style="font-size:11px;color:var(--ink-3)">+${p.co.length-5}</span>`:''}</div>`:''}
  </article>`;
}
const CMAP={blue:'#3F5E7A','navy blue':'#2A3A4F',white:'#F2EFE9',grey:'#8C8880',black:'#23211F',ivory:'#EDE6D8',
 green:'#5A6B52',pink:'#C9A0A0',multi:'#B08D6A',brown:'#6B5140',beige:'#CBB99F',yellow:'#D7B65C',red:'#9C4438',
 purple:'#6B5A78',silver:'#B9B7B2',orange:'#C97B4A',gold:'#B99757',maroon:'#6E3038',peach:'#E0AE96',teal:'#3F6E6B',
 olive:'#6E6B45',cream:'#E8DFCC',indigo:'#38445F',rust:'#A2593B',mustard:'#C9A227',lavender:'#9A90B5'};
function swatchOf(c){
  const k=String(c).toLowerCase();
  if(CMAP[k]) return CMAP[k];
  for(const n in CMAP) if(k.includes(n)) return CMAP[n];
  return '#B4A896';
}

function pdp(handle){
  const p = PRODUCTS.find(x=>x.h===handle);
  if(!p) return `<div class="plp"><p>Not found. <a href="#/" style="border-bottom:1px solid">Home</a></p></div>`;
  STATE.pdp = STATE.pdp?.h===handle ? STATE.pdp : {h:handle, colour:p.co[0]||null, size:null};
  const sel = STATE.pdp;
  const sizeAvail = (s) => p.vars.some(v=>v.a && (v.o2===s||v.o1===s) && (!sel.colour || v.o1===sel.colour || v.o2===sel.colour));
  const v = p.vars.find(v=>(!sel.colour||v.o1===sel.colour||v.o2===sel.colour) && (!sel.size||v.o1===sel.size||v.o2===sel.size));
  const price = v? v.p : p.pmin;
  const ready = (!p.sz.length || sel.size) && p.stk>0;
  return `<div class="pdp">
    ${/* Only the angles we actually hold. Padding a real photograph out to three
          frames with generated silhouettes reads worse than showing one photograph,
          so a product with a single shot gets a single frame. Silhouette-only
          products keep the original three, which is where the generated set earns
          its keep. */''}
    <div class="gal">${(imgsFor(p).length ? imgsFor(p).map((_,i)=>i) : [0,1,2])
      .map(i=>`<div class="g">${art(p,i)}</div>`).join('')}</div>
    <div>
      <div class="crumb"><a href="#/c/${p.sec[0]}">${esc(p.sec[0])}</a> · ${esc(p.ty||'Product')}</div>
      <h1>${esc(p.t)}</h1>
      <div class="price">${inr(price)}</div>
      <div class="tax">Inclusive of all taxes</div>
      ${p.co.length?`<div class="opt"><div class="lab">Colour — ${esc(sel.colour||'')}</div>
        <div class="opts">${p.co.map(c=>`<button class="co" data-co="${esc(c)}" aria-pressed="${sel.colour===c}">
          <i style="background:${swatchOf(c)}"></i><small>${esc(c)}</small></button>`).join('')}</div></div>`:''}
      ${p.sz.length?`<div class="opt"><div class="lab">Size</div>
        <div class="opts">${p.sz.map(s=>`<button class="sz" data-sz="${esc(s)}" aria-pressed="${sel.size===s}"
          ${sizeAvail(s)?'':'disabled'}>${esc(s)}</button>`).join('')}</div></div>`:''}
      ${/* Once this exact colour+size is in the bag, the button stops offering to
            add it again and offers the way back to the bag instead — the pattern
            every Indian storefront uses, and the answer to "did that work?" */''}
      ${inCart(p, sel.colour, sel.size)
        ? `<button class="add" id="viewcart" data-viewcart>View cart</button>
           <div class="add-done">Added — ${esc([sel.colour,sel.size].filter(Boolean).join(' · '))}</div>`
        : `<button class="add" id="add" ${ready?'':'disabled'}>
            ${p.stk===0?'Sold out':(p.sz.length&&!sel.size)?'Select a size':'Add to bag'}</button>`}
      <div class="acc">
        <details open><summary>Details</summary>
          ${/* 31 gifting pieces carry no product_type; the row rendered as "Category — —",
                which reads as missing data rather than as a gift set. Omit it instead. */''}
          <ul>${p.ty?`<li>Category — ${esc(p.ty)}</li>`:''}
              ${p.mat.length?`<li>Material — ${p.mat.join(', ')}</li>`:''}
              <li>${p.nv} variant${p.nv===1?'':'s'} · ${p.stk} in stock</li>
              ${p.co.length?`<li>Colours — ${p.co.map(esc).join(', ')}</li>`:''}
              ${p.sz.length?`<li>Sizes — ${p.sz.map(esc).join(', ')}</li>`:''}</ul>
          <p style="font-size:13px;color:var(--ink-3)">Attributes are the product's real catalogue values.
             Descriptive copy on the live site is not reproduced here.</p></details>
        <details><summary>Shipping &amp; returns</summary>
          <p>Dispatched in 2–4 working days. Returns accepted within 15 days of delivery.</p></details>
        <details><summary>Find in store</summary>
          <p>Stock is held across 31 stores in 16 city clusters.</p></details>
      </div>
    </div></div>`;
}

/* ── Cart ─────────────────────────────────────────────────────────────────── */
/* One definition of "this is already in the bag", shared by the PDP and the
   concierge cards so the two can never disagree about it. The key is the same
   one addToCart builds, because a different colour or size is a different line. */
const cartKey = (p, colour, size)=>p.id+'|'+(colour||'')+'|'+(size||'');
const inCart  = (p, colour, size)=>CART.some(l=>l.key===cartKey(p, colour, size));

/* `silent` is for adding a whole look at once: three sequential calls would each
   redraw the drawer and each slide it open, so the bag appears to flinch three
   times. The caller draws and opens once when it is done. */
function addToCart(p, silent){
  const s=STATE.pdp, key=cartKey(p, s.colour, s.size);
  const line=CART.find(l=>l.key===key);
  // `h` is carried so the drawer and the checkout summary can find the real
  // photograph — art() resolves imagery by handle, and without it every line
  // fell back to a generated silhouette.
  if(line) line.q++; else CART.push({key,id:p.id,h:p.h,t:p.t,sw:p.sw,colour:s.colour,size:s.size,price:p.pmin,q:1});
  if(!silent){ drawCart(); toggleCart(true); }
}
/* The drawer follows Nicobar's live cart, which carries considerably more than a
   subtotal: a line count in the heading, a three-column trust bar, a
   free-shipping progress line, a quantity stepper per line, a per-line delivery
   promise, a gift-wrap prompt, and a checkout button with the total on it. Each
   of those answers a question the shopper would otherwise leave the drawer to
   ask, which is the whole argument for them being there. */
function drawCart(){
  const n = CART.reduce((a,l)=>a+l.q,0), sub = CART.reduce((a,l)=>a+l.price*l.q,0);
  document.getElementById('bagn').textContent = n;
  const title = document.getElementById('cart-title');
  if(title) title.textContent = n ? `Cart (${n})` : 'Your bag';

  const gap = 1000 - sub;                                   // live trust bar: free above 1k
  const prog = document.getElementById('cart-prog');
  if(prog){
    prog.innerHTML = !n ? ''
      : gap > 0 ? `Add ${inr(gap)} more and shipping is on us.`
                : `Hurray! You get free shipping with this order.`;
    prog.classList.toggle('on', n > 0 && gap <= 0);
    prog.style.display = n ? '' : 'none';
  }

  const eta = new Date(); eta.setDate(eta.getDate()+7);
  const by = eta.toLocaleString('en-IN',{month:'short', day:'numeric'});

  const b=document.getElementById('cartb');
  b.innerHTML = CART.length ? CART.map(l=>`<div class="ci">
      <div class="im">${art({id:l.id,h:l.h,sw:l.sw})}</div>
      <div><div style="font-size:14px">${esc(l.t)}</div>
        <div style="font-size:12px;color:var(--ink-3)">${[l.colour,l.size].filter(Boolean).map(esc).join(' · ')}</div>
        <div class="ci-q">
          <button data-q="-1" data-k="${esc(l.key)}" aria-label="Reduce quantity">−</button>
          <span>${l.q}</span>
          <button data-q="1" data-k="${esc(l.key)}" aria-label="Increase quantity">+</button>
          <button class="ci-rm" data-rm="${esc(l.key)}">Remove</button>
        </div></div>
      <div style="text-align:right">
        <div style="font-size:14px">${inr(l.price*l.q)}</div>
        <div class="ci-eta">Delivery by<br><b>${by}</b></div>
      </div></div>`).join('')
    : `<p style="color:var(--ink-3);padding:36px 0;text-align:center">Your bag is empty.</p>`;

  document.getElementById('sub').textContent = inr(sub);
  const go = document.getElementById('cart-go');
  if(go){ go.disabled = !n; go.innerHTML = n ? `Checkout <span>·</span> ${inr(sub)}` : 'Checkout'; }
}
const toggleCart = (on)=>{ document.getElementById('cart').classList.toggle('on',on);
                           document.getElementById('scrim').classList.toggle('on',on); };

/* ── Router + events ──────────────────────────────────────────────────────── */
let lastHash=null;
function render(){
  const h=(location.hash||'#/').slice(2).split('/');
  const app=document.getElementById('app');
  if(h[0]==='c'){ if(STATE.sec!==h[1]){STATE.sec=h[1];STATE.filters={};} app.innerHTML=plp(h[1]); }
  else if(h[0]==='p'){ app.innerHTML=pdp(h[1]); }
  /* #/concierge was the gifting wizard's page. The wizard is gone and the
     concierge is a panel now, so the address paints the gifting range behind it
     and concierge-chat.js opens the panel on the same hash change. */
  else if(h[0]==='concierge'){ STATE.sec='gifting'; app.innerHTML=plp('gifting'); }
  else if(h[0]==='checkout'){ toggleCart(false); app.innerHTML=checkoutView(); }
  else if(h[0]==='pay'){      toggleCart(false); app.innerHTML=payView(); }
  else if(h[0]==='order'){    toggleCart(false); app.innerHTML=orderView(); }
  /* Home is not a section, and STATE.sec used to keep whichever one was visited
     last — so a guest who looked at menswear, came home and asked the concierge
     for "kurta" was still being read as browsing menswear, and quietly given men's
     kurtas without being asked. */
  else { STATE.sec=null; STATE.filters={}; app.innerHTML=home(); }
  // prefix, not equality: sub-routes like #/c/women and #/concierge/2 must still light their row
  document.querySelectorAll('#nav a').forEach(a=>{ const href=a.getAttribute('href');
    a.classList.toggle('on', href==='#/' ? (location.hash===''||location.hash==='#/') : location.hash.startsWith(href)); });
  // only when the address changed: women→men and one PDP to the next must still
  // scroll to top, but the concierge re-renders in place on every chip tap and must not jump
  if(location.hash!==lastHash){ lastHash=location.hash; window.scrollTo(0,0); }
}
document.addEventListener('click',e=>{
  /* The gifting wizard used to claim clicks here before anything else, via
     conciergeClick(). That wizard is gone and the hook went with it; the chat
     panel registers its own listener in concierge-chat.js rather than being
     dispatched from inside this one. */
  const go=e.target.closest('[data-go]');           if(go){ location.hash='#/p/'+go.dataset.go; return; }
  const co=e.target.closest('[data-co]');           if(co){ STATE.pdp.colour=co.dataset.co; render(); return; }
  const sz=e.target.closest('[data-sz]');           if(sz){ STATE.pdp.size=sz.dataset.sz; render(); return; }
  if(e.target.id==='add'){ addToCart(PRODUCTS.find(p=>p.h===STATE.pdp.h)); render(); return; }
  if(e.target.closest('[data-viewcart]')){ toggleCart(true); return; }
  const clr=e.target.closest('[data-clr-g]');
  if(clr){ STATE.filters[clr.dataset.clrG]?.delete(clr.dataset.clrV); render(); return; }
  if(e.target.id==='clrall'||e.target.id==='clrall2'){ STATE.filters={}; render(); return; }
  if(e.target.id==='bagbtn') toggleCart(true);
  if(e.target.id==='cartx'||e.target.id==='scrim') toggleCart(false);
  const rm=e.target.closest('[data-rm]');
  if(rm){ CART=CART.filter(l=>l.key!==rm.dataset.rm); drawCart(); if(location.hash.startsWith('#/checkout')) render(); return; }
  const q=e.target.closest('[data-q]');
  if(q){
    const line=CART.find(l=>l.key===q.dataset.k);
    if(line){
      line.q += Number(q.dataset.q);
      // Stepping the last unit off a line removes it, which is what the − button
      // reads as at quantity 1; a line sitting at zero is not a state the shopper
      // asked for.
      if(line.q < 1) CART = CART.filter(l=>l.key!==line.key);
      drawCart(); if(location.hash.startsWith('#/checkout')) render();
    }
    return;
  }
});
document.addEventListener('change',e=>{
  if(e.target.id==='sort'){ STATE.sort=e.target.value; render(); return; }
  if(e.target.dataset.g){
    const g=e.target.dataset.g;
    (STATE.filters[g]=STATE.filters[g]||new Set());
    e.target.checked ? STATE.filters[g].add(e.target.value) : STATE.filters[g].delete(e.target.value);
    render();
  }
});
window.addEventListener('hashchange',render);

Promise.all([
  fetch('data/products.json').then(r=>r.json()),
  fetch('data/facets.json').then(r=>r.json()).catch(()=>({})),
  // absent until tools/fetch-images.py has been run; every tile falls back to the silhouette
  fetch('data/images.json').then(r=>r.json()).catch(()=>({})),
  // absent until tools/build-facets.py has been run; the concierge then has no
  // slots to search on and falls back to the keyword index, which is a worse
  // concierge but still a working storefront
  fetch('data/facet-index.json').then(r=>r.json()).catch(()=>({})),
  fetch('data/slot-vocab.json').then(r=>r.json()).catch(()=>({})),
  // absent until tools/fetch-copy.py has been run; the concierge then explains a
  // result set from its facets alone, which is a thinner reason but still a true one
  fetch('data/copy.json').then(r=>r.json()).catch(()=>({}))
]).then(([p,f,im,sl,vc,cp])=>{
  PRODUCTS=p; FACETS=f; IMAGES=im; SLOTS=sl; VOCAB=vc; COPY=cp;
  document.getElementById('nav').innerHTML =
    SECTIONS.map(s=>`<a href="#/c/${s.k}">${s.label}</a>`).join('') +
    `<a href="#/concierge">Gifting concierge</a>` +
    ['Stores','Our story'].map(x=>`<a href="#/" style="color:var(--ink-3)">${x}</a>`).join('');
  const shot = Object.keys(IMAGES).length;
  document.getElementById('prov').textContent =
    `Demo build, unaffiliated with Nicobar. Catalogue facts (${PRODUCTS.length.toLocaleString('en-IN')} products, `+
    `${PRODUCTS.reduce((n,x)=>n+x.nv,0).toLocaleString('en-IN')} variants) read from public Shopify JSON endpoints on 1 Aug 2026. `+
    (shot ? `Product photography is Nicobar's own, fetched from their public CDN for this study — not licensed for redistribution; `+
            `${shot.toLocaleString('en-IN')} products carry it and the rest fall back to generated tiles. `
          : `Product imagery is generated locally from each product's colour attribute. `)+
    `Marketing copy and brand assets belong to Nicobar and are not reproduced here.`;
  drawCart(); render();
});
