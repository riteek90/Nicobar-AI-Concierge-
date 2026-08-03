#!/usr/bin/env python3
"""Build the concierge facet index — data/facet-index.json and data/slot-vocab.json.

    python3 tools/build-facets.py

Nicobar's Shopify tags already carry every attribute the concierge needs to
answer "full length kurta in blue" — `Filterclass_Kurta`, `Filterlength_Long`,
`Filteroccasion_Festive`, `Topwear_Classic`, and so on. Nothing here is
inferred; this script only lifts those tags out of the flat `tags` array into
addressable slots, and writes down which values actually occur.

Two files come out:

  facet-index.json   per-product slots, keyed by product id
  slot-vocab.json    the legal value of every slot, plus the colour families

`slot-vocab.json` is the contract between the two halves of the concierge. The
intent proxy turns it into the `enum` list of a JSON schema, so the model can
only ever emit a value this catalogue contains — an off-catalogue slot is not a
mistake the model might make, it is unrepresentable. The search layer reads the
same file, so the two can never disagree about what a legal value is.

COVERAGE IS THE POINT OF THE SUMMARY THIS PRINTS. `Filterclass_` sits on 99% of
products and can be filtered on hard. `Filterlength_`, `Filteroccasion_`,
`Filtersleeve_` and `Topwear_` sit on 37-46%, so filtering hard on those would
silently discard most of the catalogue — they boost the ranking instead. If a
future catalogue shifts those numbers, the hard/soft split in concierge-search.js
has to move with them. That is why the numbers are printed on every run rather
than recorded in a comment somewhere and left to rot.
"""

import json, os, re, sys, zipfile
from collections import Counter, defaultdict

HERE = os.path.dirname(os.path.abspath(__file__))
CLONE = os.path.dirname(HERE)
PRODUCTS = os.path.join(CLONE, 'data', 'products.json')
OUT_INDEX = os.path.join(CLONE, 'data', 'facet-index.json')
OUT_VOCAB = os.path.join(CLONE, 'data', 'slot-vocab.json')

# TAGS COME FROM THE SPREADSHEET, NOT FROM products.json.
#
# data/products.json caps `tags` at the first eight in alphabetical order, which
# is a fine budget for the storefront and useless here: `Filterclass_` survives
# the cut but `Filterlength_`, `Filteroccasion_`, `Filtersleeve_`, `Topwear_` and
# `MATERIAL_` all sort after it and are dropped. Reading the truncated array
# yields 60% class coverage and 25% length coverage; reading the spreadsheet
# yields 99% and 46%. The two files join 1:1 on product id with no strays either
# way, so the spreadsheet supplies the tags and products.json supplies everything
# the storefront renders (images, variants, swatches, stock).
XLSX = os.environ.get(
    'NICOBAR_XLSX',
    os.path.join(os.path.dirname(CLONE), 'nicobar-catalogue-research.xlsx'))
SHEET_PRODUCTS = 'xl/worksheets/sheet2.xml'


def read_xlsx_products(path):
    """Read the Products sheet. Values are inline strings — this workbook has no
    sharedStrings part — so a shared-strings lookup would raise a KeyError."""
    cell = re.compile(r'<c([^>]*)>(.*?)</c>', re.S)
    ref = re.compile(r'r="([A-Z]+)\d+"')
    inline = re.compile(r'<is>.*?<t[^>]*>(.*?)</t>', re.S)
    plain = re.compile(r'<v>(.*?)</v>', re.S)

    with zipfile.ZipFile(path) as z:
        xml = z.read(SHEET_PRODUCTS).decode('utf-8', 'ignore')

    rows = []
    for row in re.findall(r'<row[^>]*>(.*?)</row>', xml, re.S):
        cells = {}
        for attrs, body in cell.findall(row):
            m = ref.search(attrs)
            hit = inline.findall(body)
            val = plain.search(body)
            # Sparse rows omit empty cells entirely, so key off the column letter
            # rather than position — otherwise every value after a blank shifts.
            cells[m.group(1) if m else '?'] = hit[0] if hit else (
                val.group(1) if val else '')
        rows.append(cells)

    header = rows[0]
    columns = {name: letter for letter, name in header.items()}
    return [{name: r.get(letter, '') for name, letter in columns.items()}
            for r in rows[1:]]


