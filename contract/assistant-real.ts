// A real language model behind the dashboard, asked from the machine that has its key, which need not be the one with the server.
//   bun assistant-real.ts listen                         in place of the pretend one (assistant.ts), on port 3091: answers what it
//                                                        has an answer for, and writes down the rest in .contract/model/asked.json
//   MODEL_KEY=... bun assistant-real.ts ask <base> <model>   sends what was written down to <base>/chat/completions
// So: listen, use the pages once, ask, and use them again. A question is known by its words and the shape of its answer.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

type Question = { messages: { role: string; content: unknown }[]; response_format?: unknown };
type Kept = { status: number; body: any };

const FOLDER = process.env.MODEL_FOLDER ?? ".contract/model";
const read = <T>(name: string): Record<string, T> => (existsSync(`${FOLDER}/${name}.json`) ? JSON.parse(readFileSync(`${FOLDER}/${name}.json`, "utf8")) : {});
const write = (name: string, value: object) => (mkdirSync(FOLDER, { recursive: true }), writeFileSync(`${FOLDER}/${name}.json`, JSON.stringify(value, null, 1)));
/** What it is told first has the time in it, so it does not count. */
const idOf = ({ messages, response_format }: Question) => createHash("sha256").update(JSON.stringify([messages.filter(({ role }) => role !== "system"), response_format])).digest("hex").slice(0, 16);

function listen() {
  Bun.serve({
    port: 3091,
    hostname: "0.0.0.0",
    async fetch(request) {
      const question = (await request.json()) as Question;
      const id = idOf(question);
      const known = read<Kept>("answers")[id];
      if (known) return Response.json(known.body, { status: known.status });
      write("asked", { ...read("asked"), [id]: question });
      return Response.json({ error: { message: `Not asked yet: ${id}` } }, { status: 400 });
    },
  });
}

async function ask(base: string, model: string) {
  const answers = read<Kept>("answers");
  const left = Object.entries(read<Question>("asked")).filter(([id]) => !answers[id]);
  await Promise.all(
    left.map(async ([id, question]) => {
      const res = await fetch(`${base.replace(/\/$/, "")}/chat/completions`, {
        method: "POST",
        headers: { authorization: `Bearer ${process.env.MODEL_KEY}`, "content-type": "application/json" },
        body: JSON.stringify({ ...question, model }),
      });
      answers[id] = { status: res.status, body: await res.json() };
    }),
  );
  write("answers", answers);
  const used = left.map(([id]) => answers[id]!.body.usage ?? {});
  const sum = (name: string) => used.reduce((all, one) => all + (one[name] ?? 0), 0);
  console.log(`${left.length} asked, ${left.filter(([id]) => answers[id]!.status !== 200).length} refused, ${sum("prompt_tokens")} tokens in, ${sum("completion_tokens")} out`);
}

const [does, base, model] = process.argv.slice(2);
if (does === "listen") listen();
else if (does === "ask" && base && model && process.env.MODEL_KEY) await ask(base, model);
else throw new Error("bun assistant-real.ts listen | MODEL_KEY=... bun assistant-real.ts ask <base> <model>");
