/**
 * End-to-end sanity checks against a deployed environment. Runs in the
 * pipeline's ValidateDev step; the readiness resource in the VectorIndex
 * construct has already blocked the deployment until the index was ACTIVE, so
 * there are no waits, sleeps, or readiness retries here by design.
 *
 * The REST API accepts a write only from a signed-in user, so the script needs
 * the ID tokens of two users (ID_TOKEN and ID_TOKEN_OTHER). The wrapper
 * scripts/with-test-users.ts creates the users, sets both variables, and
 * deletes the users at the end:
 *
 *   API_URL=https://... GRAPHQL_URL=https://... GRAPHQL_API_KEY=... \
 *   USER_POOL_ID=... USER_POOL_CLIENT_ID=... \
 *     npx tsx scripts/with-test-users.ts 'npx tsx scripts/smoke.ts'
 *
 * API_BASE_URL is optional: the custom domain of the stage. When it differs
 * from API_URL, the script also checks that the API answers there.
 */
import { randomUUID } from "node:crypto";
import type { RecipeInput } from "../functions/shared/types";
import {
  evaluateProbe,
  FILTER_PROBES,
  paraphraseSearchRequest,
  probeSearchRequest,
  SMOKE_COOK_TIME_MINUTES,
  SMOKE_CUISINE,
  SMOKE_PREP_TIME_MINUTES,
  SMOKE_SERVINGS,
} from "./smoke-filter-probes";
import type { SmokeSearchResult as SearchResult } from "./smoke-filter-probes";

const requireEnv = (name: string): string => {
  const value = process.env[name];
  if (!value) {
    console.error(`Missing required environment variable ${name}`);
    process.exit(1);
  }
  return value;
};

const withoutTrailingSlash = (url: string): string => url.replace(/\/$/, "");

const apiUrl = withoutTrailingSlash(requireEnv("API_URL"));
const apiBaseUrl = withoutTrailingSlash(process.env.API_BASE_URL ?? apiUrl);
const graphqlUrl = requireEnv("GRAPHQL_URL");
const graphqlApiKey = requireEnv("GRAPHQL_API_KEY");
/** The owner of the smoke recipe. */
const ownerToken = requireEnv("ID_TOKEN");
/** A second signed-in user, who owns nothing. */
const guestToken = requireEnv("ID_TOKEN_OTHER");

const HTTP_OK = 200;
const HTTP_CREATED = 201;
const HTTP_NO_CONTENT = 204;
const HTTP_BAD_REQUEST = 400;
const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;
// A new DNS record and a new regional domain name are not usable at once, and
// CloudFormation cannot wait on either. The custom-domain check retries for
// about two minutes. No other check in this script waits.
const DOMAIN_ATTEMPTS = 24;
const DOMAIN_RETRY_MS = 5000;
/** A 1x1 PNG: the smallest real image that the upload check can send. */
const TINY_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const SITE_ORIGIN = "https://smoke.example.com";

// Matches the search function's default SIMILARITY_THRESHOLD.
const SIMILARITY_THRESHOLD = 0.15;

let failures = 0;
const check = (condition: boolean, label: string): void => {
  if (condition) {
    console.log(`ok   ${label}`);
  } else {
    failures += 1;
    console.error(`FAIL ${label}`);
  }
};

interface ApiResult {
  status: number;
  body: Record<string, unknown>;
  /** The value of Access-Control-Allow-Origin, which a browser needs on every answer. */
  allowOrigin: string | null;
}

/**
 * One REST request. A request with no token is what an anonymous visitor
 * sends: every read in this script goes out that way on purpose.
 */
