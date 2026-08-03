/* ── Catalogue search ───────────────────────────────────────────────────────
   Loads after app.js, so PRODUCTS / IMAGES and the render helpers art / esc /
   inr are reachable as bare identifiers.

   Two scorers, because neither is sufficient on its own.

   The LEXICAL half is a BM25-ish sum over fields — it is what makes "brass" or
   "kurta" return the things literally called that, ranked by where the word sits
   (a title beats a tag) and how rare it is.

   The SEMANTIC half is a latent-space cosine. data/search-index.json ships a term
   matrix from tools/build-search-index.py: TF-IDF over the catalogue reduced by
   SVD, so words that keep the same company end up near each other — "coffee" sits
   beside tea, espresso and mug without anyone writing that down. It is what lets
   "something for the table" reach serveware it shares no word with.

   Document vectors are not shipped. products.json already holds every field the
   tokeniser reads, so they are rebuilt here at load from the same term matrix:
   half the payload, and the documents cannot drift out of sync with the terms. */

let SX = null;                 // {k, scale, vocab, idf, terms:Float32Array(V*k)}
let SVOC = null;               // term -> index
let SDOC = null;               // Float32Array(N*k), unit rows
let SDOCTOK = null;            // per-product Set of vocabulary terms, for the lexical half
let SFIELD = null;             // per-product field weights by term

const SX_WORD = /[a-z]+/g;
/* Must stay identical to tokens() in tools/build-search-index.py. If they drift,
   queries are projected into a different space than the documents and every
   result is quietly wrong rather than loudly broken. */
function sxTokens(s){ return String(s||'').toLowerCase().match(SX_WORD)?.filter(w=>w.length>2) || []; }

/* Field weights for the lexical half. A word in the title is what the thing IS;
   the same word in a campaign tag is what a merchandiser once filed it under. */
const SX_W = {t:3.0, ty:2.0, mat:1.4, co:1.2, tags:0.6};
function sxFields(p){
  const f = {};
  const put = (w, weight)=>{ f[w] = Math.max(f[w]||0, weight); };
  sxTokens(p.t).forEach(w=>put(w, SX_W.t));
  sxTokens(p.ty).forEach(w=>put(w, SX_W.ty));
  p.mat.forEach(m=>sxTokens(m).forEach(w=>put(w, SX_W.mat)));
  p.co.forEach(c=>sxTokens(c).forEach(w=>put(w, SX_W.co)));
  p.tags.forEach(t=>sxTokens(t).forEach(w=>put(w, SX_W.tags)));
  return f;
}

function sxBuild(raw){
  const k = raw.k, vocab = raw.vocab, V = vocab.length;
  const bin = atob(raw.terms);
  const terms = new Float32Array(V*k);
  for(let i=0;i<V*k;i++){
    const b = bin.charCodeAt(i);
    terms[i] = (b > 127 ? b - 256 : b) * raw.scale;      // int8 back to float
  }
  SX = {k, vocab, idf: raw.idf, terms};
  SVOC = new Map(vocab.map((w,i)=>[w,i]));

  const N = PRODUCTS.length;
  SDOC = new Float32Array(N*k);
  SDOCTOK = new Array(N);
  SFIELD = new Array(N);
  for(let i=0;i<N;i++){
    const p = PRODUCTS[i];
    const f = sxFields(p);
    SFIELD[i] = f;
    const tf = new Map();
    const feed = (arr)=>arr.forEach(w=>{ if(SVOC.has(w)) tf.set(w,(tf.get(w)||0)+1); });
    feed(sxTokens(p.t)); feed(sxTokens(p.ty));
    p.co.forEach(c=>feed(sxTokens(c)));
    p.mat.forEach(m=>feed(sxTokens(m)));
    p.tags.forEach(t=>feed(sxTokens(t)));
    SDOCTOK[i] = new Set(tf.keys());
    const off = i*k;
    for(const [w,n] of tf){
      const j = SVOC.get(w), wt = (1 + Math.log(n)) * SX.idf[j], jo = j*k;
      for(let d=0;d<k;d++) SDOC[off+d] += wt * terms[jo+d];
    }
    let mag = 0;
    for(let d=0;d<k;d++) mag += SDOC[off+d]*SDOC[off+d];
    mag = Math.sqrt(mag) || 1;
    for(let d=0;d<k;d++) SDOC[off+d] /= mag;
  }
}

/* Edit distance, abandoned as soon as it cannot come in at or under `max`. Two
   rows rather than a full matrix; the vocabulary is 817 terms, so this runs over
   the lot in well under a millisecond. */
function sxDist(a, b, max){
  if(Math.abs(a.length-b.length) > max) return max+1;
  let prev = Array.from({length:b.length+1}, (_,j)=>j);
  for(let i=1;i<=a.length;i++){
    const cur = [i];
    let best = i;
    for(let j=1;j<=b.length;j++){
      cur[j] = Math.min(prev[j]+1, cur[j-1]+1, prev[j-1] + (a[i-1]===b[j-1] ? 0 : 1));
      if(cur[j] < best) best = cur[j];
    }
    if(best > max) return max+1;
    prev = cur;
  }
  return prev[b.length];
}

