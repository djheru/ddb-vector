# Search Filters Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Recipe search accepts filters for prep time, cook time, servings, and cuisine lists on REST and GraphQL, backed by a new vector index, with no search outage while the index is replaced.

**Architecture:** A pure module validates the filter fields and builds the `SearchConditionExpression`. The search core calls it, binds the filters into the cursor fingerprint, and returns them in the response. The stack renames the vector index to add three Number filter attributes, and makes both search-capable Lambdas depend on the index resource so CloudFormation switches them only after the new index is ACTIVE.

**Tech Stack:** TypeScript (ESM, `strict`, `noUncheckedIndexedAccess`, `verbatimModuleSyntax`), vitest, `aws-sdk-client-mock`, AWS CDK v2 (`aws-cdk-lib` 2.266.0), `@aws-sdk/client-dynamodb` 3.1116.0, API Gateway `SpecRestApi` (OpenAPI 3), AppSync.

**Spec:** `docs/superpowers/specs/2026-11-22-search-filters-design.md`

## Global Constraints

- Work on branch `feature/search-filters`. Never push to `main`: a push to `main` deploys Dev and then Prod.
- Stage files by name. Never run `git add -A` or `git add .`. `bruno/environments/Prod.bru` and `scripts/data/` hold the user's uncommitted work and stay out of every commit.
- End every commit message with the line `Co-Authored-By: Claude <noreply@anthropic.com>`.
- No `any`. Arrow functions. Named constants, no magic numbers. `import type` for type-only imports.
- Do not rename `SearchVectorsCommand` or its fields. Do not upgrade `@aws-sdk/client-dynamodb` or `aws-cdk-lib`.
- Attribute names appear in the expression as literals: `cuisine`, `prepTimeMinutes`, `cookTimeMinutes`, `servings`. Request values go only in `ExpressionAttributeValues`. Never put a request value in the expression string.
- Do not change an IAM statement. Do not loosen an existing assertion in `test/stack.test.ts`.
- Do not change the handlers in `custom-resources/vector-index-handler/`.
- Keep the construct ID `"RecipeEmbeddingIndex"` in `lib/recipe-catalog-stack.ts`. Only `indexName` changes.
- Do not add a sleep, a wait, or a retry to `scripts/smoke.ts` or to the pipeline.
- A handler response change and its `openapi/openapi.yaml` and `graphql/schema.graphql` changes go in the same commit.
- Bounds: list size 1-10; times 0-10080; servings 1-1000. Build messages from the constants.
- Commands: one test file `npx vitest run <path>`; all tests `npm test`; type check `npm run build`.

## Review Focus

1. `maxPrepTimeMinutes: 0` and `maxCookTimeMinutes: 0` are valid and must produce a condition. A truthiness check drops them silently. (Task 1)
2. An empty list (`cuisines: []`) must return 400. It must not run an unfiltered search. (Task 1)
3. The same cuisines in another order, or with duplicates, must give the same expression and the same cursor fingerprint. (Tasks 1 and 2)
4. GraphQL sends `null` for each omitted optional argument. Each `null` must mean "absent": no condition and no 400. (Task 2)
5. A fractional number or a numeric string (`15.5`, `"15"`) must return 400 that names the field, and must not reach DynamoDB. (Task 1)

---

### Task 1: Filter parsing and condition building

**Files:**

- Modify: `functions/shared/types.ts` (constants after `CUISINE_PATTERN` on line 17; interface after `SEARCH_CANDIDATE_POOL_SIZE` on line 54)
- Create: `functions/search-recipes/filters.ts`
- Test: `test/handlers/search-filters.test.ts` (create)

**Interfaces:**

- Consumes: `success`, `validationFailure`, `CoreResult` from `functions/shared/results.ts`; `CUISINE_MIN_LENGTH`, `CUISINE_MAX_LENGTH`, `CUISINE_PATTERN`, `TIME_MINUTES_MIN`, `TIME_MINUTES_MAX`, `SERVINGS_MIN`, `SERVINGS_MAX` from `functions/shared/types.ts`.
- Produces:

```ts
// functions/shared/types.ts
export const CUISINE_FILTER_MIN_ITEMS = 1;
export const CUISINE_FILTER_MAX_ITEMS = 10;

export interface SearchFilters {
  cuisine?: string;
  cuisines?: string[];
  excludeCuisines?: string[];
  maxPrepTimeMinutes?: number;
  maxCookTimeMinutes?: number;
  minServings?: number;
}

// functions/search-recipes/filters.ts
export interface SearchCondition {
  SearchConditionExpression: string;
  ExpressionAttributeValues: Record<string, AttributeValue>; // type from @aws-sdk/client-dynamodb
}
export const parseSearchFilters: (request: Record<string, unknown>) => CoreResult<SearchFilters>;
export const buildSearchCondition: (filters: SearchFilters) => SearchCondition | undefined;
```

- [ ] **Step 1: Create the branch and commit the design and plan**

The spec and this plan are untracked files in the main working tree. Create the branch in place so they come along.

```bash
git switch -c feature/search-filters
git add docs/superpowers/specs/2026-11-22-search-filters-design.md docs/superpowers/plans/2026-11-22-search-filters.md
git commit -m "docs: add search filters design and plan" -m "Co-Authored-By: Claude <noreply@anthropic.com>"
```

- [ ] **Step 2: Write the failing test** in `test/handlers/search-filters.test.ts`

