# Previa design rules

This file holds the rules of the Previa interface. Each rule names the check that enforces it, when one exists. Read it before you add a page, a button, a color, or a control.

The tokens are in `src/styles/index.css`. Use a token. Do not write a color value in a component.

## Color

| Token | Use |
| --- | --- |
| `rail`, `rail-raised` | The navigation rail and the dark surfaces. |
| `paper`, `surface`, `sunken` | The page, a card or field, a pressed or grouped area. |
| `ink`, `ink-soft`, `ink-faint` | Text on a light surface, from strong to quiet. |
| `rail-text`, `rail-muted` | Text on a dark surface. |
| `line` | A divider. It is too faint for the edge of a control. |
| `line-strong` | The edge of a field, a chip, or an outline button on a light surface. |
| `rail-line-strong` | The edge of a control on a dark surface. |
| `leaf` | A link, a tick, a filled part of the match meter. |
| `lamp` | The amber accent. See "The amber rule". |
| `lamp-deep` | Amber for large text on a light surface (the step numbers). |
| `chili` | An error and a delete action. Nothing else. |
| `cover-*` | The seven tones of a type cover. See "Covers". |

Contrast floors:

- Text has a contrast of 4.5:1 or more with its surface.
- The edge of a control has a contrast of 3:1 or more with the surface around it (WCAG 1.4.11).
- Each cover tone carries `rail-text` at 4.5:1 or more.

Check: `src/styles/tokens.test.ts` computes these ratios from the tokens. A new token pair needs a line there.

## The amber rule

Amber is the one warm light of the interface. It marks the main action of a screen.

- Use the `lamp` button one time on a screen, for the main action of that screen.
- Do not use `lamp` for an action that is on every page. The rail and the top bar have no amber button.
- The main action on a dark surface that is not the main action of the screen uses the `paper` button.
- Amber is also the fill of three fixed things: the submit of the home page form, the dot of the wordmark, and the skip link.
- Amber is not a state color. A selected chip, a tick, and a filled meter are `rail` or `leaf`.

The main action of each screen:

| Screen | Amber action |
| --- | --- |
| Home | The arrow of the craving form |
| Recipes | Search |
| A recipe | Start cooking |
| Add or edit a recipe | Publish recipe, Save changes |
| My recipes | Add a recipe |
| Sign in, sign up, confirm, reset | The submit of the form |

Check: `src/styles/accent.test.ts` counts each use of `lamp`. A new amber element fails there first. Change the count only when the table above changes.

## Buttons

`src/components/Button.tsx` has every button. Do not style a button in a page.

| Variant | Use |
| --- | --- |
| `lamp` | The main action of the screen. One time. |
| `primary` | The main action of a panel, a dialog, or an empty state. |
| `outline` | An action of the same weight as its neighbors. |
| `quiet` | A minor action next to content (Clear ticks, Clear search). |
| `danger` | The confirmation of a delete. |
| `paper` | The main action on a dark surface. |
| `outline-dark` | An outline button on a dark surface. |

Do not show one action two times in one view. A page that has its own "Add a recipe" action has none in the top bar (`PAGES_WITH_OWN_ADD` in `src/components/Shell.tsx`).

## Type

Gloock is the display face. Figtree is the text face.

| Token | Size | Use |
| --- | --- | --- |
| `text-display` | 72 px | The name of a recipe on a wide screen, and the home page sentence. |
| `text-title` | 48 px | The name of a recipe on a narrow screen and in cook mode. The title of an account page. |
| `text-heading` | 36 px | The title of a utility page (Recipes, My recipes, the forms, Credits), and a section heading. |
| `text-subheading` | 24 px | A heading inside a section, a letter of the A to Z list. |
| `text-lead` | 18 px | An opening paragraph, a method step. |

Display sizes are for content: the name of a dish. A page that lists or edits things uses `text-heading` for its title.

Each page has one `h1`. A state that is the whole page (a recipe that does not exist) is that `h1`: pass `headingLevel={1}` to `EmptyState` or `ErrorPanel`. The names of recipes in a list are `h2`, or `h3` under a letter heading.

## Target size

A control that a finger uses is 44 px or more in each direction on a touch screen.

- The `sm` button is 36 px with a mouse and 44 px with a coarse pointer (`pointer-coarse:h-11`).
- A chip, a segmented control, and a text link in a row of links use `pointer-coarse:min-h-11`.
- A link inside a sentence is not a target of its own size.

