import { randomBytes } from "node:crypto";

const UUID_BYTES = 16;
const TIMESTAMP_BYTES = 6;
const VERSION_BYTE = 6;
const VARIANT_BYTE = 8;
const VERSION_7 = 0x70;
const VERSION_MASK = 0x0f;
const VARIANT_RFC = 0x80;
const VARIANT_MASK = 0x3f;

/**
 * UUID version 7 (RFC 9562): a 48-bit millisecond timestamp, then random bits.
 * The string form sorts by creation time, so a sort key built from it returns
 * the newest items first with ScanIndexForward false.
 */
export const uuidv7 = (now: number = Date.now()): string => {
  const bytes = randomBytes(UUID_BYTES);
  bytes.writeUIntBE(now, 0, TIMESTAMP_BYTES);
  bytes[VERSION_BYTE] = ((bytes[VERSION_BYTE] ?? 0) & VERSION_MASK) | VERSION_7;
  bytes[VARIANT_BYTE] = ((bytes[VARIANT_BYTE] ?? 0) & VARIANT_MASK) | VARIANT_RFC;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
};