```ts
import { describe, expect, it } from "vitest";
import { buildSearchCondition, parseSearchFilters } from "../../functions/search-recipes/filters";
import type { SearchFilters } from "../../functions/shared/types";

const CUISINE_FORMAT = "must match the recipe cuisine format";
const TIME_RANGE = "must be an integer in range 0-10080";
const SERVINGS_RANGE = "must be an integer in range 1-1000";

const parsed = (request: Record<string, unknown>): SearchFilters => {
  const result = parseSearchFilters(request);
  if (!result.ok) throw new Error(`expected success, got: ${result.message}`);
  return result.value;
};

const failureMessage = (request: Record<string, unknown>): string => {
  const result = parseSearchFilters(request);
  if (result.ok) throw new Error("expected a validation failure");
  expect(result.kind).toBe("validation");
  return result.message;
};

describe("parseSearchFilters", () => {
  it("returns an empty object when no filter is supplied", () => {
    expect(parsed({ query: "stew", topK: 3 })).toEqual({});
  });

  it("returns only the supplied filters", () => {
    expect(parsed({ cuisine: "mexican" })).toEqual({ cuisine: "mexican" });
    expect(
      parsed({ cuisines: ["thai"], maxPrepTimeMinutes: 15, maxCookTimeMinutes: 20, minServings: 4 }),
    ).toEqual({ cuisines: ["thai"], maxPrepTimeMinutes: 15, maxCookTimeMinutes: 20, minServings: 4 });
  });

  it("removes duplicates from lists and sorts them", () => {
    expect(parsed({ cuisines: ["thai", "mexican", "thai"] })).toEqual({ cuisines: ["mexican", "thai"] });
    expect(parsed({ excludeCuisines: ["thai", "greek"] })).toEqual({ excludeCuisines: ["greek", "thai"] });
  });

  it("accepts the boundary values, including zero", () => {
    const bounds = { maxPrepTimeMinutes: 0, maxCookTimeMinutes: 10080, minServings: 1 };
    expect(parsed(bounds)).toEqual(bounds);
    expect(parsed({ minServings: 1000 })).toEqual({ minServings: 1000 });
  });

  it("rejects more than one cuisine field", () => {
    for (const request of [
      { cuisine: "thai", cuisines: ["thai"] },
      { cuisine: "thai", excludeCuisines: ["greek"] },
      { cuisines: ["thai"], excludeCuisines: ["greek"] },
    ]) {
      expect(failureMessage(request)).toBe("Use only one of cuisine, cuisines, excludeCuisines");
    }
  });

  it("rejects empty, oversized, and non-array lists and names the field", () => {
    const tooMany = Array.from({ length: 11 }, () => "thai");
    for (const field of ["cuisines", "excludeCuisines"]) {
      for (const value of [[], tooMany, "thai", null]) {
        expect(failureMessage({ [field]: value })).toBe(`${field} must be an array of 1-10 cuisines`);
      }
    }
  });

  it("rejects a list entry that is not a valid cuisine and names its index", () => {
    expect(failureMessage({ cuisines: ["thai", "x"] })).toBe(`cuisines[1] ${CUISINE_FORMAT}`);
    expect(failureMessage({ excludeCuisines: [7] })).toBe(`excludeCuisines[0] ${CUISINE_FORMAT}`);
    expect(failureMessage({ cuisines: ["thai) OR (cuisine = :x"] })).toBe(`cuisines[0] ${CUISINE_FORMAT}`);
  });

  it("rejects numbers that are fractional, strings, null, or out of range", () => {
    const cases: [string, unknown, string][] = [
      ["maxPrepTimeMinutes", 15.5, TIME_RANGE],
      ["maxPrepTimeMinutes", "15", TIME_RANGE],
      ["maxPrepTimeMinutes", -1, TIME_RANGE],
      ["maxCookTimeMinutes", 10081, TIME_RANGE],
      ["maxCookTimeMinutes", null, TIME_RANGE],
      ["minServings", 0, SERVINGS_RANGE],
      ["minServings", 1001, SERVINGS_RANGE],
    ];
    for (const [field, value, range] of cases) {
      expect(failureMessage({ [field]: value })).toBe(`${field} ${range}`);
    }
  });

  it("keeps the existing rule for the single cuisine field", () => {
    expect(failureMessage({ cuisine: "x" })).toBe(`cuisine ${CUISINE_FORMAT}`);
    expect(failureMessage({ cuisine: 5 })).toBe(`cuisine ${CUISINE_FORMAT}`);
  });
});

describe("buildSearchCondition", () => {
  it("returns undefined when there is no filter", () => {
    expect(buildSearchCondition({})).toBeUndefined();
  });

  it("keeps the equality form for the single cuisine filter", () => {
    expect(buildSearchCondition({ cuisine: "mexican" })).toEqual({
      SearchConditionExpression: "cuisine = :cuisine",
      ExpressionAttributeValues: { ":cuisine": { S: "mexican" } },
    });
  });

  it("builds IN for cuisines and NOT IN for excludeCuisines", () => {
    expect(buildSearchCondition({ cuisines: ["mexican", "thai"] })).toEqual({
      SearchConditionExpression: "cuisine IN (:cuisine0, :cuisine1)",
      ExpressionAttributeValues: { ":cuisine0": { S: "mexican" }, ":cuisine1": { S: "thai" } },
    });
    expect(buildSearchCondition({ excludeCuisines: ["greek"] })).toEqual({
      SearchConditionExpression: "NOT (cuisine IN (:excluded0))",
      ExpressionAttributeValues: { ":excluded0": { S: "greek" } },
    });
  });

  it("builds a range condition for each number filter, including zero", () => {
    expect(buildSearchCondition({ maxPrepTimeMinutes: 0 })).toEqual({
      SearchConditionExpression: "prepTimeMinutes <= :maxPrepTimeMinutes",
      ExpressionAttributeValues: { ":maxPrepTimeMinutes": { N: "0" } },
    });
    expect(buildSearchCondition({ maxCookTimeMinutes: 20 })).toEqual({
      SearchConditionExpression: "cookTimeMinutes <= :maxCookTimeMinutes",
      ExpressionAttributeValues: { ":maxCookTimeMinutes": { N: "20" } },
    });
    expect(buildSearchCondition({ minServings: 4 })).toEqual({
      SearchConditionExpression: "servings >= :minServings",
      ExpressionAttributeValues: { ":minServings": { N: "4" } },
    });
  });

  it("joins all conditions with AND in a fixed order", () => {
    expect(
      buildSearchCondition({
        minServings: 4,
        maxCookTimeMinutes: 20,
        maxPrepTimeMinutes: 15,
        cuisines: ["thai", "vietnamese"],
      }),
    ).toEqual({
      SearchConditionExpression:
        "cuisine IN (:cuisine0, :cuisine1) AND prepTimeMinutes <= :maxPrepTimeMinutes AND cookTimeMinutes <= :maxCookTimeMinutes AND servings >= :minServings",
      ExpressionAttributeValues: {
        ":cuisine0": { S: "thai" },
        ":cuisine1": { S: "vietnamese" },
        ":maxPrepTimeMinutes": { N: "15" },
        ":maxCookTimeMinutes": { N: "20" },
        ":minServings": { N: "4" },
      },
    });
  });
});
```

