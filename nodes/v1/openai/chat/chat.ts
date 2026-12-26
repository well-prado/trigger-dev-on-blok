// openai/chat@1: one Chat Completions call (POST {apiBase}/chat/completions), on OpenAI or any OpenAI-compatible
// provider; implements llm/chat@1. The key comes only from the step's `openai` connection. The call changes nothing
// outside itself, so a restarted step simply asks again (it costs tokens, never a duplicate effect).
import { type Ctx, post } from "../lib/client.ts";
import { toMessage, toolCallsOf, toolChoiceBody, toolsBody, type Message, type Tool, type ToolCall, type ToolChoice } from "../lib/tools.ts";

type Input = {
  model: string;
  system?: string;
  messages: Message[];
  temperature?: number;
  maxTokens?: number;
  jsonSchema?: Record<string, unknown>;
  schema?: Record<string, unknown>;
  tools?: Tool[];
  toolChoice?: ToolChoice;
};
type Output = {
  text: string;
  json?: unknown;
  refusal?: string;
  toolCalls?: ToolCall[];
  finishReason: string;
  stopReason: string;
  message: { role: "assistant"; content: string; toolCalls?: ToolCall[] };
  usage: { inputTokens: number; outputTokens: number; input: number; output: number };
};

const TIMEOUT_MS = 300_000; // a long completion takes minutes; a contract timeoutMs, when the app sets one, cuts it first

export default async function execute(input: Input, ctx: Ctx): Promise<Output> {
  const schema = input.jsonSchema ?? input.schema;
  const own = input.messages.map(toMessage);
  const messages = input.system === undefined ? own : [{ role: "system", content: input.system }, ...own];
  const res = await post(
    ctx,
    "/chat/completions",
    {
      model: input.model,
      messages,
      temperature: input.temperature,
      max_completion_tokens: input.maxTokens,
      tools: toolsBody(input.tools),
      tool_choice: toolChoiceBody(input.toolChoice),
      response_format: schema && { type: "json_schema", json_schema: { name: "output", schema, strict: true } },
    },
    TIMEOUT_MS,
  );
  const choice = res.choices?.[0] ?? {};
  const finishReason = String(choice.finish_reason ?? "unknown");
  const inputTokens = res.usage?.prompt_tokens ?? 0;
  const outputTokens = res.usage?.completion_tokens ?? 0;
  const text = typeof choice.message?.content === "string" ? choice.message.content : "";
  const toolCalls = toolCallsOf(choice.message);
  const out: Output = {
    text,
    ...(toolCalls ? { toolCalls } : {}),
    finishReason,
    stopReason: toolCalls && finishReason !== "length" ? "tool_use" : finishReason, // the family's word for it
    message: { role: "assistant", content: text, ...(toolCalls ? { toolCalls } : {}) },
    usage: { inputTokens, outputTokens, input: inputTokens, output: outputTokens },
  };
  if (typeof choice.message?.refusal === "string") out.refusal = choice.message.refusal;
  if (schema && out.text) {
    try {
      out.json = JSON.parse(out.text);
    } catch {} // cut by maxTokens: finishReason says so, and text keeps what came
  }
  return out;
}
