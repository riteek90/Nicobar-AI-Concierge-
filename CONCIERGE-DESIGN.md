# Gifting Concierge — design specification

> ## SUPERSEDED IN PART — read this first.
>
> This document specified a **three-screen form** at `#/concierge`: pick a relationship,
> pick an occasion, pick a budget, receive baskets. That form no longer exists. The
> concierge is now a **natural-language panel that lives at platform level**
> (`concierge-chat.js`), covering the whole 1,397-product catalogue rather than the 485
> gifting pieces alone.
>
> **What survived, unchanged and still authoritative below:** the recommender. The scoring
> terms (§2), the greedy composer with its type-and-swatch diversity constraints (§3.6),
> the basket score, and the rationale writer are the same code, still in `concierge.js`,
> still covered by `tools/sweep.js` at 13,699 baskets. None of it ever assumed a form — it
> only needed a brief, and `gcBriefFrom()` now assembles that brief from conversation.
>
> **What is gone:** `gcIntake1/2/3`, the pill chrome, the crumb, the thinking dwell, the
> eight view states, and the route itself. `#/concierge` redirects into the chat with
> gifting primed. §1, §3.1–3.5 and §3.7–3.10 describe that removed surface and are kept
> only as the record of why those choices were made.
>
> **Two amendments the rewrite forced**, both in `gcRationale`. A form guaranteed a
> register and an occasion because it would not proceed without them; a conversation does
> not. The register clause printed *"Every piece leans null, the way you asked"* and the
> relationship clause *"usually right for a undefined"*. Each clause is now conditional on
> the term that earns it — the rule §4's relationship clause already followed, extended to
> the rest. 2,100 rationales across 1,050 briefs now leak nothing.
>
> **One correction to §0.** That table reports `Filterlength_`, `Filteroccasion_` and
> friends as near-absent. They are not: `data/products.json` truncates `tags` to the first
> eight alphabetically, which cuts every prefix sorting after `Filterclass_`.
> `tools/build-facets.py` reads the catalogue spreadsheet instead and recovers them —
> class 99.9%, colour 93.6%, material 96.2%, pattern 53.7%, length 46.2%, occasion 43.0%,
> fit 39.9%, sleeve 37.4%. That uneven coverage is exactly what the hard/soft filter split
> in `concierge-search.js` exists to handle.

> **Amendments since first build.** This document is the design as specified; four things
> in it are no longer what ships. Read `concierge.js` as the authority where they conflict.
>
> 1. **§0 / §3.4 — Menswear is not empty.** 20 gifting products carry `CATEGORY_Gifts For Him`;
>    guarded against type, 18 are real. `no_match` is now bound by category *and* budget, and the
>    one genuinely empty cell in the 5×4 grid is Menswear + Under ₹3,000.
> 2. **§2 — the price and relationship terms are now implemented.** They were specified here and
>    omitted from the first build, which is why ₹300 socks ranked into ₹10,000 baskets and why the
>    relationship answer changed nothing. Live weights are
>    `3.0 occasion + 2.0 register + 2.0 relationship + 1.5 price + 0.5 gift`. `gcCompose` also
>    gained a lower price bound per pick, symmetric with the existing `alloc` ceiling — the score
>    term alone loses to a piece that maxes occasion and register.
> 3. **§3.10 — the `timeout` state is gone.** It was never a real wall clock; assembly runs in
>    under 2 ms and the state fired on a hash of the brief, on ~4% of briefs. A failure state that
>    cannot be earned is worse than no failure state.
> 4. **§4 — the relationship clause in the rationale is now conditional.** It prints only when the
>    relationship term actually moved the basket, so the copy never claims a fit the ranking
>    did not produce.
> 5. **§2/§3.6 — the shortlist is six deep and genuinely ranked.** The basket score specified in
>    §2 was never built either, so baskets came back in the order the greedy composer happened to
>    assemble them, and confidence then truncated that to three, two or one. `gcBasketScore` now
>    orders them and confidence only chooses the register. Up to six show, split into
>    *Closest to your brief* and *Also worth considering* at the widest score gap. A piece may
>    anchor at most two sets, and only once every fresh combination has failed — the twelve-product
>    Womenswear pool cannot otherwise reach more than two ideas. 65% of briefs now reach six;
>    Womenswear and Jewellery under ₹3,000 reach two to four, which is the range, not a setting.
>
> `tools/sweep.js` runs all 2,800 expressible briefs and asserts the invariants below.

Route: `#/concierge`. Full page, rendered into `#app` by the existing router in `app.js`.
This is an integration layer. Everything below is built from the existing `<style>` block in
`index.html` and the existing render helpers in `app.js`. Three new classes are introduced; a
fourth is permitted by budget and deliberately not spent.

---

## 0. Facts about the catalogue this design is built on

These were measured from `data/products.json`. Every reachability claim below depends on them,
so the build must not assume otherwise.

| Fact | Value | Consequence for the design |
|---|---|---|
| Gifting pool | 485 products, `sec === ['gifting']` and nothing else | Section membership carries no category signal. Category must be derived from `p.ty`. |
| Silhouette spread | 480 of 485 resolve to `SIL.object` via `silFor()` | Tiles are the same shape. Never show a wall of them. |
| Swatch spread | 17 distinct `p.sw`; `#B99757` on 181, `#B08D6A` on 174, `#B4A896` on 65 | 420 of 485 tiles are gold or tan. Colour cannot be relied on to differentiate either. |
| Stock | `p.stk === 1` on 476 of 485; zero products are out of stock | `.oos` never fires from the data. Scarcity is real: one of each. |
| Menswear | 0 products carry any `Men` tag | `Menswear` is a guaranteed `no_match`. This is true, and the design says so. |
| Apparel | 12 products total (scarves, totes, socks, one gift set) | `Womenswear` is thin, not empty — a `results_tentative` source. |
| Jewellery | 94 products, cheapest ₹1,150, none under ₹1,000 | Jewellery at the lowest budget is assemblable but poorly matched — a `below_floor` source. |
| Prices | min ₹300, median ₹2,450, p75 ₹4,000, 7 items ≥ ₹10,000 | Budget must apply to the **basket total**, not the piece. |
| Occasion signal | `CATEGORY_Festive` 68, `CATEGORY_Birthday` 82, `CATEGORY_Housewarming` 68, `CATEGORY_Wedding` 41 | Occasion is a real scoring signal, not a fabricated one. |
| Sizes | 417 of 485 carry a size list, usually one dimensional value (`8 x 8 x 7 Cm`) | Adding to bag uses `p.sz[0]` when present, `null` otherwise. Never ask the shopper for a size. |

