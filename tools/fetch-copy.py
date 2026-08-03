#!/usr/bin/env python3
"""Pull Nicobar's own product copy so the concierge can say *why*.

The prototype has no prose at all — the longest string in data/products.json is a
63-character title — so the panel could describe what it found and never why it
suits. This fetches the two bodies of copy the live PDP carries and writes them
to data/copy.json for concierge-search.js to quote from.

They are genuinely two different things, and the short one is the useful one:

  description          "Made from a 70% cotton, 30% linen blend, the fabric
                        brings together the crispness of cotton with linen's
                        natural texture and breathability."
  why you'll love this "The cotton-linen blend brings crispness and natural
                        texture together"

The why-bullets run 48-78 characters. They are already one-liners, already in
Nicobar's voice, and that is what lets the concierge give a reason without
generating a single word of prose.

Two passes, because the two live in different places:

  A  /collections/all/products.json?limit=250&page=N  ->  body_html
     250 records a page, so roughly seven requests for the whole catalogue.

  B  /products/{handle}  ->  the "Why you'll love this" block
     Rendered into the PDP markup only; no JSON endpoint exposes it. That is one
     request per product, so this pass is the slow one — serial and paced, the
     same discipline fetch-images.py uses, and checkpointed so a kill is not a
     restart.

IP: this copy is Nicobar's. It is pulled here for a local study; data/copy.json
is gitignored alongside data/images/ for the same reason.

    python3 nicobar-clone/tools/fetch-copy.py            # both passes, resumable
    python3 nicobar-clone/tools/fetch-copy.py --desc     # pass A only (fast)
    python3 nicobar-clone/tools/fetch-copy.py --limit 40 # a sample, for a smoke test
"""

import gzip
import html as htmllib
import io
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
CLONE = os.path.dirname(HERE)
DATA = os.path.join(CLONE, 'data')
PRODUCTS = os.path.join(DATA, 'products.json')
OUT = os.path.join(DATA, 'copy.json')
CKPT = os.path.join(HERE, 'copy-progress.json')

UA = ('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 '
      '(KHTML, like Gecko) Chrome/126 Safari/537.36')

# The storefront rate-limits per IP and answers 429 rather than slowing down.
# fetch-images.py settled on ~1.6 req/s for the per-product endpoint after being
# throttled at anything faster; the PDP is a heavier document, so this is slower
# again. 0.8s x 1,397 is about twenty minutes, which is the price of the copy.
PDP_PAUSE = 0.8
COLLECTION_PAUSE = 4
THROTTLE_BACKOFF = 8
CHECKPOINT_EVERY = 100

PRODUCT_PAGE = 'https://www.nicobar.com/products/%s'
COLLECTION_JSON = 'https://www.nicobar.com/collections/all/products.json?limit=250&page=%d'

# The heading is rendered with a curly apostrophe (U+2019) inside an <h3> that
# also carries an inline heart <svg>, and the list items that follow are not
# wrapped in a <ul> — so match from the closing </h3> to the end of the block.
WHY_BLOCK = re.compile(r'Why\s+you[’\']ll\s+love\s+this\s*</h3>(.*?)</div>', re.S | re.I)
LI = re.compile(r'<li[^>]*>(.*?)</li>', re.S | re.I)
TAG = re.compile(r'<[^>]+>')

# Bullets that are true but are not reasons to love anything. Kept in `notes` so
# the data stays complete and the concierge simply never quotes them.
BOILERPLATE = re.compile(
    r'^\s*(comes in a gift box|gift box|dimensions?\s*[:\-]|note\s*[:\-]|'
    r'care\s*[:\-]|wash\s*[:\-]|dry\s?clean|please note|we do not accept|'
    r'made in india|contains\s*[:\-]|set of \d+\s*$)', re.I)

# The research workbook shows cp1252 bytes surviving into the export as \x92 and
# friends. Same source, same repair.
MOJIBAKE = {
    '\x91': '‘', '\x92': '’', '\x93': '“', '\x94': '”',
    '\x96': '–', '\x97': '—', '\x85': '…', '\xa0': ' ',
}


