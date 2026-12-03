# Switchyard

Switchyard is a browser based chat app for many AI models, using API keys you supply. When the
active model runs out of tokens, hits a rate limit or goes down, Switchyard can move the same
conversation to the next model in your ranking with the whole history attached. Switching can
happen automatically or only when you approve it.

There is no account, no database and no server side storage. Chats and keys live in your browser.
The Python backend exists only because several providers block direct calls from a browser, so it
acts as a stateless proxy for one request at a time.

## What it does

- Chat with any of nine built in providers: OpenAI, Anthropic, Google Gemini, Mistral, Groq,
  OpenRouter, DeepSeek, xAI, Cerebras, plus any number of your own OpenAI compatible https
  endpoints added from Settings.
- Every key is optional. A provider without a key is shown as Not configured and is never called.
- Streaming answers with a working Stop button. Partial text is kept when you stop or when a
  provider fails, and the next model can continue from that point.
- Automatic failover on rate limits, exhausted quotas, 5xx outages, timeouts and network errors.
- A rejected key (401 or 403) marks that provider as Rejected and moves on.
- A request level 400 (for example blocked content) stops without switching and shows a
  "Retry with a different model" button.
- User ranked fallback order with drag and drop plus keyboard accessible up and down buttons.
- Per provider cooldown after a rate limit, five minutes by default, skipped only for automatic
  switching.
- A global automatic switching toggle. When it is off, the app asks before switching.
- An auto-switch threshold slider in the header, from 1 to 100 percent, with the same control and
  an exact number field in Settings. The value is applied before the first paint and synced across
  tabs. 100 keeps the previous failure-only behaviour.
- Context window handling: a rough token estimate per chat, editable context window per provider,
  trimming of the oldest messages with a summary written by the active model, and a visible note.
- Every assistant message is labelled with the provider and model that produced it, and has a
  retry action.
- Convert to master prompt: one button beside Send rewrites the draft in the message box into a
  clearer, structured prompt, puts it back in the same box and sends nothing. The active model
  does the rewrite with a fixed server side instruction, failover applies to the call, Undo (or
  Ctrl and Z) restores the original draft exactly, and a 200ms cross-fade respects reduced motion.
- Markdown rendering with sanitization, a copy button per message and per code block, self-hosted
  KaTeX for inline and block math, and wide tables that scroll inside their own frame with CSV and
  Markdown copy.
- Message history recall in an empty box, a context meter with 70 and 90 percent states, a draft
  token estimate, a local API key warning before sending, long paste collapse and slash commands.
- Date separators, per-message times with the full date on hover or focus, response details and a
  quote action for selected reply text. Chats export as HTML, plain text or print-ready PDF.
- Key cards show a last four character hint, last used and last checked times, official key and
  billing help links, local per-provider notes and a sequential recheck-all action.
- Multi-tab sync with Web Locks and conflict copies, a storage usage and cleanup view, rolling local
  snapshots with a recovery screen, and a settings-only export and import.
- Opt-in sounds and notifications while the tab is in the background, favicon streaming states,
  line and letter spacing controls, and one-time contextual hints.
- Chats history with search, JSON export and import, and Markdown export. Each chat can be
  pinned to the top of the list, renamed, archived (hidden behind a Show archived toggle) or
  deleted after a confirmation.
- Usage readout beside the model picker. It takes the highest of three honest sources: a fixed
  whitelist of rate limit headers, an optional local token quota with reset periods, and context
  window fill. A source that reports nothing stays "Usage unknown"; no number is invented.
- Image mode from the message bar, with aspect ratio, size, count, negative prompt, seed, style and
  quality options that appear only when the selected model supports them. Images are shown as cards
  with prompt, revised prompt, model, dimensions and seed, plus download, copy, full size dialog,
  regenerate, vary and use prompt. A separate image fallback order and threshold apply.
- Image providers: OpenAI, Google Gemini and Imagen, Stability, Black Forest Labs, xAI, Together,
  fal, OpenRouter and custom OpenAI compatible endpoints. The server fetches image URLs under the
  same SSRF rules as custom endpoints, validates the real file type and never stores an image.
- An Images gallery with search, model filter, sorting, multi-select download, delete and undo.
  Images are Blobs in IndexedDB with soft limits, cleanup tools and optional PNG prompt metadata.
- Custom APIs: add your own OpenAI compatible https endpoint from Settings with a name, base URL,
  model and context window. It gets its own card, key, model picker entry and fallback order slot,
  and the Help page walks through the steps and the limits the server enforces.
- Light, dark and system themes with no flash on load, and keyboard shortcuts.
- A command palette on Ctrl and K (Command and K on macOS), with the header Commands button, fuzzy
  search over translated labels and keywords, recent commands first, disabled reasons, a second
  step for switching model, and a shortcut list generated from the same registry the palette uses.
- Display settings: five font sizes, four chat widths and a compact mode, applied through CSS
  variables before the first paint, with a live preview and a reset button.
- Interface in English, Hindi, Spanish, French, German and Portuguese, with browser detection, a
  remembered override in Settings or the palette, translated labels, statuses and announcements,
  and English as the fallback for any missing entry.
- A first-run walkthrough that picks a provider, links to its key page, tests a key before it is
  stored, can be skipped or resumed, and can be restarted from the palette or the Help page.
- A prompt library with reusable templates, folders and search. Templates use `{{variable}}`
  placeholders that are filled in before the text lands in the message box, and the library opens
  from the composer, the palette or a `?prompts=1` link.
- A cost and usage card on the dashboard. Token counts are local estimates from your chats; spend
  is computed only from rates you enter, with an optional monthly spend alert.
