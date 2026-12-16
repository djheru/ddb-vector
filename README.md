# Recipe catalog (AWS CDK)

A serverless recipe service with semantic vector search, built on API Gateway,
Lambda, Amazon Bedrock (Titan Text Embeddings V2), and DynamoDB **vector
search**. Infrastructure is AWS CDK v2 in TypeScript; delivery is a
self-mutating CDK Pipeline. This is a rebuild of
[`andmoredev/recipe-catalog`](https://github.com/andmoredev/recipe-catalog)
with the defects from its technical review corrected.

## Two facts worth knowing up front

DynamoDB vector indexes require **on-demand capacity mode** (`PAY_PER_REQUEST`);
they are not supported on provisioned tables. The table resource declares the
index with the CloudFormation `VectorIndexes` property. CloudFormation starts
the index build and does not wait for it, so a small readiness-only custom
resource blocks the deployment until the index is `ACTIVE`.

## Prerequisites

- **Node.js 24+** and npm.
- **CDK bootstrap** (modern style), once per account/region:
  `npx cdk bootstrap aws://<account>/<region>`
- **Bedrock model access** for **Titan Text Embeddings V2**
  (`amazon.titan-embed-text-v2:0`), enabled per account and per region via the
  Bedrock console. Bedrock coverage is narrower than DynamoDB's; deploy to a
  region with both (us-east-1 and us-west-2 qualify).
- **A CodeConnections GitHub connection** (one-time, manual): console >
  Developer Tools > Settings > Connections > create, authorize the GitHub app,
  copy the ARN into `cdk.json` under `codestarConnectionArn`. Also set
  `repository` in `cdk.json` to your own `<owner>/<repo>` fork.

  **The committed `cdk.json` values are this repo's originals and will not
  work for you.** A connection ARN is tied to the account that created it,
  so you must replace both `codestarConnectionArn` and `repository` with
  your own values before deploying the pipeline. (Sandbox deploys never
  exercise the connection, so they work before you've set this up - but the
  context keys must stay present, because synth fails without them.)

## Delivery pipeline

Every push to `main` runs:

```text
Synth (npm ci, npm test, cdk synth)  ->  Dev deploy  ->  ValidateDev  ->  manual approval  ->  Prod
```

- Unit tests and CDK assertions gate synthesis; a failing test deploys nothing.
- The readiness resource in the `VectorIndex` construct keeps the Dev
  deployment "in progress" until the index is queryable, so `ValidateDev` (smoke test + Schemathesis
  contract fuzzing) starts with zero waits or polling.
- The pipeline is self-mutating: changes to `lib/pipeline-stack.ts` take effect
  on the next push, before any stage deploys.

### First deploy

```bash
npm ci
npx cdk bootstrap aws://<account>/<region>   # once
# create the GitHub connection (above), fill in cdk.json, push the repo to GitHub
npx cdk deploy RecipecatalogPipeline       # once, from a workstation
```

Every subsequent change, including changes to the pipeline itself, ships by
pushing to `main`.

## Sandbox environments

Deploy a personal environment (dev-tier settings) without touching the pipeline:

```bash
npx cdk deploy "Sandbox-<name>/*" -c sandbox=<name>    # or: npm run deploy:sandbox
npx cdk destroy "Sandbox-<name>/*" -c sandbox=<name>   # or: npm run destroy:sandbox
```

Stack names come out as `Dev-Recipecatalog`, `Prod-Recipecatalog`, and
`Sandbox-<name>-Recipecatalog`.

## Fetching the API key

Every endpoint requires an `x-api-key` header. The stack outputs the key **id**
(`ApiKeyId`), never the value. Fetch the value with:

```bash
aws apigateway get-api-key --api-key <ApiKeyId> --include-value --query value --output text
```

## GraphQL API (AppSync)

The same six operations are also exposed as a GraphQL API through AppSync,
using a **lambdalith**: one Lambda data source serves every query and mutation,
dispatching through a registry keyed by `ParentType.fieldName`
(`functions/appsync/index.ts`). Both APIs share the transport-agnostic core
modules in `functions/*/core.ts`; the schema lives at `graphql/schema.graphql`
and mirrors the OpenAPI contract shapes.

The stack outputs `GraphqlUrl` and `GraphqlApiId`. Fetch the API key (sent as
the `x-api-key` header) with:

```bash
aws appsync list-api-keys --api-id <GraphqlApiId> --query "apiKeys[0].id" --output text
```

Expected failures surface in the GraphQL `errors` array with a typed
`errorType` (`ValidationError`, `NotFoundError`); anything unexpected is
sanitized to `InternalError` with a generic message, the same rule as the REST
500 bodies. This works because the Lambda returns an error envelope that the
shared APPSYNC_JS handler (`graphql/resolver.js`) converts via `util.error` -
a direct Lambda resolver would flatten every thrown error to
`Lambda:Unhandled`. The AppSync API key expires after 365 days (the AppSync
maximum); rotation is manual.

## Seed and smoke

```bash
API_URL=<ApiUrl output> API_KEY=<key value> npm run seed    # ~12 sample recipes

# end-to-end checks: REST leg + GraphQL leg
API_URL=<ApiUrl output> API_KEY=<key value> \
GRAPHQL_URL=<GraphqlUrl output> GRAPHQL_API_KEY=<appsync key> npm run smoke
```

## Bruno collection (manual testing)

Open the Bruno desktop app > File > Open Collection > select the `bruno/`
folder. Pick the **Dev** environment, paste your deployed `baseUrl` and
`graphqlUrl` over the placeholders, and enter the two key values as **secret
vars** (secret vars are stored locally by Bruno and never committed): `apiKey`
(API Gateway) and `graphqlApiKey` (AppSync, from `list-api-keys`). Run the
happy-path requests top to bottom; `errors/` holds the REST negative cases.
The `graphql/` folder mirrors the same sequence against the AppSync endpoint,
with its own `graphql/errors/` asserting the typed `errorType` contract
(`NotFoundError`, `ValidationError`) and the 401 for a bad key. Headless run:
`npx @usebruno/cli run bruno --env Dev`.

## Search score semantics

The engine's raw `Score` for the `COSINE` distance function is a **distance**:
lower is better and `0` means identical. The API converts it for you:

- `similarity` = `1 - distance` (higher is better, what you should sort and
  threshold on; results arrive sorted by it, descending)
- `distance` = the raw engine score, for transparency

Results with `similarity` below the search function's `SIMILARITY_THRESHOLD`
(default `0.15`) are dropped. The default is calibrated to Titan Text
Embeddings V2, whose cosine similarities run compressed: paraphrase-style
matches typically score in the 0.2-0.3 band, and only queries sharing
vocabulary with the recipe text score much higher. Phrase-shaped queries
("hearty chicken dinner") work far better than single keywords ("poultry").

## Search filters

Search accepts optional filters. DynamoDB applies them inside the vector
index, before it ranks the candidates. All filters are combined with `AND`.

| Field | Type | Bounds | Effect |
| --- | --- | --- | --- |
| `cuisine` | string | recipe `cuisine` rules | Only this cuisine |
| `cuisines` | array of string | 1-10 items | Only these cuisines |
| `excludeCuisines` | array of string | 1-10 items | Every cuisine except these |
| `maxPrepTimeMinutes` | integer | 0-10080 | `prepTimeMinutes` at or below the value |
| `maxCookTimeMinutes` | integer | 0-10080 | `cookTimeMinutes` at or below the value |
| `minServings` | integer | 1-1000 | `servings` at or above the value |

- Use at most one of `cuisine`, `cuisines`, `excludeCuisines`. More than one
  returns 400.
- Cuisine matching is exact and case-sensitive.
- A value outside its bounds returns 400. The API does not clamp filter values.
- The response returns each filter that the request used. Lists come back
  sorted, with duplicates removed.
- A recipe saved without times stores `0`, so it passes every max-time filter.
  A recipe saved without servings stores `1`.

Example request body for `POST /recipes/search`:

```json
{
  "query": "quick weeknight dinner",
  "cuisines": ["thai", "vietnamese"],
  "maxPrepTimeMinutes": 15,
  "maxCookTimeMinutes": 20,
  "minServings": 4
}
```

The GraphQL `searchRecipes` query takes the same filters as arguments.

## Listing and pagination

`GET /recipes` returns a cursor-paginated list ordered by name, backed by a
sparse GSI (`RecipeListIndex`) with a static partition key, so listing never
scans the table. Pass `pageSize` (1-50, default 20) and the `nextCursor` value
from a response as `cursor` to fetch the following page. Recipes written
before this index existed lack its key attribute and stay invisible to the
list until re-written (re-run the seeder if that matters to you).

Search paginates too: `topK` (1-25, default 5) is the page size and responses
include `nextCursor` while more matches remain. The vector engine has no
native pagination, so each page re-runs the search over the engine's 100-result
candidate pool and slices it; a cursor is bound to the exact query and filters
it was issued for (using it with a different query or filter returns 400), and paging
beyond 100 candidates is not possible. Cursors are opaque and short-lived by
nature; ordering across pages is best-effort if the underlying data changes
mid-walk.

## Vector index immutability

A vector index's configuration (dimensions, distance function, projection,
inline filter attributes) is **immutable** after creation. CloudFormation also
creates or deletes only **one index per stack operation**, and a global
secondary index counts as an index. Do not edit or rename the index in place.