- [ ] **Step 3: Run the test to verify it fails**

Run: `npx vitest run test/handlers/search-filters.test.ts`
Expected: FAIL. The module `functions/search-recipes/filters` does not exist.

- [ ] **Step 4: Add the constants and `SearchFilters` to `functions/shared/types.ts`**

Use the exact declarations in the Interfaces block.

- [ ] **Step 5: Implement `parseSearchFilters` and `buildSearchCondition` in `functions/search-recipes/filters.ts`**

Rules that the signatures and tests do not state:

- `undefined` means "absent". Every other wrong type, including `null`, is a validation failure.
- Test for presence with `!== undefined`. Never use truthiness: `0` is a valid max time.
- Check order in `parseSearchFilters`: (1) more than one of `cuisine`, `cuisines`, `excludeCuisines` is defined; (2) `cuisine`; (3) `cuisines`; (4) `excludeCuisines`; (5) `maxPrepTimeMinutes`; (6) `maxCookTimeMinutes`; (7) `minServings`. Return the first failure.
- The list size check uses the raw list length, before duplicates are removed.
- Normalize a list with `[...new Set(list)].sort()`.
- The result object holds only the keys that the caller supplied.
- Condition order in `buildSearchCondition`: `cuisine`, `cuisines`, `excludeCuisines`, `maxPrepTimeMinutes`, `maxCookTimeMinutes`, `minServings`. Join with `" AND "`.
- A cuisine item is valid when it is a string of `CUISINE_MIN_LENGTH`-`CUISINE_MAX_LENGTH` characters that matches `CUISINE_PATTERN`.

- [ ] **Step 6: Run the test to verify it passes**

Run: `npx vitest run test/handlers/search-filters.test.ts`
Expected: PASS, 14 tests.

Run: `npm run build`
Expected: exit code 0, no output from `tsc`.

- [ ] **Step 7: Commit**

```bash
git add functions/shared/types.ts functions/search-recipes/filters.ts test/handlers/search-filters.test.ts
git commit -m "feat: add search filter parsing and condition building" -m "Co-Authored-By: Claude <noreply@anthropic.com>"
```

---

### Task 2: Search core, cursor fingerprint, both contracts, AppSync registry

**Files:**

- Modify: `functions/shared/pagination.ts` (`searchFingerprint`, lines 22-34)
- Modify: `functions/search-recipes/core.ts`
- Modify: `functions/appsync/index.ts:33-44`
- Modify: `openapi/openapi.yaml` (`/recipes/search` at line 294, `SearchInput`, `SearchResponse` at line 601)
- Modify: `graphql/schema.graphql` (`SearchOutput` at line 46, `searchRecipes` at line 83)
- Modify: `CLAUDE.md:18`, `SPEC.md` (Section 2 item 8, Section 8.6, Section 17, new Section 18), `README.md`
- Test: `test/handlers/pagination.test.ts`, `test/handlers/search-recipes.test.ts`, `test/handlers/appsync.test.ts`

**Interfaces:**

- Consumes: `parseSearchFilters`, `buildSearchCondition`, `SearchFilters` from Task 1.
- Produces:

```ts
// functions/shared/pagination.ts
export const searchFingerprint: (query: string, filters: SearchFilters) => string; // 16 hex characters

// functions/search-recipes/core.ts
export interface SearchRecipesOutput extends SearchFilters {
  query: string;
  results: SearchResultShape[];
  nextCursor?: string;
}
```

- [ ] **Step 1: Make `functions/shared/pagination.ts` editable**

Line 31 holds a literal NUL byte inside the string. The Edit and Write tools refuse the file. Replace the byte with the escape `\0`, which has the same runtime value.

```bash
perl -pi -e 's/\x00/\\0/' functions/shared/pagination.ts
LC_ALL=C tr -cd '\000' < functions/shared/pagination.ts | wc -c
npx vitest run test/handlers/pagination.test.ts
```

Expected: the byte count is `0`, and the pagination tests PASS.

- [ ] **Step 2: Write the failing tests**

In `test/handlers/pagination.test.ts`, add `import type { SearchFilters } from "../../functions/shared/types";` and replace the test `binds the fingerprint to both query and cuisine` with:

