#!/usr/bin/env python3
"""Populate nicobar-clone/data/images/ with real product photography.

Two passes, both re-runnable and resumable:

  1. HERO   — one image per product for all 1,397, from the `first_image` CDN URL
              held in nicobar-catalogue-research.xlsx, requested at Shopify's
              _700x size (card tiles render 372px wide, so 700 covers retina).

  2. ANGLES — extra shots for the ~130 products covered by the three collection
              folders that were downloaded by hand. Those filenames are Shopify
              CDN names, not handles, so they are resolved two ways: by matching
              the normalised filename against the spreadsheet's first_image
              basenames, and failing that by pulling an NBI/BUNDLE code out of
              the name and matching it against the 5,204 variant SKUs.

Writes data/images.json — {handle: [filename, ...]}, hero first. app.js reads
that manifest rather than probing the filesystem, because extensions vary
(7 products are gif/png/webp, not jpg) and angle counts vary per product.

    python3 nicobar-clone/tools/fetch-images.py
"""

import glob, json, os, re, shutil, sys, time, urllib.request, urllib.error
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor

import openpyxl

HERE = os.path.dirname(os.path.abspath(__file__))
CLONE = os.path.dirname(HERE)
PROJ = os.path.dirname(CLONE)
XLSX = os.path.join(PROJ, 'nicobar-catalogue-research.xlsx')
OUT = os.path.join(CLONE, 'data', 'images')
MANIFEST = os.path.join(CLONE, 'data', 'images.json')

# Globbed, not listed: the collection pages were saved in several passes and land as
# "… (1)", "… 2", "…-images3", "…-women2". Matching by prefix picks up every pass that
# exists now and any saved later, without editing this file again.
FOLDER_GLOBS = [
    'Best of Nicobar Gifts-images*',
    "Men's clothing Collection_ Nicobar-images*",
    'New Arrivals – Nicobar-*',
]
FOLDERS = sorted(d for pat in FOLDER_GLOBS
                 for d in glob.glob(os.path.join(PROJ, pat)) if os.path.isdir(d))

SIZE = '700x'
WORKERS = 4             # CDN image downloads — cdn.shopify.com does not throttle these
INDEX_PAUSE = 0.6       # /products/{handle}.js is rate-limited per IP — serial and paced
COLLECTION_PAUSE = 6    # between collection pages; they are big and the limiter is strict
THROTTLE_BACKOFF = 8    # seconds, ×attempt, on a 429
MAX_ANGLES = 4          # hero + 4 fills the PDP's full-bleed-then-pairs grid exactly
ANGLE_SEP = '__'        # handles are [a-z0-9-] only, so this can never be ambiguous
UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36'

products_cache = []          # set in main(); angle_pass walks it in catalogue order

CODE = re.compile(r'(NBI\d{5,6}|BUNDLE\d+)')
# Shopify appends the render size before the extension; hand-downloads also pick
# up a " (2)" suffix when the same asset was saved twice.
SIZE_SUFFIX = re.compile(
    r'_(?:\d+x\d*|\d*x\d+|grande|large|medium|small|compact|icon|thumb|master|2x|'
    r'\d+x\d+_crop_center|\d+x_crop_center)(?=\.[A-Za-z0-9]+$)')
DUP_SUFFIX = re.compile(r' \(\d+\)(?=\.[A-Za-z0-9]+$)')


def norm(filename):
    """Collapse a downloaded filename to its canonical CDN basename."""
    f = DUP_SUFFIX.sub('', filename)
    prev = None
    while prev != f:                       # `_2x_..._700x.png` carries two suffixes
        prev, f = f, SIZE_SUFFIX.sub('', f)
    return f


def sized(url, size=SIZE):
    """https://…/NBI047740_2.jpg?v=1 -> https://…/NBI047740_2_700x.jpg?v=1"""
    return re.sub(r'(\.[A-Za-z0-9]+)(\?|$)', r'_%s\1\2' % size, url, count=1)


def ext_of(url):
    e = os.path.splitext(url.split('?')[0])[1].lower()
    return e if e else '.jpg'


INDEX = os.path.join(HERE, 'image-index.json')
PRODUCT_JS = 'https://www.nicobar.com/products/%s.js'
COLLECTION_JSON = 'https://www.nicobar.com/collections/%s/products.json?limit=250&page=%d'
# The same four collections the catalogue itself was scraped from. Each page carries
# 250 full product records — images included — so the whole index is about ten
# requests instead of one per product, which the rate limiter will not sit still for.
COLLECTIONS = ['all-women', 'all-men', 'gifting', 'best-of-nicobar-gifts']


