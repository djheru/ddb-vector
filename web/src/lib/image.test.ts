import { describe, expect, it, vi } from "vitest";
import type { UploadTicket } from "../api/types";
import {
  createImagePreparer,
  fitWithin,
  isAcceptedImageType,
  isImageError,
  MAX_IMAGE_EDGE_PX,
  UPLOAD_MAX_BYTES,
  uploadImage,
} from "./image";
import type { ImageCodec, ImagePreparer } from "./image";

const KILOBYTE = 1024;
const MEGABYTE = KILOBYTE * KILOBYTE;

const fileOf = (bytes: number, type: string, name = "photo"): File =>
  new File([new Uint8Array(bytes)], name, { type });

const codecFor = (width: number, height: number, encodedBytes = 200 * KILOBYTE) => {
  const codec = {
    measure: vi.fn<ImageCodec["measure"]>(async () => ({ width, height })),
    encodeJpeg: vi.fn<ImageCodec["encodeJpeg"]>(
      async () => new Blob([new Uint8Array(encodedBytes)], { type: "image/jpeg" }),
    ),
  };
  return codec;
};

const kindOf = async (work: Promise<unknown>): Promise<string> => {
  const failure = await work.then(
    () => null,
    (error: unknown) => error,
  );
  return isImageError(failure) ? failure.kind : "no error";
};

describe("fitWithin", () => {
  it("leaves a small photo alone", () => {
    expect(fitWithin({ width: 1200, height: 800 }, 1600)).toEqual({ width: 1200, height: 800 });
  });

  it("scales a landscape photo by its width", () => {
    expect(fitWithin({ width: 4000, height: 3000 }, 1600)).toEqual({ width: 1600, height: 1200 });
  });

  it("scales a portrait photo by its height", () => {
    expect(fitWithin({ width: 3000, height: 4000 }, 1600)).toEqual({ width: 1200, height: 1600 });
  });

  it("never returns a zero edge for a very thin photo", () => {
    expect(fitWithin({ width: 10000, height: 2 }, 1600)).toEqual({ width: 1600, height: 1 });
  });
});

describe("isAcceptedImageType", () => {
  it("accepts the three types the upload API signs", () => {
    expect(["image/jpeg", "image/png", "image/webp"].every(isAcceptedImageType)).toBe(true);
  });

  it("rejects everything else", () => {
    expect(["image/gif", "image/heic", "image/svg+xml", "application/pdf", ""].some(isAcceptedImageType)).toBe(
      false,
    );
  });
});

describe("createImagePreparer", () => {
  it("rejects a type the API does not accept, before any decoding", async () => {
    const codec = codecFor(100, 100);
    expect(await kindOf(createImagePreparer(codec)(fileOf(KILOBYTE, "image/gif")))).toBe("unsupported_type");
    expect(codec.measure).not.toHaveBeenCalled();
  });

  it("sends a small photo up unchanged, in its own format", async () => {
    const codec = codecFor(1200, 800);
    const file = fileOf(300 * KILOBYTE, "image/webp");

    const prepared = await createImagePreparer(codec)(file);

    expect(prepared.blob).toBe(file);
    expect(prepared.contentType).toBe("image/webp");
    expect(codec.encodeJpeg).not.toHaveBeenCalled();
  });

  it("scales a large photo to the longest-edge limit and stores it as JPEG", async () => {
    const codec = codecFor(4032, 3024);
    const file = fileOf(4 * MEGABYTE, "image/png");

    const prepared = await createImagePreparer(codec)(file);

    expect(prepared.contentType).toBe("image/jpeg");
    expect(prepared.blob.size).toBe(200 * KILOBYTE);
    const [, target, quality] = codec.encodeJpeg.mock.calls[0] ?? [];
    expect(target).toEqual({ width: MAX_IMAGE_EDGE_PX, height: 1200 });
    expect(quality).toBeGreaterThan(0.5);
    expect(quality).toBeLessThanOrEqual(1);
  });

  it("re-encodes a photo that is small in pixels but heavy in bytes", async () => {
    const codec = codecFor(1500, 1000);
    const prepared = await createImagePreparer(codec)(fileOf(3 * MEGABYTE, "image/png"));
    expect(prepared.contentType).toBe("image/jpeg");
    expect(codec.encodeJpeg.mock.calls[0]?.[1]).toEqual({ width: 1500, height: 1000 });
  });

  it("reports a file that cannot be decoded", async () => {
    const codec = codecFor(1, 1);
    codec.measure.mockRejectedValue(new Error("not an image"));
    expect(await kindOf(createImagePreparer(codec)(fileOf(KILOBYTE, "image/jpeg")))).toBe("unreadable");
  });

  it("reports a failed re-encode", async () => {
    const codec = codecFor(5000, 5000);
    codec.encodeJpeg.mockRejectedValue(new Error("canvas is tainted"));
    expect(await kindOf(createImagePreparer(codec)(fileOf(MEGABYTE, "image/jpeg")))).toBe("unreadable");
  });
});

