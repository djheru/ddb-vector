# Recipe catalog (AWS CDK)

A serverless recipe service with semantic vector search, built on API Gateway,
Lambda, Amazon Bedrock (Titan Text Embeddings V2), and DynamoDB **vector
search**. People sign in with Amazon Cognito to publish their own recipes with
photos, and to comment on and rate the recipes of others. Anyone can browse
and search without an account. Infrastructure is AWS CDK v2 in TypeScript;
delivery is a self-mutating CDK Pipeline. This is a rebuild of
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
- **One Route 53 public hosted zone** in the deployment account, for the
  domain of the site (`previa.food`). The name servers at the registrar of
  the domain must be the name servers of this zone. `lib/stage-config.ts`
  names the zone and the site prefix of each stage: Prod is at the apex of the
  zone and Dev is at `dev.` under it. The pipeline stages create certificates
  and records in the zone; a deployment waits forever on a zone that the
  registrar does not point at. Replace the zone name and the zone id with your
  own. A sandbox needs no zone.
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
Synth  ->  Dev deploy  ->  ValidateDev + WebE2E  ->  DeployWebDev  ->  manual approval  ->  Prod deploy  ->  DeployWebProd
```

- Unit tests and CDK assertions gate synthesis; a failing test deploys nothing.
- The web application has the same gate: Synth runs its unit tests and its
  production build. The build generates the API types from
  `openapi/openapi.yaml` and checks the types, so a contract change that breaks
  the web client stops the pipeline before anything deploys.
- The readiness resource in the `VectorIndex` construct keeps the Dev
  deployment "in progress" until the index is queryable, so `ValidateDev` (smoke test + Schemathesis
  contract fuzzing) starts with zero waits or polling for the index.
- `ValidateDev` runs as two short-lived Cognito users. A wrapper
  (`scripts/with-test-users.ts`) creates them in the Dev user pool, passes
  their ID tokens to the smoke script and to Schemathesis, and deletes the
  users and every recipe that they created, also when a check fails. The
  step's IAM policy works only on the user pool that carries the `Dev` tag.
- `ValidateDev` first waits for the new API Gateway deployment: it needs 8
  consecutive `401` answers from the newest protected route. One answer proves
  one API Gateway node only; other nodes can serve the old deployment for some
  seconds more. The wait is bounded (3 minutes).
- `WebE2E` runs the Playwright specs of the web application beside
  `ValidateDev`. It uses the official Playwright container image; the image
  tag comes from the Playwright version in `web/package-lock.json`. The specs
  mock the API in the browser, so they need no deployed stage. They run in
  Chromium, Firefox, and WebKit, with an accessibility audit (axe-core) of
  every page kind. The step uses an 8-vCPU build machine
  (`BUILD_GENERAL1_LARGE`), which gives Playwright four workers. With four
  workers in the same container image, a workstation run took 6.7 minutes.
- `DeployWebDev` and `DeployWebProd` build `web/` with the outputs of their
  stage and upload the build to the Amplify Hosting branch of that stage (see
  [Web hosting](#web-hosting)). The Dev site changes only after `ValidateDev`
  and `WebE2E` passed.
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

Each stage has two stacks: `<Stage>-Recipecatalog` (API, data, accounts,
images) and `<Stage>-RecipecatalogWeb` (web hosting). The stage names are
`Dev`, `Prod`, and `Sandbox-<name>`. A sandbox has no custom domain: its
outputs give the generated API Gateway and Amplify addresses.

## Accounts and access

The REST API has no API key. A public web site cannot keep a key secret, so
the key gave no protection. Access works like this:

| Operation                                              | Who can call it              |
| ------------------------------------------------------ | ---------------------------- |
| `GET /recipes`, `GET /recipes/{recipeId}`              | Anyone                       |
| `POST /recipes/search`                                 | Anyone                       |
| `GET /recipes/{recipeId}/comments`                     | Anyone                       |
| `GET /cuisines`                                        | Anyone                       |
| `POST /recipes`                                        | A signed-in user             |
| `PUT /recipes/{recipeId}`, `DELETE /recipes/{recipeId}` | The owner of the recipe      |
| `POST /recipes/{recipeId}/comments`                    | A signed-in user             |
| `DELETE /recipes/{recipeId}/comments/{commentId}`      | The author of the comment    |
| `GET` and `PUT /recipes/{recipeId}/rating`             | A signed-in user (own rating) |
| `POST /uploads`                                        | A signed-in user             |
| `GET /me/recipes`                                      | A signed-in user (own recipes) |

A protected request carries the Cognito **ID token** in the `Authorization`
header. API Gateway checks the token against the user pool before a function
runs, and answers `401` when it is missing or invalid. A function answers
`403` when the caller is signed in but is not the owner or the author.

People create an account with an email address, a display name, and a
password, and confirm the address with a code that Cognito sends. The stack
outputs `UserPoolId` and `UserPoolClientId`. The client has no secret; it
signs in with SRP, so the password never leaves the browser.

Stage throttling is the brake on anonymous traffic: 50 requests per second for
the API, and 10 per second for search, because every search calls Bedrock. Put
AWS WAF in front of the API before a real launch.

## Ownership, comments, and ratings

- A recipe belongs to the user who created it. The response carries `ownerId`
  and `ownerName`. The update and the delete are single conditional writes
  (`attribute_exists(recipeId) AND ownerId = :caller`); no read comes first.
- A comment has 1 to 2000 characters. The list is newest first and paginated.
- A rating is 1 to 5. Each user has one rating per recipe; a new value
  replaces the old one. A recipe response carries `ratingCount` and, when the
  count is above zero, `ratingAverage`. The rating and the recipe totals change
  in one DynamoDB transaction, so the totals cannot drift.
- A deleted recipe takes its comments, ratings, and image with it.

Comments, ratings, and the list of a user's recipes live in a second table
(`CommunityTable`). The recipes table gets new attributes only and no new
index: CloudFormation changes one index per stack operation, and the vector
index is on that table.

## Recipe images

1. `POST /uploads` with `{ "contentType": "image/jpeg" }` (or `image/png`,
   `image/webp`) returns `imageKey`, `uploadUrl`, and `fields`.
2. Send a multipart `POST` to `uploadUrl` with every entry of `fields`, then
   the file in a field named `file`. S3 enforces the signed policy: this key,
   this content type, at most 5 MiB, within 300 seconds.
3. Put `imageKey` in the recipe body. Recipe responses then carry `imageUrl`.

The bucket is private. Images are served by a CloudFront distribution with
origin access control. A recipe accepts only a key from its owner's own upload
folder. An upload that no recipe uses stays in the bucket; add an S3 lifecycle
rule or a cleanup job before a real launch.

## Domains and CORS

| Stage   | Site                      | API                           |
| ------- | ------------------------- | ----------------------------- |
| Dev     | `https://dev.previa.food` | `https://api.dev.previa.food` |
| Prod    | `https://previa.food`     | `https://api.previa.food`     |
| Sandbox | generated Amplify address | generated API Gateway address |

