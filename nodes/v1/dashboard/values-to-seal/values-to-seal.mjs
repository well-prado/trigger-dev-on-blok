/** A value is sealed for its place, so a copy is sealed again for the environment it goes to. */
export default function execute({ asked, copied, opened }) {
  if (asked.action === "edit") return { items: [{ plaintext: asked.value, aad: `${asked.environmentId}/${asked.id}` }] };
  if (asked.action !== "copy-values") return { items: [] };
  return { items: copied.map(({ name }, i) => ({ plaintext: opened[i].plaintext, aad: `${asked.targetEnvironmentId}/${name}` })) };
}
