import { randomUUID } from "node:crypto";
import { S3Client } from "@aws-sdk/client-s3";
import { createPresignedPost } from "@aws-sdk/s3-presigned-post";
import type { UserCaller } from "../shared/caller";
import { uploadPrefixFor } from "../shared/caller";
import { logInfo, requireEnv } from "../shared/http";
import { success, validationFailure } from "../shared/results";
import type { CoreResult } from "../shared/results";
import {
  isRecord,
  MAX_UPLOAD_BYTES,
  UPLOAD_EXTENSIONS,
  UPLOAD_TICKET_TTL_SECONDS,
} from "../shared/types";
import type { UploadContentType } from "../shared/types";

const s3 = new S3Client({});

const MIN_UPLOAD_BYTES = 1;

export interface UploadTicket {
  imageKey: string;
  uploadUrl: string;
  fields: Record<string, string>;
  maxBytes: number;
  expiresInSeconds: number;
}

const isUploadContentType = (value: unknown): value is UploadContentType =>
  typeof value === "string" && Object.hasOwn(UPLOAD_EXTENSIONS, value);

export const createUpload = async (
  input: unknown,
  caller: UserCaller,
): Promise<CoreResult<UploadTicket>> => {
  const contentType = isRecord(input) ? input.contentType : undefined;
  if (!isUploadContentType(contentType)) {
    return validationFailure(
      `contentType must be one of ${Object.keys(UPLOAD_EXTENSIONS).join(", ")}`,
    );
  }

  // The server chooses the whole key. The caller's id is the folder, so a
  // recipe write can check that an image belongs to its uploader.
  const imageKey = `${uploadPrefixFor(caller.userId)}${randomUUID()}.${UPLOAD_EXTENSIONS[contentType]}`;

  // S3 enforces the signed policy: this exact key, this content type, and
  // the size range. The browser sends the file to S3, not through Lambda.
  const { url, fields } = await createPresignedPost(s3, {
    Bucket: requireEnv("IMAGE_BUCKET_NAME"),
    Key: imageKey,
    Conditions: [
      ["content-length-range", MIN_UPLOAD_BYTES, MAX_UPLOAD_BYTES],
      ["eq", "$Content-Type", contentType],
    ],
    Fields: { "Content-Type": contentType },
    Expires: UPLOAD_TICKET_TTL_SECONDS,
  });

  logInfo("upload ticket created", { imageKey, contentType });
  return success({
    imageKey,
    uploadUrl: url,
    fields,
    maxBytes: MAX_UPLOAD_BYTES,
    expiresInSeconds: UPLOAD_TICKET_TTL_SECONDS,
  });
};
