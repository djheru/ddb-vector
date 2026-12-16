import { useEffect, useId, useRef } from "react";
import type { ReactNode } from "react";
import { Button } from "./Button";

interface ConfirmDialogProps {
  readonly open: boolean;
  readonly title: string;
  readonly body: ReactNode;
  /** Names the action exactly, for example "Delete recipe". */
  readonly confirmLabel: string;
  readonly busy?: boolean;
  readonly error?: string;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}

/** A native modal dialog: the browser traps focus and Esc closes it. */
export const ConfirmDialog = ({
  open,
  title,
  body,
  confirmLabel,
  busy = false,
  error,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) => {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onCancel();
      }}
      className="w-[min(92vw,28rem)] rounded-panel bg-surface p-0 text-ink shadow-float"
    >
      <div className="flex flex-col gap-4 p-7">
        <h2 id={titleId} className="text-subheading">
          {title}
        </h2>
        <div className="text-ink-soft">{body}</div>
        {error && (
          <p role="alert" className="text-sm text-chili">
            {error}
          </p>
        )}
        <div className="mt-2 flex flex-wrap justify-end gap-3">
          <Button variant="outline" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
          <Button variant="danger" onClick={onConfirm} busy={busy}>
            {confirmLabel}
          </Button>
        </div>
      </div>
    </dialog>
  );
};
