import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderWithApp } from "../test/utils";
import { Wordmark } from "./Wordmark";

describe("Wordmark", () => {
  it("is a link to the home page whose name starts with the name of the site", () => {
    renderWithApp(<Wordmark />);
    expect(screen.getByRole("link", { name: "Previa, home" })).toHaveAttribute("href", "/");
  });

  // The lamp is the dot of the "i", so the letter itself has no dot.
  it("draws the name with a dotless i", () => {
    renderWithApp(<Wordmark />);
    expect(screen.getByRole("link", { name: "Previa, home" }).textContent).toBe("Prevıa");
  });
});
