// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/components/code/LazyJSONEditor.tsx.
import type { JSONEditorProps } from "~/components/code/JSONEditor";
import { LazyLoad, lazyWithRetry } from "~/components/primitives/LazyLoad";

// CodeMirror is one of the largest dependencies in the dashboard. Editors that only appear
// after a click (dialogs, menus) use this so the page around them doesn't wait for it.
const JSONEditor = lazyWithRetry(() =>
  import("~/components/code/JSONEditor").then((module) => ({ default: module.JSONEditor }))
);

export function LazyJSONEditor(props: JSONEditorProps) {
  return (
    <LazyLoad fallback={<div className={props.className} />}>
      <JSONEditor {...props} />
    </LazyLoad>
  );
}
