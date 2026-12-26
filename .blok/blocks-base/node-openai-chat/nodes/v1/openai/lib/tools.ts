// Tool use on Chat Completions: llm/chat@1 messages, tools and toolChoice into the API's, and its tool_calls back.

export type ToolCall = { id: string; name: string; input?: unknown };
export type Message = { role: string; content?: unknown; toolCalls?: ToolCall[]; toolCallId?: string; isError?: boolean };
export type Tool = { name: string; description?: string; inputSchema: Record<string, unknown>; strict?: boolean };
export type ToolChoice = "auto" | "none" | "required" | { name: string };

// A message in the API's own shape goes through as it is.
export function toMessage(m: Message): unknown {
  if (m.role === "tool" && m.toolCallId !== undefined) {
    const content = typeof m.content === "string" ? m.content : JSON.stringify(m.content ?? "");
    return { role: "tool", tool_call_id: m.toolCallId, content: m.isError ? `Error: ${content}` : content };
  }
  if (!m.toolCalls) return m;
  const { toolCalls, ...rest } = m;
  if (!toolCalls.length) return rest;
  const calls = toolCalls.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: JSON.stringify(c.input ?? {}) } }));
  return { ...rest, content: m.content || null, tool_calls: calls };
}

export const toolsBody = (tools: Tool[] | undefined) =>
  tools?.length
    ? tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.inputSchema, ...(t.strict ? { strict: true } : {}) } }))
    : undefined;

export const toolChoiceBody = (c: ToolChoice | undefined) => (typeof c === "object" ? { type: "function", function: { name: c.name } } : c);

export function toolCallsOf(message: any): ToolCall[] | undefined {
  if (!Array.isArray(message?.tool_calls) || !message.tool_calls.length) return undefined;
  return message.tool_calls.map((c: any) => {
    const raw = String(c?.function?.arguments || "{}");
    let input: unknown;
    try {
      input = JSON.parse(raw);
    } catch {
      input = { _raw: raw }; // cut by maxTokens: finishReason says length
    }
    return { id: String(c?.id ?? ""), name: String(c?.function?.name ?? ""), input };
  });
}