const request = async (
  method: string,
  path: string,
  payload?: unknown,
  token?: string,
): Promise<ApiResult> => {
  const response = await fetch(`${apiUrl}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token !== undefined && { Authorization: token }),
    },
    ...(payload !== undefined && { body: JSON.stringify(payload) }),
  });
  const text = await response.text();
  let body: Record<string, unknown> = {};
  try {
    body = JSON.parse(text) as Record<string, unknown>;
  } catch {
    body = { raw: text };
  }
  return {
    status: response.status,
    body,
    allowOrigin: response.headers.get("access-control-allow-origin"),
  };
};

const sleep = (milliseconds: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

const CUISINE_CONFLICT_MESSAGE = "Use only one of cuisine, cuisines, excludeCuisines";

// Distinctive on purpose; the search step paraphrases it with no shared keywords.
// The cuisine, times, and servings come from smoke-filter-probes.ts, whose
// probes search at exactly these values and one step past them.
const smokeRecipe: RecipeInput = {
  name: "Smoky Chipotle Chicken Stew",
  cuisine: SMOKE_CUISINE,
  dietary: ["gluten-free"],
  prepTimeMinutes: SMOKE_PREP_TIME_MINUTES,
  cookTimeMinutes: SMOKE_COOK_TIME_MINUTES,
  servings: SMOKE_SERVINGS,
  description:
    "A fiery, slow-simmered chicken stew with chipotle peppers, charred tomatoes, and warming spices.",
  ingredients: [
    { name: "chicken thighs", amount: "600", unit: "g" },
    { name: "chipotle peppers", amount: "2", unit: "pieces" },
  ],
  steps: ["Brown the chicken in batches", "Simmer with chipotle and tomatoes for 45 minutes"],
};

// Two cuisine fields in one request: valid for the gateway schema, rejected by
// the handler.
const conflictingCuisineFilters = {
  query: "stew",
  cuisine: SMOKE_CUISINE,
  cuisines: [SMOKE_CUISINE],
};

interface GraphqlError {
  errorType?: string;
  message?: string;
}

interface GraphqlResult {
  status: number;
  data: Record<string, unknown>;
  errors: GraphqlError[];
}

const graphql = async (
  query: string,
  variables: Record<string, unknown> = {},
  keyOverride?: string,
): Promise<GraphqlResult> => {
  const response = await fetch(graphqlUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": keyOverride ?? graphqlApiKey,
    },
    body: JSON.stringify({ query, variables }),
  });
  const text = await response.text();
  let parsed: Record<string, unknown> = {};
  try {
    parsed = JSON.parse(text) as Record<string, unknown>;
  } catch {
    parsed = { raw: text };
  }
  return {
    status: response.status,
    data: (parsed.data ?? {}) as Record<string, unknown>,
    errors: (parsed.errors ?? []) as GraphqlError[],
  };
};

const CREATE_RECIPE_MUTATION = `mutation CreateRecipe($input: RecipeInput!) {
  createRecipe(input: $input) { recipeId message }
}`;

const GET_RECIPE_QUERY = `query GetRecipe($recipeId: ID!) {
  getRecipe(recipeId: $recipeId) { recipeId name cuisine description }
}`;

const SEARCH_RECIPES_QUERY = `query SearchRecipes($query: String!, $cuisine: String, $topK: Int) {
  searchRecipes(query: $query, cuisine: $cuisine, topK: $topK) {
    results { recipeId cuisine similarity distance }
  }
}`;

const SEARCH_WITH_FILTERS_QUERY = `query SearchWithFilters(
  $query: String!
  $cuisine: String
  $cuisines: [String!]
  $excludeCuisines: [String!]
  $maxPrepTimeMinutes: Int
  $maxCookTimeMinutes: Int
  $minServings: Int
  $topK: Int
) {
  searchRecipes(
    query: $query
    cuisine: $cuisine
    cuisines: $cuisines
    excludeCuisines: $excludeCuisines
    maxPrepTimeMinutes: $maxPrepTimeMinutes
    maxCookTimeMinutes: $maxCookTimeMinutes
    minServings: $minServings
    topK: $topK
  ) {
    results { recipeId cuisine prepTimeMinutes cookTimeMinutes servings similarity }
  }
}`;

const LIST_RECIPES_QUERY = `query ListRecipes($pageSize: Int) {
  listRecipes(pageSize: $pageSize) { items { recipeId name } nextCursor }
}`;

const UPDATE_RECIPE_MUTATION = `mutation UpdateRecipe($recipeId: ID!, $input: RecipeInput!) {
  updateRecipe(recipeId: $recipeId, input: $input) { recipeId message }
}`;

const DELETE_RECIPE_MUTATION = `mutation DeleteRecipe($recipeId: ID!) {
  deleteRecipe(recipeId: $recipeId) { message }
}`;

/**
 * The GraphQL leg mirrors the REST flow through the AppSync lambdalith, then
 * pins the parts REST cannot express: the typed errorType contract that
 * graphql/resolver.js preserves, and AppSync's 401 for a bad api key.
 */
const graphqlChecks = async (): Promise<void> => {
  let recipeId: string | undefined;
  let deleted = false;

  try {
    // 1. Create through the mutation.
    const created = await graphql(CREATE_RECIPE_MUTATION, { input: smokeRecipe });
    check(created.status === 200, `graphql create returns 200 (got ${created.status})`);
    check(created.errors.length === 0, "graphql create returns no errors");
    const createAck = created.data.createRecipe as { recipeId?: string } | null | undefined;
    recipeId = createAck?.recipeId;
    check(typeof recipeId === "string", "graphql create returns a recipeId");
    if (!recipeId) throw new Error("cannot continue without a graphql recipeId");

    // 2. Get it back; the embedding is unreachable by schema, so only the
    //    stored fields are asserted.
    const fetched = await graphql(GET_RECIPE_QUERY, { recipeId });
    const fetchedRecipe = fetched.data.getRecipe as { name?: string } | null | undefined;
    check(fetchedRecipe?.name === smokeRecipe.name, "graphql get returns the stored name");

    // 3. Paraphrase search finds it through the same vector index. The
    //    request asks for the largest page: see paraphraseSearchRequest.
    const search = await graphql(SEARCH_RECIPES_QUERY, paraphraseSearchRequest());
    check(search.errors.length === 0, "graphql search returns no errors");
    const searchOutput = search.data.searchRecipes as { results?: SearchResult[] } | null;
    const results = searchOutput?.results ?? [];
    const match = results.find((result) => result.recipeId === recipeId);
    check(match !== undefined, "graphql semantic search finds the created recipe");
    check(
      (match?.similarity ?? 0) > SIMILARITY_THRESHOLD,
      `graphql similarity ${match?.similarity ?? "n/a"} is above the ${SIMILARITY_THRESHOLD} threshold`,
    );

    // 4. Cuisine filter narrows to one cuisine.
    const filtered = await graphql(SEARCH_RECIPES_QUERY, {
      query: "something spicy",
      cuisine: "mexican",
      topK: 5,
    });
    const filteredOutput = filtered.data.searchRecipes as { results?: SearchResult[] } | null;
    check(
      (filteredOutput?.results ?? []).every((result) => result.cuisine === "mexican"),
      "graphql cuisine filter returns only mexican recipes",
    );

    // 4a. Time, servings, and cuisine-list filters. These run after step 3
    //     found the recipe: the index is eventually consistent, so an
    //     "absent" check that ran first would pass for the wrong reason.
    //     The probes are independent read-only searches, so they run together.
    const smokeRecipeId = recipeId;
    const probeRuns = await Promise.all(
      FILTER_PROBES.map(async (probe) => ({
        probe,
        response: await graphql(SEARCH_WITH_FILTERS_QUERY, probeSearchRequest(probe)),
      })),
    );
    for (const { probe, response } of probeRuns) {
      // Without this check, a failed query (data: null) gives an empty result
      // list, and every "removes" probe would pass for the wrong reason.
      check(response.errors.length === 0, `graphql ${probe.name}: search returns no errors`);
      const output = response.data.searchRecipes as { results?: SearchResult[] } | null | undefined;
      for (const { label, ok } of evaluateProbe(probe, output?.results ?? [], smokeRecipeId)) {
        check(ok, `graphql ${label}`);
      }
    }

    const conflict = await graphql(SEARCH_WITH_FILTERS_QUERY, conflictingCuisineFilters);
    check(
      conflict.errors[0]?.errorType === "ValidationError",
      `graphql conflicting cuisine filters yield errorType ValidationError (got ${conflict.errors[0]?.errorType ?? "none"})`,
    );

    // 5. List returns a page.
    const listed = await graphql(LIST_RECIPES_QUERY, { pageSize: 5 });
    const listOutput = listed.data.listRecipes as { items?: unknown[] } | null;
    check(Array.isArray(listOutput?.items), "graphql list returns an items array");

    // 6. Update succeeds through the conditional write.
    const updated = await graphql(UPDATE_RECIPE_MUTATION, {
      recipeId,
      input: { ...smokeRecipe, description: `${smokeRecipe.description} Updated via GraphQL.` },
    });
    const updateAck = updated.data.updateRecipe as { message?: string } | null | undefined;
    check(updateAck?.message === "Recipe updated", "graphql update acknowledges");

    // 6a. The GraphQL transport is the curator path: its API key is not a
    //     user, so the recipe has no owner. A signed-in user cannot change or
    //     delete it through REST.
    const curated = await request("GET", `/recipes/${recipeId}`);
    check(!("ownerId" in curated.body), "a recipe created through graphql has no owner");
    const foreignUpdate = await request("PUT", `/recipes/${recipeId}`, smokeRecipe, ownerToken);
    check(
      foreignUpdate.status === HTTP_FORBIDDEN,
      `rest update of an ownerless recipe returns 403 (got ${foreignUpdate.status})`,
    );
    const foreignDelete = await request("DELETE", `/recipes/${recipeId}`, undefined, ownerToken);
    check(
      foreignDelete.status === HTTP_FORBIDDEN,
      `rest delete of an ownerless recipe returns 403 (got ${foreignDelete.status})`,
    );

    // 7. Typed error contract: a missing recipe surfaces as NotFoundError in
    //    the errors array (HTTP status stays 200 in GraphQL).
    const ghost = await graphql(GET_RECIPE_QUERY, { recipeId: randomUUID() });
    check(
      ghost.errors[0]?.errorType === "NotFoundError",
      `graphql missing recipe yields errorType NotFoundError (got ${ghost.errors[0]?.errorType ?? "none"})`,
    );

    // 8. Typed error contract: handler-level validation yields ValidationError.
    const invalid = await graphql(CREATE_RECIPE_MUTATION, {
      input: { ...smokeRecipe, description: "Short" },
    });
    check(
      invalid.errors[0]?.errorType === "ValidationError",
      `graphql invalid input yields errorType ValidationError (got ${invalid.errors[0]?.errorType ?? "none"})`,
    );

    // 9. A bad api key is rejected by AppSync with 401 (vs API Gateway's 403).
    const badKey = await graphql(LIST_RECIPES_QUERY, {}, "not-a-real-key");
    check(badKey.status === 401, `graphql request with a bad key returns 401 (got ${badKey.status})`);

    // 10. Delete it.
    const removed = await graphql(DELETE_RECIPE_MUTATION, { recipeId });
    const deleteAck = removed.data.deleteRecipe as { message?: string } | null | undefined;
    check(deleteAck?.message === "Recipe deleted", "graphql delete acknowledges");
    deleted = deleteAck?.message === "Recipe deleted";
  } finally {
    if (recipeId && !deleted) {
      await graphql(DELETE_RECIPE_MUTATION, { recipeId }).catch(() => undefined);
    }
  }
};

interface RatingBody {
  rating?: number;
  ratingCount?: number;
  ratingAverage?: number;
}

/** Protected routes reject a request with no token before any function runs. */
const anonymousWriteChecks = async (recipeId: string): Promise<void> => {
  const attempts: { label: string; method: string; path: string; payload?: unknown }[] = [
    { label: "create recipe", method: "POST", path: "/recipes", payload: smokeRecipe },
    { label: "update recipe", method: "PUT", path: `/recipes/${recipeId}`, payload: smokeRecipe },
    { label: "delete recipe", method: "DELETE", path: `/recipes/${recipeId}` },
    {
      label: "create comment",
      method: "POST",
      path: `/recipes/${recipeId}/comments`,
      payload: { body: "anonymous" },
    },
    {
      label: "delete comment",
      method: "DELETE",
      path: `/recipes/${recipeId}/comments/${randomUUID()}`,
    },
    { label: "read own rating", method: "GET", path: `/recipes/${recipeId}/rating` },
    { label: "rate", method: "PUT", path: `/recipes/${recipeId}/rating`, payload: { rating: 5 } },
    {
      label: "create upload",
      method: "POST",
      path: "/uploads",
      payload: { contentType: "image/png" },
    },
    { label: "list own recipes", method: "GET", path: "/me/recipes" },
  ];
  const responses = await Promise.all(
    attempts.map(async (attempt) => ({
      attempt,
      response: await request(attempt.method, attempt.path, attempt.payload),
    })),
  );
  for (const { attempt, response } of responses) {
    check(
      response.status === HTTP_UNAUTHORIZED,
      `${attempt.label} with no token returns 401 (got ${response.status})`,
    );
    // Without the header a browser hides the 401 from the web application.
    check(response.allowOrigin === "*", `${attempt.label}: the 401 carries the CORS header`);
  }
};

/** What a browser does before a cross-origin write, and what it needs back. */
const corsChecks = async (recipeId: string): Promise<void> => {
  const preflight = await fetch(`${apiUrl}/recipes/${recipeId}`, {
    method: "OPTIONS",
    headers: {
      Origin: SITE_ORIGIN,
      "Access-Control-Request-Method": "PUT",
      "Access-Control-Request-Headers": "authorization,content-type",
    },
  });
  await preflight.text();
  check(
    preflight.status === HTTP_NO_CONTENT,
    `preflight returns 204 with no token (got ${preflight.status})`,
  );
  check(
    preflight.headers.get("access-control-allow-origin") === "*",
    "preflight allows every origin",
  );
  const allowedMethods = preflight.headers.get("access-control-allow-methods") ?? "";
  check(
    ["GET", "PUT", "DELETE"].every((method) => allowedMethods.includes(method)),
    `preflight allows the methods of the path (got ${allowedMethods})`,
  );
  const allowedHeaders = (preflight.headers.get("access-control-allow-headers") ?? "").toLowerCase();
  check(
    allowedHeaders.includes("authorization") && allowedHeaders.includes("content-type"),
    `preflight allows the Authorization and Content-Type headers (got ${allowedHeaders})`,
  );
};

/** Comments: anyone reads, a signed-in user writes, only the author deletes. */
const LIST_PAGE_SIZE_MAX = 50;

/**
 * The filtered list and the cuisine counts. Both read the list index, which
 * is eventually consistent. So each check is true for any state of the index:
 * it tests what an answer holds, not that one recipe is in it.
 */
const browseChecks = async (): Promise<void> => {
  const page = `pageSize=${LIST_PAGE_SIZE_MAX}`;

  const only = await request("GET", `/recipes?cuisines=${SMOKE_CUISINE}&${page}`);
  check(only.status === HTTP_OK, `a list with cuisines returns 200 (got ${only.status})`);
  const onlyItems = (only.body.items ?? []) as { cuisine?: string }[];
  check(
    onlyItems.every((item) => item.cuisine === SMOKE_CUISINE),
    "a list with cuisines returns only recipes of those cuisines",
  );

  const without = await request(
    "GET",
    `/recipes?cuisines=${SMOKE_CUISINE}&cuisineMode=exclude&${page}`,
  );
  check(without.status === HTTP_OK, `a list with cuisineMode=exclude returns 200 (got ${without.status})`);
  const withoutItems = (without.body.items ?? []) as { cuisine?: string }[];
  check(
    withoutItems.every((item) => item.cuisine !== SMOKE_CUISINE),
    "a list with cuisineMode=exclude leaves those cuisines out",
  );

  const quick = await request(
    "GET",
    `/recipes?maxCookTimeMinutes=${SMOKE_COOK_TIME_MINUTES}&minServings=${SMOKE_SERVINGS}&${page}`,
  );
  check(quick.status === HTTP_OK, `a list with number filters returns 200 (got ${quick.status})`);
  const quickItems = (quick.body.items ?? []) as { cookTimeMinutes?: number; servings?: number }[];
  check(
    quickItems.every(
      (item) =>
        (item.cookTimeMinutes ?? 0) <= SMOKE_COOK_TIME_MINUTES &&
        (item.servings ?? 0) >= SMOKE_SERVINGS,
    ),
    "a list with number filters returns only recipes inside the limits",
  );

  // A browser writes a space in a query string as "+".
  const spaced = await request("GET", "/recipes?cuisines=middle+eastern,thai");
  check(
    spaced.status === HTTP_OK,
    `a cuisine with a space, sent as "+", is accepted (got ${spaced.status})`,
  );

  const badMode = await request("GET", "/recipes?cuisineMode=maybe");
  check(
    badMode.status === HTTP_BAD_REQUEST,
    `an unknown cuisineMode returns 400 (got ${badMode.status})`,
  );
  check(badMode.allowOrigin === "*", "the 400 of the list carries the CORS header");

  const cuisines = await request("GET", "/cuisines");
  check(cuisines.status === HTTP_OK, `cuisine counts return 200 with no token (got ${cuisines.status})`);
  check(cuisines.allowOrigin === "*", "the cuisine counts carry the CORS header");
  const counts = (cuisines.body.items ?? []) as { cuisine?: unknown; count?: unknown }[];
  check(Array.isArray(cuisines.body.items), "cuisine counts return an items array");
  check(
    counts.every(
      ({ cuisine, count }) =>
        typeof cuisine === "string" && Number.isInteger(count) && (count as number) >= 1,
    ),
    "each cuisine count names a cuisine and holds at least one recipe",
  );
  const names = counts.map(({ cuisine }) => String(cuisine));
  check(
    names.every((name, index) => index === 0 || names[index - 1]! < name),
    "the cuisine counts are in name order with no duplicate",
  );
};

const commentChecks = async (recipeId: string): Promise<void> => {
  const posted = await request(
    "POST",
    `/recipes/${recipeId}/comments`,
    { body: "  Made it on a cold night. The chipotle is just right.  " },
    guestToken,
  );
  check(posted.status === HTTP_CREATED, `create comment returns 201 (got ${posted.status})`);
  const commentId = posted.body.commentId as string | undefined;
  check(typeof commentId === "string", "create comment returns a commentId");
  check(
    posted.body.body === "Made it on a cold night. The chipotle is just right.",
    "the stored comment has no surrounding spaces",
  );
  check(posted.body.authorName === "CI Guest", "the comment carries the name of its author");
  if (!commentId) return;

  const listed = await request("GET", `/recipes/${recipeId}/comments`);
  check(listed.status === HTTP_OK, `list comments returns 200 with no token (got ${listed.status})`);
  const comments = (listed.body.items ?? []) as { commentId?: string }[];
  check(
    comments.some((comment) => comment.commentId === commentId),
    "the comment list has the new comment",
  );

  const tooLong = await request(
    "POST",
    `/recipes/${recipeId}/comments`,
    { body: "x".repeat(2001) },
    guestToken,
  );
  check(
    tooLong.status === HTTP_BAD_REQUEST,
    `a comment over 2000 characters returns 400 (got ${tooLong.status})`,
  );

  const orphan = await request(
    "POST",
    `/recipes/${randomUUID()}/comments`,
    { body: "A comment on nothing" },
    guestToken,
  );
  check(
    orphan.status === HTTP_NOT_FOUND,
    `a comment on a missing recipe returns 404 (got ${orphan.status})`,
  );

  // The recipe owner is not the author of this comment.
  const foreign = await request(
    "DELETE",
    `/recipes/${recipeId}/comments/${commentId}`,
    undefined,
    ownerToken,
  );
  check(
    foreign.status === HTTP_FORBIDDEN,
    `delete of another user's comment returns 403 (got ${foreign.status})`,
  );
  const removed = await request(
    "DELETE",
    `/recipes/${recipeId}/comments/${commentId}`,
    undefined,
    guestToken,
  );
  check(removed.status === HTTP_OK, `the author deletes the comment (got ${removed.status})`);
  const again = await request(
    "DELETE",
    `/recipes/${recipeId}/comments/${commentId}`,
    undefined,
    guestToken,
  );
  check(
    again.status === HTTP_NOT_FOUND,
    `delete of a deleted comment returns 404 (got ${again.status})`,
  );
};

