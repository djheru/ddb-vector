import { CircleAlert, LoaderCircle } from "lucide-react";
import type { ReactNode } from "react";
import { cx } from "../lib/cx";
import { Button } from "./Button";

export const PageSpinner = ({ label }: { readonly label: string }) => (
  <div role="status" className="flex min-h-[40vh] items-center justify-center gap-3 text-ink-soft">
    <LoaderCircle className="size-5 animate-spin" aria-hidden="true" />
    <span>{label}</span>
  </div>
);

/**
 * A state that is the whole page is its main heading (level 1). A state inside
 * a page that has its own main heading is level 2.
 */
type StateHeadingLevel = 1 | 2;
const STATE_HEADING = { 1: "h1", 2: "h2" } as const satisfies Record<StateHeadingLevel, "h1" | "h2">;

interface ErrorPanelProps {
  readonly title: string;
  readonly message: string;
  readonly onRetry?: () => void;
  readonly action?: ReactNode;
  readonly headingLevel?: StateHeadingLevel;
  readonly className?: string;
}

/** Says what went wrong and offers the next step. */
export const ErrorPanel = ({ title, message, onRetry, action, headingLevel = 2, className }: ErrorPanelProps) => {
  const Heading = STATE_HEADING[headingLevel];
  return (
    <div
      role="alert"
      className={cx(
        "flex flex-col items-start gap-3 rounded-panel border border-chili/25 bg-chili-soft/60 p-6 sm:flex-row sm:items-center sm:gap-5",
        className,
      )}
    >
      <CircleAlert className="size-6 shrink-0 text-chili" aria-hidden="true" />
      <div className="flex-1">
        <Heading className="font-sans text-base font-semibold tracking-normal text-ink">{title}</Heading>
        <p className="text-ink-soft">{message}</p>
      </div>
      {onRetry && (
        <Button variant="outline" size="sm" onClick={onRetry}>
          Try again
        </Button>
      )}
      {action}
    </div>
  );
};

interface EmptyStateProps {
  readonly title: string;
  readonly body: string;
  readonly action?: ReactNode;
  readonly headingLevel?: StateHeadingLevel;
  readonly className?: string;
}

/** An empty view is an invitation to act, not a dead end. */
export const EmptyState = ({ title, body, action, headingLevel = 2, className }: EmptyStateProps) => {
  const Heading = STATE_HEADING[headingLevel];
  return (
    <div
      className={cx(
        "flex flex-col items-start gap-4 rounded-panel border border-dashed border-line-strong px-6 py-10 sm:px-10",
        className,
      )}
    >
      <Heading className="text-subheading text-ink">{title}</Heading>
      <p className="max-w-[52ch] text-ink-soft">{body}</p>
      {action}
    </div>
  );
};

export const InlineError = ({ children }: { readonly children: ReactNode }) => (
  <p role="alert" className="flex items-start gap-2 text-sm text-chili">
    <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
    <span>{children}</span>
  </p>
);

const Bone = ({ className }: { readonly className?: string }) => (
  <div className={cx("animate-pulse-soft rounded-md bg-sunken", className)} />
);

export const TileSkeleton = () => (
  <div aria-hidden="true">
    <Bone className="aspect-[4/5] rounded-photo" />
    <Bone className="mt-3 h-4 w-2/3" />
  </div>
);

export const TileGridSkeleton = ({ count, className }: { readonly count: number; readonly className?: string }) => (
  <div role="status" aria-label="Loading recipes" className={className}>
    {Array.from({ length: count }, (_, index) => (
      <TileSkeleton key={index} />
    ))}
  </div>
);

export const RowSkeleton = () => (
  <div aria-hidden="true" className="flex gap-4 py-5 sm:gap-6">
    <Bone className="size-24 shrink-0 rounded-photo sm:size-36" />
    <div className="flex flex-1 flex-col gap-3 py-1">
      <Bone className="h-6 w-1/2" />
      <Bone className="h-4 w-full" />
      <Bone className="h-4 w-4/5" />
    </div>
  </div>
);

export const TextSkeleton = ({ lines, className }: { readonly lines: number; readonly className?: string }) => (
  <div aria-hidden="true" className={cx("flex flex-col gap-3", className)}>
    {Array.from({ length: lines }, (_, index) => (
      <Bone key={index} className={cx("h-4", index === lines - 1 ? "w-3/5" : "w-full")} />
    ))}
  </div>
);
