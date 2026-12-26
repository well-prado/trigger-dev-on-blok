/** What a part between {{#key}} and {{/key}} shows, when the key has a value that counts. */
const PART = /\{\{#(\w+)\}\}([\s\S]*?)\{\{\/\1\}\}/g;

export default function execute({ template, variables }) {
  const given = variables ?? {};
  const word = (key) => (Object.hasOwn(given, key) ? String(given[key] ?? "") : "");
  const parts = template.replace(PART, (_, key, content) => (Object.hasOwn(given, key) && given[key] ? content.replace(/\{\{(\w+)\}\}/g, (_match, name) => word(name)) : ""));
  return { text: parts.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, key) => word(key)) };
}
