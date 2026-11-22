# Search filters: time, servings, and cuisine lists

- Date: 2026-11-22
- Status: approved 2026-11-22
- Size: small change (one feature, one index replacement, no stored data changes)

## Intent

Recipe search accepts one filter today: an exact `cuisine`. On 2026-11-20, DynamoDB vector search added `<>`, `IN`, `NOT`, `OR`, and Number range operators to `SearchConditionExpression`. This change uses them so a caller can limit a search by prep time, cook time, servings, and a list of cuisines to include or exclude.

Why: prep and cook times are kept out of the embedding text on purpose. A query such as "dinner in under 30 minutes" cannot work as a semantic match. Only a filter can answer it.

## Goals

- Search accepts `maxPrepTimeMinutes`, `maxCookTimeMinutes`, `minServings`, `cuisines`, and `excludeCuisines`.
- The REST API and the GraphQL API accept the same filters and return the same results.
- Existing callers that send only `query`, `cuisine`, `topK`, and `cursor` see no change.
- Search stays available while the index is replaced.

## Non-goals

- Dietary filtering. It needs one flag attribute per tag, a fixed tag list, and a rewrite of stored recipes.
- A total-time filter. It needs a new stored attribute, and a range filter never matches items that lack the attribute.
- Minimum times, maximum servings, `OR` between different attributes, case-insensitive cuisine matching.
- The CloudFormation-native `VectorIndexes` migration. See "Follow-up".
- An upgrade of `aws-cdk-lib` or `@aws-sdk/client-dynamodb`. Neither is needed.

## Anti-goals

- A search outage during the index replacement.
- A filter that silently hides recipes that should match.
- Engine expression syntax in the public API.
- Looser IAM or looser CDK assertions.
- Sleeps or readiness polling in the pipeline `ValidateDev` step.

## Constraints

- Inline filter attributes are part of the index configuration, and the configuration is immutable. Three new filter attributes mean a new index.
- A filter attribute must be a top-level String, Number, or Binary attribute. Range operators work on Number only.
- `=`, range operators, and `IN` do not match an item that lacks the attribute. `<>` and `NOT` do match it.
- `SearchInput` in `openapi/openapi.yaml` has `additionalProperties: false`. API Gateway rejects a new field until the spec declares it.
- `openapi/openapi.yaml` and `graphql/schema.graphql` change in the same commit as the handler.
- All project rules in `CLAUDE.md` stay in force.

## Approaches

Request shape:

1. **Flat optional fields (chosen).** They match the existing `cuisine` and `topK` style. GraphQL needs five arguments and no new types.
2. **A nested `filters` object with operators** (`{ "prepTimeMinutes": { "lte": 15 } }`). A later filter adds no top-level field. It needs three or four GraphQL input types and deeper validation, and the request would have two styles. Five filters do not justify it.
3. **Rejected: filter in the Lambda after the search.** The 100-candidate pool shrinks unpredictably and pagination breaks.
4. **Rejected: pass a raw expression through.** It exposes engine syntax to callers.

Index replacement:

1. **Rename the index through the existing custom resource (chosen).** The mechanism exists and has tests. One deploy.
2. **Create the new index with the CloudFormation-native property now.** It needs a CDK upgrade and several deploys. It is the follow-up.
3. **Add a second index, then switch in a later deploy.** More steps, and no benefit once the functions depend on the index resource.

## Design

### Request contract

All new fields are optional. `query`, `cuisine`, `topK`, and `cursor` do not change.

| Field | Type | Bounds | Condition sent to DynamoDB |
| --- | --- | --- | --- |
| `cuisine` (existing) | string | unchanged | `cuisine = :cuisine` |
| `cuisines` | array of string | 1-10 items, each item follows the `cuisine` rules | `cuisine IN (:cuisine0, :cuisine1, ...)` |
| `excludeCuisines` | array of string | 1-10 items, each item follows the `cuisine` rules | `NOT (cuisine IN (:excluded0, :excluded1, ...))` |
| `maxPrepTimeMinutes` | integer | 0-10080 | `prepTimeMinutes <= :maxPrepTimeMinutes` |
| `maxCookTimeMinutes` | integer | 0-10080 | `cookTimeMinutes <= :maxCookTimeMinutes` |
| `minServings` | integer | 1-1000 | `servings >= :minServings` |

