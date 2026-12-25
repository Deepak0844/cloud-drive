import React from "react";
import { View } from "react-native";
import Svg, { Circle } from "react-native-svg";

// Theme
import { useTheme } from "@theme/useTheme";

// Components
import Text from "@components/ui/text/Text";
import GlassCard from "@components/ui/glass/GlassCard";

const SIZE = 80;
const R = 30;
const CIRC = 2 * Math.PI * R;

function LegendRow({ swatchClassName, label, total, thisMonth }) {
  return (
    <View className="flex-row items-center gap-2">
      <View className={`w-2 h-2 rounded-sm ${swatchClassName}`} />
      <Text size="xs" className="text-secondary flex-1">
        {label}
      </Text>
      <Text size="xs" bold className="w-14 text-right">
        {total}
      </Text>
      <Text size="xs" bold className="w-16 text-right">
        {thisMonth}
      </Text>
    </View>
  );
}

/**
 * Ring of all quota requests by status, with the numbers of this month beside it, fed by
 * getSystemStats().quota_requests.
 */
export default function QuotaRequestsChart({ quotaRequests = {} }) {
  const { colors } = useTheme();
  const { pending = 0, total_approved: approved = 0, total_rejected: rejected = 0 } = quotaRequests;
  const total = pending + approved + rejected;
  const segments = [
    { label: "Pending", value: pending, before: 0, color: colors.warning.DEFAULT },
    { label: "Approved", value: approved, before: pending, color: colors.success.DEFAULT },
    { label: "Rejected", value: rejected, before: pending + approved, color: colors.danger.DEFAULT },
  ];

  return (
    <GlassCard>
      <Text size="2xs" bold className="text-secondary uppercase tracking-widest mb-2">
        Quota Requests
      </Text>
      <View className="flex-row items-center gap-4">
        <View className="w-[80px] h-[80px]">
          <Svg width={SIZE} height={SIZE}>
            <Circle cx={SIZE / 2} cy={SIZE / 2} r={R} stroke={colors.neutral.subtle} strokeWidth={10} fill="none" />
            {segments.map(({ label, value, before, color }) =>
              value > 0 ? (
                <Circle
                  key={label}
                  cx={SIZE / 2}
                  cy={SIZE / 2}
                  r={R}
                  stroke={color}
                  strokeWidth={10}
                  fill="none"
                  strokeDasharray={`${(value / total) * CIRC} ${CIRC}`}
                  strokeDashoffset={-(before / total) * CIRC}
                  transform={`rotate(-90 ${SIZE / 2} ${SIZE / 2})`}
                />
              ) : null
            )}
          </Svg>
          <View className="absolute inset-0 items-center justify-center">
            <Text size="md" bold>
              {total}
            </Text>
            <Text size="2xs" className="text-secondary uppercase">
              Total
            </Text>
          </View>
        </View>
        <View className="flex-1 gap-1.5">
          <View className="flex-row justify-end gap-2">
            <Text size="2xs" className="text-secondary w-14 text-right">
              All time
            </Text>
            <Text size="2xs" className="text-secondary w-16 text-right">
              This month
            </Text>
          </View>
          <LegendRow swatchClassName="bg-warning" label="Pending" total={pending} thisMonth={pending} />
          <LegendRow
            swatchClassName="bg-success"
            label="Approved"
            total={approved}
            thisMonth={quotaRequests.approved_this_month ?? 0}
          />
          <LegendRow
            swatchClassName="bg-danger"
            label="Rejected"
            total={rejected}
            thisMonth={quotaRequests.rejected_this_month ?? 0}
          />
        </View>
      </View>
    </GlassCard>
  );
}
