// The arguments of a tool of the MCP server, as the query of the API route that answers the same.
const MOST = 100;
const DEFAULT_SIZE = 25;

function refuse(message) {
  throw Object.assign(new Error(message), { code: "invalid_params" });
}

export default function execute({ arguments: given, as = {}, known = {}, usual = {} }) {
  const limit = given.limit ?? DEFAULT_SIZE;
  const page = given.page ?? 1;
  if (limit < 1 || limit > MOST) refuse(`limit is a whole number from 1 to ${MOST}.`);
  if (page < 1) refuse("page is a whole number from 1.");
  const query = {};
  for (const [name, field] of Object.entries(as)) {
    const isUsual = name !== "period" || (given.from === undefined && given.to === undefined);
    const value = name === "limit" ? limit : (given[name] ?? (isUsual ? usual[name] : undefined));
    if (value === undefined || value === null || value.length === 0) continue;
    const values = [value].flat();
    const wrong = known[name] ? values.filter((one) => !known[name].includes(one)) : [];
    if (wrong.length > 0) refuse(`${name} has no ${wrong.join(", ")}. It is one of ${known[name].join(", ")}.`);
    query[field] = values.join(",");
  }
  return { query, text: JSON.stringify(query), page, limit };
}
