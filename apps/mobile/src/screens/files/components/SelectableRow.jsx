import React from "react";
import { View, Pressable } from "react-native";
import { CheckCircle2, Circle } from "lucide-react-native";

// Theme
import { useTheme } from "@theme/useTheme";

/** List row that shows a check mark in front of its content while items are being selected. */
export default function SelectableRow({
  isSelecting = false,
  isSelected = false,
  onToggle = () => {},
  className = "px-4",
  children = null,
}) {
  const { colors } = useTheme();

  return (
    <View className={`flex-row items-center ${className}`}>
      {isSelecting ? (
        <Pressable
          onPress={onToggle}
          hitSlop={8}
          accessibilityRole="checkbox"
          accessibilityLabel="Select"
          accessibilityState={{ checked: isSelected }}
          className="pl-2 mr-2"
        >
          {isSelected ? (
            <CheckCircle2 size={20} color={colors.primary.DEFAULT} />
          ) : (
            <Circle size={20} color={colors.neutral.light} />
          )}
        </Pressable>
      ) : null}
      <View className="flex-1">{children}</View>
    </View>
  );
}
