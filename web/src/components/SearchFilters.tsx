import { useId, useState } from "react";
import { cuisineLabel, KNOWN_CUISINES } from "../lib/cuisines";
import { cx } from "../lib/cx";
import { formatMinutes } from "../lib/format";
import {
  activeFilterCount,
  CUISINE_FILTER_MAX_ITEMS,
  normalizeCuisines,
  TOP_K_CHOICES,
} from "../lib/searchParams";
import type { CuisineMode, SearchState } from "../lib/searchParams";
import { Button } from "./Button";
import { CONTROL_CLASS } from "./Field";

const PREP_CHOICES = [10, 15, 20, 30, 45, 60] as const;
const COOK_CHOICES = [15, 20, 30, 45, 60, 90, 120] as const;
const SERVINGS_CHOICES = [2, 4, 6, 8, 12] as const;
const ANY = "";

type ListedMode = Exclude<CuisineMode, "any">;

const MODE_LABELS: Record<ListedMode, string> = {
  include: "Only these",
  exclude: "Not these",
};

interface NumberSelectProps {
  readonly label: string;
  /** Label of the "no limit" choice. Leave it out when a value is always set. */
  readonly anyLabel?: string;
  readonly value: number | undefined;
  readonly choices: readonly number[];
  readonly format: (value: number) => string;
  readonly onChange: (value: number | undefined) => void;
}

/** A value from a shared link may not be one of the presets, so it is added. */
const NumberSelect = ({ label, anyLabel, value, choices, format, onChange }: NumberSelectProps) => {
  const id = useId();
  const options =
    value !== undefined && !choices.includes(value)
      ? [...choices, value].sort((a, b) => a - b)
      : choices;
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-semibold text-ink">
        {label}
      </label>
      <select
        id={id}
        value={value === undefined ? ANY : String(value)}
        onChange={(event) =>
          onChange(event.target.value === ANY ? undefined : Number(event.target.value))
        }
        className={cx(CONTROL_CLASS, "h-11 pr-8")}
      >
        {anyLabel !== undefined && <option value={ANY}>{anyLabel}</option>}
        {options.map((choice) => (
          <option key={choice} value={choice}>
            {format(choice)}
          </option>
        ))}
      </select>
    </div>
  );
};

interface SearchFiltersProps {
  readonly state: SearchState;
  readonly onChange: (next: SearchState) => void;
  readonly className?: string;
}

/**
 * Every filter the search API accepts: one of three cuisine filters, prep
 * time, cook time, servings, and the page size. Each change applies at once.
 */