def abs_url(u):
    """The collection endpoint returns some src values protocol-relative (`//cdn…`),
    which urllib rejects outright with ValueError. The per-product endpoint does not,
    which is why this only showed up for a handful of products."""
    u = str(u)
    return 'https:' + u if u.startswith('//') else u


def fetch_json(url, tries=6):
    """GET JSON, treating 429 as 'wait, then ask again' rather than as failure."""
    for attempt in range(tries):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': UA})
            with urllib.request.urlopen(req, timeout=40) as resp:
                return json.loads(resp.read())
        except urllib.error.HTTPError as exc:
            if exc.code != 429:
                return None
            time.sleep(THROTTLE_BACKOFF * (attempt + 1))
        except Exception:
            time.sleep(2 * (attempt + 1))
    return None


def build_index(products):
    """{handle: [image url, ...]} for every product, from /products/{handle}.js.

    The spreadsheet only carries `first_image`, which indexes one image out of the
    ~8,700 the catalogue holds — so most files saved off a collection page have no
    key to match against and look like chrome. This is that key. Cached on disk;
    delete tools/image-index.json to refresh.
    """
    index = {}
    if os.path.exists(INDEX):
        with open(INDEX) as fh:
            index = json.load(fh)
    want = {p['handle'] for p in products}
    if not (want - set(index)):
        print(f'index: {len(index)} products cached')
        return index

    # Pass A — bulk, off the collection pages.
    for coll in COLLECTIONS:
        if not (want - set(index)):
            break
        for page in range(1, 8):
            got = fetch_json(COLLECTION_JSON % (coll, page))
            if not got or not got.get('products'):
                break
            for p in got['products']:
                if p['handle'] in want:
                    index[p['handle']] = [abs_url(im['src']) for im in p.get('images', [])]
            print(f'  {coll} p{page}: +{len(got["products"])} → index {len(index)}', flush=True)
            if len(got['products']) < 250:
                break
            time.sleep(COLLECTION_PAUSE)
        time.sleep(COLLECTION_PAUSE)
    with open(INDEX, 'w') as fh:
        json.dump(index, fh, separators=(',', ':'), sort_keys=True)

    # Pass B — whatever the collections did not cover, one product at a time.
    todo = [p for p in products if p['handle'] not in index]
    if not todo:
        print(f'index: {len(index)} products, {sum(len(v) for v in index.values())} images')
        return index

    print(f'index: {len(todo)} products not on any collection page, fetching individually')

    # The storefront throttles this endpoint hard — at 4 workers with no backoff it
    # refused ~90% of requests while the same handles returned 200 one at a time.
    # Two workers, a short pause between requests, and exponential backoff on refusal.
    def one(handle):
        for attempt in range(6):
            try:
                req = urllib.request.Request(PRODUCT_JS % handle, headers={'User-Agent': UA})
                with urllib.request.urlopen(req, timeout=25) as resp:
                    return json.loads(resp.read()).get('images', [])
            except urllib.error.HTTPError as exc:
                if exc.code != 429:
                    return None
                # the throttle is the signal — back off hard, it clears in seconds
                time.sleep(THROTTLE_BACKOFF * (attempt + 1))
            except Exception:
                time.sleep(2 * (attempt + 1))
        return None

    # Serial and paced. Concurrency does not help against a per-IP rate limit; it
    # just converts every request into a 429 and a sleep. One request every
    # INDEX_PAUSE seconds sustains ~1.6/s, which the endpoint serves without
    # complaint, and the whole catalogue lands in about fifteen minutes.
    done, missing = 0, 0
    for p in todo:
        images = one(p['handle'])
        done += 1
        if images is None:
            missing += 1
        else:
            index[p['handle']] = images
        time.sleep(INDEX_PAUSE)
        if done % 100 == 0 or done == len(todo):
            print(f'  {done}/{len(todo)} ({missing} unreachable)', flush=True)
            with open(INDEX, 'w') as fh:          # checkpoint, so a kill is not a restart
                json.dump(index, fh, separators=(',', ':'), sort_keys=True)
    with open(INDEX, 'w') as fh:
        json.dump(index, fh, separators=(',', ':'), sort_keys=True)
    total = sum(len(v) for v in index.values())
    print(f'index: {len(index)} products, {total} images')
    return index