To replace the index, use two deployments:

1. Add a second `VectorIndex` construct in `lib/recipe-catalog-stack.ts` with a
   new construct ID and a new index name. Point `VECTOR_INDEX_NAME` and each
   `addDependency(vectorIndex)` call at the new construct. Push. The readiness
   resource of the new construct holds the function updates until the new
   index is `ACTIVE`, so search stays available.
2. Remove the old `VectorIndex` construct. Push. CloudFormation deletes the
   old index.

Promote the first deployment to Prod before the second one reaches the Prod
approval. A Prod update that takes both steps at once is not supported by
CloudFormation.

The current index is `RecipeEmbeddingIndexV3`. `SPEC.md` Section 20 records
the move from the earlier custom resource to the native property. If a
deployment that adds an index rolls back, CloudFormation might leave the new
index on the table; delete it manually in that case.

## Scale note (single-tenant by design)

This demo defines no vector index partition key. High-volume multi-tenant usage
would add one: it scopes each search call to a partition and is a **scale
mechanism, not access control**.

## Costs

Every create, update, and search invokes Bedrock. Vector writes, vector
storage, and `SearchVectors` calls are metered by DynamoDB separately from
standard table usage. The pipeline itself accrues CodePipeline and CodeBuild
charges per execution.

Each `search complete` log line records `vectorSearchRequestBytes`. This is
the number of bytes that DynamoDB bills for that search. A filter that matches
fewer items lowers it. The search call asks DynamoDB for only the attributes
that a result returns; this makes the response smaller, but it does not lower
`vectorSearchRequestBytes`.