export const SearchFilters = ({ state, onChange, className }: SearchFiltersProps) => {
  const modeName = useId();
  // With no cuisine selected the URL holds no mode, so the choice lives here.
  const [preferredMode, setPreferredMode] = useState<ListedMode>(
    state.cuisineMode === "exclude" ? "exclude" : "include",
  );
  const mode: ListedMode = state.cuisineMode === "any" ? preferredMode : state.cuisineMode;
  const selected = new Set(state.cuisines);
  // A shared link can name a cuisine that is not in the known list.
  const cuisines = [...new Set([...KNOWN_CUISINES, ...state.cuisines])].sort();
  const atLimit = selected.size >= CUISINE_FILTER_MAX_ITEMS;
  const count = activeFilterCount(state);

  const setCuisines = (next: readonly string[], nextMode: ListedMode): void => {
    const normalized = normalizeCuisines(next);
    onChange({
      ...state,
      cuisines: normalized,
      cuisineMode: normalized.length === 0 ? "any" : nextMode,
    });
  };

  const toggleCuisine = (cuisine: string): void => {
    const next = new Set(selected);
    if (next.has(cuisine)) next.delete(cuisine);
    else next.add(cuisine);
    setCuisines([...next], mode);
  };

  const setMode = (nextMode: ListedMode): void => {
    setPreferredMode(nextMode);
    setCuisines(state.cuisines, nextMode);
  };

  const omit = (key: "maxPrep" | "maxCook" | "minServings"): SearchState => {
    const { [key]: _removed, ...rest } = state;
    return rest;
  };

  const setNumber =
    (key: "maxPrep" | "maxCook" | "minServings") =>
    (value: number | undefined): void =>
      onChange(value === undefined ? omit(key) : { ...state, [key]: value });

  const clear = (): void =>
    onChange({ q: state.q, cuisineMode: "any", cuisines: [], topK: state.topK });

  return (
    <div className={cx("flex flex-col gap-7", className)}>
      <fieldset className="min-w-0">
        <legend className="text-sm font-semibold text-ink">Cuisine</legend>
        <div className="mt-2.5 flex rounded-full bg-sunken p-1" role="radiogroup" aria-label="Cuisine filter mode">
          {(Object.keys(MODE_LABELS) as ListedMode[]).map((option) => (
            <label
              key={option}
              className={cx(
                "flex-1 cursor-pointer rounded-full px-3 py-1.5 text-center text-sm font-medium transition-colors duration-150 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-leaf",
                mode === option ? "bg-surface text-ink shadow-rest" : "text-ink-soft hover:text-ink",
              )}
            >
              <input
                type="radio"
                name={modeName}
                value={option}
                checked={mode === option}
                onChange={() => setMode(option)}
                className="sr-only"
              />
              {MODE_LABELS[option]}
            </label>
          ))}
        </div>
        <ul className="mt-3 flex flex-wrap gap-2">
          {cuisines.map((cuisine) => {
            const checked = selected.has(cuisine);
            const blocked = !checked && atLimit;
            return (
              <li key={cuisine}>
                <label
                  className={cx(
                    "block cursor-pointer rounded-full border px-3 py-1.5 text-sm transition-colors duration-150 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-leaf",
                    checked && mode === "include" && "border-rail bg-rail text-rail-text",
                    checked && mode === "exclude" && "border-chili bg-chili-soft text-chili line-through",
                    !checked && "border-line-strong text-ink-soft hover:border-ink-faint hover:text-ink",
                    blocked && "cursor-not-allowed opacity-45",
                  )}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={blocked}
                    onChange={() => toggleCuisine(cuisine)}
                    className="sr-only"
                  />
                  {cuisineLabel(cuisine)}
                </label>
              </li>
            );
          })}
        </ul>
        <p className="mt-2.5 text-sm text-ink-faint">
          {atLimit
            ? `That is the limit of ${CUISINE_FILTER_MAX_ITEMS} cuisines.`
            : `Choose up to ${CUISINE_FILTER_MAX_ITEMS}.`}
        </p>
      </fieldset>

      {/* A long label can wrap. `items-end` keeps the selects of a row level. */}
      <div className="grid grid-cols-2 items-end gap-x-4 gap-y-5">
        <NumberSelect
          label="Max prep time"
          anyLabel="Any"
          value={state.maxPrep}
          choices={PREP_CHOICES}
          format={formatMinutes}
          onChange={setNumber("maxPrep")}
        />
        <NumberSelect
          label="Max cook time"
          anyLabel="Any"
          value={state.maxCook}
          choices={COOK_CHOICES}
          format={formatMinutes}
          onChange={setNumber("maxCook")}
        />
        <NumberSelect
          label="Serves at least"
          anyLabel="Any"
          value={state.minServings}
          choices={SERVINGS_CHOICES}
          format={String}
          onChange={setNumber("minServings")}
        />
        <NumberSelect
          label="Results per page"
          value={state.topK}
          choices={TOP_K_CHOICES}
          format={String}
          onChange={(value) => onChange({ ...state, topK: value ?? state.topK })}
        />
      </div>

      <Button variant="outline" size="sm" onClick={clear} disabled={count === 0} className="self-start">
        Clear filters
      </Button>
    </div>
  );
};
