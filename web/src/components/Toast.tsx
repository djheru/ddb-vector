import { CircleCheck } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";

const TOAST_VISIBLE_MS = 4500;

type Notify = (message: string) => void;

const ToastContext = createContext<Notify | null>(null);

/**
 * One short confirmation at a time, at the foot of the screen. Errors do not
 * use it: an error stays next to the thing that failed.
 */
export const ToastProvider = ({ children }: { readonly children: ReactNode }) => {
  const [message, setMessage] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);

  const notify = useCallback<Notify>((next) => {
    window.clearTimeout(timer.current);
    setMessage(next);
    timer.current = window.setTimeout(() => setMessage(null), TOAST_VISIBLE_MS);
  }, []);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const value = useMemo(() => notify, [notify]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        role="status"
        aria-live="polite"
        className="pointer-events-none fixed inset-x-0 bottom-6 z-50 flex justify-center px-4"
      >
        {message && (
          <p className="on-dark pointer-events-auto flex animate-rise items-center gap-2.5 rounded-full bg-rail px-5 py-3 text-sm font-medium text-rail-text shadow-float">
            <CircleCheck className="size-4 text-lamp" aria-hidden="true" />
            {message}
          </p>
        )}
      </div>
    </ToastContext.Provider>
  );
};

export const useToast = (): Notify => {
  const notify = useContext(ToastContext);
  if (!notify) throw new Error("useToast needs a ToastProvider above it");
  return notify;
};
