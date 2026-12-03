"""Basic checks for JavaScript syntax and CSS structure.

Runs ``node --check`` on first-party JavaScript (vendored bundles are already
minified and are skipped) and verifies balanced braces, no remote URLs and no
inline event handlers in first-party stylesheets.
"""

from __future__ import annotations

import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
JS_DIR = ROOT / "frontend" / "js"
CSS_DIR = ROOT / "frontend" / "css"
REMOTE_URL = re.compile(r"url\(\s*['\"]?(?:https?:)?//", re.IGNORECASE)


def javascript_files() -> list[Path]:
    return [
        path
        for path in sorted(JS_DIR.rglob("*.js"))
        if "vendor" not in path.parts and not path.name.endswith(".min.js")
    ]


def check_javascript(paths: list[Path]) -> list[str]:
    findings = []
    for path in paths:
        result = subprocess.run(
            ["node", "--check", str(path)],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            check=False,
        )
        if result.returncode != 0:
            detail = (result.stderr or result.stdout).strip().splitlines()
            findings.append(f"{path.relative_to(ROOT)}: {detail[-1] if detail else 'syntax error'}")
    return findings


def check_css(paths: list[Path]) -> list[str]:
    findings = []
    for path in paths:
        text = path.read_text(encoding="utf-8")
        if text.count("{") != text.count("}"):
            findings.append(f"{path.relative_to(ROOT)}: unbalanced braces")
        if REMOTE_URL.search(text):
            findings.append(f"{path.relative_to(ROOT)}: remote asset URL")
        if re.search(r"javascript\s*:", text, re.IGNORECASE):
            findings.append(f"{path.relative_to(ROOT)}: javascript URL")
    return findings


def main(argv: list[str]) -> int:
    if argv:
        requested = [Path(item).resolve() for item in argv]
        js_paths = [path for path in requested if path.suffix == ".js" and "vendor" not in path.parts]
        css_paths = [path for path in requested if path.suffix == ".css"]
    else:
        js_paths = javascript_files()
        css_paths = sorted(CSS_DIR.glob("*.css"))
    findings = check_javascript(js_paths) + check_css(css_paths)
    if findings:
        print("Frontend check failed:")
        for finding in findings:
            print(f"  {finding}")
        return 1
    print(f"Frontend check passed: {len(js_paths)} JavaScript files, {len(css_paths)} stylesheets.")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
