import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { createApiError } from "../api/errors";
import type { UploadTicket } from "../api/types";
import type { ImagePreparer } from "../lib/image";
import { createFakeApi, renderWithApp } from "../test/utils";
import { ImageField } from "./ImageField";

const TICKET: UploadTicket = {
  imageKey: "uploads/user-ada/new.jpg",
  uploadUrl: "https://bucket.example.test/",
  fields: { key: "uploads/user-ada/new.jpg", Policy: "p" },
  maxBytes: 5 * 1024 * 1024,
  expiresInSeconds: 300,
};

const photo = (type = "image/jpeg"): File => new File([new Uint8Array(2048)], "dinner.jpg", { type });

/** Skips the canvas work, which jsdom does not have. */
const passThrough: ImagePreparer = async (file) => ({ blob: file, contentType: "image/jpeg" });

const setup = (props: Partial<Parameters<typeof ImageField>[0]> = {}) => {
  const api = createFakeApi();
  api.createUpload.mockResolvedValue(TICKET);
  const storage = vi.fn<typeof fetch>(async () => new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", storage);
  const onChange = vi.fn();
  const onBusyChange = vi.fn();
  renderWithApp(
    <ImageField
      imageKey={undefined}
      onChange={onChange}
      onBusyChange={onBusyChange}
      prepare={passThrough}
      {...props}
    />,
    { api },
  );
  return { api, storage, onChange, onBusyChange };
};

describe("ImageField", () => {
  it("accepts only the three photo types that the API signs", () => {
    setup();
    expect(screen.getByLabelText("Recipe photo")).toHaveAttribute("accept", "image/jpeg,image/png,image/webp");
  });

  it("uploads a chosen photo and reports its key", async () => {
    const { api, storage, onChange, onBusyChange } = setup();

    await userEvent.upload(screen.getByLabelText("Recipe photo"), photo());

    await waitFor(() => expect(onChange).toHaveBeenCalledExactlyOnceWith("uploads/user-ada/new.jpg"));
    expect(api.createUpload).toHaveBeenCalledExactlyOnceWith("image/jpeg");
    expect(storage).toHaveBeenCalledOnce();
    expect(storage.mock.calls[0]?.[0]).toBe("https://bucket.example.test/");
    expect(onBusyChange.mock.calls.map(([busy]) => busy)).toEqual([true, false]);
    expect(screen.getByRole("img", { name: "The photo for this recipe" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Replace photo" })).toBeInTheDocument();
  });

  it("shows the stored photo of a recipe that is being edited", () => {
    setup({
      imageKey: "uploads/user-ada/old.jpg",
      storedImageKey: "uploads/user-ada/old.jpg",
      storedImageUrl: "https://cdn.example.test/old.jpg",
    });
    expect(screen.getByRole("img", { name: "The photo for this recipe" })).toHaveAttribute(
      "src",
      "https://cdn.example.test/old.jpg",
    );
  });

  it("removes the photo", async () => {
    const { onChange } = setup({
      imageKey: "uploads/user-ada/old.jpg",
      storedImageKey: "uploads/user-ada/old.jpg",
      storedImageUrl: "https://cdn.example.test/old.jpg",
    });
    await userEvent.click(screen.getByRole("button", { name: "Remove photo" }));
    expect(onChange).toHaveBeenCalledExactlyOnceWith(undefined);
  });

  it("explains a file of the wrong type and does not upload it", async () => {
    const { api, onChange } = setup({
      prepare: async () => {
        throw Object.assign(new Error("Use a JPEG, PNG, or WebP photo."), { name: "ImageError", kind: "unsupported_type" });
      },
    });

    // `applyAccept: false` lets the test pass a file that the picker would hide.
    await userEvent.upload(screen.getByLabelText("Recipe photo"), photo("image/gif"), { applyAccept: false });

    expect(await screen.findByRole("alert")).toHaveTextContent("Use a JPEG, PNG, or WebP photo.");
    expect(api.createUpload).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("explains a rejected upload and leaves the form without a key", async () => {
    const { storage, onChange, onBusyChange } = setup();
    storage.mockResolvedValue(new Response("<Error/>", { status: 403 }));

    await userEvent.upload(screen.getByLabelText("Recipe photo"), photo());

    expect(await screen.findByRole("alert")).toHaveTextContent("The photo did not upload.");
    expect(onChange).not.toHaveBeenCalled();
    expect(onBusyChange).toHaveBeenLastCalledWith(false);
  });

  it("explains an expired session", async () => {
    const { api } = setup();
    api.createUpload.mockRejectedValue(createApiError("unauthorized", 401, "Unauthorized"));

    await userEvent.upload(screen.getByLabelText("Recipe photo"), photo());

    expect(await screen.findByRole("alert")).toHaveTextContent("Your session ended. Sign in again to continue.");
  });
});
