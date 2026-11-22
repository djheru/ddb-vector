/**
 * End-to-end sanity checks against a deployed environment. Runs in the
 * pipeline's ValidateDev step; the VectorIndex custom resource has already
 * blocked the deployment until the index was ACTIVE, so there are no waits,
 * sleeps, or readiness retries here by design.
 *
 * Usage: API_URL=https://... API_KEY=... GRAPHQL_URL=https://... \
 *        GRAPHQL_API_KEY=... npx tsx scripts/smoke.ts
 */
import { randomUUID } from "node:crypto";
import type { RecipeInput } from "../functions/shared/types";

const requireEnv = (name: string): string => {
  const value = process.env[name];
  if (!value) {
    console.error(`Missing required environment variable ${name}`);
    process.exit(1);
  }
  return value;
};

const apiUrl = requireEnv("API_URL").replace(/\/$/, "");
const apiKey = requireEnv("API_KEY");
const graphqlUrl = requireEnv("GRAPHQL_URL");
const graphqlApiKey = requireEnv("GRAPHQL_API_KEY");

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
}

const request = async (method: string, path: string, payload?: unknown): Promise<ApiResult> => {
  const response = await fetch(`${apiUrl}${path}`, {
    method,
    headers: { "Content-Type": "application/json", "x-api-key": apiKey },
    ...(payload !== undefined && { body: JSON.stringify(payload) }),
  });
  const text = await response.text();
  let body: Record<string, unknown> = {};
  try {
    body = JSON.parse(text) as Record<string, unknown>;
  } catch {
    body = { raw: text };
  }
  return { status: response.status, body };
};

// The filter checks search at exactly these values, so the smoke recipe sits on
// the boundary of every range filter.
const SMOKE_CUISINE = "mexican";
const SMOKE_PREP_TIME_MINUTES = 15;
const SMOKE_COOK_TIME_MINUTES = 45;
const SMOKE_SERVINGS = 4;
const OTHER_CUISINE = "thai";
const PARAPHRASE_QUERY = "hot and hearty poultry dish";
// The largest page (topK maximum), so a matching recipe is not cut off by paging.
const FILTER_CHECK_PAGE_SIZE = 25;
const CUISINE_CONFLICT_MESSAGE = "Use only one of cuisine, cuisines, excludeCuisines";

// Distinctive on purpose; the search step paraphrases it with no shared keywords.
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

interface SearchResult {
  recipeId: string;
  cuisine?: string;
  prepTimeMinutes?: number;
  cookTimeMinutes?: number;
  servings?: number;
  similarity: number;
}

// Filters at the smoke recipe's exact values: the recipe must stay in the
// results. The REST body and the GraphQL variables use the same field names.
const exactValueFilters = {
  query: PARAPHRASE_QUERY,
  cuisines: [SMOKE_CUISINE, OTHER_CUISINE],
  maxPrepTimeMinutes: SMOKE_PREP_TIME_MINUTES,
  maxCookTimeMinutes: SMOKE_COOK_TIME_MINUTES,
  minServings: SMOKE_SERVINGS,
  topK: FILTER_CHECK_PAGE_SIZE,
};

// One minute below the recipe's prep time: the recipe must leave the results.
const belowPrepTimeFilters = {
  ...exactValueFilters,
  maxPrepTimeMinutes: SMOKE_PREP_TIME_MINUTES - 1,
};

const excludeSmokeCuisineFilters = {
  query: PARAPHRASE_QUERY,
  excludeCuisines: [SMOKE_CUISINE],
  topK: FILTER_CHECK_PAGE_SIZE,
};

const conflictingCuisineFilters = {
  query: "stew",
  cuisine: SMOKE_CUISINE,
  cuisines: [SMOKE_CUISINE],
};

