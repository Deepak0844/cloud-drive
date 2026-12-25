import React, { useState } from "react";
import { View, FlatList, Pressable } from "react-native";
import ReanimatedSwipeable from "react-native-gesture-handler/ReanimatedSwipeable";
import Animated, { useAnimatedStyle } from "react-native-reanimated";
import { Bell, CheckCheck, Trash2 } from "lucide-react-native";

// Rtk
import {
  useGetNotificationsQuery,
  useMarkReadMutation,
  useMarkAllReadMutation,
  useDeleteNotificationMutation,
  useDeleteAllNotificationsMutation,
} from "@api/notificationApi";

// Lib
import haptics from "@lib/haptics";

// Hooks
import { usePullToRefresh } from "@hooks/usePullToRefresh";

// Theme
import { useTheme } from "@theme/useTheme";

// Components
import ScreenLayout from "@components/ui/screen/ScreenLayout";
import GlassHeader from "@components/ui/header/GlassHeader";
import GlassCard from "@components/ui/glass/GlassCard";
import Skeleton from "@components/ui/skeleton/Skeleton";
import EmptyState from "@components/ui/empty-state/EmptyState";
import Text from "@components/ui/text/Text";
import Button, { ButtonSpinner, ButtonText } from "@components/ui/button/Button";
import { Dialog } from "@components/ui/alert-dialog/AlertDialog";

function formatRelativeTime(ts) {
  if (!ts) return "";
  const diffMs = Date.now() - new Date(ts).getTime();
  const minutes = Math.floor(diffMs / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" }).format(new Date(ts));
}

// Hidden while the row is closed: the card is translucent, so the button would show through it
function DeleteAction({ progress, onPress }) {
  const { colors } = useTheme();
  const style = useAnimatedStyle(() => ({ opacity: progress.value === 0 ? 0 : 1 }));

  return (
    <Animated.View style={style}>
      <View className="flex-1 justify-center pr-4">
        <Pressable
          onPress={onPress}
          accessibilityRole="button"
          accessibilityLabel="Delete notification"
          className="w-11 h-11 rounded-xl items-center justify-center bg-danger/10"
        >
          <Trash2 size={18} color={colors.danger.DEFAULT} />
        </Pressable>
      </View>
    </Animated.View>
  );
}

function NotificationRow({ item = {}, onPress = () => {}, onDelete = () => {} }) {
  const { colors } = useTheme();
  const id = String(item._id ?? item.id);
  const unread = item.is_read === false;

  return (
    <ReanimatedSwipeable
      renderRightActions={(progress) => <DeleteAction progress={progress} onPress={() => onDelete(id)} />}
      overshootRight={false}
    >
      <Pressable
        onPress={() => onPress(id, unread)}
        accessibilityActions={[{ name: "delete", label: "Delete" }]}
        onAccessibilityAction={() => onDelete(id)}
        android_ripple={{ color: colors.ripple.glass }}
      >
        <GlassCard className="mx-4 my-1">
          <View className="flex-row items-start gap-3">
            <View
              className={`w-9 h-9 rounded-xl items-center justify-center ${unread ? "bg-primary/10" : "bg-neutral-subtle"}`}
            >
              <Bell size={16} color={unread ? colors.primary.light : colors.neutral.DEFAULT} />
            </View>
            <View className="flex-1">
              <View className="flex-row items-center gap-2">
                <Text size="sm" bold={unread} numberOfLines={1} className="flex-1">
                  {item.title}
                </Text>
                {unread ? <View className="w-2 h-2 rounded-full bg-primary" /> : null}
              </View>
              <Text size="xs" className="text-secondary mt-0.5" numberOfLines={2}>
                {item.message}
              </Text>
              <Text size="2xs" className="text-secondary mt-1">
                {formatRelativeTime(item.createdAt)}
              </Text>
            </View>
          </View>
        </GlassCard>
      </Pressable>
    </ReanimatedSwipeable>
  );
}

export default function NotificationsScreen({ navigation = {} }) {
  const { colors } = useTheme();
  const { data, isLoading, isError, refetch } = useGetNotificationsQuery();
  const { isRefreshing, onRefresh } = usePullToRefresh(refetch);
  const [markRead] = useMarkReadMutation();
  const [markAllRead, { isLoading: isMarkingAll }] = useMarkAllReadMutation();
  const [deleteNotification] = useDeleteNotificationMutation();
  const [deleteAllNotifications, { isLoading: isDeletingAll }] = useDeleteAllNotificationsMutation();
  const [confirmingDeleteAll, setConfirmingDeleteAll] = useState(false);

  const items = Array.isArray(data) ? data : [];
  const hasUnread = items.some((n) => n.is_read === false);

  function handleRowPress(id, unread) {
    if (unread) {
      markRead({ id });
    }
  }

  function handleDelete(id) {
    haptics.warning();
    deleteNotification({ id });
  }

  async function handleDeleteAll() {
    await deleteAllNotifications();
    setConfirmingDeleteAll(false);
  }

  const listActions =
    items.length > 0 ? (
      <View className="flex-row justify-end gap-2 px-4 pb-1">
        {hasUnread ? (
          <Button variant="ghost" size="sm" onPress={() => markAllRead()} disabled={isMarkingAll}>
            {isMarkingAll ? <ButtonSpinner /> : <CheckCheck size={16} color={colors.primary.DEFAULT} />}
            <ButtonText>Mark all read</ButtonText>
          </Button>
        ) : null}
        <Button variant="ghost" size="sm" onPress={() => setConfirmingDeleteAll(true)}>
          <Trash2 size={16} color={colors.danger.DEFAULT} />
          <ButtonText className="text-danger">Delete all</ButtonText>
        </Button>
      </View>
    ) : null;

  return (
    <ScreenLayout>
      <GlassHeader title="Notifications" onBack={() => navigation.goBack()} />

      <Skeleton loading={isLoading}>
        <FlatList
          data={items}
          keyExtractor={(item) => String(item._id ?? item.id)}
          renderItem={({ item }) => <NotificationRow item={item} onPress={handleRowPress} onDelete={handleDelete} />}
          refreshing={isRefreshing}
          onRefresh={onRefresh}
          contentContainerClassName="py-2"
          ListHeaderComponent={listActions}
          ListEmptyComponent={
            <EmptyState
              message={isError ? "Could not load notifications. Pull down to try again." : "No notifications"}
            />
          }
        />
      </Skeleton>

      <Dialog
        isOpen={confirmingDeleteAll}
        onClose={() => setConfirmingDeleteAll(false)}
        title="Delete all notifications?"
        onConfirm={handleDeleteAll}
        confirmLabel="Delete all"
        confirmVariant="destructive"
        confirmLoading={isDeletingAll}
      >
        <Text size="sm" className="text-secondary py-3">
          This cannot be undone.
        </Text>
      </Dialog>
    </ScreenLayout>
  );
}