Check: `e2e/mobile.spec.ts` measures the controls of the home page, the recipes page, the filter sheet, a recipe, and cook mode.

## Layout

- The page does not scroll sideways at any width from 320 px. Check: `e2e/mobile.spec.ts` (320, 360, and 412 px) and `e2e/layout.spec.ts` (768, 1024, 1440 px).
- An element that is hidden from sight with `sr-only` is positioned. Its nearest positioned ancestor must be inside the box that clips it. Put `relative` on a chip or a tile that holds one, or the hidden text widens the page.
- On the recipes page, the results come first. The filters are a panel beside the results from 1280 px (`FILTERS_BESIDE_RESULTS_QUERY`). Below that width they are a sheet that opens from the "Filters" button, and the active filters are one row of chips that scrolls sideways. The first result of a phone is in the upper half of the first screen.
- The bar at the foot of the filter sheet names what the person gets: "Show 9 recipes".
- The tile grid sizes its columns from its own width (container queries), not from the width of the screen. A grid beside the filter panel has fewer columns than a grid alone.

## Covers

A recipe with no photo of its own shows a type cover: one of seven deep tones for its cuisine, and the first letter of its name (`src/lib/covers.ts`, `src/components/RecipePhoto.tsx`).

- Do not use a stock photo as the picture of a recipe. A photo of another dish reads as a photo of this dish.
- A cover is decoration. It has `aria-hidden` and no text alternative.
- The stock photos in `public/images` are for the home page, the kitchen tiles, and the sign-in pages only. Each one has a row in `public/images/CREDITS.md`.

## Search results

- The match meter compares a result with the best result of the same search. It is not a score.
- The first row is "Top match" only when the best similarity is 0.3 or more (`CONFIDENT_BEST_MIN` in `src/lib/match.ts`). Below that the search is loose: the status line says "Nothing very close", the first row is "Nearest", and no meter is more than three parts of five.
- Never show the similarity or the distance as a number.
- The threshold comes from the scores of the seed catalog in Dev. Measure again when the catalog grows or the embedding model changes.

## Empty states

An empty state says one time what happened, and then offers an action.

- A search with no result offers "Remove the filters" (when filters are active), "Add this recipe", "Browse all recipes", and three example searches.
- The examples are in `src/lib/cravings.ts`. Each one must return results from the seed catalog. Run them against Dev when you change the list.

## Filters

- A filter works with search words and without them. With no words it narrows the A to Z list.
- The cuisine choices are the cuisines of the catalog, each with its number of recipes (`GET /cuisines`). The fixed list in `src/lib/cuisines.ts` is the fallback when that request fails.
- A link to a cuisine (a kitchen tile, the tag of a recipe) is a filter with no search words: `/recipes?cuisines=italian`. Do not invent search words for it.
- An excluded cuisine is a choice, not an error. Its chip has the look of an included one and the word "Not".

## Cook mode

`/recipes/<id>?cook=1` shows the ingredients and the method only, in larger type, and keeps the screen on.

- The state is in the address: `cook=1` and the ticked ingredients (`have=0.2`). A reload keeps it. The app uses no Web Storage.
- "Start cooking" adds one entry to the history, so Back leaves cook mode. A tick and "Leave cook mode" replace the entry.
- The page says "The screen stays on." only while it holds a wake lock (`src/lib/useWakeLock.ts`). A browser that has no wake lock, or refuses one, gets "This browser cannot keep the screen on."
- When the view changes, the focus moves to the name of the recipe, or back to "Start cooking".

## Automated checks

| Check | Where |
| --- | --- |
| Contrast of token pairs | `src/styles/tokens.test.ts` |
| Uses of amber | `src/styles/accent.test.ts` |
| WCAG 2.2 A and AA rules that a program can test (axe) | `e2e/a11y.spec.ts` |
| Target sizes, first result position, 320 px | `e2e/mobile.spec.ts` |
| No sideways scroll on wide screens | `e2e/layout.spec.ts` |
| Chromium, Firefox, and WebKit | `playwright.config.ts` |

The audit in `e2e/a11y.spec.ts` leaves out one result on purpose: the "label in name" rule on the wordmark. The wordmark draws its "i" as a dotless letter with the lamp as its dot, and the rule compares characters. The name of the link starts with "Previa".

A program finds about one third of accessibility defects. Test a new flow with the keyboard and with a screen reader also.
