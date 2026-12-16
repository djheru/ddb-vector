import { ArrowRight, ChevronDown } from "lucide-react";
import { useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import { useCuisineCounts } from "../api/queries";
import { EXAMPLE_CRAVINGS } from "../lib/cravings";
import { cuisineLabel, KNOWN_CUISINES } from "../lib/cuisines";
import { formatMinutes } from "../lib/format";
import { QUERY_MAX_LENGTH, searchHref } from "../lib/searchParams";

const COOK_TIME_CHOICES = [15, 30, 45, 60, 90] as const;
const ANY = "";

const INLINE_SELECT =
  "field-sizing-content max-w-full cursor-pointer appearance-none rounded-none border-0 border-b-2 border-rail-text/40 bg-transparent py-0.5 pr-7 font-display text-rail-text hover:border-lamp pointer-coarse:min-h-11 [&>option]:font-sans [&>option]:text-ink";

interface InlineSelectProps {
  readonly id: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly children: ReactNode;
}

/** A select set in the sentence. The chevron says that it opens: an underline alone reads as a link. */
const InlineSelect = ({ id, value, onChange, children }: InlineSelectProps) => (
  <span className="relative inline-flex max-w-full items-center">
    <select
      id={id}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      className={INLINE_SELECT}
    >
      {children}
    </select>
    <ChevronDown
      className="pointer-events-none absolute right-0.5 size-5 text-rail-text/85"
      aria-hidden="true"
    />
  </span>
);

/**
 * The home page hero. The headline is the form: the sentence "Tonight I'm
 * craving ... from ... cooked in ..." is filled in and sent as a semantic
 * search with the cuisine and cook-time filters.
 */
export const CravingSearch = () => {
  const navigate = useNavigate();
  const [craving, setCraving] = useState("");
  const [cuisine, setCuisine] = useState(ANY);
  const [maxCook, setMaxCook] = useState(ANY);
  const [needsWords, setNeedsWords] = useState(false);
  // The kitchens of the catalog. The usual list stands in until they load, and when they do not.
  const counts = useCuisineCounts();
  const offered: readonly string[] = counts.isSuccess
    ? counts.data.map((entry) => entry.cuisine)
    : KNOWN_CUISINES;
  const kitchens = cuisine === ANY || offered.includes(cuisine) ? offered : [...offered, cuisine].sort();

  const onSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const q = craving.trim();
    if (q === "") {
      setNeedsWords(true);
      return;
    }
    navigate(
      searchHref({
        q,
        ...(cuisine !== ANY && { cuisineMode: "include" as const, cuisines: [cuisine] }),
        ...(maxCook !== ANY && { maxCook: Number(maxCook) }),
      }),
    );
  };

  return (
    <section
      aria-label="Search by craving"
      className="on-dark relative isolate overflow-hidden rounded-panel bg-rail text-rail-text"
    >
      <img
        src="/images/hero-table.jpg"
        alt=""
        fetchPriority="high"
        className="absolute inset-0 -z-20 size-full object-cover object-[78%_50%]"
      />
      {/* The photo is dark on its left side. The wash makes that side even for type. */}
      <span
        aria-hidden="true"
        className="absolute inset-0 -z-10 bg-linear-to-r from-[#0a1813]/95 via-[#0a1813]/72 to-[#0a1813]/5 max-sm:from-[#0a1813]/94 max-sm:via-[#0a1813]/86 max-sm:to-[#0a1813]/70"
      />

      <div className="max-w-[46rem] px-6 pb-10 pt-12 sm:px-10 sm:pb-12 sm:pt-16 lg:px-14 lg:pb-14 lg:pt-20">
        <form onSubmit={onSubmit} noValidate className="animate-rise">
          <h1 className="text-[2.75rem] leading-[1.04] sm:text-title lg:text-display">
            <label htmlFor="craving">Tonight I’m craving</label>
          </h1>

          <div className="mt-3 flex items-end gap-3 border-b-2 border-rail-text/40 pb-2 transition-colors duration-200 focus-within:border-lamp sm:mt-4">
            <input
              id="craving"
              name="q"
              type="text"
              inputMode="search"
              enterKeyHint="search"
              autoComplete="off"
              maxLength={QUERY_MAX_LENGTH}
              value={craving}
              onChange={(event) => {
                setCraving(event.target.value);
                setNeedsWords(false);
              }}
              placeholder="a smoky stew"
              aria-describedby={needsWords ? "craving-error" : "craving-hint"}
              aria-invalid={needsWords || undefined}
              className="min-w-0 flex-1 bg-transparent font-display text-[1.75rem] leading-tight text-lamp outline-none placeholder:text-rail-text/45 sm:text-[2.25rem] lg:text-[2.75rem]"
            />
            <button
              type="submit"
              aria-label="Find recipes"
              className="mb-1 flex size-12 shrink-0 items-center justify-center rounded-full bg-lamp text-ink transition-colors duration-150 hover:bg-[#f7bb5c] sm:size-14"
            >
              <ArrowRight className="size-6" aria-hidden="true" />
            </button>
          </div>

          <p className="mt-4 flex flex-wrap items-baseline gap-x-2.5 gap-y-2 text-xl text-rail-text/85 sm:text-2xl">
            <label htmlFor="craving-cuisine" className="font-display">
              from
            </label>
            <InlineSelect id="craving-cuisine" value={cuisine} onChange={setCuisine}>
              <option value={ANY}>any kitchen</option>
              {kitchens.map((known) => (
                <option key={known} value={known}>
                  the {cuisineLabel(known)} kitchen
                </option>
              ))}
            </InlineSelect>
            <label htmlFor="craving-time" className="font-display">
              cooked in
            </label>
            <InlineSelect id="craving-time" value={maxCook} onChange={setMaxCook}>
              <option value={ANY}>any amount of time</option>
              {COOK_TIME_CHOICES.map((minutes) => (
                <option key={minutes} value={minutes}>
                  {formatMinutes(minutes)} or less
                </option>
              ))}
            </InlineSelect>
          </p>

          {needsWords ? (
            <p id="craving-error" role="alert" className="mt-4 text-base text-lamp">
              Describe the dish in a few words first. A taste, an ingredient, or a mood all work.
            </p>
          ) : (
            <p id="craving-hint" className="mt-4 max-w-[52ch] text-base text-rail-text/75">
              Use your own words. The search reads meaning, so “cold-weather food” finds stews that
              never use those words.
            </p>
          )}
        </form>

        <div className="mt-9 sm:mt-11">
          <h2 className="font-sans text-sm font-semibold tracking-normal text-rail-text/70">
            Or start with one of these
          </h2>
          <ul className="mt-3 flex flex-wrap gap-2.5">
            {EXAMPLE_CRAVINGS.map((example) => (
              <li key={example}>
                <Link
                  to={searchHref({ q: example })}
                  className="glass flex min-h-10 items-center rounded-full px-4 text-[0.95rem] text-rail-text transition-colors duration-150 hover:border-lamp hover:text-lamp pointer-coarse:min-h-11"
                >
                  {example}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
};
