import { Link } from "react-router";
import { cx } from "../lib/cx";

interface WordmarkProps {
  readonly tone?: "light" | "dark";
  readonly className?: string;
}

/** The lamp over the "i" is the brand mark: the one warm light in the room. */
export const Wordmark = ({ tone = "light", className }: WordmarkProps) => (
  <Link
    to="/"
    aria-label="Previa, home"
    className={cx(
      "inline-flex items-baseline font-display text-[2rem] leading-none tracking-tight",
      tone === "light" ? "text-rail-text" : "text-ink",
      className,
    )}
  >
    <span aria-hidden="true">Prev</span>
    <span aria-hidden="true" className="relative">
      ı
      <span className="absolute left-1/2 top-[0.02em] size-[0.2em] -translate-x-1/2 rounded-full bg-lamp" />
    </span>
    <span aria-hidden="true">a</span>
  </Link>
);
