## What changed

Describe the user-visible change and why it is needed.

## Checks

- [ ] `python -m pytest -q` passes.
- [ ] `npm test` passes in `frontend/`.
- [ ] `python scripts/audit.py`, `python scripts/check_i18n.py` and `python scripts/check_dependencies.py` pass.
- [ ] New interface text uses `t()` and exists in all locales.
- [ ] New actions are registered in the command registry.
- [ ] New settings have a schema bump, migration, export validation and delete-all cleanup.
- [ ] Tested in light, dark and high contrast themes, with keyboard only.
- [ ] No API keys, private chat content or personal data in the diff.

## Screenshots or notes

Add screenshots for visual changes. Never paste API keys or real conversations.
