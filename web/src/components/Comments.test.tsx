import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { createApiError } from "../api/errors";
import { ADA, BEN, commentFixture, createFakeApi, renderWithApp } from "../test/utils";
import type { FakeApi } from "../test/utils";
import { Comments } from "./Comments";

const BENS = commentFixture();
const ADAS = commentFixture({
  commentId: "comment-0",
  authorId: ADA.userId,
  authorName: ADA.name,
  body: "Guanciale instead of pancetta if you can find it.",
  createdAt: "2026-12-11T12:40:00.000Z",
});

const apiWith = (items = [BENS, ADAS], nextCursor?: string): FakeApi => {
  const api = createFakeApi();
  api.listComments.mockResolvedValue({ items, ...(nextCursor !== undefined && { nextCursor }) });
  return api;
};

const ROUTE = "/recipes/carbonara";

describe("reading comments", () => {
  it("lists comments in the order the API returns them, newest first", async () => {
    renderWithApp(<Comments recipeId="carbonara" />, { api: apiWith(), route: ROUTE });

    const items = await screen.findAllByRole("article");
    expect(items).toHaveLength(2);
    expect(within(items[0] as HTMLElement).getByRole("heading", { name: "Ben Ruiz" })).toBeInTheDocument();
    expect(within(items[0] as HTMLElement).getByText("Dec 12, 2026")).toBeInTheDocument();
    expect(within(items[1] as HTMLElement).getByText(ADAS.body)).toBeInTheDocument();
  });

  it("asks for the first page of ten", async () => {
    const api = apiWith();
    renderWithApp(<Comments recipeId="carbonara" />, { api, route: ROUTE });
    await screen.findAllByRole("article");
    expect(api.listComments).toHaveBeenCalledExactlyOnceWith("carbonara", { pageSize: 10 });
  });

  it("invites the first comment when there are none", async () => {
    renderWithApp(<Comments recipeId="carbonara" />, { api: apiWith([]), route: ROUTE });
    expect(await screen.findByText(/No comments yet\./)).toBeInTheDocument();
  });

  it("loads older comments with the cursor", async () => {
    const api = apiWith([BENS], "cursor-2");
    renderWithApp(<Comments recipeId="carbonara" />, { api, route: ROUTE });
    await screen.findAllByRole("article");
    api.listComments.mockResolvedValue({ items: [ADAS] });

    await userEvent.click(screen.getByRole("button", { name: "Show older comments" }));

    expect(await screen.findByText(ADAS.body)).toBeInTheDocument();
    expect(api.listComments).toHaveBeenLastCalledWith("carbonara", { pageSize: 10, cursor: "cursor-2" });
    expect(screen.queryByRole("button", { name: "Show older comments" })).not.toBeInTheDocument();
  });

  it("offers a retry when the comments do not load", async () => {
    const api = createFakeApi();
    api.listComments.mockRejectedValueOnce(createApiError("server", 500, "Internal server error"));
    renderWithApp(<Comments recipeId="carbonara" />, { api, route: ROUTE });
    expect(await screen.findByRole("alert")).toHaveTextContent("The comments did not load.");

    api.listComments.mockResolvedValue({ items: [BENS] });
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByText(BENS.body)).toBeInTheDocument();
  });
});

describe("a signed-out visitor", () => {
  it("sees a sign-in link that comes back to the comments, and no form", async () => {
    renderWithApp(<Comments recipeId="carbonara" />, { api: apiWith(), route: ROUTE });

    const link = await screen.findByRole("link", { name: "Sign in" });
    expect(link).toHaveAttribute("href", "/sign-in?next=%2Frecipes%2Fcarbonara%23comments-heading");
    expect(screen.queryByLabelText("Add a comment")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Delete your comment/ })).not.toBeInTheDocument();
  });
});