/** Ratings: one per user and recipe; a new value replaces the old one. */
const ratingChecks = async (recipeId: string): Promise<void> => {
  const rate = async (rating: number, token: string): Promise<RatingBody & { status: number }> => {
    const response = await request("PUT", `/recipes/${recipeId}/rating`, { rating }, token);
    return { status: response.status, ...(response.body as RatingBody) };
  };

  const none = await request("GET", `/recipes/${recipeId}/rating`, undefined, guestToken);
  check(none.status === HTTP_OK, `own rating returns 200 before a rating (got ${none.status})`);
  check(!("rating" in none.body), "own rating is absent before a rating");

  const first = await rate(5, guestToken);
  check(first.status === HTTP_OK, `rate returns 200 (got ${first.status})`);
  check(
    first.ratingCount === 1 && first.ratingAverage === 5,
    `first rating gives count 1 and average 5 (got ${first.ratingCount}, ${first.ratingAverage})`,
  );

  // The sums are sequential on purpose: each answer reports the new totals.
  const second = await rate(2, ownerToken);
  check(
    second.ratingCount === 2 && second.ratingAverage === 3.5,
    `a second user gives count 2 and average 3.5 (got ${second.ratingCount}, ${second.ratingAverage})`,
  );

  const changed = await rate(3, guestToken);
  check(
    changed.ratingCount === 2 && changed.ratingAverage === 2.5,
    `a changed rating keeps count 2 and gives average 2.5 (got ${changed.ratingCount}, ${changed.ratingAverage})`,
  );

  const mine = await request("GET", `/recipes/${recipeId}/rating`, undefined, guestToken);
  check(mine.body.rating === 3, `own rating returns the last value (got ${String(mine.body.rating)})`);

  const outOfRange = await request("PUT", `/recipes/${recipeId}/rating`, { rating: 6 }, guestToken);
  check(
    outOfRange.status === HTTP_BAD_REQUEST,
    `a rating of 6 returns 400 (got ${outOfRange.status})`,
  );

  const ghost = await request("PUT", `/recipes/${randomUUID()}/rating`, { rating: 4 }, guestToken);
  check(
    ghost.status === HTTP_NOT_FOUND,
    `a rating on a missing recipe returns 404 (got ${ghost.status})`,
  );

  // The recipe read is consistent, so an anonymous reader sees the same totals.
  const recipe = await request("GET", `/recipes/${recipeId}`);
  check(
    recipe.body.ratingCount === 2 && recipe.body.ratingAverage === 2.5,
    `the recipe shows count 2 and average 2.5 to an anonymous reader (got ${String(recipe.body.ratingCount)}, ${String(recipe.body.ratingAverage)})`,
  );
};