- Search across all chats from the Chats page, with snippets that jump to the matching message.
- A resizable sidebar, pinned chats, date groups and a chat list that works with arrows, Home, End,
  Enter, F2, Delete and type-ahead. It remembers its width and collapsed state, and reopens from
  the toolbar button or Ctrl+Shift+E.

## Architecture

```
browser (plain HTML, CSS, ES modules)
  |  fetch /api/*  with X-Provider-Key (one request, one key)
  v
FastAPI app (backend/)
  - security.py: CSP and other headers, body limit, rate limit, SSRF policy
  - schemas.py: pydantic request and response models
  - routes/: health, providers, test-key, chat stream, summarize
  - providers/: one adapter per provider, plus registry and base class
  - services.py: upstream call orchestration and streaming
  - http_client.py: the httpx client factory (replaced in tests)
```

The backend also serves the frontend files from `frontend/`, so the whole app runs on one origin
and needs no CORS configuration. Static assets are referenced with a content fingerprint
(`?v=<hash>`) so they can be cached for a long time while HTML stays fresh.

The browser holds all state:

- `switchyard.settings`: settings object, schema version 6, which adds language, display, spacing,
  key hint, timestamp, alert, hint and sidebar fields to the older theme, failover and option
  fields.
- `switchyard.keyMeta` and `switchyard.providerNotes`: the last four characters of each saved key,
  last used and checked times, and short local notes per provider. The full key is never copied
  into either record.
- IndexedDB store `snapshots`: up to three rolling chat snapshots, at most one a day or after a
  large change, never containing keys. Image bytes are included only when that option is on.
- `switchyard.providers`: model name, context window and base URL per provider.
- `switchyard.keys` (plain), `switchyard.keys.vault` (encrypted), or session storage.
- IndexedDB database `switchyard`, version 2, with stores `chats` (local storage fallback) and
  `images` (Blobs with a soft delete marker, no fallback because bytes do not fit in settings).
- `switchyard.theme`: the theme choice, so the head script can apply it before paint.

## Requirements

- Python 3.11 or newer
- Node.js 20 or newer, only for the frontend unit tests
- A modern browser

## Local setup

### Windows (PowerShell)

```powershell
cd switchyard
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
pip install -r requirements-dev.txt
python -m uvicorn backend.main:app --reload --port 8000
```

If PowerShell refuses to run the activation script, set the policy for the current user once:

```powershell
Set-ExecutionPolicy -Scope CurrentUser -ExecutionPolicy RemoteSigned
```

### macOS and Linux

```bash
cd switchyard
python3 -m venv .venv
source .venv/bin/activate
python -m pip install --upgrade pip
pip install -r requirements-dev.txt
python -m uvicorn backend.main:app --reload --port 8000
```

Open http://127.0.0.1:8000. Add a key in Settings, then send a message.

Configuration comes from environment variables. Copy `.env.example` to `.env` if you want to
change defaults; the file is ignored by git.

## Running the tests

Backend, from the `switchyard` directory:

```bash
pytest
```

Frontend, from the `switchyard/frontend` directory:

```bash
npm install
npm test
```

`npm install` only fetches `jsdom`, which the markdown tests use to run the real DOMPurify build.
The app itself has no npm runtime dependencies. All vendor files are committed.

### Frontend bundles

The pages load minified bundles from `frontend/dist/`, built with esbuild from the
ES modules under `frontend/js/`. The built files are committed, so the app runs
with plain `uvicorn` and no build step. After editing anything under `frontend/js/`,
rebuild from the `switchyard/frontend` directory:

```bash
npm run build
```

`theme-init.js`, `display-init.js` and `motion.js` are deliberately not bundled:
the first two must run before first paint, and `motion.js` is already deferred by
its position at the end of `<body>`.

Locale parity check, from `switchyard`:

```bash
python scripts/check_i18n.py
```

It compares every file in `frontend/locales/` with `en.json`: missing and extra keys,
placeholders, empty strings, and files that are not listed in `frontend/js/i18n.js`. Exit code 0
means every language has the same entries with the same placeholders.

Repository audit, from `switchyard`:

```bash
python scripts/audit.py
```

It fails on em dashes, emoji, AI badges, CDN loads, inline scripts or event handlers in an HTML
page (the Content Security Policy would refuse them), interface strings outside the locale files,
unpinned requirements, key logging, secret patterns and a committed `.env` file. Exit code 0 means
clean.

The remaining checks are separate so each failure is easy to read:

```bash
python scripts/check_dependencies.py   # exact pins and vendored licenses
python scripts/check_frontend.py       # node --check and CSS structure
python scripts/check_i18n.py           # locale parity
```

## Continuous integration and containers

`.github/workflows/ci.yml` runs on every push to `main`, every pull request and every Monday at
06:00 UTC. Backend tests run on Python 3.11 and 3.12, frontend tests on the current Node LTS, and a
third job runs the audit, locale parity, dependency pins, frontend syntax and `pip-audit` against
`requirements.txt`. Actions are pinned to full commit SHAs, permissions are `contents: read`, and
pip and npm caches are keyed by the lock files. There is no status badge in this README because it
would need a live repository path; add one only after the workflow exists on the default branch.

To run the checks exactly as CI does, install both requirements files, run `npm ci` in `frontend/`,
then run the commands above. To check the workflow locally, install `act` and run
`act pull_request`; without Docker, the individual commands are the practical dry run and are what
this repository verified.

A production container is included:

```bash
docker compose up --build
```

