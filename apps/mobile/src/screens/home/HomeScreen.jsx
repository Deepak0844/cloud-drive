import React from "react";
import { View, ScrollView, Pressable, RefreshControl } from "react-native";
import Svg, { Circle } from "react-native-svg";
import { Search, Bell } from "lucide-react-native";

// Rtk
import { useGetQuotaUsageQuery, useGetQuotaBreakdownQuery } from "@api/quotaApi";
import { useGetRecentFilesInfiniteQuery } from "@api/fileApi";
import { useGetNotificationsQuery } from "@api/notificationApi";

// Utils
import { NumberUtils } from "@shared-utils/utils";

// Constants
import { AppScreens } from "@constants/appScreens";
import { FileCategories } from "@shared-constants";

// Theme
import { useTheme } from "@theme/useTheme";

// Components
import ScreenLayout from "@components/ui/screen/ScreenLayout";
import GlassHeader from "@components/ui/header/GlassHeader";
import IconButton from "@components/ui/icon-button/IconButton";
import GlassCard from "@components/ui/glass/GlassCard";
import DrawerMenuButton from "@components/ui/glass/DrawerMenuButton";
import Skeleton from "@components/ui/skeleton/Skeleton";
import Text from "@components/ui/text/Text";
import EmptyState from "@components/ui/empty-state/EmptyState";
import Button, { ButtonText } from "@components/ui/button/Button";
import Wordmark from "@components/ui/wordmark/Wordmark";

// Sections
import FileListItem from "@screens/files/components/FileListItem";

const QUOTA_R = 44;
const QUOTA_STROKE = 8;
const QUOTA_CIRC = 2 * Math.PI * QUOTA_R;

function QuotaRing({ usedBytes = 0, totalBytes = 1, colors = {} }) {
  const pct = Math.min(usedBytes / totalBytes, 1);
  const dash = pct * QUOTA_CIRC;
  return (
    <View className="items-center justify-center">
      <Svg width={104} height={104}>
        <Circle cx={52} cy={52} r={QUOTA_R} stroke={colors.neutral.subtle} strokeWidth={QUOTA_STROKE} fill="none" />
        <Circle
          cx={52}
          cy={52}
          r={QUOTA_R}
          stroke={colors.primary.DEFAULT}
          strokeWidth={QUOTA_STROKE}
          fill="none"
          strokeDasharray={`${dash} ${QUOTA_CIRC}`}
          strokeLinecap="round"
          transform="rotate(-90, 52, 52)"
        />
      </Svg>
      <View className="absolute items-center">
        <Text size="lg" bold>
          {Math.round(pct * 100)}%
        </Text>
        <Text size="2xs" className="text-secondary uppercase tracking-wider">
          used
        </Text>
      </View>
    </View>
  );
}

// Keys are the file categories the server returns
const STORAGE_CATEGORIES = {
  [FileCategories.IMAGE]: { label: "Images", colorClassName: "bg-alt" },
  [FileCategories.VIDEO]: { label: "Videos", colorClassName: "bg-primary" },
  [FileCategories.AUDIO]: { label: "Audio", colorClassName: "bg-warning" },
  [FileCategories.DOCUMENT]: { label: "Documents", colorClassName: "bg-success" },
  [FileCategories.ARCHIVE]: { label: "Archives", colorClassName: "bg-danger" },
  [FileCategories.OTHER]: { label: "Other", colorClassName: "bg-neutral" },
};

function StorageBar({ label = "", count = 0, bytes = 0, totalBytes = 1, colorClassName }) {
  const pct = totalBytes > 0 ? Math.min(bytes / totalBytes, 1) : 0;
  return (
    <View className="gap-1">
      <View className="flex-row justify-between">
        <Text size="xs" className="text-secondary">
          {label} · {count} {count === 1 ? "file" : "files"}
        </Text>
        <Text size="xs" className="text-secondary">
          {NumberUtils.formatBytes(bytes)}
        </Text>
      </View>
      <View className="h-1.5 rounded-full bg-neutral-subtle">
        <View className={`h-1.5 rounded-full ${colorClassName}`} style={{ width: `${Math.round(pct * 100)}%` }} />
      </View>
    </View>
  );
}

