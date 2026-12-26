type Asked = { task: string; kind?: string | null; agent?: string | null; provider?: string | null; schema?: string | null; current?: string | null; worker: string };

export default function execute({ task, kind, agent, provider, schema, current, worker }: Asked) {
  const what = kind || (agent === "true" ? "agent" : "standard");
  const [file] = (JSON.parse(worker) as { files: { filePath: string; contents: string }[] }).files;
  return {
    data: {
      task, standard: what === "standard", agent: what === "agent", webhook: what === "webhook",
      provider: provider && provider !== "custom" ? provider : null,
      schema: (what !== "webhook" && schema) || null,
      current: current || null,
      // A webhook's events are its provider's, whatever the code reads of them. 50,000 letters hold any task, and cost little.
      source: what !== "webhook" && !schema && file ? { path: file.filePath, contents: file.contents.slice(0, 50_000) } : null,
    },
  };
}
