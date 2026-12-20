# Recipe catalog (CDK)

Serverless recipe service with DynamoDB native vector search, Cognito accounts, recipe ownership, comments, ratings, and image uploads. Full build spec: **SPEC.md** — read it before any structural change (Section 21 supersedes the older sections on auth, the update handler, and the function list). This file holds only the always-true facts.

## Commands

- `npm test` — unit tests (vitest) + CDK assertions; gates the pipeline synth step
- `npm run synth` — synthesize
- `npm run deploy:sandbox` — personal stage (`Sandbox-$USER`); destroy with `cdk destroy -c sandbox=$USER`
- `npm run deploy:pipeline` — one-time workstation deploy of `RecipecatalogPipeline`; after that, everything ships by pushing to `main`
- `npm run seed` — needs `GRAPHQL_URL` and `GRAPHQL_API_KEY` (the curator path; seeded recipes have no owner). It loads `scripts/data/catalog.json`, the one seed file: a copy of the Prod catalog in US customary units. It creates each recipe whose name the stage does not hold (the name is the identity, without regard to letter case), 3 at a time because Bedrock throttles the embedding call, so a second run is safe. The rules are in `scripts/seeding.ts`. A test reads the seed file with `validateRecipeInput`
- `npx tsx scripts/import-based-cooking.ts <clone>` — writes `scripts/data/based-cooking.json` from a based.cooking clone. The repository does not keep that file (metric units, before the quality pass) and `npm run seed` does not read it. The rules and the review tables are in `scripts/based-cooking.ts`; `scripts/based-cooking-estimates.ts` holds an estimate for each prep time, cook time, or number of servings that a file does not give, and a correction for each such value that the text of the recipe contradicts (README: Recipe data). It calls no API
- `npx tsx scripts/curate.ts <assess|revise|check|repair|report> --snapshot=<file> --out=.curation` — the recipe quality pass. It reads a snapshot file, calls a Claude model on Bedrock, and writes local files (`.curation/` is not in the repository). It does not read or change a stage. The rules are in `scripts/curation.ts`, the prompts in `scripts/curation-prompts.ts`. Each answer is stored with a hash of its request: a change to a system prompt or a tool there makes the stage call the model again for every recipe
- `npx tsx scripts/convert-units.ts --snapshot=<file> --out=.curation/units` — converts the metric measurements of a snapshot to US customary units (cups and spoons, with the weight in ounces after a name that was weighed). A Claude model on Bedrock proposes each change as a new amount for a row or an exact replacement in a text. `scripts/units.ts` makes the changes and checks each number with arithmetic; it also holds the cup weights. The prompt is in `scripts/units-prompts.ts`. The run writes local files and does not read or change a stage. A recipe with a finding is `flagged` for a person to read
- `npm --prefix web run dev` — the web application on a local server (copy `web/.env.example` to `web/.env.local` first). `npm --prefix web test` runs its unit tests, `npm --prefix web run test:e2e` its Playwright specs, `npm --prefix web run build` its production build. The root `npm test` does not run the web tests. Details: `web/README.md`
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
- Public: `GET /recipes`, `GET /recipes/{recipeId}`, `POST /recipes/search`, `GET /recipes/{recipeId}/comments`, `GET /cuisines`. Every other operation needs the Cognito **ID token** in the `Authorization` header (no `Bearer` prefix is needed). The contract marks them with `security: [CognitoAuth]`; a CDK assertion pins both lists.
- A handler reads the caller with `callerFromEvent` (`functions/shared/caller.ts`) and never from the request body. A core takes a `Caller`.
- A recipe belongs to the user who created it. Only the owner changes or deletes it (403 for another user). Only the author deletes a comment. One rating per user and recipe.
- A browser needs CORS on every answer: `jsonResponse` adds `Access-Control-Allow-Origin: *`, the gateway responses in `openapi.yaml` add it to gateway errors, and `lib/openapi.ts` adds an OPTIONS mock method to every path at synth. Do not add OPTIONS operations to `openapi.yaml`.

## Data