function StorageCard({ quota = null, breakdown = [], onRetry = () => {} }) {
  const { colors } = useTheme();

  if (!quota) {
    return (
      <GlassCard>
        <Text size="sm" className="text-secondary text-center">
          Could not load quota
        </Text>
        <Button variant="outline" size="sm" onPress={onRetry} className="mt-2">
          <ButtonText>Retry</ButtonText>
        </Button>
      </GlassCard>
    );
  }

  return (
    <GlassCard>
      <View className="flex-row items-center gap-5">
        <QuotaRing usedBytes={quota.used_bytes ?? 0} totalBytes={quota.quota_bytes ?? 1} colors={colors} />
        <View className="flex-1">
          <Text size="md" bold>
            Drive Capacity
          </Text>
          <Text size="xs" className="text-secondary">
            {NumberUtils.formatBytes(quota.used_bytes ?? 0)} of {NumberUtils.formatBytes(quota.quota_bytes ?? 1)} used
          </Text>
        </View>
      </View>
      {breakdown.length > 0 ? (
        <View className="gap-3 mt-4">
          {breakdown.map((item) => {
            const { label, colorClassName } = STORAGE_CATEGORIES[item.category] ?? STORAGE_CATEGORIES.other;
            return (
              <StorageBar
                key={item.category}
                label={label}
                count={item.count}
                bytes={item.total_size_bytes ?? 0}
                totalBytes={quota.quota_bytes ?? 1}
                colorClassName={colorClassName}
              />
            );
          })}
        </View>
      ) : null}
    </GlassCard>
  );
}

function RecentFilesList({ items = [], isError = false, onNavigate = () => {}, onSeeAll = () => {} }) {
  return (
    <View className="gap-2">
      <View className="flex-row items-center justify-between">
        <Text bold size="xs" className="uppercase tracking-wider">
          Recent
        </Text>
        <Pressable onPress={onSeeAll}>
          <Text size="xs" bold className="text-primary">
            See all →
          </Text>
        </Pressable>
      </View>
      {items.length > 0 ? (
        <View className="gap-2">
          {items.map((item) => (
            <FileListItem key={item.id} item={item} onPress={() => onNavigate(item)} onLongPress={() => {}} />
          ))}
        </View>
      ) : (
        <EmptyState message={isError ? "Could not load recent files" : "No recent files"} />
      )}
    </View>
  );
}

export default function HomeScreen({ navigation = {} }) {
  const { colors } = useTheme();
  const {
    data: quota,
    isLoading: quotaLoading,
    isFetching: quotaFetching,
    refetch: refetchQuota,
  } = useGetQuotaUsageQuery();
  const { data: breakdown } = useGetQuotaBreakdownQuery();
  const {
    data: recent,
    isLoading: recentLoading,
    isFetching: recentFetching,
    isError: recentFailed,
    refetch: refetchRecent,
  } = useGetRecentFilesInfiniteQuery({ limit: 6 });
  const { data: notifications } = useGetNotificationsQuery();

  const isLoading = quotaLoading || recentLoading;
  const isRefreshing = quotaFetching || recentFetching;
  const unreadCount = (Array.isArray(notifications) ? notifications : []).filter((n) => n.is_read === false).length;

  function handleRetry() {
    refetchQuota();
    refetchRecent();
  }

  const headerLeft = <DrawerMenuButton navigation={navigation} />;

  const headerRight = (
    <View className="flex-row gap-1">
      <IconButton
        icon={<Search size={20} color={colors.neutral.DEFAULT} />}
        onPress={() => navigation.navigate(AppScreens.SEARCH)}
        variant="ghost"
        size="sm"
        accessibilityLabel="Search"
      />
      <View>
        <IconButton
          icon={<Bell size={19} color={colors.neutral.DEFAULT} />}
          onPress={() => navigation.navigate(AppScreens.NOTIFICATIONS)}
          variant="ghost"
          size="sm"
          accessibilityLabel="Notifications"
        />
        {unreadCount > 0 ? (
          <View className="absolute -top-0.5 -right-0.5 min-w-4 h-4 px-0.5 rounded-full bg-danger items-center justify-center">
            <Text size="2xs" bold className="text-danger-foreground">
              {unreadCount > 9 ? "9+" : unreadCount}
            </Text>
          </View>
        ) : null}
      </View>
    </View>
  );

  const recentFiles = recent?.pages[0]?.items ?? [];

  return (
    <ScreenLayout>
      <GlassHeader
        titleElement={
          <View className="flex-1">
            <Wordmark
              gradientId="homeWordmarkGradient"
              gradientColors={[colors.primary.DEFAULT, colors.alt.DEFAULT]}
              height={22}
              fontSize={17}
              y={17}
            />
          </View>
        }
        left={headerLeft}
        right={headerRight}
        accentColor={colors.primary.DEFAULT}
      />

      <Skeleton loading={isLoading}>
        <ScrollView
          className="flex-1 p-4"
          contentContainerClassName="gap-4 pb-4"
          refreshControl={<RefreshControl refreshing={isRefreshing} onRefresh={handleRetry} />}
        >
          <StorageCard quota={quota} breakdown={Array.isArray(breakdown) ? breakdown : []} onRetry={handleRetry} />
          <RecentFilesList
            items={recentFiles}
            isError={recentFailed}
            onNavigate={(item) => navigation.navigate(AppScreens.FILE_DETAIL, { file: item, siblings: recentFiles })}
            onSeeAll={() => navigation.navigate(AppScreens.RECENT)}
          />
        </ScrollView>
      </Skeleton>
    </ScreenLayout>
  );
}