/* The catalogue stores plurals — the vocabulary has `bracelets`, never
   `bracelet` — so a singular query is a miss before a typo is even considered,
   and "braclet" sits two edits from the only form that exists. Try the shapes
   English actually varies by first, then spend the edit budget. */
function sxCorrect(w){
  if(SVOC.has(w)) return w;
  for(const v of [w+'s', w+'es', w.replace(/ies$/,'y'), w.replace(/s$/,''), w.replace(/es$/,'')])
    if(v!==w && SVOC.has(v)) return v;
  if(w.length < 4) return null;
  /* Allow two edits only once a word is long enough that two edits still leave it
     recognisable; at five characters or fewer it would match half the vocabulary. */
  const max = w.length >= 6 ? 2 : 1;
  const pre = (v)=>{ let i=0; while(i<w.length && i<v.length && w[i]===v[i]) i++; return i; };
  let best = null, bestD = max+1, bestPre = -1, bestIdf = -1;
  for(const v of SX.vocab){
    const d = sxDist(w, v, max);
    if(d > max) continue;
    const p = pre(v), idf = SX.idf[SVOC.get(v)];
    /* Nearest first, then the longest shared opening. People mistype the middle
       and end of a word far more often than the start, so "earing" is earrings
       rather than spring — both sit two edits away, and without the prefix test
       the rarer of the two won on idf alone. */
    if(d < bestD || (d === bestD && (p > bestPre || (p === bestPre && idf > bestIdf)))){
      bestD = d; bestPre = p; bestIdf = idf; best = v;
    }
  }
  return best;
}

/* Query terms, spelling-corrected, plus the raw words for prefix matching. */
function sxQuery(q){
  const raw = sxTokens(q);
  const terms = [];
  for(const w of raw){
    const c = sxCorrect(w);
    if(c) terms.push({w:c, typo:c!==w});
    else {
      /* Not in the vocabulary and not a near-miss — treat it as a prefix, which is
         what a half-typed word is. "brac" reaches bracelets before you finish. */
      const pre = SX.vocab.filter(v=>v.startsWith(w));
      if(pre.length) terms.push({w:pre.sort((a,b)=>a.length-b.length)[0], typo:false, prefix:true});
    }
  }
  return {raw, terms};
}

function sxSearch(q, limit=8){
  if(!SX) return {hits:[], terms:[]};
  const {raw, terms} = sxQuery(q);
  if(!terms.length) return {hits:[], terms:[]};
  const k = SX.k;

  // query vector, same projection the documents got
  const qv = new Float32Array(k);
  for(const {w} of terms){
    const j = SVOC.get(w), wt = SX.idf[j], jo = j*k;
    for(let d=0;d<k;d++) qv[d] += wt * SX.terms[jo+d];
  }
  let qm = 0; for(let d=0;d<k;d++) qm += qv[d]*qv[d];
  qm = Math.sqrt(qm) || 1;
  for(let d=0;d<k;d++) qv[d] /= qm;

  const out = [];
  for(let i=0;i<PRODUCTS.length;i++){
    const off = i*k;
    let cos = 0;
    for(let d=0;d<k;d++) cos += qv[d]*SDOC[off+d];

    let lex = 0, matched = 0;
    const f = SFIELD[i];
    for(const {w, typo} of terms){
      const fw = f[w];
      if(fw){ lex += fw * SX.idf[SVOC.get(w)] * (typo ? 0.7 : 1); matched++; }
    }
    /* Every word present outranks most words present, whatever the vector says —
       "gold earrings" should not surface a gold bowl above a gold earring. */
    const all = matched === terms.length ? 1 : 0;
    const score = 2.2*cos + 0.55*lex + 1.1*all;
    if(score > 0.35) out.push({i, score});
  }
  out.sort((a,b)=>b.score-a.score);
  return {hits: out.slice(0, limit).map(o=>({p:PRODUCTS[o.i], score:o.score})),
          terms: terms.map(t=>t.w), raw};
}

/* Completions for the word being typed, ranked by how many products carry them. */
function sxSuggest(q, limit=5){
  if(!SX) return [];
  const words = sxTokens(q);
  const last = (q.match(/[a-z]+$/i)||[''])[0].toLowerCase();
  if(last.length < 2) return [];
  const head = words.slice(0, -1).join(' ');
  return SX.vocab.filter(v=>v.startsWith(last) && v!==last)
    .sort((a,b)=>SX.idf[SVOC.get(a)] - SX.idf[SVOC.get(b)])   // commoner first
    .slice(0, limit)
    .map(v=>(head ? head+' ' : '') + v);
}

/* ── Panel ─────────────────────────────────────────────────────────────────── */
const sxPanel = ()=>document.getElementById('sxpanel');
const sxOpen  = ()=>!!sxPanel()?.classList.contains('on');

