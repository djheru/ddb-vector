# Recipe catalog on AWS CDK — Implementation Spec

## 1. Purpose

Recreate the `andmoredev/recipe-catalog` application (a serverless recipe service with semantic vector search) using **AWS CDK v2 in TypeScript** instead of AWS SAM. The rebuild is not a straight port: it must also correct a set of defects identified in a technical review of the reference implementation. Those corrections are listed in Section 3 and are **requirements, not suggestions**.

Delivery is via **CDK Pipelines** (CodePipeline-backed, self-mutating) — there are no GitHub Actions workflows in this project. Manual endpoint testing is via a **Bruno collection** committed to the repo (Section 10).

Reference implementation (for domain model and endpoint shapes only — do not copy its infrastructure or its bugs): https://github.com/andmoredev/recipe-catalog

## 2. Ground truth — read this before writing any code

DynamoDB vector search went **generally available on August 5, 2026**. It is newer than your training data. The following facts are verified against the current AWS documentation and working implementations. **Do not second-guess, rename, or "correct" these API names.** If TypeScript types for them are missing, the fix is to upgrade `@aws-sdk/client-dynamodb`, never to rename the call.

1. **The feature is real and generally available** in all commercial AWS regions and GovCloud. It is a new index type on ordinary DynamoDB tables.
2. **The table resource declares the vector index.** CloudFormation has a native `VectorIndexes` property on `AWS::DynamoDB::Table` since September 2026 (`CfnTable.vectorIndexes` from `aws-cdk-lib` 2.272.0; the L2 `Table` has no vector index API as of 2.279.0). CloudFormation starts the index build and does not wait for it, so a readiness-only custom resource holds the deployment until the index is `ACTIVE` (Section 6). Until 2026-12-15 a custom resource created the index out-of-band with `UpdateTable`; Section 20 records the move.
3. **SDK floor:** vector search support landed in the AWS SDKs via the service model update of **August 4, 2026**. For JavaScript, `@aws-sdk/client-dynamodb` `^3.1105.0` or later is known to include `SearchVectorsCommand` and the `VectorIndexUpdates` parameter on `UpdateTableCommand`. Pin at least that version. **Every Lambda bundle must include the SDK** — never externalize `@aws-sdk/*` to the runtime-provided SDK, because the runtime copy may predate the feature.
4. **Vectors are stored using the existing List type**: an attribute whose value is `{ L: [{ N: "0.123" }, { N: "-0.456" }, ...] }`. No new data type.
5. **Creating the index through the API** uses `UpdateTableCommand` with this exact shape (verified working). Since Section 20 this project declares the same configuration in CloudFormation instead, and `CreateTable` accepts the same `VectorIndexes` entries:

   ```ts
   {
     TableName,
     AttributeDefinitions: [{ AttributeName: "cuisine", AttributeType: "S" }],
     VectorIndexUpdates: [{
       Create: {
         IndexName: "RecipeEmbeddingIndex",
         VectorAttribute: { AttributeName: "embedding" },
         SearchSchema: [
           { AttributeName: "cuisine", SearchSchemaElementType: "INLINE_FILTER" }
         ],
         Projection: { ProjectionType: "ALL" },
         Dimensions: 1024,
         DistanceFunction: "COSINE"
       }
     }]
   }
   ```

6. **Index readiness:** the table's `TableStatus` returns to `ACTIVE` while the vector index is still building. The correct readiness signal is `DescribeTable` → the entry for this index under the table's vector index list reporting `IndexStatus: "ACTIVE"` (and not backfilling). Poll that, not table status.
7. **Index configuration is immutable** after creation: dimensions, distance function, projection, inline filter attributes, and partition key cannot be changed. Changing any of them means delete-and-recreate under a new configuration.
8. **Searching** uses `SearchVectorsCommand` with this shape (verified working):

   ```ts
   {
     TableName,
     IndexName: "RecipeEmbeddingIndex",
     SearchVector: queryVector.map(v => ({ N: String(v) })),  // AttributeValue list
     TopK: 5,                                                  // max 100
     // optional inline filter:
     SearchConditionExpression: "cuisine = :cuisine",
     ExpressionAttributeValues: { ":cuisine": { S: "italian" } }
   }
   ```

   The response contains `SearchResults`, each with `Item` (marshalled attributes) and `Score`. Inline filters in `SearchConditionExpression` accept `=`, `<>`, `IN`, `AND`, `OR`, `NOT`, parentheses, `attribute_exists`, and `attribute_not_exists`. Range operators (`<`, `<=`, `>`, `>=`, `BETWEEN`) work on Number attributes only. `contains`, `begins_with`, `size`, and nested paths are rejected. `=`, range operators, and `IN` never match an item that lacks the attribute; `<>` and `NOT` do match it (changed 2026-11-20; see Section 18). The request also accepts `ProjectionExpression` with `ExpressionAttributeNames`, and `ReturnConsumedCapacity` (see Section 19).

9. **Score semantics — critical:** for the `COSINE` distance function, `Score` is a **distance**: lower is better, `0` means identical vectors. It is not a similarity. (Only the dot-product distance function has higher-is-better scores.) All response shaping in Section 8 depends on getting this right.
10. **`SearchVectors` does not return the vector attribute by default**, even with `Projection: ALL`. No code is needed to strip embeddings from search results. (The plain `GetItem` path still returns it, so the get handler must strip it.)
11. **`dynamodb:SearchVectors` is a new IAM action.** Existing read-oriented policies and the CDK `grantReadData` bundle do not include it. It must be granted explicitly.
12. **Vector indexes require on-demand capacity mode** (`PAY_PER_REQUEST`). They are not supported on provisioned-capacity tables.
13. **Bedrock model access** for `amazon.titan-embed-text-v2:0` must be enabled per account and per region before anything works, and Bedrock model availability is narrower than DynamoDB region coverage. Deploy to a region that has both (us-east-1 and us-west-2 both qualify).

## 3. Corrections carried over from the review (mandatory)

1. Bundle the AWS SDK into every Lambda (`externalModules: []`); never rely on the runtime-provided SDK.
2. Search function IAM: exactly `dynamodb:SearchVectors` plus `bedrock:InvokeModel`. No `dynamodb:*`, no unused write grants.
3. Score handling: convert distance to cosine similarity (`1 − Score`), name the response field `similarity`, also return the raw `distance`, and make the OpenAPI contract match the code exactly.
4. Update handler: single conditional `PutItem` with `ConditionExpression: "attribute_exists(recipeId)"` mapped to 404 on failure. No read-then-write.
5. Actually use the inline filter the index defines: search accepts an optional `cuisine` parameter.
6. Bound the search query (`maxLength` in the contract) and clamp `topK` server-side.
7. Sanitized error responses: never return `error.message` from a 500; log details server-side, return a generic message.
8. Shared embedding module instead of three copies.
9. Region and naming flow from one place; no duplicated hardcoded config across files.
10. The deployment must not report success until the vector index is `ACTIVE` (the readiness resource in the `VectorIndex` construct guarantees this structurally).
11. The endpoint must not be anonymous: API key + usage plan with throttling.
12. Log retention set explicitly on every function (no infinite-retention default).

## 4. Repository layout

```
recipe-catalog-cdk/
├── bin/
│   └── app.ts                        # CDK app entry: pipeline + optional sandbox stage
├── lib/
│   ├── pipeline-stack.ts             # CDK Pipelines definition (Section 12)
│   ├── app-stage.ts                  # Stage wrapping the app stack; exposes outputs
│   ├── recipe-catalog-stack.ts     # the application stack
│   └── constructs/
│       └── vector-index.ts           # VectorIndex construct (native index + readiness gate)
├── custom-resources/
│   └── vector-index-ready/
│       ├── on-event.ts               # physical id only; owns nothing
│       └── is-complete.ts            # readiness polling
├── functions/
│   ├── shared/
│   │   ├── embedding.ts              # buildEmbeddingText + generateEmbedding
│   │   ├── http.ts                   # response helpers, error sanitization
│   │   └── types.ts                  # RecipeInput, Ingredient, marshall helpers
│   ├── create-recipe/index.ts
│   ├── get-recipe/index.ts
│   ├── update-recipe/index.ts
│   ├── delete-recipe/index.ts
│   └── search-recipes/index.ts
├── openapi/
│   └── openapi.yaml                  # single source of truth for the contract
├── bruno/                            # manual test collection (Section 10)
│   ├── bruno.json
│   ├── collection.bru
│   ├── environments/
│   │   ├── Dev.bru
│   │   └── Prod.bru
│   ├── Create Recipe.bru
│   ├── Get Recipe.bru
│   ├── Update Recipe.bru
│   ├── Search Recipes.bru
│   ├── Search With Cuisine Filter.bru
│   ├── Delete Recipe.bru
│   └── errors/
│       ├── Create Invalid Recipe.bru
│       ├── Get Missing Recipe.bru
│       ├── Update Missing Recipe.bru
│       ├── Search Query Too Long.bru
│       └── Wrong Api Key.bru
├── scripts/
│   ├── seed.ts                       # loads scripts/data/catalog.json via the GraphQL API
│   ├── export.ts                     # writes the catalog of a stage as a seed file (public list)
│   └── smoke.ts                      # end-to-end sanity checks
├── test/
│   ├── stack.test.ts                 # CDK assertions
│   └── handlers/*.test.ts            # vitest unit tests
├── cdk.json
├── package.json
├── tsconfig.json
└── README.md
```

