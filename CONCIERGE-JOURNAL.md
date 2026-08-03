# The shopping concierge — how it came to be

This is a plain account of the work: where it started, the decisions made along the
way, the problems that surfaced and how they were fixed, what the system is today, and
why it is built the way it is. It is written for anyone picking this project up cold —
a future session, a colleague, or the person reading this a year from now who has
forgotten the details.

---

## 1. Where we started

The clone had a working storefront — real catalogue data, real product pages, a cart,
checkout. It also had a shopping concierge: a chat panel that could take a sentence and
turn it into search results. But it had three specific gaps, all discovered the same
way — by looking at real screenshots of it failing:

1. **It gave no reason.** A query like "blue kurta" returned a rail of thirty-five
   products with a bare count above them — "35 blue kurtas" — and nothing about why
   those were the right ones or what made them worth a look. `data/products.json`
   carried zero prose; the longest string in the whole file was 63 characters. The PDP
   pages the concierge could have drawn from didn't have that copy mapped anywhere in
   the clone either — it had been deliberately left out of the first build, with an
   honest note in the code saying so.

2. **It didn't sell the outfit.** A cross-sell engine already existed — a table saying
   which product classes pair with which ("Shirt" pairs with "Pants", "Trousers",
   "Shorts") plus a scorer for colour and price closeness — but it only rendered when a
   search returned exactly *one* product, which in practice was almost never. So a
   built, working feature sat completely invisible.

3. **It didn't understand real sentences.** This became visible late, from three
   screenshots of the concierge in actual use:
   - *"Anniversary gift for my husband under 5k"* → "I'm not sure I have that one."
   - *"Office party wear for men under 8k"* → "I'm not sure I have that one."
   - *"Anniversary gift for my husband?"* → eight homeware gift sets, confidently
     offered, including a bundle of serving bowls labeled "THE WHOLE LOOK."

   The reason was structural, not a copy problem. There was no API key configured on
   the machine, so every one of those queries had been running the **degraded keyword
   path** — a fallback that only recognizes a class, a colour, or a price if the exact
   catalogue word appears in the sentence. "Husband," "anniversary," and "office party"
   are none of those things, so two queries came back empty and the third matched the
   literal words "anniversary gift" against gifting product titles and answered with
   whatever it found, whether or not it made sense for a husband.

That third gap turned into the largest single piece of work, so most of this document
is about it.

---

## 2. The work, in the order it happened

### 2.1 Fixing the "why" — getting real copy into the system

The first request was to explain *why* a product was being shown, in the guest's own
words, using the phrase Nicobar itself uses on its product pages: "Why you'll love
this." That copy didn't exist anywhere in the clone's data.