- Recipes table: one item per recipe. Community features add attributes only: `ownerId`, `ownerName`, `imageKey`, `createdAt`, `updatedAt`, `ratingCount`, `ratingSum`. `toRecipeView` (`functions/shared/recipe-view.ts`) builds every recipe response; it removes `embedding`, `entityType`, and `ratingSum`.
- Community table (`pk`, `sk`; keys in `functions/shared/community.ts`): `RECIPE#<id>` / `COMMENT#<uuidv7>`, `RECIPE#<id>` / `RATING#<userId>`, `USER#<userId>` / `RECIPE#<recipeId>`. Every access is a Query on `pk` or a key read. No scans, no index.
- A write that touches both tables is one `TransactWriteItems` call (create recipe + owner pointer; comment + recipe-exists check; rating + recipe totals). IAM authorizes each item's own action on its own table; no function has a `dynamodb:TransactWriteItems` grant.
- A read that follows a person's own write uses `ConsistentRead: true` (recipe, comments, own rating, own recipes). The list index and the vector index are eventually consistent.
- A rating transaction holds the recipe item for a moment, and DynamoDB refuses every other write to that item in that time (the SDK does not retry this). A write to a recipe item goes through `retryOnTransactionConflict` (`functions/shared/transactions.ts`). The rating core reads again in its own loop, because its request depends on the read.
- The display name comes from the `name` claim only. No part of the email address is a fallback: the name is public.
- New ids are UUIDv7 (`functions/shared/ids.ts`): time-ordered, so a sort key gives newest-first.
- `GET /recipes` takes the search filters as query parameters: `cuisines` (separated by `,`) with `cuisineMode=include|exclude`, `maxPrepTimeMinutes`, `maxCookTimeMinutes`, `minServings`. `functions/list-recipes/query.ts` parses the text. The condition comes from `functions/search-recipes/filters.ts` and is the `FilterExpression` of the list index query. GraphQL `listRecipes` takes `cuisines` or `excludeCuisines`.
- DynamoDB applies `Limit` before a filter. A filtered list request reads at most 10 batches of 100 index entries (`FILTER_QUERIES_MAX`, `FILTER_READ_BATCH` in `functions/list-recipes/core.ts`), so a page can be short or empty and still carry `nextCursor`. A client follows `nextCursor` until it is absent. A list cursor is a position in name order; it is not bound to the filters.
- `GET /cuisines` (`functions/list-cuisines`, REST only) counts the cuisines from the whole list index and keeps the result for 60 seconds per execution environment. Its only grant is `dynamodb:Query` on the list index. The read grows with the catalog (SPEC.md Section 22.2 names the replacement).

## Images

- `POST /uploads` returns a presigned POST for one object: key `uploads/<userId>/<uuid>.<ext>`, the exact content type (jpeg, png, webp), 1 byte to 5 MiB, 300 seconds. The browser sends the file to S3, not through Lambda.
- The bucket is private. People read images through the CloudFront distribution (origin access control). `IMAGE_BASE_URL` is its `https://` address.
- A recipe can carry only an `imageKey` from its owner's folder (`ownsImageKey`). A replaced or deleted recipe deletes its image (best effort).

## Domains and hosting

- The site is named Previa. `lib/stage-config.ts` holds the one hosted zone (`previa.food`) and the site prefix of each stage. Dev: `dev.previa.food`. Prod: `previa.food`. The API is at `api.` under each. A sandbox stage has no domain.
- Dev and Prod share the hosted zone. A construct that needs the zone reads `zoneName`; the address of a site comes from `siteDomainNameOf`. The Amplify domain association of each stage names the zone and carries the prefix of the stage (`dev`, or an empty prefix for the apex). Do not give a stage a domain association on `dev.previa.food`: the documented form for a host name under a Route 53 zone is the zone name plus a prefix.
- The site sends HSTS with `includeSubDomains` from the apex, so every host name under `previa.food` must serve HTTPS.
- The web application (`web/`, Vite + React + Tailwind) is hosted by Amplify Hosting. `lib/web-hosting-stack.ts` declares the app, its one branch, and the domain. The app has **no repository connection**: the pipeline builds `web/` with the stage's outputs and uploads the build (`DeployWebDev` after `ValidateDev` and `WebE2E`, `DeployWebProd` after the Prod stacks; `scripts/deploy-web.ts`). Do not connect the app to GitHub; the site of a stage would no longer match the API of that stage.
- Amplify refuses `CreateDeployment` while a job of the branch is not finished, and a job that was created and never started stays `PENDING`. `deployWebBundle` (`scripts/web-deploy.ts`) stops such jobs first. Never call `CreateDeployment` without `StartDeployment`.
- Vite puts the `VITE_` values into the bundle at build time, so each stage needs its own build. Synth also runs the web unit tests and the web build; the build generates the API types from `openapi/openapi.yaml`. `WebE2E` runs the Playwright specs in the Playwright container image whose tag is the `@playwright/test` version in `web/package-lock.json`, on `BUILD_GENERAL1_LARGE` (8 vCPUs give Playwright four workers; the specs run in three browser engines).
- The pipeline stack deploys before the stage stacks, so a pipeline role cannot name a stage resource by ARN. Two mechanisms replace the ARN:
  - `ValidateDev` uses the `recipecatalog:environment` tag of the user pool as an IAM condition. Keep the tag on the user pool.
  - Each web deploy step runs as a role with a fixed name (`webDeployRoleNameOf` in `lib/stage-config.ts`). The pipeline stack gives that role no Amplify permission. The web stack of the stage attaches `WebDeployPolicy`: five actions on the branch of its own app and on every path under it. Do not move these permissions to the pipeline stack, and do not replace them with a tag condition: Amplify checks `ListJobs` on `<branch ARN>/jobs/*`, a path with no tags, and the service authorization reference is wrong about it.

