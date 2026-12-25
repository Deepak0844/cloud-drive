import { useEffect } from "react";
import { useSelector } from "react-redux";

// Services
import photoBackupService from "@services/backup/photoBackupService";

/**
 * Runs photo backup while the user is signed in and has it turned on. Like TransferResumeOnLaunch, it
 * must render INSIDE DatabaseGate so its queries run after the migrations.
 */
export default function PhotoBackupRunner() {
  const isAuthenticated = useSelector((state) => state.auth.isAuthenticated);
  const { enabled, wifiOnly, chargingOnly } = useSelector((state) => state.photoBackup);

  useEffect(() => {
    if (!isAuthenticated || !enabled) return undefined;
    photoBackupService.start().catch(() => {});
    return () => {
      photoBackupService.stop().catch(() => {});
    };
  }, [isAuthenticated, enabled, wifiOnly, chargingOnly]);

  return null;
}
