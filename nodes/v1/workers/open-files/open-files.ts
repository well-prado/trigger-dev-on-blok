// The files of a version as the API shows them. The CLI sends each one deflated, in base64, and so it is kept.
import { promisify } from "node:util";
import { inflate } from "node:zlib";

type File = { contents: string } & Record<string, unknown>;
type Worker = { files: File[] } & Record<string, unknown>;

/** What all of them take open: an answer of a worker holds 16 MiB, with the marks JSON adds. */
const MOST = 12 * 1024 * 1024;
const open = promisify(inflate);
const fail = (code: string, message: string) => Object.assign(new Error(message), { code });

export default async function execute({ worker }: { worker: string }) {
  const said = JSON.parse(worker) as Worker;
  let left = MOST;
  for (const file of said.files) {
    const bytes = await open(Buffer.from(file.contents, "base64"), { maxOutputLength: Math.max(left, 1) }).catch((err: NodeJS.ErrnoException) => {
      if (err.code === "ERR_BUFFER_TOO_LARGE") throw fail("too_large", "This worker's source files are too large to return.");
      throw fail("invalid_source", `The file ${file.filePath} is not deflated text`);
    });
    file.contents = bytes.toString();
    left -= Buffer.byteLength(JSON.stringify(file.contents));
    if (left < 0) throw fail("too_large", "This worker's source files are too large to return.");
  }
  return { worker: JSON.stringify(said) };
}
