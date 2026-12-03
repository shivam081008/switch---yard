"""Locale parity check for Switchyard.

Run from the repository root:

    python scripts/check_i18n.py

English (frontend/locales/en.json) is the source of truth. The script fails
when any locale:

* cannot be read as JSON
* is missing a key that English has
* has an extra key that English does not have
* uses different placeholders for a key, for example {count} versus {total}
* has an empty string
* is not listed in frontend/js/i18n.js, or is listed without a file

Plural entries are objects keyed by Intl.PluralRules categories. Their
placeholders are compared as one set per key, so a language may use {count} in
its "one" form where English spells out the number.
"""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LOCALES = ROOT / "frontend" / "locales"
I18N_MODULE = ROOT / "frontend" / "js" / "i18n.js"
SOURCE = "en"

PLACEHOLDER = re.compile(r"\{(\w+)\}")
LANGUAGE_ENTRY = re.compile(r"^\s*code:\s*\"([a-z]{2})\",\s*$", re.MULTILINE)
PLURAL_CATEGORIES = {"zero", "one", "two", "few", "many", "other"}


def flatten(value, prefix=""):
    """Map dotted key paths to their string or plural object value."""
    flat = {}
    if isinstance(value, dict):
        if value and set(value) <= PLURAL_CATEGORIES:
            flat[prefix] = value
            return flat
        for key, child in value.items():
            path = f"{prefix}.{key}" if prefix else key
            flat.update(flatten(child, path))
    else:
        flat[prefix] = value
    return flat


def placeholders(value):
    """Every placeholder used by a string or by any plural category."""
    if isinstance(value, dict):
        found = set()
        for child in value.values():
            found |= placeholders(child)
        return found
    return set(PLACEHOLDER.findall(str(value)))


def strings(value):
    """Every string in a value, so empty translations are caught."""
    if isinstance(value, dict):
        return [child for child in value.values()]
    return [value]


def load(path):
    with path.open(encoding="utf-8") as handle:
        return flatten(json.load(handle))


def main():
    problems = []
    if not LOCALES.is_dir():
        print("i18n check: frontend/locales is missing.")
        return 1
    source_path = LOCALES / f"{SOURCE}.json"
    if not source_path.is_file():
        print("i18n check: frontend/locales/en.json is missing.")
        return 1

    base = load(source_path)
    listed = set(LANGUAGE_ENTRY.findall(I18N_MODULE.read_text(encoding="utf-8")))
    files = sorted(path.stem for path in LOCALES.glob("*.json"))

    if SOURCE not in listed:
        problems.append("i18n.js: en is not listed in LANGUAGES")
    for code in sorted(listed - set(files)):
        problems.append(f"i18n.js: {code} is listed but locales/{code}.json is missing")
    for code in sorted(set(files) - listed):
        problems.append(f"locales/{code}.json exists but is not listed in i18n.js")
    if not listed:
        problems.append("i18n.js: no language entries were found")

    for code in files:
        if code == SOURCE:
            continue
        try:
            table = load(LOCALES / f"{code}.json")
        except json.JSONDecodeError as error:
            problems.append(f"{code}.json: invalid JSON ({error})")
            continue
        missing = sorted(set(base) - set(table))
        extra = sorted(set(table) - set(base))
        for key in missing:
            problems.append(f"{code}.json: missing key {key}")
        for key in extra:
            problems.append(f"{code}.json: extra key {key}")
        for key, value in table.items():
            if key in base:
                expected = placeholders(base[key])
                actual = placeholders(value)
                if expected != actual:
                    problems.append(
                        f"{code}.json: {key} uses {sorted(actual) or 'no placeholders'}, "
                        f"English uses {sorted(expected) or 'no placeholders'}"
                    )
            for text in strings(value):
                if not isinstance(text, str) or not text.strip():
                    problems.append(f"{code}.json: {key} is empty")

    if problems:
        print(f"i18n check: {len(problems)} problem(s) across {len(files)} locales.")
        for problem in problems:
            print(f"  {problem}")
        return 1
    print(
        f"i18n check: {len(files)} locales, {len(base)} keys each, "
        "placeholders match English."
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
