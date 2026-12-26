#!/usr/bin/env python3
"""Merge enriched back-face content into data-source lesson files.

Usage:
  python3 scripts/merge_enriched.py --dir /path/to/enriched [--backup /path/to/backup]

Each enriched file is a JSON object:
  {"lesson": N, "words": [{"id","usageNote","usageExamples","synonyms","caution","ieltsExample"}, ...]}
"""
import argparse
import glob
import json
import os
import shutil
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SOURCE_DIR = os.path.join(ROOT, "data-source")
NEW_FIELDS = ["usageNote", "usageExamples", "synonyms", "caution", "ieltsExample"]


def validate(words, source_words):
    errors = []
    if len(words) != len(source_words):
        errors.append(f"word count {len(words)} != source {len(source_words)}")
        return errors
    for i, (w, sw) in enumerate(zip(words, source_words)):
        wp = f"word #{i + 1} ({sw.get('id')})"
        if not isinstance(w, dict) or w.get("id") != sw.get("id"):
            errors.append(f"{wp}: id mismatch ({w.get('id') if isinstance(w, dict) else 'not object'})")
            continue
        if set(w.keys()) != set(["id"] + NEW_FIELDS):
            errors.append(f"{wp}: keys mismatch {sorted(set(w.keys()) ^ set(['id'] + NEW_FIELDS))}")
            continue
        for field in ("usageNote", "caution", "ieltsExample"):
            if not isinstance(w[field], str) or not w[field].strip():
                errors.append(f"{wp}: empty {field}")
        ue = w["usageExamples"]
        if not isinstance(ue, list) or len(ue) != 3 or not all(isinstance(x, str) and x.strip() for x in ue):
            errors.append(f"{wp}: usageExamples must be 3 non-empty strings")
        syns = w["synonyms"]
        if not isinstance(syns, list) or not (4 <= len(syns) <= 5):
            errors.append(f"{wp}: synonyms must have 4-5 items")
        else:
            seen = set()
            for s in syns:
                if not isinstance(s, dict) or set(s.keys()) != {"word", "tr"}:
                    errors.append(f"{wp}: bad synonym object {s!r}")
                    continue
                swd = (s.get("word") or "").strip().lower()
                trd = (s.get("tr") or "").strip()
                if not swd or not trd:
                    errors.append(f"{wp}: empty synonym word/tr")
                if swd == str(sw.get("word", "")).strip().lower():
                    errors.append(f"{wp}: synonym equals headword")
                if swd in seen:
                    errors.append(f"{wp}: duplicate synonym {swd}")
                seen.add(swd)
        src_example = (sw.get("example") or {}).get("en", "")
        if w["ieltsExample"].strip().lower() == src_example.strip().lower():
            errors.append(f"{wp}: ieltsExample equals existing example.en")
    return errors


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dir", required=True)
    ap.add_argument("--backup", default="")
    args = ap.parse_args()

    files = sorted(glob.glob(os.path.join(args.dir, "*.json")))
    if not files:
        print("No enriched files found in", args.dir)
        sys.exit(1)

    all_errors = []
    merged = 0
    for path in files:
        enriched = json.load(open(path, encoding="utf-8"))
        lesson_no = enriched.get("lesson")
        matches = sorted(glob.glob(os.path.join(SOURCE_DIR, f"*-*.json")))
        match_path = None
        for mp in matches:
            src = json.load(open(mp, encoding="utf-8"))
            if src.get("lesson") == lesson_no:
                match_path = mp
                break
        if not match_path:
            all_errors.append(f"{os.path.basename(path)}: no source file for lesson {lesson_no}")
            continue
        src = json.load(open(match_path, encoding="utf-8"))
        errors = validate(enriched.get("words") or [], src["words"])
        if errors:
            all_errors.extend(f"{os.path.basename(path)}: {e}" for e in errors)
            continue
        if args.backup:
            os.makedirs(args.backup, exist_ok=True)
            shutil.copy2(match_path, os.path.join(args.backup, os.path.basename(match_path)))
        for sw, ew in zip(src["words"], enriched["words"]):
            for field in NEW_FIELDS:
                sw[field] = ew[field]
        with open(match_path, "w", encoding="utf-8") as fh:
            json.dump(src, fh, ensure_ascii=False, indent=2)
            fh.write("\n")
        merged += 1
        print(f"merged {os.path.basename(path)} -> {os.path.basename(match_path)} ({len(src['words'])} words)")

    if all_errors:
        print("MERGE FAILED:")
        for e in all_errors[:50]:
            print(" -", e)
        sys.exit(1)
    print(f"DONE: merged {merged} lesson files")


if __name__ == "__main__":
    main()
