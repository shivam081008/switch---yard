# Testing

This file records what was run, what it produced, and what was not verified. Results below are
from a Windows 11 machine with Python 3.15.0 and Node 24.22.0, against the code in this
repository.

## How to run everything

```bash
# backend, from switchyard/
pytest

# frontend, from switchyard/frontend/ (npm install once, for jsdom)
npm test

# locale parity, from switchyard/
python scripts/check_i18n.py

# repository audit, from switchyard/
python scripts/audit.py

# exact pins, licenses and frontend syntax, from switchyard/
python scripts/check_dependencies.py
python scripts/check_frontend.py

# known vulnerabilities in pinned Python packages, from switchyard/
python -m pip_audit -r requirements.txt
```

`check_i18n.py` compares every locale with `en.json` and fails on a missing or extra key, a
different placeholder set, an empty string, or a file that is not listed in `frontend/js/i18n.js`.
Its current output is:

```
i18n check: 6 locales, 931 keys each, placeholders match English.
```

No test touches a real provider. Every upstream call goes through
`backend/tests/fakes.py`, which replaces `http_client.build_client`, so both streaming and non
streaming calls are replayed from prepared responses. The frontend tests never call `fetch`.

## Automated results

### Backend: 232 tests, all passing

```
232 passed in 2.38s
```

The single warning is Starlette's own deprecation notice about `TestClient` and httpx, raised from
inside the installed `fastapi` package. It is not produced by project code.

| File | Tests | Covers |
| --- | --- | --- |
| `test_adapters.py` | 22 | Registry contents, public metadata, https endpoints, request payload shape per provider, system message handling, system note skipping, stream chunk parsing, usage extraction, `[DONE]`, malformed frames, error frames, non streaming completion parsing, custom endpoint URLs, SSE frame splitting |
| `test_errors.py` | 24 | 429, 401, 403, 402, 500, 502, 503, 504, 400 with and without quota words, 404, 422, redirects, timeouts, connect and read errors, unknown exceptions, no provider body in messages |
| `test_security.py` | 14 | Headers on API responses, pages, static files, 404 and validation errors, exact CSP string, HSTS only in production, rate limit triggers and recovers, 413 for oversized bodies, provider allowlist, message count and length limits, JSON 404 for unknown API routes |
| `test_ssrf.py` | 39 | http and ftp schemes, credentials in URLs, missing host, blocked host names and suffixes, 127.0.0.1, 10.x, 172.16.x, 192.168.x, 169.254.169.254, 0.0.0.0, CGNAT, benchmark ranges, `::1`, `fe80::`, `fc00::`, IPv4 mapped IPv6, invalid ports, names resolving to private addresses, mixed answers, unresolvable names, address pinning, Host header, ports, redirects not followed, allowlisted providers ignoring a client base URL |
| `test_stream_errors.py` | 20 | Rate limit with Retry-After, rejected key, 5xx, request level 400, quota 400, timeout, cut off stream keeping partial text, mid stream error keeping partial text, malformed frame, usage before done, Anthropic and Google streams through the API, unknown provider, missing model, every provider streaming |
| `test_endpoints.py` | 17 | Health, providers, all nine pages including `/images`, asset version substitution, 404 document, stream event format and upstream request shape, missing key, test-key valid/invalid/rate limited/error/missing key/unknown provider, summarize success and failure, favicon, HEAD |
| `test_enhance.py` | 25 | Fixed server side instruction and request shape, text and image modes, unknown mode, no client system prompt, missing key and unknown provider, empty and whitespace drafts, missing model, per message size limit, oversized body, custom endpoint policy for http, loopback, private, localhost and credentials, missing base URL, allowlisted providers ignoring a base URL, 429 to switchable failure, rejected key, blocked request, empty and unreadable completion, no draft or key echo |
| `test_images.py` | 28 | Public image catalog, request validation, unknown provider, missing key, OpenAI, Imagen, Gemini, Stability, Together, OpenRouter, fal and BFL request shapes, BFL job polling, custom endpoint base URL, private image URL refused before any request, redirects not followed, size and spoofed type refusal, policy refusal as a plain 422, rate limit mapping, image test confirmation, header whitelist, usage limit event, prompt and key never logged, security headers and rate limits |
| `test_privacy.py` | 3 | Fake key and message never appear in responses, captured log records, stdout, or any file written to a temporary working directory, including a draft sent to `/api/enhance`; generic errors; access logging disabled |
| `test_launch.py` | 16 | Security headers on every new module, stylesheet, sound and favicon; the Images page; self-hosted KaTeX fonts with no remote URL; `/api/health` for the container healthcheck; small local notification tone |

