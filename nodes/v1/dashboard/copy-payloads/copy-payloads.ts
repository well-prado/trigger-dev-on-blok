import { type Ctx, store } from "../../files/lib/store";

type File = { id: string; from: string | null; to: string };
const AT_ONCE = 8;

export default async function execute({ files }: { files: File[] }, ctx: Ctx): Promise<{ runs: string[] }> {
  if (files.length === 0) return { runs: [] };
  const { copy } = store(ctx);
  // A step that starts again writes the same bytes.
  const runs: string[] = [];
  for (let at = 0; at < files.length; at += AT_ONCE) {
    const some = files.slice(at, at + AT_ONCE);
    const copied = await Promise.all(some.map(({ from, to }) => from !== null && copy(from, to)));
    runs.push(...some.filter((_, i) => copied[i]).map((file) => file.id));
  }
  return { runs };
}
