// The errors of a task run (TaskRunError): what is kept of them, which are tried again, and how a run ends with each.
const MAX_MESSAGE = 1_000;
const MAX_LINE = 1_024;

const NEVER_RETRIED = new Set([
  "COULD_NOT_FIND_EXECUTOR", "COULD_NOT_FIND_TASK", "COULD_NOT_IMPORT_TASK", "CONFIGURED_INCORRECTLY", "TASK_ALREADY_RUNNING",
  "TASK_PROCESS_SIGKILL_TIMEOUT", "TASK_PROCESS_OOM_KILLED", "TASK_PROCESS_MAYBE_OOM_KILLED", "TASK_RUN_CANCELLED", "MAX_DURATION_EXCEEDED",
  "DISK_SPACE_EXCEEDED", "OUTDATED_SDK_VERSION", "TASK_RUN_HEARTBEAT_TIMEOUT", "TASK_DID_CONCURRENT_WAIT", "RECURSIVE_WAIT_DEADLOCK",
  "TASK_DEQUEUED_INVALID_STATE", "TASK_DEQUEUED_QUEUE_NOT_FOUND", "TASK_HAS_N0_EXECUTION_SNAPSHOT", "TASK_RUN_DEQUEUED_MAX_RETRIES",
  "BATCH_ITEM_COULD_NOT_TRIGGER", "PAYLOAD_TOO_LARGE", "UNSPECIFIED_ERROR",
]);
// The process died before it could say when to try again.
const RETRY_LOOKED_UP = new Set(["TASK_PROCESS_EXITED_WITH_NON_ZERO_CODE", "TASK_PROCESS_SIGTERM", "TASK_PROCESS_SIGSEGV", "TASK_RUN_UNCAUGHT_EXCEPTION", "TASK_MIDDLEWARE_ERROR"]);
const ENDINGS = {
  CANCELED: ["TASK_RUN_CANCELLED"],
  TIMED_OUT: ["MAX_DURATION_EXCEEDED"],
  FAILED: ["RECURSIVE_WAIT_DEADLOCK", "TASK_INPUT_ERROR", "TASK_OUTPUT_ERROR", "TASK_MIDDLEWARE_ERROR", "TASK_RUN_UNCAUGHT_EXCEPTION", "TASK_RUN_STALLED_EXECUTING", "TASK_RUN_STALLED_EXECUTING_WITH_WAITPOINTS"],
  CRASHED: ["TASK_PROCESS_OOM_KILLED", "TASK_PROCESS_MAYBE_OOM_KILLED", "TASK_PROCESS_SIGSEGV", "DISK_SPACE_EXCEEDED", "OUTDATED_SDK_VERSION", "HANDLE_ERROR_ERROR", "TASK_RUN_CRASHED", "TASK_PROCESS_EXITED_WITH_NON_ZERO_CODE"],
};
const HEAP_SIGNS = ["JavaScript heap out of memory", "Reached heap limit"];

export const mayRetry = (error) => error.type !== "INTERNAL_ERROR" || !NEVER_RETRIED.has(error.code);
export const looksUpRetry = (error) => error.type === "INTERNAL_ERROR" && RETRY_LOOKED_UP.has(error.code);

export function statusOf(error, environmentType) {
  if (error.type !== "INTERNAL_ERROR") return "FAILED";
  // A silent worker in development is a CLI that was closed.
  if (environmentType === "DEVELOPMENT" && error.code.startsWith("TASK_RUN_STALLED_EXECUTING")) return "CANCELED";
  return Object.keys(ENDINGS).find((status) => ENDINGS[status].includes(error.code)) ?? "SYSTEM_FAILURE";
}

export function isOutOfMemory({ type, code, message = "", stackTrace = "" }) {
  if (type === "BUILT_IN_ERROR") return message === "MANUAL_OOM_KILL_ERROR" || message.includes("ffmpeg was killed with signal SIGKILL");
  if (type !== "INTERNAL_ERROR") return false;
  if (code === "TASK_PROCESS_OOM_KILLED" || code === "TASK_PROCESS_MAYBE_OOM_KILLED") return true;
  if (code !== "TASK_PROCESS_EXITED_WITH_NON_ZERO_CODE" || !message.includes("-1")) return false;
  return message.includes("SIGKILL") || (message.includes("SIGABRT") && HEAP_SIGNS.some((sign) => stackTrace.includes(sign)));
}

const clean = (text) => String(text ?? "").replaceAll("\0", "").toWellFormed();
const cut = (text, max = MAX_MESSAGE) => (text.length > max ? `${text.slice(0, max)}...[truncated]` : text);

/** A long stack keeps its first 5 frames and its last ones. */
function stack(text, frames = 50) {
  const lines = clean(text).split("\n").map((line) => cut(line, MAX_LINE));
  const first = lines.findIndex((line) => line.trimStart().startsWith("at "));
  const count = first < 0 ? 0 : lines.length - first;
  if (count <= frames) return lines.join("\n");
  return [...lines.slice(0, first + 5), `    ... ${count - frames} frames omitted ...`, ...lines.slice(-(frames - 5))].join("\n");
}

/** What is stored of an error a worker sent. */
export function errorOf(error) {
  switch (error?.type) {
    case "BUILT_IN_ERROR": {
      const causes = error.causes?.slice(0, 5).map((c) => ({ name: c.name && clean(c.name), message: cut(clean(c.message)), stackTrace: c.stackTrace && stack(c.stackTrace, 10) }));
      return { type: error.type, name: clean(error.name), message: cut(clean(error.message)), stackTrace: stack(error.stackTrace), ...(causes?.length ? { causes } : {}) };
    }
    case "STRING_ERROR":
      return { type: error.type, raw: cut(clean(error.raw)) };
    case "CUSTOM_ERROR": {
      const raw = clean(error.raw);
      return { type: error.type, raw: raw.length > MAX_MESSAGE ? JSON.stringify({ truncated: true, preview: raw.slice(0, MAX_MESSAGE) }) : raw };
    }
    case "INTERNAL_ERROR":
      return { type: error.type, code: String(error.code), ...(error.message ? { message: cut(clean(error.message)) } : {}), ...(error.stackTrace ? { stackTrace: stack(error.stackTrace) } : {}) };
    default:
      return { type: "INTERNAL_ERROR", code: "UNSPECIFIED_ERROR" };
  }
}