**What we found on the live site:** two separate bodies of text per product. A long
description (the kind of paragraph you'd expect on a PDP), and a much shorter, punchier
"Why you'll love this" bullet list — 48 to 78 characters, already written in one-liner
form. The short one turned out to be exactly what was needed: honest, on-brand, and
already the right length for a line under a product rail.

**The scrape.** A new script, `tools/fetch-copy.py`, was written to pull both bodies of
text from Nicobar's own storefront:
- Descriptions come cheaply — one JSON endpoint returns 250 products a page, so the
  whole 1,397-product catalogue takes about seven requests.
- The "why" bullets are not available through any API; they only exist inside the
  product page's HTML, so they had to be fetched **one request per product** — nearly
  1,400 requests, paced at under one per second so as not to hammer a third party's
  server, with automatic backoff if it ever answered with a rate-limit response, and
  checkpointed every hundred products so a mid-run failure wouldn't mean starting over.

**A finding that changed the plan.** Before running the full scrape, a small sample of
six products suggested about 83% of the catalogue would have a "why" bullet. The actual
number, after scraping all 1,397, was **35.8%** — the gifting range in particular sits
at just 24%. This wasn't a scraping bug; it's simply a fact about how much of Nicobar's
own catalogue has that shorter blurb written for it. Rather than treat this as a failed
build, the system was designed to **prefer** the why-bullet wherever one exists and
**fall back** to the longer description otherwise — so coverage of *some* honest line
sits at 99.9%, and the gate that decides whether the scrape succeeded was changed to
check description coverage (which is essentially complete) instead of why-coverage.

**An IP boundary, respected.** Nicobar's product photography and copy are the
company's own intellectual property. The image scraper already carried a note about
this; the same discipline was applied to the new copy file — `data/copy.json` is
excluded from version control, and the README states plainly that this is a personal,
non-commercial study of the storefront's structure, not something meant to republish
Nicobar's actual words.

**Building the honest sentence.** With the copy in hand, the reason line was built as
two parts that are each independently checkable:

- **Half one — an arithmetic claim about the whole set.** Something like "Most are in
  cotton and linen." This is computed, not guessed: the system counts how many of the
  *displayed* products actually carry that attribute, and only prints the sentence if
  the count clears a threshold (70% for "Most," 85% for "Nearly all," 99.9% for "Every
  one"). If nothing clears the bar, this half is silent.
- **Half two — a real quote from Nicobar's own copy, in quotation marks, attributed to
  the specific product it was written about.** A bullet written for one shirt is never
  read as a claim about the other thirty-four products on the rail, because it's
  visibly a quote about one named thing.

Both halves are testable against ground truth, and a dedicated script
(`tools/sweep-copy.js`) checks 73 different result sets and re-derives every number and
every quote from the raw data independently of the code that produced them, rather than
trusting the code's own arithmetic.

**Problems found and fixed along the way**, because none of this worked on the first
try:
- Some early sentences were true but useless — "Most are solid and printed" is
  correct and also true of nearly the whole catalogue, so it says nothing. A concept
  called *lift* was added: a claim only counts if it's meaningfully more common in this
  result set than in the catalogue at large.
- A sentence once quoted a product that was the *exception* to its own rule — "Most are
  full-length. On the Basic **Mid Length** Kurta…" A bonus was added for quoting a
  product that actually exemplifies the claim being made.
- Trimming a long quote to fit the space sometimes cut it mid-thought — "…is a
  full-sleeved" with nothing after it. A rule was added that refuses to trim anywhere
  that would leave a dangling word like "a," "the," or "with" at the end.
- A rail with three products all named "Half Sleeve Shirt" made "On the Half Sleeve
  Shirt" ambiguous — which one? A fallback to the full product title was added for
  exactly that case.

### 2.2 Fixing cross-sell — showing the whole look

The second request: when someone searches for one thing, suggest what goes with it, the
way a salesperson in a physical store would pick up the trousers to go with the shirt
you're holding — not just "customers who bought this also bought," but a real styling
judgment based on fit, colour, occasion, and fabric.

**What already existed:** a scoring function that ranked candidate products by class
adjacency, colour distance, and price closeness, plus a fixed table of which classes
pair with which. It worked, but as noted above, it only ever rendered on the rare
one-product search.

**What changed:**
- It now renders under **every** apparel result set, anchored on the top-ranked
  result — the piece a shopper is most likely looking at.
- The scoring gained real signals it didn't have before: shared occasion (a shirt and
  trousers the brand itself designed as one "Workwear Edit" outfit are strongly linked),
  shared or related fabric, and shared fit family (relaxed things paired with relaxed
  things, tailored with tailored).
- Instead of throwing away *why* a pairing scored well, the system now keeps that
  reasoning and turns it into a plain sentence — "The beige of the trousers picks up the
  blue without competing, and both are cut for work."
- It became a priced bundle: the anchor plus one or two complements, one running total,
  one "Add all to bag" button.

**Bugs found by testing this properly**, not by eyeballing it:
- A generated sentence once claimed "all of it sits in the Workwear Edit" when only
  *one* of the two paired pieces actually carried that tag — the other was tagged for
  travel. The rule was rewritten so every clause names exactly which pieces it is true
  of, and if only some pieces qualify, the sentence says so rather than generalizing.
- A ₹1,250 camisole was once paired with a ₹10,500 jacket — eight times its price —
  because it was the only jacket-class item that happened to score well on colour. A
  hard price-ratio ceiling was added on top of the existing soft preference.
- Two clauses in one sentence both turned out to be talking about the *same* product —
  "The bowls come in the same multi, and the bowls pick up the same stoneware" — which
  reads as two facts but never mentions the third product in the bundle at all. Fixed so
  a second clause is only added if it covers a different subset of the bundle than the
  first.

A dedicated measurement script (`tools/rate-looks.js`) ran the new scoring against the
old one across every pairable product in the catalogue (1,049 of them) and printed the
actual delta — not a guess, a measured before/after:

| share of pairings that… | before | after |
|---|---|---|
| share an occasion with the anchor | 10.9% | 37.2% |
| share a material | 32.4% | 46.6% |
| are the wrong gender for the anchor | 13.8% (235 pairs) | 0 |

### 2.3 The intent problem — teaching it to actually understand the sentence

This is where the three failing screenshots came in, and it turned into the largest
piece of work in this project.

**Diagnosing it properly first.** Rather than patch the keyword fallback with more
special-case rules, the actual cause was traced end to end: no API key meant no model
was ever classifying these sentences, so every query — good or bad — ran through a
system that can only match exact catalogue words. That's not a bug in the fallback; it's
what a fallback is *for*. The real fix had to be making the primary path — a real
language model reading the sentence — actually reachable.

**The idea: use the Claude subscription already logged into the machine.** There was no
`ANTHROPIC_API_KEY` configured, and getting one wasn't the point of this exercise. But
the machine already had the `claude` command-line tool installed and signed in on a
personal subscription. That tool can be run in a non-interactive, scripted mode, and
doing so authenticates the same way an interactive session does — no separate API key,
no separate bill. This was tested directly before committing to it as an approach:
timed, checked for correct output, and checked against several models to see which
combination of speed and reliability worked best.

**What was measured, concretely, before writing any of the surrounding code:**
- Running the CLI fresh for every single question took 7.6 to 12.6 seconds, and about 4
  of those seconds turned out to just be the program starting up each time.
- Keeping **one long-running process open** and feeding it questions one after another
  cut that to 3.5–7.2 seconds, and — as a side benefit — gave the system a real
  conversation memory for free: asking "blue kurta" and then "make it linen" correctly
  carried the blue and the kurta forward into the second answer, the way a human
  salesperson would understand you're still talking about the same thing.
- Two other model options were tried and rejected: one took 35–40 seconds and wrapped
  its answer in decorative formatting that had to be stripped out; the other was faster
  but missed obvious details in the sentence, like failing to notice "for men."

**The trust problem, and how it was solved.** When you ask a paid API for a
classification, you can usually tell it "your answer must be shaped exactly like this,"
and the API enforces that shape before it even reaches you. The command-line path
doesn't offer that guarantee — it just returns whatever text the model decided to
write, which might be clean, might be wrapped in extra formatting, and in the worst case
might contain something invented (a colour that doesn't exist in this catalogue, for
instance).

The fix was to build one single checkpoint that **every** answer has to pass through,
regardless of which path produced it: a piece of code that takes whatever came back,
strips away any formatting wrapper, and then — critically — **only accepts a value if it
is a value this catalogue actually has.** If the model says the colour is something
that isn't in Nicobar's actual colour list, that colour is silently dropped rather than
guessed at or corrected to the "closest" real one. A missing detail just means the
search is a little broader; an invented detail that got treated as real would mean
showing someone a confidently wrong answer, which is worse.

That checkpoint was then tested directly against deliberately messy input: answers
wrapped in formatting, answers with extra commentary before and after the actual result,
invented colours, invented product types, prices written as "5k" instead of a number,
attempts to sneak extra fields into the answer, and empty or garbled replies. Twenty-five
separate checks, all passing, none of them dependent on the model behaving well — they
check that the *system* behaves well even when the model doesn't.

**A cost concern, addressed directly.** Every question a shopper asks through this path
now spends part of the same subscription allowance used for everything else on that
account. Three things were put in place to keep that bounded: sentences that are
obviously out of scope (asking about a competitor, or trying to make the assistant
behave like something else) are filtered out *before* any model call happens, so they
cost nothing; a small on-disk cache means the exact same question asked twice doesn't
cost twice; and a hard ceiling on the number of calls per run means a stuck loop can't
silently burn through a week's usage.

**And this is stated plainly rather than glossed over:** this subscription-based
approach only makes sense for a personal, local prototype. It is explicitly not
something to deploy for real customers — a production system would need its own proper
API key and billing, and the README says so directly.

**Real bugs the testing caught, after the system was otherwise "working":**
- A completely unrelated later question inherited details from an earlier, unrelated
  one — asking "something under 3000" after a few unrelated questions came back tagged
  as still being about a kurta from several questions earlier, because the single
  running conversation doesn't know where one shopper's thread ends and the next
  begins. Fixed by explicitly resetting the running conversation whenever a genuinely
  new conversation starts.
- A follow-up question ("make it linen") sometimes lost the earlier context entirely,
  because the very first question in that conversation happened to be answered from the
  cache rather than sent to the model — so the model's own memory of "we were talking
  about a kurta" never actually got recorded. Fixed by having the system state the
  relevant earlier questions explicitly in every follow-up, rather than relying only on
  the model's own memory of the conversation.

### 2.4 Asking a clarifying question, instead of guessing

Once the system could understand plain sentences properly, a related problem became
obvious: a bare word like "kurta" is genuinely ambiguous. It returns 163 products
spanning both men's and women's ranges, a dozen occasions, and every colour in stock.
Simply dumping all 163 at someone isn't much better than an old-fashioned search box.

The fix, deliberately modeled on how an assistant behaves in a real store: **ask, while
still showing something.** A short question appears above the results — "Who am I
looking for? / For a man (62) / For a woman (101)" — with a rail of actual products
already visible underneath it, and an explicit "or just show me everything" option
always present. Tapping an answer narrows the results instantly, without needing to ask
the model again, because the answer is just a value the local search already understands.
Declining the question is always available and is remembered, so the same question is
never asked twice in one conversation.

Deciding *when* to ask turned out to need real guardrails, because the naive version of
this feature is worse than not having it at all:
- Never ask if the result set is already small enough that the rail itself is the
  answer.
- Never ask about an attribute that most of the products in the set don't even have
  recorded, because the question's answer would then discard most of the untagged
  products for no good reason.
- Never offer a question with only one real answer, or where one option would select
  almost everything anyway.

Testing this (`tools/sweep-clarify.js`) caught two genuine bugs of its own:
- Some attributes — occasion, length, fit — were only ever used to *re-order* results,
  never to filter them, on the reasoning that too few products carry that tag to filter
  safely by default. But once someone has been *asked directly* and answered directly,
  that reasoning no longer applies — they've made a real choice, and a chip promising
  "Work (71)" was quietly still showing all 190 results, just shuffled. Fixed so a
  directly-answered question actually filters.
- The number printed on a chip ("Blue 21") sometimes didn't match how many products
  actually appeared after tapping it, because the count was computed slightly
  differently than the actual filter. Fixed so both the promise and the delivery run
  through the exact same code path, so they can never disagree.

### 2.5 A defect found by accident, and fixed

While tracing through why gift recommendations didn't seem to reflect who the gift was
for, an older bug was discovered: the part of the system that assembles gift baskets had
been reading two fields — "relationship" and "occasion" — that the sentence-understanding
system had never actually produced under those names or in that vocabulary. It had been
silently running on incomplete information since the chat-based concierge replaced an
earlier, form-based version of itself, because a basket built from partial information
still looks like a plausible basket — nothing crashed, nothing looked obviously wrong. It
just wasn't as good as it could have been. This was traced and repaired: the words a
shopper actually uses ("my husband," "for my sister's wedding") are now translated into
the vocabulary the recommender was always designed to use.

### 2.6 Returning to the conversation after leaving

A smaller but real usability gap: clicking a product from inside the chat opened that
product's page as expected, but there was no way back into the conversation at the same
spot — pressing the browser's back button just landed on a page with the chat closed,
conversation history intact underneath but invisible. This was fixed so that leaving the
chat to look at a product remembers exactly where you were, and pressing back reopens
the chat scrolled to the exact same position, rather than starting over at the top.

---

## 3. What exists now — the architecture

The system is built from three cleanly separated jobs, and that separation is
deliberate and load-bearing:

1. **Sentence → structured meaning.** A model (either a paid API or the subscription-based
   command-line path described above) reads what the shopper typed and turns it into a
   small structured object: an intent (browsing, gifting, refining a previous answer,
   out of scope), a product class, a colour, a price range, and so on. The model **never
   sees the product catalogue and never writes a single word the shopper reads.** Its
   only job is picking values from a fixed, known list.

2. **Structured meaning → actual products.** A deterministic, ordinary piece of local
   code takes that structured object and searches the real catalogue data — no model
   involved at this step at all. This is also where the reason-line arithmetic, the
   cross-sell scoring, and the clarifying-question logic live.

3. **Products → what's on screen.** Another deterministic piece of code turns the
   selected products into the actual visual rail, reason line, cross-sell bundle, and
   clarifying question the shopper sees.

**Why this separation matters:** because the model in step 1 can never emit a product,
a price, or a sentence directly, there is no way for it to hallucinate a product that
doesn't exist or invent a price. Everything the shopper actually reads is either a
number computed from the real catalogue or a quote taken verbatim from Nicobar's own
published copy. The "vocabulary gate" described earlier (`coerce`) is what keeps this
true even when the model's raw output can't be trusted to arrive in a guaranteed shape.

**Two interchangeable engines for step 1:**
- If a proper API key is configured, a standard API call is made, with the response
  shape enforced by the API itself.
- Otherwise, if the machine has a Claude subscription logged in through the command-line
  tool, one long-running process handles the translation instead — no API key required.
- If neither is available, the system doesn't guess. It falls back to recognizing only
  the exact catalogue words present in the sentence, and where that isn't enough, it asks
  a clarifying question built from real catalogue categories rather than presenting a
  confident but wrong answer.

**Everything that could go wrong is tested, not just hoped to work.** There are seven
separate automated checks that all run over the real catalogue data and the real code,
each one built specifically because a plausible-sounding version of a feature turned out
to be wrong in practice:
- one confirms every reason-line sentence is arithmetically true and every quote is
  copied verbatim from the real source text,
- one confirms cross-sell pairings never mix genders or unrelated departments and that
  every generated sentence is true of the specific products it's paired,
- one confirms every clarifying-question chip's promised count matches what tapping it
  actually delivers,
- one runs 186 deliberately adversarial or nonsensical questions (empty input, attempts
  to redirect the assistant, competitor names, gibberish) and confirms the system never
  invents a product, never dead-ends without offering real alternatives, and never
  reveals internal implementation details to the shopper,
- one runs the underlying gift-recommendation logic across nearly 13,700 possible
  combinations of who-it's-for and budget and confirms every basket obeys its own stated
  rules,
- and one runs a real corpus of plausible shopper sentences through the live language
  model and confirms both that the "vocabulary gate" holds up against hostile input and
  that the model's actual answers land where they should.

---

## 4. Why these particular decisions

**Quoting rather than generating.** The single biggest constraint on the whole reason-line
feature was a decision made early and never revisited: the system is not allowed to write
new marketing copy on its own. Every sentence a shopper reads is either arithmetic over
real data or a verbatim quote, clearly marked as a quote and attributed to one specific
product. This is slower and more limited than just letting a model write a paragraph, but
it means the system cannot lie by generating something plausible-sounding that happens to
be false.

**Filtering rather than scoring, for anything that must never be wrong.** Gender and
department mismatches in cross-sell weren't fixed by adjusting a weight in a formula —
they were fixed by making them hard exclusions. A scoring system can always be outvoted by
some other strong signal; a filter cannot. The rule was: if something must never happen,
it needs to be an outright rule, not a preference nudged in the right direction.

**Measuring before believing something is fixed.** Repeatedly, a fix that looked correct
by inspection turned out to be wrong once actually measured against the real catalogue —
the ambiguous product name, the mispriced pairing, the sentence that quoted a counter-
example, the chip whose number didn't match its own filter. The recurring lesson was:
write a script that independently recomputes the claim from raw data, rather than
trusting the code that produced the claim to also be the code that checks it.

**Never let the system pretend to know something it doesn't.** Whether it's an
out-of-scope question, a genuinely ambiguous request, or a moment when no model is
reachable at all, the design consistently prefers "ask" or "say what's actually true"
over producing a confident-sounding but ungrounded answer. The original failing
screenshots were all examples of the opposite happening, and fixing the underlying
cause — rather than patching each individual bad answer — was the point of the
intent-classification work.

**Being upfront about what this system is and isn't.** The subscription-based language
model path, the IP boundary around Nicobar's actual copy and photography, and the
degraded-but-honest fallback when nothing is reachable are all treated the same way:
stated plainly in the code and the documentation rather than hidden or glossed over,
because this is a personal structural study of an e-commerce experience, not a product
being shipped to real customers.
