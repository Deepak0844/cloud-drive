import React, { useState, useEffect, useCallback } from "react";
import { View, Pressable, Switch, ScrollView, RefreshControl } from "react-native";
import { useDispatch, useSelector } from "react-redux";
import { Sun, Moon, Monitor, Trash2, LogOut, Lock, ChevronRight, Pencil } from "lucide-react-native";

// Actions
import { setColorMode } from "@redux-slices/themeSlice";
import { ErrorActions } from "@redux-slices/errorSlice";

// Rtk
import { authApi, useGetMeQuery, useLogoutMutation, useUpdateProfileMutation } from "@api/authApi";
import { useGetQuotaUsageQuery } from "@api/quotaApi";

// Utils
import { NumberUtils } from "@shared-utils/utils";

// Hooks
import { useBiometric } from "@hooks/useBiometric";
import { useIsAdmin } from "@hooks/useIsAdmin";
import { useOfflineFiles } from "@hooks/useOfflineFiles";
import { usePhotoBackup } from "@hooks/usePhotoBackup";
import { usePullToRefresh } from "@hooks/usePullToRefresh";

// Db
import itemsRepository from "@db/repositories/itemsRepository";
import transfersRepository from "@db/repositories/transfersRepository";

// Theme
import { useTheme } from "@theme/useTheme";

// Components
import ScreenLayout from "@components/ui/screen/ScreenLayout";
import GlassHeader from "@components/ui/header/GlassHeader";
import GlassCard from "@components/ui/glass/GlassCard";
import Text from "@components/ui/text/Text";
import Button, { ButtonText } from "@components/ui/button/Button";
import DrawerMenuButton from "@components/ui/glass/DrawerMenuButton";
import ChangePasswordDialog from "./components/ChangePasswordDialog";
import QuotaRequestDialog from "./components/QuotaRequestDialog";
import EditProfileDialog from "./components/EditProfileDialog";

function QuotaBar({ usedBytes = 0, totalBytes = 1, onRequestMore = () => {} }) {
  const pct = totalBytes > 0 ? Math.min(usedBytes / totalBytes, 1) : 0;
  return (
    <GlassCard>
      <View className="flex-row justify-between mb-2">
        <Text size="sm" bold>
          Storage
        </Text>
        <Text size="sm" bold className="text-primary-light">
          {(pct * 100).toFixed(1)}%
        </Text>
      </View>
      <View className="h-2 rounded-full bg-neutral-subtle mb-2">
        <View className="h-2 rounded-full bg-primary" style={{ width: `${Math.round(pct * 100)}%` }} />
      </View>
      <View className="flex-row justify-between items-center">
        <Text size="xs" className="text-secondary">
          {NumberUtils.formatBytes(usedBytes)} used / {NumberUtils.formatBytes(totalBytes)} total
        </Text>
        <Pressable
          onPress={onRequestMore}
          className="h-7 px-2.5 rounded-lg border items-center justify-center bg-primary-subtle border-primary"
        >
          <Text size="2xs" bold className="text-primary-light">
            Request more ↗
          </Text>
        </Pressable>
      </View>
    </GlassCard>
  );
}

const COLOR_MODES = [
  { label: "Light", value: "light", Icon: Sun },
  { label: "Dark", value: "dark", Icon: Moon },
  { label: "System", value: "system", Icon: Monitor },
];

const NOTIFICATION_SETTINGS = [
  {
    name: "email_notifications",
    label: "Email Notifications",
    description: "Receive updates about file sharing and system alerts",
  },
  {
    name: "storage_alerts",
    label: "Storage Alerts",
    description: "Get notified when your drive usage exceeds 80%",
  },
  {
    name: "security_alerts",
    label: "Security Alerts",
    description: "Receive alerts about new sign-ins and password changes",
  },
];

