import { describe, expect, it, vi } from "vitest";
import { createApiClient } from "./client";
import { isApiError } from "./errors";

const BASE_URL = "https://api.example.test/v1";
const TOKEN = "header.payload.signature";

const jsonResponse = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const setup = (response: Response | Error, token: string | null = TOKEN) => {
  const fetchFn = vi.fn<typeof fetch>(async () => {
    if (response instanceof Error) throw response;
    return response;
  });
  const getIdToken = vi.fn(async () => token);
  const client = createApiClient({ baseUrl: BASE_URL, getIdToken, fetchFn });
  return { client, fetchFn, getIdToken };
};

const lastCall = (fetchFn: ReturnType<typeof setup>["fetchFn"]) => {
  const [url, init] = fetchFn.mock.calls.at(-1) ?? [];
  return { url: String(url), init: init ?? {}, headers: (init?.headers ?? {}) as Record<string, string> };
};

describe("public operations", () => {
  it("lists recipes with paging parameters and no Authorization header", async () => {
    const { client, fetchFn, getIdToken } = setup(jsonResponse(200, { items: [] }));

    await client.listRecipes({ pageSize: 12, cursor: "abc=" });

    const { url, init, headers } = lastCall(fetchFn);
    expect(url).toBe(`${BASE_URL}/recipes?pageSize=12&cursor=abc%3D`);
    expect(init.method).toBe("GET");
    expect(headers).not.toHaveProperty("Authorization");
    expect(getIdToken).not.toHaveBeenCalled();
  });

  it("sends no query string when there are no paging parameters", async () => {
    const { client, fetchFn } = setup(jsonResponse(200, { items: [] }));
    await client.listRecipes();
    expect(lastCall(fetchFn).url).toBe(`${BASE_URL}/recipes`);
  });

  it("sends the list filters, with the cuisines as one comma-separated value", async () => {
    const { client, fetchFn, getIdToken } = setup(jsonResponse(200, { items: [] }));

    await client.listRecipes({
      pageSize: 24,
      cuisines: ["middle eastern", "thai"],
      cuisineMode: "exclude",
      maxPrepTimeMinutes: 20,
      maxCookTimeMinutes: 0,
      minServings: 4,
    });

    expect(lastCall(fetchFn).url).toBe(
      `${BASE_URL}/recipes?pageSize=24&cuisines=middle+eastern%2Cthai&cuisineMode=exclude&maxPrepTimeMinutes=20&maxCookTimeMinutes=0&minServings=4`,
    );
    expect(getIdToken).not.toHaveBeenCalled();
  });

  it("leaves out a cuisine list with no entry", async () => {
    const { client, fetchFn } = setup(jsonResponse(200, { items: [] }));
    await client.listRecipes({ pageSize: 12, cuisines: [] });
    expect(lastCall(fetchFn).url).toBe(`${BASE_URL}/recipes?pageSize=12`);
  });

  it("reads the cuisine counts with no token", async () => {
    const counts = { items: [{ cuisine: "thai", count: 2 }] };
    const { client, fetchFn, getIdToken } = setup(jsonResponse(200, counts));

    await expect(client.listCuisines()).resolves.toEqual(counts);

    const { url, init, headers } = lastCall(fetchFn);
    expect(url).toBe(`${BASE_URL}/cuisines`);
    expect(init.method).toBe("GET");
    expect(headers).not.toHaveProperty("Authorization");
    expect(getIdToken).not.toHaveBeenCalled();
  });

  it("reads one recipe and encodes the id", async () => {
    const { client, fetchFn } = setup(jsonResponse(200, { recipeId: "a b" }));
    await expect(client.getRecipe("a b")).resolves.toEqual({ recipeId: "a b" });
    expect(lastCall(fetchFn).url).toBe(`${BASE_URL}/recipes/a%20b`);
  });

  it("posts a search as JSON and never sends the token", async () => {
    const { client, fetchFn, getIdToken } = setup(jsonResponse(200, { query: "soup", results: [] }));

    await client.searchRecipes({ query: "soup", cuisines: ["thai", "indian"], topK: 10 });

    const { url, init, headers } = lastCall(fetchFn);
    expect(url).toBe(`${BASE_URL}/recipes/search`);
    expect(init.method).toBe("POST");
    expect(headers["Content-Type"]).toBe("application/json");
    expect(JSON.parse(String(init.body))).toEqual({ query: "soup", cuisines: ["thai", "indian"], topK: 10 });
    expect(headers).not.toHaveProperty("Authorization");
    expect(getIdToken).not.toHaveBeenCalled();
  });

  it("lists comments for a recipe", async () => {
    const { client, fetchFn } = setup(jsonResponse(200, { items: [] }));
    await client.listComments("r1", { pageSize: 10 });
    expect(lastCall(fetchFn).url).toBe(`${BASE_URL}/recipes/r1/comments?pageSize=10`);
  });
});

