import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MatchMeter } from "./MatchMeter";

describe("MatchMeter", () => {
  it("shows the best result as the closest match, at the full value", () => {
    render(<MatchMeter similarity={0.31} bestSimilarity={0.31} />);
    const meter = screen.getByRole("meter", { name: "Match" });
    expect(meter).toHaveAttribute("aria-valuenow", "100");
    expect(meter).toHaveAttribute("aria-valuetext", "Closest match");
    expect(screen.getByText("Closest match")).toBeInTheDocument();
  });

  it("places other results relative to the best one", () => {
    render(<MatchMeter similarity={0.24} bestSimilarity={0.32} />);
    const meter = screen.getByRole("meter");
    expect(meter).toHaveAttribute("aria-valuenow", "75");
    expect(meter).toHaveAttribute("aria-valuetext", "Strong match");
  });

  it("never prints the raw similarity or a percentage of it", () => {
    const { container } = render(<MatchMeter similarity={0.2} bestSimilarity={0.4} />);
    expect(container.textContent).toBe("Related");
    expect(container.textContent).not.toMatch(/\d/);
  });
});
