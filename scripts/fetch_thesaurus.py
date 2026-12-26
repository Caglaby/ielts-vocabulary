#!/usr/bin/env python3
"""Fetch synonym candidates from thesaurus.com for all vocabulary heads.

Usage:
  python3 scripts/fetch_thesaurus.py --cache /path/to/cache.json [--workers 6] [--limit N]

The cache is resumed automatically, so the script can be re-run safely.
"""
import argparse
import concurrent.futures
import glob
import html
import json
import os
import re
import sys
import threading
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SOURCE_DIR = os.path.join(ROOT, "data-source")
UA = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"
)
LOCK = threading.Lock()


def clean_text(value):
    value = re.sub(r"<[^>]+>", "", value)
    return html.unescape(re.sub(r"\s+", " ", value)).strip()


def slug_variants(word):
    w = word.strip().lower().replace("’", "'")
    variants = []
    # Keep accents, replace separators with hyphens (works for exposé)
    base = re.sub(r"[^a-z0-9\u00c0-\u024f']+", "-", w)
    base = re.sub(r"-+", "-", base).strip("-")
    variants.append(base)
    variants.append(base.replace("'", ""))
    # Drop parenthetical notes, slashes become hyphen
    no_paren = re.sub(r"\([^)]*\)", " ", w)
    no_paren = re.sub(r"[^a-z0-9\u00c0-\u024f' ]+", " ", no_paren)
    variants.append(re.sub(r"\s+", "-", no_paren).strip("-").replace("'", ""))
    # Special common variants
    if "'" in w:
        variants.append(w.replace("'", "-").replace(" ", "-"))
    seen = []
    for v in variants:
        v = v.strip("-")
        if v and v not in seen:
            seen.append(v)
    return seen


def parse_senses(page):
    senses = []
    chunks = re.split(r'<div class="definition-block">', page)[1:]
    for chunk in chunks:
        # Only look up to the next definition block; split already cuts it.
        pos_m = re.search(r'class="part-of-speech-label">\s*([^<]+?)\s*<', chunk)
        def_m = re.search(r'class="definition"[^>]*>\s*<span>(.*?)</span>', chunk, re.S)
        pos = clean_text(pos_m.group(1)) if pos_m else ""
        definition = clean_text(def_m.group(1)) if def_m else ""
        syn_m = re.search(
            r'<section class="synonym-antonym-panel">\s*'
            r'<div class="synonym-antonym-panel-label">Synonyms</div>(.*?)</section>',
            chunk,
            re.S,
        )
        if not syn_m:
            continue
        panel = syn_m.group(1)
        levels = {}
        for lvl, rest in re.findall(
            r'<div class="similarity-level-label">\s*([A-Z]+)\s*</div>\s*'
            r'<div class="similarity-level-word-list">(.*?)</div>',
            panel,
            re.S,
        ):
            items = re.findall(
                r'<(?:a|span)[^>]*class="word-chip synonym-antonym-word-chip[^"]*"[^>]*>(.*?)</(?:a|span)>',
                rest,
                re.S,
            )
            words = [clean_text(x) for x in items]
            levels[lvl] = [x for x in words if x]
        if any(levels.values()):
            senses.append({"pos": pos, "definition": definition, "levels": levels})
        if len(senses) >= 5:
            break
    return senses


def candidates_from_senses(senses, max_candidates=40):
    out = []
    seen = set()
    # Prefer STRONGEST, then STRONG, then WEAK, across the first senses.
    for level in ("STRONGEST", "STRONG", "WEAK"):
        for sense in senses:
            for word in sense["levels"].get(level, []):
                key = word.lower()
                if key in seen:
                    continue
                seen.add(key)
                out.append(word)
                if len(out) >= max_candidates:
                    return out
    return out


def fetch_word(word):
    variants = slug_variants(word)
    last_error = None
    for slug in variants:
        url = "https://www.thesaurus.com/browse/" + urllib.parse.quote(slug)
        for attempt in range(3):
            try:
                req = urllib.request.Request(url, headers={"User-Agent": UA})
                with urllib.request.urlopen(req, timeout=25) as resp:
                    page = resp.read().decode("utf-8", "ignore")
                    final_url = resp.geturl()
                senses = parse_senses(page)
                candidates = candidates_from_senses(senses)
                if candidates:
                    return {
                        "word": word,
                        "url": final_url,
                        "senses": senses,
                        "candidates": candidates,
                        "fetchedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                    }
                last_error = "empty"
                break
            except urllib.error.HTTPError as exc:
                last_error = f"HTTP {exc.code}"
                if exc.code in (429, 503, 504):
                    time.sleep(2 + attempt * 3)
                    continue
                break
            except Exception as exc:  # noqa: BLE001
                last_error = str(exc)
                time.sleep(1 + attempt)
        time.sleep(0.12)
    return {
        "word": word,
        "url": None,
        "senses": [],
        "candidates": [],
        "error": last_error,
        "fetchedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--cache", required=True)
    ap.add_argument("--workers", type=int, default=6)
    ap.add_argument("--limit", type=int, default=0)
    args = ap.parse_args()

    words = []
    seen = set()
    for path in sorted(glob.glob(os.path.join(SOURCE_DIR, "*.json"))):
        data = json.load(open(path, encoding="utf-8"))
        for w in data["words"]:
            key = w["word"].strip().lower()
            if key not in seen:
                seen.add(key)
                words.append(w["word"])

    cache = {}
    if os.path.exists(args.cache):
        try:
            cache = json.load(open(args.cache, encoding="utf-8"))
        except Exception:  # noqa: BLE001
            cache = {}

    todo = [w for w in words if w.lower() not in cache.get("_words", {})]
    if args.limit:
        todo = todo[: args.limit]
    print(f"Total unique heads: {len(words)}, cached: {len(words) - len(todo)}, to fetch: {len(todo)}", flush=True)

    store = cache.setdefault("_words", {})
    save_lock = threading.Lock()
    counter = {"done": 0}

    def work(word):
        result = fetch_word(word)
        with save_lock:
            store[word.lower()] = result
            counter["done"] += 1
            if counter["done"] % 25 == 0:
                with open(args.cache, "w", encoding="utf-8") as fh:
                    json.dump(cache, fh, ensure_ascii=False)
                ok = sum(1 for x in store.values() if x.get("candidates"))
                print(f"progress {counter['done']}/{len(todo)} | total-with-synonyms {ok}", flush=True)

    with concurrent.futures.ThreadPoolExecutor(max_workers=args.workers) as pool:
        futures = [pool.submit(work, w) for w in todo]
        for fut in concurrent.futures.as_completed(futures):
            fut.result()

    with open(args.cache, "w", encoding="utf-8") as fh:
        json.dump(cache, fh, ensure_ascii=False)
    ok = sum(1 for x in store.values() if x.get("candidates"))
    print(f"DONE. cached={len(store)} with_synonyms={ok} without={len(store) - ok}", flush=True)


if __name__ == "__main__":
    main()
