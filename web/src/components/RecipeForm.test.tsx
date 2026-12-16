import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { RecipeInput, UploadTicket } from "../api/types";
import { emptyRecipeForm, recipeToForm } from "../lib/recipeForm";
import type { RecipeFormValues } from "../lib/recipeForm";
import { createFakeApi, recipeFixture, renderWithApp } from "../test/utils";
import { RecipeForm } from "./RecipeForm";

const TICKET: UploadTicket = {
  imageKey: "uploads/user-ada/new.jpg",
  uploadUrl: "https://bucket.example.test/",
  fields: { key: "uploads/user-ada/new.jpg" },
  maxBytes: 5 * 1024 * 1024,
  expiresInSeconds: 300,
};

interface SetupOptions {
  readonly initial?: RecipeFormValues;
  readonly storedImageUrl?: string;
  readonly submitError?: string;
}

const setup = ({ initial = emptyRecipeForm(), storedImageUrl, submitError }: SetupOptions = {}) => {
  const onSubmit = vi.fn<(input: RecipeInput) => void>();
  const api = createFakeApi();
  api.createUpload.mockResolvedValue(TICKET);
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async () => new Response(null, { status: 204 })),
  );
  renderWithApp(
    <RecipeForm
      initial={initial}
      storedImageUrl={storedImageUrl}
      submitLabel="Publish recipe"
      busy={false}
      submitError={submitError}
      cancelHref="/recipes"
      onSubmit={onSubmit}
      prepareImage={async (file) => ({ blob: file, contentType: "image/jpeg" })}
    />,
    { api },
  );
  return { onSubmit, api, user: userEvent.setup() };
};

const fillRequired = async (user: ReturnType<typeof userEvent.setup>): Promise<void> => {
  await user.type(screen.getByLabelText("Name"), "Chana Masala");
  await user.type(screen.getByLabelText("Cuisine"), "Indian");
  await user.type(
    screen.getByLabelText("Description"),
    "Chickpeas simmered in a spiced tomato and onion gravy.",
  );
  await user.type(screen.getByLabelText("Amount of ingredient 1"), "800");
  await user.type(screen.getByLabelText("Unit of ingredient 1"), "g");
  await user.type(screen.getByLabelText("Name of ingredient 1"), "chickpeas");
  await user.type(screen.getByLabelText("Step 1"), "Simmer the chickpeas in the gravy.");
};

const submit = (user: ReturnType<typeof userEvent.setup>): Promise<void> =>
  user.click(screen.getByRole("button", { name: "Publish recipe" }));