### Frontend: 226 tests, all passing

```
tests 226
pass 226
fail 0
```

| File | Tests | Covers |
| --- | --- | --- |
| `failover.test.js` | 24 | Switches on 429, quota, 5xx, timeout and network errors, key rejection on 401 and 403, no switch on request level 400, quota words inside a 400, cooldown skipping and expiry, ranking order, providers without keys, rejected providers, automatic switch off means prompt, single provider stops, all providers cooling stops, helper messages |
| `handoff.test.js` | 17 | Token estimate, fit without trimming, full history kept, trimming threshold, newest messages kept, budgeting for the answer, oldest messages selected for summary, summary insertion, continuation request shape, system notes dropped, note text |
| `storage.test.js` | 25 | Settings migration from version 1, 2 and 3, junk input, clamping and de-duplication, language and display validation, imported settings restoring language and display, provider config cleanup, local mode, session mode leaving local storage empty, passphrase mode storing ciphertext only, unlocking, mode switching, chat store round trip, corrupt records, pin and archive flags surviving normalization, custom API validation, de-duplication and the 20 entry cap, adoption of the old single custom endpoint, export without keys, Markdown export, import round trip, rejection of malformed and oversized files, unknown field dropping, title truncation, delete all data |
| `commands.test.js` | 9 | Every required command present exactly once, label, keywords, group and run function on each entry, unique shortcuts, Ctrl and K for the palette and Ctrl and Shift and K for the model step, the shortcut list built from the registry, commands hidden when the page has no hook, translated disabled reasons, confirmation text for dangerous commands, translated labels and groups |
| `palette.test.js` | 10 | Scorer ordering for exact, prefix, word start and subsequence matches, noise rejection for a long scattered query, ranking with recents first, highlight segments, recent id filtering, capping and de-duplication, dialog, combobox and listbox roles with `aria-activedescendant` and a live count, arrow, Home and End movement, filtering plus Enter and a remembered recent, disabled command refusing to run, Escape, outside click, focus return and the Tab trap, model step refusing a model without a key |
| `display.test.js` | 6 | Font steps in order, width steps mapped to a max width, variables and data attributes written to the root, invalid values falling back to defaults, reset applying and returning the defaults, stepping stopping at both ends |
| `i18n.test.js` | 8 | Six listed languages matching the files on disk, key, placeholder and empty string parity against English, browser language detection and fallback, `lang` and `dir` updates, saved choice through `initLanguage`, English fallback with a development only warning, plural rules including zero as singular in French, Hindi and Portuguese, placeholder interpolation, number, date and relative time formatting |
| `walkthrough.test.js` | 8 | Offered only without a key and before completion, welcome step with count and focus, free tier provider first, safe key page link, the next button blocked until the key is tested or the test is skipped, key not stored before finishing, resume from session progress, Escape and Skip finishing the walkthrough and clearing progress, finishing saving the key, the active model and the composer prompt, unknown saved provider starting over |
| `crypto.test.js` | 8 | Base64 round trip, random bytes, encrypt and decrypt round trip, fresh salt and IV, wrong passphrase fails cleanly, tampered ciphertext rejected, short passphrase refused, unknown format refused |
| `enhance.test.js` | 10 | Disabled states for an empty draft, a missing model and a busy conversion, switch to the next configured model on a switchable failure with a cooldown, no switch on a request level 400, empty rewrite treated as a failure, cancellation, exact Undo including whitespace, no cross-fade overlay when animation is off, old text overlay when it is on, reduced motion detection, and no form submit or storage write during a conversion |
| `markdown.test.js` | 16 | Script tags, event handler attributes, javascript, data and vbscript links, SVG and iframe payloads, style tags and attributes, forms and inputs, link hardening, relative links, mailto, code blocks, tables, nested payloads, sanitizer configuration, missing dependency guards, empty input. This suite runs the real vendored DOMPurify 3.2.4 against jsdom, not a stub |
| `input.test.js` | 12 | History recall with draft restore, token estimate and context thresholds, key scanner true positives and false positives with no matched text returned, removal offsets, paste collapse threshold, slash parsing and filtering |
| `reading.test.js` | 10 | Malformed math fallback segments, CSV and Markdown table escaping, date and time formatting, response details storage, selection quoting, HTML, text and PDF export generation, no key in any export, sidebar resize bounds and keyboard steps, date grouping around midnight, pin ordering, list navigation and type-ahead, sanitized self-contained HTML |
| `features.test.js` | 16 | Threshold clamping and decisions at 100, switching past cooling, rejected and above-threshold models, all-above and single-provider outcomes, unknown usage, rate limit header parsing, quota rolling and local counting, highest-source selection, image option normalization, per-model memory and capability gating, image records as Blobs, soft delete, restore, storage report, imported images keeping their id, text history after an image, image catalog ranking, schema 7 migration and new defaults, and rejection of a malformed imported image |
| `safety.test.js` | 19 | Last four metadata, recheck sequencing and cancel, provider help URL validity, note validation, multi-tab conflict resolution and locks, storage usage and cleanup preview, snapshot rotation and recovery, settings export and import migration, notification rules, favicon transitions, hint show-once and reset, spacing variables, schema 6 migration, locale parity |

