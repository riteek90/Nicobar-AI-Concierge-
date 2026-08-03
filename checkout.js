/* Checkout — modelled on Nicobar's live flow, observed 2 Aug 2026.
 *
 * ── NOTHING HERE TAKES A PAYMENT ──────────────────────────────────────────
 * This is a structural study. No order is placed, no money moves, and there is
 * deliberately no card field anywhere in this file — which is not a shortcut but
 * the accurate replica: Nicobar does not collect card details on its own domain
 * either. Its Payment step offers "Razorpay Secure (UPI, Cards, Int'l Cards,
 * Wallets)" with the note *"You'll be redirected to Razorpay Secure to complete
 * your purchase"*, plus Cash on Delivery. So the faithful model of that step is
 * a handoff, and the honest model of the handoff — in a demo with no merchant
 * account — is an interstitial that says exactly what it is.
 *
 * ── WHAT THE LIVE FLOW LOOKS LIKE ─────────────────────────────────────────
 * One page, two columns. Left, in order:
 *
 *   Contact          email, "Email me with news and offers" (pre-checked)
 *   Delivery         country, first/last, address, apartment, city/state/PIN,
 *                    phone, "Save this information for next time",
 *                    "*Use Indian number only, OTP needed for delivery"
 *   Shipping method  gated: "Enter your shipping address to view available
 *                    shipping methods."
 *   Payment          Razorpay Secure (+17 other methods) | Cash on Delivery
 *   Billing address  same as shipping | different
 *   Finalize order   GST invoice option, then "Pay now"
 *
 * Right rail: line items with a quantity badge and a per-line delivery date, a
 * discount-code field, a NICOFIRST offer card, then Subtotal / Shipping / Total.
 *
 * The one piece of real product logic worth copying is the GST caveat. The live
 * checkout warns that "Issuing a GST invoice will change your order delivery
 * date to Aug 14" — five days later than the Aug 9 it had been promising. A
 * checkbox that silently costs the shopper five days would be the easy thing to
 * build and the wrong one, so CO_GST_DELAY_DAYS is real here and the promise
 * updates in front of them.
 */

const CO_K = 'nb.co';                    // the form, so a reload does not wipe it
const CO_FREE_SHIP = 1000;               // live cart trust bar: "Free shipping above 1k"
const CO_SHIP_FEE  = 99;
const CO_GST_DELAY_DAYS = 5;             // observed: Aug 9 -> Aug 14
const CO_LEAD_DAYS = 7;                  // base delivery promise
const CO_EXPRESS = ['110', '400', '560'];// Delhi / Mumbai / Bangalore PIN prefixes
const CO_OFFER = {code: 'NICOFIRST', pct: 10, blurb: 'Flat 10% off on your first order'};

const coRead  = (k,d)=>{ try{ const v=localStorage.getItem(k); return v?JSON.parse(v):d; }catch(e){ return d; } };
const coWrite = (k,v)=>{ try{ localStorage.setItem(k,JSON.stringify(v)); }catch(e){} };

const CO_BLANK = ()=>({
  email:'', news:true, country:'India', first:'', last:'', addr1:'', addr2:'',
  city:'', state:'Maharashtra', pin:'', phone:'', save:false,
  ship:null, pay:'razorpay', billSame:true, gst:false, gstin:'',
  discount:'', applied:null, touched:false
});
let CO = Object.assign(CO_BLANK(), coRead(CO_K, {}));
const coSave = ()=>coWrite(CO_K, CO);

const CO_STATES = ['Andhra Pradesh','Assam','Bihar','Chhattisgarh','Delhi','Goa','Gujarat','Haryana',
  'Himachal Pradesh','Jharkhand','Karnataka','Kerala','Madhya Pradesh','Maharashtra','Odisha','Punjab',
  'Rajasthan','Tamil Nadu','Telangana','Uttar Pradesh','Uttarakhand','West Bengal'];

/* ── Money ────────────────────────────────────────────────────────────────── */
const coSubtotal = ()=>CART.reduce((n,l)=>n+l.price*l.q, 0);
function coTotals(){
  const sub = coSubtotal();
  const disc = CO.applied ? Math.round(sub * CO.applied.pct / 100) : 0;
  const after = sub - disc;
  // The threshold is read on the discounted figure, which is the stricter and
  // less flattering reading — a shopper who only clears ₹1,000 because of a
  // coupon has not actually spent ₹1,000.
  const ship = !CART.length ? 0
             : CO.ship === 'express' ? 199
             : after >= CO_FREE_SHIP ? 0 : CO_SHIP_FEE;
  return {sub, disc, after, ship, total: after + ship};
}

