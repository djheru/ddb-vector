import { RATING_MAX, RATING_MIN } from "./types";

const AVERAGE_DECIMAL_PLACES = 2;
const AVERAGE_ROUNDING_FACTOR = 10 ** AVERAGE_DECIMAL_PLACES;

/**
 * Stored recipe attributes that a client can see, plus `ratingSum`, which the
 * view turns into `ratingAverage`. A read that uses this list as its
 * projection never loads the embedding.
 */
export const RECIPE_READ_ATTRIBUTES = [
  "recipeId",
  "name",
  "cuisine",
  "dietary",
  "prepTimeMinutes",
  "cookTimeMinutes",
  "servings",
  "description",
  "ingredients",
  "steps",
  "imageKey",
  "ownerId",
  "ownerName",
  "createdAt",
  "updatedAt",
  "ratingCount",
  "ratingSum",
] as const;

/** Every name has a `#` alias because `name` is a DynamoDB reserved word. */
export const RECIPE_READ_PROJECTION = {
  ProjectionExpression: RECIPE_READ_ATTRIBUTES.map((attribute) => `#${attribute}`).join(", "),
  ExpressionAttributeNames: Object.fromEntries(
    RECIPE_READ_ATTRIBUTES.map((attribute) => [`#${attribute}`, attribute]),
  ) as Record<string, string>,
};

/** Public URL of a stored image, or undefined when no image host is configured. */
export const imageUrlFor = (imageKey: unknown): string | undefined => {
  const baseUrl = process.env.IMAGE_BASE_URL;
  if (typeof imageKey !== "string" || imageKey === "" || !baseUrl) return undefined;
  return `${baseUrl.replace(/\/$/, "")}/${imageKey}`;
};

export interface RatingSummary {
  ratingCount: number;
  ratingAverage?: number;
}

/** The mean is absent for zero ratings and is kept inside the 1-5 range. */
export const summarizeRatings = (ratingSum: unknown, ratingCount: unknown): RatingSummary => {
  const count = typeof ratingCount === "number" && ratingCount > 0 ? Math.floor(ratingCount) : 0;
  if (count === 0 || typeof ratingSum !== "number") return { ratingCount: 0 };
  const mean = Math.round((ratingSum / count) * AVERAGE_ROUNDING_FACTOR) / AVERAGE_ROUNDING_FACTOR;
  return { ratingCount: count, ratingAverage: Math.min(RATING_MAX, Math.max(RATING_MIN, mean)) };
};

/**
 * Turns a stored recipe item into the response shape. It removes the
 * embedding and the internal attributes, and it adds the derived fields.
 */
export const toRecipeView = (item: Record<string, unknown>): Record<string, unknown> => {
  const { embedding: _embedding, entityType: _entityType, ratingSum, ratingCount, ...rest } = item;
  const imageUrl = imageUrlFor(rest.imageKey);
  return {
    ...rest,
    ...summarizeRatings(ratingSum, ratingCount),
    ...(imageUrl && { imageUrl }),
  };
};