### Audit

```
Switchyard audit: 0 findings.
Checked for em dashes, emoji, AI badges, CDN resources, inline scripts, key logging, secret patterns and a committed .env file.
```

The inline script, inline event handler, hardcoded interface string and unpinned requirement checks
are part of the same audit, so the strict policy and the dependency rules are enforced by the audit
as well as by the tests.

```
Dependency check passed: pinned Python and npm packages, 3 vendored libraries recorded.
Frontend check passed: 93 JavaScript files, 5 stylesheets.
```

## Version 2.2 verification

These are the checks that were run after adding the threshold and image features. Anything not
listed here was not verified.

### Automated

| Check | Result |
| --- | --- |
| Backend `pytest` | 232 passed |
| Frontend `node --test tests/*.test.js` | 226 passed |
| Locale parity | 6 locales, 1155 keys each, placeholders match |
| Repository audit | 0 findings |
| Frontend check | 93 JavaScript files, 5 stylesheets |
| Dependency check | pinned packages, 3 vendored libraries recorded |

### Browser checks on a local server

Run at 127.0.0.1 against a real uvicorn process. No generated image was requested, because no
provider key was available.

| Check | Result |
| --- | --- |
| `/`, `/images`, `/settings` respond 200 | Passed |
| Content Security Policy includes `img-src 'self' blob: data:` | Passed |
| `GET /api/image/providers` returns the public catalog | Passed |
| Header threshold at 360px collapses to the open button, 44px target, no horizontal overflow | Passed |
| Header threshold at 768px and 1440px shows the range, no overflow, theme toggle visible | Passed |
| Threshold is disabled with an explanatory tooltip when no provider has a key | Passed |
| Image mode changes the placeholder and Send label, shows the options panel, no console error | Passed |
| Images page renders its heading, search, sort and empty state without a console error | Passed |
| Settings `#images` opens the Images panel with 9 provider cards, order list and storage card | Passed |
| Threshold card mounts in Settings | Passed |

### Not performed

- A real image generation against any provider, because no provider key was configured. The
  request shapes, error mapping, SSRF refusal and type checks are covered by backend tests with a
  mocked upstream; the visual result of a real provider has not been seen.
- A real image key test that spends credit.
- Dragging the header slider with two configured providers, since the control is correctly
  disabled without them. The threshold decisions are covered by pure tests, but the enabled
  slider, its announcements and its cross-tab sync were not exercised in a two-key browser session.
- Screen reader output with NVDA or VoiceOver, and touch gestures on a physical device.
- Multi-tab image writes and recovery with image snapshots. The code paths are present but were
  not exercised with two live tabs.

## Version 2.1 verification

Run on the same Windows machine after the second polish pass. These are the checks that were
executed; anything not listed here was not verified.

