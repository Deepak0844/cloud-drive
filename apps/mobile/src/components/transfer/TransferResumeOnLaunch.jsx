import { useEffect } from "react";
import { useSelector } from "react-redux";

// Services
import syncService from "@services/sync/syncService";

/**
 * Headless launch trigger: runs syncService.resumeTransfers() on a cold start and after each sign-in. App.jsx's AppState "active" handler only fires on a background→foreground transition, which
 * never happens on a cold launch, so a transfer killed mid-flight would otherwise stay unresumed until
 * the user backgrounded and returned. Must render INSIDE DatabaseGate so the getByStatus read runs
 * against a migrated database (App.jsx's own effects would race the migrations).
 */
export default function TransferResumeOnLaunch() {
  const isAuthenticated = useSelector((state) => state.auth.isAuthenticated);

  useEffect(() => {
    if (!isAuthenticated) return;
    syncService.resumeTransfers().catch(() => {});
  }, [isAuthenticated]);

  return null;
}
