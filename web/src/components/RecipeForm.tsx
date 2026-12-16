import { zodResolver } from "@hookform/resolvers/zod";
import { Plus, X } from "lucide-react";
import { useId, useState } from "react";
import type { KeyboardEvent, ReactNode } from "react";
import { useFieldArray, useForm } from "react-hook-form";
import type { RecipeInput } from "../api/types";
import { cuisineLabel, KNOWN_CUISINES } from "../lib/cuisines";
import { cx } from "../lib/cx";
import type { ImagePreparer } from "../lib/image";
import {
  DIETARY_SUGGESTIONS,
  dietaryTagSchema,
  formToRecipeInput,
  RECIPE_LIMITS,
  recipeFormSchema,
} from "../lib/recipeForm";
import type { RecipeFormValues } from "../lib/recipeForm";
import { Button, ButtonLink } from "./Button";
import { InlineError } from "./Feedback";
import { CONTROL_CLASS, TextAreaField, TextField } from "./Field";
import { ImageField } from "./ImageField";

interface RecipeFormProps {
  readonly initial: RecipeFormValues;
  readonly storedImageUrl?: string;
  /** Names the action exactly: "Publish recipe" or "Save changes". */
  readonly submitLabel: string;
  readonly busy: boolean;
  readonly submitError?: string;
  readonly cancelHref: string;
  readonly onSubmit: (input: RecipeInput) => void;
  readonly prepareImage?: ImagePreparer;
}

interface SectionProps {
  readonly title: string;
  readonly note?: string;
  readonly children: ReactNode;
}

const Section = ({ title, note, children }: SectionProps) => {
  const headingId = useId();
  return (
    <section
      aria-labelledby={headingId}
      className="grid gap-x-10 gap-y-4 border-t border-line py-9 lg:grid-cols-[14rem_minmax(0,1fr)]"
    >
      <div>
        <h2 id={headingId} className="text-subheading">
          {title}
        </h2>
        {note && <p className="mt-1.5 text-sm text-ink-faint">{note}</p>}
      </div>
      <div className="flex min-w-0 flex-col gap-5">{children}</div>
    </section>
  );
};

const ROW_INPUT = cx(CONTROL_CLASS, "h-11");

