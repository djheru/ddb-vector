import { LoaderCircle } from "lucide-react";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { Link } from "react-router";
import type { LinkProps } from "react-router";
import { cx } from "../lib/cx";

export type ButtonVariant = "primary" | "lamp" | "outline" | "quiet" | "danger" | "outline-dark";
export type ButtonSize = "sm" | "md" | "lg";

const BASE =
  "inline-flex shrink-0 items-center justify-center gap-2 rounded-full font-semibold whitespace-nowrap transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-55";

const VARIANTS: Record<ButtonVariant, string> = {
  primary: "bg-rail text-rail-text hover:bg-rail-raised",
  lamp: "bg-lamp text-ink hover:bg-[#f7bb5c]",
  outline: "border border-line-strong bg-transparent text-ink hover:bg-sunken",
  quiet: "bg-transparent text-ink-soft hover:bg-sunken hover:text-ink",
  danger: "bg-chili text-white hover:bg-[#962818]",
  "outline-dark": "border border-rail-line bg-transparent text-rail-text hover:bg-rail-raised",
};

const SIZES: Record<ButtonSize, string> = {
  sm: "h-9 px-4 text-sm",
  md: "h-11 px-5 text-[0.95rem]",
  lg: "h-13 px-7 text-base",
};

export const buttonClass = (
  variant: ButtonVariant = "primary",
  size: ButtonSize = "md",
  className?: string,
): string => cx(BASE, VARIANTS[variant], SIZES[size], className);

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  readonly variant?: ButtonVariant;
  readonly size?: ButtonSize;
  /** Shows a spinner and blocks a second click while work is in progress. */
  readonly busy?: boolean;
  readonly children: ReactNode;
}

export const Button = ({
  variant,
  size,
  busy = false,
  className,
  children,
  disabled,
  type = "button",
  ...rest
}: ButtonProps) => (
  <button
    type={type}
    className={buttonClass(variant, size, className)}
    disabled={disabled === true || busy}
    aria-busy={busy || undefined}
    {...rest}
  >
    {busy && <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />}
    {children}
  </button>
);

interface ButtonLinkProps extends LinkProps {
  readonly variant?: ButtonVariant;
  readonly size?: ButtonSize;
}

export const ButtonLink = ({ variant, size, className, ...rest }: ButtonLinkProps) => (
  <Link className={buttonClass(variant, size, className)} {...rest} />
);
