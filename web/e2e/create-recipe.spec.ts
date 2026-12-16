import type { Page } from "@playwright/test";
import { expect, signInAs, test } from "./support/test";

/** Wider than the app's 1600 px limit, so the app must scale it down. */
const LARGE_PHOTO = { width: 2400, height: 1600 } as const;
const SMALL_PHOTO = { width: 800, height: 600 } as const;
const MAX_EDGE_PX = 1600;

/** Draws a PNG in the browser, so the repository needs no binary fixture. */
const makePng = async (page: Page, size: { width: number; height: number }): Promise<Buffer> => {
  const dataUrl = await page.evaluate(({ width, height }) => {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("This browser has no 2D canvas");
    const paint = context.createLinearGradient(0, 0, width, height);
    paint.addColorStop(0, "#f2a93b");
    paint.addColorStop(1, "#0f2a22");
    context.fillStyle = paint;
    context.fillRect(0, 0, width, height);
    return canvas.toDataURL("image/png");
  }, size);
  return Buffer.from(dataUrl.slice(dataUrl.indexOf(",") + 1), "base64");
};

interface SentPhoto {
  readonly type: string;
  readonly width: number;
  readonly height: number;
}

/**
 * Measures the photo in each multipart POST before it leaves the page. The
 * mock API records the raw body; the pixel size is easier to read in the page.
 */
const measureSentPhotos = async (page: Page): Promise<() => Promise<SentPhoto[]>> => {
  await page.addInitScript(() => {
    const sent: unknown[] = [];
    Object.assign(window, { __sentPhotos: sent });
    const realFetch = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const file = init?.body instanceof FormData ? init.body.get("file") : null;
      if (file instanceof Blob) {
        const bitmap = await createImageBitmap(file);
        sent.push({ type: file.type, width: bitmap.width, height: bitmap.height });
        bitmap.close();
      }
      return realFetch(input, init);
    };
  });
  return () => page.evaluate(() => (window as unknown as { __sentPhotos: SentPhoto[] }).__sentPhotos);
};

/** The form field names of a multipart body, in the order they were sent. */
const fieldOrder = (multipartBody: string): string[] =>
  [...multipartBody.matchAll(/Content-Disposition: form-data; name="([^"]+)"/g)].map((match) => match[1] ?? "");

const fillRecipe = async (page: Page): Promise<void> => {
  await page.getByLabel("Name", { exact: true }).fill("Weeknight Dal Tadka");
  await page.getByLabel("Cuisine", { exact: true }).fill("Indian");
  await page.getByLabel("Description").fill("Yellow lentils finished with cumin, garlic, and chili sizzled in ghee.");
  await page.getByRole("spinbutton", { name: "Prep time (minutes)" }).fill("10");
  await page.getByRole("spinbutton", { name: "Cook time (minutes)" }).fill("30");
  await page.getByRole("spinbutton", { name: "Servings" }).fill("4");
  await page.getByRole("region", { name: "Dietary tags" }).getByText("Vegetarian", { exact: true }).click();
  await page.getByLabel("Another tag").fill("Nut-Free");
  await page.getByRole("button", { name: "Add tag" }).click();

  await page.getByLabel("Amount of ingredient 1").fill("250");
  await page.getByLabel("Unit of ingredient 1").fill("g");
  await page.getByLabel("Name of ingredient 1").fill("yellow lentils");
  await page.getByRole("button", { name: "Add ingredient" }).click();
  await page.getByLabel("Amount of ingredient 2").fill("2");
  await page.getByLabel("Unit of ingredient 2").fill("tbsp");
  await page.getByLabel("Name of ingredient 2").fill("ghee");

  await page.getByLabel("Step 1", { exact: true }).fill("Simmer the lentils until they fall apart.");
  await page.getByRole("button", { name: "Add step" }).click();
  await page.getByLabel("Step 2", { exact: true }).fill("Sizzle the spices in the ghee, then pour them over the lentils.");
};

