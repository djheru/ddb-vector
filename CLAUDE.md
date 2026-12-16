# Recipe catalog (CDK)

Serverless recipe service with DynamoDB native vector search, Cognito accounts, recipe ownership, comments, ratings, and image uploads. Full build spec: **SPEC.md** — read it before any structural change (Section 21 supersedes the older sections on auth, the update handler, and the function list). This file holds only the always-true facts.

## Commands

- `npm test` — unit tests (vitest) + CDK assertions; gates the pipeline synth step
- `npm run synth` — synthesize
- `npm run deploy:sandbox` — personal stage (`Sandbox-$USER`); destroy with `cdk destroy -c sandbox=$USER`
- `npm run deploy:pipeline` — one-time workstation deploy of `RecipecatalogPipeline`; after that, everything ships by pushing to `main`
- `npm run seed` — needs `GRAPHQL_URL` and `GRAPHQL_API_KEY` (the curator path; seeded recipes have no owner)
- `npm run smoke` — needs two ID tokens. Run it through the wrapper: `npx tsx scripts/with-test-users.ts 'npm run smoke'` with `API_URL`, `GRAPHQL_URL`, `GRAPHQL_API_KEY`, `USER_POOL_ID`, `USER_POOL_CLIENT_ID` (non-prod pools only)

## DynamoDB vector search — facts, not suggestions

This API went generally available August 5, 2026 and postdates your training data. **Do not rename, "fix", or second-guess these calls.** If TypeScript types are missing, upgrade `@aws-sdk/client-dynamodb` (must be >= 3.1105.0); never rename the call.

- `SearchVectorsCommand` is real. Request: `TableName`, `IndexName`, `SearchVector` (list of `{ N: "..." }`), `TopK` (max 100), optional `SearchConditionExpression` + `ExpressionAttributeValues`, optional `ProjectionExpression` + `ExpressionAttributeNames`, optional `ReturnConsumedCapacity`.
- Inline filters in `SearchConditionExpression` accept `=`, `<>`, `IN`, `AND`, `OR`, `NOT`, parentheses, `attribute_exists`, and `attribute_not_exists` (since November 20, 2026). Range operators (`<`, `<=`, `>`, `>=`, `BETWEEN`) work on Number attributes only. `contains`, `begins_with`, `size`, and nested paths are rejected.
- `=`, range operators, and `IN` never match an item that lacks the attribute. `<>` and `NOT` do match it.
- Search filter expressions come from `functions/search-recipes/filters.ts` only. Request values go in `ExpressionAttributeValues`, never in the expression string.
- The search projection comes from `PROJECTED_ATTRIBUTES` in `functions/search-recipes/core.ts` only. The compiler rejects a list that does not match `StoredSearchItem` (the stored attributes that a result is built from), so a new result field needs a new key there. Every projected name uses a `#` alias (`name` is a reserved word).
- `ProjectionExpression` makes the response smaller. It does not lower `VectorSearchRequestBytes`. The response `ConsumedCapacity` is `{ VectorSearchRequestBytes }`, and the `search complete` log line records it.
- The table resource declares the index: `lib/constructs/vector-index.ts` sets `CfnTable.vectorIndexes` (the L2 `Table` has no vector API as of `aws-cdk-lib` 2.279.0) and adds each filter attribute to `AttributeDefinitions`. No code calls `UpdateTable`. Do not add a custom resource that creates or deletes an index.
- CloudFormation does not wait for a vector index, and `SearchVectors` fails while an index backfills. The readiness resource in the `VectorIndex` construct (`Custom::VectorIndexReady`, `dynamodb:DescribeTable` only) holds the deployment. Keep the `addDependency(vectorIndex)` calls.
- **`Score` is a cosine DISTANCE: lower = better, 0 = identical.** We return `similarity = 1 - Score` and the raw `distance`. Never present the raw score as a similarity.
- Index readiness = the index's own `IndexStatus: ACTIVE` in `DescribeTable`. Table status goes ACTIVE while the index is still building.
- Index configuration is **immutable** (dimensions, distance function, projection, filters, partition key), and CloudFormation creates or deletes one index per stack operation (a GSI counts). Never edit or rename the index in place. To replace it, add a second `VectorIndex` construct with a new name, deploy, then remove the old one and deploy again (README: Vector index immutability).
- **A new feature adds no index to the recipes table.** Prod receives many commits in one stack operation, so one extra index there can block a promotion. A new access pattern goes in the community table, or reads recipe ids from somewhere and loads the items with `readRecipes` (`functions/shared/recipe-store.ts`). The list works this way: `RecipeListIndex` gives the ids and the order, `BatchGetItem` gives the items.
- Embeddings are a plain List-of-Number attribute. `SearchVectors` does not return the vector; plain `GetItem` does, so the get handler strips it.
- Vector indexes require on-demand billing (`PAY_PER_REQUEST`). Do not change the table's billing mode.
- `dynamodb:SearchVectors` is its own IAM action; read-policy bundles do not include it.

