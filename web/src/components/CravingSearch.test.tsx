import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { currentLocation, renderWithApp } from "../test/utils";
import { EXAMPLE_CRAVINGS } from "../lib/cravings";
import { CravingSearch } from "./CravingSearch";

describe("CravingSearch", () => {
  it("labels the big input with the headline", () => {
    renderWithApp(<CravingSearch />);
    expect(screen.getByRole("heading", { level: 1, name: "Tonight I’m craving" })).toBeInTheDocument();
    expect(screen.getByLabelText("Tonight I’m craving")).toHaveAttribute("id", "craving");
  });

  it("opens a search for the words", async () => {
    renderWithApp(<CravingSearch />);
    await userEvent.type(screen.getByLabelText("Tonight I’m craving"), "  smoky chicken  ");
    await userEvent.click(screen.getByRole("button", { name: "Find recipes" }));
    expect(currentLocation()).toBe("/recipes?q=smoky+chicken");
  });

  it("adds the kitchen and the cook time as filters", async () => {
    renderWithApp(<CravingSearch />);
    await userEvent.type(screen.getByLabelText("Tonight I’m craving"), "noodles");
    await userEvent.selectOptions(screen.getByLabelText("from"), "the Thai kitchen");
    await userEvent.selectOptions(screen.getByLabelText("cooked in"), "30 min or less");
    await userEvent.click(screen.getByRole("button", { name: "Find recipes" }));
    expect(currentLocation()).toBe("/recipes?q=noodles&cuisines=thai&maxCook=30");
  });

  it("submits with the Enter key", async () => {
    renderWithApp(<CravingSearch />);
    await userEvent.type(screen.getByLabelText("Tonight I’m craving"), "ramen{Enter}");
    expect(currentLocation()).toBe("/recipes?q=ramen");
  });

  it("asks for words when the input is empty, and stays on the page", async () => {
    renderWithApp(<CravingSearch />);
    await userEvent.selectOptions(screen.getByLabelText("from"), "the Thai kitchen");
    await userEvent.click(screen.getByRole("button", { name: "Find recipes" }));

    expect(currentLocation()).toBe("/");
    expect(screen.getByRole("alert")).toHaveTextContent("Describe the dish in a few words first.");
    expect(screen.getByLabelText("Tonight I’m craving")).toBeInvalid();
  });

  it("clears the message when the person starts to type", async () => {
    renderWithApp(<CravingSearch />);
    await userEvent.click(screen.getByRole("button", { name: "Find recipes" }));
    await userEvent.type(screen.getByLabelText("Tonight I’m craving"), "s");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("offers example cravings as plain links", () => {
    renderWithApp(<CravingSearch />);
    for (const example of EXAMPLE_CRAVINGS) {
      const href = screen.getByRole("link", { name: example }).getAttribute("href") ?? "";
      expect(new URLSearchParams(href.split("?")[1]).get("q")).toBe(example);
    }
  });
});