Open http://localhost:8000. The image uses a slim Python base, installs dependencies in a builder
stage, runs as UID 10001, needs no writable filesystem, and checks `/api/health` every 30 seconds.
The compose file sets `read_only`, drops all capabilities and sets `no-new-privileges`. Override
`SWITCHYARD_SITE_URL`, `SWITCHYARD_ALLOWED_HOSTS` and `SWITCHYARD_CONTACT_EMAIL` for a real host.

Security headers are added by `SecurityHeadersMiddleware`, not by the container, so they are the
same in Docker as in a local process. Verify after `docker compose up`:

```bash
curl -sI http://localhost:8000/ | grep -i content-security-policy
curl -sI http://localhost:8000/sw.js | grep -i content-security-policy
curl -s http://localhost:8000/api/health
```

## Pre-commit

```bash
python -m pip install pre-commit
pre-commit install
pre-commit run --all-files
```

The configuration runs the audit, locale parity, dependency pins, JavaScript syntax and CSS checks,
Ruff with formatting, trailing whitespace, large file detection, merge conflict markers, private
key detection and JSON/YAML validation. On Windows use the same commands from PowerShell; if
`pre-commit` is not on PATH, run `python -m pre_commit install`. On macOS and Linux, a virtual
environment is recommended for the same reason. See [CONTRIBUTING.md](CONTRIBUTING.md) for the
full workflow and [docs/writing-style.md](docs/writing-style.md) for interface wording.

### Updating a pinned dependency

1. Change the exact version in `requirements.txt`, `requirements-dev.txt` or
   `frontend/package.json`, then regenerate `frontend/package-lock.json` with `npm install`.
2. For a vendored browser library, download the release, copy the minified file, its license and the
   KaTeX fonts when applicable, and update `frontend/js/vendor/versions.json` with the version,
   license and file list.
3. Run `python scripts/check_dependencies.py`, `python -m pip_audit -r requirements.txt`, the node
   tests and the audit before committing. Never use a range, a tag or a floating `latest`.

## Command palette, display and languages

`frontend/js/commands.js` is the single command registry. Each entry has an id, a translation key
for its label, keywords for search, an optional shortcut, a group, a visibility check against the
current page and an enabled check with a translated reason. `palette.js` renders the list,
`app.js` binds Ctrl and K plus Ctrl and Shift and K, and `help.html` builds its shortcut table from
the registry. Adding a command means adding one entry, then handling its `run(ctx)`.

`frontend/js/display.js` holds the five font steps, four chat widths and the compact flag.
`display-init.js` runs in every page head so the saved values are set before first paint, and the
Appearance tab applies changes immediately through the same function.

### Adding a language

1. Copy `frontend/locales/en.json` to a new file named after the base language tag, for example
   `it.json`, and translate every value. Keep placeholders such as `{count}` and `{step}` exactly
   as they are, and keep plural entries as objects keyed by `zero`, `one`, `two`, `few`, `many` and
   `other` where the language needs them.
2. Add one entry to `LANGUAGES` in `frontend/js/i18n.js` with the code, English name, native name,
   direction and a static `import` of the JSON file. That is the only code change.
3. Run `python scripts/check_i18n.py` and `npm test` from `frontend/`.

The translations in this repository were produced with machine assistance and checked for key and
placeholder parity, not by professional translators or native speakers. Treat them as a starting
point, and correct wording that reads awkwardly in the interface. The Privacy Policy and Terms
keep their full English text as the authoritative version, and both pages show a note in the
chosen language saying so.

## Configuration

All values are optional and non secret.

| Variable | Default | Meaning |
| --- | --- | --- |
| `SWITCHYARD_ENV` | `development`, or `production` on Vercel | `production` enables HSTS and is the recommended deployment value |
| `SWITCHYARD_ALLOWED_HOSTS` | `*` | Comma separated host names the server answers for |
| `SWITCHYARD_RATE_LIMIT_REQUESTS` | `30` | Requests per client IP per window |
| `SWITCHYARD_RATE_LIMIT_WINDOW_SECONDS` | `60` | Rate limit window length |
| `SWITCHYARD_LOG_LEVEL` | `info` | Application log level |
| `SWITCHYARD_UPSTREAM_TIMEOUT_SECONDS` | `60` | Total upstream timeout |
| `SWITCHYARD_CONNECT_TIMEOUT_SECONDS` | `10` | Upstream connect timeout |
| `SWITCHYARD_MAX_REQUEST_BYTES` | `1000000` | Largest accepted request body |
| `SWITCHYARD_MAX_MESSAGES` | `200` | Largest number of messages in one request |
| `SWITCHYARD_MAX_MESSAGE_CHARS` | `32000` | Largest single message |
| `SWITCHYARD_MAX_TOTAL_CHARS` | `400000` | Largest conversation in one request |
| `SWITCHYARD_SITE_URL` | `http://127.0.0.1:8000`, or the Vercel origin | Public origin used for canonical links, the sitemap and security.txt. No trailing slash. |
| `SWITCHYARD_CONTACT_EMAIL` | `[CONTACT_EMAIL]` | Contact address written into `/.well-known/security.txt` |
| `SWITCHYARD_SECURITY_EXPIRES` | `2028-12-31T00:00:00.000Z` | Expiry written into `security.txt`; renew it before this date |

## API

All endpoints live under `/api`. The key is sent in the `X-Provider-Key` header, never in a URL.

- `GET /api/health` returns `{"status": "ok"}`.
- `GET /api/providers` returns the static provider list: id, name, default model suggestions,
  free tier flag and key page URL.
- `POST /api/test-key` with `{provider, model, base_url}` makes one minimal upstream call and
  returns `{status, message}` where status is `valid`, `invalid`, `rate_limited` or `error`.
