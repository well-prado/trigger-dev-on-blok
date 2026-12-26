// A page that shows a run with the official React hook, in a browser made of code. Prints each thing it shows.
//   bun react-page.tsx <server> <key> <run>
import { GlobalRegistrator } from "@happy-dom/global-registrator";

const { fetch, Response, Request, Headers, AbortController, AbortSignal, ReadableStream, TransformStream } = globalThis;
GlobalRegistrator.register();
// The page's own fetch stays Bun's: the browser here is only for what is drawn.
Object.assign(globalThis, { fetch, Response, Request, Headers, AbortController, AbortSignal, ReadableStream, TransformStream });
const { createRoot } = await import("react-dom/client");
const { useRealtimeRun } = await import("@trigger.dev/react-hooks");

const [baseURL, accessToken, id] = process.argv.slice(2) as [string, string, string];

function Run() {
  const { run, error } = useRealtimeRun(id, { accessToken, baseURL, onComplete: () => setTimeout(() => process.exit(0), 300) });
  if (error) return <p>error {error.message}</p>;
  if (!run) return <p>loading</p>;
  return <p>{run.output ? `${run.status} ${JSON.stringify(run.output)}` : run.status}</p>;
}

const root = document.createElement("div");
document.body.append(root);
let shown = "";
new MutationObserver(() => {
  if (root.textContent !== shown) console.log((shown = root.textContent ?? ""));
}).observe(root, { childList: true, subtree: true, characterData: true });
createRoot(root).render(<Run />);
setTimeout(() => process.exit(1), 40_000);
