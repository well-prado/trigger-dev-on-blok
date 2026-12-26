// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/components/dashboard-agent/ChatWizardCard.tsx.
import { useEffect, useState, type ReactNode } from "react";
import { AlertChannelsDialog } from "~/components/alerts/AlertChannelsDialog";
import { expiryError } from "~/components/dashboard-agent/alert-creation/flow-state";
import { DateField } from "~/components/primitives/DateField";
import { FormError } from "~/components/primitives/FormError";
import type { RenderIcon } from "~/components/primitives/Icon";
import { Input } from "~/components/primitives/Input";
import { cn } from "~/utils/cn";

export type ChatWizardOption = {
  id: string;
  label: string;
  cardLabel?: string;
  icon?: RenderIcon;
  trailingIcon?: RenderIcon | null;
  expanded?: boolean;
  disabledReason?: string;
  description?: string;
  detail?: string;
  codeBlock?: ReactNode;
  truncate?: boolean;
  group?: string;
  below?: ChatWizardInput;
};

export function StepDescription({ step }: { step: ChatWizardStep }) {
  const [open, setOpen] = useState(false);
  const text = step.description ?? "";
  const label = step.descriptionAction?.label;
  const at = label ? text.indexOf(label) : -1;
  if (!label || at < 0) return text;
  return (
    <>
      {text.slice(0, at)}
      <button
        type="button"
        className="text-text-link underline decoration-text-link/40 underline-offset-2 hover:decoration-text-link"
        onClick={() => setOpen(true)}
      >
        {label}
      </button>
      {text.slice(at + label.length)}
      {open ? <AlertChannelsDialog open onClose={() => setOpen(false)} /> : null}
    </>
  );
}

export type ChatWizardInput = {
  id: string;
  label?: string;
  placeholder?: string;
  ariaLabel: string;
  numeric?: boolean;
  type?: "date";
  unit?: string;
  rule?: { min?: number; max?: number; allowZero?: boolean };
  parse: (text: string) => string | undefined;
  onSubmit: (value: string) => void;
  onClear?: () => void;
  current?: string;
  live?: boolean;
  check?: boolean;
};

export type ChatWizardStep = {
  id: string;
  question: string;
  context?: string;
  description?: string;
  descriptionAction?: { label: string };
  content?: ReactNode;
  options: ChatWizardOption[];
  allowSkip?: boolean;
  multiSelect?: boolean;
  selected?: string[];
  custom?: ChatWizardInput & { open?: boolean };
  customOption?: string;
  onReveal?: () => void;
  selectedDescription?: string;
  lead?: string;
  confirmDisabled?: boolean;
  confirmLabel?: string;
  entity?: ChatWizardEntity;
  entityOption?: string;
  fields?: ChatWizardInput[];
  error?: string;
  hint?: string;
  placeholder?: string;
  selectDisabled?: boolean;
};

type ChatWizardEntity = {
  id: string;
  ariaLabel: string;
  placeholder: string;
  options: ChatWizardOption[];
  selected?: string;
  onSelect: (id: string) => void;
  onPick?: () => void;
  onSearch?: (text: string) => void;
  custom?: ChatWizardInput;
};
const INPUT_RESET =
  "border-0 outline-0 focus:shadow-none focus:ring-0 focus-visible:ring-0 focus-visible:outline-none";

function parseInput(input: ChatWizardInput, text: string): string | undefined {
  const value = input.parse(text);
  if (value === undefined || !input.numeric || input.rule?.min !== 0 || input.rule.allowZero)
    return value;
  return Number(value) > 0 ? value : undefined;
}

function inputError(input: ChatWizardInput, text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return "Enter a value";
  if (!input.numeric) return "Enter a valid value";
  const n = Number(trimmed);
  if (!Number.isFinite(n)) return "Enter a number";
  const { min, max, allowZero } = input.rule ?? {};
  if (min === 0 && !allowZero && n <= 0) return "Must be greater than 0";
  if (min !== undefined && max !== undefined) return `Must be between ${min} and ${max}`;
  if (min !== undefined) return `Must be at least ${min}`;
  if (max !== undefined) return `Must be at most ${max}`;
  return "Enter a number";
}

function dateError(date: Date | undefined, value: string | undefined): string | undefined {
  if (!date || value !== undefined) return undefined;
  return Number.isNaN(date.getTime()) ? "Enter a valid date" : expiryError(date);
}