## Web application (`web/`)

- `web/` is its own package: its own `package.json`, lock file, TypeScript version, and Vitest configuration.
- `web/src/api/client.ts` is the only code that calls the API. A protected call sends the Cognito ID token as the `Authorization` header with no `Bearer` prefix. A public call sends no token.
- `web/src/api/schema.d.ts` is generated from `openapi/openapi.yaml` (`npm --prefix web run gen:api`). A contract change regenerates it in the same commit.
- Sign-in code goes through the `AuthClient` interface (`web/src/auth/types.ts`). `VITE_AUTH_MODE=mock` is for tests and design work; a production build ignores it.
- The site sends a Content-Security-Policy (`lib/web-hosting-stack.ts`). A new connection target of the browser (another API, another image host, a font host) needs an entry there, or the browser blocks it.
- A page reads its search state from the address only (`useUrlState` in `web/src/pages/RecipesPage.tsx`), and the router does not use React transitions (`ROUTER_USES_TRANSITIONS` in `web/src/routing.ts`; `main.tsx` and the test render helper both use it). Do not keep a copy of address state in component state, and do not turn the transitions on: a fast second click then builds on a stale address, and the back button can leave the page on the wrong search.
- The stock photos in `web/public/images` are for the home page and the sign-in pages. Their sources and licences are in `CREDITS.md` in that folder. A new stock photo needs a row there and in `web/src/lib/photoCredits.ts`.
- A recipe with no photo of its own shows a type cover (`web/src/lib/covers.ts`): a color for its cuisine and the first letter of its name. Never show a stock photo as the photo of a dish.
- `web/DESIGN.md` holds the design rules: color tokens and their contrast floors, one amber (`lamp`) action per screen, the type scale by page kind, one `h1` per page, 44 px touch targets, no sideways scroll from 320 px, empty states. Each rule names the test that holds it. Read it before a visual change, and change the rule and its test together.
- The match meter shows a result relative to the best result of the search (`web/src/lib/match.ts`). A best `similarity` below 0.3 is a loose search with other words. Never show `similarity` as a percentage.
- The filters apply with or without search words: the page calls `POST /recipes/search` when the address has search words and `GET /recipes` when it has none. The cuisine choices come from `GET /cuisines`. The filters are a column beside the results from 1280 px and a modal sheet below that width.
- Cook mode keeps its state in the address (`?cook=1`, `?have=0.2`; `web/src/lib/cookParams.ts`), so a reload keeps the ticks. No Web Storage. A tick and "Leave cook mode" replace the history entry; "Start cooking" adds one. The screen wake lock is `web/src/lib/useWakeLock.ts`; the page works without it.
- The Playwright run has four projects: Chromium, Firefox, WebKit, and a phone profile (`mobile.spec.ts` only). `a11y.spec.ts` runs axe-core on every page kind. A spec that loads many routes in one test uses `expectNoSidewaysScroll` or `giveSweepTime` (`web/e2e/support/layout.ts`): the time limit of a test is for one page.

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
- The Dev stage blocks until the vector index is ACTIVE, so the pipeline's ValidateDev step needs no sleeps or readiness polling for the index. Do not add any. (Two bounded waits exist for things CloudFormation cannot wait on: API Gateway route propagation in the pipeline, and the new API domain name in `smoke.ts`. The route wait needs 8 consecutive answers from the new deployment, because one answer proves one node only.)
- ValidateDev runs the smoke script and Schemathesis as two short-lived Cognito users (`scripts/with-test-users.ts`). The wrapper deletes the users and their recipes at the end. Its IAM statement works only on the pool with the `Dev` tag; no test user can exist in Prod.
- Dev holds the full catalog, and some of its recipes are closer to the paraphrase search of the smoke script than the smoke recipe is (place 10 of 470 on 2026-12-19). A smoke check that must find the smoke recipe asks for the largest page (`paraphraseSearchRequest` in `scripts/smoke-filter-probes.ts`), never the default page of 5. A load of recipes into Dev can move the smoke recipe to a later place, and past place 25 `ValidateDev` fails.
- No secret value, token, or password goes into the repository, a log line, or a CloudFormation output. The repository is public.

## Environment notes

- Bedrock model access for Titan Text Embeddings V2 is a per-account, per-region console step; if embedding calls fail with access errors, that's the first thing to check.
- Manual endpoint testing: open the `bruno/` folder in Bruno, pick the Dev environment, and set the `idToken` secret var to the ID token of a signed-in user (README: Bruno collection).
- Cognito sends sign-up codes from its default sender, which has a low daily limit. A real launch needs SES on the user pool.
