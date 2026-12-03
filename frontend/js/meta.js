/**
 * Keep the page description and social tags aligned with the visible text.
 *
 * The static head carries an English description for crawlers. Once the page
 * has been translated, the lead paragraph is already in the reader's language,
 * so the description and social tags copy it instead of staying English only.
 */
export function syncMeta(root = typeof document === "undefined" ? null : document) {
  if (!root) return;
  const meta = (name) => root.querySelector(`meta[name="${name}"]`);
  const property = (value) => root.querySelector(`meta[property="${value}"]`);
  const description = meta("description");
  const lede = root.querySelector("main .lede") || root.querySelector("main p");
  const text = lede ? String(lede.textContent || "").replace(/\s+/g, " ").trim() : "";
  if (description && text) description.setAttribute("content", text.slice(0, 300));
  const title = String(root.title || "").trim();
  for (const node of [property("og:description"), meta("twitter:description")]) {
    if (node && text) node.setAttribute("content", text.slice(0, 300));
  }
  for (const node of [property("og:title"), meta("twitter:title")]) {
    if (node && title) node.setAttribute("content", title);
  }
  const canonical = root.querySelector('link[rel="canonical"]');
  for (const node of [property("og:url")]) {
    if (node && canonical) node.setAttribute("content", canonical.getAttribute("href"));
  }
}
