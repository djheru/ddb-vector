import { setTimeout as delay } from "node:timers/promises";
import { cancellationCodes } from "./types";

/** The cancellation code of an item that another transaction holds. */
const TRANSACTION_CONFLICT_CODE = "TransactionConflict";
const TRANSACTION_CONFLICT_EXCEPTION = "TransactionConflictException";

/** A write is tried this many times before the conflict is thrown. */
export const TRANSACTION_CONFLICT_ATTEMPTS = 4;
// A transaction holds an item for a few milliseconds. The waits are 20, 40,
// and 80 ms, each with a random part so that two requests do not meet again.
const CONFLICT_BASE_DELAY_MS = 20;
const CONFLICT_JITTER_MS = 20;

/**
 * True when DynamoDB refused a write only because a transaction of another
 * request held one of its items. Nothing was written. The SDK does not retry
 * this error.
 *
 * A transactional write reports it as a cancellation with the code
 * `TransactionConflict`. A plain write reports `TransactionConflictException`.
 */
export const isTransactionConflict = (error: unknown): boolean =>
  (error instanceof Error && error.name === TRANSACTION_CONFLICT_EXCEPTION) ||
  (cancellationCodes(error)?.includes(TRANSACTION_CONFLICT_CODE) ?? false);

/** Waits before attempt number `attempt` (1 is the first retry). */
export const waitAfterTransactionConflict = (attempt: number): Promise<void> =>
  delay(CONFLICT_BASE_DELAY_MS * 2 ** (attempt - 1) + Math.random() * CONFLICT_JITTER_MS);

/**
 * Runs a write again when it meets a transaction of another request. Every
 * other error is thrown at once, so the caller's own error handling (a failed
 * condition, for example) does not change.
 *
 * `write` must send the same request on each call. A request that depends on
 * a read must not use this function: read again in the caller's own loop.
 */
export const retryOnTransactionConflict = async <T>(write: () => Promise<T>): Promise<T> => {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await write();
    } catch (error) {
      if (!isTransactionConflict(error) || attempt >= TRANSACTION_CONFLICT_ATTEMPTS) throw error;
      await waitAfterTransactionConflict(attempt);
    }
  }
};