| Check | Result |
| --- | --- |
| Backend suite | 191 passed in 4.06s, including new header checks for 10 new static files, the KaTeX stylesheet and the health endpoint |
| Frontend suite | 210 passed, 0 failed. New suites cover input, reading and safety as listed above |
| Locale parity | 6 locales, 931 keys each, placeholders match English |
| Policy audit | 0 findings |
| Dependency pins | Passed: exact Python and npm pins, 3 vendored libraries with versions, files and license files |
| Frontend syntax and CSS | Passed: 80 JavaScript files and 5 stylesheets |
| Live server on 127.0.0.1:8125 | `/api/health` returned 200 `{"status":"ok"}` |
| New static files | `/css/katex.css`, `/js/composer.js`, `/js/vendor/katex/katex.min.js`, `/assets/notify.wav` and `/assets/favicon-streaming.svg` all returned 200 with the correct content type |
| Headers on `/settings` | Exact `default-src 'self'` CSP with no inline allowance, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, Permissions-Policy present |
| KaTeX assets | Stylesheet served from this origin with `/assets/fonts/katex/` URLs and no remote URL |
| Help page | Serves the new message box, reading and data sections |
| Version | 2.1.0 in `version.js`, with a matching entry at the top of `releases.js` |

The container was not run: the Docker CLI reports 29.9.3, but the Docker Desktop Linux engine is
not running on this machine, so `docker compose up` stopped at the named pipe before building. The
Dockerfile, compose file and healthcheck are therefore unverified beyond inspection. `act` is not
installed, so the GitHub Actions workflow was not executed locally either; its individual commands
were run directly and pass.

Not checked in a browser in this pass: the new input, reading, sidebar, key, data, notification and
hint interfaces; two or three open tabs; a 1000 message chat with math and tables; every theme,
accent, language and the three viewport widths; keyboard walkthroughs and screen reader output;
installed PWA and offline return; every export opened in a fresh profile; Lighthouse. The logic is
covered by the Node suite, but the visual and interaction checks listed here were not performed and
no score or visual claim is made. Earlier browser passes below describe the 2.0 interface only.

## Privacy proof in detail

`backend/tests/test_privacy.py::test_key_and_message_never_leave_the_process` sends a fake key
(`sk-test-PRIVACYKEY-...`) and a unique message marker through:

1. a successful streamed chat,
2. a failing stream where the mocked upstream body itself contains part of the key,
3. a summarize call that fails with a connection error,
4. a request that fails validation,

with a logging handler attached at DEBUG level to the root logger, `capsys` around stdout, and
the working directory changed to an empty temporary directory. It then asserts that neither the
key, nor a fragment of it, nor the message marker appears in any response body, any log record or
stdout, and that no files were created.

## Manual checks performed

The app was served with
`uvicorn backend.main:app --host 127.0.0.1 --port 8123 --no-access-log` and exercised with curl and
the local Chromium browser.

| Check | Result |
| --- | --- |
| `GET /api/health` | 200 `{"status":"ok"}` after cold start |
| `/`, `/chats`, `/settings`, `/how-it-works`, `/help`, `/privacy`, `/terms` | 200, `text/html`, asset fingerprint substituted |
| `/nope` | 404 with the 404 page |
| `/css/tokens.css`, `/js/chat.js`, `/assets/favicon.svg`, `/assets/apple-touch-icon.png`, `/js/vendor/purify.es.mjs` | 200 |
| Response headers | Exact CSP, nosniff, no-referrer, Permissions-Policy, COOP, CORP present on HTML and API |
| `POST /api/chat/stream` without a key | SSE `error` event with `key_rejected`, no upstream call |
| Chat page at 360px, dark theme | Empty state "Add your first API key" with a Settings button, Send disabled, Stop hidden, no horizontal overflow (`scrollWidth` 343 at a 360px viewport) |
| Settings page at 1440px, dark and light | All ten provider cards render with key field, model name, context window, Save, Test and Remove; context window values populate correctly |
| Help page at 360px | Tables overflowed at first (document width 402 against 360) and were fixed; rechecked at 343 against 360 |
| Privacy page at 360px | No overflow, exactly three placeholders present |
| Browser console | No messages on chat, settings, help and privacy after the fixes below |
| Theme choice | Switching to Light persisted through navigation and reload, and the Appearance radio matched the stored value |
| Theme before first paint | `theme-init.js` runs in the head and sets `data-theme`, so no flash was observed on reload |

### Defects found during these checks and fixed

1. The `hidden` attribute on the Stop button was overridden by `.btn { display: inline-flex }`.
   Fixed with a global `[hidden] { display: none !important; }` rule.
2. With no chats, the chat page showed a blank log instead of the first-run explanation. Fixed so
   the empty state renders before a chat exists.
3. The xAI context window input was marked invalid because its step was 1000 and the default is
   131072. Step is now 1.
