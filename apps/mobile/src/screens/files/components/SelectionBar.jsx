import React from "react";
import { View } from "react-native";
import { X } from "lucide-react-native";

// Theme
import { useTheme } from "@theme/useTheme";

// Components
import Text from "@components/ui/text/Text";
import IconButton from "@components/ui/icon-button/IconButton";

/** Floating glass bar at the bottom of a list: a text, the actions given as children and a cancel button. */
export default function SelectionBar({ label = "", onCancel = () => {}, cancelLabel = "Cancel", children = null }) {
  const { colors } = useTheme();

  return (
    <View className="absolute bottom-6 left-4 right-4 flex-row items-center gap-1 px-3 py-2 rounded-2xl bg-glass-modal-bg border border-glass-modal-border">
      <Text size="sm" bold className="flex-1 px-1">
        {label}
      </Text>
      {children}
      <IconButton
        icon={<X size={18} color={colors.neutral.DEFAULT} />}
        onPress={onCancel}
        size="sm"
        accessibilityLabel={cancelLabel}
      />
    </View>
  );
}