def read_catalogue():
    wb = openpyxl.load_workbook(XLSX, read_only=True)
    ws = wb['Products']
    hdr = [c.value for c in next(ws.iter_rows(min_row=1, max_row=1))]
    I = {k: i for i, k in enumerate(hdr)}
    products = [{'id': r[I['product_id']], 'handle': r[I['handle']], 'url': str(r[I['first_image']] or '')}
                for r in ws.iter_rows(min_row=2, values_only=True) if r[I['handle']]]

    ws2 = wb['Variants']
    h2 = [c.value for c in next(ws2.iter_rows(min_row=1, max_row=1))]
    J = {k: i for i, k in enumerate(h2)}
    pid2handle = {p['id']: p['handle'] for p in products}

    code2handle, base2handle = {}, {}
    for p in products:
        if p['url']:
            base2handle.setdefault(os.path.basename(p['url'].split('?')[0]), p['handle'])
            m = CODE.search(p['url'])
            if m:
                code2handle.setdefault(m.group(1), p['handle'])
    for r in ws2.iter_rows(min_row=2, values_only=True):
        m = CODE.search(str(r[J['sku']] or ''))
        if m and r[J['product_id']] in pid2handle:
            code2handle.setdefault(m.group(1), pid2handle[r[J['product_id']]])
    wb.close()
    return products, base2handle, code2handle


def fetch(url, dest, tries=3):
    for attempt in range(tries):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': UA})
            with urllib.request.urlopen(req, timeout=30) as resp:
                if resp.status != 200:
                    raise urllib.error.HTTPError(url, resp.status, 'bad status', resp.headers, None)
                body = resp.read()
            if not body:
                raise ValueError('empty body')
            tmp = dest + '.part'
            with open(tmp, 'wb') as fh:
                fh.write(body)
            os.replace(tmp, dest)
            return len(body)
        except Exception as exc:                       # noqa: BLE001 — log and move on
            if attempt == tries - 1:
                return exc
            time.sleep(1.5 * (attempt + 1))


def hero_pass(products):
    os.makedirs(OUT, exist_ok=True)
    jobs, skipped = [], 0
    for p in products:
        if not p['url'].startswith('http'):
            continue
        dest = os.path.join(OUT, p['handle'] + ext_of(p['url']))
        if os.path.exists(dest) and os.path.getsize(dest) > 0:
            skipped += 1
            continue
        jobs.append((p['handle'], sized(p['url']), dest))

    print(f'hero: {len(jobs)} to fetch, {skipped} already on disk')
    done, failed, total_bytes = 0, [], 0
    with ThreadPoolExecutor(WORKERS) as pool:
        for (handle, url, dest), result in zip(jobs, pool.map(lambda j: fetch(j[1], j[2]), jobs)):
            done += 1
            if isinstance(result, int):
                total_bytes += result
            else:
                failed.append((handle, url, repr(result)))
            if done % 100 == 0 or done == len(jobs):
                print(f'  {done}/{len(jobs)}  ({total_bytes/1024/1024:.0f} MB, {len(failed)} failed)', flush=True)
    return failed


