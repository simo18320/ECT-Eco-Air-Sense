"use client";

import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { isStaleVersionError, STALE_VERSION_EVENT } from "@/lib/app-version/stale";

const BUILD_ID = process.env.NEXT_PUBLIC_BUILD_ID ?? "dev";
const CHECK_EVERY_MS = 5 * 60 * 1000;

/**
 * Shows a reload prompt once a newer deployment is live. Buttons on a page
 * loaded from the previous deployment would otherwise fail with "Server
 * Action … was not found". Checks when the tab regains focus and every few
 * minutes while it is visible; also reacts to such a failure directly.
 */
export function AppVersionWatcher() {
  const [stale, setStale] = useState(false);

  useEffect(() => {
    if (BUILD_ID === "dev") return;
    let cancelled = false;

    const check = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const res = await fetch("/api/version", { cache: "no-store" });
        if (!res.ok) return;
        const { buildId } = (await res.json()) as { buildId?: string };
        if (!cancelled && buildId && buildId !== "dev" && buildId !== BUILD_ID) setStale(true);
      } catch {
        // Offline or a blip: try again on the next trigger.
      }
    };

    const markStale = () => setStale(true);
    const onRejection = (e: PromiseRejectionEvent) => {
      isStaleVersionError(e.reason);
    };

    const timer = window.setInterval(check, CHECK_EVERY_MS);
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    window.addEventListener(STALE_VERSION_EVENT, markStale);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener(STALE_VERSION_EVENT, markStale);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, []);

  if (!stale) return null;

  return (
    <div
      role="status"
      className="fixed inset-x-4 bottom-4 z-50 mx-auto flex max-w-md items-center gap-3 rounded-lg border bg-background p-3 text-sm shadow-lg"
    >
      <span className="flex-1">A new version of the platform is available.</span>
      <Button size="sm" onClick={() => window.location.reload()}>
        <RefreshCw className="h-3.5 w-3.5" />
        Reload
      </Button>
    </div>
  );
}
