import type { Page, Route } from "@playwright/test";
import type {
  Comment,
  CuisineCount,
  Recipe,
  RecipeInput,
  SearchInput,
  SearchResult,
} from "../../src/api/types";
import { OTHER_USER, TEST_USER, seedComments, seedRecipes } from "./recipes";

/**
 * A stateful stand-in for the recipe API. The app's VITE_API_URL points at
 * `/api` on the dev server's own origin, so these routes need no CORS setup.
 */
export const API_PREFIX = "/api";
const UPLOAD_TARGET_PATH = `${API_PREFIX}/upload-target`;
const TOKEN_PREFIX = "mock-id-token.";

const HTTP = {
  ok: 200,
  created: 201,
  noContent: 204,
  badRequest: 400,
  unauthorized: 401,
  forbidden: 403,
  notFound: 404,
  serverError: 500,
} as const;

const DEFAULT_PAGE_SIZE = 20;
const DEFAULT_TOP_K = 5;
const UPLOAD_MAX_BYTES = 5 * 1024 * 1024;
const UPLOAD_EXPIRES_SECONDS = 300;
const UPLOAD_EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};
// Titan V2 scores sit in a narrow band. The mock keeps them there.
const SIMILARITY_FLOOR = 0.16;
const SIMILARITY_SPAN = 0.32;
const RANK_TIE_BREAK = 0.001;
const STOP_WORDS = new Set([
  "a", "an", "and", "cooking", "dinner", "for", "in", "of", "on", "or", "something", "the", "with",
]);
// The real search ranks by meaning. A few related words give the mock the same feel.
const RELATED_WORDS: Record<string, readonly string[]> = {
  warming: ["simmered", "slow", "stew", "broth", "gravy"],
  soup: ["broth", "ramen", "stew"],
  curry: ["masala", "gravy", "spiced"],
  smoky: ["chipotle", "charred", "roasted"],
  spicy: ["chipotle", "fiery", "spiced"],
  noodles: ["ramen", "spaghetti", "pasta"],
  cheese: ["mozzarella", "pecorino", "parmesan", "feta"],
  fresh: ["salad", "cucumber", "basil"],
  crisp: ["salad", "cucumber", "blistered"],
  easy: ["classic", "glazed", "rolled"],
  weeknight: ["pasta", "rice", "tortillas"],
};

const KNOWN_USERS: Record<string, string> = {
  [TEST_USER.userId]: TEST_USER.name,
  [OTHER_USER.userId]: OTHER_USER.name,
};

export interface RecordedRequest {
  readonly method: string;
  /** The path under the API root, with no query string. */
  readonly path: string;
  /** The query string, with its "?", or "" when there is none. */
  readonly search: string;
  readonly authorization: string | null;
  readonly body: unknown;
}

export interface MockApiOptions {
  readonly recipes?: Recipe[];
  readonly comments?: Comment[];
  /** Paths that answer 500, for error-state specs. */
  readonly failing?: readonly string[];
}

export interface MockApi {
  readonly recipes: Recipe[];
  readonly comments: Comment[];
  /** Keyed `${recipeId}:${userId}`. */
  readonly ratings: Map<string, number>;
  readonly requests: RecordedRequest[];
  /** Raw multipart bodies sent to the upload target. */
  readonly uploads: string[];
  lastRequest(method: string, path: string): RecordedRequest | undefined;
}

interface Caller {
  readonly userId: string;
  readonly name: string;
}

const json = (route: Route, status: number, body: unknown): Promise<void> =>
  route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

const callerOf = (authorization: string | null): Caller | null => {
  if (!authorization?.startsWith(TOKEN_PREFIX)) return null;
  const userId = authorization.slice(TOKEN_PREFIX.length);
  return { userId, name: KNOWN_USERS[userId] ?? "Guest cook" };
};

const slugify = (name: string): string =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

const pageOf = <T>(items: readonly T[], url: URL): { items: T[]; nextCursor?: string } => {
  const pageSize = Number(url.searchParams.get("pageSize") ?? DEFAULT_PAGE_SIZE);
  const start = Number(url.searchParams.get("cursor") ?? 0);
  const end = start + pageSize;
  return {
    items: items.slice(start, end),
    ...(end < items.length && { nextCursor: String(end) }),
  };
};

const haystackOf = (recipe: Recipe): string =>
  [
    recipe.name,
    recipe.description,
    recipe.cuisine,
    ...(recipe.dietary ?? []),
    ...recipe.ingredients.map((ingredient) => ingredient.name),
  ]
    .join(" ")
    .toLowerCase();