describe("protected operations", () => {
  it("sends the raw ID token, with no Bearer prefix", async () => {
    const { client, fetchFn } = setup(jsonResponse(201, { recipeId: "new", message: "Recipe created" }));

    await client.createRecipe({
      name: "Soup",
      cuisine: "thai",
      description: "A hot and sour soup.",
      ingredients: [{ amount: "1", unit: "l", name: "stock" }],
      steps: ["Simmer the stock."],
    });

    const { url, init, headers } = lastCall(fetchFn);
    expect(url).toBe(`${BASE_URL}/recipes`);
    expect(init.method).toBe("POST");
    expect(headers.Authorization).toBe(TOKEN);
  });

  it.each([
    ["updateRecipe", "PUT", "/recipes/r1"],
    ["deleteRecipe", "DELETE", "/recipes/r1"],
    ["createComment", "POST", "/recipes/r1/comments"],
    ["deleteComment", "DELETE", "/recipes/r1/comments/c1"],
    ["getMyRating", "GET", "/recipes/r1/rating"],
    ["rateRecipe", "PUT", "/recipes/r1/rating"],
    ["createUpload", "POST", "/uploads"],
    ["listMyRecipes", "GET", "/me/recipes"],
  ] as const)("%s uses %s %s with the token", async (operation, method, path) => {
    const { client, fetchFn } = setup(jsonResponse(200, {}));
    const input = { name: "n", cuisine: "c", description: "d", ingredients: [], steps: [] };
    const calls = {
      updateRecipe: () => client.updateRecipe("r1", input),
      deleteRecipe: () => client.deleteRecipe("r1"),
      createComment: () => client.createComment("r1", "Good."),
      deleteComment: () => client.deleteComment("r1", "c1"),
      getMyRating: () => client.getMyRating("r1"),
      rateRecipe: () => client.rateRecipe("r1", 4),
      createUpload: () => client.createUpload("image/webp"),
      listMyRecipes: () => client.listMyRecipes(),
    };

    await calls[operation]();

    const { url, init, headers } = lastCall(fetchFn);
    expect(url).toBe(`${BASE_URL}${path}`);
    expect(init.method).toBe(method);
    expect(headers.Authorization).toBe(TOKEN);
  });

  it("wraps the comment text, the rating, and the content type in their body shapes", async () => {
    const { client, fetchFn } = setup(jsonResponse(200, {}));

    await client.createComment("r1", "Good.");
    expect(JSON.parse(String(lastCall(fetchFn).init.body))).toEqual({ body: "Good." });

    fetchFn.mockResolvedValueOnce(jsonResponse(200, {}));
    await client.rateRecipe("r1", 5);
    expect(JSON.parse(String(lastCall(fetchFn).init.body))).toEqual({ rating: 5 });

    fetchFn.mockResolvedValueOnce(jsonResponse(201, {}));
    await client.createUpload("image/png");
    expect(JSON.parse(String(lastCall(fetchFn).init.body))).toEqual({ contentType: "image/png" });
  });

  it("fails as unauthorized, with no request, when nobody is signed in", async () => {
    const { client, fetchFn } = setup(jsonResponse(200, {}), null);

    const failure = await client.deleteRecipe("r1").catch((error: unknown) => error);

    expect(isApiError(failure) && failure.kind).toBe("unauthorized");
    expect(isApiError(failure) && failure.status).toBe(401);
    expect(fetchFn).not.toHaveBeenCalled();
  });
});

describe("errors", () => {
  it("reads a Lambda error body", async () => {
    const { client } = setup(jsonResponse(400, { error: "servings must be at least 1" }));
    const failure = await client.listRecipes().catch((error: unknown) => error);
    expect(isApiError(failure)).toBe(true);
    expect(failure).toMatchObject({ kind: "validation", status: 400, message: "servings must be at least 1" });
  });

  it("reads a gateway error body", async () => {
    const { client } = setup(jsonResponse(401, { message: "Unauthorized" }));
    await expect(client.listMyRecipes()).rejects.toMatchObject({
      kind: "unauthorized",
      status: 401,
      message: "Unauthorized",
    });
  });

  it.each([
    [403, "forbidden"],
    [404, "not_found"],
    [429, "throttled"],
    [500, "server"],
    [503, "server"],
  ] as const)("maps status %i to %s", async (status, kind) => {
    const { client } = setup(jsonResponse(status, { error: "x" }));
    await expect(client.getRecipe("r1")).rejects.toMatchObject({ kind, status });
  });

  it("uses a fixed message when the error body is not JSON", async () => {
    const { client } = setup(new Response("<html>Bad Gateway</html>", { status: 502 }));
    const failure = await client.getRecipe("r1").catch((error: unknown) => error);
    expect(failure).toMatchObject({ kind: "server", status: 502 });
    expect((failure as Error).message).not.toContain("html");
  });

  it("reports a failed connection as a network error with status 0", async () => {
    const { client } = setup(new TypeError("Failed to fetch"));
    await expect(client.getRecipe("r1")).rejects.toMatchObject({ kind: "network", status: 0 });
  });
});

describe("base URL", () => {
  it("tolerates trailing slashes", async () => {
    const fetchFn = vi.fn<typeof fetch>(async () => jsonResponse(200, { items: [] }));
    const client = createApiClient({
      baseUrl: "https://api.example.test/v1///",
      getIdToken: async () => null,
      fetchFn,
    });
    await client.listRecipes();
    expect(String(fetchFn.mock.calls[0]?.[0])).toBe("https://api.example.test/v1/recipes");
  });
});
