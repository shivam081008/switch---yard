/**
 * Prompt library picker dialog.
 *
 * Opens as a native <dialog> (focus handling and Escape come from the
 * element, like the other dialogs). Three views: the searchable,
 * folder-filtered list; a variable form for prompts with {{variables}};
 * and an editor for new prompts and customised copies of starters.
 * Starters are virtual and never stored, so editing one saves a copy and
 * deleting one is not offered.
 */
import { t } from "./i18n.js";
import { el } from "./ui/dom.js";
import { icon } from "./ui/icons.js";
import { closeDialog, confirmAction, openDialog } from "./ui/dialog.js";
import { showToast } from "./ui/toast.js";
import {
  MAX_PROMPTS,
  allPrompts,
  extractVariables,
  fillVariables,
  groupPrompts,
  loadPrompts,
  savePrompts,
  searchPrompts,
  validatePrompt,
} from "./prompts.js";

export function openPromptsPicker({ area, onInsert, returnFocusTo = null } = {}) {
  if (!area || typeof onInsert !== "function") return null;

  let view = "list";
  let editing = null;
  let variablePrompt = null;
  let folderFilter = "";
  let query = "";
  let cleaned = false;

  const dialog = el("dialog", {
    class: "dialog prompts-dialog",
    "aria-labelledby": "prompts-title",
  });
  const searchInput = el("input", {
    type: "search",
    id: "prompts-search",
    class: "input prompts-search",
    placeholder: t("prompts.search"),
    autocomplete: "off",
  });
  const chipsRow = el("div", { class: "prompts-chips" });
  const views = el("div", { class: "prompts-views" });

  const body = el("div", { class: "dialog-body prompts-body" }, [
    el("div", { class: "field" }, [
      el("label", { class: "sr-only", for: "prompts-search", text: t("prompts.search") }),
      searchInput,
    ]),
    chipsRow,
    views,
  ]);
  const newButton = el("button", {
    class: "btn",
    type: "button",
    text: t("prompts.new"),
    on: {
      click: () => {
        editing = null;
        view = "edit";
        render();
      },
    },
  });
  const closeButton = el("button", {
    class: "btn btn-quiet",
    type: "button",
    text: t("common.close"),
    on: { click: () => finish() },
  });
  dialog.append(
    el("h2", { class: "dialog-title", id: "prompts-title", text: t("prompts.title") }),
    body,
    el("div", { class: "dialog-actions" }, [newButton, closeButton])
  );

  function cleanup() {
    if (cleaned) return;
    cleaned = true;
    dialog.remove();
    if (returnFocusTo && typeof returnFocusTo.focus === "function") returnFocusTo.focus();
  }

  function finish() {
    closeDialog(dialog);
    if (!dialog.open) cleanup();
  }

  function insert(text) {
    onInsert(text);
    finish();
  }

  function folderLabel(folder) {
    return folder || t("prompts.folder.ungrouped");
  }

  function renderChips(folders) {
    const options = ["", ...folders];
    chipsRow.replaceChildren(
      ...options.map((folder) =>
        el("button", {
          class: `chip prompts-chip${folder === folderFilter ? " is-active" : ""}`,
          type: "button",
          "aria-pressed": String(folder === folderFilter),
          text: folder === "" ? t("prompts.allFolders") : folderLabel(folder),
          on: {
            click: () => {
              folderFilter = folder;
              view = "list";
              render();
            },
          },
        })
      )
    );
  }

  function renderList() {
    const all = allPrompts(area, t);
    const folders = [...new Set(all.map((prompt) => prompt.folder).filter(Boolean))].sort((a, b) =>
      a.localeCompare(b)
    );
    renderChips(folders);
    let found = searchPrompts(all, query);
    if (folderFilter) found = found.filter((prompt) => prompt.folder === folderFilter);
    if (!found.length) {
      views.replaceChildren(
        el("p", {
          class: "prompts-empty",
          text: t(query || folderFilter ? "prompts.emptySearch" : "prompts.empty"),
        })
      );
      return;
    }
    views.replaceChildren(
      ...groupPrompts(found).map((group) => {
        const rows = group.items.map((prompt) => {
          const main = el(
            "button",
            { class: "prompt-row-main", type: "button" },
            [
              el("span", { class: "prompt-row-name", text: prompt.name }),
              el("span", { class: "prompt-row-preview", text: prompt.body }),
              ...(prompt.starter
                ? [el("span", { class: "prompt-row-starter", text: t("prompts.starter") })]
                : []),
            ]
          );
          main.addEventListener("click", () => {
            const variables = extractVariables(prompt.body);
            if (variables.length) {
              variablePrompt = prompt;
              view = "variables";
              render();
            } else {
              insert(prompt.body);
            }
          });
          const actions = [];
          const editButton = el("button", {
            class: "icon-btn icon-btn-sm",
            type: "button",
            "aria-label": t("prompts.editLabel", { name: prompt.name }),
            title: t("prompts.edit"),
            on: {
              click: () => {
                editing = prompt.starter ? { ...prompt, id: undefined } : prompt;
                view = "edit";
                render();
              },
            },
          }, [icon("edit", { size: 14 })]);
          actions.push(editButton);
          if (!prompt.starter) {
            const deleteButton = el("button", {
              class: "icon-btn icon-btn-sm",
              type: "button",
              "aria-label": t("prompts.deleteLabel", { name: prompt.name }),
              title: t("prompts.delete"),
              on: {
                click: async () => {
                  const confirmed = await confirmAction({
                    title: t("prompts.deleteTitle"),
                    message: t("prompts.deleteMessage", { name: prompt.name }),
                    confirmLabel: t("prompts.delete"),
                    danger: true,
                  });
                  if (!confirmed) return;
                  savePrompts(
                    area,
                    loadPrompts(area).filter((entry) => entry.id !== prompt.id)
                  );
                  showToast(t("prompts.deleted"));
                  render();
                },
              },
            }, [icon("trash", { size: 14 })]);
            actions.push(deleteButton);
          }
          return el("div", { class: "prompt-row" }, [main, ...actions]);
        });
        return el("div", { class: "prompt-group" }, [
          el("h3", { class: "prompt-group-title", text: folderLabel(group.folder) }),
          ...rows,
        ]);
      })
    );
  }

  function renderVariables() {
    const prompt = variablePrompt;
    const variables = extractVariables(prompt.body);
    const inputs = variables.map((name) =>
      el("input", {
        type: "text",
        class: "input",
        id: `prompts-var-${name}`,
        autocomplete: "off",
        dataset: { variable: name },
      })
    );
    const fields = variables.map((name, index) =>
      el("div", { class: "field" }, [
        el("label", { class: "label", for: `prompts-var-${name}`, text: name }),
        inputs[index],
      ])
    );
    views.replaceChildren(
      el("p", { class: "prompts-variable-intro", text: t("prompts.variablesIntro", { name: prompt.name }) }),
      ...fields,
      el("div", { class: "dialog-actions prompts-variable-actions" }, [
        el("button", {
          class: "btn",
          type: "button",
          text: t("prompts.back"),
          on: {
            click: () => {
              view = "list";
              render();
            },
          },
        }),
        el("button", {
          class: "btn btn-primary",
          type: "button",
          text: t("prompts.insert"),
          on: {
            click: () => {
              const values = {};
              for (const input of inputs) values[input.dataset.variable] = input.value;
              insert(fillVariables(prompt.body, values));
            },
          },
        }),
      ])
    );
    if (inputs[0]) inputs[0].focus();
  }

  function renderEditor() {
    const prompt = editing || { name: "", folder: "", body: "" };
    const folders = [...new Set(allPrompts(area, t).map((entry) => entry.folder).filter(Boolean))].sort(
      (a, b) => a.localeCompare(b)
    );
    const nameInput = el("input", {
      type: "text",
      id: "prompts-edit-name",
      class: "input",
      value: prompt.name,
      maxlength: 60,
      autocomplete: "off",
    });
    const folderInput = el("input", {
      type: "text",
      id: "prompts-edit-folder",
      class: "input",
      value: prompt.folder,
      maxlength: 40,
      autocomplete: "off",
      list: "prompts-folder-list",
    });
    const bodyInput = el("textarea", {
      id: "prompts-edit-body",
      class: "input prompts-edit-body",
      rows: "6",
      text: prompt.body,
    });
    const formStatus = el("p", { class: "field-hint", role: "status" });
    views.replaceChildren(
      el("div", { class: "field" }, [
        el("label", { class: "label", for: "prompts-edit-name", text: t("prompts.name") }),
        nameInput,
      ]),
      el("div", { class: "field" }, [
        el("label", { class: "label", for: "prompts-edit-folder", text: t("prompts.folder") }),
        folderInput,
        el("datalist", { id: "prompts-folder-list" }, folders.map((folder) => el("option", { value: folder }))),
      ]),
      el("div", { class: "field" }, [
        el("label", { class: "label", for: "prompts-edit-body", text: t("prompts.body") }),
        bodyInput,
        el("p", { class: "field-hint", text: t("prompts.bodyHint") }),
      ]),
      formStatus,
      el("div", { class: "dialog-actions" }, [
        el("button", {
          class: "btn",
          type: "button",
          text: t("common.cancel"),
          on: {
            click: () => {
              view = "list";
              render();
            },
          },
        }),
        el("button", {
          class: "btn btn-primary",
          type: "button",
          text: t("common.save"),
          on: {
            click: () => {
              const result = validatePrompt({
                name: nameInput.value,
                folder: folderInput.value,
                body: bodyInput.value,
              });
              if (!result.ok) {
                formStatus.textContent = t(`prompts.invalid.${result.reason}`);
                return;
              }
              const stored = loadPrompts(area);
              const isNew = !editing || !editing.id;
              if (isNew && stored.length >= MAX_PROMPTS) {
                formStatus.textContent = t("prompts.limit", { count: MAX_PROMPTS });
                return;
              }
              const list = stored.filter((entry) => !editing || !editing.id || entry.id !== editing.id);
              list.push({ id: editing && editing.id ? editing.id : undefined, ...result.prompt });
              savePrompts(area, list);
              showToast(t("prompts.saved"));
              view = "list";
              render();
            },
          },
        }),
      ])
    );
    nameInput.focus();
    nameInput.select();
  }

  function render() {
    if (view === "variables") {
      chipsRow.replaceChildren();
      renderVariables();
    } else if (view === "edit") {
      chipsRow.replaceChildren();
      renderEditor();
    } else {
      renderList();
    }
  }

  searchInput.addEventListener("input", () => {
    query = searchInput.value;
    view = "list";
    render();
  });

  dialog.addEventListener("close", cleanup);
  document.body.append(dialog);
  render();
  try {
    openDialog(dialog);
  } catch (error) {
    dialog.setAttribute("open", "open");
    searchInput.focus();
  }
  return dialog;
}
