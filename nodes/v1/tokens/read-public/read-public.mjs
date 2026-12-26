import { decode, sha256 } from "../lib/lib.mjs";

export default function execute({ authorization, skipColumns }) {
  const credential = authorization.replace(/^Bearer /i, "");
  const { otu, realtime } = decode(credential)?.claims ?? {};
  const hidden = Array.isArray(realtime?.skipColumns) ? realtime.skipColumns.join(",") : undefined;
  return { onceKey: otu === true ? sha256(credential) : null, skipColumns: hidden ?? skipColumns ?? null };
}