/* ── Delivery promise ─────────────────────────────────────────────────────── */
const coISO = (d)=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
function coDatePlus(days){
  const d = new Date(); d.setDate(d.getDate()+days);
  return d.toLocaleString('en-IN', {month:'short', day:'numeric'});
}
const coExpressOk = ()=>CO_EXPRESS.some(p => (CO.pin||'').startsWith(p));
/* The date the shopper is promised, all-in. GST is the interesting term: it is
   the shopper's own choice, so it is applied here and shown wherever a date is
   shown rather than being discovered after the order. */
function coPromiseDays(){
  let d = CO.ship === 'express' && coExpressOk() ? 2 : CO_LEAD_DAYS;
  if(CO.gst) d += CO_GST_DELAY_DAYS;
  return d;
}
const coPromise = ()=>coDatePlus(coPromiseDays());

/* ── Validation ───────────────────────────────────────────────────────────── */
/* Mirrors the live form's required set. Kept as data so the summary rail and the
   Pay button agree about what is missing instead of each deciding for itself. */
const CO_REQ = [
  ['email', v=>/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v), 'Enter a valid email'],
  ['first', v=>v.trim().length>0, 'Enter a first name'],
  ['last',  v=>v.trim().length>0, 'Enter a last name'],
  ['addr1', v=>v.trim().length>3, 'Enter an address'],
  ['city',  v=>v.trim().length>0, 'Enter a city'],
  ['pin',   v=>/^\d{6}$/.test(v), 'PIN code is 6 digits'],
  // The live form is explicit: "*Use Indian number only, OTP needed for delivery"
  ['phone', v=>/^[6-9]\d{9}$/.test(v.replace(/\D/g,'')), 'Enter a 10-digit Indian mobile number']
];
const coErrors = ()=>CO_REQ.filter(([k,ok])=>!ok(CO[k]||'')).map(([k,,msg])=>({k,msg}));
const coAddressDone = ()=>['first','last','addr1','city','pin'].every(k=>{
  const r = CO_REQ.find(x=>x[0]===k); return r ? r[1](CO[k]||'') : true; });

/* ── View ─────────────────────────────────────────────────────────────────── */
const coErr = (k)=>{
  if(!CO.touched) return '';
  const e = coErrors().find(x=>x.k===k);
  return e ? `<div class="co-err">${esc(e.msg)}</div>` : '';
};
const coField = (k, label, opts={})=>`
  <div class="co-fw${opts.half?' half':''}">
    <input class="co-in${coErr(k)?' bad':''}" id="co-${k}" data-co="${k}" type="${opts.type||'text'}"
           value="${esc(CO[k]||'')}" placeholder="${esc(label)}" aria-label="${esc(label)}"
           ${opts.mode?`inputmode="${opts.mode}"`:''} ${opts.max?`maxlength="${opts.max}"`:''}>
    ${coErr(k)}
  </div>`;
const coCheck = (k, label)=>`
  <label class="co-ck"><input type="checkbox" data-co-ck="${k}" ${CO[k]?'checked':''}>
    <span>${esc(label)}</span></label>`;

function coSummary(){
  const t = coTotals();
  return `<aside class="co-sum" aria-label="Order summary">
    <div class="co-lines">${CART.map(l=>`
      <div class="co-line">
        <div class="co-line-im">${art({id:l.id, h:l.h, sw:l.sw})}<span class="co-qty">${l.q}</span></div>
        <div>
          <div class="co-line-t">${esc(l.t)}</div>
          <div class="co-line-v">${[l.colour,l.size].filter(Boolean).map(esc).join(' / ')}</div>
          <div class="co-line-d">Delivery by <b>${coPromise()}</b></div>
        </div>
        <div class="co-line-p">${inr(l.price*l.q)}</div>
      </div>`).join('')}</div>

    <div class="co-disc">
      <input class="co-in" id="co-discount" data-co="discount" value="${esc(CO.discount||'')}"
             placeholder="Discount code or gift card" aria-label="Discount code or gift card">
      <button class="co-apply" data-co-apply>Apply</button>
    </div>
    ${CO.applied ? `<div class="co-offer on">
        <div><span class="co-tag">${esc(CO.applied.code)}</span> applied — ${esc(CO.applied.blurb)}</div>
        <button data-co-unapply>Remove</button></div>`
      : `<div class="co-offer">
        <div><span class="co-tag">${CO_OFFER.code}</span><small>${CO_OFFER.blurb}</small></div>
        <button data-co-apply-offer>APPLY</button></div>`}

    <dl class="co-cost">
      <div><dt>Subtotal</dt><dd>${inr(t.sub)}</dd></div>
      ${t.disc?`<div class="co-save"><dt>Discount (${CO.applied.code})</dt><dd>−${inr(t.disc)}</dd></div>`:''}
      <div><dt>Shipping</dt><dd>${
        !coAddressDone() ? '<span class="co-mute">Enter shipping address</span>'
        : t.ship === 0   ? '<span class="co-free">Free</span>' : inr(t.ship)}</dd></div>
      <div class="co-total"><dt>Total</dt><dd><small>INR</small> ${inr(t.total)}</dd></div>
    </dl>
  </aside>`;
}