function sxShow(on){
  const el = sxPanel(); if(!el) return;
  // Only one right-hand panel at a time. chOpen is the concierge's; the old
  // gcClosePanel it used to call belonged to the wizard and no longer exists.
  if(on){ toggleCart(false); if(typeof chOpen==='function') chOpen(false); }
  el.classList.toggle('on', on);
  document.getElementById('scrim').classList.toggle('on', on);
  if(on){ const f=document.getElementById('sxq'); f.value=''; sxRender(''); setTimeout(()=>f.focus(), 30); }
}

function sxCard(p, i, active){
  const price = p.pmin===p.pmax ? inr(p.pmin) : inr(p.pmin)+' – '+inr(p.pmax);
  return `<a class="sx-hit${i===active?' on':''}" href="#/p/${p.h}" data-sx-hit="${i}">
    <div class="sx-thumb">${art(p,0)}</div>
    <div class="sx-meta"><span class="sx-t">${esc(p.t)}</span>
      <span class="sx-ty">${esc(p.ty||'Gift set')}</span></div>
    <span class="sx-pr">${price}</span></a>`;
}

let SX_ACTIVE = -1, SX_HITS = [];
function sxRender(q){
  const body = document.getElementById('sxbody');
  if(!body) return;
  if(!SX){ body.innerHTML = `<div class="empty"><p class="tax">Loading the catalogue.</p></div>`; return; }
  if(!q.trim()){
    SX_HITS = []; SX_ACTIVE = -1;
    body.innerHTML = `<div class="empty"><p class="tax">Search ${PRODUCTS.length.toLocaleString('en-IN')} products —
      by name, colour, material, or what the gift is for.</p></div>`;
    return;
  }
  const {hits, terms} = sxSearch(q, 8);
  SX_HITS = hits.map(h=>h.p); SX_ACTIVE = -1;
  const sugg = sxSuggest(q);
  if(!hits.length){
    body.innerHTML = `<div class="empty"><p>Nothing matches “${esc(q.trim())}”.</p>
      <p class="tax">${sugg.length ? 'Try '+sugg.slice(0,3).map(s=>`“${esc(s)}”`).join(' · ')
                                   : 'Try a colour, a material, or the occasion.'}</p></div>`;
    return;
  }
  /* The corrected reading is shown rather than silently applied — a shopper who
     typed something odd deserves to know what was actually searched for. */
  const readAs = terms.join(' ') !== sxTokens(q).join(' ')
    ? `<div class="tax" style="padding:0 0 10px">Searching for <b>${esc(terms.join(' '))}</b></div>` : '';
  body.innerHTML = readAs +
    (sugg.length ? `<div class="chips" style="margin:0 0 14px">${
      sugg.map(s=>`<button class="chip" data-sx-sugg="${esc(s)}">${esc(s)}</button>`).join('')}</div>` : '') +
    hits.map((h,i)=>sxCard(h.p, i, SX_ACTIVE)).join('');
}

function sxMove(d){
  if(!SX_HITS.length) return;
  SX_ACTIVE = (SX_ACTIVE + d + SX_HITS.length + 1) % (SX_HITS.length + 1);
  const els = [...document.querySelectorAll('.sx-hit')];
  els.forEach((el,i)=>el.classList.toggle('on', i===SX_ACTIVE));
  if(SX_ACTIVE >= 0) els[SX_ACTIVE]?.scrollIntoView({block:'nearest'});
}

if(typeof document !== 'undefined'){
  fetch('data/search-index.json').then(r=>r.json())
    .then(raw=>{ const wait = setInterval(()=>{ if(PRODUCTS.length){ clearInterval(wait); sxBuild(raw); } }, 60); })
    .catch(()=>{});           // no index yet — the button still opens, and says so

  document.addEventListener('click', e=>{
    const t = e.target;
    if(t.closest('#sxbtn')){ sxShow(true); return; }
    if(sxOpen() && (t.id==='scrim' || t.closest('#sxx'))){ sxShow(false); return; }
    const sg = t.closest('[data-sx-sugg]');
    if(sg){ const f=document.getElementById('sxq'); f.value=sg.dataset.sxSugg; sxRender(f.value); f.focus(); return; }
    if(t.closest('.sx-hit')) sxShow(false);       // let the href navigate
  });

  let sxT = 0;
  document.addEventListener('input', e=>{
    if(e.target.id!=='sxq') return;
    clearTimeout(sxT);
    const v = e.target.value;
    sxT = setTimeout(()=>sxRender(v), 120);
  });

  document.addEventListener('keydown', e=>{
    if(!sxOpen()){
      // "/" is the search key everywhere else; ignore it while typing in a field
      if(e.key==='/' && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName)){
        e.preventDefault(); sxShow(true);
      }
      return;
    }
    if(e.key==='Escape'){ e.stopImmediatePropagation(); sxShow(false); }
    else if(e.key==='ArrowDown'){ e.preventDefault(); sxMove(1); }
    else if(e.key==='ArrowUp'){ e.preventDefault(); sxMove(-1); }
    else if(e.key==='Enter' && SX_ACTIVE>=0 && SX_HITS[SX_ACTIVE]){
      e.preventDefault(); location.hash = '#/p/'+SX_HITS[SX_ACTIVE].h; sxShow(false);
    }
  }, true);
}