def clean(fragment):
    """One <li> of markup -> one line of plain text, or '' if there is nothing in it."""
    s = htmllib.unescape(TAG.sub(' ', fragment or ''))
    for bad, good in MOJIBAKE.items():
        s = s.replace(bad, good)
    s = re.sub(r'\s+', ' ', s).strip()
    # A handful of bullets are a bare bullet glyph or a stray dash.
    return '' if len(s) < 12 else s


def split_bullets(markup):
    """(reasons, notes) — the split is what keeps 'Comes in a gift box' out of the copy."""
    lines = [clean(x) for x in LI.findall(markup or '')]
    if not lines:                                   # some descriptions are a bare <p>
        one = clean(markup)
        lines = [one] if one else []
    reasons, notes = [], []
    for line in lines:
        if not line:
            continue
        (notes if BOILERPLATE.match(line) else reasons).append(line)
    return reasons, notes


def get(url, tries=5, binary=False):
    """GET, treating 429 as 'wait, then ask again' rather than as failure.

    The PDP is served gzipped at roughly a fifth of its size, and asking for it
    that way is the difference between 1.4GB and 250MB over the full pass."""
    for attempt in range(tries):
        try:
            req = urllib.request.Request(url, headers={
                'User-Agent': UA, 'Accept-Encoding': 'gzip'})
            with urllib.request.urlopen(req, timeout=45) as resp:
                raw = resp.read()
                if resp.headers.get('Content-Encoding') == 'gzip':
                    raw = gzip.decompress(raw)
                return raw if binary else raw.decode('utf-8', 'replace')
        except urllib.error.HTTPError as exc:
            if exc.code == 404:
                return None
            if exc.code != 429:
                time.sleep(2 * (attempt + 1))
                continue
            time.sleep(THROTTLE_BACKOFF * (attempt + 1))
        except Exception:
            time.sleep(2 * (attempt + 1))
    return None


def load(path, default):
    try:
        with open(path) as fh:
            return json.load(fh)
    except Exception:
        return default


def desc_pass(store):
    """Pass A — body_html for the whole catalogue in about seven requests."""
    page, seen = 1, 0
    while True:
        raw = get(COLLECTION_JSON % page)
        if not raw:
            break
        try:
            batch = json.loads(raw).get('products', [])
        except Exception:
            break
        if not batch:
            break
        for p in batch:
            handle = p.get('handle')
            if not handle:
                continue
            desc, notes = split_bullets(p.get('body_html', ''))
            rec = store.setdefault(handle, {})
            rec['desc'] = desc
            rec['notes'] = sorted(set(rec.get('notes', []) + notes))
            seen += 1
        print('  page %d  %d products  (%d total)' % (page, len(batch), seen), flush=True)
        page += 1
        time.sleep(COLLECTION_PAUSE)
    return seen


def prune(store, handles):
    """`/collections/all` answers with 15,628 handles; the clone carries 1,397 of
    them. Shipping the other 14,000 would put 3.6MB on the wire for copy the
    concierge can never quote."""
    keep = set(handles)
    for h in [h for h in store if h not in keep]:
        del store[h]
    return store


def why_pass(handles, store):
    """Pass B — the PDP block, one request per product."""
    todo = [h for h in handles if 'why' not in store.get(h, {})]
    print('  %d of %d still to fetch' % (len(todo), len(handles)), flush=True)
    t0, done = time.time(), 0
    for h in todo:
        page = get(PRODUCT_PAGE % h)
        done += 1
        rec = store.setdefault(h, {})
        # A handful of live products are not listed in /collections/all, so pass A
        # never saw them. One extra request each rather than leaving them mute.
        if page is not None and not rec.get('desc'):
            raw = get('https://www.nicobar.com/products/%s.js' % h)
            try:
                d, notes = split_bullets(json.loads(raw).get('description', ''))
                rec['desc'] = d
                if notes:
                    rec['notes'] = sorted(set(rec.get('notes', []) + notes))
            except Exception:
                rec['desc'] = []
        if page is None:
            # Record the attempt so a resume does not sit on the same dead handle
            # forever; an empty list is also the honest answer downstream.
            rec['why'] = []
        else:
            block = WHY_BLOCK.search(page)
            why, notes = split_bullets(block.group(1)) if block else ([], [])
            rec['why'] = why
            if notes:
                rec['notes'] = sorted(set(rec.get('notes', []) + notes))
        if done % CHECKPOINT_EVERY == 0:
            save(store)
            rate = done / max(1e-9, time.time() - t0)
            left = (len(todo) - done) / max(1e-9, rate)
            # Share of the products asked for so far, not of every handle on
            # disk — pass A leaves ~15,600 of those and the ratio read as 3%
            # when four in five of the ones that matter already had copy.
            hit = sum(1 for h in todo[:done] if store.get(h, {}).get('why'))
            print('  %d/%d  %.0f%% have copy  ~%d min left'
                  % (done, len(todo), 100.0 * hit / max(1, done), left / 60), flush=True)
        time.sleep(PDP_PAUSE)
    return done


