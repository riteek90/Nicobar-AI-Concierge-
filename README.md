# Nicobar storefront study — demo build

A working storefront built on Nicobar's public catalogue data. Structural and UX study, not a replica.

## Run

```bash
cd nicobar-clone
python3 tools/serve.py          # http://localhost:8791 (pass a port to change it)
```

Static files only — no `package.json`, no build step, no dependencies, no network calls at
runtime. There is nothing to install and nothing to compile; `tools/serve.py` is the whole
dev server.

The one exception is the shopping concierge, which asks Claude to turn a sentence into
search slots. It will use whichever of these it finds, in this order:

| | when | needs |
|---|---|---|
| **API** | `ANTHROPIC_API_KEY` is set | `pip install anthropic` |
| **CLI** | otherwise | the `claude` CLI, logged in — **a Claude Pro/Max subscription is enough, no API key** |
| neither | | nothing; the concierge asks the shopper a question instead of guessing |

The CLI path runs `claude` headless on the OAuth credentials already on the machine, so a
subscription is the whole setup. `tools/serve.py` prints which engine it resolved at startup.
It keeps one long-lived process rather than spawning one per query — measured at 3.5–7.2 s
per turn against 7.6–12.6 s, and the live transcript is what makes `"make it linen"` resolve
against `"blue kurta"` for free. Worth knowing: **every guest turn spends your own
subscription allowance**, shared with whatever else you are doing on it. Three things keep
that bounded — the out-of-scope gate runs before the network, `data/intent-cache.json`
(gitignored) memoises first turns, and `NICOBAR_INTENT_BUDGET` caps calls per server run at
200 by default.

**Subscription auth is for personal interactive use, so this path is a local study only.**
Anything serving real shoppers needs an API key and the first row of that table.

**With no engine at all the site is unaffected** — `/api/intent` returns 503 and the
concierge answers from catalogue vocabulary, asking a clarifying question where it cannot.
What it does not do is run spell-corrected text search and present the result as an answer;
that is how *"Anniversary gift for my husband?"* once came back as eight homeware gift sets.
Nothing else on the page touches the network.

    python3 tools/build-facets.py     # once, after changing the catalogue

Use it rather than `python3 -m http.server`. That sends no cache headers at all, so Chrome
falls back to heuristic freshness and will keep serving an `app.js` you edited minutes ago —
through a hard reload, and into a brand new tab. `serve.py` sends `Cache-Control: no-store`
on code and markup, and a long lifetime on `data/images/` so the 6,640 photographs still
come from cache and the listing pages stay quick.

## What's here

| File | Contents |
|---|---|
| `index.html` | App shell + full CSS design system |
| `app.js` | Router, PLP with facets/sort, PDP with Colour × Size, cart drawer |
| `concierge.js` | Gifting recommender — scoring, basket composition, rationale |
| `concierge-chat.js` | Shopping concierge — the conversation surface, platform-level |
| `concierge-search.js` | Slot retrieval — hard/soft filters, relaxation, cross-sell |
| `data/products.json` | 1,397 products / 5,204 variants (1.0 MB) |
| `data/facets.json` | Live Shopify filter taxonomy |
| `data/images/` | 6,640 photographs — every product, hero + up to 4 angles (555 MB, not in git) |
| `tools/image-index.json` | Every image the catalogue holds (1,397 products / 8,681 URLs) |
| `data/images.json` | Manifest — handle → filenames, hero first |
| `search.js` | Catalogue search — hybrid lexical + latent-semantic, header panel |
| `data/search-index.json` | Term vectors for the semantic half (~81 KB) |
| `tools/build-search-index.py` | Builds that index — TF-IDF + SVD |
| `tools/serve.py` | Dev server — static files with sane cache headers |
| `tools/fetch-images.py` | Builds the two above; re-runnable and resumable |
| `data/facet-index.json` | Per-product slots lifted from the catalogue tags |
| `data/slot-vocab.json` | Legal value of every slot — the intent schema's enums |
| `tools/build-facets.py` | Builds those two from the catalogue spreadsheet |
| `tools/intent-proxy.py` | Sentence → slots; two engines, one vocabulary gate (`coerce`) |
| `tools/intent-cli.py` | The subscription engine — one persistent headless `claude` process |
| `tools/fetch-copy.py` | Pulls Nicobar's PDP copy — descriptions and "Why you'll love this" |
| `data/copy.json` | handle → `{why, desc, notes}`; the concierge quotes from it (not in git) |
| `tools/harness.js` | Shared vm loader for the node-side harnesses |
| `tools/sweep.js` | Runs all 2,800 possible gifting briefs and checks the invariants |
| `tools/sweep-intent.js` | Runs slot dicts through the retriever and checks the same way |
| `tools/sweep-copy.js` | Checks every reason line is arithmetically true and quoted verbatim |
| `tools/sweep-clarify.js` | Checks every clarifying chip's count is the count it delivers |
| `tools/rate-looks.js` | Scores every cross-sell, old scorer against new, and prints the delta |
| `tools/rate-intent.py` | The coercer against hostile input, plus a live corpus of real queries |
| `tools/stress-concierge.js` | 186 adversarial prompts against the five invariants |