## Accounts and access (REST)

- Sign-in is a Cognito user pool (`lib/constructs/user-directory.ts`): email, display name, password, email code. The web application signs in with SRP through `aws-amplify` Auth. The pool client has no secret.
- The REST API has **no API key and no usage plan**. A public site cannot keep a key secret. Stage throttles (50 rps; search 10 rps, because every search calls Bedrock) are the only brake on anonymous callers.
- Public: `GET /recipes`, `GET /recipes/{recipeId}`, `POST /recipes/search`, `GET /recipes/{recipeId}/comments`. Every other operation needs the Cognito **ID token** in the `Authorization` header (no `Bearer` prefix is needed). The contract marks them with `security: [CognitoAuth]`; a CDK assertion pins both lists.
- A handler reads the caller with `callerFromEvent` (`functions/shared/caller.ts`) and never from the request body. A core takes a `Caller`.
- A recipe belongs to the user who created it. Only the owner changes or deletes it (403 for another user). Only the author deletes a comment. One rating per user and recipe.
- A browser needs CORS on every answer: `jsonResponse` adds `Access-Control-Allow-Origin: *`, the gateway responses in `openapi.yaml` add it to gateway errors, and `lib/openapi.ts` adds an OPTIONS mock method to every path at synth. Do not add OPTIONS operations to `openapi.yaml`.

## Data

- Recipes table: one item per recipe. Community features add attributes only: `ownerId`, `ownerName`, `imageKey`, `createdAt`, `updatedAt`, `ratingCount`, `ratingSum`. `toRecipeView` (`functions/shared/recipe-view.ts`) builds every recipe response; it removes `embedding`, `entityType`, and `ratingSum`.
- Community table (`pk`, `sk`; keys in `functions/shared/community.ts`): `RECIPE#<id>` / `COMMENT#<uuidv7>`, `RECIPE#<id>` / `RATING#<userId>`, `USER#<userId>` / `RECIPE#<recipeId>`. Every access is a Query on `pk` or a key read. No scans, no index.
- A write that touches both tables is one `TransactWriteItems` call (create recipe + owner pointer; comment + recipe-exists check; rating + recipe totals). IAM authorizes each item's own action on its own table; no function has a `dynamodb:TransactWriteItems` grant.
- A read that follows a person's own write uses `ConsistentRead: true` (recipe, comments, own rating, own recipes). The list index and the vector index are eventually consistent.
- New ids are UUIDv7 (`functions/shared/ids.ts`): time-ordered, so a sort key gives newest-first.

## Images

- `POST /uploads` returns a presigned POST for one object: key `uploads/<userId>/<uuid>.<ext>`, the exact content type (jpeg, png, webp), 1 byte to 5 MiB, 300 seconds. The browser sends the file to S3, not through Lambda.
- The bucket is private. People read images through the CloudFront distribution (origin access control). `IMAGE_BASE_URL` is its `https://` address.
- A recipe can carry only an `imageKey` from its owner's folder (`ownsImageKey`). A replaced or deleted recipe deletes its image (best effort).

## Domains and hosting

- `lib/stage-config.ts` holds the site domains and hosted zone ids. Dev: `recipes-dev.philipdamra.dev`. Prod: `recipes.philipdamra.dev`. The API is at `api.` under each. A sandbox stage has no domain.
- The web application (`web/`, Vite + React + Tailwind) is hosted by Amplify Hosting. `lib/web-hosting-stack.ts` declares the app, its one branch, and the domain. The app has **no repository connection**: the pipeline builds `web/` with the stage's outputs and uploads the build. Do not connect the app to GitHub; the site of a stage would no longer match the API of that stage.
- The pipeline roles cannot name a stage resource by ARN. They use the `recipecatalog:environment` tag as an IAM condition. Keep the tag on the user pool, the Amplify app, and the Amplify branch.