- `POST /api/chat/stream` with `{provider, model, messages, temperature, max_tokens, system,
  base_url}` returns a server sent event stream with `chunk`, `usage`, `done` and `error` events.
  Error events carry `{kind, message, retry_after_seconds}`, kind being `switch`, `key_rejected`
  or `request_error`.
- `POST /api/summarize` with `{provider, model, messages}` returns `{summary}`.
- `POST /api/enhance` with `{provider, model, text, base_url, mode}` rewrites one draft prompt and
  returns `{prompt}`. `mode` is `text` or `image`; image mode uses a separate fixed instruction.
  It uses the same provider allowlist, key header, SSRF checks and limits as the chat endpoint.
  Failures return `{error: "enhance_failed", kind, message}` with 502 for a switchable error and
  400 otherwise.
- `GET /api/image/providers` returns the image provider catalog, including capabilities and the
  free tier label.
- `POST /api/image/generate` with `{provider, model, prompt, negative_prompt, size, aspect_ratio,
  count, seed, options, base_url}` returns `{images: [{data, mime, width, height, seed,
  revisedPrompt}], usage}`. Image bytes are base64; provider URLs never reach the browser.
- `POST /api/image/test` with `{provider, model, base_url, confirm}` checks an image key. Without
  `confirm` it reports that a real test spends a small amount of credit instead of calling out.

Unknown `/api` routes return JSON with a 404 status. Unknown pages return the 404 page.

## Adding a provider adapter

1. Create one file in `backend/providers/`, for example `myvendor.py`. If the provider speaks the
   OpenAI chat completions format, the adapter is short:

   ```python
   """My vendor adapter."""

   from .base import OpenAICompatibleAdapter, ProviderSpec


   class MyVendorAdapter(OpenAICompatibleAdapter):
       spec = ProviderSpec(
           id="myvendor",
           name="My Vendor",
           base_url="https://api.myvendor.example/v1",
           key_page="https://myvendor.example/keys",
           free_tier=True,
           default_models=("model-small", "model-large"),
       )
   ```

2. Register it in `backend/providers/registry.py`: import the class and add an instance to the
   `ADAPTERS` tuple. That is also the allowlist of hosts the server will call.
3. Add the same metadata to `frontend/js/providers.js`, so the settings card and the model picker
   know the name, suggested models, key page and default context window.
4. Add the key page link to `frontend/help.html`, and add the official key and billing URLs to
   `frontend/js/provider-help.js`. Run `python scripts/check_dependencies.py` and the reading tests;
   the help data test rejects a missing or non-https entry.
5. Add an adapter test in `backend/tests/test_adapters.py` covering the request shape, the stream
   parse and usage extraction. If the provider needs a different request or stream shape, subclass
   `Adapter` and implement `headers`, `chat_payload`, `test_payload`, `parse_stream_payload` and
   `parse_completion`; `backend/providers/anthropic.py` and `google.py` are worked examples.

## Deployment

Any standard Python host works, for example a small VPS behind nginx, or a platform that runs a
Python process.

1. Install the runtime requirements only:

   ```bash
   pip install -r requirements.txt
   ```

2. Set the environment:

   ```bash
   export SWITCHYARD_ENV=production
   export SWITCHYARD_ALLOWED_HOSTS=switchyard.example.com
   ```

   On Windows PowerShell use `$env:SWITCHYARD_ENV = "production"`.

3. Start the server:

   ```bash
   uvicorn backend.main:app --host 127.0.0.1 --port 8000 --no-access-log --proxy-headers
   ```

   Keep the process supervised by systemd, a container runtime or the platform's process manager.
   Use one worker: the per IP rate limit is held in process memory, so several workers would each
   allow the full quota. Raise `--workers` only if you accept that, or move the limit to a shared
   store.

4. Terminate TLS at the proxy and forward to 127.0.0.1:8000. `SWITCHYARD_ENV=production` adds
   `Strict-Transport-Security`, and the app still refuses to run without https for the custom
   endpoint. The only place TLS is required by the app itself is outbound calls.

5. Point the platform health check at `/api/health`, which returns `{"status": "ok"}`.

6. Verify the live headers:

   ```bash
   curl -sI https://switchyard.example.com/ | grep -i content-security-policy
   ```

Notes about HTTPS: browsers treat `http://localhost` as a secure context, which is why local
development works without a certificate. Production must be https, otherwise the passphrase
encryption still works but keys travel in clear text to the server.

### Vercel

The repository deploys as one Vercel Function with no build step. Vercel detects FastAPI from
`requirements.txt`, loads the app from `index.py` at the project root, and sends every request to
it, so the pages, the static files and `/api` behave as they do locally. No rewrite rule, build
command or output directory is needed.

1. Push the repository and import it at vercel.com/new, or run `vercel` from this directory. If the
   repository contains this project in a subdirectory, set the Vercel root directory to
   `switchyard`. Check the settings Vercel saved on import in Project Settings, Build and
   Development: Framework Preset must be FastAPI, Root Directory must be the project root, and
   Build Command and Output Directory must be empty. A value saved in the dashboard wins over
   `vercel.json` when the two disagree, so a wrong preset saved on import is not fixed by pushing
   a corrected `vercel.json` alone.
2. Set `SWITCHYARD_CONTACT_EMAIL`, and for a custom domain `SWITCHYARD_SITE_URL` and
   `SWITCHYARD_ALLOWED_HOSTS`, in Project Settings, then redeploy. Nothing else is required: when
   `VERCEL` is present the app already runs as production and links to the deployment origin that
   Vercel reports, so canonical links, the sitemap and security.txt are correct without setting
   `SWITCHYARD_SITE_URL`.
3. Point the platform health check at `/api/health` and check the live headers with the `curl`
   command above.

