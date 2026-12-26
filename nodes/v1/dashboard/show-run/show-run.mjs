import { printed } from "../lib/lib.mjs";

export default function execute({ run, context }) {
  const { payload, output, metadata, metadataType, ...rest } = run;
  const shown = {
    payload: printed(payload, run.payloadType, run.environmentId),
    output: run.isFinished ? printed(output, run.outputType, run.environmentId) : undefined,
    metadata: printed(metadata, metadataType, run.environmentId),
    context: JSON.stringify(JSON.parse(context), null, 2),
  };
  return { run: { ...rest, ...Object.fromEntries(Object.entries(shown).filter(([, text]) => text !== undefined)) } };
}
