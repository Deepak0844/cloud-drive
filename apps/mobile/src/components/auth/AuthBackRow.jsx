import React from "react";
import { Pressable, View } from "react-native";
import { ChevronLeft } from "lucide-react-native";

// Theme
import { useTheme } from "@theme/useTheme";

// Components
import Text from "@components/ui/text/Text";

/**
 * Back button + page title, replacing the brand logo on the auth screens behind sign-in.
 * @param {string} [title='']
 * @param {() => void} [onBack=()=>{}]
 */
export default function AuthBackRow({ title = "", onBack = () => {} }) {
  const { colors } = useTheme();

  return (
    <View className="flex-row items-center gap-2.5">
      <Pressable
        onPress={onBack}
        accessibilityLabel="Back"
        className="w-9 h-9 items-center justify-center rounded-lg bg-white/[6] border border-white/[8]"
      >
        <ChevronLeft size={18} color={colors.surface.textSecondary} />
      </Pressable>
      <Text size="xl" bold className="text-white">
        {title}
      </Text>
    </View>
  );
}
