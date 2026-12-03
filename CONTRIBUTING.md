# Contributing to Switchyard

Switchyard is a browser first chat client with a stateless Python proxy. Contributions are welcome
when they keep the app fast, private and usable without a mouse.

## Setup

You need Python 3.11 or newer, Node 20 or newer (tests only) and, for the container, Docker.

```bash
python -m venv .venv
source .venv/bin/activate        # Windows: .venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt -r requirements-dev.txt
cd frontend && npm ci && cd ..
python -m uvicorn backend.main:app --reload --port 8000
```

Open http://127.0.0.1:8000. There is no build step. The browser loads ES modules directly and the
vendored libraries are committed.

## Tests and checks

Run these before opening a pull request:

```bash
python -m pytest -q
cd frontend && npm test && cd ..
python scripts/audit.py
python scripts/check_i18n.py
python scripts/check_dependencies.py
python scripts/check_frontend.py
python -m pip_audit -r requirements.txt
```

The GitHub Actions workflow runs the same commands on Python 3.11 and 3.12 and on Node LTS. It also
runs weekly to catch new advisories. See TESTING.md for manual checks and current results.

Install the hooks once:

```bash
python -m pip install pre-commit
python -m pre_commit install
python -m pre_commit run --all-files
```

## Design rules

These are product requirements, not preferences:

- No emoji, no em dashes, no pill buttons, no gradients, no fake content or metrics, no "made with
  AI" marks. Flat colours, small radii, no scroll-triggered animation and no cursor effects.
- No CDN assets and no inline scripts. The Content Security Policy is strict. Vendor a library with
  a pinned version and its license file, and list it in `frontend/js/vendor/versions.json`.
- Keys and message text never reach storage, logs or analytics on the server. Anything new stays in
  the browser unless the user sends it to the provider they chose.
- Every interface string goes through `t()` and exists in all six locale files. English is the
  source of truth. Follow [docs/writing-style.md](docs/writing-style.md).
- Every action belongs in `frontend/js/commands.js`. The palette, Help table and remappable
  shortcuts read that registry.
- Every setting needs a schema bump, a migration, normalization, inclusion in settings export and
  import validation, and cleanup in "Delete all my data".
- New work must hold up in light, dark and high contrast themes, every accent, the readable font,
  compact mode, every font size and width, at 360, 768 and 1440 pixels, with keyboard only, with a
  screen reader, and under `prefers-reduced-motion`.
- Virtualization, drafts, trash and undo, message branching and the service worker must keep
  working. The service worker must never cache `/api`.

## Adding a provider

1. Add an adapter in `backend/providers/`, subclassing `OpenAICompatibleAdapter` when the provider
   speaks that format, or `Adapter` when it does not.
2. Register the adapter in `backend/providers/registry.py`. This is also the host allowlist.
3. Add matching metadata to `frontend/js/providers.js`: name, models, key page, context window.
4. Add the official key creation and billing pages to `frontend/js/provider-help.js`.
5. Add the key link to `frontend/help.html`.
6. Cover payload shape, stream parsing, usage and error mapping in `backend/tests/test_adapters.py`
   and `backend/tests/test_stream_errors.py`, then run all checks.

## Adding a language

1. Copy `frontend/locales/en.json` to the new base language tag.
2. Translate every value. Keep placeholders such as `{count}` and plural objects exact.
3. Add one `LANGUAGES` entry with a static import in `frontend/js/i18n.js`.
4. Run `python scripts/check_i18n.py` and the frontend tests. Do not leave English text as a
   placeholder unless the term is a product name.

## Adding a command

Add one entry to `frontend/js/commands.js` with an id, label key, keywords, group, optional
shortcut, visibility check and a translated disabled reason. Implement `run(ctx)`. Add the label
and any new strings to every locale. The palette, Help shortcut table and Settings list update
automatically.

## Adding a preset

Starter presets live in `frontend/js/presets.js` as translation keys. Edit the prompt values in
`frontend/locales/*.json` and keep the same keys everywhere. User presets are stored locally and
travel in the settings-only export.

## Commit messages

Use a short imperative subject, then a blank line and a paragraph explaining why the change is
needed when it is not obvious. Keep one concern per commit. Do not include keys, personal data or
generated binaries that the repository does not already track. Pull requests should fill in the
template and mention the checks you ran.

## Reporting bugs

Use the bug report template. Press Copy diagnostics in Settings first; it contains versions and
error categories but no keys, messages or chat titles. Never paste an API key or private chat text
into an issue or a pull request.
