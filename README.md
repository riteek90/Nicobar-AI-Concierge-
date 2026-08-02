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
| `concierge.js` | Gifting concierge — intake, recommender, results, retention |
| `data/products.json` | 1,397 products / 5,204 variants (1.0 MB) |
| `data/facets.json` | Live Shopify filter taxonomy |
| `data/images/` | 6,640 photographs — every product, hero + up to 4 angles (555 MB, not in git) |
| `tools/image-index.json` | Every image the catalogue holds (1,397 products / 8,681 URLs) |
| `data/images.json` | Manifest — handle → filenames, hero first |
| `tools/serve.py` | Dev server — static files with sane cache headers |
| `tools/fetch-images.py` | Builds the two above; re-runnable and resumable |
| `tools/sweep.js` | Runs all 2,800 possible concierge briefs and checks the invariants |

## Routes

- `#/` — home
- `#/c/women` · `#/c/men` · `#/c/gifting` · `#/c/home` · `#/c/jewellery` — product listing
- `#/p/{handle}` — product detail
- `#/concierge` — gifting concierge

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

This build still does **not** include:

- Nicobar editorial imagery or illustration
- Nicobar marketing copy (product descriptions are replaced with generated attribute summaries)
- The Nicobar logotype or brand assets

Beyond the photography, what it uses is factual catalogue data — titles, prices,
colours, sizes, availability, taxonomy — plus layout and interaction patterns.

Where a photograph is missing, imagery is generated at runtime: a deterministic woven-texture SVG tinted with each product's real
colour attribute, seeded from the product ID so a given product always renders the same tile.

A persistent banner marks the build as unaffiliated. Keep it if you share this.
