export const PAGE_RETURN_STALE_MS = 60_000;

/**
 * Usage (GET /usage) is cheap and the points it shows change elsewhere (another tab, Feishu): read again
 * on every return, however brief (batch-1217 integration, issue 5).
 */
export const USAGE_RETURN_STALE_MS = 0;

/** Ignore brief switches (shorter than `staleMs`) and consume each actual return only once. */
export function createPageReturnRefresh(now: () => number = Date.now, staleMs: number = PAGE_RETURN_STALE_MS) {
  let awaySince: number | null = null;
  return {
    leave() { awaySince ??= now(); },
    shouldRefresh(): boolean {
      const since = awaySince;
      awaySince = null;
      return since !== null && now() - since >= staleMs;
    }
  };
}