def unescape(s):
    return (s.replace('&amp;', '&').replace('&lt;', '<')
             .replace('&gt;', '>').replace('&quot;', '"').replace('&#39;', "'"))

# Tag prefix -> (slot, multi-valued?). Prefixes are matched case-insensitively
# because the catalogue is inconsistent about it (`sale_` and `Sale_` both occur).
PREFIXES = [
    ('filterclass_',      'cls', False),
    ('filtersubclass_',   'cls', False),   # fallback when Filterclass_ is absent
    ('filterlength_',     'len', False),
    ('filteroccasion_',   'occ', True),
    ('filterpattern_',    'pat', False),
    ('filtersleeve_',     'slv', False),
    ('topwear_',          'fit', False),
    ('material group_',   'mat', True),
    ('collection_',       'col', True),
    ('filtercategory_',   'sec', False),
]

# --- colour normalisation -------------------------------------------------
#
# 262 distinct free-text values in `co[]` ("Ink Blue", "Sea Blue & Fuchsia
# Embroidered", "Charcoal & White Stripes") collapse onto a 17-value vocabulary.
# The order of operations matters: strip the pattern words, strip the shade
# modifiers, split on the conjunctions, then look up what is left. A value may
# yield several colours and that is correct — "Brown & Ivory" is both.

PATTERN_WORDS = {
    'print', 'prints', 'printed', 'stripe', 'stripes', 'striped', 'check',
    'checks', 'checked', 'embroidered', 'embroidery', 'seersucker', 'textured',
    'solid', 'colorblock', 'colourblock', 'handloom', 'hand', 'default',
    'title', 'set', 'of', 'the', 'with', 'and',
}

# Shade modifiers. "Ink Blue", "Powder Blue" and "Riverside Blue" are all Blue —
# the shopper who types "blue" means every one of them.
MODIFIERS = {
    'light', 'dark', 'deep', 'pale', 'bright', 'soft', 'mid', 'powder', 'dust',
    'dusty', 'ice', 'ink', 'sea', 'riverside', 'orian', 'antique', 'burnt',
    'warm', 'cool', 'pastel', 'neon', 'off',
}

# Everything on the left normalises to the canonical colour on the right.
COLOUR_LEXICON = {
    'blue': 'Blue', 'denim': 'Blue', 'teal': 'Blue', 'turquoise': 'Blue',
    'aqua': 'Blue', 'indigo': 'Blue', 'cobalt': 'Blue',
    'navy': 'Navy Blue',
    'white': 'White', 'chalk': 'White', 'offwhite': 'Ivory',
    'black': 'Black',
    'ivory': 'Ivory', 'cream': 'Ivory', 'ecru': 'Ivory',
    'green': 'Green', 'olive': 'Green', 'chartreuse': 'Green', 'sage': 'Green',
    'moss': 'Green', 'emerald': 'Green', 'mint': 'Green', 'lime': 'Green',
    'pink': 'Pink', 'fuchsia': 'Pink', 'fuschia': 'Pink', 'berry': 'Pink',
    'magenta': 'Pink', 'rose': 'Pink', 'blush': 'Pink', 'watermelon': 'Pink',
    'purple': 'Purple', 'plum': 'Purple', 'lilac': 'Purple', 'mulberry': 'Purple',
    'lavender': 'Purple', 'mauve': 'Purple', 'violet': 'Purple',
    'yellow': 'Yellow', 'ochre': 'Yellow', 'mustard': 'Yellow',
    'lemon': 'Yellow', 'saffron': 'Yellow',
    'grey': 'Grey', 'gray': 'Grey', 'charcoal': 'Grey', 'slate': 'Grey',
    'graphite': 'Grey', 'ash': 'Grey',
    'red': 'Red', 'maroon': 'Red', 'burgundy': 'Red', 'wine': 'Red',
    'crimson': 'Red', 'scarlet': 'Red',
    'brown': 'Brown', 'chocolate': 'Brown', 'tan': 'Brown', 'coffee': 'Brown',
    'walnut': 'Brown', 'chestnut': 'Brown', 'taupe': 'Brown',
    'beige': 'Beige', 'natural': 'Beige', 'sand': 'Beige', 'oatmeal': 'Beige',
    'stone': 'Beige', 'nude': 'Beige', 'khaki': 'Beige', 'khakhi': 'Beige',
    'orange': 'Orange', 'peach': 'Orange', 'coral': 'Orange',
    'apricot': 'Orange', 'rust': 'Orange', 'terracotta': 'Orange',
    'gold': 'Gold', 'brass': 'Gold', 'copper': 'Gold', 'bronze': 'Gold',
    'silver': 'Silver', 'steel': 'Silver', 'pewter': 'Silver',
    'multi': 'Multi', 'multicolor': 'Multi', 'multicolour': 'Multi',
    'assorted': 'Multi',
    'clear': 'Clear', 'transparent': 'Clear', 'glass': 'Clear',
}