Rules:

- A request uses at most one of `cuisine`, `cuisines`, `excludeCuisines`. More than one returns 400.
- The handler joins the conditions with `AND`, in the table order. With no filter it sends no `SearchConditionExpression`, as today.
- The handler removes duplicates from each list and sorts the list before use.
- Cuisine matching stays exact and case-sensitive.
- A value of the wrong type or outside its bounds returns 400, and the message names the field. The handler does not clamp filter values.
- `excludeCuisines` needs no `attribute_exists` guard, because `cuisine` is required on every recipe.

Example:

```json
{
  "query": "quick weeknight dinner",
  "cuisines": ["thai", "vietnamese"],
  "maxPrepTimeMinutes": 15,
  "maxCookTimeMinutes": 20,
  "minServings": 4
}
```

```text
cuisine IN (:cuisine0, :cuisine1) AND prepTimeMinutes <= :maxPrepTimeMinutes
  AND cookTimeMinutes <= :maxCookTimeMinutes AND servings >= :minServings
```

### Response contract

The search response (`SearchResponse` in OpenAPI, `SearchOutput` in GraphQL) returns each filter that the caller supplied, as it returns `cuisine` today. Lists come back in their normalized form. Result items do not change.

### GraphQL

`Query.searchRecipes` gets `cuisines: [String!]`, `excludeCuisines: [String!]`, `maxPrepTimeMinutes: Int`, `maxCookTimeMinutes: Int`, `minServings: Int`. `SearchOutput` gets the same five nullable fields. The registry in `functions/appsync/index.ts` builds the core request field by field, so it must pass each new argument through `optional()`.

### Cursor fingerprint

- `searchFingerprint` covers the query and every normalized filter. Use a canonical JSON form with a fixed key order, then SHA-256, then the first 16 hex characters.
- A cursor used with any different filter returns 400 `cursor does not match this query`.
- Cursors issued before this deploy stop matching once. This is accepted, because cursors are short-lived.
- `functions/shared/pagination.ts` line 31 contains a literal NUL byte as the separator. Editor tools refuse the file. The new implementation must contain no raw control characters.

### Index

In `lib/recipe-catalog-stack.ts`:

- `VECTOR_INDEX_NAME` changes from `RecipeEmbeddingIndex` to `RecipeEmbeddingIndexV2`.
- `inlineFilterAttributes` becomes `cuisine` (S), `prepTimeMinutes` (N), `cookTimeMinutes` (N), `servings` (N).
- The construct ID stays `"RecipeEmbeddingIndex"`. CloudFormation then updates the same custom resource, and the handler runs its rename path.
- `searchRecipesFunction` and `appsyncFunction` each get `node.addDependency(vectorIndex)`.

The dependency is the important part. Today neither function depends on the index resource. Without it, CloudFormation can set `VECTOR_INDEX_NAME` to the new index while the index is still backfilling, and `SearchVectors` fails until the backfill ends.

Resulting order inside one stack update:

1. The custom resource creates `RecipeEmbeddingIndexV2` and waits until it is `ACTIVE` with no backfill.
2. CloudFormation updates both functions (new code, new index name).
3. CloudFormation updates the API Gateway deployment and the AppSync schema.
4. In the cleanup phase, the custom resource deletes `RecipeEmbeddingIndex`.

Rollback: `on-event.ts` treats "index already exists" as success. A rollback to the old name is a no-op, and CloudFormation then deletes the new index.

No change to: IAM (the `dynamodb:SearchVectors` grants use `index/*`), the custom resource handlers, stored items. The write path always stores the three Number attributes (defaults 0, 0, 1), so the range filters hide no existing recipe.

### Code shape

