/**
 * Markdown table helpers: CSV and Markdown export with correct quoting.
 */

function cellText(value) {
  return String(value == null ? "" : value).replace(/\s+/g, " ").trim();
}

/** RFC 4180 quoting: wrap in quotes and double any quote inside. */
export function csvCell(value) {
  const text = String(value == null ? "" : value);
  if (/[",\r\n]/.test(text) || /^\s|\s$/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export function tableToCsv(rows) {
  return (Array.isArray(rows) ? rows : [])
    .map((row) => (Array.isArray(row) ? row : []).map((cell) => csvCell(cellText(cell))).join(","))
    .join("\r\n");
}

function markdownCell(value) {
  return cellText(value).replace(/\|/g, "\\|");
}

export function tableToMarkdown(rows) {
  const list = (Array.isArray(rows) ? rows : []).filter((row) => Array.isArray(row) && row.length);
  if (!list.length) return "";
  const width = Math.max(...list.map((row) => row.length));
  const pad = (row) => {
    const cells = [];
    for (let index = 0; index < width; index += 1) cells.push(markdownCell(row[index]));
    return `| ${cells.join(" | ")} |`;
  };
  const [head, ...body] = list;
  const divider = `| ${Array.from({ length: width }, () => "---").join(" | ")} |`;
  return [pad(head), divider, ...body.map(pad)].join("\n");
}

/** Read a rendered table element into rows of text. */
export function rowsFromTable(table) {
  if (!table || typeof table.querySelectorAll !== "function") return [];
  const rows = [];
  for (const tr of table.querySelectorAll("tr")) {
    const cells = [];
    for (const cell of tr.querySelectorAll("th, td")) {
      cells.push(String(cell.textContent || "").replace(/\s+/g, " ").trim());
    }
    if (cells.length) rows.push(cells);
  }
  return rows;
}