# A shopper who asks for blue means navy too; one who asks for navy means navy.
# The relation is deliberately one-way, and lives here so the proxy and the
# search layer expand it identically.
COLOUR_FAMILIES = {
    'Blue': ['Blue', 'Navy Blue'],
}

SPLIT = re.compile(r'[&,/]|\s+')


def normalise_colour(raw):
    """"Sea Blue & Fuchsia Embroidered" -> ['Blue', 'Pink']. Order preserved,
    duplicates dropped. Returns [] for a value that names no colour at all
    ("Default Title", "Hand Embroidered")."""
    out = []
    for word in SPLIT.split(raw.lower()):
        word = word.strip(' -.()')
        if not word or word in PATTERN_WORDS or word in MODIFIERS:
            continue
        canon = COLOUR_LEXICON.get(word)
        if canon and canon not in out:
            out.append(canon)
    return out


def slots_for(p, tags):
    """Lift one product's tags into addressable slots."""
    got = defaultdict(list)
    for tag in tags:
        low = tag.lower()
        for prefix, slot, multi in PREFIXES:
            if not low.startswith(prefix):
                continue
            value = tag[len(prefix):].strip()
            if not value:
                continue
            # Filtersubclass_ only fills cls when Filterclass_ did not.
            if prefix == 'filtersubclass_' and got['cls']:
                continue
            if multi:
                if value not in got[slot]:
                    got[slot].append(value)
            elif not got[slot]:
                got[slot] = [value]
            break

    rec = {}
    for slot in ('cls', 'len', 'pat', 'slv', 'fit', 'sec'):
        if got[slot]:
            rec[slot] = got[slot][0]
    for slot in ('occ', 'mat', 'col'):
        if got[slot]:
            rec[slot] = got[slot]

    # `sec` from Filtercategory_ covers apparel only; gifting products carry no
    # such tag, so fall back to the section the clone already assigned.
    if 'sec' not in rec and p.get('sec'):
        rec['sec'] = p['sec'][0].title()

    colours = []
    for raw in p.get('co', []):
        for c in normalise_colour(raw):
            if c not in colours:
                colours.append(c)
    if colours:
        rec['clr'] = colours

    # Sale membership is recorded because the tags carry it, but note that no
    # product in this catalogue has a real discounted price: `on_discount` is 0
    # across all 1,397 and only one has a compare-at price. Nothing may render a
    # percentage or a struck-through price off the back of this flag.
    if any(t.lower().startswith(('sale_', 'eoss_')) for t in tags):
        rec['sale'] = True

    # --- relevance signals ------------------------------------------------
    #
    # Ranking needs something to say beyond "does it match", or every product
    # matching a broad query scores identically and the tiebreak silently
    # becomes the sort. These three are the only merchandising signals this
    # catalogue actually carries; none is behavioural, and none pretends to be.

    # `grouping_` is the style a product belongs to — 163 kurtas are only 92
    # styles, the rest being colourways of each other. Without it a rail of
    # results is six shades of one garment before it reaches the second design.
    for tag in tags:
        if tag.lower().startswith('grouping_'):
            rec['grp'] = tag[len('grouping_'):].strip()
            break

    # Campaign and PDP-collection membership: how much merchandising attention a
    # piece has had. Median 3, max 27 — a coarse but real proxy for what the
    # brand is currently pushing.
    promo = sum(1 for t in tags
                if t.lower().startswith(('campaign_', 'pdpcollection_', 'collection_')))
    if promo:
        rec['promo'] = promo

    if any(t.lower() == 'badge_new' for t in tags):
        rec['new'] = True

    return rec


