import React, { useState } from "react";
import { View, FlatList } from "react-native";
import { UserCheck, UserX } from "lucide-react-native";

// Rtk
import { useGetUsersInfiniteQuery, useUpdateUserStatusMutation, useUpdateUserQuotaMutation } from "@api/adminApi";

// Hooks
import { usePagedList } from "@hooks/usePagedList";
import { usePullToRefresh } from "@hooks/usePullToRefresh";

// Constants
import { ByteMultipliers } from "@shared-constants";

// Utils
import { NumberUtils } from "@shared-utils/utils";

// Theme
import { useTheme } from "@theme/useTheme";

// Components
import Skeleton from "@components/ui/skeleton/Skeleton";
import ScreenLayout from "@components/ui/screen/ScreenLayout";
import GlassHeader from "@components/ui/header/GlassHeader";
import GlassCard from "@components/ui/glass/GlassCard";
import DrawerMenuButton from "@components/ui/glass/DrawerMenuButton";
import EmptyState from "@components/ui/empty-state/EmptyState";
import Text from "@components/ui/text/Text";
import Button, { ButtonText } from "@components/ui/button/Button";
import { Input, InputField } from "@components/ui/input/Input";
import { Dialog } from "@components/ui/alert-dialog/AlertDialog";

// The same limits as in the web app
const MIN_QUOTA_GB = 1;
const MAX_QUOTA_GB = 1000;

function UserRow({ user = {}, onToggleStatus = () => {}, onEditQuota = () => {} }) {
  const { colors } = useTheme();
  return (
    <GlassCard className="mx-4 my-1">
      <View className="flex-row items-center justify-between mb-1">
        <View className="flex-1">
          <Text size="md" bold numberOfLines={1}>
            {user.name ?? user.email}
          </Text>
          <Text size="xs" className="text-secondary">
            {user.email}
          </Text>
        </View>
        <View className={`px-2 py-0.5 rounded-full ${user.is_active ? "bg-success/15" : "bg-danger/15"}`}>
          <Text size="xs" className={user.is_active ? "text-success" : "text-danger"}>
            {user.is_active ? "Active" : "Inactive"}
          </Text>
        </View>
      </View>
      <View className="flex-row items-center justify-between mt-1">
        <Text size="xs" className="text-secondary">
          {NumberUtils.formatBytes(user.used_bytes)} / {NumberUtils.formatBytes(user.quota_bytes)}
        </Text>
        <View className="flex-row gap-2">
          <Button variant="ghost" size="sm" onPress={onToggleStatus}>
            {user.is_active ? (
              <UserX size={14} color={colors.danger.DEFAULT} />
            ) : (
              <UserCheck size={14} color={colors.success.DEFAULT} />
            )}
            <ButtonText>{user.is_active ? "Deactivate" : "Activate"}</ButtonText>
          </Button>
          <Button variant="ghost" size="sm" onPress={onEditQuota}>
            <ButtonText>Quota</ButtonText>
          </Button>
        </View>
      </View>
    </GlassCard>
  );
}

export default function AdminUsersScreen({ navigation = {} }) {
  const usersQuery = useGetUsersInfiniteQuery();
  const { isLoading, isError, refetch } = usersQuery;
  const { items, loadMore } = usePagedList(usersQuery);
  const { isRefreshing, onRefresh } = usePullToRefresh(refetch);
  const [updateStatus] = useUpdateUserStatusMutation();
  const [updateQuota, { isLoading: isUpdatingQuota }] = useUpdateUserQuotaMutation();

  const [quotaDialog, setQuotaDialog] = useState({ open: false, userId: null });
  const [quotaInput, setQuotaInput] = useState("");
  const [quotaError, setQuotaError] = useState("");

  async function handleToggleStatus(userId, isActive) {
    await updateStatus({ id: userId, is_active: !isActive });
  }

  function handleEditQuota(user) {
    setQuotaInput(String(Number((user.quota_bytes / ByteMultipliers.GB).toFixed(2))));
    setQuotaError("");
    setQuotaDialog({ open: true, userId: user.id });
  }

  async function handleConfirmQuota() {
    // Some keyboards offer only a comma as the decimal sign
    const gb = Number(quotaInput.replace(",", "."));
    if (!(gb >= MIN_QUOTA_GB && gb <= MAX_QUOTA_GB)) {
      setQuotaError(`Enter a quota from ${MIN_QUOTA_GB} to ${MAX_QUOTA_GB} GB`);
      return;
    }
    try {
      await updateQuota({ id: quotaDialog.userId, quota_bytes: Math.round(gb * ByteMultipliers.GB) }).unwrap();
      handleCloseQuota();
    } catch (ex) {
      setQuotaError(ex?.data?.message ?? "Could not update the quota. Try again.");
    }
  }

  function handleCloseQuota() {
    setQuotaDialog({ open: false, userId: null });
  }

  return (
    <ScreenLayout>
      <GlassHeader title="Users" left={<DrawerMenuButton navigation={navigation} />} />

      <Skeleton loading={isLoading}>
        <FlatList
          data={items}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => (
            <UserRow
              user={item}
              onToggleStatus={() => handleToggleStatus(item.id, item.is_active)}
              onEditQuota={() => handleEditQuota(item)}
            />
          )}
          refreshing={isRefreshing}
          onRefresh={onRefresh}
          onEndReached={loadMore}
          onEndReachedThreshold={0.5}
          contentContainerClassName="py-2"
          ListEmptyComponent={
            <EmptyState message={isError ? "Could not load users. Pull down to try again." : "No users found"} />
          }
        />
      </Skeleton>

      <Dialog
        isOpen={quotaDialog.open}
        onClose={handleCloseQuota}
        title="Update Quota"
        onCancel={handleCloseQuota}
        onConfirm={handleConfirmQuota}
        confirmLabel="Update"
        confirmLoading={isUpdatingQuota}
      >
        <Input>
          <InputField
            value={quotaInput}
            onChangeText={setQuotaInput}
            placeholder="Quota in GB"
            keyboardType="decimal-pad"
          />
        </Input>
        {quotaError ? (
          <Text size="xs" className="text-danger mt-2">
            {quotaError}
          </Text>
        ) : null}
      </Dialog>
    </ScreenLayout>
  );
}