## 5. CDK app and stacks

- `aws-cdk-lib` v2 (latest), `constructs` v10, TypeScript strict mode, ESM.
- `bin/app.ts` always instantiates `PipelineStack` (stack name `RecipecatalogPipeline`). When the context value `sandbox` is present (`-c sandbox=<name>`), it additionally instantiates `AppStage` directly as `Sandbox-<name>` with dev-tier settings, so developers can deploy and destroy a personal environment without touching the pipeline: `npx cdk deploy "Sandbox-<name>/*" -c sandbox=<name>`.
- `AppStage` (a `Stage` subclass) takes `{ stage: "dev" | "prod" }` as a **prop** (not context), instantiates `RecipecatalogStack`, and re-exposes the stack's `CfnOutput`s as `readonly apiUrl: CfnOutput` and `readonly apiKeyId: CfnOutput` so the pipeline can feed them to validation steps. Deployed stack names come out as `Dev-Recipecatalog`, `Prod-Recipecatalog`, `Sandbox-<name>-Recipecatalog`.
- Account and region come from `CDK_DEFAULT_ACCOUNT` / `CDK_DEFAULT_REGION` in `bin/app.ts` and are passed explicitly to every stage. Nothing else in the repo names a region. Single account, single region.
- Stage-dependent protective settings:

| Setting                     | dev / sandbox | prod        |
| --------------------------- | ------------- | ----------- |
| Table `removalPolicy`       | `DESTROY`     | `RETAIN`    |
| Table `deletionProtection`  | false         | true        |
| Table `pointInTimeRecovery` | false         | true        |
| Log retention               | `TWO_WEEKS`   | `ONE_MONTH` |

### 5.1 DynamoDB table

- Construct: `dynamodb.Table` (the classic `AWS::DynamoDB::Table` resource — **not** `TableV2`, which synthesizes `AWS::DynamoDB::GlobalTable` and has unverified interaction with out-of-band `UpdateTable` calls).
- Partition key: `recipeId` (string). No sort key. `billingMode: PAY_PER_REQUEST` (required — see ground truth 12).

### 5.2 Lambda functions (all five)

- `NodejsFunction` from `aws-cdk-lib/aws-lambda-nodejs`.
- Runtime `Runtime.NODEJS_24_X` (if the installed `aws-cdk-lib` predates that enum member, upgrade `aws-cdk-lib`; do not fall back to an older runtime), architecture `ARM_64`, memory 256 MB, timeout 15 seconds.
- Bundling options — these are load-bearing:

  ```ts
  bundling: {
    format: OutputFormat.ESM,
    target: "node24",
    minify: true,
    externalModules: [],   // bundle the SDK — see ground truth 3
    banner: "import { createRequire } from 'module'; const require = createRequire(import.meta.url);"
  }
  ```

- `esbuild` must be a devDependency so `NodejsFunction` uses local bundling everywhere, including inside CodeBuild — Docker-fallback bundling would require privileged mode in the pipeline and must never be triggered.
- Environment variables (only what each function needs): `TABLE_NAME`, `EMBEDDING_MODEL_ID` (default `amazon.titan-embed-text-v2:0`, a stack prop), `VECTOR_INDEX_NAME` (`RecipeEmbeddingIndexV3`), `SIMILARITY_THRESHOLD` (search only, default `"0.15"`; calibrated to Titan Text Embeddings V2, whose cross-vocabulary paraphrase matches measure only ~0.21-0.26 cosine similarity).
- `logGroup` per function with the stage-appropriate retention from the table in Section 5.

### 5.3 IAM — exact grants, nothing broader

Prefer explicit `PolicyStatement`s over the broad `grant*` bundles so the policy is exactly this:

| Function                     | DynamoDB actions (resource)                                        | Bedrock               |
| ---------------------------- | ------------------------------------------------------------------ | --------------------- |
| create-recipe                | `dynamodb:PutItem` (table ARN)                                     | `bedrock:InvokeModel` |
| get-recipe                   | `dynamodb:GetItem` (table ARN)                                     | —                     |
| update-recipe                | `dynamodb:PutItem` (table ARN)                                     | `bedrock:InvokeModel` |
| delete-recipe                | `dynamodb:DeleteItem` (table ARN)                                  | —                     |
| search-recipes               | `dynamodb:SearchVectors` (table ARN **and** `${tableArn}/index/*`) | `bedrock:InvokeModel` |
| vector-index readiness check | `dynamodb:DescribeTable` (table ARN)                               | —                     |

Bedrock resource ARN (note the empty account field — foundation models are account-less):
`arn:${partition}:bedrock:${region}::foundation-model/${modelId}`

A CDK assertions test must lock this in (Section 11).

## 6. The `VectorIndex` construct (native index and readiness gate)

This construct replaces the reference project's post-deploy script. It must be a first-class part of the stack so that a deployment does not complete until the index is queryable. Section 20 records the move from the earlier custom resource, which created the index with `UpdateTable`.

- The construct declares the index on the table's L1 resource. It appends one entry to `CfnTable.vectorIndexes` and adds each inline filter attribute to the table's `AttributeDefinitions`. The L2 `Table` has no vector index API.
- Construct props: `table: Table` (a table that this app defines), `indexName`, `vectorAttributeName`, `dimensions`, `distanceFunction`, `inlineFilterAttributes: { name: string; type: "S" | "N" }[]`, `projectionType`, `logRetention`, `logRemovalPolicy`.
- CloudFormation starts the index build and continues. It does not wait for the index. The construct therefore has a readiness resource (`Custom::VectorIndexReady`, properties `TableName` and `IndexName`). It uses the **custom resource Provider framework** (`custom_resources.Provider`) with two `NodejsFunction` handlers. The bundling rules are the same as Section 5.2.
- Provider settings: `queryInterval: Duration.seconds(15)`, `totalTimeout: Duration.minutes(30)` (backfill on a pre-populated table can take a while; on a fresh table it is fast).
- The readiness resource owns nothing. The table resource creates and deletes the index. The readiness check has `dynamodb:DescribeTable` on the table ARN and no other DynamoDB action.
- The construct acknowledges validation rule `CloudFormation-Validate::E3039` on the table resource. The rule counts key schemas only, so it reports the filter attributes as unused definitions. DynamoDB requires them.

### 6.1 `on-event.ts` behavior

- **Create/Update:** return `{ PhysicalResourceId: "<TableName>/<IndexName>" }`. No AWS call.
- **Delete:** return the physical id from the event. No AWS call.

### 6.2 `is-complete.ts` behavior

- **Create/Update:** `DescribeTable`; complete when the entry for `IndexName` in `Table.VectorIndexes` has `IndexStatus === "ACTIVE"` and `Backfilling` is not `true`. An index that the table does not list is not complete.
- **Delete:** complete at once. No AWS call.

### 6.3 Wiring

`new VectorIndex(this, "RecipeVectorIndex", { table, indexName: "RecipeEmbeddingIndexV3", vectorAttributeName: "embedding", dimensions: 1024, distanceFunction: "COSINE", inlineFilterAttributes: [{ name: "cuisine", type: "S" }, { name: "prepTimeMinutes", type: "N" }, { name: "cookTimeMinutes", type: "N" }, { name: "servings", type: "N" }], projectionType: "ALL" })`. Add `node.addDependency` from the API deployment to the `VectorIndex` construct, so a fresh stack cannot serve traffic before the index is ready. The search function and the AppSync function each call `node.addDependency(vectorIndex)`, so CloudFormation switches them to a new index name only after the new index is `ACTIVE`.