// A result with a missing number fails: a range filter never matches an item
// that lacks the attribute, so such a result means the filter did not apply.
const satisfiesExactValueFilters = (result: SearchResult): boolean =>
  (result.cuisine === SMOKE_CUISINE || result.cuisine === OTHER_CUISINE) &&
  typeof result.prepTimeMinutes === "number" &&
  result.prepTimeMinutes <= SMOKE_PREP_TIME_MINUTES &&
  typeof result.cookTimeMinutes === "number" &&
  result.cookTimeMinutes <= SMOKE_COOK_TIME_MINUTES &&
  typeof result.servings === "number" &&
  result.servings >= SMOKE_SERVINGS;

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

    // 3. Paraphrase search finds it through the same vector index.
    const search = await graphql(SEARCH_RECIPES_QUERY, { query: "hot and hearty poultry dish" });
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
    const searchWithFilters = async (
      variables: Record<string, unknown>,
    ): Promise<{ result: GraphqlResult; results: SearchResult[] }> => {
      const result = await graphql(SEARCH_WITH_FILTERS_QUERY, variables);
      const output = result.data.searchRecipes as { results?: SearchResult[] } | null | undefined;
      return { result, results: output?.results ?? [] };
    };

    const exact = await searchWithFilters(exactValueFilters);
    check(exact.result.errors.length === 0, "graphql filtered search returns no errors");
    check(
      exact.results.some((result) => result.recipeId === recipeId),
      "graphql filters at the recipe's exact values keep it",
    );
    check(
      exact.results.every(satisfiesExactValueFilters),
      "graphql every result satisfies all four filters",
    );

    const below = await searchWithFilters(belowPrepTimeFilters);
    check(below.result.errors.length === 0, "graphql search below the prep time returns no errors");
    check(
      below.results.every((result) => result.recipeId !== recipeId),
      "graphql a max prep time below the recipe's removes it",
    );

    const excluded = await searchWithFilters(excludeSmokeCuisineFilters);
    check(excluded.result.errors.length === 0, "graphql excludeCuisines search returns no errors");
    check(
      excluded.results.every((result) => result.cuisine !== SMOKE_CUISINE),
      "graphql excludeCuisines returns no mexican recipe",
    );

    const conflict = await searchWithFilters(conflictingCuisineFilters);
    check(
      conflict.result.errors[0]?.errorType === "ValidationError",
      `graphql conflicting cuisine filters yield errorType ValidationError (got ${conflict.result.errors[0]?.errorType ?? "none"})`,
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

const main = async (): Promise<void> => {
  let recipeId: string | undefined;
  let deleted = false;

  try {
    // 1. Create a distinctive recipe.
    const created = await request("POST", "/recipes", smokeRecipe);
    check(created.status === 201, `create returns 201 (got ${created.status})`);
    recipeId = created.body.recipeId as string | undefined;
    check(typeof recipeId === "string", "create returns a recipeId");
    if (!recipeId) throw new Error("cannot continue without a recipeId");

    // 2. Get it and assert the embedding is absent.
    const fetched = await request("GET", `/recipes/${recipeId}`);
    check(fetched.status === 200, `get returns 200 (got ${fetched.status})`);
    check(!("embedding" in fetched.body), "get response has no embedding field");
    check(fetched.body.name === smokeRecipe.name, "get returns the stored name");

    // 2b. Requests without the API key are rejected by the gateway. Checked
    // here deterministically because the pinned Schemathesis version cannot:
    // its ignored_auth check accepts only 401, while API Gateway rejects
    // missing keys with 403 by design.
    const noKeyResponse = await fetch(`${apiUrl}/recipes/${recipeId}`, { method: "GET" });
    await noKeyResponse.text();
    check(
      noKeyResponse.status === 403,
      `request without api key returns 403 (got ${noKeyResponse.status})`,
    );

    // 3. Search with a paraphrase sharing no keywords with the recipe text.
    const search = await request("POST", "/recipes/search", {
      query: "hot and hearty poultry dish",
    });
    check(search.status === 200, `search returns 200 (got ${search.status})`);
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

    // 3b. Search pagination: a one-result page plus a cursor walk whenever
    // more matches exist in this environment.
    const searchPageOne = await request("POST", "/recipes/search", {
      query: "hot and hearty poultry dish",
      topK: 1,
    });
    check(searchPageOne.status === 200, `paged search returns 200 (got ${searchPageOne.status})`);
    const searchPageOneResults = (searchPageOne.body.results ?? []) as SearchResult[];
    check(searchPageOneResults.length <= 1, "search honors topK=1 as the page size");
    if (typeof searchPageOne.body.nextCursor === "string") {
      const searchPageTwo = await request("POST", "/recipes/search", {
        query: "hot and hearty poultry dish",
        topK: 1,
        cursor: searchPageOne.body.nextCursor,
      });
      check(searchPageTwo.status === 200, `search page 2 returns 200 (got ${searchPageTwo.status})`);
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
    check(filtered.status === 200, `filtered search returns 200 (got ${filtered.status})`);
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
    const exact = await request("POST", "/recipes/search", exactValueFilters);
    check(exact.status === 200, `search with all filters returns 200 (got ${exact.status})`);
    const exactResults = (exact.body.results ?? []) as SearchResult[];
    check(
      exactResults.some((result) => result.recipeId === recipeId),
      "filters at the recipe's exact values keep it",
    );
    check(
      exactResults.every(satisfiesExactValueFilters),
      "every result satisfies all four filters",
    );

    const below = await request("POST", "/recipes/search", belowPrepTimeFilters);
    check(below.status === 200, `search below the prep time returns 200 (got ${below.status})`);
    const belowResults = (below.body.results ?? []) as SearchResult[];
    check(
      belowResults.every((result) => result.recipeId !== recipeId),
      "a max prep time below the recipe's removes it",
    );

    const excluded = await request("POST", "/recipes/search", excludeSmokeCuisineFilters);
    check(excluded.status === 200, `excludeCuisines search returns 200 (got ${excluded.status})`);
    const excludedResults = (excluded.body.results ?? []) as SearchResult[];
    check(
      excludedResults.every((result) => result.cuisine !== SMOKE_CUISINE),
      "excludeCuisines returns no mexican recipe",
    );

    const conflict = await request("POST", "/recipes/search", conflictingCuisineFilters);
    check(
      conflict.status === 400,
      `conflicting cuisine filters return 400 (got ${conflict.status})`,
    );
    check(
      conflict.body.error === CUISINE_CONFLICT_MESSAGE,
      "conflicting cuisine filters name the three fields",
    );

    // 4b. List endpoint: page sizing, no embeddings, cursor walk, bad cursor.
    const listPage = await request("GET", "/recipes?pageSize=1");
    check(listPage.status === 200, `list returns 200 (got ${listPage.status})`);
    const listItems = (listPage.body.items ?? []) as { recipeId?: string }[];
    check(Array.isArray(listPage.body.items), "list returns an items array");
    check(listItems.length === 1, "list honors pageSize=1");
    check(
      listItems.every((item) => !("embedding" in item)),
      "list items have no embedding field",
    );
    if (typeof listPage.body.nextCursor === "string") {
      const listPageTwo = await request(
        "GET",
        `/recipes?pageSize=1&cursor=${encodeURIComponent(listPage.body.nextCursor)}`,
      );
      check(listPageTwo.status === 200, `list page 2 returns 200 (got ${listPageTwo.status})`);
      const listPageTwoItems = (listPageTwo.body.items ?? []) as { recipeId?: string }[];
      check(
        listPageTwoItems[0]?.recipeId !== listItems[0]?.recipeId,
        "list page 2 starts after page 1",
      );
    }
    const badCursor = await request("GET", "/recipes?cursor=not-a-valid-cursor");
    check(badCursor.status === 400, `invalid list cursor returns 400 (got ${badCursor.status})`);

    // 5. Update it and assert 200.
    const updated = await request("PUT", `/recipes/${recipeId}`, {
      ...smokeRecipe,
      description:
        "A fiery, slow-simmered chicken stew with chipotle peppers, charred tomatoes, and a touch of cocoa.",
    });
    check(updated.status === 200, `update returns 200 (got ${updated.status})`);

    // 6. Update a random id and assert 404 (the conditional write at work).
    const ghost = await request("PUT", `/recipes/${randomUUID()}`, smokeRecipe);
    check(ghost.status === 404, `update of a missing recipe returns 404 (got ${ghost.status})`);

    // 7. Delete it.
    const removed = await request("DELETE", `/recipes/${recipeId}`);
    check(removed.status === 200, `delete returns 200 (got ${removed.status})`);
    deleted = removed.status === 200;
  } finally {
    // Best-effort cleanup if an assertion threw before the delete step.
    if (recipeId && !deleted) {
      await request("DELETE", `/recipes/${recipeId}`).catch(() => undefined);
    }
  }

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
