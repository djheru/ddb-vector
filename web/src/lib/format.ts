const MINUTES_PER_HOUR = 60;

/** 0 -> "0 min", 45 -> "45 min", 60 -> "1 h", 95 -> "1 h 35 min". */
export const formatMinutes = (minutes: number): string => {
  const whole = Math.max(0, Math.round(minutes));
  if (whole < MINUTES_PER_HOUR) return `${whole} min`;
  const hours = Math.floor(whole / MINUTES_PER_HOUR);
  const rest = whole % MINUTES_PER_HOUR;
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
};

export interface Timed {
  prepTimeMinutes?: number;
  cookTimeMinutes?: number;
}

/** Prep plus cook time, or undefined when the recipe carries neither. */
export const totalMinutes = ({ prepTimeMinutes, cookTimeMinutes }: Timed): number | undefined =>
  prepTimeMinutes === undefined && cookTimeMinutes === undefined
    ? undefined
    : (prepTimeMinutes ?? 0) + (cookTimeMinutes ?? 0);

/**
 * "15 min prep, 45 min cook". A search result shows the two parts, because a
 * search filter limits each part by itself and not their sum.
 */
export const timeBreakdown = ({ prepTimeMinutes, cookTimeMinutes }: Timed): string | undefined => {
  const parts: string[] = [];
  if (prepTimeMinutes !== undefined) parts.push(`${formatMinutes(prepTimeMinutes)} prep`);
  if (cookTimeMinutes !== undefined) {
    parts.push(cookTimeMinutes === 0 ? "no cooking" : `${formatMinutes(cookTimeMinutes)} cook`);
  }
  return parts.length === 0 ? undefined : parts.join(", ");
};

const RATING_DECIMALS = 1;

export const formatRating = (average: number): string => average.toFixed(RATING_DECIMALS);

export const ratingCountLabel = (count: number): string =>
  count === 1 ? "1 rating" : `${count} ratings`;

const dateFormatter = new Intl.DateTimeFormat("en", { dateStyle: "medium" });

/** "Dec 16, 2026". Returns an empty string for a missing or malformed date. */
export const formatDate = (iso: string | undefined): string => {
  if (!iso) return "";
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : dateFormatter.format(date);
};

export const servingsLabel = (servings: number): string =>
  servings === 1 ? "1 serving" : `${servings} servings`;

/** Recipes that a curator added through the admin API have no owner. */
export const HOUSE_NAME = "Previa kitchen";

export const authorLabel = (ownerName: string | undefined): string => ownerName ?? HOUSE_NAME;
