#!/usr/bin/env python3
"""Build data.js from the per-lesson JSON files in data-source/.

Usage: python3 scripts/build_data.py
"""
import glob
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SOURCE_DIR = os.path.join(ROOT, "data-source")
OUTPUT = os.path.join(ROOT, "data.js")

# (lesson number, set id, English lesson title, expected word count)
LESSONS = [
    (1, "accommodation", "Accommodation", 88),
    (2, "business", "Business", 41),
    (3, "childhood", "Childhood", 49),
    (4, "communication", "Communication", 71),
    (5, "crime-and-punishment", "Crime & Punishment", 47),
    (6, "environment", "Environment", 135),
    (7, "fuels-and-energy", "Fuels & Energy", 60),
    (8, "health-and-fitness", "Health & Fitness", 106),
    (9, "history", "History", 58),
    (10, "information-technology", "Information Technology", 26),
    (11, "mental-and-physical-development", "Mental & Physical Development", 44),
    (12, "modern-times", "Modern Times", 35),
    (13, "school-life", "School Life", 38),
    (14, "space", "Space", 42),
    (15, "arts", "Arts", 58),
    (16, "media", "Media", 46),
    (17, "travel", "Travel", 31),
    (18, "urbanisation", "Urbanisation", 60),
]

ALLOWED_POS = {"İSİM", "FİİL", "SIFAT", "ZARF", "İFADE", "BAĞLAÇ", "EDAT", "ÜNLEM"}
ALLOWED_SECTIONS = {
    "WRITING TASK 1",
    "WRITING TASK 2",
    "SPEAKING PART 1",
    "SPEAKING PART 2",
    "SPEAKING PART 3",
    "READING",
    "LISTENING",
}
REQUIRED_TEXT_FIELDS = [
    "id",
    "word",
    "pos",
    "trMeaning",
    "trExplanation",
    "enDefinition",
    "ieltsWhy",
    "ieltsHow",
]


def fail(errors):
    print("BUILD FAILED:")
    for err in errors:
        print(" -", err)
    sys.exit(1)


def validate_lesson(data, lesson_no, set_id, title, expected_count, errors):
    prefix = f"lesson {lesson_no}"
    if data.get("lesson") != lesson_no:
        errors.append(f"{prefix}: 'lesson' is {data.get('lesson')!r}, expected {lesson_no}")
    if data.get("id") != set_id:
        errors.append(f"{prefix}: 'id' is {data.get('id')!r}, expected {set_id!r}")
    if data.get("title") != title:
        errors.append(f"{prefix}: 'title' is {data.get('title')!r}, expected {title!r}")
    description = (data.get("description") or "").strip()
    if not description:
        errors.append(f"{prefix}: description is empty")

    words = data.get("words")
    if not isinstance(words, list):
        errors.append(f"{prefix}: 'words' is not a list")
        return []
    if len(words) != expected_count:
        errors.append(f"{prefix}: {len(words)} words, expected {expected_count}")

    built = []
    seen_ids = set()
    for idx, w in enumerate(words):
        wp = f"{prefix} word #{idx + 1} ({w.get('word', '?') if isinstance(w, dict) else '?'})"
        if not isinstance(w, dict):
            errors.append(f"{wp}: not an object")
            continue
        for field in REQUIRED_TEXT_FIELDS:
            val = w.get(field)
            if not isinstance(val, str) or not val.strip():
                errors.append(f"{wp}: missing/empty '{field}'")
        wid = w.get("id")
        if wid in seen_ids:
            errors.append(f"{wp}: duplicate id {wid!r}")
        seen_ids.add(wid)
        if w.get("pos") not in ALLOWED_POS:
            errors.append(f"{wp}: invalid pos {w.get('pos')!r}")
        ex = w.get("example")
        if not isinstance(ex, dict):
            errors.append(f"{wp}: missing example object")
        else:
            en = ex.get("en") or ""
            tr = ex.get("tr") or ""
            hl = ex.get("highlight") or ""
            if not en.strip() or not tr.strip() or not hl.strip():
                errors.append(f"{wp}: example.en/tr/highlight must be non-empty")
            elif hl.lower() not in en.lower():
                errors.append(f"{wp}: highlight {hl!r} not found in example.en")
        sections = w.get("ieltsSections")
        if not isinstance(sections, list) or not sections:
            errors.append(f"{wp}: ieltsSections must be a non-empty list")
        else:
            for sec in sections:
                if sec not in ALLOWED_SECTIONS:
                    errors.append(f"{wp}: invalid IELTS section {sec!r}")

        # Back-face study content
        usage_note = w.get("usageNote")
        if not isinstance(usage_note, str) or not usage_note.strip():
            errors.append(f"{wp}: missing/empty 'usageNote'")
        usage_examples = w.get("usageExamples")
        if not isinstance(usage_examples, list) or len(usage_examples) != 3:
            errors.append(f"{wp}: usageExamples must be a list of 3 phrases")
        else:
            for ex_phrase in usage_examples:
                if not isinstance(ex_phrase, str) or not ex_phrase.strip():
                    errors.append(f"{wp}: usageExamples contains an empty phrase")
        synonyms = w.get("synonyms")
        if not isinstance(synonyms, list) or not (4 <= len(synonyms) <= 5):
            errors.append(f"{wp}: synonyms must be a list of 4-5 items")
        else:
            seen_syn = set()
            for syn in synonyms:
                if not isinstance(syn, dict) or set(syn.keys()) != {"word", "tr"}:
                    errors.append(f"{wp}: each synonym must have only 'word' and 'tr'")
                    continue
                sw = (syn.get("word") or "").strip()
                st = (syn.get("tr") or "").strip()
                if not sw or not st:
                    errors.append(f"{wp}: synonym word/tr must be non-empty")
                    continue
                if sw.lower() == str(w.get("word", "")).strip().lower():
                    errors.append(f"{wp}: synonym {sw!r} equals the headword")
                if sw.lower() in seen_syn:
                    errors.append(f"{wp}: duplicate synonym {sw!r}")
                seen_syn.add(sw.lower())
        caution = w.get("caution")
        if not isinstance(caution, str) or not caution.strip():
            errors.append(f"{wp}: missing/empty 'caution'")
        ielts_example = w.get("ieltsExample")
        if not isinstance(ielts_example, str) or not ielts_example.strip():
            errors.append(f"{wp}: missing/empty 'ieltsExample'")
        elif isinstance(ex, dict) and ielts_example.strip().lower() == (ex.get("en") or "").strip().lower():
            errors.append(f"{wp}: ieltsExample must differ from example.en")

        built.append(
            {
                "id": w.get("id"),
                "setId": set_id,
                "word": w.get("word"),
                "pos": w.get("pos"),
                "band": "8.0+",
                "trMeaning": w.get("trMeaning"),
                "trExplanation": w.get("trExplanation"),
                "enDefinition": w.get("enDefinition"),
                "example": {
                    "en": w.get("example", {}).get("en"),
                    "tr": w.get("example", {}).get("tr"),
                    "highlight": w.get("example", {}).get("highlight"),
                },
                "usageNote": w.get("usageNote"),
                "usageExamples": w.get("usageExamples"),
                "synonyms": w.get("synonyms"),
                "caution": w.get("caution"),
                "ieltsSections": w.get("ieltsSections"),
                "ieltsWhy": w.get("ieltsWhy"),
                "ieltsHow": w.get("ieltsHow"),
                "ieltsExample": w.get("ieltsExample"),
            }
        )
    return built