## Routes

- `#/` — home
- `#/c/women` · `#/c/men` · `#/c/gifting` · `#/c/home` · `#/c/jewellery` — product listing
- `#/p/{handle}` — product detail


The shopping concierge is not a route. It is a panel outside `#app`, so the transcript
survives navigation. `#/concierge` — the gifting wizard's old address — redirects into it
with gifting primed.

`home` and `jewellery` are derived from `product_type`, not from a scraped section:
339 homeware and 96 jewellery pieces held inside the gifting range. The site's own
navigation lists `all-home` at 921 products, so these are a real subset, not the
full departments — the blurbs say so.

## Design system

Tokens were measured from `www.nicobar.com` computed styles (1 Aug 2026), not eyeballed:

| Token | Value | Source |
|---|---|---|
| Body | 16px / weight 300 / line-height 1.65 (26.4px) | measured |
| Small caps | 12px / letter-spacing 1.2px (.10em) | measured |
| Display line-height | 1.36 | measured |
| Page background | `#FFFFFF` | measured |
| Ink | `#1C1B1B` | measured |
| Grid | 4-up, full bleed, **5px** gutters | measured (card 377px in 1507px container) |
| Card image ratio | **0.653** (372×569) — not 3:4 | measured |
| Header height | 101px | measured |
| Sans | Avenir Next stack | ≈ EuclidFlex |
| Serif | Didot stack | ≈ ButlerMedium |

## Photography

```bash
python3 tools/fetch-images.py      # ~6,000 images, ~555 MB, resumable and idempotent
```

Every one of the 1,397 products ends up with a hero and up to four further angles, in the
catalogue's own image order — 6,640 files. Re-running fetches only what is missing.

Two passes. The first reads the `first_image` CDN URL that
`nicobar-catalogue-research.xlsx` holds for all 1,397 products, requests it at Shopify's
`_700x` size, and writes `data/images/{handle}.{ext}` — extensions are preserved, because a
handful of products are gif/png/webp.

The second builds `tools/image-index.json` — every image the catalogue holds, roughly 6 per
product against the single `first_image` the spreadsheet carries. That index is what makes the
saved folders mappable: without it most of their files have no key and look like site chrome.

It is read in bulk from `/collections/{handle}/products.json?limit=250`, which returns 250 full
product records with their image lists — about ten requests for the whole catalogue. Anything
those pages miss falls back to `/products/{handle}.js`, one product at a time. The order matters:
the storefront rate-limits per IP and answers `local_rate_limited` with HTTP 429, so 1,397
individual requests spend their life in backoff while ten bulk ones sail through. Both paths treat
429 as "wait and ask again" rather than as failure. The index is cached and checkpointed, so a
re-run resumes; delete the file to refresh.

The third fills each product's angle slots — from a saved folder where one matches (926 files do),
from the CDN otherwise — in the catalogue's own image order, written as `{handle}__1` … `__4`.
Folders are matched by prefix glob (`Best of Nicobar Gifts-images*`,
`Men's clothing Collection_ Nicobar-images*`, `New Arrivals – Nicobar-*`), so the repeated saves
that land as `… (1)`, `… 2`, `…-images3` are all picked up and any future pass is too. Folder files
that match nothing are site chrome repeated once per folder (`cart-loader.gif`, category tiles) and
shots belonging to products outside the three scraped sections.

The pass plans every slot before touching the disk, then removes only angle files that are no
longer wanted. Clearing them all up front would be correct but not idempotent — a re-run to retry
a few failed downloads would discard several thousand good files and fetch them again.