Four files carry the deployment and must stay in step with the app:

- `index.py` re-exports `backend.main:app` from the entrypoint name Vercel looks for.
- `vercel.json` sets the framework, the function duration (60 seconds, the ceiling that works
  on the Hobby plan with or without Fluid compute) and the bundle exclusions.
- `.vercelignore` and `.python-version` keep the upload small and the Python version at 3.12.

Any directory the backend reads at runtime has to stay out of `excludeFiles` in `vercel.json`.
`backend/tests/test_vercel.py` fails when an exclusion would drop a page, a stylesheet, a module, a
locale file or a backend module, and it also checks the entrypoint and the platform defaults.

Three platform limits apply on Vercel and not in Docker:

- A function accepts and returns at most 4.5 MB per request. Chat answers stream, so they are not
  affected, but an image response with two or more large images can pass 4.5 MB after base64
  encoding and fail with `FUNCTION_RESPONSE_PAYLOAD_TOO_LARGE`. Ask for one image per request, or
  run the container when you need the larger local limits.
- The app has top level middleware, so Vercel keeps the mounted `/css`, `/js`, `/assets` and
  `/locales` directories in the function instead of promoting them to its CDN. Security headers
  and cache rules are therefore the same as in the container, at the cost of every asset request
  spending function time.
- The per IP rate limit is held in the memory of one function instance, so it is per instance
  rather than per deployment. Vercel's own protections cover the rest.

## Security and privacy notes

- Keys are entered by the user and stored in the browser. The default mode keeps them in local
  storage. The optional passphrase mode encrypts them with PBKDF2-SHA256 (310000 iterations, random
  salt) and AES-GCM (random IV). The passphrase is never stored. The session mode keeps keys in
  session storage only.
- A draft converted with the master prompt button is sent to the chosen provider through the
  backend for that one rewrite, held in memory and never stored, logged or added to the chat.
- Keys travel to the backend in the `X-Provider-Key` header for a single upstream call, then they
  are dropped. The backend has no database, writes no files and logs no headers or bodies. Access
  logging is disabled in the documented start command.
- Any script running on this origin can read browser storage, and keys do pass through the server
  in memory. Both facts are stated in the app's How it works page and Privacy Policy.
- The Content Security Policy is `default-src 'self'` with no inline or eval allowances, plus
  `img-src 'self' blob: data:`, `frame-ancestors 'none'`, `object-src 'none'` and `base-uri 'self'`. All JavaScript is in
  external files, including the vendored KaTeX build. Math is rendered to MathML so no inline
  styles are needed.
- The last four characters of a key are kept as separate metadata so keys can be told apart. Turn
  the hint off in Settings when the screen may be watched. Key and billing help links come from
  `frontend/js/provider-help.js` and open official provider domains in a new tab.
- Provider notes and settings exports stay in local storage and files you download. Snapshots in
  IndexedDB contain chats, never keys, and image bytes only when the opt-in option is on. They are
  removed by "Delete all my data".
- Image prompts and image bytes pass through `/api/image/generate` for one request and are not
  stored, cached or logged. When a provider returns a URL, the backend fetches it itself under the
  same public address rules, checks the real file type and returns only PNG, JPEG or WebP. The
  browser stores generated images as Blobs in IndexedDB; they are never uploaded anywhere else.
- Sound and desktop notifications are off by default. Turning notifications on asks the browser for
  permission, and the notification body is a generic translated status with no chat title, message
  text or model output.
- Model output is rendered as Markdown and always passes through DOMPurify. Links are limited to
  http, https and mailto, open in a new tab, and carry `rel="noopener noreferrer"`.
- The backend only calls the fixed provider hosts, plus the custom endpoint after checking that it
  uses https, contains no credentials and resolves to a public address. The checked address is
  pinned for the connection through the request URL and TLS server name, so a later DNS answer
  cannot redirect the call. Redirects are not followed.
- Request size, message count and message length are limited, and every `/api` request counts
  against a per IP rate limit.
- No analytics, trackers or external requests of any kind. The two typefaces, DM Sans and
  JetBrains Mono, are served from this origin under the SIL Open Font License; both license texts
  are in `frontend/assets/fonts/`.

## Data shapes

```js
/** @typedef {{version: number, theme: string, autoSwitch: boolean,
 *   autoSwitchThresholdPercent: number, providerQuotas: Record<string, object>,
 *   imageQuotas: Record<string, object>, imageFallbackOrder: string[],
 *   imageOptions: Record<string, object>, imageModels: Record<string, string>,
 *   customImageBaseUrl: string, imageStorageLimit: number, imageMaxBytes: number,
 *   embedImageMetadata: boolean, snapshotsIncludeImages: boolean,
 *   cooldownMinutes: number, fallbackOrder: string[], keyStorageMode: string,
 *   globalOptions: {temperature: number, maxTokens: number, systemPrompt: string},
 *   perModelOptions: Record<string, object>, language: string,
 *   fontSize: "small" | "default" | "large" | "larger" | "largest",
 *   chatWidth: "narrow" | "default" | "wide" | "full", compact: boolean,
 *   lineSpacing: "tight" | "default" | "relaxed",
 *   letterSpacing: "default" | "wide", showTimestamps: boolean,
 *   hideKeyHint: boolean, keyWarning: boolean, hintsEnabled: boolean,
 *   seenHints: string[], notificationSound: boolean,
 *   notificationDesktop: boolean, notificationVolume: number,
 *   sidebarWidth: number, sidebarCollapsed: boolean,
 *   providerNotes: Record<string, string>, walkthroughDone: boolean}} Settings */

/** @typedef {{providerId: string, model: string, contextWindow: number,
 *   baseUrl?: string, keyStored: boolean,
 *   status: "not-configured" | "ready" | "rejected" | "cooling"}} ProviderConfig */

/** @typedef {{id: string, title: string, createdAt: number, updatedAt: number,
 *   version: number, pinned?: boolean, messages: Message[], summary?: string,
 *   manualOverride?: boolean}} Chat */

/** @typedef {{id: string, role: "user" | "assistant" | "system-note",
 *   content: string, provider: string | null, model: string | null,
 *   createdAt: number, partial: boolean,
 *   images?: string[], imagePrompt?: string, imageOptions?: object,
 *   details?: {provider: string, model: string, firstTokenMs?: number,
 *     totalMs?: number, promptTokens?: number, replyTokens?: number,
 *     switchReason?: "threshold" | "rate limit" | "quota" | "outage" | "manual",
 *     imageCount?: number, afterSwitch?: boolean}}} Message */

/** @typedef {{id: string, chatId: string, messageId: string, prompt: string,
 *   revisedPrompt: string, provider: string, model: string, width: number,
 *   height: number, seed: number | null, createdAt: number, size: number,
 *   mime: "image/png" | "image/jpeg" | "image/webp", blob: Blob,
 *   deletedAt: number | null}} ImageRecord */
```

