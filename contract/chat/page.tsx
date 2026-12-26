// The page of the quick start of the official docs (docs/ai-chat/quick-start.mdx, its three files copied as they are), in a
// browser made of code. Reads what to do from its input, `send <text>` or `stop`, and prints each thing it shows.
//   TRIGGER_API_URL=<server> TRIGGER_SECRET_KEY=<key> bun page.tsx <chat>
import { GlobalRegistrator } from "@happy-dom/global-registrator";

const { fetch, Response, Request, Headers, AbortController, AbortSignal, ReadableStream, WritableStream, TransformStream, TextDecoderStream, TextEncoderStream, Event, EventTarget } = globalThis;
GlobalRegistrator.register();
// The page's own fetch stays Bun's: the browser here is only for what is drawn. The copied page names no server, so it asks the
// one of the makers: that is sent to the one under test.
const here = (input: string | URL | Request, init?: RequestInit) => {
  const asked = input instanceof Request ? input.url : String(input);
  return fetch(asked.replace("https://api.trigger.dev", process.env.TRIGGER_API_URL!), input instanceof Request ? input : init);
};
Object.assign(globalThis, { fetch: here, Response, Request, Headers, AbortController, AbortSignal, ReadableStream, WritableStream, TransformStream, TextDecoderStream, TextEncoderStream });
const { createRoot } = await import("react-dom/client");
const { Chat } = await import("@/app/components/chat");

const root = document.createElement("div");
document.body.append(root);
let shown = "";
new MutationObserver(() => {
  const all = [...root.querySelectorAll("strong, span, [role=alert]")].map((part) => part.textContent).join(" ");
  if (all !== shown) console.log((shown = all));
}).observe(root, { childList: true, subtree: true, characterData: true });
createRoot(root).render(<Chat chatId={process.argv[2]!} />);

const button = (type: string) => root.querySelector<HTMLButtonElement>(`button[type=${type}]`);
for await (const line of console) {
  const text = line.replace(/^send /, "");
  if (line === "stop") button("button")!.click();
  else {
    while (!button("submit") || button("submit")!.disabled) await Bun.sleep(20);
    const input = root.querySelector("input")!;
    // React listens to the setter of its own.
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")!.set!.call(input, text);
    input.dispatchEvent(new window.Event("input", { bubbles: true }) as unknown as globalThis.Event);
    await Bun.sleep(20);
    button("submit")!.click();
  }
}