/** Image upload: a ticket from the API, the file to S3, the key on the recipe. */
const uploadChecks = async (recipeId: string): Promise<void> => {
  const ticket = await request("POST", "/uploads", { contentType: "image/png" }, ownerToken);
  check(ticket.status === HTTP_CREATED, `create upload returns 201 (got ${ticket.status})`);
  const imageKey = ticket.body.imageKey as string | undefined;
  const uploadUrl = ticket.body.uploadUrl as string | undefined;
  const fields = (ticket.body.fields ?? {}) as Record<string, string>;
  check(
    typeof imageKey === "string" && /^uploads\/[^/]+\/[0-9a-f-]{36}\.png$/.test(imageKey),
    "the upload key is in the folder of the caller",
  );
  if (!imageKey || !uploadUrl) return;

  const unsupported = await request("POST", "/uploads", { contentType: "image/gif" }, ownerToken);
  check(
    unsupported.status === HTTP_BAD_REQUEST,
    `an unsupported image type returns 400 (got ${unsupported.status})`,
  );

  // S3 reads the policy fields first. The file is the last field.
  const png = Buffer.from(TINY_PNG_BASE64, "base64");
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) form.append(name, value);
  form.append("file", new Blob([png], { type: "image/png" }), "smoke.png");
  const upload = await fetch(uploadUrl, {
    method: "POST",
    body: form,
    headers: { Origin: SITE_ORIGIN },
  });
  await upload.text();
  check(upload.status === HTTP_NO_CONTENT, `S3 accepts the upload (got ${upload.status})`);
  check(
    upload.headers.get("access-control-allow-origin") === "*",
    "S3 answers the upload with the CORS header",
  );

  // The signed policy fixes the content type: the same ticket cannot carry HTML.
  const wrongType = new FormData();
  for (const [name, value] of Object.entries(fields)) {
    wrongType.append(name, name === "Content-Type" ? "text/html" : value);
  }
  wrongType.append("file", new Blob(["<script></script>"], { type: "text/html" }), "smoke.html");
  const rejected = await fetch(uploadUrl, { method: "POST", body: wrongType });
  await rejected.text();
  check(
    rejected.status === HTTP_FORBIDDEN,
    `S3 rejects a different content type on the same ticket (got ${rejected.status})`,
  );

  // Another user's key is refused: a recipe can use only its owner's uploads.
  const stolen = await request(
    "PUT",
    `/recipes/${recipeId}`,
    { ...smokeRecipe, imageKey: `uploads/${randomUUID()}/${randomUUID()}.png` },
    ownerToken,
  );
  check(
    stolen.status === HTTP_BAD_REQUEST,
    `an image key from another folder returns 400 (got ${stolen.status})`,
  );

  const attached = await request(
    "PUT",
    `/recipes/${recipeId}`,
    { ...smokeRecipe, imageKey },
    ownerToken,
  );
  check(attached.status === HTTP_OK, `update with an image key returns 200 (got ${attached.status})`);

  const withImage = await request("GET", `/recipes/${recipeId}`);
  const imageUrl = withImage.body.imageUrl as string | undefined;
  check(withImage.body.imageKey === imageKey, "get returns the image key");
  check(
    typeof imageUrl === "string" && imageUrl.startsWith("https://") && imageUrl.endsWith(imageKey),
    "get returns an https image URL that ends with the key",
  );
  if (!imageUrl) return;

  const image = await fetch(imageUrl);
  const bytes = Buffer.from(await image.arrayBuffer());
  check(image.status === HTTP_OK, `the image URL serves the image (got ${image.status})`);
  check(image.headers.get("content-type") === "image/png", "the image is served as image/png");
  check(bytes.equals(png), "the served image is the uploaded file");

  // The bucket itself stays private: only the distribution can read it.
  const direct = await fetch(`${uploadUrl.replace(/\/$/, "")}/${imageKey}`);
  await direct.text();
  check(
    direct.status === HTTP_FORBIDDEN,
    `a direct read of the bucket returns 403 (got ${direct.status})`,
  );
};