One hosted zone (`previa.food`) holds the records of both stages. The site
sends `Strict-Transport-Security` with `includeSubDomains`, and the Prod site
is at the apex of the domain. A browser that has opened the Prod site
therefore uses HTTPS for every host name under `previa.food`. Give each new
host name under the domain a certificate.

The site and the API share a parent domain, but they are still different
origins, so the browser still applies CORS. The API therefore answers every
request with `Access-Control-Allow-Origin: *` (it uses no cookies, so the open
origin exposes nothing), and API Gateway answers each preflight `OPTIONS`
request from a mock integration with no authorizer. The OPTIONS methods are
added to the API definition at synth (`lib/openapi.ts`); `openapi.yaml` stays
a contract of real operations only.

## Web application

`web/` holds the browser application ("Previa"): Vite, React, TypeScript, and
Tailwind CSS. It uses the REST API and signs people in with the Cognito user
pool of the stage. [web/README.md](web/README.md) has its commands, routes,
configuration, and tests. [web/DESIGN.md](web/DESIGN.md) has the rules for its
colors, type, buttons, touch targets, and empty states, and lists the tests
that hold each rule. To run it against Dev:

```bash
cp web/.env.example web/.env.local   # then set the values of the stage
npm --prefix web ci
npm --prefix web run dev
```

## Web hosting

`lib/web-hosting-stack.ts` declares an Amplify Hosting app, one branch, and
the site domain for each stage. The hosted zone is in the same account, so
Amplify writes the certificate validation record and the site record itself.
Dev and Prod share the zone, so each app has a domain association on the zone
name (`previa.food`) with its own prefix: `dev` for Dev, and an empty prefix
(the apex) for Prod. Amplify lets two apps share a domain when no host name
is in both.
The app has no repository connection: the pipeline builds `web/` with the
outputs of the stage (API address, user pool, client id) and uploads the
build, so a site always matches the API of its own stage. The app sends a
Content-Security-Policy that limits browser connections to that API, Cognito,
and the upload bucket.