```ts
it("binds the fingerprint to the query and every filter", () => {
  const base = searchFingerprint("spicy stew", {});
  expect(base).toMatch(/^[0-9a-f]{16}$/);
  expect(searchFingerprint("spicy stew", {})).toBe(base);
  expect(searchFingerprint("mild stew", {})).not.toBe(base);

  const variants: SearchFilters[] = [
    { cuisine: "mexican" },
    { cuisines: ["mexican"] },
    { excludeCuisines: ["mexican"] },
    { maxPrepTimeMinutes: 15 },
    { maxCookTimeMinutes: 15 },
    { minServings: 15 },
    { maxPrepTimeMinutes: 0 },
  ];
  const fingerprints = variants.map((filters) => searchFingerprint("spicy stew", filters));
  expect(new Set([base, ...fingerprints]).size).toBe(variants.length + 1);
});
```

In `test/handlers/search-recipes.test.ts`, add `parseBody` to the `./helpers` import and add these tests inside the `describe`:

```ts
it("sends one combined SearchConditionExpression for several filters", async () => {
  ddbMock.on(SearchVectorsCommand).resolves({ SearchResults: [] });

  await handler(
    apiEvent({
      body: {
        query: "stew",
        cuisines: ["vietnamese", "thai"],
        maxPrepTimeMinutes: 15,
        maxCookTimeMinutes: 20,
        minServings: 4,
      },
    }),
  );

  const input = ddbMock.commandCalls(SearchVectorsCommand)[0]!.args[0].input;
  expect(input.SearchConditionExpression).toBe(
    "cuisine IN (:cuisine0, :cuisine1) AND prepTimeMinutes <= :maxPrepTimeMinutes AND cookTimeMinutes <= :maxCookTimeMinutes AND servings >= :minServings",
  );
  expect(input.ExpressionAttributeValues).toEqual({
    ":cuisine0": { S: "thai" },
    ":cuisine1": { S: "vietnamese" },
    ":maxPrepTimeMinutes": { N: "15" },
    ":maxCookTimeMinutes": { N: "20" },
    ":minServings": { N: "4" },
  });
});

it("returns each supplied filter, with lists normalized", async () => {
  ddbMock.on(SearchVectorsCommand).resolves({ SearchResults: [] });

  const response = await handler(
    apiEvent({
      body: { query: "stew", excludeCuisines: ["thai", "greek", "thai"], maxPrepTimeMinutes: 0 },
    }),
  );

  expect(response.statusCode).toBe(200);
  expect(parseBody(response.body)).toEqual({
    query: "stew",
    excludeCuisines: ["greek", "thai"],
    maxPrepTimeMinutes: 0,
    results: [],
  });
});

it("rejects an invalid filter with 400 before calling Bedrock", async () => {
  const response = await handler(
    apiEvent({ body: { query: "stew", cuisine: "thai", cuisines: ["thai"] } }),
  );

  expect(response.statusCode).toBe(400);
  expect(parseBody(response.body)).toEqual({
    error: "Use only one of cuisine, cuisines, excludeCuisines",
  });
  expect(bedrockMock.commandCalls(InvokeModelCommand)).toHaveLength(0);
});

it("binds the cursor to the filters, independent of list order", async () => {
  ddbMock.on(SearchVectorsCommand).resolves({ SearchResults: pool(5) });
  const filters = { cuisines: ["thai", "mexican"], maxPrepTimeMinutes: 30 };

  const first = parseSearchBody(
    (await handler(apiEvent({ body: { query: "stew", topK: 2, ...filters } }))).body,
  );
  expect(first.nextCursor).toBeDefined();

  const reordered = await handler(
    apiEvent({
      body: {
        query: "stew",
        topK: 2,
        cuisines: ["mexican", "thai", "thai"],
        maxPrepTimeMinutes: 30,
        cursor: first.nextCursor,
      },
    }),
  );
  expect(reordered.statusCode).toBe(200);
  expect(parseSearchBody(reordered.body).results.map((result) => result.name)).toEqual([
    "Recipe 2",
    "Recipe 3",
  ]);

  const changed = await handler(
    apiEvent({
      body: { query: "stew", topK: 2, ...filters, maxPrepTimeMinutes: 31, cursor: first.nextCursor },
    }),
  );
  expect(changed.statusCode).toBe(400);

  const dropped = await handler(
    apiEvent({
      body: { query: "stew", topK: 2, cuisines: filters.cuisines, cursor: first.nextCursor },
    }),
  );
  expect(dropped.statusCode).toBe(400);
});
```

In `test/handlers/appsync.test.ts`, add these tests after `passes the cuisine inline filter through Query.searchRecipes`:

```ts
it("treats null for every optional search argument as absent", async () => {
  bedrockMock.on(InvokeModelCommand).resolves(embeddingResponse([0.5, -0.25]));
  ddbMock.on(SearchVectorsCommand).resolves({ SearchResults: [] });

  const data = dataOf(
    await invoke("Query", "searchRecipes", {
      query: "something spicy",
      cuisine: null,
      cuisines: null,
      excludeCuisines: null,
      maxPrepTimeMinutes: null,
      maxCookTimeMinutes: null,
      minServings: null,
      topK: null,
      cursor: null,
    }),
  );

  expect(data).toEqual({ query: "something spicy", results: [] });
  const input = ddbMock.commandCalls(SearchVectorsCommand)[0]!.args[0].input;
  expect(input.SearchConditionExpression).toBeUndefined();
});

it("passes the new filters through Query.searchRecipes", async () => {
  bedrockMock.on(InvokeModelCommand).resolves(embeddingResponse([0.5, -0.25]));
  ddbMock.on(SearchVectorsCommand).resolves({ SearchResults: [] });

  await invoke("Query", "searchRecipes", { query: "something spicy", cuisines: ["thai", "mexican"] });
  await invoke("Query", "searchRecipes", {
    query: "something spicy",
    excludeCuisines: ["mexican"],
    maxPrepTimeMinutes: 15,
    maxCookTimeMinutes: 20,
    minServings: 2,
  });

  const calls = ddbMock.commandCalls(SearchVectorsCommand);
  expect(calls[0]!.args[0].input.SearchConditionExpression).toBe("cuisine IN (:cuisine0, :cuisine1)");
  expect(calls[1]!.args[0].input.SearchConditionExpression).toBe(
    "NOT (cuisine IN (:excluded0)) AND prepTimeMinutes <= :maxPrepTimeMinutes AND cookTimeMinutes <= :maxCookTimeMinutes AND servings >= :minServings",
  );
});

it("returns a ValidationError envelope for conflicting cuisine arguments", async () => {
  const error = errorOf(
    await invoke("Query", "searchRecipes", { query: "stew", cuisine: "thai", cuisines: ["thai"] }),
  );

  expect(error.type).toBe("ValidationError");
  expect(error.message).toBe("Use only one of cuisine, cuisines, excludeCuisines");
});
```