### 6.4 Index replacement

Index configuration is immutable. CloudFormation creates or deletes one index per stack operation, and a global secondary index counts as an index. A replacement therefore needs two deployments:

1. Add a second `VectorIndex` construct with a new construct ID and a new index name. Point `VECTOR_INDEX_NAME` and each `addDependency` call at the new construct. Deploy. The readiness resource of the new construct holds the function updates until the new index is `ACTIVE`.
2. Remove the old `VectorIndex` construct. Deploy. CloudFormation deletes the old index.

Promote the first deployment to Prod before the second one reaches the Prod approval. A Prod update that takes both steps at once is a stack operation with one index create and one index delete, which CloudFormation does not support.

## 7. HTTP interface

### 7.1 Contract-first with `SpecRestApi`

- `openapi/openapi.yaml` remains the single source of truth. Start from the reference project's spec (it is good: gateway request validators, bounded strings, patterns, response links) and apply the changes in 7.2.
- In the stack, load the YAML at synth time (`js-yaml`), walk the object, and replace the string placeholders `${CreateRecipeFunctionArn}` etc. inside the `x-amazon-apigateway-integration.uri` values with the real function ARNs (CDK token concatenation inside the URI string is fine). Feed the result to `apigateway.SpecRestApi` with `ApiDefinition.fromInline(...)`.
- `deployOptions`: stage name `prod`, `throttlingRateLimit: 20`, `throttlingBurstLimit: 40`.
- For each function, add an invoke permission for `apigateway.amazonaws.com` scoped with `sourceArn: api.arnForExecuteApi("*")` — `SpecRestApi` does not do this for you.

### 7.2 Contract changes relative to the reference spec

1. `SearchInput`: `query` gets `maxLength: 1000` (keep `minLength: 1`); add optional `cuisine` (same pattern and bounds as the recipe field) and optional `topK` (integer, 1–25). Section 18 adds five more optional filter fields: `cuisines`, `excludeCuisines`, `maxPrepTimeMinutes`, `maxCookTimeMinutes`, and `minServings`.
2. `SearchResult`: replace `score` with two fields — `similarity` (number, −1..1, higher is better) and `distance` (number, ≥0, raw engine score). Mark both plus `recipeId` and `name` as `required` and set `additionalProperties: false` so the contract tests can actually catch drift.
3. Add `additionalProperties: false` to `RecipeInput`, `Ingredient`, and `SearchInput`.
4. Security: `components.securitySchemes.ApiKeyAuth: { type: apiKey, in: header, name: x-api-key }` and `security: [{ ApiKeyAuth: [] }]` on every operation.
5. Keep the reference spec's request validators, gateway responses, examples, and operation links as-is.

### 7.3 API key and usage plan

- `api.addApiKey(...)` + `api.addUsagePlan(...)` with `throttle: { rateLimit: 10, burstLimit: 20 }` and a quota of 10,000 requests/day; attach the key and the deployed stage to the plan.
- Output the API key **id** (not value) as a stack output; the README documents retrieving the value with `aws apigateway get-api-key --api-key <id> --include-value`.

## 8. Lambda handler specifications

All handlers: parse defensively, validate even though the gateway also validates (defense in depth), log a structured JSON line per request (`level`, `msg`, `recipeId`/`query` where relevant, `error` details on failure), and return errors through a shared helper so 4xx bodies are `{ "error": "<specific reason>" }` and every 500 body is exactly `{ "error": "Internal server error" }` with details only in the log.

### 8.1 `shared/embedding.ts`

- `buildEmbeddingText(recipe)`: concatenate name, description, `Cuisine: <cuisine>.`, `Dietary: <tags>.` (when present), `Ingredients: <names>.` — same as the reference **minus the prep/cook time sentence** (numeric times add noise to the vector; times remain stored attributes).
- `generateEmbedding(text)`: Bedrock `InvokeModelCommand` on `EMBEDDING_MODEL_ID` with body `{ inputText, dimensions: 1024, normalize: true }`; parse `embedding` from the response. Throw a typed error on Bedrock validation failures so callers can map to 400.

### 8.2 create-recipe — `POST /recipes`

Validate required fields and numeric ranges (integers; prep/cook 0–10080; servings 1–1000). `recipeId = randomUUID()`. Build embedding text, generate embedding, single `PutItem` with `ConditionExpression: "attribute_not_exists(recipeId)"` (paranoia against UUID collision costs nothing). Item shape matches the reference: strings, numbers, `dietary` as a string list, `ingredients` as a list of maps, `steps` as a string list, `embedding` as `{ L: [{ N }, ...] }`. Return 201 `{ recipeId, message: "Recipe created" }`.

### 8.3 get-recipe — `GET /recipes/{recipeId}`

`GetItem`, 404 when absent, `unmarshall`, **delete the `embedding` field**, return 200.

### 8.4 update-recipe — `PUT /recipes/{recipeId}`

Same validation as create. Regenerate the embedding, then a **single** `PutItem` with `ConditionExpression: "attribute_exists(recipeId)"`. Map `ConditionalCheckFailedException` → 404. No `GetItem`. Return 200 `{ recipeId, message: "Recipe updated" }`.

### 8.5 delete-recipe — `DELETE /recipes/{recipeId}`

As the reference: conditional `DeleteItem` on `attribute_exists(recipeId)`, `ConditionalCheckFailedException` → 404.

### 8.6 search-recipes — `POST /recipes/search`

1. Validate `query` (string, 1–1000 chars). Clamp `topK` to 1–25, default 5. Validate the optional filters (`cuisine`, `cuisines`, `excludeCuisines`, `maxPrepTimeMinutes`, `maxCookTimeMinutes`, `minServings`) through `functions/search-recipes/filters.ts`; an invalid filter returns 400 (see Section 18).
2. Embed the query with the shared module (identical model + dimensions as write time — this invariant is what makes the search meaningful).
3. `SearchVectorsCommand` per ground truth 8; include `SearchConditionExpression`/`ExpressionAttributeValues` only when at least one filter was provided. `filters.ts` builds the expression; the conditions are joined with `AND`. Always send the projection and `ReturnConsumedCapacity: "TOTAL"` (Section 19).
4. For each result: `distance = Score`, `similarity = 1 − Score` (round to 4 decimal places). Drop results with `similarity < SIMILARITY_THRESHOLD`. Map item attributes to the response shape (recipeId, name, cuisine, description, dietary, prepTimeMinutes, cookTimeMinutes, servings, similarity, distance).
5. Return 200 `{ query, <each supplied filter>, results, nextCursor? }`. An empty `results` array is a valid, expected outcome.
6. Map Bedrock input-validation errors to 400; everything else unexpected to the sanitized 500.

## 9. Seed and smoke scripts

- `scripts/seed.ts`: loads the seed file `scripts/data/catalog.json` (a copy of the Prod catalog, in the `RecipeInput` shape) through the GraphQL API (reads `GRAPHQL_URL` and `GRAPHQL_API_KEY` from env). It creates each recipe whose name the stage does not hold, 3 at a time, so a second run creates only what the first run did not. The rules are in `scripts/seeding.ts`. (The first seeder posted ~12 demo recipes and was not idempotent.)
- `scripts/export.ts`: writes the catalog of a stage as a seed file for `scripts/seed.ts`. It reads the public list (`GET /recipes`, 50 recipes for each request), so it needs no key; with no `API_URL` it reads Prod. The default file is `scripts/data/catalog.export.json` (not in the repository), and `--out=<file>` names another file. A record holds the content of a recipe only (no id, no owner, no rating, no image). The records are in name order and the keys in a fixed order, so an export of a stage that did not change gives the same bytes again. It writes no file when the seeder would refuse a record (a recipe that `validateRecipeInput` refuses, or a name that the stage holds two times). The rules are in `scripts/exporting.ts`.
- `scripts/smoke.ts`: (1) create a distinctive recipe, (2) get it and assert the embedding is absent, (3) search with a paraphrase of it (no shared keywords) on the largest page (`topK` 25: a stage with a full catalog holds recipes that are closer to the paraphrase, so the default page of 5 does not reach it) and assert it appears with `similarity` above threshold and that results are sorted by `similarity` descending, (4) search with the `cuisine` filter and assert only that cuisine returns, then run the filter probes from `scripts/smoke-filter-probes.ts` and the conflicting-cuisine-filter check (Section 18), (5) update it and assert 200, (6) update a random id and assert 404, (7) delete it. Exit non-zero on any failure.

