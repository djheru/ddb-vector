/**
 * Key layout of the community table (partition key `pk`, sort key `sk`).
 *
 *   RECIPE#<recipeId> / COMMENT#<commentId>   one comment (UUID v7: time order)
 *   RECIPE#<recipeId> / RATING#<userId>       one user's rating of the recipe
 *   USER#<userId>     / RECIPE#<recipeId>     pointer to a recipe the user owns
 *
 * Every read is a Query or a GetItem on these keys. No access path scans.
 */
export const COMMENT_SORT_PREFIX = "COMMENT#";
export const RATING_SORT_PREFIX = "RATING#";
export const OWNED_RECIPE_SORT_PREFIX = "RECIPE#";

export const recipePartition = (recipeId: string): string => `RECIPE#${recipeId}`;
export const userPartition = (userId: string): string => `USER#${userId}`;
export const commentSortKey = (commentId: string): string => `${COMMENT_SORT_PREFIX}${commentId}`;
export const ratingSortKey = (userId: string): string => `${RATING_SORT_PREFIX}${userId}`;
export const ownedRecipeSortKey = (recipeId: string): string =>
  `${OWNED_RECIPE_SORT_PREFIX}${recipeId}`;

/** Attribute names of a community table cursor (a marshalled LastEvaluatedKey). */
export const COMMUNITY_KEY_FIELDS = ["pk", "sk"] as const;