- [ ] **Step 3: Run the tests to verify they fail**

Run: `npx vitest run test/handlers/pagination.test.ts test/handlers/search-recipes.test.ts test/handlers/appsync.test.ts`
Expected: FAIL in the eight new or replaced tests, except `treats null for every optional search argument as absent`. That test passes now and must still pass after Step 6. It guards Review Focus item 4.

- [ ] **Step 4: Replace `searchFingerprint` in `functions/shared/pagination.ts`**

The canonical form is a JSON array with fixed positions, so key order cannot change the hash. Callers pass lists already normalized by `parseSearchFilters`. Update the doc comment to say "the query and filters".

```ts
export const searchFingerprint = (query: string, filters: SearchFilters): string =>
  createHash("sha256")
    .update(
      JSON.stringify([
        query,
        filters.cuisine ?? null,
        filters.cuisines ?? null,
        filters.excludeCuisines ?? null,
        filters.maxPrepTimeMinutes ?? null,
        filters.maxCookTimeMinutes ?? null,
        filters.minServings ?? null,
      ]),
    )
    .digest("hex")
    .slice(0, FINGERPRINT_LENGTH);
```

- [ ] **Step 5: Wire the filters into `functions/search-recipes/core.ts`**

- Change `SearchRecipesOutput` to the shape in the Interfaces block.
- Keep the `query` check first. Replace the inline `cuisine` check (lines 67-75) with a call to `parseSearchFilters(request)`. Return its failure unchanged.
- Call `searchFingerprint(query, filters)`.
- Replace the conditional spread on lines 117-120 with `...buildSearchCondition(filters)`.
- In `logInfo`, replace `cuisine` with `filters`.
- Return `success({ query, ...filters, results, ...(hasMore && { nextCursor: ... }) })`.
- Remove the imports that are now unused. Update the comment on lines 81-83 to say "query and filters".

- [ ] **Step 6: Pass the new arguments in `functions/appsync/index.ts`**

In the `Query.searchRecipes` entry, add `cuisines`, `excludeCuisines`, `maxPrepTimeMinutes`, `maxCookTimeMinutes`, and `minServings`. Wrap each one in `optional(args.<name>)`, as `cuisine` is today.

- [ ] **Step 7: Update `openapi/openapi.yaml`**

Add to `SearchInput.properties`, after `cuisine`:

```yaml
        cuisines:
          type: array
          minItems: 1
          maxItems: 10
          items:
            type: string
            minLength: 2
            maxLength: 100
            pattern: '^[a-zA-Z][a-zA-Z\s\-]+$'
          description: >-
            Only recipes whose cuisine is one of these values are searched.
            Use at most one of cuisine, cuisines, excludeCuisines.
        excludeCuisines:
          type: array
          minItems: 1
          maxItems: 10
          items:
            type: string
            minLength: 2
            maxLength: 100
            pattern: '^[a-zA-Z][a-zA-Z\s\-]+$'
          description: >-
            Recipes whose cuisine is one of these values are left out.
            Use at most one of cuisine, cuisines, excludeCuisines.
        maxPrepTimeMinutes:
          type: integer
          minimum: 0
          maximum: 10080
          description: Only recipes with prepTimeMinutes at or below this value are searched.
        maxCookTimeMinutes:
          type: integer
          minimum: 0
          maximum: 10080
          description: Only recipes with cookTimeMinutes at or below this value are searched.
        minServings:
          type: integer
          minimum: 1
          maximum: 1000
          description: Only recipes with servings at or above this value are searched.
```

Add to `SearchResponse.properties`, after `cuisine`: `cuisines` and `excludeCuisines` (each `type: array` with `items: { type: string }`), and `maxPrepTimeMinutes`, `maxCookTimeMinutes`, `minServings` (each `type: integer`). Give each the description `Returned when the request used this filter.`

Also change:

- The `cuisine` description in `SearchInput`: append `Use at most one of cuisine, cuisines, excludeCuisines.`
- The `cursor` description in `SearchInput`: `for the same query and cuisine` becomes `for the same query and filters`.
- The `/recipes/search` description: `optionally filtered to a single cuisine via the vector index inline filter` becomes `optionally filtered by cuisine, prep time, cook time, and servings via the vector index inline filters`.

- [ ] **Step 8: Update `graphql/schema.graphql`**

```graphql
type SearchOutput {
  query: String!
  cuisine: String
  cuisines: [String!]
  excludeCuisines: [String!]
  maxPrepTimeMinutes: Int
  maxCookTimeMinutes: Int
  minServings: Int
  results: [SearchResult!]!
  nextCursor: String
}
```

```graphql
  searchRecipes(
    query: String!
    cuisine: String
    cuisines: [String!]
    excludeCuisines: [String!]
    maxPrepTimeMinutes: Int
    maxCookTimeMinutes: Int
    minServings: Int
    topK: Int
    cursor: String
  ): SearchOutput
```

- [ ] **Step 9: Run the tests to verify they pass**