## 10. Bruno collection (manual testing)

A complete Bruno collection lives in `bruno/` so the endpoints can be exercised by hand from the Bruno desktop app (File → Open Collection → select the `bruno/` folder). It is plain text and reviewed like any other code.

### 10.1 Collection plumbing

- `bruno/bruno.json`: `{ "version": "1", "name": "recipe-catalog", "type": "collection" }`.
- `bruno/collection.bru` sets the API key header once for every request:

  ```
  headers {
    x-api-key: {{apiKey}}
  }
  ```

- `bruno/environments/Dev.bru` and `Prod.bru`:

  ```
  vars {
    baseUrl: https://REPLACE-ME.execute-api.REGION.amazonaws.com/prod
  }
  vars:secret [
    apiKey
  ]
  ```

  `baseUrl` is committed with a placeholder the user pastes over after deploying. `apiKey` is declared as a **secret var** so its value is entered in the Bruno UI and stored locally, never committed. The README explains both.

### 10.2 Happy-path requests (sequenced — the collection runner executes them in order as a manual smoke suite)

Every request carries `meta.seq` for ordering and `assert` blocks for status codes. `Create Recipe.bru` is the canonical example of the exact file format; produce the others in the same shape:

```
meta {
  name: Create Recipe
  type: http
  seq: 1
}

post {
  url: {{baseUrl}}/recipes
  body: json
  auth: none
}

body:json {
  {
    "name": "Spicy Chicken Stew",
    "cuisine": "mexican",
    "dietary": ["gluten-free"],
    "prepTimeMinutes": 15,
    "cookTimeMinutes": 45,
    "servings": 4,
    "description": "A fiery, slow-simmered chicken stew with chipotle and tomatoes.",
    "ingredients": [
      { "name": "chicken thighs", "amount": "600", "unit": "g" },
      { "name": "chipotle peppers", "amount": "2", "unit": "pieces" }
    ],
    "steps": ["Brown the chicken", "Simmer with chipotle and tomatoes for 45 minutes"]
  }
}

assert {
  res.status: eq 201
  res.body.recipeId: isDefined
}

script:post-response {
  bru.setVar("recipeId", res.body.recipeId);
}
```

1. **Create Recipe** (seq 1) — as above; captures `recipeId` into a runtime var for the rest of the run.
2. **Get Recipe** (seq 2) — `GET {{baseUrl}}/recipes/{{recipeId}}`; assert `res.status: eq 200` and `res.body.embedding: isUndefined`.
3. **Update Recipe** (seq 3) — `PUT` with a modified description and an extra ingredient; assert 200.
4. **Search Recipes** (seq 4) — `POST {{baseUrl}}/recipes/search` with `{ "query": "hot and hearty poultry dish" }` (deliberately no keyword overlap with the created recipe); assert 200, plus a `tests` block using chai to assert `res.body.results` is an array and is sorted by `similarity` descending.
5. **Search With Cuisine Filter** (seq 5) — body `{ "query": "something spicy", "cuisine": "mexican", "topK": 3 }`; assert 200 and a `tests` block asserting every result's `cuisine` equals `mexican`.
6. **Search With Filters** (seq 6) — body `{ "query": "hot and hearty poultry dish", "cuisines": ["mexican", "thai"], "maxPrepTimeMinutes": 30, "maxCookTimeMinutes": 60, "minServings": 2, "topK": 5 }`; assert 200 and a `tests` block asserting that every result has a `cuisine` in the list, `prepTimeMinutes` at most 30, `cookTimeMinutes` at most 60, and `servings` at least 2. The `graphql/` folder has the same request (seq 6) with the same assertions on `data.searchRecipes.results`.
7. **Delete Recipe** (seq 7) — `DELETE {{baseUrl}}/recipes/{{recipeId}}`; assert 200.

### 10.3 `errors/` folder — negative cases

1. **Create Invalid Recipe** — body missing `name` and `ingredients`; assert `res.status: eq 400` (gateway request validation, not the Lambda).
2. **Get Missing Recipe** — hardcoded random UUID; assert 404.
3. **Update Missing Recipe** — hardcoded random UUID with a valid body; assert 404 (exercises the conditional write).
4. **Search Query Too Long** — a `script:pre-request` block runs `bru.setVar("longQuery", "x".repeat(2000));` and the body is `{ "query": "{{longQuery}}" }`; assert 400 (rejected at the gateway by `maxLength`, never reaches Bedrock).
5. **Wrong Api Key** — request-level `headers { x-api-key: not-a-real-key }` overriding the collection header; assert 403.
6. **Search Conflicting Cuisine Filters** — body `{ "query": "stew", "cuisine": "mexican", "cuisines": ["mexican", "thai"] }`; assert 400 and a `tests` block asserting `res.body.error` equals `Use only one of cuisine, cuisines, excludeCuisines`. The body is valid for the gateway schema, so the Lambda returns this 400.

The collection is also runnable headlessly with `npx @usebruno/cli run bruno --env Dev` — do not add it to the pipeline (Schemathesis and `smoke.ts` cover automation); it exists for manual use.

## 11. Tests

- **Unit (vitest + `aws-sdk-client-mock`):** score conversion math (distance 0.15 → similarity 0.85), threshold filtering, topK clamping, `ConditionalCheckFailedException` → 404 in update and delete, 500 bodies never contain internal messages, `buildEmbeddingText` output has no prep/cook sentence, search sends `SearchConditionExpression` only when the request has a filter (Section 18 lists the filters), search projects exactly the stored attributes of a result and logs `vectorSearchRequestBytes` (Section 19).
- **CDK assertions (`aws-cdk-lib/assertions`):** table is `PAY_PER_REQUEST`; the search function's policy contains `dynamodb:SearchVectors` and does **not** contain `dynamodb:*` or any `dynamodb:Put*`/`Delete*`; every function's policy is limited to its table ARN; log retention is set on all log groups; the table declares the vector index with dimensions/distance/index name; the readiness resource exists for the same table and index; no policy contains `dynamodb:UpdateTable`. Run these against a synthesized `AppStage`, not the pipeline stack.
- Do not attempt to unit test the live vector index; that is what `smoke.ts` is for.

## 12. Delivery pipeline (CDK Pipelines — no GitHub Actions)

Continuous delivery uses the **CDK Pipelines** library (`aws-cdk-lib/pipelines`): a self-mutating CodePipeline that deploys Dev, validates it, and promotes to Prod behind a manual approval. There is no `.github/workflows/` directory in this repository.

### 12.1 `PipelineStack`

- Source: `CodePipelineSource.connection("<owner>/recipe-catalog-cdk", "main", { connectionArn })`. The CodeStar Connections GitHub connection is a **one-time manual setup** (console: Developer Tools → Settings → Connections → create, authorize the GitHub app, copy the ARN); its ARN is supplied via cdk.json context key `codestarConnectionArn`. The pipeline triggers on every push to `main` — no path filtering.
- Synth step: `ShellStep("Synth", { input: source, commands: ["npm ci", "npm test", "npx cdk synth"] })`. Unit tests and CDK assertions gate synthesis — a failing test means nothing deploys.
- Pipeline: `new pipelines.CodePipeline(this, "Pipeline", { pipelineName: "Recipecatalog", synth, crossAccountKeys: false })`. Self-mutation stays at its default (enabled): pipeline definition changes take effect on the next push without redeploying from a workstation. `crossAccountKeys: false` because this is single-account (avoids the KMS key cost; flip it on if a second account ever enters the picture).
- No Docker anywhere in the pipeline: `NodejsFunction` bundling must resolve local `esbuild` (Section 5.2). If a build log ever shows Docker bundling, that is a defect.

### 12.2 Stages

1. **Dev:** `pipeline.addStage(new AppStage(this, "Dev", { stage: "dev", env }), { post: [validateDev] })`.
2. **Prod:** `pipeline.addStage(new AppStage(this, "Prod", { stage: "prod", env }), { pre: [new ManualApprovalStep("PromoteToProd")] })`.

### 12.3 The `ValidateDev` step

A `CodeBuildStep` (not a plain `ShellStep` — it needs an IAM statement), wired with `envFromCfnOutputs: { API_URL: dev.apiUrl, API_KEY_ID: dev.apiKeyId }`:

