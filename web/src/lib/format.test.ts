import { describe, expect, it } from "vitest";
import {
  authorLabel,
  formatDate,
  formatMinutes,
  formatRating,
  HOUSE_NAME,
  ratingCountLabel,
  servingsLabel,
  timeBreakdown,
  totalMinutes,
} from "./format";

describe("formatMinutes", () => {
  it.each([
    [0, "0 min"],
    [45, "45 min"],
    [60, "1 h"],
    [95, "1 h 35 min"],
    [120, "2 h"],
    [-5, "0 min"],
    [29.6, "30 min"],
  ])("%d is %s", (minutes, text) => {
    expect(formatMinutes(minutes)).toBe(text);
  });
});

describe("totalMinutes", () => {
  it("adds prep and cook time", () => {
    expect(totalMinutes({ prepTimeMinutes: 10, cookTimeMinutes: 20 })).toBe(30);
  });

  it("uses the one value that exists", () => {
    expect(totalMinutes({ cookTimeMinutes: 20 })).toBe(20);
    expect(totalMinutes({ prepTimeMinutes: 15 })).toBe(15);
  });

  it("is undefined when the recipe carries neither, so no '0 min' is shown", () => {
    expect(totalMinutes({})).toBeUndefined();
  });
});

describe("ratings", () => {
  it("shows one decimal", () => {
    expect(formatRating(4)).toBe("4.0");
    expect(formatRating(4.666)).toBe("4.7");
  });

  it("counts ratings in the singular and the plural", () => {
    expect(ratingCountLabel(1)).toBe("1 rating");
    expect(ratingCountLabel(12)).toBe("12 ratings");
  });
});

describe("formatDate", () => {
  it("formats an ISO date", () => {
    expect(formatDate("2026-12-16T12:00:00.000Z")).toBe("Dec 16, 2026");
  });

  it("is empty for a missing or malformed date", () => {
    expect(formatDate(undefined)).toBe("");
    expect(formatDate("")).toBe("");
    expect(formatDate("yesterday")).toBe("");
  });
});

describe("labels", () => {
  it("counts servings", () => {
    expect(servingsLabel(1)).toBe("1 serving");
    expect(servingsLabel(6)).toBe("6 servings");
  });

  it("credits a recipe with no owner to the house", () => {
    expect(authorLabel(undefined)).toBe(HOUSE_NAME);
    expect(authorLabel("Ada Okafor")).toBe("Ada Okafor");
  });
});

describe("timeBreakdown", () => {
  it("names the prep time and the cook time, which the search filters limit one by one", () => {
    expect(timeBreakdown({ prepTimeMinutes: 15, cookTimeMinutes: 45 })).toBe("15 min prep, 45 min cook");
    expect(timeBreakdown({ prepTimeMinutes: 90, cookTimeMinutes: 12 })).toBe("1 h 30 min prep, 12 min cook");
  });

  it("says that a dish needs no cooking", () => {
    expect(timeBreakdown({ prepTimeMinutes: 15, cookTimeMinutes: 0 })).toBe("15 min prep, no cooking");
  });

  it("shows only the part that the recipe has", () => {
    expect(timeBreakdown({ cookTimeMinutes: 20 })).toBe("20 min cook");
    expect(timeBreakdown({ prepTimeMinutes: 10 })).toBe("10 min prep");
  });

  it("is undefined for a recipe with no times", () => {
    expect(timeBreakdown({})).toBeUndefined();
  });
});
