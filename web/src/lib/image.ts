import type { ApiClient } from "../api/client";
import type { UploadContentType } from "../api/types";

export const ACCEPTED_IMAGE_TYPES: readonly UploadContentType[] = [
  "image/jpeg",
  "image/png",
  "image/webp",
];
/** For the file input. Phones offer the camera and the photo library. */
export const IMAGE_ACCEPT_ATTRIBUTE = ACCEPTED_IMAGE_TYPES.join(",");

const BYTES_PER_MEBIBYTE = 1024 * 1024;
/** The upload ticket's size limit. The server states it again in `maxBytes`. */
export const UPLOAD_MAX_BYTES = 5 * BYTES_PER_MEBIBYTE;
/** A photo at or under both limits goes up unchanged. */
export const MAX_IMAGE_EDGE_PX = 1600;
const KEEP_ORIGINAL_MAX_BYTES = BYTES_PER_MEBIBYTE;
const JPEG_QUALITY = 0.85;
const FLATTEN_BACKGROUND = "#ffffff";

export type ImageErrorKind = "unsupported_type" | "unreadable" | "too_large" | "upload_failed";

export interface ImageError extends Error {
  readonly name: "ImageError";
  readonly kind: ImageErrorKind;
}

const IMAGE_ERROR_MESSAGES: Record<ImageErrorKind, string> = {
  unsupported_type: "Use a JPEG, PNG, or WebP photo.",
  unreadable: "This file could not be read as a photo. Try a different one.",
  too_large: "This photo is too large even after resizing. Try a smaller one.",
  upload_failed: "The photo did not upload. Check your connection, then try again.",
};

export const createImageError = (kind: ImageErrorKind): ImageError =>
  Object.assign(new Error(IMAGE_ERROR_MESSAGES[kind]), { name: "ImageError" as const, kind });

export const isImageError = (error: unknown): error is ImageError =>
  error instanceof Error && error.name === "ImageError";

export const isAcceptedImageType = (type: string): type is UploadContentType =>
  (ACCEPTED_IMAGE_TYPES as readonly string[]).includes(type);

export interface Size {
  readonly width: number;
  readonly height: number;
}

/** Scales a size down so its longest edge is at most maxEdge. Never scales up. */
export const fitWithin = ({ width, height }: Size, maxEdge: number): Size => {
  const longest = Math.max(width, height);
  if (longest <= maxEdge) return { width, height };
  const scale = maxEdge / longest;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
};

export interface PreparedImage {
  readonly blob: Blob;
  readonly contentType: UploadContentType;
}

export type ImagePreparer = (file: File) => Promise<PreparedImage>;

/** Decodes and re-encodes pixels. The browser implementation uses a canvas. */
export interface ImageCodec {
  measure(file: Blob): Promise<Size>;
  encodeJpeg(file: Blob, target: Size, quality: number): Promise<Blob>;
}

const canvasCodec: ImageCodec = {
  measure: async (file) => {
    const bitmap = await createImageBitmap(file);
    const size = { width: bitmap.width, height: bitmap.height };
    bitmap.close();
    return size;
  },
  encodeJpeg: async (file, target, quality) => {
    const bitmap = await createImageBitmap(file);
    try {
      const canvas = document.createElement("canvas");
      canvas.width = target.width;
      canvas.height = target.height;
      const context = canvas.getContext("2d");
      if (!context) throw createImageError("unreadable");
      // JPEG has no transparency. A white ground keeps a cut-out PNG readable.
      context.fillStyle = FLATTEN_BACKGROUND;
      context.fillRect(0, 0, target.width, target.height);
      context.drawImage(bitmap, 0, 0, target.width, target.height);
      return await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (blob) => (blob ? resolve(blob) : reject(createImageError("unreadable"))),
          "image/jpeg",
          quality,
        );
      });
    } finally {
      bitmap.close();
    }
  },
};

/**
 * Makes a photo ready for upload. A phone photo is several megabytes and far
 * wider than any screen shows it, so it is scaled to MAX_IMAGE_EDGE_PX and
 * stored as JPEG. A photo that is already small goes up unchanged.
 */
export const createImagePreparer =
  (codec: ImageCodec = canvasCodec): ImagePreparer =>
  async (file) => {
    if (!isAcceptedImageType(file.type)) throw createImageError("unsupported_type");

    let size: Size;
    try {
      size = await codec.measure(file);
    } catch {
      throw createImageError("unreadable");
    }

    const target = fitWithin(size, MAX_IMAGE_EDGE_PX);
    const needsResize = target.width !== size.width || target.height !== size.height;
    if (!needsResize && file.size <= KEEP_ORIGINAL_MAX_BYTES) {
      return { blob: file, contentType: file.type };
    }

    let blob: Blob;
    try {
      blob = await codec.encodeJpeg(file, target, JPEG_QUALITY);
    } catch {
      throw createImageError("unreadable");
    }
    return { blob, contentType: "image/jpeg" };
  };

export interface UploadDependencies {
  readonly api: Pick<ApiClient, "createUpload">;
  readonly prepare?: ImagePreparer;
  readonly fetchFn?: typeof fetch;
}

export interface UploadedImage {
  readonly imageKey: string;
}

const FILE_FIELD_NAME = "file";

/**
 * Uploads one recipe photo: prepare, ask the API for a presigned POST, then
 * send the form straight to storage. Returns the key for the recipe body.
 */
export const uploadImage = async (
  file: File,
  { api, prepare = createImagePreparer(), fetchFn = (input, init) => fetch(input, init) }: UploadDependencies,
): Promise<UploadedImage> => {
  const prepared = await prepare(file);
  if (prepared.blob.size > UPLOAD_MAX_BYTES) throw createImageError("too_large");

  const ticket = await api.createUpload(prepared.contentType);
  if (prepared.blob.size > ticket.maxBytes) throw createImageError("too_large");

  // Storage rejects the form unless every policy field comes before the file.
  const form = new FormData();
  for (const [name, value] of Object.entries(ticket.fields)) form.append(name, value);
  form.append(FILE_FIELD_NAME, prepared.blob);

  let response: Response;
  try {
    response = await fetchFn(ticket.uploadUrl, { method: "POST", body: form });
  } catch {
    throw createImageError("upload_failed");
  }
  if (!response.ok) throw createImageError("upload_failed");
  return { imageKey: ticket.imageKey };
};
