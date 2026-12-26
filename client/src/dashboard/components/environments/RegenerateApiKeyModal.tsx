// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/components/environments/RegenerateApiKeyModal.tsx.
import { ArrowPathIcon, ExclamationTriangleIcon } from "@heroicons/react/20/solid";
import { useState } from "react";
import { InlineCode } from "~/components/code/InlineCode";
import { Button } from "~/components/primitives/Buttons";
import { Dialog, DialogContent, DialogHeader, DialogTrigger } from "~/components/primitives/Dialog";
import { Fieldset } from "~/components/primitives/Fieldset";
import { FormButtons } from "~/components/primitives/FormButtons";
import { Hint } from "~/components/primitives/Hint";
import { Input } from "~/components/primitives/Input";
import { InputGroup } from "~/components/primitives/InputGroup";
import { Paragraph } from "~/components/primitives/Paragraph";
import { RadioGroup, RadioGroupItem } from "~/components/primitives/RadioButton";
import { useFetcher } from "~/remix";
import { generateTwoRandomWords } from "~/utils/randomWords";

type ModalProps = {
  id: string;
  title: string;
  hasVercelIntegration: boolean;
  isDevelopment: boolean;
  appearance?: "menu" | "button";
};

type ModalContentProps = ModalProps & {
  randomWord: string;
  closeModal: () => void;
};

export function RegenerateApiKeyModal({
  id,
  title,
  hasVercelIntegration,
  isDevelopment,
  appearance = "button",
}: ModalProps) {
  const randomWord = generateTwoRandomWords();
  const [open, setOpen] = useState(false);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          {...(appearance === "menu"
            ? {
                variant: "small-menu-item" as const,
                fullWidth: true,
                textAlignLeft: true,
                className: "w-full px-1.5 py-[0.9rem]",
              }
            : { variant: "secondary/medium" })}
          LeadingIcon={ArrowPathIcon}
        >
          Regenerate…
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>{`Regenerate ${title} environment key`}</DialogHeader>
        <RegenerateApiKeyModalContent
          id={id}
          title={title}
          hasVercelIntegration={hasVercelIntegration}
          isDevelopment={isDevelopment}
          randomWord={randomWord}
          closeModal={() => setOpen(false)}
        />
      </DialogContent>
    </Dialog>
  );
}

const RegenerateApiKeyModalContent = ({
  id,
  randomWord,
  title,
  hasVercelIntegration,
  isDevelopment,
  closeModal,
}: ModalContentProps) => {
  const [confirmationText, setConfirmationText] = useState("");
  const fetcher = useFetcher();
  const isSubmitting = fetcher.state === "submitting";

  // form submission completed
  if (fetcher.state === "loading") {
    closeModal();
  }

  return (
    <div className="flex flex-col items-center gap-y-4 pt-4">
      <Paragraph variant="small" className="w-full">
        {`A new root key will be issued for the ${title} environment, but you won't be able to view or copy it from the dashboard. Move apps that use the old key to an API key before it expires.`}
      </Paragraph>
      <fetcher.Form
        method="post"
        action={`/resources/environments/${id}/regenerate-api-key`}
        className="mt-2 w-full"
      >
        <Fieldset className="w-full">
          <InputGroup className="max-w-full">
            <RadioGroup name="previousKey" defaultValue="grace" className="flex flex-col gap-2">
              <RadioGroupItem
                id="previousKey-grace"
                value="grace"
                variant="description"
                label="Keep the previous key working for 24 hours"
                description="Anything still using the previous key keeps working for 24 hours."
              />
              <RadioGroupItem
                id="previousKey-revoke"
                value="revoke"
                variant="description"
                label="Revoke the previous key immediately"
                description="Choose this if your apps have switched to new keys or the old key may have leaked. It stops working now, along with any older key still in its 24-hour window."
              />
            </RadioGroup>
          </InputGroup>
          <InputGroup className="max-w-full">
            <Input
              type="text"
              placeholder="Confirmation text"
              icon={ExclamationTriangleIcon}
              fullWidth
              value={confirmationText}
              onChange={(e) => setConfirmationText(e.target.value)}
            />
            <Hint>
              Type{" "}
              <InlineCode variant="extra-small" className="select-all">
                {randomWord}
              </InlineCode>{" "}
              to confirm.
            </Hint>
          </InputGroup>
          {hasVercelIntegration && !isDevelopment && (
            <Paragraph variant="small">
              If Vercel uses this root key, set <InlineCode>TRIGGER_SECRET_KEY</InlineCode> to a
              scoped API key in Vercel and redeploy before the old key expires. trigger-on-blok no
              longer updates it automatically.
            </Paragraph>
          )}
          <FormButtons
            confirmButton={
              <Button
                type="submit"
                variant="primary/medium"
                isLoading={isSubmitting}
                disabled={confirmationText !== randomWord || isSubmitting}
              >
                {isSubmitting ? "Regenerating…" : "Regenerate key"}
              </Button>
            }
            cancelButton={
              <Button variant="secondary/medium" type="button" onClick={closeModal}>
                Cancel
              </Button>
            }
          />
        </Fieldset>
      </fetcher.Form>
    </div>
  );
};
