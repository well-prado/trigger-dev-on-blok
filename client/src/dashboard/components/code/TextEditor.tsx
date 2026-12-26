// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/components/code/TextEditor.tsx.
import { EditorView, lineNumbers, type ViewUpdate } from "@codemirror/view";
import { CheckIcon, ClipboardIcon } from "@heroicons/react/20/solid";
import { useCodeMirror, type ReactCodeMirrorProps, type UseCodeMirror } from "@uiw/react-codemirror";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getEditorSetup } from "~/components/code/codeMirrorSetup";
import { darkTheme } from "~/components/code/codeMirrorTheme";
import { Button } from "~/components/primitives/Buttons";
import { cn } from "~/utils/cn";

export interface TextEditorProps extends Omit<ReactCodeMirrorProps, "onBlur"> {
  defaultValue?: string;
  readOnly?: boolean;
  onChange?: (value: string) => void;
  onUpdate?: (update: ViewUpdate) => void;
  showCopyButton?: boolean;
  additionalActions?: React.ReactNode;
}

export function TextEditor(opts: TextEditorProps) {
  const {
    defaultValue = "",
    readOnly = false,
    onChange,
    onUpdate,
    autoFocus,
    showCopyButton = true,
    additionalActions,
    extensions: extraExtensions,
  } = opts;

  // New identities make CodeMirror reconfigure and mount fresh theme styles.
  const extensions = useMemo(() => {
    // Don't use default line numbers from setup — add our own with proper sizing
    const setup = getEditorSetup(false);
    setup.push(EditorView.lineWrapping);
    setup.push(
      lineNumbers({
        formatNumber: (n) => String(n),
      })
    );
    setup.push(
      EditorView.theme({
        ".cm-lineNumbers": {
          minWidth: "40px",
        },
      })
    );
    setup.push(...(extraExtensions ?? []));
    return setup;
  }, [extraExtensions]);
  const theme = useMemo(() => darkTheme(), []);

  const editor = useRef<HTMLDivElement>(null);
  const settings: Omit<UseCodeMirror, "onBlur"> = {
    ...opts,
    // oxlint-disable-next-line react/refs -- This ref intentionally coordinates an imperative integration outside React state.
    container: editor.current,
    extensions,
    editable: !readOnly,
    contentEditable: !readOnly,
    value: defaultValue,
    autoFocus,
    theme,
    indentWithTab: false,
    basicSetup: false,
    onChange,
    onUpdate,
  };
  const { setContainer, view } = useCodeMirror(settings);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (editor.current) {
      setContainer(editor.current);
    }
  }, [setContainer]);

  useEffect(() => {
    if (view !== undefined) {
      if (view.state.doc.toString() === defaultValue) return;
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: defaultValue },
      });
    }
  }, [defaultValue, view]);

  const copy = useCallback(() => {
    if (view === undefined) return;
    navigator.clipboard.writeText(view.state.doc.toString());
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }, [view]);

  const showToolbar = showCopyButton || additionalActions;

  return (
    <div
      className={cn(
        "grid",
        showToolbar ? "grid-rows-[2.5rem_1fr]" : "grid-rows-[1fr]",
        opts.className
      )}
    >
      {showToolbar && (
        <div className="mx-3 flex items-center justify-between gap-2 border-b border-grid-dimmed">
          <div className="flex items-center">{additionalActions}</div>
          <div className="flex items-center gap-2">
            {showCopyButton && (
              <Button
                type="button"
                variant="minimal/small"
                TrailingIcon={copied ? CheckIcon : ClipboardIcon}
                trailingIconClassName={
                  copied ? "text-green-500 group-hover:text-green-500" : undefined
                }
                onClick={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  copy();
                }}
              >
                Copy
              </Button>
            )}
          </div>
        </div>
      )}
      <div className="min-h-0 min-w-0 overflow-auto" ref={editor} />
    </div>
  );
}
