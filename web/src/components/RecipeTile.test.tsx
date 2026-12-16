import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { recipeFixture, renderWithApp, resultFixture } from "../test/utils";
import { RecipeTile } from "./RecipeTile";

const photoOf = (container: HTMLElement): HTMLImageElement => {
  const image = container.querySelector("img");
  if (!image) throw new Error("the tile has no photo");
  return image;
};

describe("RecipeTile", () => {
  it("links to the recipe and shows its name, cuisine, time, and servings", () => {
    renderWithApp(<RecipeTile recipe={recipeFixture()} />);
    expect(screen.getByRole("link", { name: /Spaghetti Carbonara/ })).toHaveAttribute(
      "href",
      "/recipes/carbonara",
    );
    expect(screen.getByRole("heading", { name: "Spaghetti Carbonara" })).toBeInTheDocument();
    expect(screen.getByText("Italian")).toBeInTheDocument();
    expect(screen.getByText("30 min")).toBeInTheDocument();
    expect(screen.getByText("servings")).toBeInTheDocument();
  });

  it("shows the rating only when the recipe has one", () => {
    const { unmount } = renderWithApp(<RecipeTile recipe={recipeFixture()} />);
    expect(screen.queryByText(/rating/i)).not.toBeInTheDocument();
    unmount();

    renderWithApp(<RecipeTile recipe={recipeFixture({ ratingCount: 3, ratingAverage: 4.666 })} />);
    expect(screen.getByText("4.7")).toBeInTheDocument();
    expect(screen.getByText(/3 ratings/)).toBeInTheDocument();
  });

  it("uses the recipe's own photo when it has one", () => {
    const { container } = renderWithApp(
      <RecipeTile recipe={recipeFixture({ imageUrl: "https://cdn.example.test/carbonara.jpg" })} />,
    );
    expect(photoOf(container)).toHaveAttribute("src", "https://cdn.example.test/carbonara.jpg");
  });

  it("uses the cuisine cover when the recipe has no photo", () => {
    const { container } = renderWithApp(<RecipeTile recipe={recipeFixture()} />);
    expect(photoOf(container)).toHaveAttribute("src", "/images/cuisine-italian.jpg");
  });

  it("falls back to the cuisine cover when the recipe's photo does not load", () => {
    const { container } = renderWithApp(
      <RecipeTile recipe={recipeFixture({ imageUrl: "https://cdn.example.test/gone.jpg" })} />,
    );
    fireEvent.error(photoOf(container));
    expect(photoOf(container)).toHaveAttribute("src", "/images/cuisine-italian.jpg");
  });

  it("uses a generic cover for a cuisine with no photo of its own", () => {
    const { container } = renderWithApp(<RecipeTile recipe={recipeFixture({ cuisine: "nigerian" })} />);
    expect(photoOf(container).getAttribute("src")).toMatch(/^\/images\/fallback-[1-3]\.jpg$/);
  });

  it("renders a search result, which has no ingredients or steps", () => {
    const { prepTimeMinutes: _prep, cookTimeMinutes: _cook, servings: _servings, ...bare } = resultFixture();
    renderWithApp(<RecipeTile recipe={bare} />);
    expect(screen.getByRole("heading", { name: "Spaghetti Carbonara" })).toBeInTheDocument();
    expect(screen.queryByText(/min/)).not.toBeInTheDocument();
  });

  it("loads the first row at once and the other rows when they come near", () => {
    const { container, unmount } = renderWithApp(<RecipeTile recipe={recipeFixture()} eager />);
    expect(photoOf(container)).toHaveAttribute("loading", "eager");
    unmount();
    const second = renderWithApp(<RecipeTile recipe={recipeFixture()} />);
    expect(photoOf(second.container)).toHaveAttribute("loading", "lazy");
  });
});
