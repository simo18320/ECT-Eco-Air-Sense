export const STALE_VERSION_EVENT = "app:stale-version";

/**
 * True when a Server Action failed because the page was loaded from an older
 * deployment: each deployment gets new action IDs, so the server no longer
 * recognises the ones the open page holds. Also tells AppVersionWatcher to
 * offer a reload.
 */
export function isStaleVersionError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err ?? "");
  const stale = /Server Action .* was not found on the server|failed-to-find-server-action/i.test(message);
  if (stale && typeof window !== "undefined") {
    window.dispatchEvent(new Event(STALE_VERSION_EVENT));
  }
  return stale;
}

export const STALE_VERSION_MESSAGE =
  "A new version of the platform was published while this page was open. Reload the page and try again.";

/** The message to show for a failed action, with a clear one for the stale-page case. */
export function actionErrorMessage(err: unknown, fallback: string): string {
  if (isStaleVersionError(err)) return STALE_VERSION_MESSAGE;
  return err instanceof Error ? err.message : fallback;
}
