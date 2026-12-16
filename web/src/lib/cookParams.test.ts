import { describe, expect, it } from "vitest";
import { readCookState, writeCookState } from "./cookParams";

const read = (search: string, ingredients: number) => {
  const state = readCookState(new URLSearchParams(search), ingredients);
  return { cooking: state.cooking, have: [...state.have] };
};

describe("readCookState", () => {
  it("reads no cook mode and no tick from an address with no state", () => {
    expect(read("", 3)).toEqual({ cooking: false, have: [] });
  });

  it("reads cook mode and the ticked ingredients", () => {
    expect(read("cook=1&have=0.2", 3)).toEqual({ cooking: true, have: [0, 2] });
  });

  it.each(["0", "true", "yes", ""])("does not read cook=%s as cook mode", (value) => {
    expect(read(`cook=${value}`, 3).cooking).toBe(false);
  });

  it("drops a tick that is not an ingredient of the recipe", () => {
    // A recipe can lose ingredients after a person saved the address.
    expect(read("have=1.3.9.-1.x.1e1..2", 3).have).toEqual([1, 2]);
  });

  it("reads each ingredient once, in the order of the recipe", () => {
    expect(read("have=2.0.2.0", 3).have).toEqual([0, 2]);
  });
});

describe("writeCookState", () => {
  const write = (search: string, cooking: boolean, have: readonly number[]): string =>
    writeCookState(new URLSearchParams(search), { cooking, have: new Set(have) }).toString();

  it("writes nothing for the default state", () => {
    expect(write("", false, [])).toBe("");
  });

  it("writes cook mode and the ticks, lowest ingredient first", () => {
    expect(write("", true, [2, 0])).toBe("cook=1&have=0.2");
  });

  it("removes what is no longer true", () => {
    expect(write("cook=1&have=0.2", false, [])).toBe("");
  });

  it("keeps the other parameters of the address", () => {
    expect(write("from=search&cook=1", false, [1])).toBe("from=search&have=1");
  });

  it("does not change the parameters that it was given", () => {
    const given = new URLSearchParams("cook=1");
    writeCookState(given, { cooking: false, have: new Set() });
    expect(given.toString()).toBe("cook=1");
  });

  it("reads back what it wrote", () => {
    const written = writeCookState(new URLSearchParams(), { cooking: true, have: new Set([3, 1]) });
    expect(read(written.toString(), 5)).toEqual({ cooking: true, have: [1, 3] });
  });
});