export default function SettingsScreen({ navigation = {} }) {
  const dispatch = useDispatch();
  const { colors } = useTheme();
  const colorMode = useSelector((s) => s.theme.colorMode);

  // Auth
  const { data: me, refetch: refetchMe } = useGetMeQuery();
  const [logout, { isLoading: loggingOut }] = useLogoutMutation();
  const [updateProfile] = useUpdateProfileMutation();
  const isAdmin = useIsAdmin();
  const { data: quota, refetch: refetchQuota } = useGetQuotaUsageQuery(undefined, { skip: isAdmin });

  // Biometric
  const { isAvailable, isEnabled, authenticate, setEnabled } = useBiometric();
  const [biometricAvailable, setBiometricAvailable] = useState(false);
  const [biometricEnabled, setBiometricEnabled] = useState(false);
  const [biometricLoading, setBiometricLoading] = useState(true);
  const [biometricError, setBiometricError] = useState("");

  // Offline storage
  const { getMarkedFiles, removeOffline } = useOfflineFiles();
  const [dbSizeBytes, setDbSizeBytes] = useState(0);
  const [offlineCount, setOfflineCount] = useState(0);
  const [clearingOffline, setClearingOffline] = useState(false);

  // Dialogs
  const [showChangePassword, setShowChangePassword] = useState(false);
  const [showQuotaRequest, setShowQuotaRequest] = useState(false);
  const [showEditProfile, setShowEditProfile] = useState(false);

  // Auto-backup
  const {
    enabled: backupEnabled,
    wifiOnly,
    chargingOnly,
    lastBackupTimestamp,
    toggle: toggleBackup,
    setWifiOnly,
    setChargingOnly,
    getPendingCount,
  } = usePhotoBackup();
  const [pendingBackupCount, setPendingBackupCount] = useState(0);

  const loadStorageStats = useCallback(async () => {
    const files = await getMarkedFiles();
    setOfflineCount(files.length);
    setDbSizeBytes(itemsRepository.getDbSizeBytes());
    setPendingBackupCount(await getPendingCount());
  }, [getMarkedFiles, getPendingCount]);

  useEffect(() => {
    loadStorageStats();
    Promise.all([isAvailable(), isEnabled()]).then(([available, enabled]) => {
      setBiometricAvailable(available);
      setBiometricEnabled(enabled);
      setBiometricLoading(false);
    });
  }, [isAvailable, isEnabled, loadStorageStats]);

  const { isRefreshing, onRefresh } = usePullToRefresh(() =>
    Promise.all([refetchMe(), isAdmin ? null : refetchQuota(), loadStorageStats()])
  );

  async function handleNotificationToggle(name, value) {
    const preferences = Object.fromEntries(
      NOTIFICATION_SETTINGS.map((setting) => [setting.name, me.notification_preferences?.[setting.name] ?? true])
    );
    const update = { notification_preferences: { ...preferences, [name]: value } };
    // The switch moves at once and goes back if the server refuses the change
    const patch = dispatch(authApi.util.updateQueryData("getMe", undefined, (draft) => ({ ...draft, ...update })));
    try {
      await updateProfile(update).unwrap();
    } catch {
      patch.undo();
    }
  }

  async function handleBiometricToggle(value) {
    setBiometricError("");
    if (value) {
      const result = await authenticate();
      if (result.success) {
        setEnabled(true);
        setBiometricEnabled(true);
      } else {
        setBiometricError(result.warning ?? "Biometric authentication failed");
      }
    } else {
      setEnabled(false);
      setBiometricEnabled(false);
    }
  }

  async function handleClearOffline() {
    setClearingOffline(true);
    try {
      const files = await getMarkedFiles();
      for (const f of files) {
        await removeOffline(f.id);
      }
      await transfersRepository.clearCompleted();
      await loadStorageStats();
    } catch {
      dispatch(ErrorActions.setError({ errorInfo: { message: "Failed to clear offline files" } }));
    } finally {
      setClearingOffline(false);
    }
  }

  async function handleLogout() {
    try {
      await logout().unwrap();
    } catch {
      dispatch(ErrorActions.setError({ errorInfo: { message: "Logout failed — please try again" } }));
    }
  }

  // An admin has no files, so there is no storage to warn about
  const notificationSettings = NOTIFICATION_SETTINGS.filter(({ name }) => !isAdmin || name !== "storage_alerts");
  const biometricRowDisabled = biometricLoading || !biometricAvailable;
  const lastBackupLabel = lastBackupTimestamp ? new Date(lastBackupTimestamp).toLocaleString() : "Never";

  return (
    <ScreenLayout>
      <GlassHeader title="Settings" left={<DrawerMenuButton navigation={navigation} />} />

      <ScrollView
        className="flex-1 p-4"
        contentContainerClassName="gap-4 pb-8"
        refreshControl={<RefreshControl refreshing={isRefreshing} onRefresh={onRefresh} />}
      >
        {quota && !isAdmin ? (
          <QuotaBar
            usedBytes={quota.used_bytes ?? 0}
            totalBytes={quota.quota_bytes ?? 1}
            onRequestMore={() => setShowQuotaRequest(true)}
          />
        ) : null}

        {/* Profile */}
        {me ? (
          <GlassCard>
            <View className="flex-row items-center">
              <View className="flex-1">
                <Text bold className="mb-1">
                  {me.name ?? me.email}
                </Text>
                <Text size="sm" className="text-secondary">
                  {me.email}
                </Text>
              </View>
              <Pressable
                onPress={() => setShowEditProfile(true)}
                className="flex-row items-center gap-1.5 h-8 px-3 rounded-lg border bg-primary-subtle border-primary"
              >
                <Pencil size={12} color={colors.primary.light} />
                <Text size="xs" bold className="text-primary-light">
                  Edit
                </Text>
              </Pressable>
            </View>
          </GlassCard>
        ) : null}

        {/* Appearance */}
        <GlassCard>
          <Text bold className="mb-3">
            Appearance
          </Text>
          <View className="flex-row gap-2">
            {COLOR_MODES.map(({ label, value, Icon }) => {
              const active = colorMode === value;
              const iconColor = active ? colors.primary.DEFAULT : colors.neutral.DEFAULT;
              return (
                <Pressable
                  key={value}
                  onPress={() => dispatch(setColorMode(value))}
                  className={`flex-1 flex-row items-center justify-center gap-1.5 py-2.5 rounded-full border ${active ? "border-primary bg-primary-subtle" : "border-border bg-surface"}`}
                >
                  <Icon size={13} color={iconColor} strokeWidth={active ? 2.5 : 1.8} />
                  <Text size="sm" className={active ? "text-primary font-semibold" : "text-neutral font-normal"}>
                    {label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </GlassCard>

        {/* Notifications */}
        {me ? (
          <GlassCard>
            <Text bold className="mb-3">
              Notifications
            </Text>
            <View className="gap-3">
              {notificationSettings.map(({ name, label, description }) => (
                <View key={name} className="flex-row items-center justify-between gap-3">
                  <View className="flex-1">
                    <Text size="sm">{label}</Text>
                    <Text size="xs" className="text-secondary">
                      {description}
                    </Text>
                  </View>
                  <Switch
                    value={me.notification_preferences?.[name] ?? true}
                    onValueChange={(value) => handleNotificationToggle(name, value)}
                    accessibilityLabel={label}
                    trackColor={{ false: colors.neutral.light, true: colors.primary.DEFAULT }}
                    thumbColor={colors.primary.foreground}
                  />
                </View>
              ))}
            </View>
          </GlassCard>
        ) : null}

        {/* Security */}
        <GlassCard>
          <Text bold className="mb-3">
            Security
          </Text>
          <Pressable
            onPress={() => setShowChangePassword(true)}
            className="flex-row items-center gap-2 mb-3"
            android_ripple={{ color: colors.ripple.glass }}
          >
            <Lock size={15} color={colors.primary.light} />
            <Text size="sm" className="flex-1">
              Change Password
            </Text>
            <ChevronRight size={16} color={colors.neutral.light} />
          </Pressable>
          <View
            className={`flex-row items-center justify-between ${biometricRowDisabled ? "opacity-40" : "opacity-100"}`}
          >
            <Text size="sm">Biometric Lock</Text>
            <Switch
              value={biometricEnabled}
              onValueChange={handleBiometricToggle}
              disabled={biometricRowDisabled}
              trackColor={{ false: colors.neutral.light, true: colors.primary.DEFAULT }}
              thumbColor={colors.primary.foreground}
            />
          </View>
          {!biometricAvailable && !biometricLoading ? (
            <Text size="xs" className="text-secondary mt-1">
              No biometrics enrolled on this device
            </Text>
          ) : null}
          {biometricError.length > 0 ? (
            <Text size="xs" className="text-danger mt-1">
              {biometricError}
            </Text>
          ) : null}
        </GlassCard>

        {/* Auto-backup */}
        <GlassCard>
          <Text bold className="mb-3">
            Auto-Backup
          </Text>
          <View className="flex-row items-center justify-between mb-3">
            <Text size="sm">Enable photo backup</Text>
            <Switch
              value={backupEnabled}
              onValueChange={toggleBackup}
              trackColor={{ false: colors.neutral.light, true: colors.primary.DEFAULT }}
              thumbColor={colors.primary.foreground}
            />
          </View>
          {backupEnabled ? (
            <>
              <View className="flex-row items-center justify-between mb-2">
                <Text size="sm" className="text-secondary">
                  Wi-Fi only
                </Text>
                <Switch
                  value={wifiOnly}
                  onValueChange={setWifiOnly}
                  trackColor={{ false: colors.neutral.light, true: colors.primary.DEFAULT }}
                  thumbColor={colors.primary.foreground}
                />
              </View>
              <View className="flex-row items-center justify-between mb-3">
                <Text size="sm" className="text-secondary">
                  Charging only
                </Text>
                <Switch
                  value={chargingOnly}
                  onValueChange={setChargingOnly}
                  trackColor={{ false: colors.neutral.light, true: colors.primary.DEFAULT }}
                  thumbColor={colors.primary.foreground}
                />
              </View>
              <View className="flex-row justify-between">
                <Text size="xs" className="text-secondary">
                  Last backed up
                </Text>
                <Text size="xs">{lastBackupLabel}</Text>
              </View>
              {pendingBackupCount > 0 ? (
                <Text size="xs" className="text-warning mt-1">
                  {pendingBackupCount} photo{pendingBackupCount > 1 ? "s" : ""} pending upload
                </Text>
              ) : null}
            </>
          ) : null}
        </GlassCard>

        {/* Storage */}
        <GlassCard>
          <Text bold className="mb-3">
            Storage
          </Text>
          <View className="flex-row justify-between items-center mb-2">
            <Text size="sm" className="text-secondary">
              Cached offline files
            </Text>
            <Text size="sm" className="font-medium">
              {offlineCount}
            </Text>
          </View>
          <View className="flex-row justify-between items-center mb-3">
            <Text size="sm" className="text-secondary">
              Database size
            </Text>
            <Text size="sm" className="font-medium">
              {(dbSizeBytes / 1024).toFixed(1)} KB
            </Text>
          </View>
          <Pressable
            onPress={handleClearOffline}
            disabled={clearingOffline || offlineCount === 0}
            className={`flex-row items-center gap-2 ${clearingOffline || offlineCount === 0 ? "opacity-40" : "opacity-100"}`}
          >
            <Trash2 size={14} color={colors.danger.DEFAULT} />
            <Text size="sm" className="text-danger">
              {clearingOffline ? "Clearing…" : "Clear cache"}
            </Text>
          </Pressable>
        </GlassCard>

        {/* Logout */}
        <Button variant="destructive" size="lg" onPress={handleLogout} disabled={loggingOut}>
          <LogOut size={18} />
          <ButtonText>{loggingOut ? "Logging out…" : "Log Out"}</ButtonText>
        </Button>
      </ScrollView>

      <ChangePasswordDialog visible={showChangePassword} onClose={() => setShowChangePassword(false)} />
      <EditProfileDialog
        visible={showEditProfile}
        currentName={me?.name ?? ""}
        onClose={() => setShowEditProfile(false)}
      />
      <QuotaRequestDialog visible={showQuotaRequest} onClose={() => setShowQuotaRequest(false)} />
    </ScreenLayout>
  );
}
