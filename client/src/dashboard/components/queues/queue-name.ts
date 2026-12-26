// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/components/queues/queue-name.ts.
/**
 * `TaskQueue.name` as the engine and the watch checks store it. A task queue keeps its
 * `task/` prefix there, and the presenters strip it for display only.
 */
export function storedQueueName(queue: { type: string; name: string }): string {
  return queue.type === "task" ? `task/${queue.name.replace(/^(?:task\/)+/, "")}` : queue.name;
}