def main():
    files = sorted(glob.glob(os.path.join(SOURCE_DIR, "*.json")))
    by_lesson = {}
    for path in files:
        try:
            data = json.load(open(path, encoding="utf-8"))
        except Exception as exc:  # noqa: BLE001
            fail([f"{os.path.basename(path)}: invalid JSON: {exc}"])
        lesson_no = data.get("lesson")
        if lesson_no in by_lesson:
            fail([f"Duplicate lesson {lesson_no} in {os.path.basename(path)}"])
        by_lesson[lesson_no] = (path, data)

    errors = []
    sets = []
    words = []
    all_ids = set()

    for lesson_no, set_id, title, expected_count in LESSONS:
        if lesson_no not in by_lesson:
            errors.append(f"Missing source file for lesson {lesson_no} ({title})")
            continue
        path, data = by_lesson[lesson_no]
        built = validate_lesson(data, lesson_no, set_id, title, expected_count, errors)
        sets.append(
            {
                "id": set_id,
                "lesson": lesson_no,
                "title": title,
                "shortTitle": title,
                "description": (data.get("description") or "").strip(),
                "bandTarget": "Band 8.0+",
            }
        )
        for w in built:
            if w["id"] in all_ids:
                errors.append(f"Duplicate global word id {w['id']!r}")
            all_ids.add(w["id"])
            words.append(w)

    if errors:
        fail(errors)

    lines = [
        "// firstapp · IELTS Topic-Wise Writing Band 8 Vocabulary (EN / TR)",
        "// Vocabulary source: \"IELTS Topic-Wise Writing Band 8 Vocabulary 2021\" by Kanchan Suyash",
        "// 18 lessons · 1035 words · Definitions, examples and IELTS notes are original study content.",
        "",
        "const FIRSTAPP_SETS = " + json.dumps(sets, ensure_ascii=False, indent=2) + ";",
        "",
        "const FIRSTAPP_WORDS = " + json.dumps(words, ensure_ascii=False, indent=2) + ";",
        "",
    ]
    with open(OUTPUT, "w", encoding="utf-8") as fh:
        fh.write("\n".join(lines))

    print(f"Built data.js: {len(sets)} sets, {len(words)} words, {os.path.getsize(OUTPUT) / 1024:.1f} KB")


if __name__ == "__main__":
    main()
