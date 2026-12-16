import { beforeEach, describe, expect, it } from "vitest";
import { toEnvelope } from "../../functions/shared/appsync";
import { ADMIN_CALLER, callerFromEvent, ownsImageKey } from "../../functions/shared/caller";
import { failureResponse, jsonResponse } from "../../functions/shared/http";
import { uuidv7 } from "../../functions/shared/ids";
import { decodeStartKey, encodeCursor, parsePageSize } from "../../functions/shared/pagination";
import { toRecipeView } from "../../functions/shared/recipe-view";
import { forbiddenFailure, unauthorizedFailure } from "../../functions/shared/results";
import { UUID_PATTERN, validateRecipeInput } from "../../functions/shared/types";
import {
  apiEvent,
  OTHER_USER_ID,
  setHandlerEnv,
  TEST_CLAIMS,
  TEST_IMAGE_BASE_URL,
  TEST_USER_ID,
  TEST_UUID,
  validRecipe,
} from "./helpers";

beforeEach(() => {
  setHandlerEnv();
});

describe("uuidv7", () => {
  it("returns a version 7 UUID", () => {
    const id = uuidv7();
    expect(id).toMatch(UUID_PATTERN);
    expect(id[14]).toBe("7");
    expect("89ab").toContain(id[19]);
  });

  it("sorts by creation time as a plain string", () => {
    const earlier = uuidv7(1_700_000_000_000);
    const later = uuidv7(1_700_000_000_001);
    expect(earlier < later).toBe(true);
  });

  it("does not repeat within one millisecond", () => {
    const now = 1_700_000_000_000;
    expect(uuidv7(now)).not.toBe(uuidv7(now));
  });
});

describe("callerFromEvent", () => {
  it("reads the user id and display name from the authorizer claims", () => {
    expect(callerFromEvent(apiEvent({ claims: TEST_CLAIMS }))).toEqual({
      kind: "user",
      userId: TEST_USER_ID,
      displayName: "Ada Cook",
    });
  });

  it("never shows a part of the email address when the name claim is blank", () => {
    // The display name is public: it is stored on recipes and comments.
    const caller = callerFromEvent(apiEvent({ claims: { ...TEST_CLAIMS, name: "   " } }));
    expect(caller?.displayName).toBe("Home cook");
  });

  it("uses a generic name when the token has no name and no email", () => {
    const caller = callerFromEvent(apiEvent({ claims: { sub: TEST_USER_ID } }));
    expect(caller?.displayName).toBe("Home cook");
  });

  it("returns undefined for a request with no claims", () => {
    expect(callerFromEvent(apiEvent({}))).toBeUndefined();
  });
});

describe("ownsImageKey", () => {
  const ownKey = `uploads/${TEST_USER_ID}/${TEST_UUID}.jpg`;

  it("accepts a key under the caller's own prefix", () => {
    expect(ownsImageKey({ kind: "user", userId: TEST_USER_ID, displayName: "Ada" }, ownKey)).toBe(
      true,
    );
  });

  it("rejects a key under another user's prefix", () => {
    expect(ownsImageKey({ kind: "user", userId: OTHER_USER_ID, displayName: "Bo" }, ownKey)).toBe(
      false,
    );
  });

  it("lets the admin caller use any upload key", () => {
    expect(ownsImageKey(ADMIN_CALLER, ownKey)).toBe(true);
  });
});

describe("toRecipeView", () => {
  const stored = {
    recipeId: TEST_UUID,
    name: "Spicy Chicken Stew",
    entityType: "RECIPE",
    embedding: [0.1, 0.2],
    ratingSum: 9,
    ratingCount: 2,
    imageKey: `uploads/${TEST_USER_ID}/${TEST_UUID}.jpg`,
    ownerId: TEST_USER_ID,
  };

  it("removes the internal attributes", () => {
    const view = toRecipeView(stored);
    expect(view).not.toHaveProperty("embedding");
    expect(view).not.toHaveProperty("entityType");
    expect(view).not.toHaveProperty("ratingSum");
  });

  it("adds the mean rating and the image URL", () => {
    const view = toRecipeView(stored);
    expect(view.ratingCount).toBe(2);
    expect(view.ratingAverage).toBe(4.5);
    expect(view.imageUrl).toBe(`${TEST_IMAGE_BASE_URL}/${stored.imageKey}`);
    expect(view.ownerId).toBe(TEST_USER_ID);
  });

  it("reports zero ratings and no average for an item written before ratings existed", () => {
    const view = toRecipeView({ recipeId: TEST_UUID, name: "Old Recipe" });
    expect(view.ratingCount).toBe(0);
    expect(view).not.toHaveProperty("ratingAverage");
    expect(view).not.toHaveProperty("imageUrl");
  });
});

