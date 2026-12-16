/**
 * The state of the recipe page that the address holds: cook mode and the
 * ticked ingredients. The address is the only copy, so a reload keeps the
 * ticks, and a phone that puts the page to sleep does not lose them.
 */
export interface CookState {
  readonly cooking: boolean;
  /** The positions of the ticked ingredients in the recipe, counted from 0. */
  readonly have: ReadonlySet<number>;
}

const COOK_PARAM = "cook";
const HAVE_PARAM = "have";
const COOK_ON = "1";
/** A dot needs no escape in an address. A comma becomes `%2C`. */
const TICK_SEPARATOR = ".";
const TICK_PATTERN = /^\d+$/;

const ascending = (a: number, b: number): number => a - b;

/** A tick for a position that the recipe does not have is dropped: the recipe can change after the address was saved. */
export const readCookState = (params: URLSearchParams, ingredientCount: number): CookState => {
  const ticks = (params.get(HAVE_PARAM) ?? "")
    .split(TICK_SEPARATOR)
    .filter((part) => TICK_PATTERN.test(part))
    .map(Number)
    .filter((index) => index < ingredientCount)
    .sort(ascending);
  return { cooking: params.get(COOK_PARAM) === COOK_ON, have: new Set(ticks) };
};

/** Returns new parameters. The other parameters of the address stay. */
export const writeCookState = (params: URLSearchParams, state: CookState): URLSearchParams => {
  const next = new URLSearchParams(params);
  next.delete(COOK_PARAM);
  next.delete(HAVE_PARAM);
  if (state.cooking) next.set(COOK_PARAM, COOK_ON);
  if (state.have.size > 0) next.set(HAVE_PARAM, [...state.have].sort(ascending).join(TICK_SEPARATOR));
  return next;
};

export const toggleTick = (have: ReadonlySet<number>, index: number): ReadonlySet<number> => {
  const next = new Set(have);
  if (!next.delete(index)) next.add(index);
  return next;
};