### Category derivation (build must use exactly this)

```
jewellery : p.ty in {Earrings, Necklaces, Bracelets, Charms & Pendants, Jewelry}          →  94
apparel   : p.ty in {Apparel & Accessories, Scarves, Luggage & Bags}                      →  12
unclassed : p.ty in {'', shop-bundle}                                                     →  38
home      : everything else                                                               → 341
menswear  : (no rule — nothing qualifies)                                                 →   0
```

`Womenswear` maps to `apparel`. `Menswear` maps to the empty set. `Let us decide` applies no
category filter and includes `unclassed`.

---

## 1. The three design problems, and the answers

**(a) Three steps of form in a site with no forms.**
The answer is that it is not presented as a form. It is presented as the PDP right-hand column.
The PDP already asks the shopper two questions — *Colour* and *Size* — using `.opt` / `.opt .lab`
/ `.opts` / `.sz`, then closes with a full-width black `.add`. The concierge asks two questions per
screen with exactly those classes and closes with exactly that button. Concretely:

- Never more than two `.opt` groups on a screen. The PDP has two.
- Every question label is `.opt .lab` — 12px caps, `--ls-caps`, `--ink-2`. Same as `COLOUR —` and `SIZE`.
- Every answer is a `.sz` button. Sixteen of them across three screens, all one class.
- The primary action is `.add`, and when it is disabled it *says what is missing* — `Choose a
  relationship`, `Choose an occasion`, `Choose a budget` — the same behaviour as the PDP's
  `Select a size`. The shopper has met this button before.
- Orientation is a `.crumb`, the site's only wayfinding idiom. No stepper dots, no progress bar,
  no percentage. Those do not exist on this site and would announce the feature as a bolt-on.
- No fieldsets, no asterisks, no red, no floating labels, no "required" markers.

**(b) Nine near-identical tiles.**
Three defences, in order of force:

1. **A text cell inside the grid.** Each basket is one `.grid`. Cell 1 is the basket's rationale
   (`.gc-note`, new class 2). Cells 2–4 are `card(p)`. So the leftmost thing on every basket row is
   prose, and the tile rhythm is broken three times down the page.
2. **Small baskets, hard diversity.** A basket is 3 pieces, dropping to 2 when 3 cannot be
   assembled cleanly. Within a basket, all `p.ty` must differ **and** all `p.sw` must differ —
   this is a hard constraint; if it cannot be met with 3, the basket becomes 2 pieces. Page-wide,
   no `p.sw` may appear more than twice (soft; relaxed only when the candidate pool has fewer than
   5 distinct swatches).
3. **Ragged edges are free.** `.card` has no background of its own — only `.thumb` carries
   `--studio`. A 2-piece basket leaves an empty trailing grid cell that is literally invisible.
   No spans, no fillers, no layout hacks.

The uniform `Gift box` `.badge` that `card(p)` stamps on every gifting product is left alone and
reframed: nine identical badges read as *these all arrive boxed*, which is the gifting promise. It
is the one piece of sameness that works for us.

**(c) `no_match` and `below_floor` are answers, not errors.**
There is no menswear gifting. There is no well-matched wedding jewellery under ₹3,000. The
concierge says so in a sentence and names the one answer worth changing. No apology, no
exclamation, no "Oops", no suggestion that the shopper did something wrong. Both states get the
same visual weight as a result — `.empty` at 70px padding, centred, `--ink-2` — not a smaller,
sadder treatment.

---

## 2. Recommender — the contract that makes 16 states reachable

Not UI, but the states cannot be verified without it. All of it runs locally over `PRODUCTS`.

**Hard filters** (a piece is a candidate or it is not):
- Category, unless `Let us decide`.
- Basket **total**: `≤ 3000 / ≤ 5000 / ≤ 10000 / ≥ 10000` for the four bands.

**Piece score, 0–100:**

| Term | Points |
|---|---|
| Occasion tag exact (`CATEGORY_Festive` etc. matching the answer) | 30 |
| Occasion `Something else`, or piece carries `Best_gift` / `Category_Gift Box` | 12 |
| Register fit (see below) | 25 full / 10 partial / 0 |
| Register answer is `Not sure` | 18 flat, so it neither helps nor punishes |
| Gift signal: `Campaign_Comesinbox`, `Campaign_giftwrap`, `Filterclass_Gift Sets` | 15 |
| Price fit: piece price within 25–55% of the band cap | 0–20 sliding |
| Relationship affinity | 0–10 |

**Register fit:** *Understated* — `p.sw` in `{#B4A896, #EDE6D8, #F2EFE9, #B9B7B2, #8C8880}` or
`p.mat` contains wood / ceramic / linen / cotton. *Colour-forward* — `p.co` contains `Multi`, or
`swatchOf(p.co[0])` is one of the saturated CMAP entries. *Craft-led* — `p.mat` contains brass /
glass / marble, or `p.tags` contains any `COLLECTION_` tag.

**Relationship affinity:** `Client or corporate` and `Someone I don't know well` add 10 to home /
serveware / barware and subtract 10 from jewellery. `Partner` adds 10 to jewellery. Others add 5
to anything carrying an occasion tag.

**Basket score** = mean piece score, `+10` if all `ty` distinct, `+5` if ≥2 pieces carry the
answered occasion tag.

**Outcome:**

| Condition | State |
|---|---|
| 0 baskets assemblable | `no_match` |
| Assembler exceeds 900 ms wall clock or 4,000 combination trials | `timeout` |
| ≥3 baskets and top basket score ≥ 62 | `results_confident` (3 shown) |
| 2 baskets, or ≥3 baskets with top score 44–61 | `results_tentative` (2 shown) |
| ≥1 basket, top score < 44 | `below_floor` (1 shown, unranked) |

**Worked reachability** — each of these is a real path a shopper can walk:

- `results_confident` — Sibling / Birthday / Under ₹5,000 / Craft-led / Let us decide.
- `results_tentative` — Friend / Something else / Above ₹10,000 / Not sure / Let us decide. Only
  7 pieces sit above ₹10,000 individually and the band's totals bind hard; two baskets survive.
- `below_floor` — Colleague / Wedding / Under ₹3,000 / Colour-forward / Jewellery. 23 jewellery
  pieces are under ₹3,000; none is wedding-tagged; register scores near zero.
