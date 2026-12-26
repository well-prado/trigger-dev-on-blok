export default async function execute({ event, args: [{ runFriendlyIds }], session }, ctx) {
  const channels = (ids) => ids.map((id) => `worker:${id}`);
  if (event === "run:unsubscribe") return { leave: channels(runFriendlyIds) };
  const sql = "SELECT id FROM runs WHERE id IN (SELECT json_array_elements_text(CAST($1 AS json))) AND (environment_id = $2 OR CAST($2 AS text) IS NULL) ORDER BY id";
  return { join: channels((await ctx.sql(sql, [JSON.stringify(runFriendlyIds), session.environmentId])).rows.map(({ id }) => id)) };
}
