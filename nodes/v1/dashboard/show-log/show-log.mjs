import { shownProperties, unflatten } from "../../traces/lib/lib.mjs";

export default function execute({ log, about }) {
  const attributes = unflatten(shownProperties(JSON.parse(about ?? "null"))) ?? {};
  return { answer: JSON.stringify({ ...JSON.parse(log), attributes, rawAttributes: JSON.stringify(attributes) }) };
}
