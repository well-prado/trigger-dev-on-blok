// A language model that speaks the two protocols of OpenAI's and always says the same to the same words: the official asks it for
// text and offers it tools (`/responses`, and `/chat/completions` for schedules), ours asks for an answer of a given shape.
//   Our server under test needs AI_RUN_FILTER_MODEL=pretend and, where it can reach this machine,
//     blokctl connection add openai --name openai --field apiKey=contract --field apiBase=http://<this machine>:3091/v1
//   `official/up.sh` gives the other the same.
type Said = { model: string; system: string; asked: string[] };

const QUERY = "SELECT status, count() AS runs\nFROM runs\nGROUP BY status\nORDER BY runs DESC\nLIMIT 100";
const payload = (asked: string[]) => JSON.stringify({ to: "ada@example.com", tries: asked.some((said) => said.includes("large")) ? 9 : 3 });

/** What it answers to our server, by the fields the answer must have. */
function shaped(fields: string[], { asked, system }: Said) {
  const last = asked.at(-1)!;
  const nothing = Object.fromEntries(fields.map((name) => [name, null]));
  if (fields.includes("query")) {
    if (last.includes("weather")) return { ...nothing, explanation: "I cannot tell the weather." };
    // The first time it names a column nobody has, and mends it once told.
    const query = last.includes("refused") ? QUERY : QUERY.replaceAll("status", "state_of_run");
    return { ...nothing, explanation: "Counts runs by status.", query, period: "1d" };
  }
  if (fields.includes("title")) return { title: '"Run counts grouped by status"' };
  if (fields.includes("statuses")) return last.includes("failed") ? { ...nothing, statuses: ["COMPLETED_WITH_ERRORS"], tasks: [/- Tasks: (\S+)/.exec(system)?.[1]], rootOnly: false } : { ...nothing, error: "Try naming a status" };
  if (fields.includes("cron")) return last.includes("Friday") ? { cron: "0 6 * * 5L", error: null } : { cron: null, error: "That is not a schedule" };
  // As real models do with a payload of many levels, it closes one brace too many, and mends it once told.
  return { payload: payload(asked) + (last.includes("large") ? "}" : ""), error: null };
}

/** What it answers to the official: words, after a tool it wants called. */
function spoken({ asked, system }: Said, tools: string[], told: boolean): { tool: string; input: object } | { text: string } {
  const last = asked.at(-1)!;
  if (tools.includes("setTimeFilter")) {
    if (last.includes("weather")) return { text: "I cannot tell the weather." };
    return told ? { text: `Counts runs by status.\n\n\`\`\`sql\n${QUERY}\n\`\`\`` } : { tool: "setTimeFilter", input: { period: "1d" } };
  }
  if (tools.includes("lookupTasks")) {
    if (!last.includes("failed")) return { text: JSON.stringify({ response: { success: false, error: "Try naming a status" } }) };
    return { text: JSON.stringify({ response: { success: true, filters: { statuses: ["COMPLETED_WITH_ERRORS"], tasks: ["mail"], rootOnly: false } } }) };
  }
  if (system.includes("titles for SQL")) return { text: '"Run counts grouped by status"' };
  return { text: `\`\`\`json\n${payload(asked)}\n\`\`\`` };
}

const textOf = (content: unknown): string => (typeof content === "string" ? content : (content as { text?: string }[]).map((part) => part.text ?? "").join(""));

export function startAssistant() {
  const heard: Said[] = [];
  const server = Bun.serve({
    port: 3091,
    hostname: "0.0.0.0",
    async fetch(request) {
      const body = (await request.json()) as any;
      const turns = (body.messages ?? body.input) as { role?: string; type?: string; content?: unknown }[];
      const of = (...roles: string[]) => turns.filter(({ role }) => role && roles.includes(role)).map(({ content }) => textOf(content));
      const said = { model: body.model, system: of("system", "developer").join("\n"), asked: of("user") };
      heard.push(said);
      if (said.asked.at(-1)!.includes("break")) return Response.json({ error: { message: "This prompt is refused", type: "invalid_request_error" } }, { status: 400 });
      if (body.messages) {
        const schema = body.response_format?.json_schema?.schema;
        const last = said.asked.at(-1)!;
        const answer = schema ? shaped(Object.keys(schema.properties), said) : last.includes("Friday") ? { isValid: true, cron: "0 6 * * 5L" } : { isValid: false, error: "That is not a schedule" };
        return Response.json({ id: "c1", object: "chat.completion", created: 1, model: body.model, choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: JSON.stringify(answer) } }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } });
      }
      const answer = spoken(said, (body.tools ?? []).map(({ name }: { name: string }) => name), turns.some(({ type }) => type === "function_call_output"));
      const item = "tool" in answer
        ? { type: "function_call", id: "fc_1", call_id: "call_1", name: answer.tool, arguments: JSON.stringify(answer.input), status: "completed" }
        : { type: "message", id: "msg_1", role: "assistant", status: "completed", content: [{ type: "output_text", text: answer.text, annotations: [] }] };
      const whole = { id: "resp_1", object: "response", created_at: 1, status: "completed", model: body.model, output: [item], usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15, input_tokens_details: { cached_tokens: 0 }, output_tokens_details: { reasoning_tokens: 0 } } };
      if (!body.stream) return Response.json(whole);
      const events = [
        { type: "response.created", response: { ...whole, status: "in_progress", output: [] } },
        { type: "response.output_item.added", output_index: 0, item: "tool" in answer ? { ...item, arguments: "" } : { ...item, content: [] } },
        ...("tool" in answer ? [{ type: "response.function_call_arguments.delta", item_id: "fc_1", output_index: 0, delta: JSON.stringify(answer.input) }] : [{ type: "response.output_text.delta", item_id: "msg_1", output_index: 0, content_index: 0, delta: answer.text }]),
        { type: "response.output_item.done", output_index: 0, item },
        { type: "response.completed", response: whole },
      ];
      return new Response(events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(""), { headers: { "content-type": "text/event-stream" } });
    },
  });
  return { heard, stop: () => server.stop(true) };
}