1. `API_KEY=$(aws apigateway get-api-key --api-key "$API_KEY_ID" --include-value --query value --output text)` — requires `rolePolicyStatements` granting `apigateway:GET` on `arn:${partition}:apigateway:${region}::/apikeys/*`.
2. `npm ci && npx tsx scripts/smoke.ts` (smoke reads `API_URL` and `API_KEY` from env).
3. Install a **pinned** Schemathesis version with pip and run it against `$API_URL` using `openapi/openapi.yaml`, passing the header `x-api-key: $API_KEY`. Schemathesis changed CLI flags between major versions — match the flags to the pinned version's documentation rather than assuming.

Because the readiness resource in the `VectorIndex` construct blocks the Dev deployment until the index is `ACTIVE`, this step needs **no waits, sleeps, or readiness polling** — add a comment in the step saying exactly that so nobody reintroduces one.

### 12.4 Environments summary

| Environment    | Created by                                | Purpose                                       | Teardown                                 |
| -------------- | ----------------------------------------- | --------------------------------------------- | ---------------------------------------- |
| Sandbox-<name> | developer, `cdk deploy -c sandbox=<name>` | pre-merge experimentation                     | `cdk destroy -c sandbox=<name>`          |
| Dev            | pipeline, automatic                       | integration target for smoke + contract tests | delete stack manually if ever needed     |
| Prod           | pipeline, after manual approval           | the real thing                                | protected (RETAIN + deletion protection) |

Per-pull-request ephemeral environments are intentionally out: CodePipeline is branch-triggered, and sandbox stages cover pre-merge testing.

### 12.5 Bootstrap and first deploy

Document in the README: `npx cdk bootstrap aws://<account>/<region>` (modern bootstrap) once, create the GitHub connection once, then a single workstation `npx cdk deploy RecipecatalogPipeline`. Every subsequent change — including changes to the pipeline itself — ships by pushing to `main`.

## 13. package.json and tooling

- `type: module`, `engines.node >= 24`.
- Dependencies: `@aws-sdk/client-dynamodb` (>= 3.1105.0), `@aws-sdk/client-bedrock-runtime`, `@aws-sdk/util-dynamodb`. Dev: `aws-cdk-lib`, `constructs`, `aws-cdk`, `esbuild`, `typescript`, `vitest`, `aws-sdk-client-mock`, `@types/aws-lambda`, `js-yaml` + types, `tsx`.
- Scripts: `build` (tsc noEmit), `test`, `synth`, `deploy:pipeline` (`cdk deploy RecipecatalogPipeline`), `deploy:sandbox` (`cdk deploy --all -c sandbox=$USER`), `seed`, `smoke`.
- Nothing in this file may reference any other project. (The reference repo shipped a package.json from a different codebase; do not repeat that.)

## 14. README requirements

Cover: prerequisites (Node 24, CDK bootstrap, Bedrock model access enabled for Titan Text Embeddings V2 in the target region, the one-time CodeStar GitHub connection); the on-demand-capacity fact and the CloudFormation readiness fact from Section 2 in two sentences; the pipeline model (push to `main` → tests → Dev → validation → manual approval → Prod) and the first-deploy steps from 12.5; sandbox stage usage; how to fetch the API key; Bruno setup (open the `bruno/` folder, pick the Dev environment, paste `baseUrl`, enter `apiKey` as the secret var, run the collection top to bottom); the score semantics (`similarity` = 1 − cosine distance, higher is better); the immutability rule for the index and how to replace an index (two deployments, Section 6.4); and a cost note: every create/update/search invokes Bedrock; vector writes, storage, and searches are metered by DynamoDB separately from standard table usage; and the pipeline itself accrues CodePipeline/CodeBuild charges.

## 15. Non-goals

No frontend, no CORS, no vector index partition key (single-tenant demo scale; document in the README that high-volume multi-tenant usage would add one — noting it scopes each search call and is a scale mechanism, not access control), no DynamoDB Streams / async embedding path, no custom domain, no multi-region, no multi-account pipeline, no per-pull-request ephemeral environments (see 12.4).

## 16. Acceptance criteria

1. `npm test` passes: all unit tests and all CDK assertion tests, including the least-privilege assertions in Section 11.
2. `npx cdk synth` succeeds for the pipeline and (with `-c sandbox=ci`) for a sandbox stage, with zero placeholder strings left in the synthesized API definition.
3. After the one-time bootstrap, connection setup, and `cdk deploy RecipecatalogPipeline`, a push to `main` runs Synth → Dev deploy → ValidateDev → manual approval gate → Prod, with no failures up to the gate.
4. The Dev deployment does not report success until the vector index is `ACTIVE`, and `ValidateDev` passes immediately with no retries, sleeps, or readiness polling.
5. A commit that only edits `lib/pipeline-stack.ts` self-mutates the pipeline on the next push before any stage deploys.
6. No pipeline build uses Docker bundling (build logs show local esbuild bundling only).
7. A semantic query with no keyword overlap (e.g. "hot and hearty poultry dish" after seeding a spicy chicken stew) returns that recipe with `similarity > 0.15`, and results are ordered by `similarity` descending.
8. The search Lambda's synthesized IAM policy contains exactly `dynamodb:SearchVectors` for DynamoDB and `bedrock:InvokeModel` for Bedrock.
9. Requests without `x-api-key` are rejected with 403 by the gateway; requests with the key succeed.
10. A 4,000-character search query is rejected with 400 at the gateway (never reaches Bedrock).
11. `PUT` on a nonexistent recipe returns 404 via the conditional write (verify no `GetItem` appears in the update handler).
12. `GET /recipes/{id}` responses never contain an `embedding` field.
13. Changing `dimensions` in the `VectorIndex` props without renaming the index fails deployment with the explicit immutability error; renaming the index deploys a replacement successfully.
14. The Bruno collection opens in Bruno without errors; with a seeded Dev environment configured, running the six happy-path requests top to bottom passes every assert (including embedding absence on Get and result ordering on Search), and each request in `errors/` returns its expected status (400/404/400/403).
15. `cdk destroy -c sandbox=<name>` tears a sandbox down cleanly with no orphaned resources.

## 17. Addendum: listing and pagination (2026-08-24)

Added after initial delivery, superseding the original "no pagination of search results" non-goal:

- `GET /recipes` (list-recipes function) returns a cursor-paginated, name-ordered list backed by a sparse GSI `RecipeListIndex` (partition key `entityType` = `"RECIPE"`, sort key `name`, projection INCLUDE of all public attributes, never the embedding). IAM: exactly `dynamodb:Query` on the index ARN. Items written before the index existed lack `entityType` and stay invisible until re-written.
- `POST /recipes/search` accepts an optional `cursor`; `topK` (1-25, default 5) is the page size. `SearchVectors` has no native pagination (`TopK` cap 100), so each page fetches the full 100-candidate pool and slices at the cursor offset. Cursors carry a fingerprint binding them to their exact query and filters; mismatches return 400. Paging beyond 100 candidates is not possible.
- Cursors are opaque base64url JSON, validated structurally server-side. Gateway request validators do not check query-parameter ranges, so the list handler rejects out-of-contract `pageSize` with 400 rather than clamping.

## 18. Addendum: search filters (2026-11-22)

On 2026-11-20, DynamoDB vector search added `<>`, `IN`, `NOT`, `OR`, and Number range operators to `SearchConditionExpression`. Search now accepts five more optional filters, on the REST API and the GraphQL API. Design record: `docs/superpowers/specs/2026-11-22-search-filters-design.md`.

| Field | Type | Bounds | Condition sent to DynamoDB |
| --- | --- | --- | --- |
| `cuisine` | string | recipe `cuisine` rules | `cuisine = :cuisine` |
| `cuisines` | array of string | 1-10 items, each item follows the `cuisine` rules | `cuisine IN (:cuisine0, :cuisine1, ...)` |
| `excludeCuisines` | array of string | 1-10 items, each item follows the `cuisine` rules | `NOT (cuisine IN (:excluded0, :excluded1, ...))` |
| `maxPrepTimeMinutes` | integer | 0-10080 | `prepTimeMinutes <= :maxPrepTimeMinutes` |
| `maxCookTimeMinutes` | integer | 0-10080 | `cookTimeMinutes <= :maxCookTimeMinutes` |
| `minServings` | integer | 1-1000 | `servings >= :minServings` |

Rules:

- A request uses at most one of `cuisine`, `cuisines`, `excludeCuisines`. More than one returns 400.
- The handler joins the conditions with `AND`, in the table order. With no filter it sends no `SearchConditionExpression`.
- The handler removes duplicates from each list and sorts the list before use. The response returns the normalized list.
- Cuisine matching is exact and case-sensitive.
- A value of the wrong type or outside its bounds returns 400, and the message names the field. Filter values are not clamped. `topK` keeps its clamp.