- `no_match` — any brief with `Menswear`.
- `timeout` — the tightest combinations (`Above ₹10,000` + `Jewellery` + `Understated`) exhaust the
  trial budget searching for a swatch-distinct triple.
- `oos_notice` — add a basket, then change one recap answer and re-run. Stock is 1 per piece, so a
  piece now in `CART` is genuinely unavailable and the basket rebuilds around it.

**Basket names** are descriptive, not invented poetry. A small lookup keyed on the basket's
dominant `p.ty` and material: `The brass table`, `Tea, at length`, `Something to light`, `For the
new place`, `Small and worn daily`, `Glass and water`, `The desk`, `Board and knife`, `To be
unwrapped slowly`, `Plain and useful`. Fall back to `Three pieces` / `Two pieces`.

---

## 3. Screen-by-screen anatomy

Shared page furniture, unless a state says otherwise:

- Shell is `.gc` (new class 1) — a narrow centred column. Results-bearing states use `.plp` instead.
- First element is always a `.crumb`.
- Headings are `h1` — inherits `--ff-dis` at weight 400 from the global `h1,h2,h3` rule, sized by
  the existing `.pdp h1{font-size:30px}` rule (see §5 for how that is reached without a new class).
- Sub-headings and helper text are `.tax` (13px, `--ink-3`) — the PDP's small-note class.
- Terminal or contentless screens are one `.empty`.

---

### 3.1 `intake_1` — who it is for

**Purpose.** Two answers: a name we can address the shortlist with, and the relationship that sets
affinity. Also the moment the feature has to look native, so it is deliberately spare.

**Layout, top to bottom:**

| # | Element | Class / function |
|---|---|---|
| 1 | `Gifting · Step 1 of 3` | `.crumb` |
| 2 | Heading — `Gifting concierge` | `h1` |
| 3 | Intro paragraph | `p` at `--ink-2`, `max-width:60ch` (the `.plp-head p` idiom) |
| 4 | Label `WHO IS IT FOR` | `.opt` > `.lab` |
| 5 | Text input, placeholder `First name` | `.fld` (new class 3) |
| 6 | Helper line | `.tax` |
| 7 | Label `YOUR RELATIONSHIP` | `.opt` > `.lab` |
| 8 | 7 chips | `.opts` > `button.sz[aria-pressed]` |
| 9 | Primary action | `button.add` |

Chips, in order: `Partner` · `Parent` · `Sibling` · `Friend` · `Colleague` · `Client or corporate` ·
`Someone I don't know well`. They wrap in `.opts`; the last one is long and that is fine — `.sz`
has `min-width:48px` and horizontal padding only.

The name is **optional**. `.add` enables on a relationship alone.

---

### 3.2 `garbled` — variant of `intake_1`

Fires when the name field, trimmed and non-empty, fails
`/^\p{L}[\p{L}\s'.\-]{0,23}$/u` — pasted order numbers, URLs, emoji, digits, a single character, a
paragraph. Checked only when `.add` is pressed, never on keystroke.

**Deltas from `intake_1`:**
- One `.tax` note inserted directly beneath the input (element 6 is replaced, not appended to).
- Nothing else changes. No colour change, no border change, no icon, no shake.
- The note is removed the instant the input's value changes.
- Pressing `.add` a second time with the field unchanged **proceeds**. The brief is accepted without
  a name; every downstream screen omits the name rather than substituting a placeholder.

Refusing to block is the point. The concierge does not hold a shopper hostage over a text field.

---

### 3.3 `intake_2` — the occasion