def main():
    with open(PRODUCTS, encoding='utf-8') as f:
        products = json.load(f)

    if not os.path.exists(XLSX):
        print(f'FAIL: catalogue spreadsheet not found at {XLSX}\n'
              f'Set NICOBAR_XLSX to its path. products.json cannot substitute — '
              f'its tags array is truncated to eight entries.', file=sys.stderr)
        return 1

    tags_by_id = {}
    for row in read_xlsx_products(XLSX):
        pid = row.get('product_id', '').strip()
        if pid:
            tags_by_id[pid] = [unescape(t).strip()
                               for t in row.get('tags', '').split(',') if t.strip()]

    missing = [p for p in products if str(p['id']) not in tags_by_id]
    if missing:
        print(f'FAIL: {len(missing)} products in products.json have no row in the '
              f'spreadsheet (e.g. {missing[0]["t"]!r}). The two files have drifted '
              f'— rebuild products.json before rebuilding facets.', file=sys.stderr)
        return 1

    index = {}
    vocab = defaultdict(Counter)
    unmatched = Counter()

    for p in products:
        rec = slots_for(p, tags_by_id[str(p['id'])])
        index[str(p['id'])] = rec
        for slot in ('cls', 'len', 'pat', 'slv', 'fit', 'sec'):
            if slot in rec:
                vocab[slot][rec[slot]] += 1
        for slot in ('occ', 'mat', 'col', 'clr'):
            for v in rec.get(slot, []):
                vocab[slot][v] += 1
        for raw in p.get('co', []):
            if not normalise_colour(raw):
                unmatched[raw] += 1

    out_vocab = {slot: sorted(counter) for slot, counter in sorted(vocab.items())}
    out_vocab['_families'] = COLOUR_FAMILIES

    with open(OUT_INDEX, 'w', encoding='utf-8') as f:
        json.dump(index, f, separators=(',', ':'), ensure_ascii=False, sort_keys=True)
    with open(OUT_VOCAB, 'w', encoding='utf-8') as f:
        json.dump(out_vocab, f, indent=1, ensure_ascii=False, sort_keys=True)

    total = len(products)
    print(f'{total} products -> {OUT_INDEX}')
    print(f'{sum(len(v) for k, v in out_vocab.items() if k != "_families")} '
          f'slot values -> {OUT_VOCAB}\n')

    print('coverage — hard-filter slots need to stay dense:')
    LABEL = {'cls': 'class', 'clr': 'colour', 'sec': 'section', 'len': 'length',
             'occ': 'occasion', 'slv': 'sleeve', 'fit': 'fit', 'mat': 'material',
             'col': 'collection', 'pat': 'pattern'}
    HARD = {'cls', 'clr', 'sec', 'mat'}
    for slot in ('cls', 'clr', 'sec', 'mat', 'col', 'len', 'pat', 'occ', 'fit', 'slv'):
        n = sum(1 for r in index.values() if r.get(slot))
        pct = 100.0 * n / total
        mark = 'hard' if slot in HARD else 'soft'
        warn = ''
        if slot in HARD and pct < 90:
            warn = '   <-- TOO SPARSE TO FILTER HARD, move it to soft'
        print(f'  {LABEL[slot]:<11} {n:>5}/{total}  {pct:5.1f}%  {mark}'
              f'  {len(out_vocab.get(slot, [])):>3} values{warn}')

    if unmatched:
        shown = ', '.join(f'{v!r}' for v, _ in unmatched.most_common(6))
        print(f'\n{sum(unmatched.values())} colour strings named no colour '
              f'({len(unmatched)} distinct): {shown}')

    # The hard/soft split is a correctness claim, so fail the build if it stops
    # holding rather than letting the concierge quietly return nothing.
    cls_pct = 100.0 * sum(1 for r in index.values() if r.get('cls')) / total
    if cls_pct < 90:
        print(f'\nFAIL: class coverage {cls_pct:.1f}% — retrieval cannot filter '
              f'hard on a slot this sparse.', file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
