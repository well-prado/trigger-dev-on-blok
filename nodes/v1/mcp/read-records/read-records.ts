// Reads the records of a stream after a cursor and may wait for the first of them. It only reads, so what it asks the
// database runs on its own each time and holds no connection while it waits.
type Input = { stream: string; isAwaitable: boolean; after?: number | string; maxRecords?: number; timeoutInSeconds?: number };
type Row = { number: number; at: string; header: string | null; body: string };
type Ctx = { sql: (text: string, params: unknown[]) => Promise<{ rows: any[] }> };

const EVERY_MS = 500;
const LONGEST_WAIT_S = 50;
const MOST_RECORDS = 500;
const LONGEST_RECORD = 4_000;
const MOST_CHARACTERS = 40_000;
const RECORDS = `SELECT CAST(number AS integer) AS number, iso(written_at) AS at, CAST(header AS text) AS header, body FROM records_after($1, CAST($2 AS bigint)) LIMIT CAST($3 AS integer)`;

const refuse = (message: string): never => {
  throw Object.assign(new Error(message), { code: "invalid_params" });
};
const parse = (text: string) => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};
function show({ number, at, header, body }: Row) {
  const data = parse(body)?.data ?? body;
  const text = typeof data === "string" ? data : JSON.stringify(data);
  const control = ((header ? parse(header) : null) as [string, string][] | null)?.find(([name]) => name === "trigger-control")?.[1];
  return { id: number, at, data: text.slice(0, LONGEST_RECORD), ...(text.length > LONGEST_RECORD && { isCut: true }), ...(control && { control }) };
}

export default async function execute({ stream, isAwaitable, after, maxRecords = 50, timeoutInSeconds = 0 }: Input, ctx: Ctx) {
  const cursor = Number(after ?? -1);
  if (!Number.isSafeInteger(cursor) || cursor < -1 || after === "") refuse("The cursor is the one a read before returned.");
  if (maxRecords < 1 || maxRecords > MOST_RECORDS) refuse(`maxRecords is a whole number from 1 to ${MOST_RECORDS}.`);
  if (timeoutInSeconds < 0) refuse("timeoutInSeconds is a whole number from 1.");

  const until = Date.now() + Math.min(timeoutInSeconds, LONGEST_WAIT_S) * 1000;
  const read = async () => (await ctx.sql(RECORDS, [stream, cursor, maxRecords + 1])).rows as Row[];
  let rows = await read();
  while (rows.length === 0 && isAwaitable && Date.now() < until) {
    await new Promise((wake) => setTimeout(wake, Math.min(EVERY_MS, Math.max(until - Date.now(), 0))));
    rows = await read();
  }

  const records: ReturnType<typeof show>[] = [];
  let characters = 0;
  for (const row of rows.slice(0, maxRecords)) {
    const record = show(row);
    characters += record.data.length;
    if (records.length > 0 && characters > MOST_CHARACTERS) break;
    records.push(record);
  }
  return { records, cursor: records.at(-1)?.id ?? (cursor < 0 ? null : cursor), hasMore: rows.length > records.length };
}
