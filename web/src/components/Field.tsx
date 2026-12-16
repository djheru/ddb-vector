import { useId } from "react";
import type { InputHTMLAttributes, ReactNode, Ref, SelectHTMLAttributes, TextareaHTMLAttributes } from "react";
import { cx } from "../lib/cx";

export const CONTROL_CLASS =
  "w-full rounded-control border border-line-strong bg-surface px-3.5 text-ink placeholder:text-ink-faint/80 transition-colors duration-150 hover:border-ink-faint aria-[invalid=true]:border-chili disabled:opacity-60";

interface FieldShellProps {
  readonly label: string;
  readonly htmlFor: string;
  readonly hint?: string;
  readonly error?: string;
  readonly hintId: string;
  readonly errorId: string;
  readonly className?: string;
  readonly children: ReactNode;
}

/** Label above, control, then the hint or the error. The error replaces the hint. */
const FieldShell = ({
  label,
  htmlFor,
  hint,
  error,
  hintId,
  errorId,
  className,
  children,
}: FieldShellProps) => (
  <div className={cx("flex flex-col gap-1.5", className)}>
    <label htmlFor={htmlFor} className="text-sm font-semibold text-ink">
      {label}
    </label>
    {children}
    {error ? (
      <p id={errorId} className="text-sm text-chili">
        {error}
      </p>
    ) : (
      hint && (
        <p id={hintId} className="text-sm text-ink-faint">
          {hint}
        </p>
      )
    )}
  </div>
);

interface CommonFieldProps {
  readonly label: string;
  readonly hint?: string;
  readonly error?: string;
  /** Class for the wrapper. `className` goes to the control itself. */
  readonly wrapperClassName?: string;
}

const describedBy = (hint: string | undefined, error: string | undefined, hintId: string, errorId: string) =>
  error ? errorId : hint ? hintId : undefined;

type TextFieldProps = CommonFieldProps &
  InputHTMLAttributes<HTMLInputElement> & { readonly ref?: Ref<HTMLInputElement> };

export const TextField = ({ label, hint, error, wrapperClassName, className, id, ...rest }: TextFieldProps) => {
  const generated = useId();
  const fieldId = id ?? generated;
  const hintId = `${fieldId}-hint`;
  const errorId = `${fieldId}-error`;
  return (
    <FieldShell
      label={label}
      htmlFor={fieldId}
      hint={hint}
      error={error}
      hintId={hintId}
      errorId={errorId}
      className={wrapperClassName}
    >
      <input
        id={fieldId}
        className={cx(CONTROL_CLASS, "h-11", className)}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(hint, error, hintId, errorId)}
        {...rest}
      />
    </FieldShell>
  );
};

type TextAreaFieldProps = CommonFieldProps &
  TextareaHTMLAttributes<HTMLTextAreaElement> & { readonly ref?: Ref<HTMLTextAreaElement> };

export const TextAreaField = ({
  label,
  hint,
  error,
  wrapperClassName,
  className,
  id,
  ...rest
}: TextAreaFieldProps) => {
  const generated = useId();
  const fieldId = id ?? generated;
  const hintId = `${fieldId}-hint`;
  const errorId = `${fieldId}-error`;
  return (
    <FieldShell
      label={label}
      htmlFor={fieldId}
      hint={hint}
      error={error}
      hintId={hintId}
      errorId={errorId}
      className={wrapperClassName}
    >
      <textarea
        id={fieldId}
        className={cx(CONTROL_CLASS, "min-h-28 py-2.5 leading-relaxed", className)}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(hint, error, hintId, errorId)}
        {...rest}
      />
    </FieldShell>
  );
};

type SelectFieldProps = CommonFieldProps &
  SelectHTMLAttributes<HTMLSelectElement> & { readonly ref?: Ref<HTMLSelectElement> };

export const SelectField = ({
  label,
  hint,
  error,
  wrapperClassName,
  className,
  id,
  children,
  ...rest
}: SelectFieldProps) => {
  const generated = useId();
  const fieldId = id ?? generated;
  const hintId = `${fieldId}-hint`;
  const errorId = `${fieldId}-error`;
  return (
    <FieldShell
      label={label}
      htmlFor={fieldId}
      hint={hint}
      error={error}
      hintId={hintId}
      errorId={errorId}
      className={wrapperClassName}
    >
      <select
        id={fieldId}
        className={cx(CONTROL_CLASS, "h-11 pr-8", className)}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(hint, error, hintId, errorId)}
        {...rest}
      >
        {children}
      </select>
    </FieldShell>
  );
};