The cursor fingerprint covers the query and every normalized filter: a JSON array with one fixed position per field, then SHA-256, then the first 16 hex characters. A cursor used with a different filter returns 400 `cursor does not match this query`.

A recipe saved without times stores 0 and passes every max-time filter. A recipe saved without servings stores 1.

Index: the three Number filters need three more inline filter attributes, and index configuration is immutable. The index is therefore replaced. The new index is `RecipeEmbeddingIndexV2` with inline filter attributes `cuisine` (S), `prepTimeMinutes` (N), `cookTimeMinutes` (N), `servings` (N). The construct ID stays `"RecipeEmbeddingIndex"`, so CloudFormation updates the same custom resource. Order inside the one stack update:

1. The custom resource creates `RecipeEmbeddingIndexV2` and waits until it is `ACTIVE` with no backfill.
2. CloudFormation updates the search function and the AppSync function (new code, new index name). Both depend on the index resource, so this step cannot start earlier.
3. CloudFormation updates the API Gateway deployment and the AppSync schema. The REST API definition references the function ARNs, and the GraphQL API has an explicit dependency on the AppSync function, so this step follows step 2.
4. In the cleanup phase, the custom resource deletes `RecipeEmbeddingIndex`.

Rollback: `on-event.ts` treats "index already exists" as success. A rollback to the old name is a no-op, and CloudFormation then deletes the new index.

Follow-up (not part of this change): move the index from the custom resource to the CloudFormation-native `VectorIndexes` property. It needs `aws-cdk-lib` 2.272.0 or later and its own design. Done on 2026-12-15; see Section 20.

## 19. Addendum: search projection and consumed capacity (2026-12-15)

The search call sends two more request options. The HTTP contract and the GraphQL contract do not change. IAM does not change: both options are part of `dynamodb:SearchVectors`.

- `ProjectionExpression` names the eight stored attributes that a search result returns: `recipeId`, `name`, `cuisine`, `description`, `dietary`, `prepTimeMinutes`, `cookTimeMinutes`, `servings`. DynamoDB no longer returns `entityType`, `ingredients`, and `steps`. The handler never used them.
- Every projected name uses a `#` alias in `ExpressionAttributeNames`. `name` is a DynamoDB reserved word, and a raw `name` returns `ValidationException`.
- The list is `PROJECTED_ATTRIBUTES` in `functions/search-recipes/core.ts`. The compiler rejects a list that does not match `SearchResultShape`. A new result field therefore needs a new key in the list.
- `ReturnConsumedCapacity: "TOTAL"` makes the response carry `ConsumedCapacity.VectorSearchRequestBytes`. The `search complete` log line records the value as `vectorSearchRequestBytes`.

Measured on the Dev index on 2026-12-15 (14 items, `TopK` 100):

- The projection does not change `VectorSearchRequestBytes`: 21733 with the projection and 21733 without it. The projection makes the response smaller only.
- A filter lowers the value: 17278 for a filter that matched 4 items.
- `TOTAL` and `INDEXES` return the same `ConsumedCapacity` shape.

## 20. Addendum: native vector index (2026-12-15)

The table resource now declares the vector index with the CloudFormation `VectorIndexes` property. The custom resource that created the index with `UpdateTable` is removed. Sections 2, 5, 6, 11, and 12 describe the current design. `aws-cdk-lib` is 2.279.0 and `aws-cdk` is 2.1151.0.

Facts that drive the design:

- CloudFormation does not wait for an index to become active. The CloudFormation reference states this for global secondary indexes. The readiness resource makes the deployment correct in both cases: if CloudFormation does wait, the readiness check is complete at its first poll.
- `SearchVectors` returns `ValidationException` while an index backfills (API reference, `VectorIndexDescription.Backfilling`).
- In one stack operation, CloudFormation creates or deletes one index. A global secondary index counts as an index.
- The sub-properties of a `VectorIndexes` entry do not support updates.
- If a stack operation rolls back, CloudFormation might not delete an index that it added. Delete that index manually.

Decision: the table resource owns the index, and a readiness-only custom resource keeps the rule that a deployment does not report success before the index is `ACTIVE`. Two alternatives were rejected:

- The native property with no readiness resource. CloudFormation would update the search functions while the new index builds, and search would fail for the build time (about 8.5 minutes on these tables). `ValidateDev` would also need readiness polling, which Section 12.3 forbids.
- Adoption of `RecipeEmbeddingIndexV2` under the same name. CloudFormation would try to create an index that exists. The removal of the old custom resource would also delete the adopted index.

Migration, as one stack operation in each environment:

1. CloudFormation updates the table: four more attribute definitions and the new index `RecipeEmbeddingIndexV3`. `RecipeEmbeddingIndexV2` stays in service.
2. The readiness resource waits until `RecipeEmbeddingIndexV3` is `ACTIVE` with no backfill.
3. CloudFormation updates the search function and the AppSync function to the new index name, then the API Gateway deployment and the AppSync schema.
4. In the cleanup phase, CloudFormation deletes the old custom resource. Its handler, which is the code of the previous deployment, deletes `RecipeEmbeddingIndexV2`.

The construct ID changed from `"RecipeEmbeddingIndex"` to `"RecipeVectorIndex"`. A reused ID would give the readiness resource the logical ID of the old custom resource. CloudFormation would then update the old resource in place and send no Delete, and `RecipeEmbeddingIndexV2` would stay on the table.

Trade-off: an index replacement now needs two deployments (Section 6.4). The earlier custom resource needed one.

Not verified: a new stack that creates the table with a global secondary index and a vector index in the same operation. `CreateTable` accepts both parameters, but no new environment was deployed after this change.

## 21. Addendum: accounts, ownership, community, images, domains, web hosting (2026-12-16)

The service gets a public web application. Anyone browses and searches. A signed-in user publishes recipes with photos, comments, and rates. This addendum supersedes Section 5.2 (the function list), Section 7.3 (API key and usage plan), Section 8.4 (update handler), and the auth parts of Sections 9, 10, and 12.3.

### 21.1 Access

- Sign-in is a Cognito user pool: email address as the user name, a required `name` attribute (the display name), an email code for confirmation. One public client, no secret, SRP sign-in. Non-prod clients also allow `ADMIN_USER_PASSWORD_AUTH`, which only a caller with IAM permission on the pool can use.
- The REST API has no API key and no usage plan. A browser application cannot keep a key secret.
- Public operations: `listRecipes`, `getRecipe`, `searchRecipes`, `listComments` (and `listCuisines` since Section 22). Protected operations (Cognito authorizer, ID token in `Authorization`): `createRecipe`, `updateRecipe`, `deleteRecipe`, `createComment`, `deleteComment`, `getMyRating`, `rateRecipe`, `createUpload`, `listMyRecipes`.
- Throttles: 50 requests per second and a burst of 100 for the stage; 10 and 20 for `POST /recipes/search`, because every search calls Bedrock.
- AppSync keeps its API key and becomes the curator path: `ADMIN_CALLER`, recipes with no owner, permission to change any recipe. It serves the six catalog operations only.

### 21.2 Data

- Recipe items gain `ownerId`, `ownerName`, `imageKey`, `createdAt`, `updatedAt`, `ratingCount`, `ratingSum`. No index changes on the recipes table: the table takes one index operation per stack operation, and Prod receives many commits in one operation.
- `GET /recipes` reads the ids and the order from `RecipeListIndex` and loads the items with `BatchGetItem`.
- `CommunityTable` (`pk`, `sk`, on-demand; retained, protected, and with point-in-time recovery in Prod):
  - `RECIPE#<recipeId>` / `COMMENT#<uuidv7>`: a comment. UUIDv7 ids sort by time.
  - `RECIPE#<recipeId>` / `RATING#<userId>`: the one rating of a user for a recipe.
  - `USER#<userId>` / `RECIPE#<recipeId>`: a recipe that the user owns (`GET /me/recipes`).