type RecipeFilters = Pick<
  SearchInput,
  "cuisine" | "cuisines" | "excludeCuisines" | "maxPrepTimeMinutes" | "maxCookTimeMinutes" | "minServings"
>;

const LIST_SEPARATOR = ",";

const numberParam = (url: URL, name: string): number | undefined => {
  const value = url.searchParams.get(name);
  return value === null ? undefined : Number(value);
};

/** The filters of `GET /recipes`: the same rules as the search, read from the query string. */
const listFiltersOf = (url: URL): RecipeFilters => {
  const cuisines = url.searchParams.get("cuisines")?.split(LIST_SEPARATOR);
  const exclude = url.searchParams.get("cuisineMode") === "exclude";
  const maxPrepTimeMinutes = numberParam(url, "maxPrepTimeMinutes");
  const maxCookTimeMinutes = numberParam(url, "maxCookTimeMinutes");
  const minServings = numberParam(url, "minServings");
  return {
    ...(cuisines && (exclude ? { excludeCuisines: cuisines } : { cuisines })),
    ...(maxPrepTimeMinutes !== undefined && { maxPrepTimeMinutes }),
    ...(maxCookTimeMinutes !== undefined && { maxCookTimeMinutes }),
    ...(minServings !== undefined && { minServings }),
  };
};

/** The cuisines of the catalog with their numbers of recipes, in name order, like `GET /cuisines`. */
const cuisineCounts = (recipes: readonly Recipe[]): CuisineCount[] => {
  const counts = new Map<string, number>();
  for (const { cuisine } of recipes) counts.set(cuisine, (counts.get(cuisine) ?? 0) + 1);
  return [...counts]
    .map(([cuisine, count]) => ({ cuisine, count }))
    .sort((left, right) => left.cuisine.localeCompare(right.cuisine));
};

const passesFilters = (recipe: Recipe, input: RecipeFilters): boolean => {
  if (input.cuisine !== undefined && recipe.cuisine !== input.cuisine) return false;
  if (input.cuisines !== undefined && !input.cuisines.includes(recipe.cuisine)) return false;
  if (input.excludeCuisines?.includes(recipe.cuisine)) return false;
  if (input.maxPrepTimeMinutes !== undefined && (recipe.prepTimeMinutes ?? Infinity) > input.maxPrepTimeMinutes) return false;
  if (input.maxCookTimeMinutes !== undefined && (recipe.cookTimeMinutes ?? Infinity) > input.maxCookTimeMinutes) return false;
  if (input.minServings !== undefined && (recipe.servings ?? 0) < input.minServings) return false;
  return true;
};

const search = (recipes: readonly Recipe[], input: SearchInput) => {
  const words = input.query
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter((word) => word.length > 1 && !STOP_WORDS.has(word));
  const ranked: SearchResult[] = recipes
    .filter((recipe) => passesFilters(recipe, input))
    .map((recipe, index) => {
      const tokens = haystackOf(recipe).split(/[^a-z]+/);
      const matches = (word: string): boolean => tokens.some((token) => token.startsWith(word));
      const hits = words.filter(
        (word) => matches(word) || (RELATED_WORDS[word] ?? []).some(matches),
      ).length;
      const share = words.length === 0 ? 0 : hits / words.length;
      const similarity = SIMILARITY_FLOOR + SIMILARITY_SPAN * share - RANK_TIE_BREAK * index;
      const { ingredients: _ingredients, steps: _steps, ownerId: _ownerId, createdAt: _createdAt, updatedAt: _updatedAt, ...summary } = recipe;
      return { ...summary, similarity, distance: 1 - similarity };
    })
    .sort((left, right) => right.similarity - left.similarity);

  const topK = input.topK ?? DEFAULT_TOP_K;
  const start = Number(input.cursor ?? 0);
  const end = start + topK;
  const { query, cuisine, cuisines, excludeCuisines, maxPrepTimeMinutes, maxCookTimeMinutes, minServings } = input;
  return {
    query,
    ...(cuisine !== undefined && { cuisine }),
    ...(cuisines !== undefined && { cuisines }),
    ...(excludeCuisines !== undefined && { excludeCuisines }),
    ...(maxPrepTimeMinutes !== undefined && { maxPrepTimeMinutes }),
    ...(maxCookTimeMinutes !== undefined && { maxCookTimeMinutes }),
    ...(minServings !== undefined && { minServings }),
    results: ranked.slice(start, end),
    ...(end < ranked.length && { nextCursor: String(end) }),
  };
};