Settings carry a schema version and a migration chain in `frontend/js/storage.js`, so an older
stored object is upgraded on load instead of discarded. Imported files are validated field by
field, capped by size and count, and unknown fields are dropped.

## Repository layout

```
switchyard/
  README.md, TESTING.md
  requirements.txt, requirements-dev.txt, .env.example, .gitignore, pytest.ini
  index.py            Vercel entrypoint that re-exports backend.main:app
  vercel.json, .vercelignore, .python-version
  scripts/            make_favicons.py, audit.py, check_i18n.py,
                      check_dependencies.py, check_frontend.py
  backend/
    main.py, config.py, security.py, schemas.py, services.py, http_client.py
    routes/           health.py, providers.py, test_key.py, chat.py, summarize.py,
                      enhance.py
    providers/        base.py, registry.py and one adapter per provider
    tests/            pytest suite and fakes
  frontend/
    index.html, chats.html, settings.html, how-it-works.html, help.html,
    privacy.html, terms.html, 404.html
    css/              tokens.css, base.css, components.css, pages.css
    js/               app.js, chat.js, chats.js, settings.js, storage.js, crypto.js,
                      failover.js, handoff.js, enhance.js, markdown.js, providers.js,
                      api.js, theme.js, theme-init.js, display.js, display-init.js,
                      i18n.js, commands.js, palette.js, walkthrough.js, config.js, ui/
    locales/          en.json, hi.json, es.json, fr.json, de.json, pt.json
    js/vendor/        KaTeX 0.16.11, marked 15.0.7 and DOMPurify 3.2.4 with licenses
                      and versions.json
    assets/           favicon.svg, favicon-dark.svg, favicon-ready.svg,
                      favicon-streaming.svg, favicon-32.png, favicon-64.png,
                      apple-touch-icon.png, icon-192.png, icon-512.png,
                      icon-maskable-512.png, logo.svg, social-preview.png
    tests/            node --test suite
```

The mark is a track switch: two rails diverging at a switch blade, drawn as a flat SVG in
`frontend/assets/logo.svg`. The PNG icons are generated from `scripts/make_favicons.py` and the
social preview from `scripts/make_social_image.py`, both committed, so a normal install does not
need Pillow. Regenerate them with `python scripts/make_favicons.py` and
`python scripts/make_social_image.py` after changing the mark.

## The three placeholders to fill before launch

The legal pages use exactly three placeholders. Replace them in `frontend/privacy.html` and
`frontend/terms.html`:

1. `[CONTACT_EMAIL]` for the contact address in both documents.
2. `[OPERATOR_NAME]` for the person or organisation running the deployment.
3. `[EFFECTIVE_DATE]` for the date the documents take effect.

`frontend/js/config.js` also has a `repoUrl` value. Set it to the public repository URL to show the
source link in the footer; leave it empty to hide the link.

The legal pages are a starting draft written for this code base. They are not legal advice. Have
them reviewed by someone qualified for the jurisdiction the deployment operates in before a public
launch.

## Pre-launch checklist

- [ ] Replace `[CONTACT_EMAIL]`, `[OPERATOR_NAME]` and `[EFFECTIVE_DATE]`.
- [ ] Review both legal pages and the wording about provider policies for your jurisdiction.
- [ ] Set `repoUrl` in `frontend/js/config.js` or leave it empty on purpose.
- [ ] Confirm `.env` is not tracked and `git log --all -- .env` shows no history for it.
- [ ] Run `python scripts/audit.py` and expect zero findings.
- [ ] Run `pytest` and `npm test` with `SWITCHYARD_ENV=production` set.
- [ ] Set `SWITCHYARD_ALLOWED_HOSTS` to your real host name.
- [ ] Check `curl -sI https://your-host/` for the Content Security Policy and HSTS headers.
- [ ] Confirm the process manager restarts the server and that `/api/health` is monitored.
- [ ] Confirm no request bodies or headers appear in your platform logs.

## Version 2.4 additions

The 2.4 release is a design and workflow pass: a flat redesign of every page, a Gemini-style chat
view, a prompt library, a cost and usage card, search across all chats, a new track-switch logo,
and sidebar fixes. The frontend is bundled with esbuild (`npm run build` after editing
`frontend/js/`), with a Playwright suite (`npm run test:e2e`) covering the landing and app pages,
chat sending and switching, language, theme, images, compare and the sidebar.