One CDN wrinkle: the collection endpoint returns some `src` values protocol-relative
(`//cdn.shopify.com/…`), which `urllib` rejects with `ValueError`. The per-product endpoint does
not, so this only surfaced for 45 URLs across a handful of products. `abs_url()` normalises them.

The `__` separator is deliberate. Handles are `[a-z0-9-]` only, so it can never be ambiguous —
whereas `{handle}-N` is ambiguous in both directions: 237 handles already end in a digit
(`almond-blossom-votive-set-of-2`), and 15 handles *are* another handle plus `-N`
(`classic-pyjama-red-1` alongside `classic-pyjama-red`), so a hyphen-numbered angle file would
silently overwrite a real product's hero.

Both passes write `data/images.json`, which is what `app.js` reads. Anything not in the manifest
falls back to the generated silhouette — a garment shape picked from the product's real
`product_type`, filled with its real colour attribute, deterministic per product ID — so the site
runs before the script has ever been run, and a deleted file degrades to a tile rather than a
broken image.

The PDP shows only the angles that exist. A product with one photograph gets one frame, not one
photograph flanked by two silhouettes.

The reference serves licensed webfonts (EuclidFlex, ButlerMedium, NewParisText). Those are **not**
redistributed here — the families above are system stand-ins, while the measurable geometry matches exactly.

## Search

```bash
python3 tools/build-search-index.py     # writes data/search-index.json, ~81 KB
```

Two scorers over the whole 1,397-product catalogue, in a panel that drops from the header.

The **lexical** half is a weighted term sum — title beats type beats material beats colour beats
tag — so a literal `brass` or `kurta` returns the things actually called that. Spelling is
corrected against the 817-term vocabulary: plural forms first (the catalogue stores `bracelets`
and never `bracelet`, so a singular query is a miss before a typo is even considered), then a
bounded edit distance, ties broken by the longest shared opening — people mistype the ends of
words, so `earing` resolves to earrings rather than to the equidistant `spring`.

The **semantic** half is a latent-space cosine. `tools/build-search-index.py` runs TF-IDF over
title, type, colours, materials and tags, then reduces it with a truncated SVD, so words that
keep the same company end up near each other — `coffee` lands beside tea, espresso and mug with
nobody having written that down. It is what lets *something for the table* reach serveware it
shares no word with. numpy and scipy do the work; no neural model is downloaded at build time or
shipped at runtime.

Only the **term** matrix ships, quantised to int8. Document vectors are rebuilt in the browser at
load from `products.json`, which already carries every field the tokeniser reads — half the
payload, and the documents cannot drift out of sync with the terms. A query costs about 4 ms.

The tokenisers in `build-search-index.py` and `search.js` must stay identical. If they drift,
queries are projected into a different space than the documents and every result is quietly wrong
rather than loudly broken.

## The concierge says why

Two things a shop assistant does that a filter panel cannot: tell you why they pulled these
pieces off the rail, and come back with what goes over the top.

**The reason line** sits under the summary and is built from two halves that are checkable in
different ways. The first is arithmetic over `facet-index.json` — *"Nearly all are in cotton and
linen"* is only printed when nearly all of them are, and only when the attribute has **lift**
against the range as a whole. Without that lift test the shirt rail said *"Most are solid and
printed"*: true, and worthless, because so is most of the catalogue. The second half is a
fragment of Nicobar's own PDP copy, quoted verbatim in quotation marks and attributed to the
piece it was written about — a bullet written for the Bena Shirt is true of the Bena Shirt, not
of the other thirty-four on the rail, and the attribution is what keeps that honest. Nothing is
generated. If the arithmetic finds nothing dominant and the catalogue holds nothing quotable, the
line is omitted rather than invented.

**The look** sits under the rail: the top result plus what the range puts with it, priced as one
thing, with a single *Add all three to bag*. The pairing engine already existed and was
effectively switched off — it rendered only when a query returned exactly one product — and it
scored on class adjacency, colour, collection and price. It now also scores shared **occasion**
(+2.5), **material** (+1.5 exact, +0.75 same family) and **fit** (+1.0), and keeps the reasons
instead of discarding them, so the set can say *"the beige of the trousers picks up the pink
without competing, and all of it sits in the Workwear Edit."* `tools/rate-looks.js` scores every
one of the 1,049 pairable anchors through both the old scorer and the new:

| share of picks that… | before | after |
|---|---|---|
| share an occasion with the anchor | 10.9% | **37.2%** |
| share a material | 32.4% | **46.6%** |
| share both | 4.2% | **14.6%** |
| are the wrong gender for the anchor | 13.8% (235) | **0** |

Every clause names exactly the pieces it is true of. An early version generalised — *"all of it
sits in the Workwear Edit"* for a set where one piece was Workwear and the other Travel — and
that is now a hard assertion, not a code review.

**Who is shopping is a filter, not a preference.** Same-section used to be worth +2 and no more,
so a strong colour and fabric match outvoted it: a men's navy shirt was being shown with women's
blue pants, on 235 of 1,704 picks. A score cannot express *never*; only a filter can. Department
is gated the same way, with one deliberate exception — apparel may reach jewellery, because that
is how an outfit is actually finished.

**Half the anchors offer a second look**, and the test for showing one is whether it can be
*named*. An alternative must put different pieces on the body and be headed by a phrase drawn
from a real difference in the data — *"Or wear it down"*, *"Or keep it crisp"*, *"Or pack it for
travel"*. Where nothing true can be said about how it differs, there is one look. Each look is
two or three pieces: a third joins only when it scores within 40% of the second, so a weak pick
is dropped rather than padded in.

## The concierge asks

*"Kurta"* returns 163 pieces across menswear and womenswear. Handing all 163 over is a search
box with better manners; a shop assistant asks who it is for — **while walking**. So the question
renders above a rail that is already showing something: answer it and the set narrows instantly
and locally, ignore it and you are already browsing, and *"or just show me everything"* is always
there. Nothing is withheld pending an answer.

A question has to earn its place, and `tools/sweep-clarify.js` is what makes it. Four of the
rules exist because the obvious version of this feature is worse than not having it: no question
under two dozen results, where the rail *is* the answer; none about a slot recorded on under 60%
of the set, because the chip would then discard the untagged majority; at least two options each
covering 15%, since a question with one real answer is a statement with a button on it; and once
per slot per conversation.

**The number on a chip is the number it delivers.** That is asserted, and it caught two real
bugs. `occ`, `len` and `fit` are soft slots that reorder and never filter, so *"Work 71"* handed
back all 190 shirts in a different order — a slot the guest answered on purpose now filters
(`want.strict`), on the same argument the keyword path already made: an untagged shirt is not a
work shirt, it is a shirt nobody labelled. And the counter compared strings while the resolver
widens colour by family and material by word, so *"Cotton 19"* delivered 42. Both the chip and
the click now go through one function, which is what makes them the same number by construction
rather than by agreement.

## Data provenance

Public Shopify JSON endpoints, read 1 Aug 2026:

- `/collections.json`
- `/collections/{handle}/products.json?limit=250&page=N`
- `/products/{handle}.js`
- collection page HTML for `input[name^="filter."]` facet inputs

Coverage: Men 285 · Women 627 · Gifting 485 (two overlapping gifting collections).

## Scope boundary

**Product photography is Nicobar's own.** `tools/fetch-images.py` pulls it from their public
Shopify CDN so the study can be read as a storefront rather than a wireframe. It is **not**
licensed for redistribution — do not publish this build or commit `data/images/`. Anyone who
wants the site without it can simply not run the script; every tile falls back to generated art.

**Product copy is Nicobar's own, on the same terms.** `tools/fetch-copy.py` pulls the PDP
description bullets and the "Why you'll love this" list into `data/copy.json`, and the
concierge quotes a fragment of it — verbatim, in quotation marks, attributed to the piece it
was written about — to explain why a result set is worth a look. Same rule as the
photography: **not licensed for redistribution, do not commit `data/copy.json`.** Skip the
script and the concierge falls back to explaining a set from its facets alone.

This build still does **not** include:

- Nicobar editorial imagery or illustration
- Nicobar marketing copy in the page itself — the PDP still shows generated attribute
  summaries, not the real description
- The Nicobar logotype or brand assets

Beyond the photography and the quoted copy, what it uses is factual catalogue data —
titles, prices, colours, sizes, availability, taxonomy — plus layout and interaction patterns.

Where a photograph is missing, imagery is generated at runtime: a deterministic woven-texture SVG tinted with each product's real
colour attribute, seeded from the product ID so a given product always renders the same tile.

A persistent banner marks the build as unaffiliated. Keep it if you share this.
