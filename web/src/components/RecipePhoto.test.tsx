import { fireEvent, render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { COVER_TONE_CLASS, coverTone } from "../lib/covers";
import { RecipePhoto } from "./RecipePhoto";

const OWN_PHOTO = "https://cdn.example.test/carbonara.jpg";

const renderPhoto = (props: Partial<Parameters<typeof RecipePhoto>[0]> = {}) =>
  render(
    <div className="relative">
      <RecipePhoto recipeId="carbonara" name="Spaghetti Carbonara" cuisine="italian" {...props} />
    </div>,
  );

const coverOf = (container: HTMLElement): Element | null => container.querySelector("[data-cover]");

describe("RecipePhoto", () => {
  it("shows the recipe's own photo, as decoration by default", () => {
    const { container } = renderPhoto({ imageUrl: OWN_PHOTO });
    const image = container.querySelector("img");
    expect(image).toHaveAttribute("src", OWN_PHOTO);
    expect(image).toHaveAttribute("alt", "");
    expect(image).toHaveAttribute("loading", "lazy");
    expect(coverOf(container)).toBeNull();
  });

  it("describes the photo where it carries meaning, and loads it at once when asked", () => {
    const { container } = renderPhoto({ imageUrl: OWN_PHOTO, describe: true, eager: true });
    const image = container.querySelector("img");
    expect(image).toHaveAttribute("alt", "Photo of Spaghetti Carbonara");
    expect(image).toHaveAttribute("loading", "eager");
  });

  it("shows a type cover, not a photograph, for a recipe with no photo", () => {
    const { container } = renderPhoto();
    expect(container.querySelector("img")).toBeNull();
    const cover = coverOf(container);
    expect(cover).toHaveAttribute("aria-hidden", "true");
    expect(cover).toHaveClass(COVER_TONE_CLASS[coverTone("italian", "carbonara")]);
    expect(cover).toHaveTextContent("S");
  });

  it("falls back to the type cover when the photo does not load", () => {
    const { container } = renderPhoto({ imageUrl: OWN_PHOTO });
    const image = container.querySelector("img");
    if (!image) throw new Error("no photo was rendered");

    fireEvent.error(image);

    expect(container.querySelector("img")).toBeNull();
    expect(coverOf(container)).toHaveTextContent("S");
  });

  it("covers a recipe that has no cuisine", () => {
    const { container } = renderPhoto({ cuisine: undefined });
    expect(coverOf(container)).toHaveClass(COVER_TONE_CLASS[coverTone(undefined, "carbonara")]);
  });
});