Run: `npm run build`
Expected: exit code 0.

Run: `npm test`
Expected: PASS for every file. `test/stack.test.ts` synthesizes the changed OpenAPI file.

- [ ] **Step 10: Correct the documents**

`CLAUDE.md` line 18. Replace the line that starts `- Inline filters are **equality only**` with:

```markdown
- Inline filters in `SearchConditionExpression` accept `=`, `<>`, `IN`, `AND`, `OR`, `NOT`, parentheses, `attribute_exists`, and `attribute_not_exists` (since November 20, 2026). Range operators (`<`, `<=`, `>`, `>=`, `BETWEEN`) work on Number attributes only. `contains`, `begins_with`, `size`, and nested paths are rejected.
- `=`, range operators, and `IN` never match an item that lacks the attribute. `<>` and `NOT` do match it.
- Search filter expressions come from `functions/search-recipes/filters.ts` only. Request values go in `ExpressionAttributeValues`, never in the expression string.
```

`SPEC.md`:

- Section 2 item 8: change the comment `// optional inline filter — equality only:` to `// optional inline filter:`. Replace the sentence that starts `Inline filters support **only the equality operator**` with the first two bullets above as prose, and end it with `(changed 2026-11-20; see Section 18)`.
- Do not edit the item 5 and item 8 code examples otherwise. They record the verified API shape, not the current index.
- Section 8.6: step 1 validates the optional filters through `filters.ts`; step 3 includes the expression when at least one filter is present; step 5 returns `{ query, <supplied filters>, results, nextCursor? }`.
- Section 17, second bullet: `their exact query and cuisine` becomes `their exact query and filters`.
- Add `## 18. Addendum: search filters (2026-11-22)` at the end. Content: the six-row field table from the spec's "Request contract"; the five rules under it; the fingerprint rule; one line that says recipes saved without times store 0 and pass every max-time filter.

`README.md`:

- In "Listing and pagination": `a cursor is bound to the exact query and cuisine` becomes `a cursor is bound to the exact query and filters`.
- Add a `## Search filters` section after "Search score semantics": the field table, the "at most one cuisine field" rule, one REST example body, and the note about recipes saved without times.

- [ ] **Step 11: Commit**

```bash
git add functions/shared/pagination.ts functions/search-recipes/core.ts functions/appsync/index.ts \
  openapi/openapi.yaml graphql/schema.graphql CLAUDE.md SPEC.md README.md \
  test/handlers/pagination.test.ts test/handlers/search-recipes.test.ts test/handlers/appsync.test.ts
git commit -m "feat: filter recipe search by time, servings, and cuisine lists" -m "Co-Authored-By: Claude <noreply@anthropic.com>"
```

---

### Task 3: Index replacement and function dependencies

**Files:**

- Modify: `lib/recipe-catalog-stack.ts` (line 38; lines 224-234; after line 303)
- Modify: `lib/constructs/vector-index.ts:32-41` (comment only)
- Modify: `SPEC.md` (Section 5.2 line 174, Section 6.3 line 218, Section 18), `README.md` ("Vector index immutability")
- Test: `test/stack.test.ts`

**Interfaces:**

- Consumes: nothing from earlier tasks.
- Produces: the deployed index `RecipeEmbeddingIndexV2` with inline filters `cuisine` (S), `prepTimeMinutes` (N), `cookTimeMinutes` (N), `servings` (N). Task 2's range conditions need these attributes on the index.

- [ ] **Step 1: Write the failing tests** in `test/stack.test.ts`

Add `DependsOn?: string[];` to the `FunctionResource` interface, as a sibling of `Properties`.

In `exists with the full immutable configuration in its properties`, change two properties:

```ts
IndexName: "RecipeEmbeddingIndexV2",
InlineFilterAttributes: [
  { name: "cuisine", type: "S" },
  { name: "prepTimeMinutes", type: "N" },
  { name: "cookTimeMinutes", type: "N" },
  { name: "servings", type: "N" },
],
```

In `runs the search function on Node 24 arm64`, change `VECTOR_INDEX_NAME` to `"RecipeEmbeddingIndexV2"`.

Add to the `vector index custom resource` describe:

```ts
it("keeps its logical id, so a rename updates the same resource", () => {
  const ids = Object.keys(dev.template.findResources("Custom::DynamoDBVectorIndex"));
  expect(ids).toEqual(["RecipeEmbeddingIndex89F22076"]);
});

it("makes both search-capable functions wait for the vector index", () => {
  const [customResourceId] = Object.keys(
    dev.template.findResources("Custom::DynamoDBVectorIndex"),
  );
  const functions = dev.template.findResources("AWS::Lambda::Function") as Record<
    string,
    FunctionResource
  >;
  const searchCapable = Object.values(functions).filter(
    (fn) => "VECTOR_INDEX_NAME" in (fn.Properties?.Environment?.Variables ?? {}),
  );

  expect(searchCapable).toHaveLength(2);
  for (const fn of searchCapable) {
    expect(fn.DependsOn).toContain(customResourceId);
  }
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run test/stack.test.ts`
Expected: FAIL in three tests: the index properties, the `VECTOR_INDEX_NAME` value, and the `DependsOn` test. The logical id test passes now and must still pass after Step 3.

- [ ] **Step 3: Change `lib/recipe-catalog-stack.ts`**

- Line 38: `const VECTOR_INDEX_NAME = "RecipeEmbeddingIndexV2";`
- In the `VectorIndex` props, set `inlineFilterAttributes` to the four entries from Step 1, in that order.
- Directly after the `vectorIndex` declaration, add `searchRecipesFunction.node.addDependency(vectorIndex);`.
- Directly after the `appsyncFunction` declaration, add `appsyncFunction.node.addDependency(vectorIndex);`.
- Above the first `addDependency` line, add a comment that states the reason: on an index rename, CloudFormation must switch `VECTOR_INDEX_NAME` only after the new index is ACTIVE, or search fails during the backfill.
- Do not change the first argument `"RecipeEmbeddingIndex"` of `new VectorIndex(...)`.