describe("uploadImage", () => {
  const ticket: UploadTicket = {
    imageKey: "uploads/user-ada/abc.jpg",
    uploadUrl: "https://bucket.example.test/",
    fields: { key: "uploads/user-ada/abc.jpg", "Content-Type": "image/jpeg", Policy: "p", "X-Amz-Signature": "s" },
    maxBytes: UPLOAD_MAX_BYTES,
    expiresInSeconds: 300,
  };

  const setup = (preparedBytes = 100 * KILOBYTE, response: Response | Error = new Response(null, { status: 204 })) => {
    const blob = new Blob([new Uint8Array(preparedBytes)], { type: "image/jpeg" });
    const prepare = vi.fn<ImagePreparer>(async () => ({ blob, contentType: "image/jpeg" }));
    const api = { createUpload: vi.fn(async () => ticket) };
    const fetchFn = vi.fn<typeof fetch>(async () => {
      if (response instanceof Error) throw response;
      return response;
    });
    return { prepare, api, fetchFn, blob };
  };

  it("asks for a ticket with the prepared type, then posts the form to storage", async () => {
    const { prepare, api, fetchFn } = setup();

    const result = await uploadImage(fileOf(KILOBYTE, "image/png"), { api, prepare, fetchFn });

    expect(result).toEqual({ imageKey: "uploads/user-ada/abc.jpg" });
    expect(api.createUpload).toHaveBeenCalledExactlyOnceWith("image/jpeg");
    const [url, init] = fetchFn.mock.calls[0] ?? [];
    expect(url).toBe("https://bucket.example.test/");
    expect(init?.method).toBe("POST");
    // The browser sets the multipart boundary. A header set by hand would break it.
    expect(init?.headers).toBeUndefined();
  });

  it("puts every policy field before the file, and the file last, in field `file`", async () => {
    const { prepare, api, fetchFn } = setup();

    await uploadImage(fileOf(KILOBYTE, "image/jpeg"), { api, prepare, fetchFn });

    const form = fetchFn.mock.calls[0]?.[1]?.body as FormData;
    const names = [...form.keys()];
    expect(names).toEqual(["key", "Content-Type", "Policy", "X-Amz-Signature", "file"]);
    expect(form.get("key")).toBe("uploads/user-ada/abc.jpg");
    expect((form.get("file") as Blob).size).toBe(100 * KILOBYTE);
  });

  it("stops before asking for a ticket when the prepared photo is over 5 MB", async () => {
    const { prepare, api, fetchFn } = setup(UPLOAD_MAX_BYTES + 1);

    expect(await kindOf(uploadImage(fileOf(KILOBYTE, "image/jpeg"), { api, prepare, fetchFn }))).toBe("too_large");
    expect(api.createUpload).not.toHaveBeenCalled();
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("respects a lower limit stated by the ticket", async () => {
    const { prepare, api, fetchFn } = setup(2 * MEGABYTE);
    api.createUpload.mockResolvedValue({ ...ticket, maxBytes: MEGABYTE });

    expect(await kindOf(uploadImage(fileOf(KILOBYTE, "image/jpeg"), { api, prepare, fetchFn }))).toBe("too_large");
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("reports a storage rejection", async () => {
    const { prepare, api, fetchFn } = setup(KILOBYTE, new Response("<Error/>", { status: 403 }));
    expect(await kindOf(uploadImage(fileOf(KILOBYTE, "image/jpeg"), { api, prepare, fetchFn }))).toBe(
      "upload_failed",
    );
  });

  it("reports a dropped connection", async () => {
    const { prepare, api, fetchFn } = setup(KILOBYTE, new TypeError("Failed to fetch"));
    expect(await kindOf(uploadImage(fileOf(KILOBYTE, "image/jpeg"), { api, prepare, fetchFn }))).toBe(
      "upload_failed",
    );
  });

  it("lets an API error from the ticket request pass through unchanged", async () => {
    const { prepare, api, fetchFn } = setup();
    const apiFailure = Object.assign(new Error("Unauthorized"), { name: "ApiError", kind: "unauthorized", status: 401 });
    api.createUpload.mockRejectedValue(apiFailure);

    await expect(uploadImage(fileOf(KILOBYTE, "image/jpeg"), { api, prepare, fetchFn })).rejects.toBe(apiFailure);
  });
});
