import { need, refuse } from "../lib/lib.mjs";

function named({ type, ids, field } = {}) {
  const given = (field ? ids?.[field] : ids) ?? [];
  const list = typeof given === "string" ? given.split(",").map((id) => id.trim()) : given;
  return list.filter(Boolean).map((id) => `${type}:${id}`);
}

export default function execute({ scopes = [], action, any, every, alsoAny, terse, refusal }) {
  try {
    need(scopes, action, [...any, ...named(alsoAny)], named(every), terse);
  } catch (err) {
    if (!refusal) throw err;
    refuse(refusal, "not_allowed");
  }
  return { allowed: true };
}
