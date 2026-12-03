"""Check that every dependency is pinned and every vendored library is recorded.

Python packages must use an exact ``==`` version in requirements files. Frontend
development dependencies must be exact versions. Vendored browser libraries are
listed in ``frontend/js/vendor/versions.json`` with a version, a license and a
license file that exists next to the code.
"""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
REQUIREMENTS = [ROOT / "requirements.txt", ROOT / "requirements-dev.txt"]
PACKAGE_JSON = ROOT / "frontend" / "package.json"
VENDOR = ROOT / "frontend" / "js" / "vendor"
VERSIONS = VENDOR / "versions.json"
EXACT = re.compile(r"^[A-Za-z0-9_.\-\[\]]+==[A-Za-z0-9_.\-]+$")
EXACT_SEMVER = re.compile(r"^\d+\.\d+\.\d+$")


def check_requirements() -> list[str]:
    findings: list[str] = []
    for path in REQUIREMENTS:
        if not path.exists():
            findings.append(f"{path.name}: file is missing")
            continue
        for number, raw in enumerate(path.read_text(encoding="utf-8").splitlines(), start=1):
            line = raw.split("#", 1)[0].strip()
            if not line or line.startswith(("-r", "-c")):
                continue
            if not EXACT.match(line):
                findings.append(f"{path.name}:{number}: not pinned exactly: {line}")
    return findings


def check_package() -> list[str]:
    if not PACKAGE_JSON.exists():
        return ["frontend/package.json: file is missing"]
    data = json.loads(PACKAGE_JSON.read_text(encoding="utf-8"))
    findings = []
    for section in ("dependencies", "devDependencies"):
        for name, version in (data.get(section) or {}).items():
            if not EXACT_SEMVER.match(str(version)):
                findings.append(f"frontend/package.json: {name} is not pinned exactly")
    return findings


def check_vendor() -> list[str]:
    if not VERSIONS.exists():
        return ["frontend/js/vendor/versions.json: file is missing"]
    data = json.loads(VERSIONS.read_text(encoding="utf-8"))
    findings = []
    declared: set[str] = set()
    for name, entry in data.items():
        version = str(entry.get("version", ""))
        if not EXACT_SEMVER.match(version):
            findings.append(f"vendor {name}: version is not pinned exactly")
        if not entry.get("license"):
            findings.append(f"vendor {name}: license is not recorded")
        license_file = VENDOR / str(entry.get("licenseFile", ""))
        if not entry.get("licenseFile") or not license_file.is_file():
            findings.append(f"vendor {name}: license file is missing")
        files = entry.get("files") or []
        if not files:
            findings.append(f"vendor {name}: no files are listed")
        for relative in files:
            declared.add(relative)
            if not (VENDOR / relative).is_file():
                findings.append(f"vendor {name}: {relative} is missing")
    for path in sorted(VENDOR.rglob("*")):
        if not path.is_file():
            continue
        if "licen" in path.name.lower() or path.name.lower().endswith((".md", ".json")):
            continue
        relative = path.relative_to(VENDOR).as_posix()
        if relative not in declared:
            findings.append(f"vendor: {relative} is not recorded in versions.json")
    return findings


def main() -> int:
    findings = check_requirements() + check_package() + check_vendor()
    if findings:
        print("Dependency check failed:")
        for finding in findings:
            print(f"  {finding}")
        return 1
    count = len(json.loads(VERSIONS.read_text(encoding="utf-8")))
    print(f"Dependency check passed: pinned Python and npm packages, {count} vendored libraries recorded.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
