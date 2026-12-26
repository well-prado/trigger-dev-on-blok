// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/routes/confirm-basic-details.tsx.
import { getFormProps, getInputProps, useForm } from "@conform-to/react";
import { ArrowRightIcon, EnvelopeIcon, UserIcon } from "@heroicons/react/20/solid";
import { HandRaisedIcon } from "@heroicons/react/24/solid";
import { RadioGroup } from "@radix-ui/react-radio-group";
import { motion } from "framer-motion";
import { forwardRef, useEffect, useRef, useState } from "react";
import { z } from "zod";
import { UserGroupIcon } from "~/assets/icons/UserGroupIcon";
import { BackgroundWrapper } from "~/components/BackgroundWrapper";
import { AppContainer, MainCenteredContainer } from "~/components/layout/AppLayout";
import { Button } from "~/components/primitives/Buttons";
import { Fieldset } from "~/components/primitives/Fieldset";
import { FormButtons } from "~/components/primitives/FormButtons";
import { FormError } from "~/components/primitives/FormError";
import { FormTitle } from "~/components/primitives/FormTitle";
import { Input } from "~/components/primitives/Input";
import { InputGroup } from "~/components/primitives/InputGroup";
import { Label } from "~/components/primitives/Label";
import { RadioGroupItem } from "~/components/primitives/RadioButton";
import { Select, SelectItem } from "~/components/primitives/Select";
import { useFeatures } from "~/hooks/useFeatures";
import { readPostHogFirstTouch } from "~/hooks/usePostHog";
import { useUser } from "~/hooks/useUser";
import { Form, useActionData, useNavigation } from "~/remix";
import { conformZodMessage, parseWithZod } from "~/utils/conform";
import { MAX_EMAIL_LENGTH, emailSchema } from "~/utils/emailValidation";
import { pageMeta } from "~/utils/pageTitle";

export const meta = pageMeta("Confirm your details");

const referralSourceOptions = [
  "Search engine",
  "YouTube",
  "Twitter/X",
  "LinkedIn",
  "Word of mouth",
  "AI assistant/LLM",
  "Blog/article",
  "Event",
  "Other",
] as const;

const roleOptions = [
  "Founder",
  "Staff/principal engineer",
  "Senior software engineer",
  "Software engineer",
  "AI/ML engineer",
  "Engineering manager",
  "Product engineer",
  "Non technical builder using AI tools",
  "Student/learner",
  "Other",
] as const;

function shuffleArray<T>(arr: T[]): T[] {
  const shuffled = [...arr];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled;
}

function createSchema(
  constraints: {
    isEmailUnique?: (email: string) => Promise<boolean>;
  } = {}
) {
  return z
    .object({
      name: z.string().min(3, "Your name must be at least 3 characters").max(50),
      email: emailSchema.pipe(
        z.string().superRefine((email, ctx) => {
          if (constraints.isEmailUnique === undefined) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: conformZodMessage.VALIDATION_UNDEFINED,
            });
          } else {
            return constraints.isEmailUnique(email).then((isUnique) => {
              if (isUnique) {
                return;
              }

              ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: "Email is already being used by a different account",
              });
            });
          }
        })
      ),
      confirmEmail: emailSchema,
      referralSource: z.string().optional(),
      referralSourceOther: z.string().optional(),
      role: z.string().optional(),
      roleOther: z.string().optional(),
      firstTouch: z.string().optional(),
      referralSourcePosition: z.coerce.number().optional(),
      rolePosition: z.coerce.number().optional(),
    })
    .refine((value) => value.email === value.confirmEmail, {
      message: "Emails must match",
      path: ["confirmEmail"],
    });
}

const HandIcon = forwardRef<HTMLDivElement, {}>(({}, ref) => {
  return (
    <div ref={ref}>
      <HandRaisedIcon className="h-7 w-7 text-amber-400" />
    </div>
  );
});
const MotionHand = motion(HandIcon);

