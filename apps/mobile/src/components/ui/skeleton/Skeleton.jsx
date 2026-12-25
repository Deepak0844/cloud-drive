import React, { useEffect } from "react";
import { View } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withRepeat, withTiming } from "react-native-reanimated";

const ROWS = [0, 1, 2, 3, 4, 5, 6, 7];
const PULSE_MS = 700;

function PulsingRows() {
  const opacity = useSharedValue(1);
  const style = useAnimatedStyle(() => ({ opacity: opacity.value }));

  useEffect(() => {
    opacity.value = withRepeat(withTiming(0.4, { duration: PULSE_MS }), -1, true);
  }, [opacity]);

  return (
    <Animated.View style={[{ flex: 1 }, style]} accessibilityLabel="Loading" accessibilityRole="progressbar">
      <View className="flex-1 overflow-hidden px-4 pt-2 gap-2">
        {ROWS.map((row) => (
          <View key={row} className="h-16 rounded-2xl bg-neutral-subtle" />
        ))}
      </View>
    </Animated.View>
  );
}

/**
 * Shows pulsing rows in place of the children while loading.
 *
 * @param {boolean} [loading=false]
 * @param {import('react').ReactNode} [children]
 */
export default function Skeleton({ loading = false, children = null }) {
  return loading ? <PulsingRows /> : children;
}
