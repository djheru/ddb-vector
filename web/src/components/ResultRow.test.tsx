import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderWithApp, resultFixture } from "../test/utils";
import { ResultRow } from "./ResultRow";

describe("ResultRow", () => {
  it("links the whole row to the recipe and names its cuisine and its cook", () => {
    renderWithApp(
      <ResultRow result={resultFixture({ ownerName: "Ada Okafor" })} bestSimilarity={0.4} />,
    );
    expect(screen.getByRole("link", { name: "Spaghetti Carbonara" })).toHaveAttribute("href", "/recipes/carbonara");
    expect(screen.getByText("Italian, by Ada Okafor")).toBeInTheDocument();
  });

  it("credits a recipe with no owner to the house", () => {
    renderWithApp(<ResultRow result={resultFixture()} bestSimilarity={0.4} />);
    expect(screen.getByText("Italian, by Previa kitchen")).toBeInTheDocument();
  });

  it("shows prep and cook time apart, because the filters limit each one", () => {
    renderWithApp(
      <ResultRow result={resultFixture({ prepTimeMinutes: 15, cookTimeMinutes: 45 })} bestSimilarity={0.4} />,
    );
    expect(screen.getByText("15 min prep, 45 min cook")).toBeInTheDocument();
    expect(screen.queryByText("1 h")).not.toBeInTheDocument();
  });

  it("leaves out the times and the servings that a result does not have", () => {
    const { prepTimeMinutes: _prep, cookTimeMinutes: _cook, servings: _servings, ...bare } = resultFixture();
    renderWithApp(<ResultRow result={bare} bestSimilarity={0.4} />);
    expect(screen.queryByText(/prep|cook\b|serving/)).not.toBeInTheDocument();
  });

  it("says nothing about ratings for a recipe that no one has rated", () => {
    renderWithApp(<ResultRow result={resultFixture()} bestSimilarity={0.4} />);
    expect(screen.queryByText(/rating/)).not.toBeInTheDocument();
  });

  it("shows the average and the count for a rated recipe", () => {
    renderWithApp(
      <ResultRow result={resultFixture({ ratingCount: 12, ratingAverage: 4.56 })} bestSimilarity={0.4} />,
    );
    expect(screen.getByText("4.6")).toBeInTheDocument();
    expect(screen.getByText(/\(12 ratings\)/)).toBeInTheDocument();
  });

  it("uses the heading level that its page asks for", () => {
    renderWithApp(<ResultRow result={resultFixture()} bestSimilarity={0.4} headingLevel={2} />);
    expect(screen.getByRole("heading", { level: 2, name: "Spaghetti Carbonara" })).toBeInTheDocument();
  });

  it("names the match against the best result, and prints no score", () => {
    renderWithApp(<ResultRow result={resultFixture({ similarity: 0.2, distance: 0.8 })} bestSimilarity={0.4} />);
    expect(screen.getByRole("meter", { name: "Match" })).toHaveAttribute("aria-valuetext", "Related");
    expect(screen.queryByText(/0\.2|0\.8|%/)).not.toBeInTheDocument();
  });
});