export const RecipeForm = ({
  initial,
  storedImageUrl,
  submitLabel,
  busy,
  submitError,
  cancelHref,
  onSubmit,
  prepareImage,
}: RecipeFormProps) => {
  const {
    register,
    control,
    handleSubmit,
    watch,
    setValue,
    formState: { errors, submitCount },
  } = useForm<RecipeFormValues>({
    resolver: zodResolver(recipeFormSchema),
    defaultValues: initial,
    mode: "onTouched",
  });
  const ingredients = useFieldArray({ control, name: "ingredients" });
  const steps = useFieldArray({ control, name: "steps" });
  const [uploading, setUploading] = useState(false);
  const [tagDraft, setTagDraft] = useState("");
  const [tagError, setTagError] = useState<string | null>(null);
  const cuisineListId = useId();
  const tagInputId = useId();

  const dietary = watch("dietary");
  const imageKey = watch("imageKey");
  const hasErrors = Object.keys(errors).length > 0;

  const setDietary = (next: string[]): void =>
    setValue("dietary", next, { shouldDirty: true, shouldValidate: true });

  const toggleTag = (tag: string): void =>
    setDietary(dietary.includes(tag) ? dietary.filter((item) => item !== tag) : [...dietary, tag]);

  const addTag = (): void => {
    const tag = tagDraft.trim().toLowerCase();
    if (tag === "") return;
    const parsed = dietaryTagSchema.safeParse(tag);
    if (!parsed.success) {
      setTagError(parsed.error.issues[0]?.message ?? "This tag is not valid.");
      return;
    }
    if (dietary.length >= RECIPE_LIMITS.dietaryItems.max) {
      setTagError(`Use at most ${RECIPE_LIMITS.dietaryItems.max} tags.`);
      return;
    }
    if (!dietary.includes(tag)) setDietary([...dietary, tag]);
    setTagDraft("");
    setTagError(null);
  };

  const onTagKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key !== "Enter") return;
    // Enter in this field adds the tag. It must not send the whole form.
    event.preventDefault();
    addTag();
  };

  const customTags = dietary.filter(
    (tag) => !(DIETARY_SUGGESTIONS as readonly string[]).includes(tag),
  );

  return (
    <form
      noValidate
      onSubmit={(event) => void handleSubmit((values) => onSubmit(formToRecipeInput(values)))(event)}
    >
      <Section title="The dish" note="The name and description are what the search reads.">
        <TextField
          label="Name"
          autoComplete="off"
          maxLength={RECIPE_LIMITS.name.max}
          error={errors.name?.message}
          {...register("name")}
        />
        <TextField
          label="Cuisine"
          list={cuisineListId}
          autoComplete="off"
          maxLength={RECIPE_LIMITS.cuisine.max}
          hint="One word or two, for example Italian or Middle Eastern."
          error={errors.cuisine?.message}
          wrapperClassName="max-w-sm"
          {...register("cuisine")}
        />
        <datalist id={cuisineListId}>
          {KNOWN_CUISINES.map((cuisine) => (
            <option key={cuisine} value={cuisineLabel(cuisine)} />
          ))}
        </datalist>
        <TextAreaField
          label="Description"
          maxLength={RECIPE_LIMITS.description.max}
          hint="Say how it tastes and when you would cook it. People search with words like these."
          error={errors.description?.message}
          {...register("description")}
        />
      </Section>

      <Section title="Photo" note="Optional. Landscape photos fit best.">
        <ImageField
          imageKey={imageKey}
          storedImageUrl={storedImageUrl}
          storedImageKey={initial.imageKey}
          onChange={(key) => setValue("imageKey", key, { shouldDirty: true })}
          onBusyChange={setUploading}
          prepare={prepareImage}
        />
      </Section>

      <Section title="Time and servings">
        <div className="grid max-w-xl grid-cols-1 gap-4 sm:grid-cols-3">
          <TextField
            label="Prep time (minutes)"
            type="number"
            inputMode="numeric"
            min={RECIPE_LIMITS.minutes.min}
            max={RECIPE_LIMITS.minutes.max}
            error={errors.prepTimeMinutes?.message}
            {...register("prepTimeMinutes", { valueAsNumber: true })}
          />
          <TextField
            label="Cook time (minutes)"
            type="number"
            inputMode="numeric"
            min={RECIPE_LIMITS.minutes.min}
            max={RECIPE_LIMITS.minutes.max}
            error={errors.cookTimeMinutes?.message}
            {...register("cookTimeMinutes", { valueAsNumber: true })}
          />
          <TextField
            label="Servings"
            type="number"
            inputMode="numeric"
            min={RECIPE_LIMITS.servings.min}
            max={RECIPE_LIMITS.servings.max}
            error={errors.servings?.message}
            {...register("servings", { valueAsNumber: true })}
          />
        </div>
      </Section>

      <Section title="Dietary tags" note="Optional. Choose the ones that apply, or add your own.">
        <ul className="flex flex-wrap gap-2">
          {DIETARY_SUGGESTIONS.map((tag) => {
            const checked = dietary.includes(tag);
            return (
              <li key={tag}>
                <label
                  className={cx(
                    "block cursor-pointer rounded-full border px-3.5 py-1.5 text-sm transition-colors duration-150 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-leaf",
                    checked
                      ? "border-rail bg-rail text-rail-text"
                      : "border-line-strong text-ink-soft hover:border-ink-faint hover:text-ink",
                  )}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleTag(tag)}
                    className="sr-only"
                  />
                  {cuisineLabel(tag)}
                </label>
              </li>
            );
          })}
          {customTags.map((tag) => (
            <li key={tag}>
              <button
                type="button"
                onClick={() => toggleTag(tag)}
                className="inline-flex items-center gap-1.5 rounded-full border border-rail bg-rail py-1.5 pl-3.5 pr-2.5 text-sm text-rail-text"
              >
                {cuisineLabel(tag)}
                <X className="size-3.5" aria-hidden="true" />
                <span className="sr-only">Remove tag</span>
              </button>
            </li>
          ))}
        </ul>
        <div className="flex max-w-md flex-col gap-1.5">
          <label htmlFor={tagInputId} className="text-sm font-semibold text-ink">
            Another tag
          </label>
          <div className="flex gap-2.5">
            <input
              id={tagInputId}
              value={tagDraft}
              maxLength={RECIPE_LIMITS.dietaryTag.max}
              onChange={(event) => {
                setTagDraft(event.target.value);
                setTagError(null);
              }}
              onKeyDown={onTagKeyDown}
              autoComplete="off"
              placeholder="nut-free"
              aria-invalid={tagError ? true : undefined}
              className={ROW_INPUT}
            />
            <Button variant="outline" onClick={addTag}>
              Add tag
            </Button>
          </div>
          {(tagError ?? errors.dietary?.message) && (
            <p role="alert" className="text-sm text-chili">
              {tagError ?? errors.dietary?.message}
            </p>
          )}
        </div>
      </Section>

      <Section title="Ingredients" note="One row for each. Put the amount and the unit first.">
        <ol className="flex flex-col gap-3">
          {ingredients.fields.map((field, index) => {
            const rowErrors = errors.ingredients?.[index];
            const message =
              rowErrors?.amount?.message ?? rowErrors?.unit?.message ?? rowErrors?.name?.message;
            const position = index + 1;
            return (
              <li key={field.id}>
                <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_2.75rem] gap-2.5 sm:grid-cols-[6.5rem_8rem_minmax(0,1fr)_2.75rem]">
                  <input
                    aria-label={`Amount of ingredient ${position}`}
                    placeholder="400"
                    autoComplete="off"
                    maxLength={RECIPE_LIMITS.ingredientAmount.max}
                    aria-invalid={rowErrors?.amount ? true : undefined}
                    className={ROW_INPUT}
                    {...register(`ingredients.${index}.amount`)}
                  />
                  <input
                    aria-label={`Unit of ingredient ${position}`}
                    placeholder="g"
                    autoComplete="off"
                    maxLength={RECIPE_LIMITS.ingredientUnit.max}
                    aria-invalid={rowErrors?.unit ? true : undefined}
                    className={ROW_INPUT}
                    {...register(`ingredients.${index}.unit`)}
                  />
                  <input
                    aria-label={`Name of ingredient ${position}`}
                    placeholder="spaghetti"
                    autoComplete="off"
                    maxLength={RECIPE_LIMITS.ingredientName.max}
                    aria-invalid={rowErrors?.name ? true : undefined}
                    className={cx(ROW_INPUT, "max-sm:col-span-2 max-sm:row-start-2")}
                    {...register(`ingredients.${index}.name`)}
                  />
                  <button
                    type="button"
                    onClick={() => ingredients.remove(index)}
                    disabled={ingredients.fields.length <= RECIPE_LIMITS.ingredients.min}
                    aria-label={`Remove ingredient ${position}`}
                    className="flex size-11 items-center justify-center rounded-full text-ink-faint hover:bg-chili-soft hover:text-chili disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent disabled:hover:text-ink-faint max-sm:row-start-1 max-sm:col-start-3"
                  >
                    <X className="size-5" aria-hidden="true" />
                  </button>
                </div>
                {message && (
                  <p role="alert" className="mt-1.5 text-sm text-chili">
                    {message}
                  </p>
                )}
              </li>
            );
          })}
        </ol>
        {errors.ingredients?.root?.message && <InlineError>{errors.ingredients.root.message}</InlineError>}
        <Button
          variant="outline"
          size="sm"
          className="self-start"
          disabled={ingredients.fields.length >= RECIPE_LIMITS.ingredients.max}
          onClick={() => ingredients.append({ amount: "", unit: "", name: "" })}
        >
          <Plus className="size-4" aria-hidden="true" />
          Add ingredient
        </Button>
      </Section>

      <Section title="Method" note="One action for each step, in the order you do them.">
        <ol className="flex flex-col gap-4">
          {steps.fields.map((field, index) => {
            const message = errors.steps?.[index]?.text?.message;
            const position = index + 1;
            return (
              <li key={field.id} className="grid grid-cols-[2.25rem_minmax(0,1fr)_2.75rem] gap-2.5">
                <span aria-hidden="true" className="pt-1.5 font-display text-[1.75rem] leading-none text-lamp-deep">
                  {position}
                </span>
                <div>
                  <textarea
                    aria-label={`Step ${position}`}
                    maxLength={RECIPE_LIMITS.step.max}
                    aria-invalid={message ? true : undefined}
                    className={cx(CONTROL_CLASS, "min-h-20 py-2.5 leading-relaxed")}
                    {...register(`steps.${index}.text`)}
                  />
                  {message && (
                    <p role="alert" className="mt-1.5 text-sm text-chili">
                      {message}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => steps.remove(index)}
                  disabled={steps.fields.length <= RECIPE_LIMITS.steps.min}
                  aria-label={`Remove step ${position}`}
                  className="flex size-11 items-center justify-center rounded-full text-ink-faint hover:bg-chili-soft hover:text-chili disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent disabled:hover:text-ink-faint"
                >
                  <X className="size-5" aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ol>
        {errors.steps?.root?.message && <InlineError>{errors.steps.root.message}</InlineError>}
        <Button
          variant="outline"
          size="sm"
          className="self-start"
          disabled={steps.fields.length >= RECIPE_LIMITS.steps.max}
          onClick={() => steps.append({ text: "" })}
        >
          <Plus className="size-4" aria-hidden="true" />
          Add step
        </Button>
      </Section>

      <div className="sticky bottom-0 z-20 -mx-4 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line bg-paper/95 px-4 py-4 backdrop-blur-md sm:-mx-6 sm:px-6 lg:-mx-10 lg:px-10">
        <Button type="submit" variant="lamp" size="lg" busy={busy} disabled={uploading}>
          {submitLabel}
        </Button>
        <ButtonLink to={cancelHref} variant="quiet" size="lg">
          Cancel
        </ButtonLink>
        <div className="min-w-0 flex-1 basis-60">
          {uploading && <p className="text-sm text-ink-faint">Wait for the photo to finish uploading.</p>}
          {submitCount > 0 && hasErrors && (
            <InlineError>Some fields need attention. They are marked above.</InlineError>
          )}
          {submitError && !hasErrors && <InlineError>{submitError}</InlineError>}
        </div>
      </div>
    </form>
  );
};