- [ ] **Step 4: Correct the header comment in `lib/constructs/vector-index.ts`**

Replace `because CloudFormation has no VectorIndexes property on AWS::DynamoDB::Table yet.` with: `CloudFormation has a native VectorIndexes property on AWS::DynamoDB::Table since September 2026; the move to it is a planned follow-up (docs/superpowers/specs/2026-11-22-search-filters-design.md).`

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npx vitest run test/stack.test.ts`
Expected: PASS for every test, including the unchanged IAM tests.

Run: `npm run build && npm run synth`
Expected: exit code 0. The synth output has no Docker bundling line.

- [ ] **Step 6: Correct the documents**

- `SPEC.md` line 174: `VECTOR_INDEX_NAME` (`RecipeEmbeddingIndex`) becomes (`RecipeEmbeddingIndexV2`).
- `SPEC.md` line 218: set `indexName: "RecipeEmbeddingIndexV2"` and the four `inlineFilterAttributes`. Append one sentence: the search function and the AppSync function each call `node.addDependency(vectorIndex)`, so an index rename switches them only after the new index is ACTIVE.
- `SPEC.md` Section 18: add the index name, the four filter attributes, and the deploy order from the spec's "Index" section (four numbered steps).
- `README.md` "Vector index immutability": add that the current index is `RecipeEmbeddingIndexV2`, and that both search-capable functions depend on the index resource.

- [ ] **Step 7: Commit**

```bash
git add lib/recipe-catalog-stack.ts lib/constructs/vector-index.ts test/stack.test.ts SPEC.md README.md
git commit -m "feat: replace the vector index to add time and servings filters" -m "Co-Authored-By: Claude <noreply@anthropic.com>"
```

---

### Task 4: Smoke script and Bruno requests

**Files:**

- Modify: `scripts/smoke.ts`
- Create: `bruno/Search With Filters.bru`, `bruno/graphql/Search With Filters.bru`, `bruno/errors/Search Conflicting Cuisine Filters.bru`
- Modify: `bruno/Delete Recipe.bru` (seq 6 to 7), `bruno/List Recipes.bru` (seq 7 to 8), `bruno/graphql/List Recipes.bru` (seq 6 to 7), `bruno/graphql/Delete Recipe.bru` (seq 7 to 8)
- Modify: `SPEC.md` (Sections 10.2 and 10.3)

**Interfaces:**

- Consumes: the deployed contract from Tasks 2 and 3. `smokeRecipe` in `scripts/smoke.ts` has `cuisine: "mexican"`, `prepTimeMinutes: 15`, `cookTimeMinutes: 45`, `servings: 4`.
- Produces: nothing for later tasks.

- [ ] **Step 1: Add the REST checks to `main` in `scripts/smoke.ts`**

Add `prepTimeMinutes?: number; cookTimeMinutes?: number; servings?: number;` to the `SearchResult` interface. Insert the checks after step 4 (the cuisine filter) and before step 4b. They must run after step 3, because the index is eventually consistent and an "absent" check that runs first passes for the wrong reason. Every request uses `query: "hot and hearty poultry dish"` and `topK: 25`, except the last row.

| Request fields | Checks (labels) |
| --- | --- |
| `cuisines: ["mexican", "thai"]`, `maxPrepTimeMinutes: 15`, `maxCookTimeMinutes: 45`, `minServings: 4` | status 200; `filters at the recipe's exact values keep it` (the created `recipeId` is in the results); `every result satisfies all four filters` |
| The same fields, with `maxPrepTimeMinutes: 14` | status 200; `a max prep time below the recipe's removes it` (the created `recipeId` is not in the results) |
| `excludeCuisines: ["mexican"]` | status 200; `excludeCuisines returns no mexican recipe` |
| `query: "stew"`, `cuisine: "mexican"`, `cuisines: ["mexican"]`, no `topK` | `conflicting cuisine filters return 400` |

- [ ] **Step 2: Add the GraphQL checks to `graphqlChecks`**

Add a constant `SEARCH_WITH_FILTERS_QUERY`. It declares `$query: String!`, `$cuisine: String`, `$cuisines: [String!]`, `$excludeCuisines: [String!]`, `$maxPrepTimeMinutes: Int`, `$maxCookTimeMinutes: Int`, `$minServings: Int`, `$topK: Int`, passes each to `searchRecipes`, and selects `results { recipeId cuisine prepTimeMinutes cookTimeMinutes servings similarity }`.

Insert after step 4 of `graphqlChecks`, with the same four requests and labels as Step 1, each label prefixed with `graphql`. For the conflict request, the check is `errors[0]?.errorType === "ValidationError"`.

- [ ] **Step 3: Create `bruno/Search With Filters.bru`**

```text
meta {
  name: Search With Filters
  type: http
  seq: 6
}

post {
  url: {{baseUrl}}/recipes/search
  body: json
  auth: none
}

body:json {
  {
    "query": "hot and hearty poultry dish",
    "cuisines": ["mexican", "thai"],
    "maxPrepTimeMinutes": 30,
    "maxCookTimeMinutes": 60,
    "minServings": 2,
    "topK": 5
  }
}

assert {
  res.status: eq 200
}

tests {
  test("every result satisfies every filter", function () {
    const results = res.getBody().results;
    expect(results).to.be.an("array");
    results.forEach(function (result) {
      expect(["mexican", "thai"]).to.include(result.cuisine);
      expect(result.prepTimeMinutes).to.be.at.most(30);
      expect(result.cookTimeMinutes).to.be.at.most(60);
      expect(result.servings).to.be.at.least(2);
    });
  });
}
```