4. The theme was stored twice, in `switchyard.theme` and in `settings.theme`. The Settings page
   overwrote the saved choice with the older settings value on load. The theme key is now
   authoritative and is written back to settings.
5. The Permissions-Policy listed `ambient-light-sensor` and `interest-cohort`, which current
   Chromium reports as unrecognised features in the console. Both were removed.
6. The asset fingerprint was computed once at startup, so edited CSS stayed cached as immutable.
   It now refreshes within a second of a file change.

## Checks not performed, and why

- **Lighthouse scores for Performance, Accessibility, Best Practices and SEO.** Lighthouse is not
  installed here and no headless Chrome debugging endpoint was available, so no score was measured
  and none is claimed. To produce them, run Lighthouse against the served pages, for example
  `npx lighthouse http://127.0.0.1:8000/ --view`. Expectations from the code: Performance should be
  high because there is no framework, no web font, no image on the chat screen and every asset is
  fingerprinted; SEO may read below 95 on `settings.html` and `chats.html` if the auditor requires a
  meta description on every page, because those two pages have one but the 404 page intentionally
  does not carry a canonical purpose.
- **Screen reader testing.** The accessibility tree was inspected through the browser snapshot
  (landmarks, headings, tablist, log region with `aria-live="polite"`, labelled inputs), but no
  screen reader was run.
- **Full keyboard walk of every control.** Tab order was observed on the chat and settings pages.
  A complete control by control pass at 200% zoom was not done.
- **Real provider calls.** Every provider call in this repository's tests is mocked, and no real
  API key was used anywhere, so live provider behaviour (model names, quotas, stream quirks) is not
  verified by this run.
- **The 768px breakpoint on every page.** 360px and 1440px were checked directly; the 768px range is
  covered by the CSS media queries at 900px, 960px, 720px and 700px but was not separately
  inspected.
- **Export and import through the real file picker**, and **Delete all my data through the UI**.
  Both are covered at the storage layer by unit tests, but the browser flows were not clicked
  through.
- **Offline behaviour.** The online and offline toast was not simulated.
- **Mid stream switching against a live provider.** The logic is covered by the failover and
  handoff unit tests and the backend stream tests, but no live failure was reproduced in the
  browser.
- **Passphrase unlock in the browser.** Encryption, unlocking and mode switching are unit tested
  with Web Crypto in Node, but the Settings passphrase dialog was not exercised in the browser.
- **Docker container and its headers.** The CLI is installed but the daemon was not running, so the
  image was not built and the CSP was not compared inside a container. The same middleware serves
  the local headers recorded above.
- **GitHub Actions run.** No workflow was executed on GitHub and `act` is not installed. Every
  command in the workflow was run locally and passed.
- **Version 2.1 browser interactions.** Message recall, paste collapse, slash menu, math, table
  copy, quote selection, exports, sidebar resize, pinning, key recheck, multi-tab sync, storage
  cleanup, snapshots and recovery, settings import, notifications, favicon swaps, spacing controls
  and hint dismissal were not clicked through in a browser. Their pure logic is unit tested.

## Interface pass (visual redesign)

A second round of browser checks was run after the interface was rebuilt around the shared token
set in `frontend/css/tokens.css` (DM Sans and JetBrains Mono served locally, one green accent,
hairline borders, 52px header).

| Check | Result |
| --- | --- |
| Chat at 1280x720 and 1440x900, light and dark | Header 53px with the active page underline, sidebar as a flat list rail, model chip showing provider in muted text and the model in mono with a status dot, composer pinned to the bottom of the viewport with the send button inside the field |
| Chat at 360 and 390 wide | Menu button visible, inline navigation hidden, no horizontal overflow (document width 349 at a 360 viewport), composer bottom aligned to the viewport bottom |
| Drawer at 390 wide | `aria-expanded` flips, panel 300px wide, active page highlighted, theme row present, focus moved to the close button, Escape returns focus to the menu button and removes `body.drawer-open`, scrim click closes it |
| Menu button at desktop width | `display: none` above 861px, so no dead control at any breakpoint |
| Settings at 1280 and 360 | Underline tabs, provider panels in a responsive grid (one column at 360), status dot badges, key reveal icon inside the field, no horizontal overflow |
| Chats | Rows separated by hairlines, icon-only actions with labels and titles, model chips, destructive hover on delete |
| Help and How it works at 1280 and 360 | 680px reading column, uppercase 11px table headers, hairline rows, numbered step markers, tables fit the viewport at 360 |
| Theme toggle | Swaps sun and moon, updates `aria-label` and `title`, persists, and repaints the Settings radio group through the existing theme listener |
| Fonts | Served as `font/woff2` from this origin, loaded through the `font-src 'self'` policy |

