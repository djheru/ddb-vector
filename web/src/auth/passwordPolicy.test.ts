import { describe, expect, it } from "vitest";
import { isStrongPassword, PASSWORD_RULES } from "./passwordPolicy";

const metRules = (password: string): string[] =>
  PASSWORD_RULES.filter((rule) => rule.test(password)).map((rule) => rule.id);

describe("the password policy", () => {
  it("accepts a password that meets every rule", () => {
    expect(isStrongPassword("Simmer!2026")).toBe(true);
  });

  it.each([
    ["Sim!2a", "length"],
    ["SIMMER!2026", "lower"],
    ["simmer!2026", "upper"],
    ["Simmer!stew", "digit"],
    ["Simmer02026", "symbol"],
  ])("rejects %s, which fails the %s rule", (password, failedRule) => {
    expect(isStrongPassword(password)).toBe(false);
    expect(metRules(password)).not.toContain(failedRule);
  });

  it("does not count a space as a symbol", () => {
    expect(metRules("Simmer 2026")).not.toContain("symbol");
  });

  it("reports rules one by one, for the checklist", () => {
    expect(metRules("Simmer")).toEqual(["lower", "upper"]);
  });
});