test.describe("add a recipe", () => {
  test.beforeEach(async ({ page }) => {
    await signInAs(page);
  });

  test("publishes a recipe with a photo and opens its page", async ({ page, api }) => {
    const sentPhotos = await measureSentPhotos(page);
    await page.goto("/recipes/new");
    await fillRecipe(page);

    await page.getByLabel("Recipe photo").setInputFiles({
      name: "dal.png",
      mimeType: "image/png",
      buffer: await makePng(page, LARGE_PHOTO),
    });
    await expect(page.getByRole("img", { name: "The photo for this recipe" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Replace photo" })).toBeEnabled();

    // The ticket request names the type of the file that will go up.
    const ticket = api.lastRequest("POST", "/uploads");
    expect(ticket?.authorization).toBe("mock-id-token.user-ada");
    expect(ticket?.body).toEqual({ contentType: "image/jpeg" });

    // Storage rejects the form unless every policy field comes before the file.
    expect(api.uploads).toHaveLength(1);
    expect(fieldOrder(api.uploads[0] ?? "")).toEqual(["key", "Content-Type", "Policy", "X-Amz-Signature", "file"]);

    // The 2400 px photo was scaled down in the browser, with its shape kept.
    expect(await sentPhotos()).toEqual([
      {
        type: "image/jpeg",
        width: MAX_EDGE_PX,
        height: Math.round((MAX_EDGE_PX * LARGE_PHOTO.height) / LARGE_PHOTO.width),
      },
    ]);

    await page.getByRole("button", { name: "Publish recipe" }).click();

    await expect(page).toHaveURL("/recipes/weeknight-dal-tadka-1");
    await expect(page.getByRole("status").filter({ hasText: "Recipe published" })).toBeVisible();
    await expect(page.getByRole("heading", { level: 1, name: "Weeknight Dal Tadka" })).toBeVisible();
    await expect(page.getByText("By Ada Okafor")).toBeVisible();
    await expect(page.getByRole("img", { name: "Photo of Weeknight Dal Tadka" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Edit recipe" })).toBeVisible();

    const created = api.lastRequest("POST", "/recipes");
    expect(created?.authorization).toBe("mock-id-token.user-ada");
    expect(created?.body).toEqual({
      name: "Weeknight Dal Tadka",
      cuisine: "indian",
      description: "Yellow lentils finished with cumin, garlic, and chili sizzled in ghee.",
      prepTimeMinutes: 10,
      cookTimeMinutes: 30,
      servings: 4,
      dietary: ["vegetarian", "nut-free"],
      ingredients: [
        { amount: "250", unit: "g", name: "yellow lentils" },
        { amount: "2", unit: "tbsp", name: "ghee" },
      ],
      steps: [
        "Simmer the lentils until they fall apart.",
        "Sizzle the spices in the ghee, then pour them over the lentils.",
      ],
      imageKey: "uploads/user-ada/photo-1.jpg",
    });
  });

  test("sends a small photo as it is", async ({ page, api }) => {
    const sentPhotos = await measureSentPhotos(page);
    await page.goto("/recipes/new");

    await page.getByLabel("Recipe photo").setInputFiles({
      name: "small.png",
      mimeType: "image/png",
      buffer: await makePng(page, SMALL_PHOTO),
    });
    await expect(page.getByRole("img", { name: "The photo for this recipe" })).toBeVisible();

    expect(api.lastRequest("POST", "/uploads")?.body).toEqual({ contentType: "image/png" });
    expect(await sentPhotos()).toEqual([{ type: "image/png", ...SMALL_PHOTO }]);
  });

  test("publishes with no photo, and the page shows a cover of colour and type", async ({ page, api }) => {
    await page.goto("/recipes/new");
    await fillRecipe(page);
    await page.getByRole("button", { name: "Publish recipe" }).click();

    await expect(page).toHaveURL("/recipes/weeknight-dal-tadka-1");
    expect(api.lastRequest("POST", "/recipes")?.body).not.toHaveProperty("imageKey");
    expect(api.lastRequest("POST", "/uploads")).toBeUndefined();
    const hero = page.getByRole("article").locator("header");
    await expect(hero.locator("[data-cover]")).toHaveText("W");
    await expect(hero.locator("img")).toHaveCount(0);
    await expect(page.getByText("This recipe has no photo yet.", { exact: false })).toBeVisible();
  });

  test("takes a chosen photo off again before publishing", async ({ page, api }) => {
    await page.goto("/recipes/new");
    await fillRecipe(page);
    await page.getByLabel("Recipe photo").setInputFiles({
      name: "small.png",
      mimeType: "image/png",
      buffer: await makePng(page, SMALL_PHOTO),
    });
    await page.getByRole("button", { name: "Remove photo" }).click();
    await expect(page.getByText("Add a photo")).toBeVisible();

    await page.getByRole("button", { name: "Publish recipe" }).click();

    await expect(page).toHaveURL("/recipes/weeknight-dal-tadka-1");
    expect(api.lastRequest("POST", "/recipes")?.body).not.toHaveProperty("imageKey");
  });

  test("refuses a file that is not a photo", async ({ page, api }) => {
    await page.goto("/recipes/new");

    await page.getByLabel("Recipe photo").setInputFiles({
      name: "notes.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("two cups of lentils"),
    });

    await expect(page.getByText("Use a JPEG, PNG, or WebP photo.")).toBeVisible();
    expect(api.lastRequest("POST", "/uploads")).toBeUndefined();
  });

  test("marks the missing fields and sends nothing", async ({ page, api }) => {
    await page.goto("/recipes/new");

    await page.getByRole("button", { name: "Publish recipe" }).click();

    await expect(page.getByText("Some fields need attention. They are marked above.")).toBeVisible();
    await expect(page.getByLabel("Name", { exact: true })).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByLabel("Name", { exact: true })).toBeFocused();
    await expect(page).toHaveURL("/recipes/new");
    expect(api.lastRequest("POST", "/recipes")).toBeUndefined();
  });

  test("a new recipe shows in the cook's own list", async ({ page, api: _api }) => {
    await page.goto("/recipes/new");
    await fillRecipe(page);
    await page.getByRole("button", { name: "Publish recipe" }).click();
    await expect(page).toHaveURL("/recipes/weeknight-dal-tadka-1");

    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "My recipes" }).click();

    await expect(page.getByRole("heading", { name: "Weeknight Dal Tadka" })).toBeVisible();
  });
});