type InputRowProps = {
  input: ChatWizardInput;
  autoFocus?: boolean;
  onValidity: (valid: boolean) => void;
  className?: string;
  stacked?: boolean;
  fieldClassName?: string;
};

export function InputRow(props: InputRowProps) {
  return props.input.type === "date" ? <DateRow {...props} /> : <TextRow {...props} />;
}

function DateRow({ input, className, onValidity, fieldClassName }: InputRowProps) {
  const [now] = useState(() => new Date());
  const [initial] = useState(() => (input.current ? new Date(input.current) : undefined));
  const [date, setDate] = useState(initial);
  const [error, setError] = useState<string>();
  const commit = (next: Date | undefined, final = true) => {
    if (!next) return;
    const value = expiryError(next) ? undefined : input.parse(next.toISOString());
    setError(dateError(next, value));
    if (value !== undefined) input.onSubmit(value);
    else if (final && input.current !== undefined) input.onClear?.();
  };

  useEffect(() => {
    onValidity(!error);
  }, [error]); // eslint-disable-line react-hooks/exhaustive-deps -- report on change only
  useEffect(() => () => onValidity(true), []); // eslint-disable-line react-hooks/exhaustive-deps -- clear once on unmount

  return (
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- catches Enter and blur from the date segments inside
    <li
      className={cn("flex flex-col gap-1 px-3 py-2", className)}
      onKeyDownCapture={(e) => {
        if (e.key !== "Enter") return;
        e.preventDefault();
        commit(date);
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) commit(date);
      }}
    >
      <DateField
        label={input.ariaLabel}
        defaultValue={initial}
        minValue={now}
        granularity="minute"
        variant="small"
        fieldClassName={cn("min-w-0", fieldClassName)}
        invalid={Boolean(error)}
        dayFirst
        hourCycle={24}
        onValueChange={(next) => {
          setDate(next);
          commit(next, false);
        }}
      />
      <FormError>{error}</FormError>
    </li>
  );
}

function TextRow({
  input,
  autoFocus,
  onValidity,
  className,
  stacked,
  fieldClassName,
}: InputRowProps) {
  const [text, setText] = useState(input.current ?? "");
  const [touched, setTouched] = useState(false);
  const value = parseInput(input, text);
  const invalid = text.trim() !== "" && value === undefined;
  const error = (touched || invalid) && value === undefined ? inputError(input, text) : undefined;

  useEffect(() => {
    onValidity(!invalid);
  }, [invalid]); // eslint-disable-line react-hooks/exhaustive-deps -- report on change only
  useEffect(() => () => onValidity(true), []); // eslint-disable-line react-hooks/exhaustive-deps -- clear once on unmount

  return (
    <li className={cn("flex flex-col gap-1 px-3 py-2", className)}>
      <div className={stacked ? "flex flex-col gap-1" : "flex items-center gap-2"}>
        {input.label ? (
          <span className="shrink-0 text-xs text-text-dimmed">{input.label}</span>
        ) : null}
        <Input
          variant="small"
          containerClassName={cn("min-w-0 flex-1", error && "border-error", fieldClassName)}
          className={cn("tabular-nums", INPUT_RESET)}
          type={input.numeric ? "number" : "text"}
          inputMode={input.numeric ? "decimal" : undefined}
          value={text}
          placeholder={input.placeholder}
          aria-label={input.ariaLabel}
          aria-invalid={Boolean(error)}
          autoFocus={autoFocus}
          onChange={(e) => {
            setText(e.target.value);
            if (!e.target.value.trim()) setTouched(false);
            const parsed = parseInput(input, e.target.value);
            if (input.live && !e.target.value.trim() && input.current !== undefined) {
              input.onClear?.();
            }
            if (!input.live) return;
            if (parsed !== undefined) input.onSubmit(parsed);
          }}
          onBlur={() => {
            if (value === undefined && input.current !== undefined) input.onClear?.();
            if (value !== undefined && !input.live && value !== input.current)
              input.onSubmit(value);
          }}
          onKeyDown={(e) => {
            if (input.numeric && /^[a-z]$/i.test(e.key) && !e.metaKey && !e.ctrlKey) {
              e.preventDefault();
              return;
            }
            if (e.key !== "Enter") return;
            e.preventDefault();
            setTouched(true);
            if (value !== undefined && !input.live) input.onSubmit(value);
          }}
        />
      </div>
      <FormError>{error}</FormError>
    </li>
  );
}
