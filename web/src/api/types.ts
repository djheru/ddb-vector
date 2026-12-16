import type { components } from "./schema";

type Schemas = components["schemas"];

export type Ingredient = Schemas["Ingredient"];
export type Recipe = Schemas["Recipe"];
export type RecipeInput = Schemas["RecipeInput"];
export type RecipeAck = Schemas["CreateRecipeResponse"] | Schemas["UpdateRecipeResponse"];
export type MessageResponse = Schemas["MessageResponse"];
export type SearchInput = Schemas["SearchInput"];
export type SearchResult = Schemas["SearchResult"];
export type SearchResponse = Schemas["SearchResponse"];
export type ListRecipesResponse = Schemas["ListRecipesResponse"];
export type Comment = Schemas["Comment"];
export type ListCommentsResponse = Schemas["ListCommentsResponse"];
export type RatingResponse = Schemas["RatingResponse"];
export type MyRatingResponse = Schemas["MyRatingResponse"];
export type UploadContentType = Schemas["UploadInput"]["contentType"];
export type UploadTicket = Schemas["UploadTicket"];
export type CuisineCount = Schemas["CuisineCount"];
export type ListCuisinesResponse = Schemas["ListCuisinesResponse"];

export interface PageParams {
  pageSize?: number;
  cursor?: string;
}

/** The filters of `GET /recipes`. They are the filters of the search, in query form. */
export interface ListFilters {
  cuisines?: readonly string[];
  /** The API default is "include". It has no effect without `cuisines`. */
  cuisineMode?: "include" | "exclude";
  maxPrepTimeMinutes?: number;
  maxCookTimeMinutes?: number;
  minServings?: number;
}

export type ListRecipesParams = PageParams & ListFilters;

/** The fields a recipe tile needs. A full recipe and a search result both fit. */
export type RecipeSummary = Pick<
  Recipe,
  "recipeId" | "name" | "ratingCount"
> &
  Partial<
    Pick<
      Recipe,
      | "cuisine"
      | "description"
      | "dietary"
      | "prepTimeMinutes"
      | "cookTimeMinutes"
      | "servings"
      | "imageUrl"
      | "ownerName"
      | "ratingAverage"
    >
  >;
