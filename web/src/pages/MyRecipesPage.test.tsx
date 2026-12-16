import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { createApiError } from "../api/errors";
import { ADA, createFakeApi, recipeFixture, renderWithApp } from "../test/utils";
import { MyRecipesPage } from "./MyRecipesPage";

const MINE = recipeFixture({ ownerId: ADA.userId, ownerName: ADA.name });

describe("MyRecipesPage", () => {
  it("lists the cook's recipes, each with an edit link", async () => {
    const api = createFakeApi();
    api.listMyRecipes.mockResolvedValue({ items: [MINE] });
    renderWithApp(<MyRecipesPage />, { api, route: "/me/recipes", user: ADA });

    expect(await screen.findByRole("heading", { name: "Spaghetti Carbonara" })).toBeInTheDocument();
    expect(screen.getByText("Everything Ada Okafor has added, newest first.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Edit Spaghetti Carbonara" })).toHaveAttribute(
      "href",
      "/recipes/carbonara/edit",
    );
    expect(api.listMyRecipes).toHaveBeenCalledExactlyOnceWith({ pageSize: 24 });
  });

  it("invites the first recipe when the list is empty", async () => {
    const api = createFakeApi();
    api.listMyRecipes.mockResolvedValue({ items: [] });
    renderWithApp(<MyRecipesPage />, { api, route: "/me/recipes", user: ADA });

    expect(await screen.findByRole("heading", { name: "You have not added a recipe yet" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Add your first recipe" })).toHaveAttribute("href", "/recipes/new");
  });

  it("loads the next page with the cursor", async () => {
    const api = createFakeApi();
    api.listMyRecipes.mockResolvedValueOnce({ items: [MINE], nextCursor: "page-2" });
    renderWithApp(<MyRecipesPage />, { api, route: "/me/recipes", user: ADA });
    await screen.findByRole("heading", { name: "Spaghetti Carbonara" });
    api.listMyRecipes.mockResolvedValueOnce({
      items: [recipeFixture({ recipeId: "dal", name: "Red Lentil Dal", ownerId: ADA.userId })],
    });

    await userEvent.click(screen.getByRole("button", { name: "Show more recipes" }));

    expect(await screen.findByRole("heading", { name: "Red Lentil Dal" })).toBeInTheDocument();
    expect(api.listMyRecipes).toHaveBeenLastCalledWith({ pageSize: 24, cursor: "page-2" });
  });

  it("offers a retry when the list does not load", async () => {
    const api = createFakeApi();
    api.listMyRecipes.mockRejectedValueOnce(createApiError("server", 500, "Internal server error"));
    renderWithApp(<MyRecipesPage />, { api, route: "/me/recipes", user: ADA });
    expect(await screen.findByRole("heading", { name: "Your recipes did not load" })).toBeInTheDocument();
    api.listMyRecipes.mockResolvedValue({ items: [MINE] });

    await userEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("heading", { name: "Spaghetti Carbonara" })).toBeInTheDocument();
  });

  it("does not call the API before the session is known", () => {
    const api = createFakeApi();
    renderWithApp(<MyRecipesPage />, { api, route: "/me/recipes", user: ADA });
    expect(api.listMyRecipes).not.toHaveBeenCalled();
  });
});
