import { describe, expect, it } from "vitest";
import { parseConfig } from "./config";

const VALID = {
  VITE_API_URL: "https://api.example.test/v1",
  VITE_USER_POOL_ID: "us-east-1_ABC",
  VITE_USER_POOL_CLIENT_ID: "client123",
};

describe("parseConfig", () => {
  it("reads a complete environment and defaults to Cognito", () => {
    expect(parseConfig(VALID, false)).toEqual({
      ok: true,
      config: {
        apiUrl: "https://api.example.test/v1",
        userPoolId: "us-east-1_ABC",
        userPoolClientId: "client123",
        authMode: "cognito",
      },
    });
  });

  it("removes trailing slashes from the API URL", () => {
    const result = parseConfig({ ...VALID, VITE_API_URL: "https://api.example.test/v1//" }, false);
    expect(result.ok && result.config.apiUrl).toBe("https://api.example.test/v1");
  });

  it("allows the mock auth client in a development build", () => {
    const result = parseConfig({ ...VALID, VITE_AUTH_MODE: "mock" }, false);
    expect(result.ok && result.config.authMode).toBe("mock");
  });

  it("never allows the mock auth client in a production build", () => {
    const result = parseConfig({ ...VALID, VITE_AUTH_MODE: "mock" }, true);
    expect(result.ok && result.config.authMode).toBe("cognito");
  });

  it("names each missing variable", () => {
    const result = parseConfig({}, true);
    expect(result.ok).toBe(false);
    const problems = result.ok ? [] : result.problems;
    expect(problems.some((problem) => problem.startsWith("VITE_API_URL"))).toBe(true);
    expect(problems.some((problem) => problem.startsWith("VITE_USER_POOL_ID"))).toBe(true);
    expect(problems.some((problem) => problem.startsWith("VITE_USER_POOL_CLIENT_ID"))).toBe(true);
  });

  it.each(["not a url", "ftp://files.example.test", "javascript:alert(1)"])(
    "rejects the API URL %s",
    (url) => {
      expect(parseConfig({ ...VALID, VITE_API_URL: url }, true).ok).toBe(false);
    },
  );

  it("rejects an unknown auth mode", () => {
    expect(parseConfig({ ...VALID, VITE_AUTH_MODE: "none" }, false).ok).toBe(false);
  });
});