Limitation: the automated preview harness pauses the document animation timeline, so CSS
transitions (drawer slide, hover fades) were verified by finishing the animations through the DOM
inspector rather than by watching them. The durations themselves were not observed live.

Not repeated in this pass: screen reader testing, Lighthouse, and live provider calls.

## Chat actions and custom APIs

Checked in the local Chromium browser against the running server, with three seeded chats
(one pinned, one plain, one archived) and one custom API.

| Check | Result |
| --- | --- |
| Sidebar list | Pinned chat first with a pin mark, archived chat hidden, `Show archived (1)` button with `aria-pressed` state |
| Row menu | Ellipsis button opens a menu anchored to the row with Pin, Rename, Archive and Delete, `aria-expanded` on the button, Escape and outside clicks close it |
| Pin and unpin | Row moves to the top, pin mark appears, `pinned` saved on the chat record |
| Rename | Dialog opens with the current title, the new title appears in the sidebar and in storage |
| Archive and restore | Row leaves the list, the toggle count rises, archived chats appear with Show archived, unarchive returns the chat |
| Delete | Confirmation dialog, then the row and the stored record are gone |
| Chats page | Five row actions with labels, pin icon filled for pinned chats, Show archived checkbox, pinned sorting, model chip resolving the custom API name |
| Custom API form | Name, base URL, model, context window and optional key saved; card shows the name, Ready badge, URL, model, Save, Test, Remove key and Remove API |
| Model picker and fallback order | Custom API appears as `Home gateway / llama-3.3-70b / Ready`, selectable, and ranked in the fallback list and per model overrides |
| Remove API | Card, key and fallback entry removed, empty state returns |
| Request body | A stubbed `fetch` run in Node shows `custom:<id>` sent as provider `custom` with `base_url` for streaming, test-key and summarize, while built in providers are unchanged |
| Help at 360 | "Adding your own API" section with seven numbered steps, document width 349 against a 360 viewport |

Limitation: the harness delivered synthetic clicks rather than pointer clicks in this pass, so row
menus were opened through the same click handler from the DOM inspector. Hover states and the
menu animation were confirmed by computed styles, not by watching them.

## Convert to master prompt

Checked in the local Chromium browser with `window.fetch` stubbed for `/api/enhance`, so no real
provider was called. Two fake provider keys and the Groq and Mistral model configs were set in
local storage for the pass and removed afterwards.

| Check | Result |
| --- | --- |
| Button at rest | Present beside Send, icon and label at 1280, disabled with an empty box, `aria-keyshortcuts="Control+Shift+M"` |
| Enabled state | Typing a draft and having a configured model enables it; the title names the shortcut |
| Success | One request, the box text replaced with the rewritten prompt, a `.composer-ghost` overlay with the old text during the swap, accent border highlight, live region "Draft converted. Review it before sending." |
| No side effects | Chat list count, chat log children and stored chats stayed at zero; no message was sent |
| Undo | Button restores the original text exactly and the action row disappears; Ctrl and Z in the box does the same |
| Shortcut | Ctrl and Shift and M starts a conversion from the page |
| Convert again | Second click sends the current text again and replaces it with the new result |
| Loading and Cancel | Button reads Converting with `aria-busy="true"` and is disabled, Cancel appears, cancelling leaves the draft untouched and announces it |
| Failure | A 400 request error stops after one provider, shows the plain line under the box and leaves the draft as it was |
| Failover | A 502 with kind switch moved from Groq to Mistral, applied the Mistral result and saved a cooldown for Groq |
| Mobile 360 | Convert button 44 by 44 with the label visually hidden, 6px from Send, document width 360, error and action rows wrap without overflow |
| Themes | Light and dark rendered with the same flat surfaces and accent border |
| Help, How it works, Privacy | New sections present at 360 with no horizontal overflow; Help lists Ctrl and Shift and M; Privacy names the draft text sent by Convert |

Not checked: a live provider rewrite, and the cross-fade timing by eye, since the harness pauses the
document animation timeline. Reduced motion was covered by the unit test, not by the browser
media emulation.

