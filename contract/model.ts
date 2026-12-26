// A language model that speaks the protocol of Anthropic's and says back what it was told, word by word. `slow` in the last
// message makes it take its time.
type Message = { role: string; content: string | { type: string; text?: string }[] };
const textOf = ({ content }: Message) => (typeof content === "string" ? content : content.map((part) => part.text ?? "").join(""));

export function startModel() {
  const server = Bun.serve({
    port: 0,
    async fetch(request) {
      const { messages, model } = (await request.json()) as { messages: Message[]; model: string };
      const said = messages.filter((message) => message.role === "user").map(textOf);
      const slow = said.at(-1)!.includes("slow");
      const words = slow ? Array.from({ length: 200 }, (_, n) => `w${n}`) : `you said ${said.join(", ")}.`.split(" ");
      const encoder = new TextEncoder();
      const body = async function* () {
        const event = (type: string, more: object) => encoder.encode(`event: ${type}\ndata: ${JSON.stringify({ type, ...more })}\n\n`);
        yield event("message_start", { message: { id: "msg_1", type: "message", role: "assistant", model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 3, output_tokens: 1 } } });
        yield event("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
        for (const [n, word] of words.entries()) {
          yield event("content_block_delta", { index: 0, delta: { type: "text_delta", text: n ? ` ${word}` : word } });
          await Bun.sleep(slow ? 100 : 5);
        }
        yield event("content_block_stop", { index: 0 });
        yield event("message_delta", { delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: words.length } });
        yield event("message_stop", {});
      };
      return new Response(body(), { headers: { "content-type": "text/event-stream" } });
    },
  });
  return { url: `http://localhost:${server.port}/v1`, stop: () => server.stop(true) };
}