export const installMockApi = async (page: Page, options: MockApiOptions = {}): Promise<MockApi> => {
  const state: MockApi = {
    recipes: options.recipes ?? seedRecipes(),
    comments: options.comments ?? seedComments(),
    ratings: new Map(),
    requests: [],
    uploads: [],
    lastRequest: (method, path) =>
      state.requests.findLast((request) => request.method === method && request.path === path),
  };
  const failing = new Set(options.failing ?? []);
  let created = 0;

  const findRecipe = (recipeId: string): Recipe | undefined =>
    state.recipes.find((recipe) => recipe.recipeId === recipeId);

  const replaceRecipe = (next: Recipe): void => {
    const index = state.recipes.findIndex((recipe) => recipe.recipeId === next.recipeId);
    if (index >= 0) state.recipes[index] = next;
  };

  const sortedRecipes = (): Recipe[] =>
    [...state.recipes].sort((left, right) => left.name.localeCompare(right.name));

  /** One cook's recipes, newest first, like the real `GET /me/recipes`. */
  const recipesOf = (ownerId: string): Recipe[] =>
    state.recipes
      .filter((recipe) => recipe.ownerId === ownerId)
      .map((recipe, position) => ({ recipe, position }))
      .sort(
        (left, right) =>
          (right.recipe.createdAt ?? "").localeCompare(left.recipe.createdAt ?? "") ||
          right.position - left.position,
      )
      .map(({ recipe }) => recipe);

  const fromInput = (input: RecipeInput): Omit<Recipe, "recipeId" | "ratingCount"> => ({
    name: input.name,
    cuisine: input.cuisine,
    dietary: input.dietary ?? [],
    ...(input.prepTimeMinutes !== undefined && { prepTimeMinutes: input.prepTimeMinutes }),
    ...(input.cookTimeMinutes !== undefined && { cookTimeMinutes: input.cookTimeMinutes }),
    ...(input.servings !== undefined && { servings: input.servings }),
    description: input.description,
    ingredients: input.ingredients,
    steps: input.steps,
    // Stored photos are served from the image CDN. A local photo stands in for it.
    ...(input.imageKey !== undefined && { imageKey: input.imageKey, imageUrl: "/images/pantry.jpg" }),
  });

  const handle = async (route: Route): Promise<void> => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    const path = url.pathname.slice(API_PREFIX.length);
    const authorization = await request.headerValue("authorization");

    if (url.pathname === UPLOAD_TARGET_PATH) {
      state.uploads.push(request.postDataBuffer()?.toString("latin1") ?? "");
      await route.fulfill({ status: HTTP.noContent });
      return;
    }

    let body: unknown;
    try {
      body = request.postDataJSON() as unknown;
    } catch {
      body = undefined;
    }
    state.requests.push({ method, path, search: url.search, authorization, body });

    if (failing.has(path)) {
      await json(route, HTTP.serverError, { error: "Internal server error" });
      return;
    }

    const caller = callerOf(authorization);
    const requireCaller = async (): Promise<Caller | null> => {
      if (!caller) await json(route, HTTP.unauthorized, { message: "Unauthorized" });
      return caller;
    };
    const notFound = (what: string): Promise<void> =>
      json(route, HTTP.notFound, { error: `${what} not found` });

    if (path === "/recipes" && method === "GET") {
      const filters = listFiltersOf(url);
      await json(route, HTTP.ok, pageOf(sortedRecipes().filter((recipe) => passesFilters(recipe, filters)), url));
      return;
    }

    if (path === "/cuisines" && method === "GET") {
      await json(route, HTTP.ok, { items: cuisineCounts(state.recipes) });
      return;
    }

    if (path === "/recipes" && method === "POST") {
      const owner = await requireCaller();
      if (!owner) return;
      const input = body as RecipeInput;
      created += 1;
      const now = new Date().toISOString();
      const recipeId = `${slugify(input.name)}-${created}`;
      state.recipes.push({
        recipeId,
        ...fromInput(input),
        ownerId: owner.userId,
        ownerName: owner.name,
        createdAt: now,
        updatedAt: now,
        ratingCount: 0,
      });
      await json(route, HTTP.created, { recipeId, message: "Recipe created" });
      return;
    }

    if (path === "/recipes/search" && method === "POST") {
      const input = body as SearchInput;
      if (typeof input?.query !== "string" || input.query.trim() === "") {
        await json(route, HTTP.badRequest, { error: "query is required" });
        return;
      }
      await json(route, HTTP.ok, search(sortedRecipes(), input));
      return;
    }

    if (path === "/me/recipes" && method === "GET") {
      const owner = await requireCaller();
      if (!owner) return;
      await json(route, HTTP.ok, pageOf(recipesOf(owner.userId), url));
      return;
    }

    if (path === "/uploads" && method === "POST") {
      const owner = await requireCaller();
      if (!owner) return;
      const { contentType } = body as { contentType: string };
      const extension = UPLOAD_EXTENSIONS[contentType];
      if (extension === undefined) {
        await json(route, HTTP.badRequest, { error: "contentType must be image/jpeg, image/png, or image/webp" });
        return;
      }
      const imageKey = `uploads/${owner.userId}/photo-${state.uploads.length + 1}.${extension}`;
      await json(route, HTTP.created, {
        imageKey,
        uploadUrl: `${url.origin}${UPLOAD_TARGET_PATH}`,
        fields: { key: imageKey, "Content-Type": contentType, Policy: "mock-policy", "X-Amz-Signature": "mock-signature" },
        maxBytes: UPLOAD_MAX_BYTES,
        expiresInSeconds: UPLOAD_EXPIRES_SECONDS,
      });
      return;
    }

    const recipeMatch = /^\/recipes\/([^/]+)(\/comments(?:\/([^/]+))?|\/rating)?$/.exec(path);
    if (!recipeMatch) {
      await json(route, HTTP.notFound, { message: "Not Found" });
      return;
    }
    const recipeId = decodeURIComponent(recipeMatch[1] ?? "");
    const tail = recipeMatch[2];
    const commentId = recipeMatch[3];
    const recipe = findRecipe(recipeId);

    if (tail === undefined) {
      if (method === "GET") {
        await (recipe ? json(route, HTTP.ok, recipe) : notFound("Recipe"));
        return;
      }
      const owner = await requireCaller();
      if (!owner) return;
      if (!recipe) return notFound("Recipe");
      if (recipe.ownerId !== owner.userId) {
        await json(route, HTTP.forbidden, { error: "Only the owner can change this recipe" });
        return;
      }
      if (method === "PUT") {
        const { imageKey: _imageKey, imageUrl: _imageUrl, ...kept } = recipe;
        replaceRecipe({ ...kept, ...fromInput(body as RecipeInput), updatedAt: new Date().toISOString() });
        await json(route, HTTP.ok, { recipeId, message: "Recipe updated" });
        return;
      }
      if (method === "DELETE") {
        state.recipes.splice(state.recipes.indexOf(recipe), 1);
        await json(route, HTTP.ok, { message: "Recipe deleted" });
        return;
      }
    }

    if (tail === "/rating") {
      const rater = await requireCaller();
      if (!rater) return;
      const key = `${recipeId}:${rater.userId}`;
      if (method === "GET") {
        const rating = state.ratings.get(key);
        await json(route, HTTP.ok, { recipeId, ...(rating !== undefined && { rating }) });
        return;
      }
      if (!recipe) return notFound("Recipe");
      const { rating } = body as { rating: number };
      const previous = state.ratings.get(key);
      const total = (recipe.ratingAverage ?? 0) * recipe.ratingCount - (previous ?? 0) + rating;
      const ratingCount = recipe.ratingCount + (previous === undefined ? 1 : 0);
      const ratingAverage = Math.round((total / ratingCount) * 10) / 10;
      state.ratings.set(key, rating);
      replaceRecipe({ ...recipe, ratingCount, ratingAverage });
      await json(route, HTTP.ok, { recipeId, rating, ratingCount, ratingAverage });
      return;
    }

    // Comments, newest first.
    if (commentId === undefined && method === "GET") {
      const thread = state.comments
        .filter((comment) => comment.recipeId === recipeId)
        .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
      await json(route, HTTP.ok, pageOf(thread, url));
      return;
    }
    const author = await requireCaller();
    if (!author) return;
    if (commentId === undefined && method === "POST") {
      if (!recipe) return notFound("Recipe");
      const comment: Comment = {
        commentId: `comment-new-${state.comments.length + 1}`,
        recipeId,
        authorId: author.userId,
        authorName: author.name,
        body: (body as { body: string }).body,
        createdAt: new Date().toISOString(),
      };
      state.comments.push(comment);
      await json(route, HTTP.created, comment);
      return;
    }
    if (commentId !== undefined && method === "DELETE") {
      const comment = state.comments.find((candidate) => candidate.commentId === commentId);
      if (!comment) return notFound("Comment");
      if (comment.authorId !== author.userId) {
        await json(route, HTTP.forbidden, { error: "Only the author can delete this comment" });
        return;
      }
      state.comments.splice(state.comments.indexOf(comment), 1);
      await json(route, HTTP.ok, { message: "Comment deleted" });
      return;
    }
    await json(route, HTTP.notFound, { message: "Not Found" });
  };

  await page.route((url) => url.pathname.startsWith(`${API_PREFIX}/`), handle);
  return state;
};
