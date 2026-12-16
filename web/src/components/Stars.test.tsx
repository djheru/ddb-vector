import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { RatingBadge, RatingInput, RatingStars } from "./Stars";

describe("RatingBadge", () => {
  it("shows the average and the count", () => {
    render(<RatingBadge ratingCount={12} ratingAverage={4.25} />);
    expect(screen.getByText("4.3")).toBeInTheDocument();
    expect(screen.getByText(/12 ratings/)).toBeInTheDocument();
  });

  it("says so plainly when nobody has rated yet", () => {
    render(<RatingBadge ratingCount={0} />);
    expect(screen.getByText("No ratings yet")).toBeInTheDocument();
  });
});

describe("RatingStars", () => {
  it("states the average for assistive technology", () => {
    render(<RatingStars value={4.5} />);
    expect(screen.getByRole("img", { name: "4.5 out of 5 stars" })).toBeInTheDocument();
  });
});

describe("RatingInput", () => {
  it("offers five labelled choices", () => {
    render(<RatingInput legend="Rate this recipe" onChange={vi.fn()} />);
    expect(screen.getByRole("group", { name: "Rate this recipe" })).toBeInTheDocument();
    expect(screen.getAllByRole("radio").map((radio) => radio.getAttribute("value"))).toEqual([
      "1",
      "2",
      "3",
      "4",
      "5",
    ]);
    expect(screen.getByRole("radio", { name: "1 star" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "5 stars" })).toBeInTheDocument();
  });

  it("reports the chosen rating", async () => {
    const onChange = vi.fn();
    render(<RatingInput legend="Rate this recipe" onChange={onChange} />);
    await userEvent.click(screen.getByRole("radio", { name: "4 stars" }));
    expect(onChange).toHaveBeenCalledExactlyOnceWith(4);
  });

  it("marks the current rating", () => {
    render(<RatingInput legend="Your rating" value={3} onChange={vi.fn()} />);
    expect(screen.getByRole("radio", { name: "3 stars" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "4 stars" })).not.toBeChecked();
  });

  it("moves with the arrow keys, as a radio group does", async () => {
    const onChange = vi.fn();
    render(<RatingInput legend="Your rating" value={3} onChange={onChange} />);
    screen.getByRole("radio", { name: "3 stars" }).focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(onChange).toHaveBeenCalledWith(4);
  });

  it("accepts no input while a rating is being saved", async () => {
    const onChange = vi.fn();
    render(<RatingInput legend="Your rating" disabled onChange={onChange} />);
    await userEvent.click(screen.getByRole("radio", { name: "5 stars" }));
    expect(onChange).not.toHaveBeenCalled();
  });
});
