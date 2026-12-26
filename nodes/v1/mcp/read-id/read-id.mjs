// An agent that passes the ID of another kind of thing is told so, instead of that there is no such thing.
export default function execute({ id, prefix }) {
  if (prefix && !id.startsWith(prefix)) throw Object.assign(new Error(`This tool takes an ID that starts with ${prefix}, not ${id.slice(0, 60)}.`), { code: "invalid_params" });
  return { id };
}