function checkoutView(){
  if(!CART.length) return `<div class="co-empty">
    <h1>Your bag is empty</h1>
    <p>Nothing to check out yet.</p>
    <a class="co-btn" href="#/c/women">Continue shopping</a></div>`;

  const t = coTotals();
  const errs = CO.touched ? coErrors() : [];
  return `<div class="co">
    <div class="co-form">
      <section>
        <div class="co-h"><h2>Contact</h2><a href="#/" class="co-link">Sign in</a></div>
        ${coField('email','Email',{type:'email'})}
        ${coCheck('news','Email me with news and offers')}
      </section>

      <section>
        <h2>Delivery</h2>
        <div class="co-fw"><select class="co-in" data-co="country" aria-label="Country/Region">
          <option>India</option></select></div>
        <div class="co-row">${coField('first','First name',{half:1})}${coField('last','Last name',{half:1})}</div>
        ${coField('addr1','Address')}
        ${coField('addr2','Apartment, suite, etc. (optional)')}
        <div class="co-row">
          ${coField('city','City',{half:1})}
          <div class="co-fw half"><select class="co-in" data-co="state" aria-label="State">
            ${CO_STATES.map(s=>`<option ${s===CO.state?'selected':''}>${s}</option>`).join('')}
          </select></div>
          ${coField('pin','PIN code',{half:1, mode:'numeric', max:6})}
        </div>
        ${coField('phone','Phone',{mode:'tel', max:10})}
        ${coCheck('save','Save this information for next time')}
        <p class="co-note">*Use Indian number only, OTP needed for delivery</p>
      </section>

      <section>
        <h2>Shipping method</h2>
        ${!coAddressDone()
          ? `<div class="co-gate">Enter your shipping address to view available shipping methods.</div>`
          : `<div class="co-opts">
              ${coShipOpt('standard','Standard', `${CO_LEAD_DAYS} days`, t.after>=CO_FREE_SHIP?0:CO_SHIP_FEE)}
              ${coExpressOk()
                ? coShipOpt('express','Express','2 days',199)
                : `<div class="co-opt off"><div><b>Express</b><small>Delhi, Mumbai and Bangalore only —
                    not available for ${esc(CO.pin)}</small></div></div>`}
            </div>`}
      </section>

      <section>
        <h2>Payment</h2>
        <p class="co-sub">All transactions are secure and encrypted.</p>
        <div class="co-opts">
          ${coPayOpt('razorpay','Razorpay Secure', 'UPI, Cards, Int\'l Cards, Wallets')}
          ${coPayOpt('cod','Cash on Delivery (COD)', 'Pay the courier when it arrives')}
        </div>
        ${CO.pay==='razorpay'
          ? `<p class="co-sub">You'll be redirected to Razorpay Secure to complete your purchase.</p>`
          : ''}
      </section>

      <section>
        <h2>Billing address</h2>
        <div class="co-opts">
          <label class="co-opt${CO.billSame?' on':''}"><input type="radio" name="co-bill" data-co-bill="1"
            ${CO.billSame?'checked':''}><div><b>Same as shipping address</b></div></label>
          <label class="co-opt${!CO.billSame?' on':''}"><input type="radio" name="co-bill" data-co-bill="0"
            ${!CO.billSame?'checked':''}><div><b>Use a different billing address</b></div></label>
        </div>
      </section>

      <section>
        <h2>Finalize order</h2>
        ${coCheck('gst','Issue a GST invoice')}
        ${CO.gst ? `<div class="co-gst">
          <ul>
            <li>Please ensure that your billing address matches your GST registered address.</li>
            <li>Issuing a GST invoice will change your order delivery date to <b>${coPromise()}</b>.</li>
            <li>GST invoice cannot be issued for gift cards or wedding apparel sets.</li>
          </ul>
          ${coField('gstin','GSTIN')}
        </div>` : ''}

        ${errs.length ? `<div class="co-errs">
          <b>${errs.length} ${errs.length===1?'field needs':'fields need'} attention</b>
          <ul>${errs.map(e=>`<li>${esc(e.msg)}</li>`).join('')}</ul></div>` : ''}

        <button class="co-pay" data-co-pay>${CO.pay==='cod' ? 'Place order' : 'Pay now'} · ${inr(t.total)}</button>
        <p class="co-demo">Demo build — no order is placed and no payment is taken.
          ${CO.pay==='razorpay'?'The Razorpay step is simulated.':''}</p>
      </section>
    </div>
    ${coSummary()}
  </div>`;
}

/* The date on each option is the date that option would actually deliver,
   GST included. An earlier version printed the pre-GST date with a
   "before GST delay" suffix, which both read badly and contradicted the
   summary rail — the shopper was being shown two different promises on one
   screen. There is one promise; it is computed once. */
const coShipOpt = (k, name, when, fee)=>{
  const on = CO.ship===k || (!CO.ship && k==='standard');
  const days = (k==='express' ? 2 : CO_LEAD_DAYS) + (CO.gst ? CO_GST_DELAY_DAYS : 0);
  return `<label class="co-opt${on?' on':''}">
    <input type="radio" name="co-ship" data-co-ship="${k}" ${on?'checked':''}>
    <div><b>${name}</b><small>Arrives in ${when}${CO.gst?' + 5 for the GST invoice':''} — by ${coDatePlus(days)}</small></div>
    <span>${fee?inr(fee):'<span class="co-free">Free</span>'}</span></label>`;
};

const coPayOpt = (k, name, sub)=>`
  <label class="co-opt${CO.pay===k?' on':''}">
    <input type="radio" name="co-pay" data-co-pay-opt="${k}" ${CO.pay===k?'checked':''}>
    <div><b>${name}</b><small>${sub}</small></div></label>`;

/* ── Payment handoff ──────────────────────────────────────────────────────── */
/* The live site hands off to Razorpay and comes back. There is no merchant
   account here and there must not be a card field, so the handoff is rendered as
   what it is: a labelled simulation that takes no input. */
function coPayNow(){
  CO.touched = true;
  const errs = coErrors();
  if(errs.length){
    coSave(); render();
    document.getElementById('co-'+errs[0].k)?.focus();
    document.getElementById('co-'+errs[0].k)?.scrollIntoView({block:'center', behavior:'smooth'});
    return;
  }
  coSave();
  if(CO.pay === 'cod'){ coPlace('cod'); return; }
  location.hash = '#/pay';
}

function payView(){
  const t = coTotals();
  return `<div class="co-pay-wrap">
    <div class="co-card">
      <div class="co-sim">Simulated payment step</div>
      <h1>Razorpay Secure</h1>
      <p>On the live site this is where Nicobar hands off to Razorpay for UPI, cards
         and wallets. This build has no merchant account and collects no payment
         details — there is no card field on this page by design.</p>
      <dl class="co-cost">
        <div class="co-total"><dt>Amount</dt><dd>${inr(t.total)}</dd></div>
      </dl>
      <button class="co-pay" data-co-sim>Simulate a successful payment</button>
      <a class="co-link co-back" href="#/checkout">Back to checkout</a>
    </div></div>`;
}

let CO_ORDER = null;
function coPlace(method){
  const t = coTotals();
  CO_ORDER = {
    id: 'NB' + String(Date.now()).slice(-8),
    method, total: t.total, ship: t.ship, disc: t.disc, sub: t.sub,
    promise: coPromise(),
    items: CART.map(l=>({t:l.t, q:l.q, price:l.price, colour:l.colour, size:l.size, id:l.id, sw:l.sw})),
    to: `${CO.first} ${CO.last}`, city: CO.city, pin: CO.pin, email: CO.email,
    gst: CO.gst
  };
  CART.length = 0;                       // mutate in place: app.js holds this binding
  drawCart();
  location.hash = '#/order';
}

function orderView(){
  if(!CO_ORDER) return `<div class="co-empty"><h1>No recent order</h1>
    <p>Order confirmations live for the length of a session in this build.</p>
    <a class="co-btn" href="#/c/women">Continue shopping</a></div>`;
  const o = CO_ORDER;
  return `<div class="co-done">
    <div class="co-sim">Demo build — no order was placed and no payment was taken</div>
    <h1>Thank you, ${esc(o.to.split(' ')[0]||'')}.</h1>
    <p class="co-lead">Order <b>${esc(o.id)}</b> — ${o.method==='cod'
      ? 'you\'ll pay the courier on delivery.' : 'payment received.'}
      We\'ll email ${esc(o.email)} when it ships.</p>
    <div class="co-done-grid">
      <div>
        <h3>Arriving by ${esc(o.promise)}</h3>
        <p class="co-mute">${esc(o.to)}<br>${esc(o.city)} ${esc(o.pin)}</p>
        ${o.gst?'<p class="co-mute">GST invoice will be issued to your billing address.</p>':''}
      </div>
      <div>
        ${o.items.map(l=>`<div class="co-line">
          <div class="co-line-im">${art({id:l.id, h:l.h, sw:l.sw})}<span class="co-qty">${l.q}</span></div>
          <div><div class="co-line-t">${esc(l.t)}</div>
            <div class="co-line-v">${[l.colour,l.size].filter(Boolean).map(esc).join(' / ')}</div></div>
          <div class="co-line-p">${inr(l.price*l.q)}</div></div>`).join('')}
        <dl class="co-cost">
          <div><dt>Subtotal</dt><dd>${inr(o.sub)}</dd></div>
          ${o.disc?`<div class="co-save"><dt>Discount</dt><dd>−${inr(o.disc)}</dd></div>`:''}
          <div><dt>Shipping</dt><dd>${o.ship?inr(o.ship):'<span class="co-free">Free</span>'}</dd></div>
          <div class="co-total"><dt>Total</dt><dd>${inr(o.total)}</dd></div>
        </dl>
      </div>
    </div>
    <a class="co-btn" href="#/c/women">Continue shopping</a></div>`;
}

/* ── Wiring ───────────────────────────────────────────────────────────────── */
if(typeof document !== 'undefined'){
  const coOn = ()=>location.hash.startsWith('#/checkout');

  document.addEventListener('input', (e)=>{
    const k = e.target.dataset?.co;
    if(!k) return;
    CO[k] = e.target.value;
    coSave();
    // Re-render only where a keystroke changes something beyond its own field:
    // the PIN unlocks shipping methods and the express option. Re-rendering on
    // every keystroke would take focus away mid-word.
    if(k === 'pin' && (CO.pin.length === 6 || CO.pin.length === 5)){
      const at = e.target.selectionStart; render();
      const el = document.getElementById('co-pin');
      if(el){ el.focus(); try{ el.setSelectionRange(at, at); }catch(_){} }
    }
  });

  document.addEventListener('change', (e)=>{
    const t = e.target;
    if(t.dataset?.co === 'state' || t.dataset?.co === 'country'){ CO[t.dataset.co] = t.value; coSave(); return; }
    if(t.dataset?.coCk){ CO[t.dataset.coCk] = t.checked; coSave(); render(); return; }
    if(t.dataset?.coShip){ CO.ship = t.dataset.coShip; coSave(); render(); return; }
    if(t.dataset?.coPayOpt){ CO.pay = t.dataset.coPayOpt; coSave(); render(); return; }
    if(t.dataset?.coBill !== undefined && t.dataset.coBill !== ''){ CO.billSame = t.dataset.coBill==='1'; coSave(); render(); return; }
  });

  document.addEventListener('click', (e)=>{
    const t = e.target.closest('[data-co-apply],[data-co-apply-offer],[data-co-unapply],[data-co-pay],[data-co-sim],[data-co-go]');
    if(!t) return;
    if(t.hasAttribute('data-co-go')){ location.hash = '#/checkout'; return; }
    if(t.hasAttribute('data-co-apply-offer')){ CO.applied = Object.assign({}, CO_OFFER); CO.discount=''; coSave(); render(); return; }
    if(t.hasAttribute('data-co-unapply')){ CO.applied = null; coSave(); render(); return; }
    if(t.hasAttribute('data-co-apply')){
      const code = (CO.discount||'').trim().toUpperCase();
      CO.applied = code === CO_OFFER.code ? Object.assign({}, CO_OFFER) : null;
      CO.badCode = code && !CO.applied ? code : '';
      coSave(); render(); return;
    }
    if(t.hasAttribute('data-co-pay')){ coPayNow(); return; }
    if(t.hasAttribute('data-co-sim')){ coPlace('razorpay'); return; }
  });
}