- Transactions: create recipe (recipe + owner pointer), create comment (recipe-exists check + comment), rate (rating + `ADD` on the recipe totals, with a condition on the previous rating).
- Update is one conditional `UpdateItem`; delete is one conditional `DeleteItem`. Both use `attribute_exists(recipeId) AND ownerId = :callerId` and `ReturnValuesOnConditionCheckFailure: ALL_OLD`. A failed condition with an old item is 403; with no old item it is 404. Verified on the Dev table on 2026-12-16, together with `TransactWriteItems` on a table that has a vector index.
- A read that follows a person's own write is a consistent read. This includes the `BatchGetItem` of `GET /me/recipes` and the cleanup query after a recipe delete. The public list keeps the eventually consistent batch read.
- A rating transaction holds the recipe item for a moment. DynamoDB refuses every other write to that item in that time (`TransactionConflict` for a transaction, `TransactionConflictException` for a plain write), and the SDK does not retry it. Each write to a recipe item retries up to 4 times, 20 to 80 ms apart. Nothing is written on a conflict, so the retry is safe; a comment retry sends the same comment id.
- The display name comes from the `name` claim. A blank claim gives the generic name, never a part of the email address.

### 21.3 Images

- `POST /uploads` returns a presigned POST: key `uploads/<userId>/<uuid>.<ext>`, content type `image/jpeg`, `image/png`, or `image/webp`, size 1 byte to 5 MiB, valid for 300 seconds.
- The bucket is private (block public access, TLS only, S3-managed encryption). A CloudFront distribution with origin access control serves the images at its generated domain.
- `imageKey` on a recipe must be in the folder of the caller. `imageUrl` is `IMAGE_BASE_URL` + key.

### 21.4 Domains, CORS, web hosting

- `lib/stage-config.ts` maps each pipeline stage to a site domain and a hosted zone id (one zone and a site prefix for each stage since Section 23). The API is at `api.<site domain>`: an ACM certificate validated through the zone, a regional API Gateway domain (TLS 1.2), and an alias record. A sandbox has no domain.
- The site and the API are different origins, so CORS applies. Every Lambda response and every gateway response carries `Access-Control-Allow-Origin: *`. `lib/openapi.ts` adds an `OPTIONS` mock method to every path of the API definition at synth. `openapi.yaml` holds no `OPTIONS` operation.
- `<Stage>-RecipecatalogWeb` declares an Amplify Hosting app (no repository), one branch (`main`), a rewrite rule for client-side routes, security headers with a Content-Security-Policy, and the domain association. The pipeline uploads each build as a manual deployment.
- The stage stacks deploy after the pipeline stack, so a pipeline role cannot name a stage resource by ARN. `ValidateDev` reaches the user pool through the `recipecatalog:environment` tag (IAM condition `aws:ResourceTag`). A web deploy step has a role with a fixed name (`Recipecatalog-WebDeploy-<Stage>`), and the web stack of the stage gives that role its Amplify permissions.

### 21.5 Validation

- `ValidateDev` runs `scripts/with-test-users.ts`, which creates two confirmed users in the Dev pool, runs the smoke script and Schemathesis with their ID tokens, and deletes the users and their recipes at the end.
- The smoke script checks: 401 with the CORS header on all nine protected routes with no token; the preflight answer; owner-only update and delete (403 for another user, and for any user on a recipe with no owner); comments; ratings and their totals; an upload to S3 and the image through CloudFront; the custom domain.
- Schemathesis still excludes `ignored_auth`: four operations are public by design (five since Section 22).
- Before the smoke script, `ValidateDev` waits until 8 consecutive requests to the newest protected route answer 401 (at most 90 tries, 2 seconds apart). One correct answer proves one API Gateway node only.

### 21.5.1 Web application in the pipeline

- Synth runs `npm --prefix web ci`, `npm --prefix web test`, and `npm --prefix web run build` before `cdk synth`. The build generates the API types from `openapi/openapi.yaml`, checks the types, and builds the bundle.
- `WebE2E` runs the Playwright specs (`npm --prefix web run test:e2e`) beside `ValidateDev` (three browser engines and an accessibility audit since Section 22.4). Its build image is `mcr.microsoft.com/playwright:v<version>-noble`; the version comes from `web/package-lock.json`. The specs mock the API in the browser and use the mock account store, so they need no deployed stage.
- `DeployWebDev` runs after `ValidateDev` and `WebE2E`. `DeployWebProd` runs after the Prod stacks. Each one builds `web/` with the outputs of its stage (`VITE_API_URL`, `VITE_USER_POOL_ID`, `VITE_USER_POOL_CLIENT_ID`), makes a zip archive with the files at the top level, and runs `scripts/deploy-web.ts` (`ListJobs`, stop unstarted jobs, `CreateDeployment`, upload, `StartDeployment`, poll `GetJob`).
- IAM of a deploy step: the pipeline stack creates the role `Recipecatalog-WebDeploy-<Stage>` with no Amplify permission. `WebDeployPolicy` in `<Stage>-RecipecatalogWeb` gives the role `amplify:ListJobs`, `amplify:StopJob`, `amplify:CreateDeployment`, `amplify:StartDeployment`, and `amplify:GetJob` on the branch ARN of its own app and on `<branch ARN>/*`. Amplify checks `ListJobs` on `<branch ARN>/jobs/*` (its own refusal on 2026-12-16), not on the branch ARN that the service authorization reference lists, and such a path has no tags. A sandbox stage has no pipeline role and no policy.

### 21.6 Limits that this change accepts

- An upload that no recipe uses stays in the bucket.
- A recipe owner cannot delete the comments of other people on the recipe.
- The search route is public and calls Bedrock; the route throttle is the cost limit. AWS WAF is the next step for a real launch.
- Cognito sends email from its default sender, which has a low daily limit.
- The display name on a recipe or comment is a copy from the time of the write. A later name change does not update it.
- A write that meets transaction conflicts on all 4 attempts returns 500.

## 22. Addendum: list filters, cuisine counts, cook mode, and browser checks (2026-12-16)

A design review of the web application found that the filters did nothing without search words, that the cuisine list offered 23 cuisines with no sign of which ones the catalog holds, and that no program checked accessibility, a second browser engine, or a 320 px screen. This addendum records the backend changes and the rules that came from the review. The rules for the look and the behavior of the web application are in `web/DESIGN.md`.

### 22.1 List filters on `GET /recipes`

`GET /recipes` accepts the filters of the search as query parameters. A request with filters and no search words costs no Bedrock call.

| Parameter | Type | Bounds | Effect |
| --- | --- | --- | --- |
| `cuisines` | text, cuisines separated by `,` | 1-10 cuisines, each one follows the `cuisine` rules | The cuisines that `cuisineMode` applies to |
| `cuisineMode` | `include` or `exclude` | default `include` | `include`: only these cuisines. `exclude`: every cuisine except these |
| `maxPrepTimeMinutes` | integer | 0-10080 | `prepTimeMinutes` at or below the value |
| `maxCookTimeMinutes` | integer | 0-10080 | `cookTimeMinutes` at or below the value |
| `minServings` | integer | 1-1000 | `servings` at or above the value |

Rules:

- `functions/list-recipes/query.ts` turns the query text into the types of the core. The core validates with `parseSearchFilters` and builds the condition with `buildSearchCondition` (`functions/search-recipes/filters.ts`), so the list and the search have the same bounds, the same messages, and the same expression. Request values go in `ExpressionAttributeValues`.
- One list parameter plus a mode replaces the two list fields of the search (`cuisines`, `excludeCuisines`). A query string then cannot carry both lists, and the parameters are the same as the address parameters of the web application. A list has no `cuisine` parameter.
- `cuisineMode` with no `cuisines` changes nothing. An unknown `cuisineMode` returns 400.
- A number parameter is a plain decimal integer: no sign, no exponent, no empty text. Other text returns 400, and the message names the parameter.
- API Gateway decodes `+` in a query string as a space, so `cuisines=middle+eastern` selects `middle eastern`. The smoke script checks this.
- The GraphQL `listRecipes` query takes `cuisines`, `excludeCuisines`, `maxPrepTimeMinutes`, `maxCookTimeMinutes`, and `minServings` as arguments. A request uses at most one of the two lists.

Read path:

- The condition is the `FilterExpression` of the `Query` on `RecipeListIndex`. The index already projects `cuisine`, `prepTimeMinutes`, `cookTimeMinutes`, and `servings`, so the index does not change. IAM does not change.
- DynamoDB applies `Limit` before a filter. A filtered request therefore reads the index in batches of 100 entries (`FILTER_READ_BATCH`) until it has one match more than the page, the index ends, or the request has done 10 queries (`FILTER_QUERIES_MAX`).
- The extra match proves that a next page exists. `nextCursor` is then the index key of the last match on the page, so a full page is never followed by an empty page.
- A request that stops at the query bound returns the matches that it found (possibly none) and a `nextCursor` at the position that it reached. A client follows `nextCursor` until it is absent.
- A list cursor is a position in name order. It is not bound to the filters: a cursor that is sent with different filters continues from the same position.
- A request with no filter is one `Query` with `Limit` = page size, as before. The `recipes listed` log line records `filtered` and `queries`.