- The redesign removes every gradient, uses one warm paper and solid teal palette with uniform
  spacing, and keeps the chat page scoped to its own blue-grey styling so the other pages keep
  their palette. Changing the interface language never changes the chat's reply language.
- The prompt library stores up to 50 templates with `{{variable}}` placeholders, folders and
  search, and opens from the composer, the palette or `?prompts=1`.
- The dashboard card totals local token estimates per provider, computes spend only from rates
  entered in Settings, and warns at a monthly alert amount.
- The Chats page search matches message text, shows a snippet with the match highlighted, and jumps
  to the message in the chat.
- The sidebar drags to resize, collapses to the toolbar button, remembers both, and gains palette
  and shortcut (Ctrl+Shift+E) toggles alongside a light/dark theme toggle.

## Version 2.2 additions

The 2.2 release adds the automatic switch threshold and image generation. Settings use schema
version 7, with a migration from version 6, export and import validation, and cleanup in "Delete
all my data".

### Automatic switch threshold

- The header control sits beside the theme toggle. It is a native range from 1 to 100 with the
  value always visible, a translated `aria-valuetext`, polite announcements on release, and a
  popover below 700px that does not push the theme toggle off screen.
- Keyboard: arrows change by one, Home and End jump to 1 and 100, PageUp and PageDown change by
  ten. The control is disabled, with a tooltip explaining why, when automatic switching is off or
  fewer than two text providers have a key.
- Settings, Fallback order has the same slider and a number field, plus a plain explanation of the
  three usage sources and the between-messages rule.
- Commands: set an exact threshold, and 50, 75, 90 and 100 percent. The palette, shortcuts and Help
  list all read the same registry.
- Switching skips cooling, rejected and keyless providers, and providers at or above the threshold
  on any known source. Unknown usage is allowed as a target. If every model is above the threshold,
  the current model stays and one notice explains it.
- A manual model choice pauses threshold switching in that chat. The readout shows the manual state
  and one button resumes automatic switching.
- Every switched reply records "Switched because" in its details: threshold, rate limit, quota,
  outage or manual.

### Images

- Text and Image modes share the message bar. Image mode appears from the mode switch, the palette
  and `/image`. The model picker lists only image providers with a key.
- Options are remembered per model. Only supported controls are shown, and unsupported options are
  never silently sent.
- Generating shows elapsed time and a Cancel button. Failures show a plain card with Retry and Try
  another model. Content policy refusals are shown as a declined prompt and never switch models.
- Image cards carry the prompt, revised prompt, provider, model, dimensions and seed, with
  download, copy, full size dialog (focus trapped, Escape closes, arrow keys move), regenerate,
  vary and use prompt. Alt text is built from the prompt and the generated-image fact.
- Convert to master prompt works in image mode with an image-specific instruction on the server.
  It still replaces the draft with Undo and generates nothing until you press Generate.
- Images live as Blobs in IndexedDB, not in settings or chat JSON. Soft limits warn, and cleanup
  works by date, by chat, or by emptying the image trash. Snapshots include images only when the
  option is on, off by default.
- The Images page shows every image with search, model filter, sorting, multi-select download and
  delete with undo. JSON export can include image data; HTML export embeds it. Image files can be
  downloaded one by one.
- Text models never receive image bytes. Their history keeps the prompt and a short note that an
  image was generated.
- Privacy, Help and How it works explain that prompts go to the chosen image provider, that the
  backend relays but does not store images, and that generated images stay in the browser.

## Version 2.1 additions

The 2.1 release is a polish pass over input, reading, navigation, keys, data safety and project
quality. Every new setting is in schema version 6 with a migration, export validation and cleanup
in "Delete all my data".

### Message box

- Up and Down recall earlier user messages in the current chat, newest first, without losing an
  unsent draft. The draft returns when you move past the newest entry.
- A thin context meter shows estimated tokens against the active model context window. At 70 and 90
  percent it changes colour and label, and its tooltip explains summaries and model switches.
- Drafts over 200 characters show an approximate token count, labelled as an estimate.
- A local scanner checks the draft for provider keys, private key headers and high-entropy tokens
  before sending or converting. It shows the match type only, offers Remove it, Send anyway or
  Cancel, and never stores or logs the matched text. Turn the warning off in Settings.
- Pasted text over 3000 characters collapses to a block with the first line, the character count
  and Expand. The full text is sent and remains editable.
- Typing `/` opens slash commands from the same registry as the palette, with arrows, Enter, Escape
  and filtering. Slash text is never sent as a message.

### Reading replies

- KaTeX 0.16.11 is vendored with its fonts and loaded on demand. Output is sanitized as MathML,
  malformed math falls back to raw text, and print and virtualized heights include rendered math.
- Wide tables scroll sideways, take focus visibly, and copy as CSV or Markdown with correct escaping.
- Date separators use Today, Yesterday and localized dates. Each message shows a time, with the full
  date on hover and keyboard focus; timestamps can be hidden.
- A collapsed Details row lists model, provider, first word time, total time, approximate tokens and
  whether an automatic switch produced the reply. Values are stored with the message and exported.
- Selecting reply text offers Quote in message, also available from the palette.
- Chats export as self-contained sanitized HTML, plain text, or print to PDF through the browser.
  The dialog states what is included, and no export contains keys.

### Sidebar and keys

- The sidebar resizes by drag or arrow keys on its separator handle, remembers width and collapsed
  state, and becomes an overlay on mobile. Chats group under Pinned, Today, Yesterday, Previous 7
  days and Older. Pinning is available from the chat menu, palette and shortcut.