def save(store):
    tmp = OUT + '.tmp'
    with open(tmp, 'w') as fh:
        json.dump(store, fh, ensure_ascii=False, separators=(',', ':'), sort_keys=True)
    os.replace(tmp, OUT)


def report(products, store):
    """Coverage, and the gate.

    The gate is on DESCRIPTIONS, not on "Why you'll love this", and that is a
    correction. The first version failed below 70% why-coverage on the theory
    that a quietly thin index makes a quietly worse concierge — true, but it
    measured the wrong thing. A six-product sample suggested ~83% coverage; the
    full pass came back with 35%, because Nicobar simply has not written the
    block for most of the gifting range. That is a fact about the catalogue, not
    a broken scrape, and failing a build over it would be the build lying.

    Descriptions land at 100% and are the fallback the reason line degrades to,
    so they are what the gate should protect: below 95% something really has
    gone wrong with pass A. Why-coverage is reported, loudly, and read."""
    n = len(products)
    by_sec = {}
    have_why = have_desc = 0
    for p in products:
        rec = store.get(p['h'], {})
        w, d = bool(rec.get('why')), bool(rec.get('desc'))
        have_why += w
        have_desc += d
        for s in (p.get('sec') or ['-']):
            cell = by_sec.setdefault(s, [0, 0, 0])
            cell[0] += 1
            cell[1] += w
            cell[2] += d

    print('\ncoverage over %d catalogue products' % n)
    print('  %-14s %7s %7s' % ('', 'why', 'desc'))
    for s in sorted(by_sec):
        tot, w, d = by_sec[s]
        print('  %-14s %6.1f%% %6.1f%%  (%d)' % (s, 100.0 * w / tot, 100.0 * d / tot, tot))
    pct_why = 100.0 * have_why / max(1, n)
    pct_desc = 100.0 * have_desc / max(1, n)
    print('  %-14s %6.1f%% %6.1f%%' % ('ALL', pct_why, pct_desc))

    lens = [len(b) for r in store.values() for b in r.get('why', [])]
    if lens:
        lens.sort()
        print('\n  why-bullet length: min %d  median %d  max %d  (%d bullets)'
              % (lens[0], lens[len(lens) // 2], lens[-1], len(lens)))
    return pct_why, pct_desc


def main():
    args = sys.argv[1:]
    only_desc = '--desc' in args
    only_why = '--why' in args
    limit = 0
    if '--limit' in args:
        limit = int(args[args.index('--limit') + 1])

    products = load(PRODUCTS, [])
    if not products:
        sys.exit('data/products.json not found — nothing to key the copy against.')
    if limit:
        products = products[:limit]
    handles = [p['h'] for p in products]

    store = load(OUT, {})
    print('nicobar copy — %d products, %d already on disk' % (len(products), len(store)))

    if not only_why:
        print('\npass A — descriptions from the collection endpoint')
        desc_pass(store)
        prune(store, handles)
        save(store)

    if not only_desc:
        print('\npass B — "Why you\'ll love this" from each PDP')
        why_pass(handles, store)
        prune(store, handles)
        save(store)

    pct_why, pct_desc = report(products, store)
    print('\nwrote %s  (%d handles)' % (os.path.relpath(OUT, CLONE), len(store)))
    if not only_why and pct_desc < 95:
        sys.exit('\ndescription coverage %.1f%% is below the 95%% gate — pass A did not '
                 'complete, and the reason line has nothing to fall back to.' % pct_desc)
    if not only_desc and pct_why < 70:
        print('\nnote: %.1f%% of the catalogue carries a "Why you\'ll love this" block. '
              'The rest\n      quotes its description instead, which is what the fallback '
              'is for.' % pct_why)


if __name__ == '__main__':
    main()
