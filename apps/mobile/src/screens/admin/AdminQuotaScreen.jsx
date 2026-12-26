import React from "react";
import { View, FlatList } from "react-native";
import { CheckCircle, XCircle } from "lucide-react-native";

// Rtk
import { useGetQuotaRequestsInfiniteQuery, useApproveQuotaMutation, useRejectQuotaMutation } from "@api/adminApi";

// Hooks
import { usePagedList } from "@hooks/usePagedList";
import { usePullToRefresh } from "@hooks/usePullToRefresh";

// Constants
import { QuotaStatus } from "@shared-constants";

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
import Badge from "@components/ui/badge/Badge";
import EmptyState from "@components/ui/empty-state/EmptyState";
import Text from "@components/ui/text/Text";
import Button, { ButtonSpinner, ButtonText } from "@components/ui/button/Button";

const STATUS_BADGES = {
  [QuotaStatus.PENDING]: { variant: "warning", label: "Pending" },
  [QuotaStatus.APPROVED]: { variant: "success", label: "Approved" },
  [QuotaStatus.REJECTED]: { variant: "danger", label: "Rejected" },
};

function QuotaRequestRow({
  request = {},
  onApprove = () => {},
  onReject = () => {},
  isApproving = false,
  isRejecting = false,
}) {
  const { colors } = useTheme();
  const badge = STATUS_BADGES[request.status] ?? STATUS_BADGES[QuotaStatus.PENDING];

  return (
    <GlassCard className="mx-4 my-1">
      <View className="flex-row items-start gap-2">
        <View className="flex-1">
          <Text size="md" bold numberOfLines={1}>
            {request.user?.name ?? "Unknown user"}
          </Text>
          <Text size="xs" className="text-secondary" numberOfLines={1}>
            {request.user?.email ?? "No email"}
          </Text>
        </View>
        <Badge variant={badge.variant} size="sm">
          {badge.label}
        </Badge>
      </View>
      <Text size="xs" className="text-secondary mt-1">
        Requested: {NumberUtils.formatBytes(request.requested_bytes)} on{" "}
        {new Date(request.createdAt).toLocaleDateString()}
      </Text>
      {request.reason ? (
        <Text size="xs" className="text-secondary mt-0.5" numberOfLines={2}>
          {request.reason}
        </Text>
      ) : null}
      {request.status === QuotaStatus.PENDING ? (
        <View className="flex-row gap-2 mt-2">
          <Button size="sm" onPress={onApprove} disabled={isApproving || isRejecting}>
            {isApproving ? <ButtonSpinner /> : <CheckCircle size={14} color={colors.primary.foreground} />}
            <ButtonText>Approve</ButtonText>
          </Button>
          <Button variant="destructive" size="sm" onPress={onReject} disabled={isApproving || isRejecting}>
            {isRejecting ? <ButtonSpinner /> : <XCircle size={14} color={colors.primary.foreground} />}
            <ButtonText>Reject</ButtonText>
          </Button>
        </View>
      ) : null}
    </GlassCard>
  );
}

export default function AdminQuotaScreen({ navigation = {} }) {
  const requestsQuery = useGetQuotaRequestsInfiniteQuery();
  const { isLoading, isError, refetch } = requestsQuery;
  const { items, loadMore } = usePagedList(requestsQuery);
  const { isRefreshing, onRefresh } = usePullToRefresh(refetch);
  const [approveQuota, approval] = useApproveQuotaMutation();
  const [rejectQuota, rejection] = useRejectQuotaMutation();

  return (
    <ScreenLayout>
      <GlassHeader title="Quota Requests" left={<DrawerMenuButton navigation={navigation} />} />

      <Skeleton loading={isLoading}>
        <FlatList
          data={items}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => (
            <QuotaRequestRow
              request={item}
              onApprove={() => approveQuota({ id: item.id })}
              onReject={() => rejectQuota({ id: item.id })}
              isApproving={approval.isLoading && approval.originalArgs.id === item.id}
              isRejecting={rejection.isLoading && rejection.originalArgs.id === item.id}
            />
          )}
          refreshing={isRefreshing}
          onRefresh={onRefresh}
          onEndReached={loadMore}
          onEndReachedThreshold={0.5}
          contentContainerClassName="py-2"
          ListEmptyComponent={
            <EmptyState
              message={isError ? "Could not load quota requests. Pull down to try again." : "No quota requests"}
            />
          }
        />
      </Skeleton>
    </ScreenLayout>
  );
}