## Repository map

| Path                                     | Purpose                                                   |
| ---------------------------------------- | --------------------------------------------------------- |
| `bin/app.ts`                             | CDK entry: pipeline stack + optional sandbox stage        |
| `lib/pipeline-stack.ts`                  | CDK Pipelines definition (Synth, Dev, ValidateDev, Prod)  |
| `lib/recipe-catalog-stack.ts`            | Table, functions, IAM, API, key/usage plan, vector index  |
| `lib/constructs/vector-index.ts`         | Native vector index declaration + readiness gate          |
| `custom-resources/vector-index-ready/`   | Readiness check: on-event (id only) + is-complete (poll)  |
| `functions/`                             | The five handlers plus shared embedding/http/type modules |
| `openapi/openapi.yaml`                   | Single source of truth for the HTTP contract              |
| `bruno/`                                 | Manual test collection                                    |
| `scripts/`                               | `seed.ts` and `smoke.ts`                                  |
| `test/`                                  | vitest unit tests + CDK assertion tests                   |

## Scripts

| Command                                      | What it does                                         |
| -------------------------------------------- | ---------------------------------------------------- |
| `npm run build`                              | Type-check (`tsc --noEmit`)                          |
| `npm test`                                   | vitest unit + CDK assertion tests                    |
| `npm run synth`                              | `cdk synth`                                          |
| `npm run deploy:pipeline`                    | One-time workstation deploy of the pipeline          |
| `npm run deploy:sandbox` / `destroy:sandbox` | Personal sandbox up/down                             |
| `npm run seed` / `npm run smoke`             | Seed data / end-to-end checks against a deployed API |