The upload is `scripts/deploy-web.ts`: it creates an Amplify deployment, sends
a zip archive of `web/dist` to the upload address, starts the job, and waits
for the result. The step runs as a role with a fixed name
(`Recipecatalog-WebDeploy-<Stage>`). The pipeline stack gives the role no
Amplify permission, because it cannot know the app id. The web stack of the
stage gives the role five actions on the branch of its own app, so the Dev
step cannot change the Prod site.

To deploy a build by hand (a sandbox stage has no pipeline):

```bash
export VITE_API_URL=...             # stack output ApiBaseUrl
export VITE_USER_POOL_ID=...        # stack output UserPoolId
export VITE_USER_POOL_CLIENT_ID=... # stack output UserPoolClientId
npm --prefix web ci && npm --prefix web run build
python3 -c "import shutil; shutil.make_archive('web/dist', 'zip', 'web/dist')"
AMPLIFY_APP_ID=... npx tsx scripts/deploy-web.ts web/dist.zip   # stack output WebAppId
```

Amplify refuses a new deployment while a job of the branch is not finished. A
job that was created and never started stays `PENDING`, so the script stops
such jobs before it creates a new one.

## GraphQL API (AppSync)

The six catalog operations (get, list, search, create, update, delete) are
also exposed as a GraphQL API through AppSync. This is the **curator path**:
its API key is not a user, so a recipe created here has no owner, and this API
can change or delete any recipe. Keep the key private. Comments, ratings,
uploads, and "my recipes" are REST only. The API uses a **lambdalith**: one Lambda data source serves every query and mutation,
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

## Recipe data

`scripts/data/catalog.json` is the seed file: a list of 470 recipes in the
`RecipeInput` shape. It is a copy of the Prod catalog on 2026-12-19, after the
quality pass and the conversion to US customary units. Each record holds the
content of a recipe only: no id, no owner, no rating. `npm run seed` loads
this file into a stage (see Seed and smoke). A test reads the file with the
validator of the API, so a record that the API would refuse fails `npm test`.