describe("REST failure mapping", () => {
  it("maps a forbidden failure to 403", () => {
    const response = failureResponse(forbiddenFailure("Only the owner can change this recipe"));
    expect(response.statusCode).toBe(403);
    expect(response.body).toBe(JSON.stringify({ error: "Only the owner can change this recipe" }));
  });

  it("maps an unauthorized failure to 401", () => {
    expect(failureResponse(unauthorizedFailure()).statusCode).toBe(401);
  });

  it("sends the CORS header on every response", () => {
    expect(jsonResponse(200, {}).headers).toMatchObject({ "Access-Control-Allow-Origin": "*" });
  });
});

describe("GraphQL failure mapping", () => {
  it("maps a forbidden failure to ForbiddenError", () => {
    expect(toEnvelope(forbiddenFailure("no"))).toEqual({
      error: { message: "no", type: "ForbiddenError" },
    });
  });
});

describe("pagination helpers", () => {
  it("uses the default page size when none is given", () => {
    expect(parsePageSize(undefined)).toEqual({ ok: true, value: 20 });
  });

  it("accepts a page size from a query string", () => {
    expect(parsePageSize("7")).toEqual({ ok: true, value: 7 });
  });

  it("rejects a page size outside 1-50", () => {
    expect(parsePageSize("51").ok).toBe(false);
    expect(parsePageSize(0).ok).toBe(false);
    expect(parsePageSize("abc").ok).toBe(false);
  });

  it("decodes a start key that has exactly the expected string attributes", () => {
    const key = { pk: { S: "RECIPE#1" }, sk: { S: "COMMENT#2" } };
    expect(decodeStartKey(encodeCursor(key), ["pk", "sk"])).toEqual(key);
  });

  it("rejects a start key with an extra or a missing attribute", () => {
    expect(decodeStartKey(encodeCursor({ pk: { S: "a" } }), ["pk", "sk"])).toBeUndefined();
    expect(
      decodeStartKey(encodeCursor({ pk: { S: "a" }, sk: { S: "b" }, x: { S: "c" } }), ["pk", "sk"]),
    ).toBeUndefined();
    expect(decodeStartKey("not-a-cursor", ["pk", "sk"])).toBeUndefined();
    expect(decodeStartKey(42, ["pk", "sk"])).toBeUndefined();
  });

  it("rejects a start key attribute that carries a second data type", () => {
    // DynamoDB answers such a key with a ValidationException, which is a 500.
    const key = { pk: { S: "RECIPE#1", N: "1" }, sk: { S: "COMMENT#2" } };
    expect(decodeStartKey(encodeCursor(key), ["pk", "sk"])).toBeUndefined();
  });
});

describe("validateRecipeInput imageKey", () => {
  const imageKey = `uploads/${TEST_USER_ID}/${TEST_UUID}.webp`;

  it("keeps a well-formed imageKey", () => {
    const result = validateRecipeInput({ ...validRecipe, imageKey });
    expect(result.ok && result.recipe.imageKey).toBe(imageKey);
  });

  it("treats a null imageKey as no image", () => {
    const result = validateRecipeInput({ ...validRecipe, imageKey: null });
    expect(result.ok).toBe(true);
    expect(result.ok && result.recipe).not.toHaveProperty("imageKey");
  });

  it("rejects a key outside the uploads prefix", () => {
    const result = validateRecipeInput({ ...validRecipe, imageKey: "secrets/passwords.txt" });
    expect(result.ok).toBe(false);
    expect(!result.ok && result.errors.join(" ")).toContain("imageKey");
  });

  it("rejects a key that tries to leave the caller's folder", () => {
    const result = validateRecipeInput({
      ...validRecipe,
      imageKey: `uploads/${TEST_USER_ID}/../${OTHER_USER_ID}/${TEST_UUID}.jpg`,
    });
    expect(result.ok).toBe(false);
  });
});
