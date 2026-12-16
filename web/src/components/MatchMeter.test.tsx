import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MatchMeter } from "./MatchMeter";

const filledOf = (container: HTMLElement): number => container.querySelectorAll(".bg-leaf").length;

describe("MatchMeter", () => {
  it("shows the best result of a confident search as the top match, at the full value", () => {
    const { container } = render(<MatchMeter similarity={0.43} bestSimilarity={0.43} />);
    const meter = screen.getByRole("meter", { name: "Match" });
    expect(meter).toHaveAttribute("aria-valuemax", "5");
    expect(meter).toHaveAttribute("aria-valuenow", "5");
    expect(meter).toHaveAttribute("aria-valuetext", "Top match");
    expect(screen.getByText("Top match")).toBeInTheDocument();
    expect(filledOf(container)).toBe(5);
  });

  it("places other results relative to the best one", () => {
    const { container } = render(<MatchMeter similarity={0.32} bestSimilarity={0.4} />);
    const meter = screen.getByRole("meter");
    expect(meter).toHaveAttribute("aria-valuenow", "4");
    expect(meter).toHaveAttribute("aria-valuetext", "Close");
    expect(filledOf(container)).toBe(4);
  });

  it("does not overstate the best result of a loose search", () => {
    const { container } = render(<MatchMeter similarity={0.21} bestSimilarity={0.21} />);
    const meter = screen.getByRole("meter");
    expect(meter).toHaveAttribute("aria-valuenow", "3");
    expect(meter).toHaveAttribute("aria-valuetext", "Nearest");
    expect(filledOf(container)).toBe(3);
  });

  it("never prints the raw similarity or a percentage of it", () => {
    const { container } = render(<MatchMeter similarity={0.2} bestSimilarity={0.4} />);
    expect(container.textContent).toBe("Related");
    expect(container.textContent).not.toMatch(/\d/);
  });
});
