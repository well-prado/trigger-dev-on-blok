// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): internal-packages/dashboard-agent-contracts/src/trigger-uri.ts.

/** A validated `trigger://` URI string. Produce one with {@link formatTriggerUri}. */
export type TriggerUri = string & { readonly __brand: "TriggerUri" };

export type ParsedTriggerUri =
  // Runs-list filters ride in the intent, not the URI.
  | { kind: "runs"; projectRef: string; environmentId: string }
  | { kind: "run"; projectRef: string; environmentId: string; runId: string }
  | { kind: "span"; projectRef: string; environmentId: string; runId: string; spanId: string }
  | { kind: "error"; projectRef: string; environmentId: string; fingerprint: string }
  | { kind: "queue"; projectRef: string; environmentId: string; name: string }
  | { kind: "deployment"; projectRef: string; environmentId: string; version: string }
  | { kind: "report"; projectRef: string; environmentId: string; key: string }
  | {
      kind: "source";
      projectRef: string;
      environmentId: string;
      sha: string;
      /** Repo-relative path, `/`-separated. */
      path: string;
      line?: number;
    }
  | { kind: "investigation"; projectRef: string; environmentId: string; investigationId: string };

export type TriggerUriParseResult =
  | { success: true; data: ParsedTriggerUri }
  | { success: false; error: string };

const SCHEME = "trigger://";

/** Use this for untrusted input; {@link parseTriggerUri} when malformed is a bug. */
export function safeParseTriggerUri(input: string): TriggerUriParseResult {
  if (typeof input !== "string" || input.length === 0) {
    return fail("expected a non-empty string");
  }

  if (!input.startsWith(SCHEME)) {
    return fail(`expected the ${SCHEME} scheme`);
  }

  const rest = input.slice(SCHEME.length);

  if (rest.includes("#")) {
    return fail("fragments are not part of the grammar");
  }

  const queryStart = rest.indexOf("?");
  const pathPart = queryStart === -1 ? rest : rest.slice(0, queryStart);
  const queryPart = queryStart === -1 ? "" : rest.slice(queryStart + 1);

  const rawSegments = pathPart.split("/");

  if (rawSegments.some((segment) => segment.length === 0)) {
    return fail("empty path segment");
  }

  const segments: string[] = [];

  for (const raw of rawSegments) {
    let decoded: string;

    try {
      decoded = decodeURIComponent(raw);
    } catch {
      return fail(`malformed percent-encoding in segment "${raw}"`);
    }

    if (decoded.length === 0) {
      return fail("empty path segment");
    }

    segments.push(decoded);
  }

  // Collection kinds are exactly 3 segments; resource kinds add at least one id.
  if (segments.length < 3) {
    return fail("expected at least trigger://{proj}/{env}/{kind}");
  }

  const [projectRef, environmentId, resource, ...tail] = segments as [
    string,
    string,
    string,
    ...string[],
  ];

  if (resource !== "source" && queryPart.length > 0) {
    return fail(`query params are only supported on source URIs, got "?${queryPart}"`);
  }

  switch (resource) {
    case "runs": {
      if (tail.length !== 0) return fail("expected runs (no id segments)");
      return ok({ kind: "runs", projectRef, environmentId });
    }
    case "run": {
      if (tail.length === 1) {
        return ok({ kind: "run", projectRef, environmentId, runId: tail[0]! });
      }

      if (tail.length === 3 && tail[1] === "span") {
        return ok({
          kind: "span",
          projectRef,
          environmentId,
          runId: tail[0]!,
          spanId: tail[2]!,
        });
      }

      return fail("expected run/{id} or run/{id}/span/{spanId}");
    }
    case "error": {
      if (tail.length !== 1) return fail("expected error/{fingerprint}");
      return ok({ kind: "error", projectRef, environmentId, fingerprint: tail[0]! });
    }
    case "queue": {
      if (tail.length !== 1) return fail("expected queue/{name}");
      return ok({ kind: "queue", projectRef, environmentId, name: tail[0]! });
    }
    case "deployment": {
      if (tail.length !== 1) return fail("expected deployment/{version}");
      return ok({ kind: "deployment", projectRef, environmentId, version: tail[0]! });
    }
    case "report": {
      if (tail.length !== 1) return fail("expected report/{key}");
      return ok({ kind: "report", projectRef, environmentId, key: tail[0]! });
    }
    case "investigation": {
      if (tail.length !== 1) return fail("expected investigation/{id}");
      return ok({ kind: "investigation", projectRef, environmentId, investigationId: tail[0]! });
    }
    case "source": {
      if (tail.length < 2) return fail("expected source/{sha}/{path}");

      const line = parseLineParam(queryPart);

      if (!line.success) return fail(line.error);

      return ok({
        kind: "source",
        projectRef,
        environmentId,
        sha: tail[0]!,
        path: tail.slice(1).join("/"),
        ...(line.line === undefined ? {} : { line: line.line }),
      });
    }
    default:
      return fail(`unknown resource kind "${resource}"`);
  }
}

export function isTriggerUri(input: string): input is TriggerUri {
  return safeParseTriggerUri(input).success;
}

function ok(data: ParsedTriggerUri): TriggerUriParseResult {
  return { success: true, data };
}

function fail(error: string): TriggerUriParseResult {
  return { success: false, error };
}

function parseLineParam(
  queryPart: string
): { success: true; line?: number } | { success: false; error: string } {
  if (queryPart.length === 0) return { success: true };

  const params = new URLSearchParams(queryPart);
  let line: number | undefined;

  for (const [key, value] of params) {
    if (key !== "line") {
      return { success: false, error: `unknown query param "${key}"` };
    }

    if (!/^\d+$/.test(value) || Number(value) < 1) {
      return { success: false, error: `line must be a positive integer, got "${value}"` };
    }

    line = Number(value);
  }

  return { success: true, line };
}
