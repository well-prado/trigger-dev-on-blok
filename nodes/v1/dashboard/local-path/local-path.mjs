/** The page a form asks to go back to, when it is one of this app: anything else is the first page. */
export default function execute({ path }) {
  return { path: typeof path === "string" && /^\/(?![/\\])[^\s\\]*$/.test(path) ? path : "/" };
}
