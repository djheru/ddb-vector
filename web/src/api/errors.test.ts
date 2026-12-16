import { describe, expect, it } from "vitest";
import { createApiError, describeError, fallbackMessage, isApiError, kindForStatus } from "./errors";

describe("kindForStatus", () => {
  it.each([
    [400, "validation"],
    [401, "unauthorized"],
    [403, "forbidden"],
    [404, "not_found"],
    [413, "validation"],
    [429, "throttled"],
    [500, "server"],
    [504, "server"],
  ] as const)("%i is %s", (status, kind) => {
    expect(kindForStatus(status)).toBe(kind);
  });
});

describe("isApiError", () => {
  it("accepts an error made by createApiError", () => {
    expect(isApiError(createApiError("server", 500, "x"))).toBe(true);
  });

  it("rejects other values", () => {
    expect(isApiError(new Error("x"))).toBe(false);
    expect(isApiError({ kind: "server", status: 500 })).toBe(false);
    expect(isApiError(null)).toBe(false);
  });
});

describe("describeError", () => {
  it("shows the server's own text for a validation error", () => {
    expect(describeError(createApiError("validation", 400, "name is required"))).toBe("name is required");
  });

  it("uses fixed wording for every other kind, so no server detail reaches the page", () => {
    expect(describeError(createApiError("server", 500, "stack trace at line 4"))).toBe(
      fallbackMessage("server"),
    );
    expect(describeError(createApiError("forbidden", 403, "Only the owner can change this recipe"))).toBe(
      fallbackMessage("forbidden"),
    );
  });

  it("treats an unknown error as a server problem", () => {
    expect(describeError(new TypeError("boom"))).toBe(fallbackMessage("server"));
  });
});