/** The custom domain serves the same API. It is the address that the site calls. */
const customDomainCheck = async (): Promise<void> => {
  if (apiBaseUrl === apiUrl) {
    console.log("skip custom domain check: API_BASE_URL is not set");
    return;
  }
  let status = 0;
  let allowOrigin: string | null = null;
  for (let attempt = 1; attempt <= DOMAIN_ATTEMPTS; attempt += 1) {
    try {
      const response = await fetch(`${apiBaseUrl}/recipes?pageSize=1`);
      await response.text();
      status = response.status;
      allowOrigin = response.headers.get("access-control-allow-origin");
      if (status === HTTP_OK) break;
    } catch {
      // The name does not resolve yet, or the domain has no endpoint yet.
    }
    if (attempt < DOMAIN_ATTEMPTS) await sleep(DOMAIN_RETRY_MS);
  }
  check(status === HTTP_OK, `the custom domain ${apiBaseUrl} serves the list (got ${status})`);
  check(allowOrigin === "*", "the custom domain answers with the CORS header");
};

const main = async (): Promise<void> => {
  let recipeId: string | undefined;
  let deleted = false;

  try {
    // 1. Create a distinctive recipe as the first user.
    const created = await request("POST", "/recipes", smokeRecipe, ownerToken);
    check(created.status === HTTP_CREATED, `create returns 201 (got ${created.status})`);
    recipeId = created.body.recipeId as string | undefined;
    check(typeof recipeId === "string", "create returns a recipeId");
    if (!recipeId) throw new Error("cannot continue without a recipeId");

    // 2. Get it with no token: reads are public. The embedding is absent, and
    //    the recipe names its owner.
    const fetched = await request("GET", `/recipes/${recipeId}`);
    check(fetched.status === HTTP_OK, `get returns 200 with no token (got ${fetched.status})`);
    check(fetched.allowOrigin === "*", "get carries the CORS header");
    check(!("embedding" in fetched.body), "get response has no embedding field");
    check(fetched.body.name === smokeRecipe.name, "get returns the stored name");
    check(typeof fetched.body.ownerId === "string", "get returns the owner id");
    check(fetched.body.ownerName === "CI Cook", "get returns the display name of the owner");
    check(fetched.body.ratingCount === 0, "a new recipe has no ratings");
    check(typeof fetched.body.createdAt === "string", "get returns the creation time");

    // 2b. Every protected route rejects a request with no token. Checked here
    // deterministically because the Schemathesis run excludes ignored_auth.
    await anonymousWriteChecks(recipeId);
    const badToken = await request("POST", "/recipes", smokeRecipe, "not-a-token");
    check(
      badToken.status === HTTP_UNAUTHORIZED,
      `create with an invalid token returns 401 (got ${badToken.status})`,
    );
    await corsChecks(recipeId);

    // 3. Search with a paraphrase sharing no keywords with the recipe text.
    //    The request asks for the largest page: see paraphraseSearchRequest.
    const search = await request("POST", "/recipes/search", paraphraseSearchRequest());
    check(search.status === HTTP_OK, `search returns 200 with no token (got ${search.status})`);
    const results = (search.body.results ?? []) as SearchResult[];
    const match = results.find((result) => result.recipeId === recipeId);
    check(match !== undefined, "semantic search finds the created recipe");
    check(
      (match?.similarity ?? 0) > SIMILARITY_THRESHOLD,
      `similarity ${match?.similarity ?? "n/a"} is above the ${SIMILARITY_THRESHOLD} threshold`,
    );
    const sorted = results.every(
      (result, index) => index === 0 || results[index - 1]!.similarity >= result.similarity,
    );
    check(sorted, "results are sorted by similarity descending");
    const matchFields = (match ?? {}) as Record<string, unknown>;
    check(matchFields.ownerName === "CI Cook", "a search result names the owner of the recipe");
    check(matchFields.ratingCount === 0, "a search result carries the rating count");

    // 3b. Search pagination: a one-result page plus a cursor walk whenever
    // more matches exist in this environment.
    const searchPageOne = await request("POST", "/recipes/search", {
      query: "hot and hearty poultry dish",
      topK: 1,
    });
    check(searchPageOne.status === HTTP_OK, `paged search returns 200 (got ${searchPageOne.status})`);
    const searchPageOneResults = (searchPageOne.body.results ?? []) as SearchResult[];
    check(searchPageOneResults.length <= 1, "search honors topK=1 as the page size");
    if (typeof searchPageOne.body.nextCursor === "string") {
      const searchPageTwo = await request("POST", "/recipes/search", {
        query: "hot and hearty poultry dish",
        topK: 1,
        cursor: searchPageOne.body.nextCursor,
      });
      check(searchPageTwo.status === HTTP_OK, `search page 2 returns 200 (got ${searchPageTwo.status})`);
      const searchPageTwoResults = (searchPageTwo.body.results ?? []) as SearchResult[];
      check(
        searchPageTwoResults[0]?.recipeId !== searchPageOneResults[0]?.recipeId,
        "search page 2 starts after page 1",
      );
    }

    // 4. Search with the cuisine filter and assert only that cuisine returns.
    const filtered = await request("POST", "/recipes/search", {
      query: "something spicy",
      cuisine: "mexican",
      topK: 5,
    });
    check(filtered.status === HTTP_OK, `filtered search returns 200 (got ${filtered.status})`);
    const filteredResults = (filtered.body.results ?? []) as SearchResult[];
    check(
      filteredResults.every((result) => result.cuisine === "mexican"),
      "cuisine filter returns only mexican recipes",
    );

    // 4a. Time, servings, and cuisine-list filters. These run after step 3
    //     found the recipe: the index is eventually consistent, so an
    //     "absent" check that ran first would pass for the wrong reason.
    //     This is also the only proof that DynamoDB accepts the expressions;
    //     the unit tests pin only the strings that the handler sends.
    //     The probes are independent read-only searches, so they run together.
    const smokeRecipeId = recipeId;
    const probeRuns = await Promise.all(
      FILTER_PROBES.map(async (probe) => ({
        probe,
        response: await request("POST", "/recipes/search", probeSearchRequest(probe)),
      })),
    );
    for (const { probe, response } of probeRuns) {
      // Without this check, a failed request (no results field) gives an empty
      // result list, and every "removes" probe would pass for the wrong reason.
      check(
        response.status === HTTP_OK,
        `${probe.name}: search returns 200 (got ${response.status})`,
      );
      const probeResults = (response.body.results ?? []) as SearchResult[];
      for (const { label, ok } of evaluateProbe(probe, probeResults, smokeRecipeId)) {
        check(ok, label);
      }
    }

    const conflict = await request("POST", "/recipes/search", conflictingCuisineFilters);
    check(
      conflict.status === HTTP_BAD_REQUEST,
      `conflicting cuisine filters return 400 (got ${conflict.status})`,
    );
    check(
      conflict.body.error === CUISINE_CONFLICT_MESSAGE,
      "conflicting cuisine filters name the three fields",
    );

    // 4b. List endpoint: page sizing, no embeddings, cursor walk, bad cursor.
    const listPage = await request("GET", "/recipes?pageSize=1");
    check(listPage.status === HTTP_OK, `list returns 200 with no token (got ${listPage.status})`);
    const listItems = (listPage.body.items ?? []) as { recipeId?: string }[];
    check(Array.isArray(listPage.body.items), "list returns an items array");
    check(listItems.length === 1, "list honors pageSize=1");
    check(
      listItems.every((item) => !("embedding" in item)),
      "list items have no embedding field",
    );
    check(
      listItems.every((item) => typeof (item as Record<string, unknown>).ratingCount === "number"),
      "list items carry the rating count",
    );
    if (typeof listPage.body.nextCursor === "string") {
      const listPageTwo = await request(
        "GET",
        `/recipes?pageSize=1&cursor=${encodeURIComponent(listPage.body.nextCursor)}`,
      );
      check(listPageTwo.status === HTTP_OK, `list page 2 returns 200 (got ${listPageTwo.status})`);
      const listPageTwoItems = (listPageTwo.body.items ?? []) as { recipeId?: string }[];
      check(
        listPageTwoItems[0]?.recipeId !== listItems[0]?.recipeId,
        "list page 2 starts after page 1",
      );
    }
    const badCursor = await request("GET", "/recipes?cursor=not-a-valid-cursor");
    check(
      badCursor.status === HTTP_BAD_REQUEST,
      `invalid list cursor returns 400 (got ${badCursor.status})`,
    );

    // 5. The owner updates the recipe.
    const updated = await request(
      "PUT",
      `/recipes/${recipeId}`,
      {
        ...smokeRecipe,
        description:
          "A fiery, slow-simmered chicken stew with chipotle peppers, charred tomatoes, and a touch of cocoa.",
      },
      ownerToken,
    );
    check(updated.status === HTTP_OK, `update by the owner returns 200 (got ${updated.status})`);

    // 5a. Another signed-in user cannot change or delete it.
    const foreignUpdate = await request("PUT", `/recipes/${recipeId}`, smokeRecipe, guestToken);
    check(
      foreignUpdate.status === HTTP_FORBIDDEN,
      `update by another user returns 403 (got ${foreignUpdate.status})`,
    );
    const foreignDelete = await request("DELETE", `/recipes/${recipeId}`, undefined, guestToken);
    check(
      foreignDelete.status === HTTP_FORBIDDEN,
      `delete by another user returns 403 (got ${foreignDelete.status})`,
    );

    // 6. Update a random id and assert 404 (the conditional write at work).
    const ghost = await request("PUT", `/recipes/${randomUUID()}`, smokeRecipe, ownerToken);
    check(
      ghost.status === HTTP_NOT_FOUND,
      `update of a missing recipe returns 404 (got ${ghost.status})`,
    );

    // 6a. The recipes of a user: the owner has this one, the other user has none.
    const mine = await request("GET", "/me/recipes", undefined, ownerToken);
    check(mine.status === HTTP_OK, `own recipes returns 200 (got ${mine.status})`);
    const mineItems = (mine.body.items ?? []) as { recipeId?: string }[];
    check(
      mineItems.some((item) => item.recipeId === recipeId),
      "own recipes of the owner has the smoke recipe",
    );
    const theirs = await request("GET", "/me/recipes", undefined, guestToken);
    const theirItems = (theirs.body.items ?? []) as { recipeId?: string }[];
    check(
      theirItems.every((item) => item.recipeId !== recipeId),
      "own recipes of another user does not have it",
    );

    // 6b. Community features and the image upload. Each group works on the
    //     same recipe and checks totals in order, so the groups run in turn.
    await commentChecks(recipeId);
    await ratingChecks(recipeId);
    await uploadChecks(recipeId);
    await browseChecks();

    // 7. The owner deletes it.
    const removed = await request("DELETE", `/recipes/${recipeId}`, undefined, ownerToken);
    check(removed.status === HTTP_OK, `delete by the owner returns 200 (got ${removed.status})`);
    deleted = removed.status === HTTP_OK;
    const gone = await request("GET", `/recipes/${recipeId}`);
    check(gone.status === HTTP_NOT_FOUND, `get of a deleted recipe returns 404 (got ${gone.status})`);
  } finally {
    // Best-effort cleanup if an assertion threw before the delete step.
    if (recipeId && !deleted) {
      await request("DELETE", `/recipes/${recipeId}`, undefined, ownerToken).catch(() => undefined);
    }
  }

  await customDomainCheck();

  // The GraphQL leg runs after the REST leg so its paraphrase search cannot
  // match the (already deleted) REST smoke recipe.
  await graphqlChecks();

  if (failures > 0) {
    console.error(`Smoke test failed: ${failures} assertion(s) did not hold`);
    process.exit(1);
  }
  console.log("Smoke test passed");
};

await main();