describe("validation", () => {
  it("does not send an empty form, and marks each field that needs a value", async () => {
    const { onSubmit, user } = setup();

    await submit(user);

    expect(await screen.findByText("Use at least 2 characters for the name.")).toBeInTheDocument();
    expect(screen.getByText("Use at least 10 characters for the description.")).toBeInTheDocument();
    expect(screen.getByText("Some fields need attention. They are marked above.")).toBeInTheDocument();
    expect(screen.getByLabelText("Name")).toBeInvalid();
    expect(screen.getByLabelText("Name")).toHaveAccessibleDescription("Use at least 2 characters for the name.");
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("rejects a cuisine with digits, as the API does", async () => {
    const { onSubmit, user } = setup();
    await fillRequired(user);
    await user.clear(screen.getByLabelText("Cuisine"));
    await user.type(screen.getByLabelText("Cuisine"), "Thai 2");

    await submit(user);

    expect(await screen.findByText("Use letters, spaces, and hyphens only.")).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("rejects an emptied number field", async () => {
    const { onSubmit, user } = setup();
    await fillRequired(user);
    await user.clear(screen.getByLabelText("Servings"));

    await submit(user);

    expect(await screen.findByText("Enter servings as a whole number.")).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("shows the server's refusal next to the submit button", () => {
    setup({ submitError: "name is too long" });
    expect(screen.getByRole("alert")).toHaveTextContent("name is too long");
  });
});

describe("submitting", () => {
  it("sends a complete recipe in the API shape", async () => {
    const { onSubmit, user } = setup();
    await fillRequired(user);

    await submit(user);

    await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
    expect(onSubmit.mock.calls[0]?.[0]).toEqual({
      name: "Chana Masala",
      cuisine: "indian",
      description: "Chickpeas simmered in a spiced tomato and onion gravy.",
      prepTimeMinutes: 10,
      cookTimeMinutes: 20,
      servings: 4,
      dietary: [],
      ingredients: [{ amount: "800", unit: "g", name: "chickpeas" }],
      steps: ["Simmer the chickpeas in the gravy."],
    });
  });

  it("sends changed times and servings as numbers", async () => {
    const { onSubmit, user } = setup();
    await fillRequired(user);
    await user.clear(screen.getByLabelText("Prep time (minutes)"));
    await user.type(screen.getByLabelText("Prep time (minutes)"), "15");
    await user.clear(screen.getByLabelText("Cook time (minutes)"));
    await user.type(screen.getByLabelText("Cook time (minutes)"), "0");
    await user.clear(screen.getByLabelText("Servings"));
    await user.type(screen.getByLabelText("Servings"), "6");

    await submit(user);

    await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      prepTimeMinutes: 15,
      cookTimeMinutes: 0,
      servings: 6,
    });
  });
});

describe("ingredient and step rows", () => {
  it("adds and removes rows, and keeps the order", async () => {
    const { onSubmit, user } = setup();
    await fillRequired(user);

    await user.click(screen.getByRole("button", { name: "Add ingredient" }));
    await user.type(screen.getByLabelText("Amount of ingredient 2"), "2");
    await user.type(screen.getByLabelText("Unit of ingredient 2"), "tsp");
    await user.type(screen.getByLabelText("Name of ingredient 2"), "garam masala");
    await user.click(screen.getByRole("button", { name: "Add ingredient" }));
    await user.type(screen.getByLabelText("Amount of ingredient 3"), "1");
    await user.type(screen.getByLabelText("Unit of ingredient 3"), "piece");
    await user.type(screen.getByLabelText("Name of ingredient 3"), "onion");
    await user.click(screen.getByRole("button", { name: "Remove ingredient 2" }));

    await user.click(screen.getByRole("button", { name: "Add step" }));
    await user.type(screen.getByLabelText("Step 2"), "Serve with rice or flatbread.");

    await submit(user);

    await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      ingredients: [
        { amount: "800", unit: "g", name: "chickpeas" },
        { amount: "1", unit: "piece", name: "onion" },
      ],
      steps: ["Simmer the chickpeas in the gravy.", "Serve with rice or flatbread."],
    });
  });

  it("marks the exact row that is incomplete", async () => {
    const { onSubmit, user } = setup();
    await fillRequired(user);
    await user.click(screen.getByRole("button", { name: "Add step" }));

    await submit(user);

    await waitFor(() => expect(screen.getByLabelText("Step 2")).toBeInvalid());
    expect(screen.getByLabelText("Step 1")).toBeValid();
    expect(onSubmit).not.toHaveBeenCalled();
  });
});

describe("dietary tags", () => {
  it("toggles the suggested tags", async () => {
    const { onSubmit, user } = setup();
    await fillRequired(user);
    await user.click(screen.getByRole("checkbox", { name: "Vegan" }));
    await user.click(screen.getByRole("checkbox", { name: "Gluten-Free" }));
    await user.click(screen.getByRole("checkbox", { name: "Vegan" }));

    await submit(user);

    await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
    expect(onSubmit.mock.calls[0]?.[0].dietary).toEqual(["gluten-free"]);
  });

  it("adds a custom tag with the Enter key, without sending the form", async () => {
    const { onSubmit, user } = setup();
    await fillRequired(user);

    await user.type(screen.getByLabelText("Another tag"), "Nut-Free{Enter}");

    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Another tag")).toHaveValue("");
    expect(screen.getByRole("button", { name: /Nut-Free/ })).toBeInTheDocument();

    await submit(user);
    await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
    expect(onSubmit.mock.calls[0]?.[0].dietary).toEqual(["nut-free"]);
  });

  it("removes a custom tag", async () => {
    const { user } = setup({ initial: { ...emptyRecipeForm(), dietary: ["nut-free"] } });
    await user.click(screen.getByRole("button", { name: /Nut-Free/ }));
    expect(screen.queryByRole("button", { name: /Nut-Free/ })).not.toBeInTheDocument();
  });

  it("refuses a tag that the API would reject", async () => {
    const { user } = setup();
    await user.type(screen.getByLabelText("Another tag"), "keto2");
    await user.click(screen.getByRole("button", { name: "Add tag" }));
    expect(screen.getByText("Use letters, spaces, and hyphens only.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Keto2/ })).not.toBeInTheDocument();
  });
});

describe("the photo", () => {
  it("sends the key of an uploaded photo", async () => {
    const { onSubmit, user } = setup();
    await fillRequired(user);
    await user.upload(
      screen.getByLabelText("Recipe photo"),
      new File([new Uint8Array(1024)], "dinner.jpg", { type: "image/jpeg" }),
    );
    await screen.findByRole("button", { name: "Replace photo" });

    await submit(user);

    await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
    expect(onSubmit.mock.calls[0]?.[0].imageKey).toBe("uploads/user-ada/new.jpg");
  });

  it("keeps the stored photo of an edited recipe", async () => {
    const recipe = recipeFixture({ imageKey: "uploads/user-ada/old.jpg", imageUrl: "https://cdn.example.test/old.jpg" });
    const { onSubmit, user } = setup({ initial: recipeToForm(recipe), storedImageUrl: recipe.imageUrl });

    await submit(user);

    await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
    expect(onSubmit.mock.calls[0]?.[0].imageKey).toBe("uploads/user-ada/old.jpg");
  });

  it("leaves the key out after the photo is removed, so the update deletes it", async () => {
    const recipe = recipeFixture({ imageKey: "uploads/user-ada/old.jpg", imageUrl: "https://cdn.example.test/old.jpg" });
    const { onSubmit, user } = setup({ initial: recipeToForm(recipe), storedImageUrl: recipe.imageUrl });
    await user.click(screen.getByRole("button", { name: "Remove photo" }));

    await submit(user);

    await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
    expect(onSubmit.mock.calls[0]?.[0]).not.toHaveProperty("imageKey");
  });
});

describe("an existing recipe", () => {
  it("fills every field from the stored recipe", () => {
    const recipe = recipeFixture({ dietary: ["vegan", "nut-free"] });
    setup({ initial: recipeToForm(recipe) });

    expect(screen.getByLabelText("Name")).toHaveValue("Spaghetti Carbonara");
    expect(screen.getByLabelText("Cuisine")).toHaveValue("italian");
    expect(screen.getByLabelText("Prep time (minutes)")).toHaveValue(10);
    expect(screen.getByLabelText("Name of ingredient 2")).toHaveValue("pancetta");
    expect(screen.getByLabelText("Step 2")).toHaveValue("Toss with the pancetta and the eggs.");
    expect(screen.getByRole("checkbox", { name: "Vegan" })).toBeChecked();
    const method = screen.getByRole("region", { name: "Method" });
    expect(within(method).getAllByRole("textbox")).toHaveLength(2);
  });
});
