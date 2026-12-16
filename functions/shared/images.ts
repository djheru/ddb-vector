import { DeleteObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { IMAGE_KEY_PATTERN } from "./types";

const s3 = new S3Client({});

/**
 * Deletes one uploaded image. It does nothing for a missing key, for a key
 * that is not an upload key, and when no bucket is configured.
 */
export const deleteImage = async (imageKey: unknown): Promise<void> => {
  const bucket = process.env.IMAGE_BUCKET_NAME;
  if (typeof imageKey !== "string" || !IMAGE_KEY_PATTERN.test(imageKey) || !bucket) return;
  await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: imageKey }));
};