function renderRole(value: string) {
  return value ? <span className="text-text-bright">{value}</span> : undefined;
}

export default function Page() {
  const user = useUser();
  const lastSubmission = useActionData();
  const [enteredEmail, setEnteredEmail] = useState<string>(user.email ?? "");
  const { isManagedCloud } = useFeatures();
  const navigation = useNavigation();
  const isSubmitting = navigation.state === "submitting" || navigation.state === "loading";
  const [selectedReferralSource, setSelectedReferralSource] = useState<string | undefined>();
  const [selectedRole, setSelectedRole] = useState<string>("");

  const [shuffledReferralSources, setShuffledReferralSources] = useState<string[]>([
    ...referralSourceOptions,
  ]);
  const [shuffledRoles, setShuffledRoles] = useState<string[]>([...roleOptions]);

  useEffect(() => {
    const nonOtherReferral = referralSourceOptions.filter((r) => r !== "Other");
    // oxlint-disable-next-line react/set-state-in-effect -- This effect intentionally synchronizes route state after an external or lifecycle change.
    setShuffledReferralSources([...shuffleArray(nonOtherReferral), "Other"]);

    const nonOtherRoles = roleOptions.filter((r) => r !== "Other");
    setShuffledRoles([...shuffleArray(nonOtherRoles), "Other"]);
  }, []);

  const [form, { name, email, confirmEmail }] = useForm({
    id: "confirm-basic-details",
    lastResult: lastSubmission as any,
    onValidate({ formData }) {
      return parseWithZod(formData, { schema: createSchema() });
    },
    shouldRevalidate: "onSubmit",
  });

  const shouldShowConfirm = user.email !== enteredEmail || user.email === "";
  const firstTouchInput = useRef<HTMLInputElement>(null);

  return (
    <AppContainer className="bg-background-deep">
      <BackgroundWrapper>
        <MainCenteredContainer
          variant="onboarding"
          className="max-w-116 rounded-lg border border-grid-bright bg-background-dimmed p-5 shadow-lg"
        >
          <Form
            method="post"
            {...getFormProps(form)}
            onSubmitCapture={() => {
              // Read at submit time: PostHog may not have loaded when the page rendered.
              if (firstTouchInput.current) {
                firstTouchInput.current.value = JSON.stringify(readPostHogFirstTouch());
              }
            }}
          >
            {isManagedCloud && <input ref={firstTouchInput} type="hidden" name="firstTouch" />}
            <FormTitle
              title="Welcome to trigger-on-blok"
              LeadingIcon={
                <MotionHand
                  style={{
                    originY: 0.75,
                  }}
                  initial={{
                    rotate: 0,
                  }}
                  animate={{
                    rotate: [0, -20, 0, 20, 0, -20, 0, 20, 0],
                  }}
                  transition={{
                    delay: 1,
                    duration: 1,
                    repeatDelay: 5,
                    repeat: Infinity,
                    ease: "linear",
                  }}
                />
              }
              description="We just need you to confirm a couple of details."
            />
            <Fieldset>
              <InputGroup>
                <Label htmlFor={name.id}>
                  Full name <span className="text-text-bright">*</span>
                </Label>
                <Input
                  {...getInputProps(name, { type: "text" })}
                  defaultValue={user.name ?? ""}
                  placeholder="Your full name"
                  icon={UserIcon}
                  autoFocus
                />
                <FormError id={name.errorId}>{name.errors}</FormError>
              </InputGroup>
              <InputGroup>
                <Label htmlFor={email.id}>
                  Email <span className="text-text-bright">*</span>
                </Label>
                <Input
                  {...getInputProps(email, { type: "email" })}
                  maxLength={MAX_EMAIL_LENGTH}
                  defaultValue={enteredEmail}
                  onChange={(e) => {
                    setEnteredEmail(e.target.value);
                  }}
                  placeholder="Your email address"
                  icon={EnvelopeIcon}
                  spellCheck={false}
                />
                <FormError id={email.errorId}>{email.errors}</FormError>
              </InputGroup>

              {shouldShowConfirm ? (
                <InputGroup>
                  <Label htmlFor={confirmEmail.id}>Confirm email</Label>
                  <Input
                    {...getInputProps(confirmEmail, { type: "email" })}
                    maxLength={MAX_EMAIL_LENGTH}
                    placeholder="Your email, again"
                    icon={EnvelopeIcon}
                    spellCheck={false}
                  />
                  <FormError id={confirmEmail.errorId}>{confirmEmail.errors}</FormError>
                </InputGroup>
              ) : (
                <input
                  {...getInputProps(confirmEmail, { type: "hidden", value: false })}
                  value={user.email}
                />
              )}

              {isManagedCloud && (
                <>
                  <div className="border-t border-grid-bright" />
                  <InputGroup>
                    <Label className="mb-0.5" id="referral-label">
                      How did you hear about us?
                    </Label>
                    <input
                      type="hidden"
                      name="referralSource"
                      value={selectedReferralSource ?? ""}
                    />
                    <input
                      type="hidden"
                      name="referralSourcePosition"
                      value={
                        selectedReferralSource
                          ? shuffledReferralSources.indexOf(selectedReferralSource) + 1
                          : ""
                      }
                    />
                    <RadioGroup
                      value={selectedReferralSource}
                      onValueChange={setSelectedReferralSource}
                      className="flex flex-wrap gap-2"
                      aria-labelledby="referral-label"
                    >
                      {shuffledReferralSources.map((option) => (
                        <RadioGroupItem
                          key={option}
                          id={`referral-${option}`}
                          label={option}
                          value={option}
                          variant="button/small"
                        />
                      ))}
                    </RadioGroup>
                    {selectedReferralSource === "Other" && (
                      <div className="mt-2">
                        <Input
                          name="referralSourceOther"
                          type="text"
                          placeholder="What was the source?"
                          spellCheck={false}
                        />
                      </div>
                    )}
                  </InputGroup>

                  <InputGroup className="mt-1">
                    <Label id="role-label">What role fits you best?</Label>
                    <input type="hidden" name="role" value={selectedRole} />
                    <input
                      type="hidden"
                      name="rolePosition"
                      value={selectedRole ? shuffledRoles.indexOf(selectedRole) + 1 : ""}
                    />
                    <Select<string, string>
                      value={selectedRole}
                      setValue={setSelectedRole}
                      placeholder="Select an option"
                      aria-labelledby="role-label"
                      variant="secondary/small"
                      dropdownIcon
                      icon={<UserGroupIcon className="mr-1 size-4.5 text-text-dimmed" />}
                      items={shuffledRoles}
                      className="h-8 min-w-0 border-0 bg-background-hover pl-2 text-sm text-text-dimmed ring-border-bright transition hover:bg-secondary hover:text-text-dimmed hover:ring-1"
                      text={renderRole}
                    >
                      {(items) =>
                        items.map((item) => (
                          <SelectItem key={item} value={item}>
                            <span className="text-text-bright">{item}</span>
                          </SelectItem>
                        ))
                      }
                    </Select>
                    {selectedRole === "Other" && (
                      <div>
                        <Input
                          name="roleOther"
                          type="text"
                          placeholder="What's your role?"
                          spellCheck={false}
                        />
                      </div>
                    )}
                  </InputGroup>
                </>
              )}

              <FormError id={form.errorId}>{form.errors}</FormError>
              <FormButtons
                confirmButton={
                  <Button
                    type="submit"
                    variant={"primary/small"}
                    TrailingIcon={ArrowRightIcon}
                    isLoading={isSubmitting}
                  >
                    Continue
                  </Button>
                }
              />
            </Fieldset>
          </Form>
        </MainCenteredContainer>
      </BackgroundWrapper>
    </AppContainer>
  );
}