describe("a signed-in cook", () => {
  it("posts a trimmed comment, which appears first", async () => {
    const api = apiWith();
    const posted = commentFixture({
      commentId: "comment-9",
      authorId: ADA.userId,
      authorName: ADA.name,
      body: "Made it twice this week.",
      createdAt: "2026-12-16T08:00:00.000Z",
    });
    api.createComment.mockResolvedValue(posted);
    renderWithApp(<Comments recipeId="carbonara" />, { api, route: ROUTE, user: ADA });

    const field = await screen.findByLabelText("Add a comment");
    expect(screen.getByRole("button", { name: "Post comment" })).toBeDisabled();
    await userEvent.type(field, "  Made it twice this week.  ");
    await userEvent.click(screen.getByRole("button", { name: "Post comment" }));

    expect(await screen.findByText("Comment posted")).toBeInTheDocument();
    expect(api.createComment).toHaveBeenCalledExactlyOnceWith("carbonara", "Made it twice this week.");
    expect(field).toHaveValue("");
    const items = screen.getAllByRole("article");
    expect(within(items[0] as HTMLElement).getByText("Made it twice this week.")).toBeInTheDocument();
    expect(items).toHaveLength(3);
  });

  it("does not post a comment of spaces only", async () => {
    const api = apiWith();
    renderWithApp(<Comments recipeId="carbonara" />, { api, route: ROUTE, user: ADA });
    await userEvent.type(await screen.findByLabelText("Add a comment"), "   ");
    expect(screen.getByRole("button", { name: "Post comment" })).toBeDisabled();
  });

  it("keeps the text and explains when the post fails", async () => {
    const api = apiWith();
    api.createComment.mockRejectedValue(createApiError("throttled", 429, "Too Many Requests"));
    renderWithApp(<Comments recipeId="carbonara" />, { api, route: ROUTE, user: ADA });

    await userEvent.type(await screen.findByLabelText("Add a comment"), "Lovely.");
    await userEvent.click(screen.getByRole("button", { name: "Post comment" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Too many requests at once.");
    expect(screen.getByLabelText("Add a comment")).toHaveValue("Lovely.");
  });

  it("can delete only their own comments", async () => {
    renderWithApp(<Comments recipeId="carbonara" />, { api: apiWith(), route: ROUTE, user: ADA });
    await screen.findAllByRole("article");
    expect(screen.getAllByRole("button", { name: /Delete your comment/ })).toHaveLength(1);
  });

  it("deletes a comment after a confirmation", async () => {
    const api = apiWith();
    api.deleteComment.mockResolvedValue({ message: "Comment deleted" });
    renderWithApp(<Comments recipeId="carbonara" />, { api, route: ROUTE, user: ADA });
    await screen.findAllByRole("article");

    await userEvent.click(screen.getByRole("button", { name: /Delete your comment/ }));
    expect(api.deleteComment).not.toHaveBeenCalled();
    const dialog = screen.getByRole("dialog", { name: "Delete this comment?" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Delete comment" }));

    expect(await screen.findByText("Comment deleted")).toBeInTheDocument();
    expect(api.deleteComment).toHaveBeenCalledExactlyOnceWith("carbonara", "comment-0");
    await waitFor(() => expect(screen.queryByText(ADAS.body)).not.toBeInTheDocument());
    expect(screen.getByText(BENS.body)).toBeInTheDocument();
  });

  it("keeps the comment when the confirmation is cancelled", async () => {
    const api = apiWith();
    renderWithApp(<Comments recipeId="carbonara" />, { api, route: ROUTE, user: ADA });
    await screen.findAllByRole("article");

    await userEvent.click(screen.getByRole("button", { name: /Delete your comment/ }));
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));

    expect(api.deleteComment).not.toHaveBeenCalled();
    expect(screen.getByText(ADAS.body)).toBeInTheDocument();
  });

  it("explains a refused delete inside the dialog", async () => {
    const api = apiWith();
    api.deleteComment.mockRejectedValue(createApiError("forbidden", 403, "Only the author can delete this comment"));
    renderWithApp(<Comments recipeId="carbonara" />, { api, route: ROUTE, user: ADA });
    await screen.findAllByRole("article");

    await userEvent.click(screen.getByRole("button", { name: /Delete your comment/ }));
    const dialog = screen.getByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Delete comment" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Only the owner can change this.");
    expect(screen.getByText(ADAS.body)).toBeInTheDocument();
  });

  it("shows no delete control on another cook's comment", async () => {
    renderWithApp(<Comments recipeId="carbonara" />, { api: apiWith([BENS]), route: ROUTE, user: ADA });
    await screen.findAllByRole("article");
    expect(screen.queryByRole("button", { name: /Delete your comment/ })).not.toBeInTheDocument();
    expect(BENS.authorId).toBe(BEN.userId);
  });
});