Then change `seq` in `bruno/Delete Recipe.bru` to 7 and in `bruno/List Recipes.bru` to 8.

- [ ] **Step 4: Create `bruno/graphql/Search With Filters.bru`**

Copy `bruno/graphql/Search With Cuisine Filter.bru` and change only these parts:

- `meta`: `name: Search With Filters`, `seq: 6`.
- `body:graphql`: declare and pass `$cuisines: [String!]`, `$maxPrepTimeMinutes: Int`, `$maxCookTimeMinutes: Int`, `$minServings: Int` in place of `$cuisine`; select `query cuisines maxPrepTimeMinutes maxCookTimeMinutes minServings` and `results { recipeId name cuisine prepTimeMinutes cookTimeMinutes servings similarity }`.
- `body:graphql:vars`: the same values as the REST body in Step 3.
- `tests`: the same four assertions as Step 3, on `res.getBody().data.searchRecipes.results`.

Then change `seq` in `bruno/graphql/List Recipes.bru` to 7 and in `bruno/graphql/Delete Recipe.bru` to 8.

- [ ] **Step 5: Create `bruno/errors/Search Conflicting Cuisine Filters.bru`**

Copy `bruno/errors/Search Query Too Long.bru` and change only these parts:

- `meta`: `name: Search Conflicting Cuisine Filters`, `seq: 7`.
- `body:json`: `{ "query": "stew", "cuisine": "mexican", "cuisines": ["mexican", "thai"] }`.
- Remove the `script:pre-request` block.
- Add a `tests` block: `expect(res.getBody().error).to.equal("Use only one of cuisine, cuisines, excludeCuisines");`.

- [ ] **Step 6: Verify**

Run: `npm run build`
Expected: exit code 0. `tsc` type-checks `scripts/`.

Run: `grep -h "seq:" bruno/*.bru | sort | uniq -d; grep -h "seq:" bruno/graphql/*.bru | sort | uniq -d; grep -h "seq:" bruno/errors/*.bru | sort | uniq -d`
Expected: no output. Each folder has no duplicate sequence number.

The live run of `scripts/smoke.ts` is in Task 5.

- [ ] **Step 7: Correct `SPEC.md` Section 10**

- Section 10.2: add **Search With Filters** (seq 6) with the Step 3 body and assertions. Renumber **Delete Recipe** to seq 7. State that the `graphql/` folder mirrors it.
- Section 10.3: add **Search Conflicting Cuisine Filters** with the Step 5 body and the expected 400.

- [ ] **Step 8: Commit**

```bash
git add scripts/smoke.ts SPEC.md \
  "bruno/Search With Filters.bru" "bruno/Delete Recipe.bru" "bruno/List Recipes.bru" \
  "bruno/graphql/Search With Filters.bru" "bruno/graphql/List Recipes.bru" "bruno/graphql/Delete Recipe.bru" \
  "bruno/errors/Search Conflicting Cuisine Filters.bru"
git commit -m "test: cover search filters in the smoke script and Bruno collection" -m "Co-Authored-By: Claude <noreply@anthropic.com>"
```

---

### Task 5: Live verification and hand-off

Unit tests pin only the strings that the handler sends. This task is the first proof that DynamoDB accepts them.

**Files:** none, unless Step 3 applies.

- [ ] **Step 1: Run the full local gate**

Run: `npm run build && npm test && npm run synth`
Expected: exit code 0.

Run: `git status --short`
Expected: only ` M bruno/environments/Prod.bru` and `?? scripts/data/`.

- [ ] **Step 2: Stop and ask the user about a sandbox run**

A sandbox deploy creates billable AWS resources. It needs AWS credentials and Bedrock access to `amazon.titan-embed-text-v2:0`. Do not start it without the user's approval.

If the user approves:

1. Run `npm run deploy:sandbox`. The deploy waits until the vector index is ACTIVE.
2. Ask the user to run `npm run smoke` in their own shell with `API_URL`, `API_KEY`, `GRAPHQL_URL`, and `GRAPHQL_API_KEY` set. Do not fetch, print, or paste a key value in the session.
3. Expected last line: `Smoke test passed`.
4. Run `npm run destroy:sandbox`.

A sandbox is a new stack. It proves the expressions and the four-attribute index. It does not exercise the rename path; the Dev deploy does.

- [ ] **Step 3: Only if the `excludeCuisines` checks fail with status 500**

DynamoDB rejected `NOT (cuisine IN (...))`. Use the fallback from the spec:

- In `buildSearchCondition`, emit one condition per excluded value: `cuisine <> :excluded0 AND cuisine <> :excluded1`.
- Update the expected strings in `test/handlers/search-filters.test.ts` and `test/handlers/appsync.test.ts`.
- Run `npm test`, commit, and repeat Step 2.

- [ ] **Step 4: Hand off**

Do not push and do not open a pull request until the user asks. A pull request body ends with the line `🤖 Generated with [Claude Code](https://claude.com/claude-code)`.

Tell the user what the merge to `main` does:

1. Dev: the custom resource creates `RecipeEmbeddingIndexV2` and waits for ACTIVE. AWS states that the backfill can be long even for a small table. The wait limit is 30 minutes; past it, the deploy fails and rolls back.
2. Dev: both functions switch, then CloudFormation deletes `RecipeEmbeddingIndex`.
3. `ValidateDev` runs `scripts/smoke.ts` and Schemathesis. Schemathesis now generates the new fields, so its `not_a_server_error` check also exercises the expressions.
4. Prod repeats steps 1 and 2. Search can fail for a short time just after the switch (see "Accepted behavior and risks" in the spec).
5. Search cursors issued before the deploy return 400 once.
