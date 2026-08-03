#!/usr/bin/env python3
"""Build the semantic search index — data/search-index.json.

    python3 tools/build-search-index.py

TF-IDF over every product's text, reduced with a truncated SVD (latent semantic
analysis). What that buys over keyword matching is synonymy: "something for the
table" and a serveware platter share no word, but they share the company of the
same other words across the catalogue, so SVD puts them near each other.

`sklearn` and `sentence-transformers` are not installed and a neural model would
have to be downloaded at build time and shipped at runtime; numpy and scipy are
here, and on a 1,397-product catalogue of concrete nouns LSA does the job at
roughly 70 KB.

Only the TERM matrix is written. Document vectors are not: products.json already
carries every field the tokeniser reads, so search.js rebuilds the 1,397 document
vectors at load from this same matrix. That halves the payload and means the
documents can never drift out of sync with the terms.
"""

import base64, json, math, os, re, sys
from collections import Counter

import numpy as np
from scipy.sparse import csr_matrix
from scipy.sparse.linalg import svds

HERE = os.path.dirname(os.path.abspath(__file__))
CLONE = os.path.dirname(HERE)
PRODUCTS = os.path.join(CLONE, 'data', 'products.json')
OUT = os.path.join(CLONE, 'data', 'search-index.json')

K = 64          # latent dimensions
MIN_DF = 2      # a term appearing once cannot relate anything to anything
WORD = re.compile(r'[a-z]+')


def tokens(p):
    """Must stay identical to tokensFor() in search.js, or queries land in a
    different space than the documents."""
    out = []
    for field in (p.get('t', ''), p.get('ty') or ''):
        out += [w for w in WORD.findall(field.lower()) if len(w) > 2]
    for c in p.get('co', []):
        out += [w for w in WORD.findall(c.lower()) if len(w) > 2]
    for m in p.get('mat', []):
        out += [w for w in WORD.findall(m.lower()) if len(w) > 2]
    # tags carry the intent vocabulary — CATEGORY_Wedding, Campaign_mothersday,
    # Best_gift — which is most of what makes a gifting query resolvable at all
    for t in p.get('tags', []):
        out += [w for w in WORD.findall(t.lower()) if len(w) > 2]
    return out


def main():
    products = json.load(open(PRODUCTS))
    docs = [tokens(p) for p in products]

    df = Counter()
    for d in docs:
        for w in set(d):
            df[w] += 1
    vocab = sorted(w for w, n in df.items() if n >= MIN_DF)
    idx = {w: i for i, w in enumerate(vocab)}
    N, V = len(docs), len(vocab)
    idf = np.array([math.log((N + 1) / (df[w] + 1)) + 1.0 for w in vocab], dtype=np.float64)

    rows, cols, vals = [], [], []
    for i, d in enumerate(docs):
        tf = Counter(w for w in d if w in idx)
        if not tf:
            continue
        # sublinear tf, the usual damping so a word repeated five times is not five
        # times the evidence
        for w, n in tf.items():
            j = idx[w]
            rows.append(i); cols.append(j)
            vals.append((1.0 + math.log(n)) * idf[j])
    X = csr_matrix((vals, (rows, cols)), shape=(N, V))
    # L2-normalise rows so document length does not decide similarity
    norms = np.sqrt(X.multiply(X).sum(axis=1)).A.ravel()
    norms[norms == 0] = 1.0
    X = csr_matrix(X / norms[:, None])

    k = min(K, min(X.shape) - 1)
    # svds returns ascending singular values; flip so component 0 is the strongest
    _, s, vt = svds(X, k=k)
    order = np.argsort(-s)
    terms = (vt[order].T * s[order])          # V × k, term vectors scaled by strength

    scale = float(np.abs(terms).max()) or 1.0
    q = np.clip(np.round(terms / scale * 127.0), -127, 127).astype(np.int8)

    payload = {
        'k': int(k),
        'scale': scale / 127.0,
        'vocab': vocab,
        'idf': [round(float(v), 4) for v in idf],
        'terms': base64.b64encode(q.tobytes()).decode('ascii'),
    }
    with open(OUT, 'w') as fh:
        json.dump(payload, fh, separators=(',', ':'))

    size = os.path.getsize(OUT)
    print(f'{N} products, {V} terms, k={k}')
    print(f'{OUT} → {size/1024:.0f} KB')
    # a quick smell test: nearest terms to a few seeds, in the reduced space
    unit = q.astype(np.float32)
    unit /= (np.linalg.norm(unit, axis=1, keepdims=True) + 1e-9)
    for seed in ('brass', 'wedding', 'coffee', 'gold'):
        if seed not in idx:
            continue
        sim = unit @ unit[idx[seed]]
        near = [vocab[i] for i in np.argsort(-sim)[1:7]]
        print(f'  {seed:9} ~ {", ".join(near)}')


if __name__ == '__main__':
    main()