## GraphQL API (AppSync lambdalith)

- AppSync serves the six catalog operations (get, list, search, create, update, delete). One Lambda data source
  (`functions/appsync/index.ts`) serves every field via a registry keyed
  `ParentType.fieldName`. Business logic lives in `functions/*/core.ts`,
  shared by both transports; REST handlers and the lambdalith are thin
  wrappers over the same cores.
- AppSync is the **curator path**. Its API key is not a user, so the
  lambdalith passes `ADMIN_CALLER`: a recipe that it creates has no owner, and
  it can change or delete any recipe. Comments, ratings, uploads, and
  "my recipes" are REST only.
- `graphql/schema.graphql` is the GraphQL contract; it mirrors
  `openapi/openapi.yaml`. A handler response change updates both in the same
  commit.
- The lambdalith returns envelopes (`{ data }` or
  `{ error: { message, type } }`), and `graphql/resolver.js` (shared
  APPSYNC_JS handler on all six resolvers) converts them to typed GraphQL
  errors with `util.error`. **Do not convert the resolvers to direct Lambda
  resolvers** - direct resolvers flatten every thrown error to
  `Lambda:Unhandled`, losing the typed error contract.
- The lambdalith's IAM role is the exact union of what the six cores need on
  the curator path (scoped to this stack's tables and upload prefix, no
  wildcards); a CDK assertion pins it. The REST functions keep per-endpoint
  least privilege.

## Non-negotiable project rules

- **Never externalize `@aws-sdk/*` in Lambda bundling.** `externalModules: []` everywhere. The runtime-provided SDK may predate vector search. If a pipeline build log ever shows Docker bundling, that is a defect (esbuild must resolve locally).
- Least-privilege IAM per function; the search function gets exactly `dynamodb:SearchVectors` + `bedrock:InvokeModel`. Never `dynamodb:*`. `EXPECTED_ACTIONS` in `test/stack.test.ts` lists the exact actions of every function, and a second test pins the table of each action — keep them passing, don't loosen them.
- `openapi/openapi.yaml` is the single source of truth for the HTTP contract. Any handler response change updates the spec in the same commit.
- The update handler is one conditional `UpdateItem` (`attribute_exists(recipeId) AND ownerId = :callerId`). It sets every editable attribute and leaves the owner, creation time, and rating totals as they are. `ReturnValuesOnConditionCheckFailure: ALL_OLD` tells 404 (no item) from 403 (another owner). Never add a `GetItem` before it. The delete handler uses the same condition on `DeleteItem`.
- 500 responses are always `{ "error": "Internal server error" }`; details go to logs only.
- Embedding text comes from `functions/shared/embedding.ts` only — same model and dimensions (`amazon.titan-embed-text-v2:0`, 1024) at write and query time, or search results are meaningless. Prep/cook times stay out of the embedding text.
- The Dev stage blocks until the vector index is ACTIVE, so the pipeline's ValidateDev step needs no sleeps or readiness polling for the index. Do not add any. (Two bounded waits exist for things CloudFormation cannot wait on: API Gateway route propagation in the pipeline, and the new API domain name in `smoke.ts`.)
- ValidateDev runs the smoke script and Schemathesis as two short-lived Cognito users (`scripts/with-test-users.ts`). The wrapper deletes the users and their recipes at the end. Its IAM statement works only on the pool with the `Dev` tag; no test user can exist in Prod.
- No secret value, token, or password goes into the repository, a log line, or a CloudFormation output. The repository is public.

## Environment notes

- Bedrock model access for Titan Text Embeddings V2 is a per-account, per-region console step; if embedding calls fail with access errors, that's the first thing to check.
- Manual endpoint testing: open the `bruno/` folder in Bruno, pick the Dev environment, and set the `idToken` secret var to the ID token of a signed-in user (README: Bruno collection).
- Cognito sends sign-up codes from its default sender, which has a low daily limit. A real launch needs SES on the user pool.
