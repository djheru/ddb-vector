# Previa web application

The browser application for the recipe catalog: Vite, React, TypeScript, and Tailwind CSS. It talks to the REST API in `openapi/openapi.yaml` and signs people in with the Cognito user pool of the stage.

The rules of the interface (color, the amber accent, buttons, type, target sizes, covers, filters, cook mode) are in [DESIGN.md](DESIGN.md).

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

`npm run test:e2e` needs the three browsers one time: `npx playwright install chromium firefox webkit`. To run one of them, add `--project`: `npm run test:e2e -- --project=desktop` (`desktop` is Chromium; the others are `firefox`, `webkit`, and `mobile`).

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
| `/` | Home: the craving search, two search shelves, the kitchens of the catalog, the start of the index | Public |
| `/recipes` | A to Z list, with filters. With `?q=` it is a search with the same filters | Public |
| `/recipes/:recipeId` | Recipe, rating, comments. With `?cook=1` it is cook mode: ingredients and method only | Public. Rating and comments need a sign-in |
| `/recipes/new` | Add a recipe | Signed in |
| `/recipes/:recipeId/edit` | Edit a recipe | Signed in, owner only |
| `/me/recipes` | The cook's own recipes | Signed in |
| `/sign-in`, `/sign-up`, `/confirm`, `/reset-password` | Account pages | Public |
| `/credits` | Photo credits | Public |

The application uses `BrowserRouter`. The host must answer every path that is not a file with `index.html`.

The state of a page lives in the address, so a link reproduces it and a reload keeps it:

```
/recipes?q=smoky+chicken&cuisines=mexican,thai&maxPrep=30&maxCook=45&minServings=4&topK=15
/recipes?q=noodles&not=italian
/recipes?cuisines=italian&maxCook=30
/recipes?pageSize=12
/recipes/<recipeId>?cook=1&have=0.2
```

The third line has no search words: the filters narrow the A to Z list (`GET /recipes` with the filter parameters). In the last line, `have` holds the positions of the ticked ingredients, counted from 0.

## Rules of the code

- `src/api/client.ts` is the only code that calls the API. A protected call sends the Cognito ID token as the `Authorization` header with no `Bearer` prefix. A public call sends no token.
- `src/api/schema.d.ts` is generated. Change `openapi/openapi.yaml`, then run `npm run gen:api`.
- `src/auth/types.ts` defines `AuthClient`. `amplifyAuthClient.ts` implements it with `aws-amplify/auth`. `mockAuthClient.ts` implements it for tests.
- A recipe update replaces the whole recipe. The edit form sends every field, and it sends `imageKey` to keep the photo.
- The search `similarity` is a compressed score. The page shows a result relative to the best result (`src/lib/match.ts`) and never prints the number.
- `src/lib/image.ts` scales a photo down to 1600 px in the browser, asks `POST /uploads` for a presigned form, and sends the form fields before the file.
- `src/lib/photoCredits.ts` lists the stock photos. A unit test fails when it does not match `public/images/CREDITS.md`.
- A recipe with no photo shows a type cover (`src/lib/covers.ts`): a tone for its cuisine and the first letter of its name. No stock photo stands in for a dish.
- The cuisine choices of the filters and of the home page come from `GET /cuisines` (`useCuisineCounts`). The fixed list in `src/lib/cuisines.ts` is the fallback when that request fails.
- The recipe page keeps cook mode and the ingredient ticks in the address (`src/lib/cookParams.ts`). The app uses no Web Storage. `src/lib/useWakeLock.ts` keeps the screen on in cook mode, where the browser allows it.
- The filters are a panel beside the results from 1280 px and a sheet below that width (`useMediaQuery` with `FILTERS_BESIDE_RESULTS_QUERY`). A unit test sets the width with `stubViewport` (`src/test/viewport.ts`).
- A page reads its search state from the address only (`useUrlState` in `src/pages/RecipesPage.tsx`). Do not keep a copy of that state in component state: after the back button, the copy and the address can disagree.
- The router does not use React transitions (`ROUTER_USES_TRANSITIONS` in `src/routing.ts`). With a transition, the address that React shows is a moment behind the real address, and a fast second click builds on the old address. `main.tsx` and `src/test/utils.tsx` both use this value. A route that suspends (a lazy route) needs a new design first.

## Tests

- Unit tests are next to the code: `*.test.ts` and `*.test.tsx`. `src/test/utils.tsx` renders a component with a fake API and a fake auth client.
- Playwright specs are in `e2e/`. They run against the dev server with `VITE_AUTH_MODE=mock`. `e2e/support/mockApi.ts` answers every API call in the browser, so a spec needs no AWS resource and sends nothing to the network.
- The specs run on three engines: Chromium (`desktop`), Firefox (`firefox`), and WebKit (`webkit`). `e2e/mobile.spec.ts` runs on a Pixel 7 viewport in Chromium (`mobile`), and it holds the checks at 360 px and 320 px.
- `e2e/a11y.spec.ts` runs the axe rules for WCAG 2.2 levels A and AA on each page and on the open menu, filter sheet, and delete dialog. A program finds only a part of the accessibility defects.
- `src/styles/tokens.test.ts` checks the contrast of the color tokens, and `src/styles/accent.test.ts` counts the uses of the amber accent. Both rules are in DESIGN.md.
- `slowDevice` (`e2e/support/test.ts`) slows the page's CPU. Use it for a spec that guards against a race: the build machine is slower than a workstation, and a race that hides on a workstation fails there. It works in Chromium only, so its spec skips the other engines.
- A spec that needs the Screen Wake Lock API gives the page a recording copy of it (`e2e/cook-mode.spec.ts`): a headless browser can refuse the real one.
- The time limit of a test (30 seconds) is for one page. A test that loads many pages calls `expectNoSidewaysScroll` or `giveSweepTime` (`e2e/support/layout.ts`), which give it 15 seconds for each page. An axe audit has 90 seconds (`e2e/a11y.spec.ts`). Do not raise the limit of the whole run: a slow test then hides.
- The pipeline runs the specs in the Playwright container image on a machine with 8 vCPUs, and Playwright starts 4 workers there. To run them the same way on a workstation, copy `web/` without `node_modules` into a container of `mcr.microsoft.com/playwright:v<version>-noble` (the `@playwright/test` version in `package-lock.json`) that has a CPU limit (`docker run --cpus=3 --memory=8g`), then run `npm ci` and `CI=true npm run test:e2e -- --workers=4` there. Always set `--workers`: inside the container Playwright counts the CPUs of the workstation, not the limit, and too many workers make tests run out of time for a reason that the pipeline does not have.
- The specs do not test the real Cognito pool or the real API. `npm run smoke` in the repository root does that.