- The chat list supports Up, Down, Home, End, Enter, F2, Delete and type-ahead, with roving tabindex.
- Key cards show only a masked last four hint, the last used and checked times, official key and
  billing links for rejected keys and quota errors, a length-limited local note and a recheck-all
  action with progress and cancel. Rechecking never changes a stored key.

### Data safety and small details

- Tabs synchronize through BroadcastChannel with a storage fallback, and writes take a Web Lock.
  Chats carry versions; equal versions with different content keep both as a conflict copy.
- Data and privacy shows storage usage by area, with a preview and confirmation before deleting old
  chats, emptying the trash or clearing cached app files.
- Up to three rolling snapshots are kept in IndexedDB. A damaged chat store opens a recovery screen
  that offers the newest valid snapshot, a damaged-data export, or a confirmed fresh start.
- Settings and presets export and import separately from chats and keys, with validation, migration
  and a preview of changed fields.
- Sound and desktop notifications are opt-in, ask permission only after the switch, and carry a
  generic status without content. Favicons swap for streaming and ready states while the tab is
  hidden. Line and letter spacing join the pre-paint display settings. One-time hints can be turned
  off or reset in Settings.

## Version 2.0 additions

The 2.0 release adds reliability, accessibility and launch files on top of the existing chat.

- Drafts are saved locally about half a second after typing stops and restored when the chat or page is opened. Sending or clearing the box clears the draft.
- Deleting a chat or a message moves it to a Trash view, offers Undo for ten seconds, keeps it for thirty days and is removed by "Delete all my data".
- Auto-lock (Off, 5, 15, 30 or 60 minutes, default 15) clears decrypted keys after inactivity in passphrase mode. A streaming reply finishes first. Chats stay readable while locked.
- Quick clear hides the conversation and clears keys from memory without deleting saved data. The header button and the command use Ctrl+Shift+Delete, which can be remapped.
- An offline banner pauses sending, an online banner confirms the return, and a failed message keeps its Retry action.
- Diagnostics in Help are previewed before copying and contain versions, browser family, theme, language, feature flags, provider names and error categories only.
- Smart scrolling follows new text only near the bottom, with Jump to latest and an unread count.
- Each message has a menu: copy, copy as Markdown, quote, edit and regenerate with versions, and delete with undo.
- Code blocks show a language label and offer wrap, line numbers, copy and download with a matching extension.
- Each chat can have its own system prompt and preferred model. Four starter presets ship: General assistant, Coding helper, Proofreader and Explain simply.
- Four example prompts fill the composer without sending.
- The tab title can show Replying, Reply ready or Reply failed while the tab is in the background.
- A high contrast theme, six accent colours, a self-hosted readable font and a print stylesheet are available in Appearance. System follows `prefers-contrast`.
- Shortcut remapping lives in Settings, with conflict and reserved key warnings. Settings search uses the palette scorer and jumps to the first match on Enter.
- Above about 150 messages the chat draws only nearby messages. Printing draws all of them first.
- Switchyard is installable. The service worker caches only static shell files and locale files, never `/api`, and the update notice waits for the reader to reload.
- Export files can be dropped on the Chats page. A preview with counts, dates and titles appears before Merge or Cancel.
- A What's new page reads `frontend/js/releases.js`, and the footer version comes from `frontend/js/version.js`.
- The backend serves `robots.txt`, `sitemap.xml`, `/.well-known/security.txt`, the manifest and the service worker, and returns translated 404, 429 and 500 pages while API paths stay JSON.

### Adding or editing a preset

Starter presets live in `frontend/js/presets.js` as translation keys, so edit the four prompt values in `frontend/locales/*.json` (`preset.general.prompt` and the other three) and keep the same key in every language. User presets are created from the chat settings panel and are stored under `switchyard.presets`; they are included in "Delete all my data" and in the settings-only export, never in a chat export.

### Adding a shortcut

Add `shortcut: "Ctrl+Alt+K"` to the command in `frontend/js/commands.js`. The palette, Help table and Settings shortcut list read the registry, so one change is enough. Users can override it in Settings, and overrides are stored in `settings.shortcuts`. Reserved combinations are listed in `frontend/js/shortcuts.js`.

### Bumping the version and the changelog

1. Change `APP_VERSION` and `APP_RELEASED` in `frontend/js/version.js`. The backend reads the same constant, the service worker imports it and the footer prints it.
2. Add a release object at the top of `frontend/js/releases.js` with the same version, the date and translation keys for its changes.
3. Add those keys to every locale and run `python scripts/check_i18n.py`.
4. The asset query string comes from a hash of the frontend files, so a restart of the server is enough for new assets.

### Renewing security.txt

`/.well-known/security.txt` writes the `Expires` value from `SWITCHYARD_SECURITY_EXPIRES`. The default is 2028-12-31. Before that date, set a new ISO 8601 timestamp in the environment, update the default in `backend/config.py`, and deploy. The README records the renewal here so the date is not forgotten.

### Font credit and licence

The readable font option uses Atkinson Hyperlegible by the Braille Institute of America. The WOFF2 file and the SIL Open Font License are stored in `frontend/assets/fonts/` (`atkinson-hyperlegible-regular.woff2` and `atkinson-hyperlegible-license.txt`). The file is only requested when the option is enabled.

## No accounts

Switchyard does not have accounts or sign-in. Opening `/app` is enough to use the
application, and the backend accepts a model request without a token. There is no
session cookie, no user table and no email address on file. Keys, prompts, chats
and images stay in the browser, and the server stores nothing.

The dashboard at `/app` summarises what is in this browser. `/app/chat/<id>`,
`/app/chats`, `/app/compare`, `/app/studio` and `/app/settings/<tab>` serve the
same application pages without a gate.