## Command palette, display settings, languages and walkthrough

Checked against the local server on 127.0.0.1:8123 in the local Chromium browser, after clearing
site storage so the first-run state was real. Interactions were delivered as DOM clicks and key
events from the page context, not as pointer clicks in the window, because the harness does not
move the pointer reliably.

| Check | Result |
| --- | --- |
| First visit | The walkthrough opened on its own, heading "Welcome", "Step 1 of 6", focus on the heading |
| Step 2 | Nine provider radios, the five free tier providers first, Google Gemini selected, then the paid providers |
| Step 3 | "Create a key" with a link to the selected provider key page carrying target blank and rel noopener noreferrer |
| Step 4 | Next disabled with "Test the key, or choose Skip testing, to continue."; Skip testing enabled the button without storing a key |
| Step 6 and finish | Finish saved the provider config, set the active model to google, closed the panel, filled the composer with the sample prompt, moved focus into it and cleared the session progress |
| Walkthrough persistence | `walkthroughDone` saved as true, and no panel returned after a reload |
| Header button | Command button labelled Commands with the Ctrl and K title, present in the header of every checked page |
| Ctrl and K | Opened the palette with 47 commands, focus in the combobox, `aria-activedescendant` on the first option |
| Filtering and running | Typing `font` listed the five font steps first; Enter ran the large step, `--font-scale` became 1.0625, `data-font-size` became large, the setting was stored |
| Palette semantics | `role=dialog`, combobox input, listbox list, polite live status reading "5 commands" for the filtered query |
| Escape | Closed the palette and returned focus to the header button |
| Display controls | Five font steps and four widths with a live preview and a reset button; largest, narrow and compact set 1.25, 560px and `data-compact=true` |
| Reset | Restored 1, 720px and compact false in the page and in storage |
| Language switch | Choosing German set `html lang=de`, `dir=ltr`, translated the page title, navigation, tabs and headings, and stored the choice |
| Persistence | The chosen language and font size survived navigation to another page |
| Privacy and Terms chrome | German title and navigation, with the visible note that the English text is the authoritative version |
| Help | Translated heading and a six row shortcut table generated from the registry, including Ctrl and K, Ctrl and Shift and O, Ctrl and Shift and K and Ctrl and Shift and M |
| 360px with German | Privacy and Help both 349 against a 360 viewport, so no horizontal overflow with the longest translations |

### Defects found during these checks and fixed

1. `closeWalkthrough()` removed the panel but left its document keydown listener attached. A later
   Escape closed the wrong panel and left the current one on screen. The listener is now removed
   with the panel, and a regression test covers it.
2. The palette scorer matched a long query letter by letter deep inside one word, so "delete" also
   listed "Switch model". A subsequence match that does not start at a word boundary is now
   rejected for queries longer than four characters, and the palette test covers the case.
3. The locale checker flattened plural objects into separate keys, so a language writing `{count}`
   in its singular form was reported against an English singular without placeholders. Plural
   objects are now compared as one key, and the checker passes.
4. `compact` accepted any truthy stored value, so a string became compact mode. It now requires a
   boolean, like `walkthroughDone`.

Not checked in this pass: a walkthrough with a real provider key and a live Test connection, the
panel at 360px and in dark mode, a screen reader on a translated page, and the translations
reviewed by native speakers. The six languages are all left to right, so no right to left layout
was exercised.

## Version 2.0 checks

### Automated results

Run from `switchyard/` and `switchyard/frontend/`:

```bash
.venv/Scripts/python.exe -m pytest -v        # backend
node --test tests/*.test.js                  # frontend, from frontend/
.venv/Scripts/python.exe scripts/check_i18n.py
.venv/Scripts/python.exe scripts/audit.py
```

- Backend: 178 tests passed.
- Frontend: 169 tests passed.
- Locale parity: 6 locales, 702 keys each, placeholders match English.
- Audit: 0 findings, with the new fake or placeholder content check.

New backend tests cover robots.txt, sitemap.xml, security.txt, the manifest, the service worker
headers and scope, security headers on new responses, the 404 page, the offline, 429 and 500 pages,
the HTML rate limit page, JSON rate limits for API paths, the 500 handler for pages and API paths,
the version route and a log capture that proves a request body and a provider key never reach the
logs.

