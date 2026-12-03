"""Repository audit for Switchyard.

Run from the repository root:

    python scripts/audit.py

The script fails with a non zero exit code when it finds any of the following:

* an em dash character anywhere in a text file
* an emoji character anywhere in a text file
* a badge or phrase claiming the app was made by AI
* a script, style sheet or font loaded from a CDN
* an inline script or inline event handler in an HTML page, which a strict
  Content Security Policy would refuse
* a log call that mentions a key, secret or passphrase
* fake or placeholder content such as lorem ipsum, unfinished notes or made up names
* a file that looks like it contains a real secret
* a real .env file committed next to the example
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

SKIP_DIRS = {
    ".git",
    ".venv",
    "venv",
    "node_modules",
    "__pycache__",
    ".pytest_cache",
    ".mypy_cache",
    ".ruff_cache",
    "htmlcov",
    "dist",
    "build",
    ".idea",
    ".vscode",
}

TEXT_SUFFIXES = {
    ".py",
    ".js",
    ".mjs",
    ".css",
    ".html",
    ".md",
    ".json",
    ".txt",
    ".ini",
    ".cfg",
    ".toml",
    ".yml",
    ".yaml",
    ".svg",
    ".example",
    ".gitignore",
}

CODE_SUFFIXES = {".py", ".js", ".mjs", ".html"}

EM_DASH = "\u2014"

EMOJI_RANGES = (
    (0x1F000, 0x1FAFF),
    (0x1F1E6, 0x1F1FF),
    (0x2600, 0x27BF),
    (0x2B00, 0x2BFF),
    (0xFE0F, 0xFE0F),
    (0x2049, 0x2049),
    (0x203C, 0x203C),
)

AI_BADGE_PATTERNS = (
    re.compile(r"made\s+with\s+ai", re.IGNORECASE),
    re.compile(r"built\s+with\s+ai", re.IGNORECASE),
    re.compile(r"generated\s+with\s+ai", re.IGNORECASE),
    re.compile(r"powered\s+by\s+ai", re.IGNORECASE),
    re.compile(r"ai[- ]generated\s+badge", re.IGNORECASE),
    re.compile(r"created\s+by\s+ai", re.IGNORECASE),
)

CDN_PATTERNS = (
    re.compile(r"<script[^>]+src\s*=\s*[\"']https?://", re.IGNORECASE),
    re.compile(
        r"<link[^>]+href\s*=\s*[\"']https?://[^\"']*\.(?:css|woff2?|ttf|otf)",
        re.IGNORECASE,
    ),
    re.compile(r"@import\s+(?:url\()?\s*[\"']?https?://", re.IGNORECASE),
    re.compile(
        r"https?://(?:cdn\.|cdnjs\.|unpkg\.com|jsdelivr\.net|fonts\.googleapis\.com|fonts\.gstatic\.com|ajax\.googleapis\.com)",
        re.IGNORECASE,
    ),
)

INLINE_SCRIPT = re.compile(
    r"<script\b(?![^>]*\bsrc\s*=)(?![^>]*type\s*=\s*[\"']application/(?:ld\+)?json[\"'])[^>]*>",
    re.IGNORECASE,
)
INLINE_HANDLER = re.compile(r"<[a-z][^>]*?\son[a-z]+\s*=", re.IGNORECASE)

LOG_CALL = re.compile(
    r"\b(?:console\.(?:log|info|warn|error|debug|trace)|print|logger\.[a-z]+|logging\.[a-z]+)\s*\("
)
FAKE_CONTENT = re.compile(
    r"lorem\s+ipsum|\b(?:TODO|FIXME)\s*[:()]|\bJohn\s+Doe\b|\bJane\s+Doe\b|Acme\s+Corp|fake\s+data|dummy\s+data|coming\s+soon",
    re.IGNORECASE,
)
# Literal interface text outside the locale files. Falls back to English only
# in HTML, which the translation pass already treats as source text.
HARDCODED_UI = re.compile(
    r"\b(?:showToast|showChatHint)\(\s*\"[A-Z][^\"]{6,}\""
    r"|\b(?:text|title|placeholder|label):\s*\"[A-Z][a-z]+(?: [^\"]+){2,}\""
)

SENSITIVE_WORD = re.compile(
    r"api[_-]?key|provider[_-]?key|providerkey|passphrase|secret|bearer|authorization|credential",
    re.IGNORECASE,
)

SECRET_PATTERNS = (
    (re.compile(r"AKIA[0-9A-Z]{16}"), "AWS access key id"),
    (re.compile(r"sk-[A-Za-z0-9]{20,}"), "OpenAI style secret key"),
    (re.compile(r"gsk_[A-Za-z0-9]{20,}"), "Groq secret key"),
    (re.compile(r"AIza[0-9A-Za-z_-]{35}"), "Google API key"),
    (re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----"), "private key block"),
    (re.compile(r"xox[baprs]-[A-Za-z0-9-]{10,}"), "Slack token"),
    (re.compile(r"ghp_[A-Za-z0-9]{20,}"), "GitHub token"),
    (
        re.compile(r"(?i)\b(?:db_password|database_password|secret_key)\s*=\s*[\"'][^\"']{6,}[\"']"),
        "hardcoded credential assignment",
    ),
)


def is_emoji(character: str) -> bool:
    code = ord(character)
    return any(start <= code <= end for start, end in EMOJI_RANGES)


def iter_text_files() -> list[Path]:
    files: list[Path] = []
    for path in sorted(ROOT.rglob("*")):
        if not path.is_file():
            continue
        relative = path.relative_to(ROOT)
        if any(part in SKIP_DIRS for part in relative.parts):
            continue
        if path.stat().st_size > 4_000_000:
            continue
        suffix = path.suffix.lower()
        if suffix in TEXT_SUFFIXES or path.name in {".gitignore", ".env.example"}:
            files.append(path)
    return files


def audit() -> list[str]:
    findings: list[str] = []

    env_file = ROOT / ".env"
    if env_file.exists():
        findings.append(".env: a real environment file is present; it must stay untracked")

    for path in iter_text_files():
        relative = path.relative_to(ROOT).as_posix()
        try:
            text = path.read_text(encoding="utf-8")
        except UnicodeDecodeError:
            continue
        lines = text.splitlines()
        for number, line in enumerate(lines, start=1):
            location = f"{relative}:{number}"
            if EM_DASH in line:
                findings.append(f"{location}: em dash character")
            for character in line:
                if is_emoji(character):
                    findings.append(
                        f"{location}: emoji character U+{ord(character):04X}"
                    )
                    break
            for pattern in AI_BADGE_PATTERNS:
                if pattern.search(line):
                    findings.append(f"{location}: AI badge phrase '{pattern.pattern}'")
                    break
            for pattern in CDN_PATTERNS:
                if pattern.search(line):
                    findings.append(f"{location}: resource loaded from a CDN")
                    break
            if path.suffix.lower() == ".html":
                if INLINE_SCRIPT.search(line):
                    findings.append(f"{location}: inline script blocked by the CSP")
                if INLINE_HANDLER.search(line):
                    findings.append(f"{location}: inline event handler blocked by the CSP")
            if path.suffix.lower() in CODE_SUFFIXES:
                if LOG_CALL.search(line) and SENSITIVE_WORD.search(line):
                    findings.append(f"{location}: log call mentions a key or secret")
            if relative != "scripts/audit.py" and FAKE_CONTENT.search(line):
                findings.append(f"{location}: fake or placeholder content")
            if path.suffix.lower() == ".js" and "/vendor/" not in relative and "/tests/" not in relative and "/e2e/" not in relative:
                if HARDCODED_UI.search(line):
                    findings.append(f"{location}: interface text outside the locale files")
            if path.name.startswith("requirements") and path.suffix == ".txt":
                stripped = line.strip()
                if stripped and not stripped.startswith(("#", "-r", "-c")) and "==" not in stripped:
                    findings.append(f"{location}: dependency without an exact pinned version")
            for pattern, label in SECRET_PATTERNS:
                if pattern.search(line):
                    findings.append(f"{location}: possible secret ({label})")

    return findings


def main() -> int:
    findings = audit()
    if not findings:
        print("Switchyard audit: 0 findings.")
        print(
            "Checked for em dashes, emoji, AI badges, CDN resources, "
            "inline scripts, key logging, secret patterns and a committed .env file."
        )
        return 0
    print(f"Switchyard audit: {len(findings)} finding(s).")
    for finding in findings:
        print(f"  {finding}")
    return 1


if __name__ == "__main__":
    sys.exit(main())
