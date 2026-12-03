# Writing style

The interface should sound like one careful person wrote it. English is the source file; other
languages follow its meaning and tone rather than its word order.

## Voice

- Plain, specific and calm. Prefer "Could not reach the provider" over "Oops, something went wrong".
- No exclamation marks, no jokes at the user's expense and no blame. Errors state what happened and
  what to try next.
- No filler ("simply", "just", "please note"), no marketing ("powerful", "seamless") and no claims
  the code cannot support.
- Say what a control does, not how it feels: "Recheck all keys" rather than "Boost your setup".
- Keep one idea per sentence. Interface text is not documentation.

## Terms

Use these exact terms everywhere, including Help and Settings:

| Use | Do not use |
| --- | --- |
| API key, key | token, credential, secret |
| model | engine, LLM |
| provider | vendor, service |
| chat | conversation, thread, session |
| reply, response | answer, completion, output |
| message | prompt (unless it is the master prompt) |
| draft | unsent text, input |
| fallback order | priority list, ranking |
| master prompt | enhanced prompt, rewrite |
| context window | token limit, context size |
| passphrase | password (for key encryption) |
| trash | recycle bin, deleted items |
| snapshot | backup (except the recovery prose that explains it) |

"Provider" is the company or endpoint. "Model" is the specific model name. A provider card can hold
several models over time.

## Capitalization and punctuation

- Sentence case for headings, buttons, labels, menu items and settings: "Delete all my data",
  "Recheck all keys".
- Product names keep their spelling: Switchyard, GitHub, KaTeX, OpenAI.
- No full stop on buttons, labels, tabs, menu items, toasts or headings.
- Full sentences in descriptions, errors, tooltips and empty states take a full stop.
- Use the serial comma only when it prevents ambiguity.
- Use straight quotes in code and typographic quotes in prose where the locale expects them.
- No em dashes. Use a comma, a full stop or a colon instead.

## Counts and dates

- Use `{count}` placeholders, never hardcode numbers.
- Dates and times always go through `Intl` with the active locale, never a hand-built pattern.
- "Today" and "Yesterday" are date separator labels; exact dates remain available on hover and
  focus.
- Byte sizes use the shared `formatBytes` helper and say "KB" or "MB", not "kB" or "mb".

## Accessibility wording

- Labels name the control, not the icon: "Pin chat", not "Pin".
- State changes are announced with a short sentence: "Chat pinned".
- Permission prompts explain the result before the browser asks: sound plays only after replies
  finish in a background tab, and notification text never contains chat content.
- Do not rely on colour. The context meter label carries the meaning at 70 and 90 percent.

## Translating

- Translate meaning, not words. Keep placeholders and plural keys unchanged.
- Keep button labels short enough for 360 pixel screens.
- Do not leave English in a translated file unless it is a product or protocol name.
- Run `python scripts/check_i18n.py` after every change. Placeholder mismatches and empty strings
  fail the check.
