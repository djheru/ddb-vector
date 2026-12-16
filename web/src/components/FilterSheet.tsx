import { X } from "lucide-react";
import { useEffect, useId, useRef } from "react";
import type { ReactNode } from "react";
import { Button } from "./Button";

interface FilterSheetProps {
  readonly open: boolean;
  readonly onClose: () => void;
  /** The label of the bar's button: what the person gets when the sheet closes. */
  readonly closeLabel: string;
  readonly children: ReactNode;
}

/**
 * The filters of a narrow screen: a sheet from the bottom edge on a phone, a
 * panel on the right on a tablet. A filter applies at once behind the sheet,
 * so the bar at its foot names the result and closes the sheet.
 */
export const FilterSheet = ({ open, onClose, closeLabel, children }: FilterSheetProps) => {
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
      onClose={onClose}
      onClick={(event) => {
        // A click on the backdrop lands on the dialog element itself.
        if (event.target === ref.current) onClose();
      }}
      className="inset-x-0 top-auto bottom-0 m-0 max-h-[88dvh] w-full max-w-none rounded-t-panel bg-surface p-0 text-ink shadow-float sm:inset-y-0 sm:right-0 sm:left-auto sm:h-dvh sm:max-h-dvh sm:w-[24rem] sm:rounded-none"
    >
      {open && (
        <div className="flex max-h-[88dvh] flex-col sm:h-dvh sm:max-h-dvh">
          <div className="flex items-center justify-between gap-4 border-b border-line py-3 pr-3 pl-6">
            <h2 id={titleId} className="font-sans text-lg font-semibold tracking-normal text-ink">
              Filters
            </h2>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close filters"
              className="flex size-11 items-center justify-center rounded-full text-ink hover:bg-sunken"
            >
              <X className="size-6" aria-hidden="true" />
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-6 py-6">{children}</div>
          <div className="border-t border-line bg-surface px-6 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            <Button variant="primary" className="w-full" onClick={onClose}>
              {closeLabel}
            </Button>
          </div>
        </div>
      )}
    </dialog>
  );
};