- A new pure module next to the search core (suggested: `functions/search-recipes/filters.ts`) holds two functions. `parseSearchFilters` validates and normalizes the request fields. `buildSearchCondition` returns the expression and its values, or `undefined` when there is no filter. Neither calls AWS.
- `functions/search-recipes/core.ts` calls them, passes the filters to `searchFingerprint`, and adds the filters to the response.
- `functions/shared/types.ts` gets `CUISINE_FILTER_MAX_ITEMS = 10`. The time and servings bounds reuse `TIME_MINUTES_MIN`, `TIME_MINUTES_MAX`, `SERVINGS_MIN`, `SERVINGS_MAX`.

### Files that change

| Area | Files |
| --- | --- |
| Search logic | `functions/search-recipes/core.ts`, new `functions/search-recipes/filters.ts`, `functions/shared/pagination.ts`, `functions/shared/types.ts` |
| Transports | `functions/appsync/index.ts` (the REST wrapper passes the body through and needs no change) |
| Contracts | `openapi/openapi.yaml` (`SearchInput`, `SearchResponse`), `graphql/schema.graphql` (`Query.searchRecipes`, `SearchOutput`) |
| Infrastructure | `lib/recipe-catalog-stack.ts`; `lib/constructs/vector-index.ts` (header comment only: it says CloudFormation has no `VectorIndexes` property) |
| Tests | `test/handlers/search-recipes.test.ts`, new filters test, `test/handlers/pagination.test.ts`, `test/handlers/appsync.test.ts`, `test/stack.test.ts` |
| Live checks | `scripts/smoke.ts`; Bruno: one REST request, one GraphQL request, one error case for conflicting cuisine fields |
| Docs | `CLAUDE.md` line 18, `SPEC.md` (sections 2, 5.2, 6.3, 8.6, 10, 17, and a new dated addendum), `README.md` (search and pagination text) |

## Verification

- Unit tests pin each condition, each combination, the 400 cases, the response fields, and the fingerprint (filter change, list order).
- `test/stack.test.ts` pins the new index name, the four filter attributes, the `VECTOR_INDEX_NAME` value, and a `DependsOn` from both functions to the custom resource.
- `npm run smoke` is the only proof that DynamoDB accepts the expressions. Unit tests pin only the strings that the handler sends. The smoke script gets REST and GraphQL checks for each filter and for the conflict 400.
- Put each "recipe is absent" smoke check after the existing "recipe is found" check. The index is eventually consistent, so an absence check that runs first passes for the wrong reason.

## Accepted behavior and risks

- A recipe saved without times stores 0 and passes every max-time filter. A recipe saved without servings stores 1.
- Backfill time is unknown. AWS states that it can be long even for a small table. The custom resource waits 30 minutes at most. If the wait expires, the deploy fails and rolls back cleanly. Dev deploys first and shows the real time.
- AWS states that a newly `ACTIVE` index can return `ValidationException` for a short time. This change adds no retry, so Prod search can fail briefly just after step 2.
- `NOT (cuisine IN (...))` uses documented operators, but this project has not sent it before. If DynamoDB rejects it, use `cuisine <> :excluded0 AND cuisine <> :excluded1`.
- Two vector indexes exist during the deploy. The quota is 5 per table.

## Decisions made without discussion

Check these when you review:

- List limit of 10 cuisines. DynamoDB allows 100 values in `IN`.
- `cuisine`, `cuisines`, and `excludeCuisines` are mutually exclusive.
- Lists are deduplicated and sorted, and the response returns the normalized list.
- Filter values are rejected, not clamped. `topK` keeps its clamp.
- Old cursors break once at deploy.
- No retry for the short `ValidationException` window after the index becomes `ACTIVE`.
- The 30-minute custom resource timeout stays.

## Left to the builder

- Exact module, type, and function names.
- Exact wording of the 400 messages. Each message must name the field.
- Bruno sequence numbers and the smoke script's test data.

## Follow-up (separate design)

Move the index from the custom resource to the CloudFormation-native `VectorIndexes` property.

- `CfnTable.vectorIndexes` exists from `aws-cdk-lib` 2.272.0. The repo has 2.266.0. `Table` and `TableV2` have no vector index API in 2.278.0.
- CloudFormation allows one index create or delete per stack operation.
- It probably needs a third index name and one more backfill. Whether CloudFormation can adopt an existing index by name is not verified.
