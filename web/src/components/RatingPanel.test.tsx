import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { createApiError } from "../api/errors";
import { ADA, createFakeApi, recipeFixture, renderWithApp } from "../test/utils";
import { RatingPanel } from "./RatingPanel";

const ROUTE = "/recipes/carbonara";

describe("the average", () => {
  it("shows the average and the count", async () => {
    renderWithApp(<RatingPanel recipe={recipeFixture({ ratingCount: 12, ratingAverage: 4.25 })} />, {
      route: ROUTE,
    });
    expect(screen.getByText("4.3")).toBeInTheDocument();
    expect(screen.getByText("12 ratings")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "4.3 out of 5 stars" })).toBeInTheDocument();
    await screen.findByRole("link", { name: "Sign in" });
  });

  it("makes an unrated recipe an invitation, not an empty box", async () => {
    renderWithApp(<RatingPanel recipe={recipeFixture()} />, { route: ROUTE });
    expect(screen.getByText("No ratings yet. The first one sets the average.")).toBeInTheDocument();
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
    await screen.findByRole("link", { name: "Sign in" });
  });
});

describe("a signed-out visitor", () => {
  it("is sent to sign in, and comes back to the rating", async () => {
    const { api } = renderWithApp(<RatingPanel recipe={recipeFixture()} />, { route: ROUTE });

    expect(await screen.findByRole("link", { name: "Sign in" })).toHaveAttribute(
      "href",
      "/sign-in?next=%2Frecipes%2Fcarbonara%23rating-heading",
    );
    expect(screen.queryByRole("radio")).not.toBeInTheDocument();
    // The rating endpoint needs a token. A signed-out page must not call it.
    expect(api.getMyRating).not.toHaveBeenCalled();
  });
});

describe("a signed-in cook", () => {
  it("rates the recipe", async () => {
    const api = createFakeApi();
    api.getMyRating.mockResolvedValue({ recipeId: "carbonara" });
    api.rateRecipe.mockResolvedValue({ recipeId: "carbonara", rating: 4, ratingCount: 1, ratingAverage: 4 });
    renderWithApp(<RatingPanel recipe={recipeFixture()} />, { api, route: ROUTE, user: ADA });

    await userEvent.click(await screen.findByRole("radio", { name: "4 stars" }));

    expect(await screen.findByText("Rating saved")).toBeInTheDocument();
    expect(api.rateRecipe).toHaveBeenCalledExactlyOnceWith("carbonara", 4);
    expect(await screen.findByRole("group", { name: "Your rating" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "4 stars" })).toBeChecked();
  });

  it("shows the rating they gave before", async () => {
    const api = createFakeApi();
    api.getMyRating.mockResolvedValue({ recipeId: "carbonara", rating: 5 });
    renderWithApp(<RatingPanel recipe={recipeFixture({ ratingCount: 1, ratingAverage: 5 })} />, {
      api,
      route: ROUTE,
      user: ADA,
    });

    expect(await screen.findByRole("group", { name: "Your rating" })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("radio", { name: "5 stars" })).toBeChecked());
  });

  it("changes a rating", async () => {
    const api = createFakeApi();
    api.getMyRating.mockResolvedValue({ recipeId: "carbonara", rating: 5 });
    api.rateRecipe.mockResolvedValue({ recipeId: "carbonara", rating: 2, ratingCount: 1, ratingAverage: 2 });
    renderWithApp(<RatingPanel recipe={recipeFixture({ ratingCount: 1, ratingAverage: 5 })} />, {
      api,
      route: ROUTE,
      user: ADA,
    });
    await waitFor(() => expect(screen.getByRole("radio", { name: "5 stars" })).toBeChecked());

    await userEvent.click(screen.getByRole("radio", { name: "2 stars" }));

    await waitFor(() => expect(api.rateRecipe).toHaveBeenCalledExactlyOnceWith("carbonara", 2));
    await waitFor(() => expect(screen.getByRole("radio", { name: "2 stars" })).toBeChecked());
  });

  it("explains a rating that was not saved", async () => {
    const api = createFakeApi();
    api.getMyRating.mockResolvedValue({ recipeId: "carbonara" });
    api.rateRecipe.mockRejectedValue(createApiError("not_found", 404, "Recipe not found"));
    renderWithApp(<RatingPanel recipe={recipeFixture()} />, { api, route: ROUTE, user: ADA });

    await userEvent.click(await screen.findByRole("radio", { name: "3 stars" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("This item no longer exists.");
    expect(screen.queryByText("Rating saved")).not.toBeInTheDocument();
  });
});
