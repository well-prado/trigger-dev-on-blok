// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/routes/resources.branches.auto-archive.tsx.
import { Cog6ToothIcon, TrashIcon } from "@heroicons/react/20/solid";
import { motion, useReducedMotion } from "framer-motion";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useMeasure } from "react-use";
import { Button } from "~/components/primitives/Buttons";
import { Checkbox } from "~/components/primitives/Checkbox";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "~/components/primitives/Dialog";
import { Fieldset } from "~/components/primitives/Fieldset";
import { FormError } from "~/components/primitives/FormError";
import { Hint } from "~/components/primitives/Hint";
import { Input } from "~/components/primitives/Input";
import { InputGroup } from "~/components/primitives/InputGroup";
import { Label, labelVariants } from "~/components/primitives/Label";
import { Paragraph } from "~/components/primitives/Paragraph";
import { Spinner } from "~/components/primitives/Spinner";
import { Switch } from "~/components/primitives/Switch";
import type { RouteData } from "~/data.gen";
import { useFetcher, type SerializeFrom } from "~/remix";
import { PreviewAutoArchivePolicy } from "~/utils/previewAutoArchive";

export function AutoArchiveSettings({
  environment,
  canManage,
}: {
  environment: {
    id: string;
    previewAutoArchiveAfterDays: number | null;
    previewAutoArchiveExcludedBranches: string[];
  };
  canManage: boolean;
}) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const enabled = environment.previewAutoArchiveAfterDays !== null;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {enabled ? (
        <DialogTrigger asChild>
          <Button
            ref={triggerRef}
            variant="secondary/small"
            LeadingIcon={Cog6ToothIcon}
            className="shrink-0 whitespace-nowrap"
            disabled={!canManage}
          >
            Manage auto-archive
          </Button>
        </DialogTrigger>
      ) : (
        <Switch
          ref={triggerRef}
          label="Auto-archive"
          variant="secondary/small"
          checked={false}
          onCheckedChange={() => setOpen(true)}
          disabled={!canManage}
        />
      )}
      <DialogContent
        className="max-h-[90vh] overflow-y-auto"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          triggerRef.current?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>Auto-archive preview branches</DialogTitle>
        </DialogHeader>
        {open && <AutoArchiveForm environment={environment} onSaved={() => setOpen(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function AutoArchiveForm({
  environment,
  onSaved,
}: {
  environment: {
    id: string;
    previewAutoArchiveAfterDays: number | null;
    previewAutoArchiveExcludedBranches: string[];
  };
  onSaved: () => void;
}) {
  const fetcher = useFetcher<RouteData["resourcesBranchesAutoArchiveAction"]>("resourcesBranchesAutoArchiveAction");
  const [preview, setPreview] = useState<{
    data?: SerializeFrom<RouteData["resourcesBranchesAutoArchiveAction"]> | { ok: false; error: string };
    pending: boolean;
  }>({ pending: false });
  const [requestedKey, setRequestedKey] = useState<string | null>(null);
  const [days, setDays] = useState(String(environment.previewAutoArchiveAfterDays ?? 14));
  const [keepSpecificBranches, setKeepSpecificBranches] = useState(
    environment.previewAutoArchiveExcludedBranches.length > 0
  );
  const [excludedRows, setExcludedRows] = useState(() => {
    const names = environment.previewAutoArchiveExcludedBranches;
    return (names.length < 100 ? [...names, ""] : names).map((name, id) => ({ id, name }));
  });
  const nextRowId = useRef(excludedRows.length);
  const excluded = keepSpecificBranches ? excludedRows.map(({ name }) => name).join("\n") : "";
  const enabled = environment.previewAutoArchiveAfterDays !== null;

  function updateExcludedBranch(id: number, name: string) {
    const rows = excludedRows.map((row) => (row.id === id ? { ...row, name } : row));
    if (rows.every((row) => row.name.trim() !== "") && rows.length < 100) {
      rows.push({ id: nextRowId.current++, name: "" });
    }
    setExcludedRows(rows);
  }

  function removeExcludedBranch(id: number) {
    const rows = excludedRows.filter((row) => row.id !== id);
    if (rows.length === 0 || rows.every((row) => row.name.trim() !== "")) {
      rows.push({ id: nextRowId.current++, name: "" });
    }
    setExcludedRows(rows);
  }

  function disableAutoArchive() {
    fetcher.submit(
      {
        environmentId: environment.id,
        intent: "save",
        excludedBranches: environment.previewAutoArchiveExcludedBranches.join("\n"),
      },
      { method: "post", action: "/resources/branches/auto-archive" }
    );
  }
  const policyKey = JSON.stringify({
    days: Number(days),
    excludedBranches: [
      ...new Set(
        excluded
          .split("\n")
          .map((name) => name.trim())
          .filter(Boolean)
      ),
    ],
  });
  const valid = PreviewAutoArchivePolicy.safeParse(JSON.parse(policyKey)).success;
  const reviewed =
    valid && !preview.pending && preview.data?.ok && preview.data.policyKey === policyKey;
  const previewError =
    requestedKey === policyKey && !preview.pending && preview.data && !preview.data.ok
      ? preview.data.error
      : undefined;
  const checkingPreview = valid && !reviewed && !previewError;
  const protectedBranches =
    valid && !previewError && preview.data?.ok ? preview.data.protectedBranches : [];
  const busy = fetcher.state !== "idle";
  useEffect(() => {
    if (!valid || busy) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      const policy = JSON.parse(policyKey) as { days: number; excludedBranches: string[] };
      setRequestedKey(policyKey);
      // Keep the previous results and their height while refreshing the preview.
      setPreview((previous) => ({ ...previous, pending: true }));
      try {
        // A read-only POST avoids URL-size limits for exclusions and Remix's
        // page-wide action revalidation while the user edits the form.
        const response = await fetch("/resources/branches/auto-archive", {
          method: "POST",
          signal: controller.signal,
          body: new URLSearchParams({
            environmentId: environment.id,
            enabled: "on",
            intent: "preview",
            days: String(policy.days),
            excludedBranches: policy.excludedBranches.join("\n"),
          }),
        });
        const data = (await response.json()) as SerializeFrom<RouteData["resourcesBranchesAutoArchiveAction"]>;
        if (!controller.signal.aborted) setPreview({ data, pending: false });
      } catch {
        if (!controller.signal.aborted) {
          setPreview({
            pending: false,
            data: { ok: false, error: "Unable to preview branches. Edit a field to try again." },
          });
        }
      }
    }, 200);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [policyKey, valid, busy, environment.id]);
  useEffect(() => {
    if (fetcher.state === "idle" && fetcher.data?.ok && fetcher.data.saved) onSaved();
  }, [fetcher.state, fetcher.data, onSaved]);

  return (
    <fetcher.Form
      method="post"
      action="/resources/branches/auto-archive"
      className="mt-4 flex flex-col gap-4"
    >
      <input type="hidden" name="environmentId" value={environment.id} />
      <input type="hidden" name="enabled" value="on" />
      <input type="hidden" name="excludedBranches" value={excluded} />
      <Fieldset>
        <InputGroup fullWidth>
          <Label htmlFor="archive-days">Automatically archive preview branches after</Label>
          <Input
            id="archive-days"
            name="days"
            type="number"
            min={1}
            max={365}
            required
            disabled={busy}
            value={days}
            onChange={(event) => setDays(event.target.value)}
            className="min-w-0"
            accessory={<span className="text-sm text-text-bright">days</span>}
            aria-describedby="archive-days-description"
          />
          <div id="archive-days-description">
            <Hint>Since the last deployment, or branch creation if never deployed.</Hint>
          </div>
        </InputGroup>
        <InputGroup fullWidth>
          <div className="flex items-center gap-2">
            <Checkbox
              id="keep-specific-branches"
              checked={keepSpecificBranches}
              disabled={busy}
              onChange={(event) => setKeepSpecificBranches(event.target.checked)}
              aria-controls="archive-exclusions"
            />
            <Label htmlFor="keep-specific-branches" className="cursor-pointer">
              Keep specific branches
            </Label>
          </div>
          <AnimatedHeight>
            <div id="archive-exclusions">
              {keepSpecificBranches && (
                <div className="grid gap-1.5 pl-6">
                  {excludedRows.map((row, index) => (
                    <div key={row.id} className="flex items-center gap-2">
                      <Input
                        id={`archive-exclusion-${row.id}`}
                        aria-label={`Branch to keep ${index + 1}`}
                        aria-describedby="archive-exclusions-description"
                        maxLength={255}
                        placeholder={
                          index === 0 ? "Branch name, e.g. staging" : "Add another branch"
                        }
                        disabled={busy}
                        value={row.name}
                        onChange={(event) => updateExcludedBranch(row.id, event.target.value)}
                      />
                      {(row.name !== "" || index < excludedRows.length - 1) && (
                        <Button
                          type="button"
                          variant="secondary/medium"
                          LeadingIcon={TrashIcon}
                          aria-label={`Remove branch ${row.name || index + 1}`}
                          disabled={busy}
                          onClick={() => removeExcludedBranch(row.id)}
                        />
                      )}
                    </div>
                  ))}
                  <div id="archive-exclusions-description">
                    <Hint>
                      Never auto-archive these branches. Enter one exact branch name per field; no
                      wildcards.
                    </Hint>
                  </div>
                </div>
              )}
            </div>
          </AnimatedHeight>
        </InputGroup>
        <AnimatedHeight>
          <div className="flex flex-col gap-5">
            <section
              className="max-h-48 overflow-y-auto"
              aria-labelledby="archive-preview-title"
              aria-live="polite"
              aria-busy={checkingPreview}
            >
              <h3 id="archive-preview-title" className={`${labelVariants.medium.text} mb-2`}>
                Preview
                {checkingPreview && <Spinner color="blue" className="ml-1 size-3" />}
              </h3>
              {!valid ? (
                <Paragraph>Enter 1–365 days and valid branch names to see the preview.</Paragraph>
              ) : previewError ? (
                <FormError>{previewError}</FormError>
              ) : preview.data?.ok ? (
                <div className="space-y-2 text-sm tabular-nums text-text-dimmed">
                  <ul className="list-disc space-y-1 pl-4">
                    <li className={preview.data.count > 0 ? "text-amber-400" : undefined}>
                      {preview.data.partial ? "At least " : ""}
                      {preview.data.count} {preview.data.count === 1 ? "branch is" : "branches are"}{" "}
                      ready to archive now.
                      {preview.data.count > 0 &&
                        " Saving will make these branches eligible for the next cleanup check."}
                    </li>
                    <li>
                      {preview.data.partial ? "At least " : ""}
                      {preview.data.scheduled}{" "}
                      {preview.data.scheduled === 1 ? "branch will" : "branches will"} archive later
                      if no new deployments occur.
                    </li>
                    <li>
                      {preview.data.partial ? "At least " : ""}
                      {preview.data.protectedBranches.length} protected{" "}
                      {preview.data.protectedBranches.length === 1
                        ? "branch will"
                        : "branches will"}{" "}
                      be ignored.
                    </li>
                    {preview.data.inProgress > 0 && (
                      <li>
                        {preview.data.partial ? "At least " : ""}
                        {preview.data.inProgress}{" "}
                        {preview.data.inProgress === 1 ? "branch has" : "branches have"} a
                        deployment in progress and will be skipped.
                      </li>
                    )}
                  </ul>
                  {preview.data.partial && (
                    <p>Preview limited to the first 1,000 branches. Cleanup checks all branches.</p>
                  )}
                </div>
              ) : null}
            </section>
            {protectedBranches.length > 0 && (
              <section
                className="max-h-48 overflow-y-auto"
                aria-labelledby="protected-branches-title"
                aria-busy={checkingPreview}
              >
                <h3 id="protected-branches-title" className={`${labelVariants.medium.text} mb-2`}>
                  Protected branches
                </h3>
                <ul className="list-disc space-y-1 pl-4 text-sm text-text-dimmed">
                  {protectedBranches.map((branch) => (
                    <li key={branch} className="break-words">
                      {branch}
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        </AnimatedHeight>
      </Fieldset>
      {fetcher.data && !fetcher.data.ok && <FormError>{fetcher.data.error}</FormError>}
      <DialogFooter>
        {enabled ? (
          <Button
            type="button"
            variant="secondary/medium"
            disabled={busy}
            onClick={disableAutoArchive}
          >
            Disable auto-archiving
          </Button>
        ) : (
          <Button type="button" variant="secondary/medium" disabled={busy} onClick={onSaved}>
            Cancel
          </Button>
        )}
        <Button
          type="submit"
          name="intent"
          value="save"
          variant="primary/medium"
          disabled={busy || !reviewed}
        >
          Save
        </Button>
      </DialogFooter>
    </fetcher.Form>
  );
}

function AnimatedHeight({ children }: { children: ReactNode }) {
  const [contentRef, { height, width }] = useMeasure<HTMLDivElement>();
  const reduceMotion = useReducedMotion();

  return (
    <motion.div
      initial={false}
      animate={{ height: width > 0 ? height : "auto" }}
      transition={{ duration: reduceMotion ? 0 : 0.2, ease: "easeInOut" }}
      className="overflow-hidden"
    >
      <div ref={contentRef} className="flow-root">
        {children}
      </div>
    </motion.div>
  );
}