| # | Element | Class / function |
|---|---|---|
| 1 | `Step 1 · Step 2 of 3`, with `Step 1` as a link back | `.crumb` (the PDP's `<a> · text` pattern) |
| 2 | Heading — `The occasion` | `h1` |
| 3 | `For Riya · Sibling` (or `Sibling` alone if no name) | `.tax` |
| 4 | Label `OCCASION` | `.opt` > `.lab` |
| 5 | 5 chips | `.opts` > `button.sz` |
| 6 | Label `WHEN IS IT` | `.opt` > `.lab` |
| 7 | Date input | `.fld` |
| 8 | Helper line | `.tax` |
| 9 | Primary action | `button.add` |

Chips: `Festive` · `Birthday` · `Housewarming` · `Wedding` · `Something else`.
Date is optional; `min` is today. It exists only so the consent step has something to offer.

---

### 3.4 `intake_3` — budget, register, where to look

Three `.opt` groups — one more than the PDP shows. Accepted, because splitting into a fourth screen
would cost more than the extra group does, and all three are single-row chip sets.

| # | Element | Class / function |
|---|---|---|
| 1 | `Step 2 · Step 3 of 3` | `.crumb` |
| 2 | Heading — `Three last things` | `h1` |
| 3 | `Budget, register, and where to look.` | `.tax` |
| 4 | Label `BUDGET` + 4 chips + helper | `.opt` / `.lab` / `.opts` / `.sz` / `.tax` |
| 5 | Label `REGISTER` + 4 chips | same |
| 6 | Label `WHERE TO LOOK` + 5 chips | same |
| 7 | Primary action | `button.add` |

Budget: `Under ₹3,000` · `Under ₹5,000` · `Under ₹10,000` · `Above ₹10,000`.
Register: `Understated` · `Colour-forward` · `Craft-led` · `Not sure`.
Where to look: `Let us decide` · `Womenswear` · `Menswear` · `Home` · `Jewellery`.

**`Menswear` is not disabled**, though it always returns nothing. A strike-through would hide the
fact behind a UI state; a sentence on `no_match` tells the shopper something true about the range.
That is the better answer and it is a deliberate decision, not an oversight.

---

### 3.5 `thinking`

**Purpose.** The recommender genuinely runs here. Minimum dwell 700 ms so the transition is legible;
hard budget 900 ms before `timeout`.

| # | Element | Class |
|---|---|---|
| 1 | `Gifting · Reading the catalogue` | `.crumb` |
| 2 | Two lines of text | one `.empty`, second line wrapped in `.tax` |

No spinner, no bar, no percentage, no elapsed time. The piece count in the copy is read from
`PRODUCTS.filter(p => p.sec.includes('gifting')).length`, not hard-coded.

---

### 3.6 `results_confident`

**Purpose.** Three assembled baskets, ranked, with the reasoning visible but folded away.

**Shell is `.plp`**, not `.gc` — this page carries `.grid`s and wants the full `--maxw`.

| # | Element | Class / function |
|---|---|---|
| 1 | `.plp-head` > `h1` — `Three ideas for Riya` | `.plp-head` |
| 2 | `.plp-head` > `p` — confidence register A | `.plp-head p` |
| 3 | Brief recap: six pills, each with a `×` | `.chips` > `span.chip` + `button` — identical markup to the PLP's active-filter chips |
| 4 | `Start again` | `button.chip` (the `#clrall` pattern) |
| 5–7 | Three basket modules | see below |
| 8 | Footer actions | `button.chip` `Talk to a person` · `a.chip` `See all gifting` → `#/c/gifting` |

**Basket module** (repeated):

```
.bar
   span.n     — "One of three — The brass table"
   span.n     — "₹4,850 · 3 pieces"
.grid
   div.gc-note
        .crumb      — "WHY THIS"
        p           — two sentences, --ink-2, 15px
        .acc > details > summary "What's inside"
                    → ul of the pieces, each "Name — ₹price" via esc() and inr()
        button.add  — "Add this basket"
   card(p1)  card(p2)  card(p3)      ← app.js card(), unmodified
```

`.bar` gives the module its top and bottom hairline, its caps label on the left and its total on the
right, at zero cost — it is the PLP's count/sort bar doing a second job.

Tiles are `card(p)` verbatim, so they carry the `Gift box` badge, the real price via `inr()`, and
the `.sws` colour dots. They keep `data-go`, so a click is a normal navigation to `#/p/{handle}`.

---

### 3.7 `results_tentative` — variant of `results_confident`

**Deltas only:**
- Two basket modules, not three.
- `h1` and `p` use confidence register B.
- `.bar` left label reads `One of two — …`.
- Everything else identical.

---

### 3.8 `below_floor` — variant of `results_confident`

**Deltas only:**
- One basket module.
- `h1` and `p` use confidence register C.
- `.bar` left label carries **no rank and no name** — it reads `A set, within your budget`. Naming a
  basket implies we chose it for a reason; we did not.
- `.gc-note`'s `.crumb` reads `WHAT THIS IS` rather than `WHY THIS`, and the paragraph states the
  gap plainly instead of arguing for the pieces.
- The `.acc` summary reads `What's inside` as usual, and a second `details` is added:
  `What we couldn't match` → a short list of the answers that found nothing.
- `.add` still present and enabled. The set is real and buyable; we are only declining to call it a
  recommendation.

---

### 3.9 `no_match`

**Purpose.** Zero baskets. Say why, in one sentence, and name the single answer worth changing.

**Shell is `.gc`.**

| # | Element | Class |
|---|---|---|
| 1 | `Gifting · No result` | `.crumb` |
| 2 | Recap pills | `.chips` > `.chip` (with `×`, same as results) |
| 3 | Statement + explanation | one `.empty`, explanation in a `p` |
| 4 | Actions | `button.chip` `Change that answer` · `button.chip` `Talk to a person` · `a.chip` `See all gifting` |

`Change that answer` returns to the step that owns the binding constraint, with that field cleared
and every other answer intact.

---

### 3.10 `timeout`

**Purpose.** The assembler exhausted its budget. Nothing was lost; say that.

**Shell is `.gc`.** Same skeleton as `no_match` with these deltas:
- `.crumb` reads `Gifting · Stopped`.
- `.empty` carries the timeout copy.
- Primary action is `button.add` `Try again` (re-enters `thinking` with the same brief), then
  `button.chip` `Loosen the budget` → `intake_3` with the budget field cleared, then
  `button.chip` `Talk to a person`.

No elapsed-time readout, no retry counter, no error code.

---

### 3.11 `oos_notice` — variant of any results state

**Trigger.** Every gifting piece has `stk === 1`. When a shortlist is rebuilt — after a recap edit,
after a PDP round-trip, or on `returning` — any piece already present in `CART` is unavailable. The
assembler substitutes the next candidate that satisfies the basket's `ty` and `sw` distinctness.

**Deltas from the results state it sits on:**
- One extra `.bar` inserted directly above the first basket module:
  left `span.n` reads `ONE PIECE CHANGED` (or `TWO PIECES CHANGED`), right side holds the sentence
  naming what went and what took its place, at `--ink-2`.
- Nothing is red, nothing is dismissible, nothing overlays. It is a line of the page.
- If a substitution cannot be found, that basket drops from 3 pieces to 2 and the `.bar` says so.

---

### 3.12 `handoff`

**Purpose.** Hand the brief to a person. Reuses the bag drawer's geometry exactly — same edge, same
`min(408px,100%)` width, same `.26s cubic-bezier(.4,0,.2,1)` transform, same `#scrim`.

**Build instruction:** do not author a second drawer. Extend the two existing selectors so the
concierge panel is the same object:

- `#cart{…}` → `#cart,#gcpanel{…}`
- `#cart.on{transform:none}` → `#cart.on,#gcpanel.on{transform:none}`

Zero new declarations, zero new classes. `#gcpanel` is a sibling `<aside>` of `#cart` in
`index.html` and shares `#scrim`; opening either adds `.on` to `#scrim`, and `#scrim` / Escape
closes whichever is open.

| # | Element | Class |
|---|---|---|
| 1 | `Talk to a person` + `Close` | `.cart-h` > `span.caps` + `button` |
| 2 | Hours line | `.cart-b` > `p` |
| 3 | `YOUR BRIEF` | `.crumb` |
| 4 | Six pills, no `×` | `.chips` > `span.chip` |
| 5 | Honest note about this build | `.tax` |
| 6 | `Copy the brief` | `.cart-f` > `button` (the existing checkout-button rule) |

Pressing the button writes the brief as plain text to the clipboard and the label becomes `Copied`
for 2 seconds. That is a real action with no backend behind it, and the copy says as much.

---

### 3.13 `consent`

**Purpose.** Reached only after a basket is added. Adding calls the existing `drawCart()` and
`toggleCart(true)`, so the bag slides in over the page; the page beneath it has already switched to
`consent`, so closing the bag reveals it.

**Shell is `.gc`.**

| # | Element | Class |
|---|---|---|
| 1 | `Gifting · Added to bag` | `.crumb` |
| 2 | Heading — `Same date next year` | `h1` |
| 3 | Body paragraph | `p` at `--ink-2` |
| 4 | `Keep the note` | `button.add` |
| 5 | `No note` | `button.chip` |

If no date was given on `intake_2`, this state is skipped entirely and the flow goes straight to
`saved`'s sibling — a single `.empty` confirming the bag, with `Start another gift` and
`See all gifting`. The concierge does not ask for a date it already declined to require.

The stored note is `{name, relationship, occasion, date, budget, register, category, savedAt}` in
`localStorage['nb.gc.note']`. Nothing else.

---

### 3.14 `saved`

**Shell is `.gc`.** `.crumb` `Gifting · Noted`, then one `.empty` with the confirmation and a second
line in `.tax`, then `button.chip` `Start another gift` · `a.chip` `See all gifting`.

---

### 3.15 `declined` — variant of `saved`

**Deltas only:** `.crumb` reads `Gifting · Added to bag`; the `.empty` copy differs. Same two chips.
The offer is not repeated in this session or any later one for this occasion — declining is
recorded as `localStorage['nb.gc.declined']` holding the occasion key, and `returning` never fires
for it.

---

### 3.16 `returning`

**Purpose.** First screen shown on entering `#/concierge` when `localStorage['nb.gc.note']` exists
and its stored occasion has not been declined. Reachable by saving a note, navigating away, and
coming back.

**Shell is `.gc`.**

| # | Element | Class |
|---|---|---|
| 1 | `Gifting` | `.crumb` |
| 2 | Heading — `Riya's birthday, 14 March` | `h1` |
| 3 | Body paragraph | `p` at `--ink-2` |
| 4 | `LAST YEAR'S BRIEF` | `.opt` > `.lab` |
| 5 | Read-only echo of the six answers | `.opts` > `button.sz` — **every chip `disabled`**, the chosen one also `aria-pressed="true"` |
| 6 | `Start from this brief` | `button.add` |
| 7 | `Start fresh` · `Forget this note` | `button.chip` ×2 |

Element 5 is the only place `.sz:disabled` is used, and it is used for what it means: these are
answers, and they are not currently yours to change. `Forget this note` clears the localStorage key
and drops through to `intake_1`. It is a control the shopper needs, not a reviewer's switch.

---

## 4. Copy deck

Literal strings. `{name}`, `{n}`, `{date}` etc. are interpolated; every interpolation of shopper or
product text passes through `esc()` and every price through `inr()`.

### intake_1
- Crumb: `Gifting · Step 1 of 3`
- H1: `Gifting concierge`
- Intro: `Six questions across three screens. We'll read the gifting range and put forward two or three ideas — whole gifts, not single pieces.`
- Label: `WHO IS IT FOR`
- Placeholder: `First name`
- Helper: `Optional. Only used to address the shortlist, and it stays in this browser.`
- Label: `YOUR RELATIONSHIP`
- Chips: `Partner` `Parent` `Sibling` `Friend` `Colleague` `Client or corporate` `Someone I don't know well`
- Button enabled: `Continue`
- Button disabled: `Choose a relationship`

### garbled
- Inline note under the field: `We can't read that as a name. Correct it, or press continue again and we'll leave the name out.`
- On the second press the flow continues and every later screen omits the name. No further note.

### intake_2
- Crumb: `Step 1` `·` `Step 2 of 3`
- H1: `The occasion`
- Sub: `For {name} · {relationship}` — without a name: `{relationship}`
- Label: `OCCASION`
- Chips: `Festive` `Birthday` `Housewarming` `Wedding` `Something else`
- Label: `WHEN IS IT`
- Helper: `Optional. Used once, at the end, to offer you a note for next year.`
- Inline note if the date is in the past: `That date has gone. Leave it blank, or set next year's.`
- Button enabled: `Continue`
- Button disabled: `Choose an occasion`

### intake_3
- Crumb: `Step 2` `·` `Step 3 of 3`
- H1: `Three last things`
- Sub: `Budget, register, and where to look.`
- Label: `BUDGET`
- Chips: `Under ₹3,000` `Under ₹5,000` `Under ₹10,000` `Above ₹10,000`
- Helper: `This is the total for the gift, not the price of each piece.`
- Label: `REGISTER`
- Chips: `Understated` `Colour-forward` `Craft-led` `Not sure`
- Label: `WHERE TO LOOK`
- Chips: `Let us decide` `Womenswear` `Menswear` `Home` `Jewellery`
- Button enabled: `See the shortlist`
- Button disabled: `Choose a budget`

### thinking
- Crumb: `Gifting · Reading the catalogue`
- Line 1: `Going through {n} gifting pieces.`
- Line 2 (`.tax`): `Looking for two or three sets that hold together at your budget.`

### The three confidence registers

**A — confident** (`results_confident`)
- H1: `Three ideas for {name}` — without a name: `Three ideas`
- Body: `All three sit inside your budget and lean the way you asked. Any of them would do the job; they differ in temperament, not in quality.`

**B — tentative** (`results_tentative`)
- H1: `Two we'd put forward`
- Body: `The range is thinner than we'd like on this combination, so this is two ideas rather than three. Both are honest fits. Neither is obvious, and we'd not argue hard for either over the other.`

**C — too low to rank** (`below_floor`)
- H1: `Nothing we'd rank`
- Body: `We can put a set together inside your budget, but nothing in the gifting range answers this brief well enough for us to call it a recommendation. Here it is anyway, as a starting point rather than an answer.`

### Results — shared strings
- Recap chip label format: `{value}` with a `×` button; `title` attribute is the field name.
- `Start again`
- Basket `.bar` left, confident: `One of three — {basket name}` / `Two of three — …` / `Three of three — …`
- Basket `.bar` left, tentative: `One of two — {basket name}`
- Basket `.bar` left, below_floor: `A set, within your budget`
- Basket `.bar` right: `{inr(total)} · {k} pieces`
- `.gc-note` crumb: `WHY THIS` — on `below_floor`: `WHAT THIS IS`
- `.acc` summary: `What's inside`
- `.acc` second summary, below_floor only: `What we couldn't match`
- Basket CTA: `Add this basket`
- Footer chips: `Talk to a person` · `See all gifting`

Rationale paragraphs are assembled from the brief and the pieces, never canned. Pattern, two
sentences: *what holds the set together*, then *why it suits the person*. For example —
`Brass, glass and a wooden board — three materials, one table. It reads as considered without being
personal, which is usually right for a colleague.` On `below_floor` the pattern changes to: *what
this set is*, then *what it does not do*. For example — `Two pieces of jewellery under ₹3,000, both
in stock. Neither is made for a wedding, and neither is colour-forward, so treat this as the
catalogue's nearest offer rather than ours.`

### oos_notice
- `.bar` left: `ONE PIECE CHANGED` / `TWO PIECES CHANGED`
- `.bar` right, substituted: `{gone} is in your bag already and we hold one of each, so we've put {replacement} in its place.`
- `.bar` right, no substitute: `{gone} is in your bag already and we hold one of each. That basket is two pieces now.`

### no_match
- Crumb: `Gifting · No result`
- Statement: `No gift here answers that brief.`
- Explanation, category-bound: `We hold no menswear in the gifting range at all — it's home, jewellery and a handful of accessories. Change that one answer and we'll have something to work with.`
- Explanation, budget-bound: `Nothing in {category} adds up to a set at {budget}. The nearest we could work with is {nearest band}.`
- Explanation, both: `Nothing in {category} adds up to a set at {budget}, and the range is thin there to begin with. Either answer is worth changing.`
- Chips: `Change that answer` · `Talk to a person` · `See all gifting`

### timeout
- Crumb: `Gifting · Stopped`
- Statement: `We didn't get there in time.`
- Explanation: `The search ran long on this combination, so we stopped it rather than leave you waiting. Your answers are still here — nothing needs redoing.`
- Button: `Try again`
- Chips: `Loosen the budget` · `Talk to a person`

### handoff
- Header: `Talk to a person`
- Close: `Close`
- Hours: `The gifting team answers Monday to Saturday, 9:30 to 17:30 IST.`
- Crumb: `YOUR BRIEF`
- Note: `This is a study build, so nothing can be sent from here. The brief is yours to copy and take with you.`
- Button: `Copy the brief` → on success, `Copied` for 2 seconds, then back.

### consent
- Crumb: `Gifting · Added to bag`
- H1: `Same date next year`
- Body: `{name}'s {occasion} falls on {date}. We can keep a note of it in this browser. The next time you open the concierge, we'll raise it before anything else. Nothing is sent to you — there is no email and no message, and the note never leaves this device.`
- Without a name: `That {occasion} falls on {date}. We can keep a note of it in this browser…` (rest identical)
- Button: `Keep the note`
- Chip: `No note`

### saved
- Crumb: `Gifting · Noted`
- Statement: `Noted — {name}'s {occasion}, {date}.`
- Second line: `We'll raise it the next time you open the concierge. You can remove it then.`
- Chips: `Start another gift` · `See all gifting`

### declined
- Crumb: `Gifting · Added to bag`
- Statement: `Left out.`
- Second line: `No note kept. Your bag is unchanged and ready when you are.`
- Chips: `Start another gift` · `See all gifting`

### no-date variant (consent skipped)
- Crumb: `Gifting · Added to bag`
- Statement: `In your bag.`
- Second line: `{k} pieces, {inr(total)}. Wrapped and boxed as one gift.`
- Chips: `Start another gift` · `See all gifting`

### returning
- Crumb: `Gifting`
- H1: `{name}'s {occasion}, {date}`
- Body: `You asked us to raise this. The brief last time was {relationship}, {register}, {budget}. We can pick it up from there, or start again — the range has moved since.`
- Label: `LAST YEAR'S BRIEF`
- Button: `Start from this brief`
- Chips: `Start fresh` · `Forget this note`

### Entry points
- Footer, `Reach us` column: turn the existing `<li>Gifting concierge</li>` into a link to `#/concierge`. Text unchanged.
- Gifting PLP head, when `sec === 'gifting'`: one `a.chip` below `.plp-head p` reading `Ask the gifting concierge`.
- No change to `#ann`, no new nav row entry.

### Voice rules the copy must hold to
No exclamation marks anywhere. No emoji. No `Oops`, `Sorry`, `Whoops`, `Uh oh`, `Great!`, `Perfect`,
`Awesome`. No second-person imperative hype (`Let's go`, `Get started`). No ellipsis as a
decorative pause. Contractions are fine — the site uses them. Sentences are short and declarative.
When the concierge cannot help, the sentence begins by saying so.

---

## 5. Component reuse map

| Element | Existing class / function | Modifier needed |
|---|---|---|
| Narrow page shell (12 of 16 states) | — | **new** `.gc` |
| Wide page shell (results, below_floor) | `.plp` | none |
| Results heading + register copy | `.plp-head`, `.plp-head h1`, `.plp-head p` | none |
| Step orientation, `WHY THIS`, `YOUR BRIEF` | `.crumb` | none |
| Screen heading | `h1` inside `.pdp`-scoped sizing → see note | wrap in `.gc`; add `.gc h1{font-size:30px}` as part of the `.gc` block, matching `.pdp h1` exactly |
| Sub-line, helper text, inline validation | `.tax` | none |
| Question grouping | `.opt` | none |
| Question label | `.opt .lab` | none |
| Chip row | `.opts` | none |
| **All 16 intake chips** | `button.sz` + `aria-pressed` | none |
| Read-only brief echo (`returning`) | `button.sz[disabled][aria-pressed]` | none |
| Primary action, every state | `button.add` | none — disabled state names what is missing |
| Secondary actions | `button.chip` / `a.chip` | none |
| Brief recap pills with `×` | `.chips` > `span.chip` + inner `button` | none — identical to PLP active filters |
| `Start again` | `button.chip` | the `#clrall` pattern |
| Basket header rule | `.bar` + `.bar .n` | none |
| Basket tile grid | `.grid` | none — 4-up; a 2-piece basket's empty cell is invisible |
| Product tile | `card(p)` from app.js | **unmodified** — keeps `data-go`, `.badge`, `inr()`, `.sws` |
| Tile artwork | `art(p)` / `silhouette(p,i)` | none |
| Swatch colour | `swatchOf(c)` | none |
| Prices | `inr(n)` | none |
| Escaping | `esc(s)` | mandatory on every interpolated string |
| Basket rationale cell | — | **new** `.gc-note` |
| Expandable rationale / contents | `.acc` > `details` > `summary` | none |
| Terminal & empty screens | `.empty` | none — works outside a grid; `grid-column:1/-1` is inert there |
| Text and date inputs | `select` rule | **new** `.fld`, added to the `select` selector |
| Human handoff panel | `#cart` geometry + `.cart-h` / `.cart-b` / `.cart-f` | extend selectors to `#cart,#gcpanel` — no new declarations |
| Scrim | `#scrim` + `.on` | none |
| Bag on add | `addToCart` shape, `drawCart()`, `toggleCart(true)`, `#bagn`, `.bagdot` | a concierge-specific add that pushes one `CART` line per piece using the existing line shape `{key,id,t,sw,colour,size,price,q}` with `size = p.sz[0] ?? null`, then calls `drawCart(); toggleCart(true)` |
| Router | `render()` + `hashchange` | add an `h[0]==='concierge'` branch |

---

## 6. New classes

Budget: four. **Three are spent.** The fourth is deliberately left unspent — every remaining need
was met by an existing class, and inventing a fourth to use the allowance would be the wrong trade.

### 6.1 `.gc` — the concierge column

```
.gc { max-width:62ch; margin:0 auto; padding:34px var(--gut) 80px }
.gc h1 { font-size:30px }
```

**Why no existing class works.** `.plp` is `max-width:var(--maxw)` — 1600px for two form fields.
`.pdp` is a two-column grid with a 56px gap. Neither yields a single readable column.

**Tokens and provenance.** `34px … 80px` is `.plp`'s vertical padding, copied. `var(--gut)` is the
site's horizontal gutter token. `62ch` uses the measure idiom the site already uses in
`.plp-head p{max-width:60ch}` — nudged to 62ch so a 7-chip row wraps to two lines rather than
three. `.gc h1{font-size:30px}` is `.pdp h1`'s value verbatim, so concierge headings and PDP
headings are the same size in the same display family.

### 6.2 `.gc-note` — the rationale cell inside a basket grid

```
.gc-note { padding:0 var(--gut) 18px 0; color:var(--ink-2); font-size:15px }
```

**Why no existing class works.** The cell sits inside `.grid`, whose only tenants today are `.card`
(a tile) and `.empty` (70px padding, centred, spans all columns). Neither is a left-aligned text
cell. `.grid` uses `--grid-gap:5px`, a full-bleed image gutter; text abutting a tile at 5px reads as
a rendering fault, so the cell must supply its own right-hand breathing room.

**Tokens and provenance.** `var(--gut)` on the right — the site's gutter. `18px` bottom is
`.card{padding-bottom:18px}` copied, so the note's baseline aligns with the tiles beside it.
`var(--ink-2)` and `15px` are `.acc p`'s exact values, the site's body-prose treatment.

### 6.3 `.fld` — text and date inputs

The `select` rule is extended, not duplicated:

```
select,.fld { font:inherit; font-size:var(--fs-caps); letter-spacing:var(--ls-caps);
              text-transform:uppercase; border:1px solid var(--line);
              background:transparent; padding:7px 10px }
.fld { min-width:26ch }
input.fld[type=text] { text-transform:none; letter-spacing:normal; font-size:var(--fs-body) }
```

**Why no existing class works.** There is no input styling on this site; the only bordered field is
`select`. The mandate is to copy it verbatim, and the first rule does exactly that — `.fld` adds no
new declaration to it.

**Two additions, both justified.** `min-width:26ch` gives the field a body-length target rather than
shrink-wrapping to its placeholder; `ch` is the site's measure unit. The `input.fld[type=text]`
override lifts the caps transform **for the name field only**, because the typed name is echoed
into an `h1` and into the consent and saved copy — rendering a person's name in 12px uppercase with
`.10em` tracking misstates what the shopper typed and reads as a label, not a value. The date input
keeps the `select` treatment verbatim; a date is caps-neutral. This is the specification's one
documented departure from verbatim, and it is two properties on one element.

### 6.4 Unspent

No fourth class. Candidates considered and rejected: a basket-header class (`.bar` does it), a
progress indicator (foreign to the site), an error-message class (`.tax` does it, and the palette
has no error colour — see §7), a two-column results shell (`.plp` + `.chips` does it), a thinking
animation (nothing on this site animates except the drawer).

---

## 7. Theme conformance checklist

Every item is objectively checkable against the built markup and CSS.

**Type**
1. Body text and all UI chrome resolve to `var(--ff-ui)`. No `font-family` declaration in the
   concierge names a family directly.
2. Every `h1` in the concierge resolves to `var(--ff-dis)` at `font-weight:400`, inherited from the
   global `h1,h2,h3` rule. No concierge rule sets a heading weight.
3. **Weight mapping.** The only `font-weight` values that may appear anywhere in the concierge are
   `400` (`--fw-body`) and `600` (`--fw-strong`). No `300`, no `500`, no `700`, no `bold`, no
   `lighter`. `--fw-body` and `--fw-strong` are used by name wherever a weight is set.
4. Body copy is `font-size:var(--fs-body)` (16px) at `line-height:var(--lh-body)` (1.65),
   inherited from `body`. Secondary prose is 15px (the `.acc p` value); small notes are 13px (the
   `.tax` value). No other body sizes.
5. **Every uppercase label** — `.crumb`, `.opt .lab`, `.bar .n`, `.add`, `.caps`, `.cart-f button`,
   `#gcpanel` header — carries exactly `font-size:var(--fs-caps)` (12px),
   `letter-spacing:var(--ls-caps)` (.10em), `text-transform:uppercase`. No hand-tuned tracking.
6. Headings in `.gc` are 30px, matching `.pdp h1`. `.plp-head h1` on results stays at its own 30px
   with `.10em` tracking. No third heading size is introduced.

**Colour**
7. Exactly four ink colours appear: `--ink #1C1B1B`, `--ink-2 #424A54`, `--ink-3 #5B6670`,
   `--price #2D333D`. Every one is referenced as `var(--…)`. No literal hex for text, no `#000`,
   no `#333`, no `rgba()` text colour.
8. Prices rendered by `card(p)` inherit `--price` through `.pr`. Basket totals in `.bar` use
   `--ink`. No other colour touches a price.
9. `--maroon`, `--sun` and `--accent` appear **nowhere** in the concierge. They belong to the demo
   ribbon, the announcement bar, the hero and the bag dot.
10. **No error colour exists and none is invented.** Validation notes are `.tax` at `--ink-3`. There
    is no red, amber or green anywhere in the feature.
11. `--studio #F4F1EB` appears only where `art()` puts it, inside tiles.
12. The only filled state in the feature is `.sz[aria-pressed=true]` — `background:var(--ink)`,
    `color:var(--paper)`, `border-color:var(--ink)`. No other element inverts, tints or highlights.

**Line and edge**
13. Every border in the concierge is `1px solid var(--line)` (#E6E2DA). No other border width,
    style or colour. This covers `.sz`, `.chip`, `.fld`, `.bar`, `.acc details`, `.cart-h`,
    `.cart-f`.
14. No `border-radius` anywhere except the circular `.sws i` and `.co i` that already exist inside
    `card()`. No rounded chips, no rounded inputs, no pill buttons.
15. No `box-shadow` anywhere. The site has exactly one shadow, a `text-shadow` on `.tile h3`.

**Geometry**
16. Basket grids use `.grid` unaltered: `gap:var(--grid-gap)` (5px), `repeat(4,1fr)` at desktop,
    3-up under 1100px, 2-up under 760px.
17. Tiles keep `aspect-ratio:var(--card-ratio)` (372/569) via `.thumb`. No concierge rule overrides
    it.
18. Horizontal page padding is `var(--gut)` (28px) on `.gc`; results use `.plp`'s own 12px, unaltered.
19. `#gcpanel` matches `#cart` exactly: `width:min(408px,100%)`, `transform:translateX(100%)`,
    `transition:.26s cubic-bezier(.4,0,.2,1)`, `z-index:60`, sharing `#scrim` at `z-index:50`.

**Data**
20. Every rupee figure on screen is produced by `inr()`. No manual `₹` concatenation, no
    `toFixed`, no `toLocaleString` call outside `inr()`.
21. Every shopper-entered or catalogue-derived string interpolated into HTML passes through
    `esc()` — recipient name, product titles, basket names, colour names.
22. Product tiles are produced by calling `card(p)`. The function is not copied, forked or
    parameterised.

**Absences the reviewer should confirm**
23. No state switcher, no `?state=` parameter, no keyboard shortcut that jumps between states, no
    hidden debug panel, no `console.log` left in the concierge path.
24. No confidence number, percentage, score, star rating or match bar appears in the DOM — not in
    text, not in a `title`, not in a `data-` attribute rendered to the page.
25. No latency, timing or "took Xms" readout. No retry counter. No error codes.
26. No JSON, no object dumps, no event log, no fault-injection control.
27. No animation beyond the existing drawer transform. `thinking` has no spinner, bar or pulse.

---

## 8. Interaction rules

**Chip selection**
1. Every chip group is single-select. Clicking a chip sets `aria-pressed="true"` on it and `"false"`
   on its siblings.
2. Clicking the already-selected chip does **not** deselect it. Every chip group is a required
   answer, and a required answer cannot be un-answered — only changed. (The optional fields are the
   two typed ones.)
3. Chips are `<button type="button">`, focusable, activated by Enter and Space, and reachable in DOM
   order. `.opts` wraps; no horizontal scroll.
4. `.sz:disabled` is used in exactly one place: the read-only brief echo on `returning`. Category
   chips are never pre-disabled, including `Menswear` — see §3.4.

**Continue enablement**
5. `.add` is `disabled` until every required field on the current step has a value:
   step 1 → relationship; step 2 → occasion; step 3 → budget, register **and** category.
6. While disabled, the button's own label states the first missing answer (`Choose a relationship`,
   `Choose an occasion`, `Choose a budget`, then `Choose a register`, then `Choose where to look`).
   The label updates as answers land. This mirrors the PDP's `Select a size` exactly.
7. The disabled button uses the existing `.add:disabled` treatment (`background:var(--ink-3)`).
   No opacity fade, no pointer-events removal — it stays focusable and its label is the guidance.

**Validation timing**
8. Nothing validates on keystroke. Nothing validates on blur. Validation runs once, when `.add` is
   pressed, and only for fields that were actually filled in.
9. A validation note is a single `.tax` line inserted directly beneath the offending field. It is
   removed on the next `input` event on that field.
10. Two validations exist in the whole feature: the name pattern (§3.2) and a past date (§4). Both
    are advisory — a second press of `.add` proceeds regardless, dropping the unusable value.
11. Focus moves to the offending field on the first failed press, and to the step's `h1` on every
    successful step change.

**Back-navigation**
12. Steps 2 and 3 carry a `.crumb` link to the previous step. Answers are preserved in full; nothing
    is cleared by going back.
13. Steps do **not** push history entries. The browser's back button leaves `#/concierge` entirely,
    which is how back behaves everywhere else on this site. Step navigation is in-page only.
14. From results, each recap `.chip`'s `×` returns to the step that owns that field, clears **only**
    that field, and leaves the rest intact. Pressing `.add` there re-enters `thinking`.
15. `Start again` clears the whole brief and returns to `intake_1`. It does not clear the bag and it
    does not clear a saved note.

**Persistence and the PDP round-trip**
16. The brief and the assembled shortlist live in a module-level `GC` object, mirrored to
    `localStorage['nb.gc']` on every state change. The shortlist is stored as arrays of product
    **ids**, not as regenerated results.
17. Clicking a tile navigates to `#/p/{handle}` via the existing `data-go` handler. Returning to
    `#/concierge` — by browser back or by any link — restores the **same** state, the **same**
    baskets, in the **same** order. The shortlist is never re-ranked on return, so nothing
    reshuffles under the shopper.
18. The one exception is `oos_notice`: on restore, any shortlisted piece now present in `CART` is
    unavailable (`stk === 1`) and is substituted, with the change announced (§3.11). This is the
    only circumstance in which a restored shortlist differs from the one the shopper left.
19. `STATE.pdp` is untouched by the concierge. Adding a basket does not go through the PDP's
    `addToCart`; it pushes one `CART` line per piece using the same line shape and then calls the
    existing `drawCart()` and `toggleCart(true)`.
20. The saved reminder (`localStorage['nb.gc.note']`) and the declined record
    (`localStorage['nb.gc.declined']`) survive a full reload and are independent of `nb.gc`.
    `Forget this note` removes the note key only.

**Drawer behaviour**
21. `#gcpanel` and `#cart` are mutually exclusive: opening one closes the other. Both share
    `#scrim`; clicking the scrim or pressing Escape closes whichever is open. Focus returns to the
    control that opened it.
22. Adding a basket opens `#cart` (existing behaviour) over the `consent` state. Closing the bag
    reveals `consent` already rendered beneath — no second transition, no flash of the old screen.

**Timing**
23. `thinking` holds for a minimum of 700 ms even if the assembler finishes sooner, so the
    transition is legible rather than a flicker.
24. The assembler is abandoned at 900 ms or 4,000 combination trials, whichever comes first, and
    the state becomes `timeout`. `Try again` re-runs it with the same brief and the same budget.
