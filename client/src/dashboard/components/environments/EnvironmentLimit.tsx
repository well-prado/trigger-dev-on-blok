import { Form, useNavigation } from "~/remix";
import { useState } from "react";
import { Button } from "~/components/primitives/Buttons";
import { Input } from "~/components/primitives/Input";

/** How many runs an environment executes at once, for who may change it. */
export function EnvironmentLimit({ environment, canManage }: { environment: { id: string; maximumConcurrencyLimit: number }; canManage: boolean }) {
  const limit = environment.maximumConcurrencyLimit;
  const [amount, setAmount] = useState(String(limit));
  const isSaving = useNavigation().state !== "idle";
  if (!canManage) return limit;
  return (
    <Form method="post" className="flex items-center justify-end gap-2">
      <input type="hidden" name="environmentId" value={environment.id} />
      {amount !== String(limit) && (
        <Button variant="primary/small" type="submit" disabled={isSaving || amount === ""}>
          Save
        </Button>
      )}
      <Input name="amount" type="number" variant="outline/small" className="text-right" containerClassName="w-20" fullWidth={false} aria-label="Concurrency limit" value={amount} onChange={(e) => setAmount(e.target.value)} min={0} max={100_000} step={1} />
    </Form>
  );
}