New frontend tests cover draft save and restore, debounce timing, trash retention and purge, undo
window, auto-lock including the streaming exception, connection state and send blocking,
diagnostics contents and safety, settings migration 4 to 5, delete-all cleanup of the new keys,
version single source, changelog shape, locale parity, smart scroll, branch versions, code file
extensions, presets, tab title, shortcut parsing and conflicts, settings search, the virtual window
math, service worker cache rules and import preview.

### Manual checks performed in the browser

At `http://127.0.0.1:8123` with the Chromium preview:

- Settings page loads with no console errors. The search field, the Shortcuts tab, the high
  contrast radio, six accent choices, the readable font toggle and the tab title toggle are present.
- Selecting High contrast sets a black background, white text and the yellow accent. Selecting
  System returns to the operating system preference.
- Selecting Blue in the dark theme sets the dark blue accent value. The readable font option
  requests `atkinson-hyperlegible-regular.woff2` only after it is enabled.
- A typed draft survives a reload in the composer. Quick clear hides the conversation, moves focus
  to the reveal button, keeps the draft and saved data, and the reveal returns to the composer.
- The Help diagnostics button fills the preview with version, browser, OS family, language, theme,
  feature names, provider names and an empty error list. The note describes the contents.
- The What's new page renders three releases with the current version marked, and its canonical and
  Open Graph URLs use the configured site URL.
- Settings search for "lock" and Enter opens Data and privacy and focuses the auto-lock select.
- The chat page shows the Quick clear header button, the Jump to latest control, four example
  prompts and the connection banner host with no console errors.
- The palette command "Find text in this chat" opened its prompt and focused the matching message,
  tested with a temporary chat that was removed afterwards.
- Recording a shortcut that is already used (Ctrl+K for New chat) was refused with a plain warning,
  and Escape left the existing mapping unchanged.

### Manual checks still required before launch

These need a real install, a large chat, or external tooling and were not performed here:

1. Load a chat with 1000 messages, scroll through it, use search and Jump to latest, then print it.
   Confirm only nearby messages exist in the DOM, that the first and last messages are reachable
   with the keyboard, and that the printed output contains every message.
2. Install the PWA from the browser install control and from the palette command. Publish a new
   version, confirm the reload notice appears and does not force a reload while a reply streams.
3. Go offline, confirm the banner and disabled Send, reload an uncached page to see the offline
   page, then reconnect and use Retry on a failed message.
4. Print a chat and save it as PDF. Check black on white, author and model labels, no controls, no
   clipped code and sensible page breaks.
5. Remap a shortcut in Settings, confirm a conflicting and a reserved combination are refused, use
   the new combination, then reset one and all. Repeat with a non-US keyboard layout.
6. Check light, dark, high contrast and System at 360, 768 and 1440 pixels, with keyboard only and
   with a screen reader. Confirm focus order, the Trash view, the quick clear dialog, message menus
   and the lock dialog are announced.
7. Switch every language and check Settings, the chat, the error pages and the What's new page for
   missing or overflowing text.
8. Run Lighthouse on the home page in production mode and record Performance, Accessibility, Best
   Practices, SEO and the PWA checks. Targets are 95 or above. Explain any lower score rather than
   hiding it.
9. Confirm `/.well-known/security.txt` uses the deployment contact address and expiry, and that
   the canonical URLs and sitemap use the real site URL.

## Account removal and redesigned interface (2.3.0)

Verified on 2026-12-03 with Python 3.12 and Node LTS.

| Check | Result |
| --- | --- |
| `python -m pytest -q` | all backend tests pass |
| `node --test tests/*.test.js` | 226 pass |
| `python scripts/audit.py` | 0 findings |
| `python scripts/check_i18n.py` | 6 locales, 1269 keys each, placeholders match |
| `python scripts/check_frontend.py` | 96 JavaScript files, 8 stylesheets |
| Route smoke test | `/`, `/app`, `/app/chat/<id>`, `/app/compare`, `/app/studio`, `/app/settings/<tab>` answer 200 with HTML |
| Open API smoke test | `POST /api/chat/stream` without a token is no longer rejected with 401 |

Removed in this change: the sign-in page, the auth callback, the account page,
the Supabase client and mock, the session and namespaced storage layers, the
`/api/auth/config`, `/api/me` and `/api/account/delete` routes, the token gate on
every model route, and the provider origin in the Content Security Policy.

Not run, and not claimed: a live provider call from a browser, Playwright,
Lighthouse and axe.