### 22.2 Cuisine counts: `GET /cuisines`

- `listCuisines` is public and takes no parameter. The response is `{ "items": [{ "cuisine": "italian", "count": 3 }] }`, in cuisine order. A cuisine with no recipe is absent.
- The function (`functions/list-cuisines`) queries the whole recipe partition of `RecipeListIndex` with `ProjectionExpression: cuisine` and counts in memory. Each execution environment keeps the result for 60 seconds (`CUISINE_COUNTS_TTL_MS`). The `cuisines counted` log line records the number of queries.
- IAM: exactly `dynamodb:Query` on the index ARN.
- REST only. The curator path has no use for the counts.
- The public operations are now five: `listRecipes`, `getRecipe`, `searchRecipes`, `listComments`, `listCuisines`. This replaces the count of four in Sections 21.1 and 21.5. `PUBLIC_OPERATIONS` in `test/stack.test.ts` pins the list.

Decision: a read of the index, not a stored counter. A counter item needs a write in the same transaction as every recipe create, update, and delete, on the REST path and on the curator path, and a wrong counter stays wrong until someone repairs it. The index read is always correct within one minute and needs no write path. Its cost grows with the catalog: one query page holds 1 MB of projected entries, and the projection of this index includes `ingredients` and `steps`. Move to a stored counter when the `queries` value in the log line shows more than a few pages.

### 22.3 Web application

`web/DESIGN.md` holds the rules. The ones that touch a contract or a code rule of this repository:

- **Filters with no search words.** The recipes page sends the filters of the address to `GET /recipes` when the address has no search words, and to `POST /recipes/search` when it has. The cuisine filter lists only the cuisines that `GET /cuisines` returns, each with its count.
- **Covers.** A recipe with no photo of its own shows a cover of color and type: a deep color for its cuisine and the first letter of its name. The site no longer shows a stock photo as the photo of a dish. The stock photos that stay are for the home page and the sign-in pages.
- **Match wording.** The site shows each result relative to the best result of the search, as a word ("Top match", "Close", "Related") and a meter of five segments. When the best `similarity` is below 0.3, the search has no real answer in the catalog: the words change to "Nearest" and "Related", the meter fills three segments at most, and the page says so. The site never shows the raw distance and never shows a percentage.
- **Cook mode.** `?cook=1` on a recipe page shows the ingredients and the method only, in larger type, and asks the browser for a screen wake lock. `?have=0.2` holds the positions of the ticked ingredients. Both live in the address only, so a reload keeps them and the site uses no Web Storage. "Start cooking" adds one history entry; a tick and "Leave cook mode" replace the entry.
- **No new connection target.** The wake lock is a browser API of the page itself. The Content-Security-Policy and the `Permissions-Policy` header do not change.

### 22.4 Browser checks in `WebE2E`

- The Playwright run has four projects: `desktop` (Chromium), `firefox`, `webkit`, and `mobile` (a Pixel 7 profile, `mobile.spec.ts` only). The Playwright container image already holds the three engines.
- `a11y.spec.ts` runs axe-core (`@axe-core/playwright`) with the WCAG 2.0, 2.1, and 2.2 level A and AA rule tags on every page kind, on the open dialog, and on the phone menu and the filter sheet. One exception is in the spec and in `web/DESIGN.md`: the "label in name" rule on the wordmark.
- `mobile.spec.ts` checks at 320 px that no page scrolls sideways, and on a phone that each control is at least 44 px and that the first search result is in the upper half of the screen.
- `web/src/styles/tokens.test.ts` computes the contrast of the color tokens (4.5:1 for text, 3:1 for control borders). `web/src/styles/accent.test.ts` counts the amber actions of each screen.
- `WebE2E` runs on `BUILD_GENERAL1_LARGE` (8 vCPUs, 16 GiB). Playwright starts one worker for each two CPUs, so the default machine (2 vCPUs) gives one worker for about 400 tests. `test/pipeline.test.ts` pins the compute type.
- The time limit of a test is for one page (30 seconds). A test that loads many pages takes its limit from the number of pages (`expectNoSidewaysScroll`, `giveSweepTime` in `web/e2e/support/layout.ts`), and an audit has 90 seconds.

Measured on 2026-12-16 in the Playwright container image on a workstation (arm64; the build machine is x86_64, so these are estimates):

- 2 CPUs and 5 workers: 13.3 minutes, 2 tests failed and 4 passed on a retry. Each failure was a time limit: a test with 7 page loads in Firefox and WebKit, an audit in WebKit, and one long form test in WebKit. No assertion failed.
- 3 CPUs and 4 workers, with the two time limit changes: 6.7 minutes, 401 passed, 2 skipped, no retry. The longest test took 16 seconds.

### 22.5 Limits that this change accepts

- A filtered page can be short, or empty with a `nextCursor`, when the matches are rare in a catalog of more than 1000 entries. The web application loads the next page on request.
- `GET /cuisines` reads the whole list index once per minute for each execution environment, and a count can be one minute old.
- A recipe written before `RecipeListIndex` existed has no `entityType`. It is absent from the list, from a filtered list, and from the counts (Section 17).
- The 0.3 "loose match" threshold and the example searches of the site were tuned on the 12 seed recipes. Measure again on a larger catalog.
- The screen wake lock depends on the browser. Where the browser has no wake lock or refuses it, cook mode says so and works without it.
- A program finds only a part of the accessibility defects. The axe run does not replace a test with a screen reader.

## 23. Addendum: the name Previa and the domain `previa.food` (2026-12-16)

The site has a new name and a new domain. Read this section with Section 21.4. Where the two differ, this section applies.

### 23.1 Name

- The name of the site is Previa. The earlier name was Mise.
- The name is in the web application (wordmark, tab titles, page copy, the credit of a recipe with no owner: "Previa kitchen"), in the sign-up email of the user pool, and in the documents.
- No AWS resource name, stack name, table name, or tag holds the name of the site. They keep `Recipecatalog`.

### 23.2 Domains

| Stage | Site | API |
| --- | --- | --- |
| Dev | `dev.previa.food` | `api.dev.previa.food` |
| Prod | `previa.food` | `api.previa.food` |

- One Route 53 public hosted zone, `previa.food`, holds the records of both stages. It exists before the first deployment, in the account of the stages. The name servers at the registrar are the name servers of the zone.
- `SiteDomain` is `{ zoneName, hostedZoneId, sitePrefix }`. Prod has an empty prefix: its site is at the apex of the zone. Dev has the prefix `dev`. `siteDomainNameOf` gives the address of a site, and `apiDomainNameOf` gives `api.` under it. A unit test refuses two stages with the same site name.
- The API domain is as in Section 21.4. The certificate validation record and the alias record go into the shared zone, so `ApiDomain` reads `zoneName` and not the name of the site.
- Each Amplify app has one domain association on the zone name with the prefix of its stage. This is the form that the Amplify Hosting guide gives for a host name under a Route 53 zone. Amplify lets two apps share a domain when no host name is in both.

### 23.3 What the first deployment of this change does

- CloudFormation replaces the certificate, the API Gateway domain name, its base path mapping, the alias record, and the Amplify domain association of the stage. It creates each new resource first and deletes the old one at the end of the stack update.
- The addresses under `philipdamra.dev` stop at that deployment. No redirect goes from an old address to a new one.
- The two earlier hosted zones are not part of any stack. No deployment deletes them.
- The user pool changes in place: only the text of the sign-up email changes. Accounts stay.
- The Dev site shows its earlier build under the new Content-Security-Policy from the web stack update to the end of `DeployWebDev`. That build calls the earlier API address, so the Dev site cannot load recipes in that time.

### 23.4 Limits that this change accepts

- The site sends `Strict-Transport-Security` with `includeSubDomains`, and the Prod site is at the apex of the domain. A browser that has opened the Prod site uses HTTPS for every host name under `previa.food`. Each new host name under the domain needs a certificate.
- `www.previa.food` has no record. A person who types it gets no site.
- Dev and Prod share one zone, so a wrong record in the zone can affect both stages. Both Amplify apps have their domain association on `previa.food`, so the removal of one association needs a check that the site of the other stage still has its records.
