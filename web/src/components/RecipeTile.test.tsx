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

  it("shows a type cover, with no photograph, when the recipe has no photo", () => {
    const { container } = renderWithApp(<RecipeTile recipe={recipeFixture()} />);
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("[data-cover]")).toHaveTextContent("S");
  });

  it("falls back to the type cover when the recipe's photo does not load", () => {
    const { container } = renderWithApp(
      <RecipeTile recipe={recipeFixture({ imageUrl: "https://cdn.example.test/gone.jpg" })} />,
    );
    fireEvent.error(photoOf(container));
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("[data-cover]")).not.toBeNull();
  });

  it("uses the heading level that its page asks for", () => {
    const { unmount } = renderWithApp(<RecipeTile recipe={recipeFixture()} />);
    expect(screen.getByRole("heading", { level: 3, name: "Spaghetti Carbonara" })).toBeInTheDocument();
    unmount();
    renderWithApp(<RecipeTile recipe={recipeFixture()} headingLevel={2} />);
    expect(screen.getByRole("heading", { level: 2, name: "Spaghetti Carbonara" })).toBeInTheDocument();
  });

  it("renders a search result, which has no ingredients or steps", () => {
    const { prepTimeMinutes: _prep, cookTimeMinutes: _cook, servings: _servings, ...bare } = resultFixture();
    renderWithApp(<RecipeTile recipe={bare} />);
    expect(screen.getByRole("heading", { name: "Spaghetti Carbonara" })).toBeInTheDocument();
    expect(screen.queryByText(/min/)).not.toBeInTheDocument();
  });

  it("loads the first row at once and the other rows when they come near", () => {
    const withPhoto = recipeFixture({ imageUrl: "https://cdn.example.test/carbonara.jpg" });
    const { container, unmount } = renderWithApp(<RecipeTile recipe={withPhoto} eager />);
    expect(photoOf(container)).toHaveAttribute("loading", "eager");
    unmount();
    const second = renderWithApp(<RecipeTile recipe={withPhoto} />);
    expect(photoOf(second.container)).toHaveAttribute("loading", "lazy");
  });
});
