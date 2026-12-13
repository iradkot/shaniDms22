import {
  assertLocalAccountActive,
  withLocalAccountWrite,
} from '../../privacy/localAccountCleanup';
import type {DailySummaryStorage} from '../contracts';

/** Local snapshots belong to the account and source that initiated the read. */
export function createDailySummaryStorage({
  storage,
  productUserId,
  scopeKey,
  assertSource,
  withSourceWrite,
}: {
  readonly storage: {
    getItem(key: string): Promise<string | null>;
    setItem(key: string, value: string): Promise<void>;
  };
  readonly productUserId: string;
  readonly scopeKey: string;
  readonly assertSource: () => void;
  readonly withSourceWrite?: (write: () => Promise<void>) => Promise<void>;
}): DailySummaryStorage {
  return {
    productUserId,
    scopeKey,
    isCurrent() {
      try {
        assertSource();
        return true;
      } catch {
        return false;
      }
    },
    async read() {
      await assertLocalAccountActive(storage, productUserId);
      assertSource();
      const value = await storage.getItem(scopeKey);
      assertSource();
      return value;
    },
    write(serialized) {
      const persist = async () => {
        assertSource();
        await storage.setItem(scopeKey, serialized);
      };
      return withLocalAccountWrite(storage, productUserId, () =>
        withSourceWrite ? withSourceWrite(persist) : persist(),
      );
    },
  };
}