377 of the recipes come from [based.cooking](https://github.com/LukeSmithxyz/based.cooking),
a collection in the public domain (the Unlicense).
`scripts/import-based-cooking.ts` converts a local clone of the collection to
a file in the same shape:

```bash
git clone --depth 1 https://github.com/LukeSmithxyz/based.cooking /tmp/based.cooking
npx tsx scripts/import-based-cooking.ts /tmp/based.cooking
```

The import writes `scripts/data/based-cooking.json`. The repository does not
keep that file: its recipes are in metric units, as they were before the
quality pass, and `npm run seed` does not read it. A recipe of an import
reaches a stage only after a person adds it to `catalog.json`. With
`--existing=scripts/data/catalog.json` the import writes only the recipes
whose names the catalog does not hold.

The conversion rules are in `scripts/based-cooking.ts`:

- It never copies the author of a recipe.
- It removes each sentence that holds a link, a donation request, a
  contributor credit, or a reference to the source site or to a photo.
- It leaves out a recipe that credits another cook, another site, or a
  publication. It does not remove that credit and keep the recipe.
- It claims no dietary tag. The tags of the collection are not reliable.
- It gives a recipe with no cuisine tag the cuisine `international`.

- It takes a prep time, a cook time, or a number of servings that a file does
  not give from `ESTIMATES_BY_SLUG` in `scripts/based-cooking-estimates.ts`.
  A value of the file comes before an estimate.
- It replaces a prep time, a cook time, or a number of servings that the text
  of the same recipe contradicts (`CORRECTIONS_BY_SLUG` in the same file).
  Each correction names the value that it replaces. When the file gives
  another value, the converter keeps the value of the file and gives the
  warning `correction not used`.

Read the report of each run. It lists each recipe that the conversion left
out, with the reason. Five tables hold the decisions of a person who read the
collection: `LEFT_OUT_BY_SLUG`, `SOURCE_PATCHES`, and `CUISINE_BY_SLUG` in
`scripts/based-cooking.ts`, and `ESTIMATES_BY_SLUG` and `CORRECTIONS_BY_SLUG`
in `scripts/based-cooking-estimates.ts`.

The store writes 0 minutes and 1 serving for a recipe with no value, and the
site shows that number as a fact. So the report also lists each recipe that
lacks a prep time, a cook time, or servings. Read such a recipe and add an
estimate before you add the recipe to the seed file. The rules of the
estimates and of the corrections are in `scripts/based-cooking-estimates.ts`
(a wait counts as prep time, a dish with no heat has a cook time of 0).

The script writes a file only. It does not call an API.

## Seed and smoke

```bash
# the recipes of scripts/data/catalog.json through the curator path (they have no owner)
GRAPHQL_URL=<GraphqlUrl output> GRAPHQL_API_KEY=<appsync key> npm run seed

# end-to-end checks: REST leg + GraphQL leg, as two short-lived test users
API_URL=<ApiUrl output> API_BASE_URL=<ApiBaseUrl output> \
GRAPHQL_URL=<GraphqlUrl output> GRAPHQL_API_KEY=<appsync key> \
USER_POOL_ID=<UserPoolId output> USER_POOL_CLIENT_ID=<UserPoolClientId output> \
  npx tsx scripts/with-test-users.ts 'npm run smoke'
```

The seeder creates each recipe of the seed file whose name the stage does not
hold. The name is the identity of a seeded recipe, without regard to letter
case. So a second run is safe: it creates only the recipes that the first run
did not. The seeder runs 3 creates at one time, because each create calls
Bedrock for the embedding and Bedrock throttles a higher number. It sends a
create that the API refuses one more time after 3 seconds. A full load takes
some minutes. The exit status is 1 when the seeder did not create a recipe;
run it again. The rules are in `scripts/seeding.ts`.

The wrapper needs AWS credentials with `cognito-idp:AdminCreateUser`,
`AdminSetUserPassword`, `AdminInitiateAuth`, and `AdminDeleteUser` on the
pool. It works on a non-prod pool only: the Prod client does not allow the
admin sign-in flow. The test users have `example.com` addresses and receive
no email. Their passwords exist only in memory.

## Bruno collection (manual testing)

Open the Bruno desktop app > File > Open Collection > select the `bruno/`
folder. Pick the **Dev** environment and paste your `graphqlUrl` over the
placeholder. Enter two **secret vars** (Bruno stores secret vars locally and
never commits them): `idToken` (the Cognito ID token of a signed-in user) and
`graphqlApiKey` (AppSync, from `list-api-keys`). The collection sends
`idToken` in the `Authorization` header of every REST request.

To get an ID token for your own Dev account (it is valid for one hour):

```bash
aws cognito-idp admin-initiate-auth --user-pool-id <UserPoolId> \
  --client-id <UserPoolClientId> --auth-flow ADMIN_USER_PASSWORD_AUTH \
  --auth-parameters USERNAME=<your email>,PASSWORD=<your password> \
  --query AuthenticationResult.IdToken --output text
```

Run the happy-path requests top to bottom; `errors/` holds the REST negative
cases. The `graphql/` folder runs the catalog sequence against the AppSync
endpoint, with its own `graphql/errors/` asserting the typed `errorType`
contract (`NotFoundError`, `ValidationError`) and the 401 for a bad key.
Headless run: `npx @usebruno/cli run bruno --env Dev`.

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
scans the table. The index gives the ids and the order of a page; one
`BatchGetItem` call then loads the recipes from the table, so a new recipe
attribute never needs an index change. Pass `pageSize` (1-50, default 20) and the `nextCursor` value
from a response as `cursor` to fetch the following page. Recipes written
before this index existed lack its key attribute and stay invisible to the
list until re-written (re-run the seeder if that matters to you).

The list accepts the filters of the search, so a person can browse by cuisine
and time with no search words and no Bedrock call:

```
GET /recipes?cuisines=thai,vietnamese&cuisineMode=include&maxPrepTimeMinutes=15&minServings=4
```

| Parameter | Type | Bounds | Effect |
| --- | --- | --- | --- |
| `cuisines` | text, separated by `,` | 1-10 cuisines | The cuisines that `cuisineMode` applies to |
| `cuisineMode` | `include` or `exclude` | default `include` | Only these cuisines, or every cuisine except these |
| `maxPrepTimeMinutes` | integer | 0-10080 | `prepTimeMinutes` at or below the value |
| `maxCookTimeMinutes` | integer | 0-10080 | `cookTimeMinutes` at or below the value |
| `minServings` | integer | 1-1000 | `servings` at or above the value |

- The bounds, the messages, and the DynamoDB expression are the ones of the
  search filters (`functions/search-recipes/filters.ts`).
- DynamoDB applies a filter after it reads the index entries. A filtered
  request therefore reads up to 10 batches of 100 entries. When the matches are
  rare in a large catalog, a page can be short, or empty, and still carry a
  `nextCursor`. Follow `nextCursor` until it is absent.
- A list cursor is a position in name order. It is not bound to the filters.
- The GraphQL `listRecipes` query takes `cuisines`, `excludeCuisines`, and the
  three number filters as arguments.

`GET /cuisines` returns each cuisine that the catalog holds and its number of
recipes, in cuisine order: `{ "items": [{ "cuisine": "italian", "count": 3 }] }`.
The web application builds its cuisine filter from this list. The function
reads the whole list index and keeps the result for 60 seconds, so a count can
be one minute old. The read grows with the catalog; `SPEC.md` Section 22.2
says when to replace it with a stored counter.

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

Every create, update, and search invokes Bedrock. Search is public, so the
10 requests per second throttle on that route is also the cost limit. Vector writes, vector
storage, and `SearchVectors` calls are metered by DynamoDB separately from
standard table usage. The pipeline itself accrues CodePipeline and CodeBuild
charges per execution.

Each `search complete` log line records `vectorSearchRequestBytes`. This is
the number of bytes that DynamoDB bills for that search. A filter that matches
fewer items lowers it. The search call asks DynamoDB for only the attributes
that a result returns; this makes the response smaller, but it does not lower
`vectorSearchRequestBytes`.

## Repository map

| Path                                     | Purpose                                                        |
| ---------------------------------------- | -------------------------------------------------------------- |
| `bin/app.ts`                             | CDK entry: pipeline stack + optional sandbox stage             |
| `lib/pipeline-stack.ts`                  | CDK Pipelines definition (Synth, Dev, ValidateDev, web deploy) |
| `lib/app-stage.ts`                       | One stage: the API stack and the web hosting stack             |
| `lib/stage-config.ts`                    | Site domains, hosted zone ids, the environment tag             |
| `lib/recipe-catalog-stack.ts`            | Tables, functions, IAM, REST API, GraphQL API, vector index    |
| `lib/web-hosting-stack.ts`               | Amplify Hosting app, branch, site domain, security headers     |
| `lib/openapi.ts`                         | Loads the contract, resolves placeholders, adds CORS preflight |
| `lib/constructs/vector-index.ts`         | Native vector index declaration + readiness gate               |
| `lib/constructs/user-directory.ts`       | Cognito user pool and its public client                        |
| `lib/constructs/image-store.ts`          | Private image bucket + CloudFront distribution                 |
| `lib/constructs/api-domain.ts`           | Certificate, API Gateway domain, alias record                  |
| `custom-resources/vector-index-ready/`   | Readiness check: on-event (id only) + is-complete (poll)       |
| `functions/`                             | Fourteen REST handlers, the AppSync lambdalith, shared modules |
| `openapi/openapi.yaml`                   | Single source of truth for the HTTP contract                   |
| `graphql/`                               | GraphQL schema and the shared resolver                         |
| `web/`                                   | The web application (Vite, React, Tailwind CSS)                |
| `bruno/`                                 | Manual test collection                                         |
| `scripts/`                               | `seed.ts`, `smoke.ts`, the test-user wrapper, `deploy-web.ts`, the based.cooking import |
| `test/`                                  | vitest unit tests + CDK assertion tests                        |

## Scripts

| Command                                      | What it does                                         |
| -------------------------------------------- | ---------------------------------------------------- |
| `npm run build`                              | Type-check (`tsc --noEmit`)                          |
| `npm test`                                   | vitest unit + CDK assertion tests                    |
| `npm run synth`                              | `cdk synth`                                          |
| `npm run deploy:pipeline`                    | One-time workstation deploy of the pipeline          |
| `npm run deploy:sandbox` / `destroy:sandbox` | Personal sandbox up/down                             |
| `npm run seed` / `npm run smoke`             | Seed data / end-to-end checks against a deployed API |
| `npm --prefix web run dev`                   | The web application on a local server                |
| `npm --prefix web test`                      | Unit tests of the web application                    |
| `npm --prefix web run test:e2e`              | Playwright specs: Chromium, Firefox, WebKit, a phone |
| `npm --prefix web run build`                 | API types, type check, and production build          |