def angle_pass(base2handle, code2handle, index, hero_base):
    """Fill each product's extra angles — from the saved folders first, CDN for the rest.

    Ordering follows the catalogue's own image sequence (index[handle]) rather than
    the filename, so the PDP shows the shots in the order the real site does.
    """
    best = defaultdict(dict)          # handle -> {canonical name: (size, path)}
    unmatched = 0
    print(f'angles: reading {len(FOLDERS)} folders')
    for folder in FOLDERS:
        if not os.path.isdir(folder):
            continue
        for name in os.listdir(folder):
            path = os.path.join(folder, name)
            if not os.path.isfile(path):
                continue
            canon = norm(name)
            handle = base2handle.get(canon)
            if not handle:
                m = CODE.search(name)
                handle = code2handle.get(m.group(1)) if m else None
            if not handle:
                unmatched += 1
                continue
            size = os.path.getsize(path)
            # several renders of one shot land here; keep the largest
            if canon not in best[handle] or size > best[handle][canon][0]:
                best[handle][canon] = (size, path)
    local_hits = sum(len(v) for v in best.values())

    # Angle slots are rebuilt in index order, so slots written by an earlier run
    # would sit under a name that now means a different shot. Clear them first.
    # ANGLE_SEP cannot occur in a handle (they are [a-z0-9-] only), so this is an
    # exact test — unlike `-N`, which is ambiguous both ways: 237 handles end in a
    # digit, and 15 handles ARE another handle plus "-N" (classic-pyjama-red-1
    # alongside classic-pyjama-red), so a hyphen-numbered angle file would collide
    # with a real product's hero.
    # Work out every slot we intend to write before touching the disk, so the sweep
    # below can remove exactly what is no longer wanted and nothing else. Deleting
    # all angle files up front would be correct but not idempotent — a re-run to
    # retry a handful of failed downloads would discard several thousand good files
    # and fetch them again.
    plan = {}
    for p in products_cache:
        handle = p['handle']
        hero = hero_base.get(handle)
        # the catalogue's order, hero removed — it is already on disk as {handle}.{ext}
        wanted = [os.path.basename(u.split('?')[0]) for u in index.get(handle, [])]
        wanted = [b for b in wanted if b != hero][:MAX_ANGLES]
        shots = best.get(handle, {})
        # anything matched locally but absent from the index still deserves a slot
        wanted += sorted(n for n in shots if n not in wanted and n != hero)[:max(0, MAX_ANGLES - len(wanted))]
        plan[handle] = wanted

    expected = {f'{h}{ANGLE_SEP}{i}{os.path.splitext(c)[1].lower() or ".jpg"}'
                for h, w in plan.items() for i, c in enumerate(w, start=1)}
    handles = {p['handle'] for p in products_cache}
    legacy = re.compile(r'^(?P<stem>.+)-\d+$')      # naming used before ANGLE_SEP
    dropped = 0
    for f in os.listdir(OUT):
        stem = os.path.splitext(f)[0]
        m = legacy.match(stem)
        is_angle = ANGLE_SEP in f or (m and stem not in handles and m.group('stem') in handles)
        if is_angle and f not in expected:
            os.remove(os.path.join(OUT, f))
            dropped += 1
    if dropped:
        print(f'angles: cleared {dropped} slots no longer wanted')

    angles, jobs = defaultdict(list), []
    copied = 0
    for p in products_cache:
        handle = p['handle']
        shots = best.get(handle, {})
        for i, canon in enumerate(plan[handle], start=1):
            ext = os.path.splitext(canon)[1].lower() or '.jpg'
            fname = f'{handle}{ANGLE_SEP}{i}{ext}'
            dest = os.path.join(OUT, fname)
            angles[handle].append(fname)
            if os.path.exists(dest) and os.path.getsize(dest) > 0:
                continue
            if canon in shots:                      # already on disk from a saved folder
                shutil.copyfile(shots[canon][1], dest)
                copied += 1
            else:                                   # not saved locally — take it from the CDN
                url = next((u for u in index.get(handle, [])
                            if os.path.basename(u.split('?')[0]) == canon), None)
                if url:
                    jobs.append((sized(url), dest))
                else:
                    angles[handle].pop()

    print(f'angles: {local_hits} files matched from folders ({unmatched} matched nothing), '
          f'{copied} copied in, {len(jobs)} to fetch')
    if jobs:
        done, failed_n = 0, 0
        with ThreadPoolExecutor(WORKERS) as pool:
            for result in pool.map(lambda j: fetch(j[0], j[1]), jobs):
                done += 1
                if not isinstance(result, int):
                    failed_n += 1
                if done % 500 == 0 or done == len(jobs):
                    print(f'  {done}/{len(jobs)} ({failed_n} failed)', flush=True)
    return angles


def write_manifest(products, angles):
    on_disk = set(os.listdir(OUT))
    manifest, missing = {}, 0
    for p in products:
        files = []
        hero = p['handle'] + ext_of(p['url']) if p['url'] else None
        if hero and hero in on_disk:
            files.append(hero)
        else:
            missing += 1
        files.extend(f for f in angles.get(p['handle'], []) if f in on_disk)
        if files:
            manifest[p['handle']] = files
    with open(MANIFEST, 'w') as fh:
        json.dump(manifest, fh, separators=(',', ':'), sort_keys=True)
    return manifest, missing


def main():
    if not os.path.exists(XLSX):
        sys.exit(f'catalogue spreadsheet not found: {XLSX}')
    products, base2handle, code2handle = read_catalogue()
    print(f'catalogue: {len(products)} products')

    index = build_index(products)
    # every image the catalogue holds, keyed by CDN basename — the match table the
    # spreadsheet alone could not provide
    for handle, urls in index.items():
        for u in urls:
            base2handle.setdefault(os.path.basename(u.split('?')[0]), handle)

    global products_cache
    products_cache = products
    hero_base = {p['handle']: os.path.basename(p['url'].split('?')[0])
                 for p in products if p['url']}

    failed = hero_pass(products)
    angles = angle_pass(base2handle, code2handle, index, hero_base)
    manifest, missing = write_manifest(products, angles)

    multi = sum(1 for v in manifest.values() if len(v) > 1)
    total = sum(os.path.getsize(os.path.join(OUT, f)) for f in os.listdir(OUT))
    print(f'\nmanifest: {len(manifest)}/{len(products)} products have imagery '
          f'({multi} with more than one angle), {total/1024/1024:.0f} MB on disk')
    if missing:
        print(f'{missing} products have no hero image')
    if failed:
        log = os.path.join(HERE, 'fetch-failures.log')
        with open(log, 'w') as fh:
            for handle, url, err in failed:
                fh.write(f'{handle}\t{url}\t{err}\n')
        print(f'{len(failed)} downloads failed — see {log}; re-run to retry them')


if __name__ == '__main__':
    main()
