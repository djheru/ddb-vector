# Mise web application

The browser application for the recipe catalog: Vite, React, TypeScript, and Tailwind CSS. It talks to the REST API in `openapi/openapi.yaml` and signs people in with the Cognito user pool of the stage.

## Commands

Run every command in `web/`. Use Node.js 24.

| Command | Result |
| --- | --- |
| `npm ci` | Installs the locked dependencies. |
| `npm run dev` | Starts the dev server on port 5173. |
| `npm run gen:api` | Writes `src/api/schema.d.ts` from `../openapi/openapi.yaml`. |
| `npm run typecheck` | Checks the types of the application, the tests, and the specs. |
| `npm test` | Runs the unit tests (Vitest, jsdom). |
| `npm run build` | Runs `gen:api`, checks the types, and writes `dist/`. |
| `npm run test:e2e` | Runs the Playwright specs. It starts its own dev server on port 4173. |
| `npm run shots` | Writes review screenshots to `../.playwright-mcp/`. |

`npm run test:e2e` needs Chromium one time: `npx playwright install chromium`.

## Configuration

Vite reads these variables at build time. Copy `.env.example` to `.env.local` for local work.

| Variable | Value |
| --- | --- |
| `VITE_API_URL` | Base URL of the REST API of the stage. |
| `VITE_USER_POOL_ID` | Cognito user pool id. |
| `VITE_USER_POOL_CLIENT_ID` | Id of the pool's public app client. |
| `VITE_AUTH_MODE` | Optional. `mock` replaces Cognito with a local account store. A production build ignores it and does not contain the mock. |

A build with a missing or malformed variable shows a setup page that names the problem.

No value here is a secret. The app client has no secret, and the API has no key.

## Routes

| Path | Page | Access |
| --- | --- | --- |
| `/` | Home: the craving search, two search shelves, cuisines, the start of the index | Public |
| `/recipes` | A to Z list. With `?q=` it is a search with filters | Public |
| `/recipes/:recipeId` | Recipe, rating, comments | Public. Rating and comments need a sign-in |
| `/recipes/new` | Add a recipe | Signed in |
| `/recipes/:recipeId/edit` | Edit a recipe | Signed in, owner only |
| `/me/recipes` | The cook's own recipes | Signed in |
| `/sign-in`, `/sign-up`, `/confirm`, `/reset-password` | Account pages | Public |
| `/credits` | Photo credits | Public |

The application uses `BrowserRouter`. The host must answer every path that is not a file with `index.html`.

A search lives in the address, so a link reproduces it:

```
/recipes?q=smoky+chicken&cuisines=mexican,thai&maxPrep=30&maxCook=45&minServings=4&topK=15
/recipes?q=noodles&not=italian
/recipes?pageSize=12
```

## Rules of the code

- `src/api/client.ts` is the only code that calls the API. A protected call sends the Cognito ID token as the `Authorization` header with no `Bearer` prefix. A public call sends no token.
- `src/api/schema.d.ts` is generated. Change `openapi/openapi.yaml`, then run `npm run gen:api`.
- `src/auth/types.ts` defines `AuthClient`. `amplifyAuthClient.ts` implements it with `aws-amplify/auth`. `mockAuthClient.ts` implements it for tests.
- A recipe update replaces the whole recipe. The edit form sends every field, and it sends `imageKey` to keep the photo.
- The search `similarity` is a compressed score. The page shows a result relative to the best result (`src/lib/match.ts`) and never prints the number.
- `src/lib/image.ts` scales a photo down to 1600 px in the browser, asks `POST /uploads` for a presigned form, and sends the form fields before the file.
- `src/lib/photoCredits.ts` lists the stock photos. A unit test fails when it does not match `public/images/CREDITS.md`.

## Tests

- Unit tests are next to the code: `*.test.ts` and `*.test.tsx`. `src/test/utils.tsx` renders a component with a fake API and a fake auth client.
- Playwright specs are in `e2e/`. They run against the dev server with `VITE_AUTH_MODE=mock`. `e2e/support/mockApi.ts` answers every API call in the browser, so a spec needs no AWS resource and sends nothing to the network.
- `e2e/mobile.spec.ts` runs on a Pixel 7 viewport. The other specs run on desktop Chromium.
- The specs do not test the real Cognito pool or the real API. `npm run smoke` in the repository root does that.
